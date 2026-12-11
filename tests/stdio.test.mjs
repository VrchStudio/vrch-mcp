import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { relay, until } from './helpers/relay.mjs';

for (const entry of ['bin/vrch-mcp.mjs','dist/vrch-mcp.mjs']) test(`official MCP SDK crosses real STDIO and WebSocket: ${entry}`, async () => {
  const device = await relay(), directory = await mkdtemp(join(tmpdir(), 'vrch-stdio-'));
  const transport = new StdioClientTransport({command:process.execPath,
    args:[fileURLToPath(new URL('../'+entry, import.meta.url))],stderr:'pipe',env:{...process.env,XDG_STATE_HOME:directory}});
  const client = new Client({name:'vrch-test-host',version:'1.0.0'});
  try {
    await client.connect(transport);
    const initial = await client.listTools();
    assert(initial.tools.some(tool => tool.name === 'apps_launch'));
    assert.match(client.getInstructions(), /call ai_capabilities, then apps_list and apps_state/);
    for (const tool of initial.tools) {
      assert.equal(typeof tool.annotations.readOnlyHint, 'boolean');
      assert.equal(tool.inputSchema.additionalProperties, false);
    }
    assert.equal(initial.tools.find(tool=>tool.name==='terminal_events').inputSchema.properties.waitSeconds.default,20);
    assert.equal(initial.tools.find(tool=>tool.name==='apps_control').annotations.readOnlyHint,false);
    assert.equal(initial.tools.find(tool=>tool.name==='file_download').annotations.readOnlyHint,false);
    const call = (name, args = {}) => client.callTool({name,arguments:args});
    const joinResult = await call('terminal_connect',{url:device.url});
    assert.equal(joinResult.isError,undefined);
    assert.match(joinResult.content[0].text,/terminal_events\(\{\}\)/);
    await until(()=>device.frames.some(frame=>frame.type==='ai_join'));
    assert.equal(device.frames[0].path, '/vrch-ws/apps-terminal-assist');
    const pageControl = {page:'recovery',control:'logTab',operationId:'0123456789abcdef0123456789abcdef'};
    const blocked = await call('apps_list');
    assert.equal(blocked.isError,true); assert.match(blocked.content[0].text,/approval_required/);
    assert(!device.frames.some(frame=>frame.type==='apps_request'));
    await call('ai_report',{message:'正在等待你在 My Apps 中批准。'});
    assert.equal(device.reports.length,1);
    const invalidWait = await call('terminal_events',{waitSeconds:55});
    assert.equal(invalidWait.isError,true);
    assert.match(invalidWait.content[0].text,/terminal_events\(\{\}\)/);
    const pending = await call('terminal_events',{waitSeconds:0});
    assert(pending.content.some(item=>item.type==='text' && item.text.includes('ai_pending')),'Invalid arguments must not consume queued events');
    device.approve();
    const events = {content:[]};
    for (let attempt=0;attempt<4 && !events.content.some(item=>item.type==='text' && item.text.includes('apps_guide'));attempt++)
      events.content.push(...(await call('terminal_events')).content);
    assert(events.content.some(item=>item.type==='text' && item.text.includes('ai_approved')));
    assert(events.content.some(item=>item.type==='text' && item.text.includes('apps_guide')));
    assert(!JSON.stringify(events).includes('fixture-secret'));
    assert.deepEqual(await client.listTools(),initial);
    assert.equal(JSON.parse((await call('ai_capabilities')).content[0].text).apps,true);
    assert.equal(JSON.parse((await call('apps_list')).content[0].text).apps[0].id,'fixture-app');
    device.update({launchCapabilities:true});await call('terminal_events',{waitSeconds:0});
    const required=await call('apps_launch',{appId:'fixture-app',expectedPackageDigest:'fixture-digest'});
    assert.equal(required.isError,true);
    const {manifestDigest,requestedCapabilities}=JSON.parse(required.content[0].text);
    assert.deepEqual(requestedCapabilities,['websocket:7:json']);assert.equal(manifestDigest,'a'.repeat(64));
    assert.equal((await call('recovery_page_tap',pageControl)).isError,true);
    assert.ok(!device.frames.some(frame=>frame.action==='page_tap'));
    device.update({assistantCapabilities:{apps:true,appLifecycle:true,pageTap:true,hostMenus:['menu','device']}});
    await call('terminal_events',{waitSeconds:1});
    assert.equal((await call('recovery_page_tap',pageControl)).isError,undefined);
    const tap=device.frames.find(frame=>frame.action==='page_tap');
    assert.deepEqual(tap.args,{page:'recovery',control:'logTab'});
    assert.equal(tap.operationId,pageControl.operationId);
    const denied=await call('apps_launch',{appId:'fixture-app',expectedPackageDigest:'fixture-digest',allow:false,manifestDigest,requestedCapabilities});assert.equal(denied.isError,true);
    const approved=await call('apps_launch',{appId:'fixture-app',expectedPackageDigest:'fixture-digest',allow:true,manifestDigest,requestedCapabilities});assert.equal(approved.isError,undefined);
    assert.deepEqual(device.frames.filter(f=>f.action==='launch').at(-1).args,{appId:'fixture-app',expectedPackageDigest:'fixture-digest',allow:true,manifestDigest,requestedCapabilities});
    assert.equal(JSON.parse((await call('apps_state')).content[0].text).running.instanceId,'fixture-instance');
    await call('apps_host_input',{instanceId:'fixture-instance',generation:1,surface:'device',event:{type:'open'}});
    await call('apps_host_input',{instanceId:'fixture-instance',generation:1,surface:'device',event:{type:'click',x:.4,y:.3}});
    assert.equal(device.frames.filter(f=>f.action==='host_input').length,2);
    device.update({assistantCapabilities:{apps:true,appLifecycle:true,hostMenus:[]}});await call('terminal_events',{waitSeconds:0});
    assert.equal((await call('apps_host_input',{instanceId:'fixture-instance',generation:1,surface:'device',event:{type:'open'}})).isError,true);
    assert.equal(device.frames.filter(f=>f.action==='host_input').length,2,'older devices are not sent a new operation');
    device.update({assistantCapabilities:{apps:true,appLifecycle:true,hostMenus:['menu','device']}});await call('terminal_events',{waitSeconds:0});
    await call('apps_interface_input',{target:'device',instanceId:'fixture-instance',generation:1,event:{type:'guide_start'}});
    await call('apps_interface_input',{instanceId:'fixture-instance',generation:1,event:{type:'text',text:'hello'}});
    await call('apps_control',{target:'device',instanceId:'fixture-instance',generation:1,control:'E1',type:'rotate',delta:1});
    await call('apps_control',{target:'device',instanceId:'fixture-instance',generation:1,control:'K2',type:'click',holdMs:0});
    const controls=device.frames.filter(frame=>frame.action==='control_input');
    assert.deepEqual(controls.map(frame=>frame.args.event.type),['rotate','down','up']);
    device.update({owner:'human'});
    await call('terminal_events',{waitSeconds:0});
    assert.equal((await call('apps_control',{target:'device',instanceId:'fixture-instance',generation:1,control:'K2',type:'down'})).isError,true);
    device.update({owner:'ai'});
    await call('terminal_events',{waitSeconds:0});
    await call('apps_exit',{instanceId:'fixture-instance'});
    assert.equal(JSON.parse((await call('apps_state')).content[0].text).running,null);
    device.update({owner:'human',private:true,passwordRequired:true,assistantCapabilities:{apps:true,cancelPrivateInput:true}});
    await call('terminal_events',{waitSeconds:0});
    assert.equal((await call('terminal_input',{data:'must-not-send'})).isError,true);
    const canceled=await call('terminal_cancel_private_input',{resumeAI:true});
    assert.equal(canceled.isError,undefined);
    assert.equal(JSON.parse(canceled.content[0].text).canceled,true);
    const cancelFrame=device.frames.find(frame=>frame.type==='private_cancel');
    assert.deepEqual(Object.keys(cancelFrame).sort(),['epoch','operationId','resumeAI','type']);
    device.update({assistantCapabilities:{apps:true,cancelPrivateInput:false}});await call('terminal_events',{waitSeconds:0});
    assert.equal((await call('terminal_cancel_private_input')).isError,true);
    assert.equal(device.frames.filter(frame=>frame.type==='private_cancel').length,1);
    device.update({owner:'ai',private:false,passwordRequired:false,assistantCapabilities:{privateCommand:false}});
    await call('terminal_events',{waitSeconds:0});
    assert.equal((await call('terminal_run_private',{argv:['/bin/true']})).isError,true);
    assert(!device.frames.some(frame=>frame.type==='private_command'),'Old device must receive no fallback command');
    device.update({assistantCapabilities:{privateCommand:true}});
    await call('terminal_events',{waitSeconds:0});
    let settled=false;
    const privateCall=call('terminal_run_private',{argv:['/usr/bin/sudo','-k','true'],timeoutSeconds:30}).then(value=>{settled=true;return value;});
    await until(()=>device.frames.some(frame=>frame.type==='private_command'));
    const commandFrame=device.frames.find(frame=>frame.type==='private_command');
    assert.deepEqual(Object.keys(commandFrame).sort(),['argv','epoch','operationId','timeoutSeconds','type']);
    await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(settled,false,'Do not claim readiness before actual device acknowledgement');
    device.update({owner:'human',private:true,passwordRequired:true});
    device.send({type:'private_command_result',operationId:commandFrame.operationId,ok:true,private:true});
    const privateResult=await privateCall;
    assert.equal(privateResult.isError,undefined);
    assert.equal(JSON.parse(privateResult.content[0].text).status,'waiting_for_private_input');
    assert.equal((await call('terminal_input',{data:'must-not-send'})).isError,true);
    assert(!device.frames.some(frame=>frame.type==='input' && frame.data==='must-not-send'));
    device.update({owner:'ai',private:false,passwordRequired:false});
    device.send({type:'private_command_finished',operationId:commandFrame.operationId,exitCode:0,reason:'completed'});
    await call('terminal_events',{waitSeconds:0});
    device.remove();
    await call('terminal_events',{waitSeconds:1});
    assert.equal((await call('apps_list')).isError,true);
    assert(!JSON.stringify(await client.listTools()).includes('fixture-secret'));
  } finally {await client.close(); await device.close(); await rm(directory,{recursive:true,force:true});}
});

test('one STDIO process stays connected to two devices and keeps them apart', async () => {
  const first = await relay(), second = await relay(), directory = await mkdtemp(join(tmpdir(), 'vrch-stdio-multi-'));
  const transport = new StdioClientTransport({command:process.execPath,
    args:[fileURLToPath(new URL('../bin/vrch-mcp.mjs', import.meta.url))],stderr:'pipe',env:{...process.env,XDG_STATE_HOME:directory}});
  const client = new Client({name:'vrch-test-host',version:'1.0.0'});
  const call = (name, args = {}) => client.callTool({name,arguments:args});
  const refOf = device => new URL(device.url).host;
  try {
    await client.connect(transport);
    for (const device of [first, second]) assert.match((await call('terminal_connect',{url:device.url})).content[0].text, new RegExp('connectionRef ' + refOf(device)));
    await until(()=>first.frames.some(frame=>frame.type==='ai_join') && second.frames.some(frame=>frame.type==='ai_join'));
    first.approve(); second.approve();
    const seen = new Set();
    for (let attempt=0;attempt<6 && seen.size<2;attempt++)
      for (const item of (await call('terminal_events')).content) if (item.type==='text' && item.text.includes('ai_approved')) seen.add(JSON.parse(item.text).connectionRef);
    assert.deepEqual([...seen].sort(), [refOf(first), refOf(second)].sort());
    const ambiguous = await call('apps_list');
    assert.equal(ambiguous.isError,true); assert.match(ambiguous.content[0].text,/connection_required/);
    const before = second.frames.filter(frame=>frame.type==='apps_request').length;
    assert.equal(JSON.parse((await call('apps_list',{connectionRef:refOf(first)})).content[0].text).apps[0].id,'fixture-app');
    assert.equal(second.frames.filter(frame=>frame.type==='apps_request').length, before, 'a named call reaches only its device');
    await call('terminal_disconnect',{connectionRef:refOf(first)});
    assert.equal(JSON.parse((await call('apps_list')).content[0].text).apps[0].id,'fixture-app', 'the remaining device needs no name');
    assert(second.frames.some(frame=>frame.type==='apps_request'));
  } finally {
    await client.close(); await first.close(); await second.close(); await rm(directory,{recursive:true,force:true});
  }
});

