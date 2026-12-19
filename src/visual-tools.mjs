// Public My Visuals tools. The owner protocol retains its original method names on older devices.
import {createHash as visualHash} from 'node:crypto';
const chunkLimit = 128 * 1024;
const visualPackageLimit = 65 * 1024 * 1024;
const str = {type:'string'}, visualId = {type:'string', minLength:1}, op = {type:'string',format:'uuid'};
const workspaceId = {type:'string'}, expectedRevision = {type:'string'}, path = {type:'string'};
const edit = {workspaceId,expectedRevision,operationId:op};
const binding = {workspaceId,instanceId:str,generation:{type:'integer',minimum:1},expectedRevision};
const tool = (name,description,properties,required=[],readOnly=false) => ({
  name:'visuals_'+name, description, inputSchema:{type:'object',properties,required,additionalProperties:false},
  annotations:{readOnlyHint:readOnly,destructiveHint:!readOnly,idempotentHint:readOnly,openWorldHint:false}
});
export const recordingFields = {
  durationMs:{type:'integer',minimum:250,maximum:6000,description:'Start a silent screen recording. Use 4000 for a swipe. Returns a recordingId immediately.'},
  recordingId:{type:'string',pattern:'^[a-f0-9]{32}$',description:'After operating the device, pass only this ID to collect one synchronized animated PNG per screen.'}
};
export const visualTools = [
  tool('list','List visuals in the connected device library. Use visualId to open a listed visual.',{cursor:{type:['integer','string','null']}},[],true),
  tool('state','Read the active visual workspace, its saved/draft revisions, and the real device playback and output state when approved.',{visualId},[],true),
  tool('open','Open a visual from the connected device library.',
    {visualId,expectedRevision:{type:['string','null']},operationId:op},['visualId','operationId']),
  tool('create','Create a named .visual in the approved library and open it for editing.',
    {name:{type:'string',minLength:1,maxLength:80},operationId:op},['name','operationId']),
  tool('read_text','Read the text and SHA-256 of one editable file in the active visual workspace.',
    {workspaceId,path},['workspaceId','path'],true),
  tool('write_text','Replace a visual workspace file using the SHA-256 returned by visuals_read_text.',
    {workspaceId,path,content:str,expectedSha256:{type:'string',pattern:'^[a-f0-9]{64}$'},operationId:op},['workspaceId','path','content','expectedSha256','operationId']),
  tool('preview','Apply the exact visual draft revision to its preview.',edit,['workspaceId','expectedRevision','operationId']),
  tool('observe','Observe the bound visual preview. Read visuals_state or visuals_input_targets for its current binding.',
    {...binding,maxSide:{type:'integer',minimum:1,maximum:1024}},Object.keys(binding),true),
  tool('save','Save the exact visual draft revision to the device library.',edit,['workspaceId','expectedRevision','operationId']),
  tool('discard','Discard the exact unsaved draft and reopen the last saved revision in the same workspace. Set confirmed:true only after the user explicitly agrees to discard this draft. Read visuals_state before retrying if the result is uncertain.',
    {workspaceId,expectedRevision:{...expectedRevision,description:'The current draftRevision from visuals_state.'},
      confirmed:{type:'boolean',description:'The user explicitly approved discarding this draft.'}},
    ['workspaceId','expectedRevision','confirmed']),
  tool('input_targets','Read preview and device targets. When the physical library is open, device.library gives visualId and instance for a primary screenshot and screen tap. Playback stays stopped.',{},[],true),
  tool('launch','Start exactly the saved revision of a library visual on the device. Read visuals_state until the target reports running.',
    {visualId,expectedRevision},['visualId','expectedRevision']),
  tool('stop','Stop the specified running visual instance. Read visuals_state to confirm it has stopped.',
    {visualId,instanceId:str},['visualId','instanceId']),
  tool('control','For the physical library use device.library.visualId and instance as instanceId from visuals_input_targets, control screen, action pointer and event {type:"tap",x,y} normalized to the primary display. Recheck after a screen change. For a playing visual use E1–E4: rotate, click or long. K1/K3: click or long. K2/K4/S1: click. For canvas gestures use control screen, action pointer, and event. Parameter trials change the running picture. Use visuals_write_text and visuals_save to keep a trial.',
    {visualId,instanceId:str,control:{type:'string',enum:['E1','E2','E3','E4','K1','K2','K3','K4','S1','screen']},
      action:{type:'string',enum:['rotate','click','long','pointer']},event:{type:'object',description:'Use type tap/long_press with x,y, drag with x,y,toX,toY, swipe with direction up/down/left/right (optional x,y,distance), or pointer with events [{type,x,y,pointerId,atMs}]. Coordinates 0..1. Timings in ms (durationMs or cumulative atMs up to 2000). Complete each pointerdown with pointerup or pointercancel, optional pointermove, max 128 samples, 10 contacts. Optional pointerType touch/mouse/pen. Verify the result from state or a screenshot.'},delta:{type:'integer',minimum:-32,maximum:32}},['visualId','instanceId','control','action']),
  tool('screenshot','Capture the foreground My Visuals library with screen primary, or the playing visual displays subject to Multi-screen and system privacy.',
    {...recordingFields,screen:{type:'string',description:'Optional: primary, all, hdmi, or an HDMI connector such as HDMI-A-1.'}},[],true),
  tool('import','Import .visual package bytes into the approved library. Send at most 128 KiB per call as standard base64. For a larger package send sequential chunks with the same filename, operationId, total size and full-file SHA-256. Use the returned nextOffset. Retrying the same chunk uses its original offset and bytes.',
    {name:{type:'string',pattern:'^[^/\\\\]+\\.visual$'},dataBase64:{type:'string',minLength:4,maxLength:Math.ceil(chunkLimit/3)*4},operationId:op,
      offset:{type:'integer',minimum:0},size:{type:'integer',minimum:1,maximum:visualPackageLimit},sha256:{type:'string',pattern:'^[a-f0-9]{64}$'}},['name','dataBase64','operationId'])
];
export const visualToolNames = new Set(visualTools.map(t=>t.name));
export const visualSessionTools = new Set(['terminal_connect','terminal_events','terminal_disconnect','ai_capabilities','ai_report']);
export const visualGuidance = 'For a My Visuals invitation, read ai_capabilities and visuals_state. Use visuals_list, visuals_open, visuals_create or visuals_import. Edit with visuals_read_text and visuals_write_text, apply visuals_preview, inspect visuals_observe, and use visuals_save. After the user explicitly confirms discarding a draft, call visuals_discard with its current draftRevision. With device access, use visuals_launch, visuals_control, visuals_screenshot and visuals_stop. Read visuals_state or visuals_input_targets to confirm the real target and output.';
const deviceTools = new Set(['visuals_launch','visuals_stop','visuals_control','visuals_screenshot']);
export function allowsVisual(name,capabilities) {
  return capabilities?.visuals === true && capabilities.scope === 'library' && visualToolNames.has(name) &&
    (!deviceTools.has(name) || capabilities.visualDevice === true) &&
    (name !== 'visuals_discard' || capabilities.visualDiscard === true) &&
    (name !== 'visuals_screenshot' || capabilities.screenshots === true) &&
    (!['visuals_create','visuals_import'].includes(name) || capabilities.visualAuthoring === true);
}
const legacyVisualMethods = {
  visuals_list:'apps_list',visuals_state:'apps_state',visuals_open:'apps_open',visuals_read_text:'apps_read_text',
  visuals_write_text:'apps_write_text',visuals_preview:'apps_publish_preview',visuals_observe:'apps_observe',
  visuals_save:'apps_save',visuals_input_targets:'apps_input_targets'
};
function invalidVisualInput() {throw Object.assign(Error('Invalid visual tool arguments.'),{code:'invalid_data'});}
export function visualWireCall(name,args) {
  const definition = visualTools.find(tool => tool.name === name);
  if (!definition || !args || typeof args !== 'object' || Array.isArray(args)) invalidVisualInput();
  const {properties,required} = definition.inputSchema;
  if (Object.keys(args).some(k=>!Object.hasOwn(properties,k)) || required.some(k=>!Object.hasOwn(args,k))) invalidVisualInput();
  for (const [key,value] of Object.entries(args)) {
    const type = value === null ? 'null' : Number.isSafeInteger(value) ? 'integer' : typeof value;
    if (![properties[key].type].flat().includes(type) || properties[key].enum && !properties[key].enum.includes(value)) invalidVisualInput();
  }
  if (args.operationId !== undefined && !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(args.operationId)) invalidVisualInput();
  if (args.visualId !== undefined && !args.visualId.trim()) invalidVisualInput();
  if (['visuals_launch','visuals_discard'].includes(name) && !/^[a-f0-9]{64}$/.test(args.expectedRevision)) invalidVisualInput();
  if (name === 'visuals_discard') {
    if (!args.workspaceId.trim() || args.workspaceId.length>128) invalidVisualInput();
    if (args.confirmed !== true) throw Object.assign(Error('Ask the user before discarding this draft.'),{code:'confirmation_required'});
  }
  if (deviceTools.has(name) && args.instanceId !== undefined && !args.instanceId.trim()) invalidVisualInput();
  if (name === 'visuals_control') {
    const encoder = args.control.startsWith('E');
    if (args.control === 'screen') {
      if (args.action!=='pointer' || args.delta!==undefined || !['tap','long_press','drag','swipe','pointer'].includes(args.event?.type)) invalidVisualInput();
    } else if (args.action==='pointer' || args.event!==undefined) invalidVisualInput();
    else if (args.action === 'rotate'
      ? !encoder || !Number.isSafeInteger(args.delta) || !args.delta || Math.abs(args.delta) > 32
      : args.delta !== undefined || args.action === 'long' && !encoder && !['K1','K3'].includes(args.control)) invalidVisualInput();
  }
  if (name === 'visuals_screenshot' && args.screen !== undefined && !/^(all|primary|hdmi|HDMI-[A-Za-z0-9-]{1,32})$/.test(args.screen)) invalidVisualInput();
  if (name === 'visuals_create' && (!args.name.trim() || [...args.name.trim()].length > 80)) invalidVisualInput();
  if (name === 'visuals_import') {
    if (!/^[^/\\\x00-\x1f\x7f]+\.visual$/.test(args.name) || Buffer.byteLength(args.name)>255 || !args.dataBase64.length ||
        args.dataBase64.length>Math.ceil(chunkLimit/3)*4) invalidVisualInput();
    const bytes = Buffer.from(args.dataBase64,'base64'), offset = args.offset ?? 0, size = args.size ?? bytes.length;
    if (!bytes.length || bytes.length>chunkLimit || bytes.toString('base64') !== args.dataBase64 ||
        offset<0 || size<1 || size>visualPackageLimit || offset+bytes.length>size ||
        (offset>0 || bytes.length<size) && (args.size===undefined || args.sha256===undefined) ||
        args.sha256!==undefined && !/^[a-f0-9]{64}$/.test(args.sha256)) invalidVisualInput();
    if (!offset && bytes.length === size && args.sha256 && visualHash('sha256').update(bytes).digest('hex') !== args.sha256)
      throw Object.assign(Error('Visual package SHA-256 does not match.'),{code:'digest_mismatch'});
  }
  if (args.maxSide!==undefined && (args.maxSide<1 || args.maxSide>1024) || args.generation!==undefined && args.generation<1) invalidVisualInput();
  const {visualId,...rest}=args;
  return {name:legacyVisualMethods[name] || name,arguments:visualId === undefined ? rest : {...rest,appId:visualId}};
}
function visualFields(value) {
  if (Array.isArray(value)) return value.map(visualFields);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k,v])=>[
    k==='app' ? 'visual' : ['appId','visual_id'].includes(k) ? 'visualId' : k,visualFields(v)
  ]));
}
export function visualResult(value) {
  const content=value.content.map(item=>{
    if (item.type!=='text') return item;
    try {return {...item,text:JSON.stringify(visualFields(JSON.parse(item.text)))};}
    catch {return item;}
  });
  return {content,...(value.structuredContent ? {structuredContent:visualFields(value.structuredContent)} : {}),...(value.isError ? {isError:true} : {})};
}
