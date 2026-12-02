import {readJSON} from './read-json.mjs';

// Only the two selected hosted clients are fetched. Request-supplied URLs never
// become discovery targets, and native/loopback callbacks are not enabled here.
export const WEB_CLIENTS = [
  {name: 'ChatGPT', id: 'https://chatgpt.com/oauth/client.json', callback: 'https://chatgpt.com/connector_platform_oauth_redirect'},
  {name: 'Claude', id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', callback: 'https://claude.ai/api/mcp/auth_callback'}
];
const RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000];
const ALERT_AFTER = 5;

async function readPublishedClient(client, fetchImpl, shutdown) {
  const timeout = AbortSignal.timeout(10_000);
  const signal = AbortSignal.any([timeout, shutdown]);
  let response;
  try {
    response = await fetchImpl(client.id, {redirect: 'error', signal});
  } catch {
    return {reason: timeout.aborted ? 'timeout' : 'fetch_error'};
  }
  if (!response.ok) return {reason: 'http_error', status: response.status};

  let metadata;
  try {
    metadata = await readJSON(response, 65536);
  } catch {
    return {reason: timeout.aborted ? 'timeout' : 'invalid_document'};
  }
  const methods = metadata?.token_endpoint_auth_methods_supported || [metadata?.token_endpoint_auth_method];
  if (metadata?.client_id !== client.id || !Array.isArray(methods) || !methods.includes('none')
      || !Array.isArray(metadata.redirect_uris) || !metadata.redirect_uris.includes(client.callback)) {
    return {reason: 'invalid_metadata'};
  }
  return {config: {tokenEndpointAuthMethod: 'none', redirectUris: [client.callback]}};
}

export function startWebClientMetadata({fetchImpl = fetch, report = () => {}, retryDelaysMs = RETRY_DELAYS_MS} = {}) {
  const clients = new Map();
  const shutdown = new AbortController();
  const retries = new Set();

  async function attempt(client, number = 1) {
    const {config, ...failure} = await readPublishedClient(client, fetchImpl, shutdown.signal);
    if (shutdown.signal.aborted) return;
    if (config) {
      clients.set(client.id, config);
      if (number > 1) report({level: 'info', event: 'oauth_client_metadata_recovered', client: client.name, attempts: number});
      return;
    }

    const retryInMs = retryDelaysMs[Math.min(number - 1, retryDelaysMs.length - 1)];
    const alert = number === ALERT_AFTER;
    report({
      level: alert ? 'error' : 'warn',
      event: alert ? 'oauth_client_metadata_unavailable' : 'oauth_client_metadata_retry',
      client: client.name, attempts: number, retry_in_ms: retryInMs, ...failure
    });
    const timer = setTimeout(() => {
      retries.delete(timer);
      void attempt(client, number + 1);
    }, retryInMs);
    timer.unref();
    retries.add(timer);
  }

  const ready = Promise.all(WEB_CLIENTS.map(client => attempt(client)));
  return {
    clients, ready,
    close() {
      shutdown.abort();
      for (const timer of retries) clearTimeout(timer);
      retries.clear();
    }
  };
}
