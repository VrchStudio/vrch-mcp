import { randomUUID as sharedVisualId } from 'node:crypto';

// Device invitations select one relay and one credential namespace for their entire lifetime.
export function deviceChannel(url) {
  const path = url.pathname.replace(/\/$/, '');
  const channels = url.searchParams.getAll('channel');
  if (channels.length > 1 || path === '/synth/target' || /^\/visuals(?:\/|$)/.test(path) && path !== '/visuals/ai') throw Object.assign(Error('Invalid device invitation.'), {code:'invalid_invitation'});
  const named = path === '/visuals/ai' ? 'visuals' : path === '/apps/ai' ? 'apps' : null;
  if (channels.length && (named && channels[0] !== named || !named && channels[0] === 'visuals'))
    throw Object.assign(Error('Invitation channel does not match its address.'), {code:'invalid_invitation'});
  return named || (channels[0] === 'apps' ? 'apps' : 'terminal');
}
export const deviceRelayPath = channel => '/vrch-ws/' + (channel === 'terminal' ? '' : channel + '-') + 'terminal-assist';
export const visualToolNames = new Set(['apps_list','apps_state','apps_input_targets','apps_open','apps_read_text','apps_write_text','apps_publish_preview','apps_save','apps_observe']);
export const visualGuidance = 'This is a device My Visuals invitation. Use apps_list and apps_open within the approved scope. Use apps_state for its workspace and preview binding, apps_read_text/apps_write_text for edits, apps_publish_preview to preview, and apps_save to save. apps_observe reads the approved visual preview.';

export class DeviceVisualRequests {
  constructor() { this.jobs = new Map(); }
  request(socket, state, name, args) {
    if (!state?.assistantCapabilities?.visuals || !visualToolNames.has(name))
      throw Object.assign(Error('This operation requires an approved My Visuals invitation.'), {code:'unsupported_capability'});
    const id = sharedVisualId();
    if (name === 'apps_save' && args.operationId === undefined) args = {...args,operationId:sharedVisualId()};
    const frame = JSON.stringify({type:'visual_call',id,name,arguments:args,epoch:state.epoch});
    if (Buffer.byteLength(frame) > 1024 * 1024) throw Object.assign(Error('Visual request exceeds 1 MiB.'), {code:'invalid_data'});
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.jobs.delete(id);
        reject(Object.assign(Error('Visual response timed out. Inspect current state before retrying.'), {code:'request_timeout'}));
      }, 90000);
      this.jobs.set(id, {resolve,reject,timer});
      try {socket.send(frame);} catch (error) {clearTimeout(timer);this.jobs.delete(id);reject(error);}
    });
  }
  handle(frame) {
    const job = this.jobs.get(frame.id);
    if (!job) return;
    clearTimeout(job.timer);
    this.jobs.delete(frame.id);
    const value = frame.result;
    if (!Array.isArray(value?.content)) {job.reject(Object.assign(Error('Invalid Visuals response.'), {code:'invalid_result'}));return;}
    // Forward only MCP result fields; preserve native image content.
    job.resolve({content:value.content,...(value.structuredContent ? {structuredContent:value.structuredContent} : {}),...(value.isError ? {isError:true} : {})});
  }
  interrupt() {
    for (const {timer,reject} of this.jobs.values()) {
      clearTimeout(timer);
      reject(Object.assign(Error('Visual request interrupted. Inspect current state before retrying.'), {code:'connection_interrupted'}));
    }
    this.jobs.clear();
  }
}
