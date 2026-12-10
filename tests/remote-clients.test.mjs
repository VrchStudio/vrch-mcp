import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer, request} from 'node:http';
import {startWebClientMetadata, WEB_CLIENTS} from '../remote/clients.mjs';
import {createRemoteHTTPHandler} from '../src/remote-http.mjs';

const [chatGPT, claude] = WEB_CLIENTS;
const published = client => Response.json({
  client_id: client.id, redirect_uris: [client.callback, 'http://localhost/callback'],
  token_endpoint_auth_methods_supported: ['none', 'private_key_jwt']
});

test('selected web clients use verified published identities and exact hosted callbacks', async t => {
  const seen = [];
  const loader = startWebClientMetadata({fetchImpl: async (url, options) => {
    seen.push(url);
    assert.equal(options.redirect, 'error');
    const client = WEB_CLIENTS.find(value => value.id === url);
    assert(client);
    return published(client);
  }});
  t.after(() => loader.close());
  await loader.ready;

  assert.equal(loader.clients.size, 2);
  for (const client of WEB_CLIENTS) assert.deepEqual(loader.clients.get(client.id).redirectUris, [client.callback]);
  assert.deepEqual(seen.sort(), WEB_CLIENTS.map(value => value.id).sort());
});

test('bad metadata stays unavailable without disabling the other client', async t => {
  for (const fault of ['network', 'identity', 'callback', 'method', 'oversized']) {
    const loader = startWebClientMetadata({fetchImpl: async url => {
      const client = WEB_CLIENTS.find(value => value.id === url);
      if (client === chatGPT) return published(client);
      if (fault === 'network') throw Error('network unavailable');
      if (fault === 'oversized') return new Response('x'.repeat(65537));
      return Response.json({
        client_id: fault === 'identity' ? 'https://other.example' : url,
        redirect_uris: [fault === 'callback' ? 'https://other.example/callback' : client.callback],
        token_endpoint_auth_method: fault === 'method' ? 'client_secret_basic' : 'none'
      });
    }});
    t.after(() => loader.close());
    await loader.ready;
    assert.deepEqual([...loader.clients.keys()], [chatGPT.id]);
    loader.close();
  }
});

const [major, minor] = process.versions.node.split('.').map(Number);
const supportsSQLite = major > 22 || major === 22 && minor >= 13;

test('ChatGPT authorization recovers in the same HTTP server after a sustained metadata failure',
  {skip: !supportsSQLite, timeout: 5000}, async t => {
    const {createPairingAuthorization} = await import('../src/remote-auth.mjs');
    const allowRecovery = Promise.withResolvers(), firstAlert = Promise.withResolvers(), recovered = Promise.withResolvers();
    const events = [];
    let chatAttempts = 0, claudeAttempts = 0;
    const loader = startWebClientMetadata({
      retryDelaysMs: [2, 4],
      report(event) {
        events.push(event);
        if (event.event === 'oauth_client_metadata_unavailable') firstAlert.resolve(event);
        if (event.event === 'oauth_client_metadata_recovered') recovered.resolve(event);
      },
      async fetchImpl(url) {
        if (url === claude.id) {
          claudeAttempts++;
          return published(claude);
        }
        assert.equal(url, chatGPT.id);
        switch (++chatAttempts) {
          case 1: return new Response('do not log response contents', {status: 503});
          case 2: throw Error('do not log upstream exceptions');
          case 3: return new Response('invalid upstream JSON');
          case 4: return Response.json({client_id: url, redirect_uris: ['https://wrong.example'], token_endpoint_auth_method: 'none'});
          case 5: return new Response(null, {status: 403});
          default: await allowRecovery.promise; return published(chatGPT);
        }
      }
    });
    t.after(() => {loader.close(); allowRecovery.resolve();});

    await loader.ready;
    const issuer = 'https://mcp.example', resource = issuer + '/synth';
    const auth = createPairingAuthorization({
      filename: ':memory:', issuer, resource, clients: loader.clients, verifyPairing: async () => null
    });
    const handler = createRemoteHTTPHandler({auth, resource, handleMCP: async () => {}});
    const server = createServer(handler);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(async () => {
      handler.close();
      await new Promise(resolve => server.close(resolve));
      auth.close();
    });

    function authorize(client, redirect = client.callback) {
      const query = new URLSearchParams({
        response_type: 'code', client_id: client.id, redirect_uri: redirect,
        code_challenge: 'a'.repeat(43), code_challenge_method: 'S256',
        scope: 'vrch:mcp', state: 'test-state', resource
      });
      return new Promise((resolve, reject) => {
        const req = request({hostname: '127.0.0.1', port: server.address().port,
          path: '/authorize?' + query, headers: {Host: 'mcp.example'}}, res => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', part => {body += part;});
          res.on('end', () => resolve({status: res.statusCode, location: res.headers.location, body}));
        });
        req.on('error', reject);
        req.end();
      });
    }

    const blocked = await authorize(chatGPT);
    assert.equal(blocked.status, 400);
    assert.equal(JSON.parse(blocked.body).error, 'invalid_client');
    assert.equal((await authorize(claude)).status, 303);
    const alert = await firstAlert.promise;
    assert.deepEqual(alert, {level: 'error', event: 'oauth_client_metadata_unavailable', client: 'ChatGPT',
      attempts: 5, retry_in_ms: 4, reason: 'http_error', status: 403});
    assert.deepEqual(events.map(event => event.reason),
      ['http_error', 'fetch_error', 'invalid_document', 'invalid_metadata', 'http_error']);
    assert.equal(events[0].status, 503);
    assert(!JSON.stringify(events).includes('do not log'));

    allowRecovery.resolve();
    assert.deepEqual(await recovered.promise, {
      level: 'info', event: 'oauth_client_metadata_recovered', client: 'ChatGPT', attempts: 6
    });
    assert.equal(claudeAttempts, 1);
    const result = await authorize(chatGPT);
    assert.equal(result.status, 303);
    assert.match(result.location, /^\/pair\/[A-Za-z0-9_-]{43}$/);
    const wrong = await authorize(chatGPT, 'https://wrong.example');
    assert.equal(wrong.status, 400);
    assert.equal(JSON.parse(wrong.body).error, 'invalid_redirect_uri');
  });
