import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {chmod,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createRemoteHTTPHandler} from '../src/remote-http.mjs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {WebSocket,WebSocketServer} from 'ws';
import {createRegisteredTargetResolver} from '../remote/targets.mjs';
import {visualTools, visualWireCall} from '../src/visual-tools.mjs';
import {deviceChannel} from '../src/device-visuals.mjs';
import {until} from './helpers/relay.mjs';
import {rgbPNG} from './helpers/png.mjs';

const deviceId = 'dvc_'+'c'.repeat(32);
const good = value => ({content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value});

async function device() {
  const server = new WebSocketServer({host:'127.0.0.1',port:0});
  await new Promise(resolve => server.once('listening',resolve));
  const peers = {}, frames = {apps:[],visuals:[],recovery:[]}, grants = new Set(), images = new Map();
  const send = (channel, data) => peers[channel].send(JSON.stringify(data));
  function admit(channel,resume=false) {
    grants.add(channel);
    if(channel==='apps')send(channel,{type:'screenshot_state',protocol:'vrch-screenshot-v2',canCapture:true,images:[]});
    const leaseExpiresAt=channel==='recovery'?Date.now()+3600000:0;
    send(channel,resume ? {type:'ai_resumed',leaseExpiresAt} : {type:'ai_approved',credential:channel+'-key',requestId:channel+'-id',leaseExpiresAt});
    send(channel,{type:'collaboration',owner:'ai',epoch:7,assistantProtocol:'vrch-ai-assist-v1',
      ...(channel==='visuals'?{assistantCapabilities:{visuals:true,scope:'library',visualAuthoring:true,visualDiscard:true}}:channel==='apps'?{apps:'vrch-apps-v1',assistantCapabilities:{apps:true}}:{assistantCapabilities:{terminal:true}})});
  }
  server.on('connection',(ws,req)=>{
    const channel = {'/vrch-ws/visuals-terminal-assist':'visuals','/vrch-ws/apps-terminal-assist':'apps',
      '/vrch-ws/terminal-assist':'recovery'}[req.url];
    assert(channel); peers[channel]=ws;
    ws.on('message',raw=>{
      const frame=JSON.parse(raw); frames[channel].push(frame);
      if(frame.type==='ai_join') send(channel,{type:'ai_pending',assistantProtocol:'vrch-ai-assist-v1'});
      if(frame.type==='ai_resume'){
        assert.equal(frame.credential,channel+'-key');assert.equal(frame.requestId,channel+'-id');
        if(grants.has(channel))admit(channel,true);else send(channel,{type:'error',code:'ai_resume_denied'});
      }
      if(frame.type==='visual_call'){
        assert.equal(channel,'visuals');assert.equal(frame.epoch,7);
        const result=good({resourceKind:'visual',app:{appId:'local.fixture',name:'Fixture visual'}});
        if(frame.name==='apps_observe')result.content.push({type:'image',mimeType:'image/png',data:'aW1hZ2U='});
        send(channel,{type:'visual_result',id:frame.id,result});
      }
      if(frame.type==='screenshot_take'){
        assert(['apps','visuals'].includes(channel));assert.equal(frame.screen,'all');
        const batchId='c'.repeat(32);
        const metadata=['DSI-1','HDMI-A-1'].map((display,displayIndex)=>{
          const id=String(displayIndex+(frame.durationMs?3:1)).repeat(32), data=rgbPNG(12+displayIndex,7,frame.durationMs===500);
          const value={id,batchId,displayIndex,displayCount:2,display,primary:displayIndex===0,operationId:frame.operationId,
            width:12+displayIndex,height:7,source:'ai',mimeType:'image/png',size:data.length,sha256:createHash('sha256').update(data).digest('hex')};
          images.set(id,{data,value});
          return value;
        });
        send(channel,{type:'screenshot_result',operationId:frame.operationId,batchId,imageIds:metadata.map(image=>image.id)});
        send(channel,{type:'screenshot_state',protocol:'vrch-screenshot-v2',canCapture:true,images:metadata});
      }
      if(frame.type==='screenshot_get'){
        const {data,value}=images.get(frame.id);
        send(channel,{type:'screenshot_image',...value});
        const packet=Buffer.alloc(28+data.length);
        packet.write('VRCHSS1\0');Buffer.from(frame.id,'hex').copy(packet,8);data.copy(packet,28);
        ws.send(packet);
        send(channel,{type:'screenshot_complete',id:frame.id});
      }
      if(frame.type==='apps_request'){
        assert.equal(channel,'apps');
        send(channel,{type:'apps_result',operationId:frame.operationId,action:frame.action,status:'succeeded',result:{resourceKind:'app'}});
      }
    });
  });
  return {origin:'http://127.0.0.1:'+server.address().port,frames,admit,
    visualAvailability(visuals,scope='library',visualAuthoring=true,visualDevice=false,visualDiscard=true){
      send('visuals',{type:'collaboration',epoch:7,owner:'ai',assistantCapabilities:{visuals,scope,visualAuthoring,visualDevice,visualDiscard,screenshots:visualDevice}});
      if(visualDevice)send('visuals',{type:'screenshot_state',protocol:'vrch-screenshot-v2',canCapture:true,images:[]});
    },
    revoke(channel){grants.delete(channel);send(channel,{type:'error',code:'ai_removed'});},
    close(){for(const ws of server.clients)ws.terminate();return new Promise(resolve=>server.close(resolve));}};
}

test('device invitation paths identify their own channel before consuming the invitation',()=>{
  for(const [path,channel] of [['/visuals/ai','visuals'],['/visuals/ai?channel=visuals','visuals'],['/apps/ai?channel=apps','apps'],['/recovery/ai','terminal']])
    assert.equal(deviceChannel(new URL('https://device.example'+path)),channel);
  for(const path of ['/apps/ai?channel=visuals','/visuals/ai?channel=apps','/recovery/ai?channel=visuals','/synth/target','/visuals/ai?channel=visuals&channel=apps'])
    assert.throws(()=>deviceChannel(new URL('https://device.example'+path)),{code:'invalid_invitation'});
});

test('bundled STDIO keeps Apps, Visuals and Recovery independent on the same host', async()=>{
  const d=await device(), directory=await mkdtemp(join(tmpdir(),'visual-stdio-')),host=new URL(d.origin).host;
  let client;
  async function start(){
    client=new Client({name:'device-visual-test',version:'1'});
    await client.connect(new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../dist/vrch-mcp.mjs',import.meta.url)),'--tool-catalog','dynamic'],env:{...process.env,XDG_STATE_HOME:directory},stderr:'pipe'}));
  }
  const call=(name,args={})=>client.callTool({name,arguments:args});
  try{
    await start();
    const names=async()=>(await client.listTools()).tools.map(t=>t.name);
    assert(!(await names()).some(n=>n.startsWith('visuals_') || n.startsWith('apps_')));
    for(const channel of ['visuals','apps']){
      const join=await call('terminal_connect',{url:d.origin+'/'+channel+'/ai?invite=fixture&channel='+channel});
      assert(!join.isError); await until(()=>d.frames[channel].some(f=>f.type==='ai_join'));
      const ref=host+(channel==='visuals'?'/visuals':'');
      assert((await call('visuals_state',{connectionRef:ref})).isError);
      if(channel==='visuals')assert(!(await names()).some(n=>n.startsWith('visuals_') || n.startsWith('apps_')));
      d.admit(channel);await untilReady(call,ref);
      async function record(tool) {
        const args={connectionRef:ref,screen:'all'};
        assert((await call(tool,{...args,durationMs:6001})).isError);
        const requested=await call(tool,{...args,durationMs:500});
        const {recordingId}=requested.structuredContent;
        assert.match(recordingId,/^[a-f0-9]{32}$/);
        const clips=await call(tool,{connectionRef:ref,recordingId});
        assert.equal(clips.content.filter(x=>x.type==='image').length,2,JSON.stringify(clips.content[0]));
        assert.equal(d.frames[channel].filter(x=>x.durationMs===500).length,1);
        assert((await call(tool,{connectionRef:ref,recordingId})).isError);
      }
      if(channel==='apps')await record('take_screenshot');
      if(channel==='visuals'){
        const deviceNames=['visuals_control','visuals_launch','visuals_screenshot','visuals_stop'];
        assert.deepEqual((await names()).filter(n=>n.startsWith('visuals_')).sort(),visualTools.map(t=>t.name).filter(n=>!deviceNames.includes(n)).sort());
        const discardArgs={connectionRef:ref,workspaceId:randomUUID(),expectedRevision:'a'.repeat(64),confirmed:true};
        d.visualAvailability(true,'library',true,false,false);
        await until(async()=> !(await names()).includes('visuals_discard'));
        assert((await call('visuals_discard',discardArgs)).isError);
        assert(!d.frames.visuals.some(frame=>frame.name==='visuals_discard'));
        d.visualAvailability(true,'library',true,false,true);
        await until(async()=> (await names()).includes('visuals_discard'));
        assert((await call('visuals_discard',{...discardArgs,confirmed:false})).isError);
        assert(!d.frames.visuals.some(frame=>frame.name==='visuals_discard'));
        assert(!(await call('visuals_discard',discardArgs)).isError);
        const {connectionRef:ignoredRef,...wireArgs}=discardArgs;
        assert.deepEqual(d.frames.visuals.find(frame=>frame.name==='visuals_discard').arguments,wireArgs);
        d.visualAvailability(true,'library',true,true);
        await until(async()=>{
          const discovered=await names();
          return deviceNames.every(name=>discovered.includes(name));
        });
        const shot=await call('visuals_screenshot',{connectionRef:ref,screen:'all'});
        assert.deepEqual(shot.structuredContent.images.map(image=>image.display),['DSI-1','HDMI-A-1']);
        assert.equal(shot.content.filter(x=>x.type==='image').length,2);
        await record('visuals_screenshot');
        const control=await call('visuals_control',{connectionRef:ref,visualId:'local.fixture',instanceId:'native',control:'E1',action:'rotate',delta:3});
        assert(!control.isError);
        const wire=d.frames.visuals.find(frame=>frame.name==='visuals_control');
        assert.deepEqual(wire.arguments,{appId:'local.fixture',instanceId:'native',control:'E1',action:'rotate',delta:3});
        const screen={connectionRef:ref,visualId:'local.fixture',instanceId:'native',control:'screen',action:'pointer'};
        const libraryTap={type:'tap',x:.78,y:.17};
        assert(!(await call('visuals_control',{...screen,visualId:'library',instanceId:'library-page',event:libraryTap})).isError);
        assert.deepEqual(d.frames.visuals.filter(frame=>frame.name==='visuals_control').at(-1).arguments,
          {appId:'library',instanceId:'library-page',control:'screen',action:'pointer',event:libraryTap});
        for(const event of [{type:'swipe',direction:'up'},{type:'pointer',events:[
          {type:'pointerdown',x:.5,y:.7},{type:'pointermove',x:.5,y:.3,atMs:80},{type:'pointercancel',x:.5,y:.3,atMs:100}]}]){
          assert(!(await call('visuals_control',{...screen,event})).isError);
          assert.deepEqual(d.frames.visuals.filter(frame=>frame.name==='visuals_control').at(-1).arguments.event,event);
        }
        assert((await call('visuals_control',{...screen,control:'K1',event:{type:'tap',x:.5,y:.5}})).isError);
        assert(!(await names()).includes('apps_state'));
        d.visualAvailability(true,'library',false);await untilReady(call,ref);
        assert(!(await names()).includes('visuals_import'));
        d.visualAvailability(true);await untilReady(call,ref);
      }
    }
    assert((await names()).includes('apps_state'));
    const ref=host+'/visuals';
    assert.equal((await call('visuals_state',{connectionRef:ref})).structuredContent.resourceKind,'visual');
    assert.equal(JSON.parse((await call('apps_state',{connectionRef:host})).content[0].text).resourceKind,'app');
    for(const name of ['apps_state','apps_launch','file_upload','terminal_input','take_screenshot'])
      assert.match((await call(name,{connectionRef:ref})).content[0].text,/unsupported_capability/);
    await client.close();await start();
    for(const channel of ['apps','visuals']){
      assert(!(await call('terminal_connect',{url:d.origin+'/'+channel+'/ai',resume:true})).isError);
      await until(()=>d.frames[channel].some(f=>f.type==='ai_resume'));
      await untilReady(call,host+(channel==='visuals'?'/visuals':''));
    }
    d.visualAvailability(false);
    await untilReady(call,ref);
    assert((await call('visuals_state',{connectionRef:ref})).isError);
    d.visualAvailability(true);
    await untilReady(call,ref);
    assert.equal((await call('visuals_state',{connectionRef:ref})).structuredContent.resourceKind,'visual');
    const recoveryRef=host+'/recovery';
    const recoveryJoin=await call('terminal_connect',{url:d.origin+'/recovery/ai?invite=fixture'});
    assert(recoveryJoin.content[0].text.includes('connectionRef '+recoveryRef+':'));
    await until(()=>d.frames.recovery.some(f=>f.type==='ai_join'));
    d.admit('recovery');await untilReady(call,recoveryRef);
    assert.equal(JSON.parse((await call('ai_capabilities',{connectionRef:recoveryRef})).content[0].text).terminal,true);
    assert.equal(JSON.parse((await call('apps_state',{connectionRef:host})).content[0].text).resourceKind,'app');
    assert.equal((await call('visuals_state',{connectionRef:ref})).structuredContent.resourceKind,'visual');
    await call('terminal_disconnect',{connectionRef:recoveryRef});
    d.revoke('visuals');
    let events;do {events=await call('terminal_events',{connectionRef:ref,waitSeconds:1});} while(!events.content.some(v=>v.text?.includes('ai_removed')));
    assert((await call('visuals_state',{connectionRef:ref})).isError);
    assert(!(await names()).includes('visuals_state'));
    assert.equal(JSON.parse((await call('apps_state',{connectionRef:host})).content[0].text).resourceKind,'app');
    const resume=await call('terminal_connect',{url:d.origin+'/visuals/ai',resume:true});assert.match(resume.content[0].text,/No saved AI session/);
    assert(d.frames.visuals.every(f=>['ai_join','ai_resume','visual_call','screenshot_take','screenshot_get','screenshot_ack'].includes(f.type)));
    // A fresh process can join Recovery first. Its bare host ref remains reserved even after disconnect.
    await client.close();await start();
    await call('terminal_connect',{url:d.origin+'/recovery/ai',resume:true});
    await untilReady(call,host);
    const appRef=host+'/apps';
    const appJoin=await call('terminal_connect',{url:d.origin+'/apps/ai',resume:true});
    assert(appJoin.content[0].text.includes('connectionRef '+appRef+':'));
    await untilReady(call,appRef);
    await call('terminal_disconnect',{connectionRef:host});
    assert((await call('ai_capabilities',{connectionRef:host})).isError);
    assert.equal(JSON.parse((await call('apps_state',{connectionRef:appRef})).content[0].text).resourceKind,'app');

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
      assert.equal((await call(channel==='apps'?'apps_state':'visuals_state',{connectionRef:ref})).structuredContent.code,'approval_required');
      d.admit(channel);await untilReady(call,ref);
    }
    assert.notEqual(refs.apps,refs.visuals);
    const v={connectionRef:refs.visuals};
    assert.equal((await call('ai_capabilities',v)).structuredContent.resourceKind,'visual');
    for(const name of ['apps_launch','terminal_input','apps_sdk_reference','apps_file_export','take_screenshot'])
      assert((await call(name,v)).isError);
    const menu=async()=> (await router.handle(identity,{id:5,method:'tools/list'})).result.tools.map(t=>t.name);
    assert((await menu()).includes('apps_state'));assert((await menu()).includes('visuals_create'));
    for(const [name,args] of [['visuals_create',{name:'Aurora',operationId:randomUUID()}],
      ['visuals_import',{name:'Fixture.visual',operationId:randomUUID(),dataBase64:'cGtn'}]]){
      assert.equal((await call(name,{...v,...args})).structuredContent.phase,'succeeded');
      assert.equal(d.frames.visuals.at(-1).name,name);
    }
    const before=d.frames.visuals.length;
    assert((await call('visuals_observe',{...v,target:'device'})).isError);
    assert.equal(d.frames.visuals.length,before);
    const observed=await call('visuals_observe',{...v,workspaceId:randomUUID(),instanceId:randomUUID(),generation:1,expectedRevision:'revision'});
    assert(observed.content.some(item=>item.type==='image'));
    const save={...v,workspaceId:randomUUID(),expectedRevision:'revision',operationId:randomUUID()};
    assert.equal((await call('visuals_save',save)).structuredContent.phase,'succeeded');
    assert.equal((await call('visuals_save',save)).structuredContent.phase,'succeeded');
    assert.equal(d.frames.visuals.filter(f=>f.name==='apps_save').length,1);
    router.close();router=await createRemoteRouter(config);
    assert(!(await call('terminal_connect',{...v,resume:true})).isError);
    await untilReady(call,refs.visuals);
    assert((await menu()).includes('apps_state'));
    assert.deepEqual((await menu()).filter(name=>name.startsWith('visuals_')).sort(),visualTools.map(t=>t.name).sort());
    assert.equal(d.frames.visuals.filter(f=>f.type==='ai_resume').length,1);
    assert.equal(d.frames.apps.filter(f=>f.type==='ai_resume').length,0);
    const state=await call('visuals_state',v);
    assert.deepEqual(state.structuredContent.result.visual,{visualId:'local.fixture',name:'Fixture visual'});
    assert(!JSON.stringify(state).includes('appId'));
    d.revoke('visuals');
    let events;do{events=await call('terminal_events',{...v,waitSeconds:1});}while(events.structuredContent.phase!=='removed');
    assert.equal((await call('terminal_connect',{...v,resume:true})).structuredContent.code,'approval_required');
  }finally{router?.close();await d.close();await rm(directory,{recursive:true,force:true});}
});

test('Visuals schema accepts complete .visual bytes, canonical chunks and full-size offsets',()=>{
  const max=128*1024, chunk=randomBytes(max), id=randomUUID();
  const first={name:'Song.visual',dataBase64:chunk.toString('base64'),operationId:id};
  const wire=args=>visualWireCall('visuals_import',args);
  assert.deepEqual(wire(first),{name:'visuals_import',arguments:first});
  const digest=createHash('sha256').update(chunk).digest('hex');
  assert.deepEqual(wire({...first,size:max,sha256:digest}).arguments.sha256,digest);
  const middle={...first,size:65*1024*1024,offset:max,sha256:digest};
  assert.deepEqual(wire(middle),wire({...middle}));
  const last={...middle,offset:middle.size-max};assert.equal(wire(last).arguments.offset,last.offset);
  const pattern=visualTools.find(t=>t.name==='visuals_import').inputSchema.properties.name.pattern;
  assert(new RegExp(pattern).test(first.name));
  for(const override of [
    {name:'../Song.visual'},{name:'C:\\Song.visual'},{name:'Song.zip'},{dataBase64:'a='},
    {dataBase64:Buffer.alloc(max+1).toString('base64')},{size:max-1},{size:max+1},
    {offset:1},{offset:-1},{offset:0.5},{size:65*1024*1024+1,sha256:digest},{sha256:'bad'},{operationId:'not-an-id'}
  ])assert.throws(()=>wire({...first,...override}),{code:'invalid_data'});
  assert.throws(()=>wire({...first,size:max,sha256:'0'.repeat(64)}),{code:'digest_mismatch'});
  const opened=visualWireCall('visuals_open',{visualId:'local.fixture',operationId:id});
  assert.deepEqual(opened,{name:'apps_open',arguments:{appId:'local.fixture',operationId:id}});
  assert.throws(()=>visualWireCall('visuals_open',{appId:'local.fixture',operationId:id}),{code:'invalid_data'});
});

test('A hosted client can cache schemas before pairing and use only its approved Visuals grant', {skip:major===22&&minor<13},async()=>{
  const {createRemoteRouter}=await import('../src/remote-router.mjs');
  const d=await device(), dir=await mkdtemp(join(tmpdir(),'visual-menu-http-')), server=createServer();
  const sdk=new Client({name:'menu-http',version:'1'});
  let router,handler;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url=new URL('/synth','http://127.0.0.1:'+server.address().port);
    class LocalSocket extends WebSocket {
      constructor(address){super(d.origin.replace('http:','ws:')+new URL(address).pathname);}
    }
    router=await createRemoteRouter({filename:join(dir,'menu.sqlite'),credentialDirectory:join(dir,'credentials'),
      encryptionKey:randomBytes(32),resolveRegisteredTarget:async()=>({deviceId,origin:'https://device.example',channel:'visuals',WebSocketImpl:LocalSocket})});
    const auth={metadata:()=>({issuer:url.origin}),authenticate:token=>({issuer:url.origin,principal:token,oauthClientId:'sdk'})};
    handler=createRemoteHTTPHandler({auth,resource:url.href,handleMCP:router.handle,onCatalogChange:router.onCatalogChange});
    server.on('request',handler);
    await sdk.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers:{Authorization:'Bearer owner'}}}));
    const discovered=await sdk.listTools();
    const names=discovered.tools.map(tool=>tool.name);
    assert(names.includes('apps_state'));
    for(const tool of visualTools) assert(names.includes(tool.name));
    const result=await sdk.callTool({name:'terminal_connect',arguments:{url:'https://device.example/visuals/ai?invite=fixture',attemptId:randomUUID()}});
    const ref={connectionRef:result.structuredContent.connectionRef};
    const call=(name,args={})=>sdk.callTool({name,arguments:{...ref,...args}});
    await until(()=>d.frames.visuals.some(f=>f.type==='ai_join'));
    assert.equal((await call('visuals_list')).structuredContent.code,'approval_required');
    d.admit('visuals');
    await until(async()=> (await call('ai_capabilities')).structuredContent.phase==='ready');
    assert.equal((await call('visuals_list')).structuredContent.phase,'succeeded');
    assert.equal((await call('apps_state')).structuredContent.code,'unsupported_capability');
    assert.equal((await call('visuals_screenshot',{screen:'all'})).structuredContent.code,'unsupported_capability');
    d.visualAvailability(true,'library',true,true);
    await until(async()=> (await call('ai_capabilities')).structuredContent.capabilities?.screenshots === true);
    const capture=await call('visuals_screenshot',{screen:'all'});
    assert.equal(capture.structuredContent.phase,'succeeded');
    assert.equal(capture.content.filter(block=>block.type==='image').length,2);
    const other={issuer:url.origin,principal:'other',oauthClientId:'sdk'};
    assert.deepEqual((await router.handle(other,{id:9,method:'tools/list'})).result.tools,discovered.tools);
    const foreign=await router.handle(other,{method:'tools/call',params:{name:'visuals_list',arguments:ref}});
    assert.equal(foreign.result.structuredContent.code,'context_mismatch');
    // A legacy approval must expire without acquiring library permissions.
    d.visualAvailability(true,'work');
    await until(async()=> (await call('terminal_events',{waitSeconds:0})).structuredContent.phase==='removed');
    assert((await call('visuals_list')).isError);
    assert.deepEqual((await sdk.listTools()).tools,discovered.tools);
  }finally{
    await sdk.close();handler?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    router?.close();await d.close();await rm(dir,{recursive:true,force:true});
  }
});
