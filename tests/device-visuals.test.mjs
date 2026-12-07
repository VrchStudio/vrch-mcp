import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes,randomUUID} from 'node:crypto';
import {chmod,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {WebSocket,WebSocketServer} from 'ws';
import {createRegisteredTargetResolver} from '../remote/targets.mjs';
import {deviceChannel} from '../src/device-visuals.mjs';
import {until} from './helpers/relay.mjs';

const deviceId = 'dvc_'+'c'.repeat(32);
const good = value => ({content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value});

async function device() {
  const server = new WebSocketServer({host:'127.0.0.1',port:0});
  await new Promise(resolve => server.once('listening',resolve));
  const peers = {}, frames = {apps:[],visuals:[]}, grants = new Set();
  const send = (channel, data) => peers[channel].send(JSON.stringify(data));
  function admit(channel,resume=false) {
    grants.add(channel);
    send(channel,resume ? {type:'ai_resumed',leaseExpiresAt:0} : {type:'ai_approved',credential:channel+'-key',requestId:channel+'-id',leaseExpiresAt:0});
    send(channel,{type:'collaboration',owner:'ai',epoch:7,assistantProtocol:'vrch-ai-assist-v1',
      ...(channel==='visuals'?{assistantCapabilities:{visuals:true}}:{apps:'vrch-apps-v1',assistantCapabilities:{apps:true}})});
  }
  server.on('connection',(ws,req)=>{
    const channel = req.url === '/vrch-ws/visuals-terminal-assist' ? 'visuals' : 'apps';
    assert.equal(req.url,'/vrch-ws/'+channel+'-terminal-assist'); peers[channel]=ws;
    ws.on('message',raw=>{
      const frame=JSON.parse(raw); frames[channel].push(frame);
      if(frame.type==='ai_join') send(channel,{type:'ai_pending',assistantProtocol:'vrch-ai-assist-v1'});
      if(frame.type==='ai_resume'){
        assert.equal(frame.credential,channel+'-key');assert.equal(frame.requestId,channel+'-id');
        if(grants.has(channel))admit(channel,true);else send(channel,{type:'error',code:'ai_resume_denied'});
      }
      if(frame.type==='visual_call'){
        assert.equal(channel,'visuals');assert.equal(frame.epoch,7);
        const result=good({resourceKind:'visual',name:frame.name});
        if(frame.name==='apps_observe')result.content.push({type:'image',mimeType:'image/png',data:'aW1hZ2U='});
        send(channel,{type:'visual_result',id:frame.id,result});
      }
      if(frame.type==='apps_request'){
        assert.equal(channel,'apps');
        send(channel,{type:'apps_result',operationId:frame.operationId,action:frame.action,status:'succeeded',result:{resourceKind:'app'}});
      }
    });
  });
  return {origin:'http://127.0.0.1:'+server.address().port,frames,admit,
    visualAvailability(visuals){send('visuals',{type:'collaboration',epoch:7,owner:'ai',assistantCapabilities:{visuals}});},
    revoke(channel){grants.delete(channel);send(channel,{type:'error',code:'ai_removed'});},
    close(){for(const ws of server.clients)ws.terminate();return new Promise(resolve=>server.close(resolve));}};
}

test('device invitation paths identify their own channel before consuming the invitation',()=>{
  for(const [path,channel] of [['/visuals/ai','visuals'],['/visuals/ai?channel=visuals','visuals'],['/apps/ai?channel=apps','apps'],['/recovery/ai','terminal']])
    assert.equal(deviceChannel(new URL('https://device.example'+path)),channel);
  for(const path of ['/apps/ai?channel=visuals','/visuals/ai?channel=apps','/recovery/ai?channel=visuals','/synth/target','/visuals/ai?channel=visuals&channel=apps'])
    assert.throws(()=>deviceChannel(new URL('https://device.example'+path)),{code:'invalid_invitation'});
});

test('bundled STDIO retains independent Apps and Visuals credentials and operations on the same host', async()=>{
  const d=await device(), directory=await mkdtemp(join(tmpdir(),'visual-stdio-')),host=new URL(d.origin).host;
  let client;
  async function start(){
    client=new Client({name:'device-visual-test',version:'1'});
    await client.connect(new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../dist/vrch-mcp.mjs',import.meta.url))],env:{...process.env,XDG_STATE_HOME:directory},stderr:'pipe'}));
  }
  const call=(name,args={})=>client.callTool({name,arguments:args});
  try{
    await start();
    for(const channel of ['apps','visuals']){
      const join=await call('terminal_connect',{url:d.origin+'/'+channel+'/ai?invite=fixture&channel='+channel});
      assert(!join.isError); await until(()=>d.frames[channel].some(f=>f.type==='ai_join'));
      const ref=host+(channel==='visuals'?'/visuals':'');
      assert((await call('apps_state',{connectionRef:ref})).isError);
      d.admit(channel);await untilReady(call,ref);
    }
    const ref=host+'/visuals';
    assert.equal((await call('apps_state',{connectionRef:ref})).structuredContent.resourceKind,'visual');
    assert.equal(JSON.parse((await call('apps_state',{connectionRef:host})).content[0].text).resourceKind,'app');
    for(const name of ['apps_launch','file_upload','terminal_input','take_screenshot'])
      assert.match((await call(name,{connectionRef:ref})).content[0].text,/unsupported_capability/);
    await client.close();await start();
    for(const channel of ['apps','visuals']){
      assert(!(await call('terminal_connect',{url:d.origin+'/'+channel+'/ai',resume:true})).isError);
      await until(()=>d.frames[channel].some(f=>f.type==='ai_resume'));
      await untilReady(call,host+(channel==='visuals'?'/visuals':''));
    }
    d.visualAvailability(false);
    await untilReady(call,ref);
    assert((await call('apps_state',{connectionRef:ref})).isError);
    d.visualAvailability(true);
    await untilReady(call,ref);
    assert.equal((await call('apps_state',{connectionRef:ref})).structuredContent.resourceKind,'visual');
    d.revoke('visuals');
    let events;do {events=await call('terminal_events',{connectionRef:ref,waitSeconds:1});} while(!events.content.some(v=>v.text?.includes('ai_removed')));
    assert((await call('apps_state',{connectionRef:ref})).isError);
    assert.equal(JSON.parse((await call('apps_state',{connectionRef:host})).content[0].text).resourceKind,'app');
    const resume=await call('terminal_connect',{url:d.origin+'/visuals/ai',resume:true});assert.match(resume.content[0].text,/No saved AI session/);
    assert(d.frames.visuals.every(f=>['ai_join','ai_resume','visual_call'].includes(f.type)));
  }finally{await client?.close();await d.close();await rm(directory,{recursive:true,force:true});}
});

async function untilReady(call,ref){
  for(let i=0;i<100;i++){
    const result=await call('terminal_events',{connectionRef:ref,waitSeconds:1});
    if(result.structuredContent?.phase==='ready'||result.content.some(v=>v.text?.includes('"type":"collaboration"')))return;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.fail('missing device collaboration state');
}

const [major,minor]=process.versions.node.split('.').map(Number);
test('Hosted registry pins the Visuals socket and resumes the original channel after restart', {skip:major===22&&minor<13},async()=>{
  const {createRemoteRouter}=await import('../src/remote-router.mjs');
  const d=await device(),directory=await mkdtemp(join(tmpdir(),'visual-hosted-'));
  class Socket extends WebSocket {
    constructor(url,options){assert.equal(options.servername,'registered.example');super(d.origin.replace('http:','ws:')+new URL(url).pathname);}
  }
  const resolveRegisteredTarget=createRegisteredTargetResolver({directoryURL:'http://127.0.0.1:18085/v1/public/server-directory',WebSocketImpl:Socket,
    resolve:async()=>['104.21.10.20'],fetchImpl:async url=>{assert.equal(url.search,'?self_host=registered.example');return Response.json({self:{device_uid:deviceId,hosts:['registered.example']}});}});
  const config={filename:join(directory,'router.sqlite'),credentialDirectory:join(directory,'credentials'),encryptionKey:randomBytes(32),resolveRegisteredTarget};
  const identity={issuer:'https://issuer.example',principal:'test-user',oauthClientId:'test-client'};
  let router;
  const call=async(name,args={})=>(await router.handle(identity,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).result;
  try {
    const origin='https://registered.example';
    const target=await resolveRegisteredTarget(origin+'/visuals/ai');
    assert.throws(()=>new target.WebSocketImpl('wss://registered.example/vrch-ws/apps-terminal-assist'),{code:'target_unavailable'});
    // The previous SG schema has device Apps connections but no channel column.
    const {DatabaseSync}=await import('node:sqlite');
    const old=new DatabaseSync(config.filename);
    old.exec('CREATE TABLE connections(id TEXT PRIMARY KEY,owner TEXT NOT NULL,attempt TEXT NOT NULL,invitation_hash TEXT NOT NULL,device TEXT NOT NULL,origin TEXT NOT NULL,phase TEXT NOT NULL,code TEXT,capabilities TEXT,UNIQUE(owner,attempt))');
    old.close();await chmod(config.filename,0o600);
    router=await createRemoteRouter(config);const refs={};
    for(const channel of ['visuals','apps']){
      const join=await call('terminal_connect',{url:origin+'/'+channel+'/ai?invite=fixture',attemptId:randomUUID()});
      const ref=refs[channel]=join.structuredContent.connectionRef; assert(ref);
      await until(()=>d.frames[channel].some(f=>f.type==='ai_join'));
      assert.equal((await call('apps_state',{connectionRef:ref})).structuredContent.code,'approval_required');
      d.admit(channel);await untilReady(call,ref);
    }
    assert.notEqual(refs.apps,refs.visuals);
    const v={connectionRef:refs.visuals};
    assert.equal((await call('ai_capabilities',v)).structuredContent.resourceKind,'visual');
    for(const name of ['apps_launch','terminal_input','apps_sdk_reference','apps_file_export','take_screenshot'])
      assert((await call(name,v)).isError);
    const before=d.frames.visuals.length;
    assert((await call('apps_observe',{...v,target:'device'})).isError);
    assert.equal(d.frames.visuals.length,before);
    const observed=await call('apps_observe',{...v,workspaceId:randomUUID(),instanceId:randomUUID(),generation:1,expectedRevision:'revision'});
    assert(observed.content.some(item=>item.type==='image'));
    const save={...v,workspaceId:randomUUID(),expectedRevision:'revision',operationId:randomUUID()};
    assert.equal((await call('apps_save',save)).structuredContent.phase,'succeeded');
    assert.equal((await call('apps_save',save)).structuredContent.phase,'succeeded');
    assert.equal(d.frames.visuals.filter(f=>f.name==='apps_save').length,1);
    router.close();router=await createRemoteRouter(config);
    assert(!(await call('terminal_connect',{...v,resume:true})).isError);
    await untilReady(call,refs.visuals);
    assert.equal(d.frames.visuals.filter(f=>f.type==='ai_resume').length,1);
    assert.equal(d.frames.apps.filter(f=>f.type==='ai_resume').length,0);
    assert.equal((await call('apps_state',v)).structuredContent.result.resourceKind,'visual');
    d.revoke('visuals');
    let events;do{events=await call('terminal_events',{...v,waitSeconds:1});}while(events.structuredContent.phase!=='removed');
    assert.equal((await call('terminal_connect',{...v,resume:true})).structuredContent.code,'approval_required');
  }finally{router?.close();await d.close();await rm(directory,{recursive:true,force:true});}
});
