import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes} from 'node:crypto';
import {mkdtempSync, rmSync, readdirSync, chmodSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const [major, minor] = process.versions.node.split('.').map(Number);
const supported = major > 22 || major === 22 && minor >= 13;
const {createRemoteRouter} = supported ? await import('../src/remote-router.mjs') : {};
const {createRemoteCredentialStore} = await import('../src/remote-credentials.mjs');
const {DatabaseSync} = supported ? await import('node:sqlite') : {};
const day = 86400000;
const owner = ['https://mcp.example', 'paired-identity', 'chatgpt-client'];

test('connections, receipts and credentials leave 90 days after last use; legacy rows start at upgrade', {skip: !supported}, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'vrch-router-retention-'));
  const filename = join(directory, 'connections.sqlite'), credentialDirectory = join(directory, 'credentials'), encryptionKey = randomBytes(32);
  const legacy = new DatabaseSync(filename);
  legacy.exec("CREATE TABLE connections(id TEXT PRIMARY KEY, owner TEXT NOT NULL, attempt TEXT NOT NULL, invitation_hash TEXT NOT NULL, device TEXT NOT NULL, origin TEXT NOT NULL, phase TEXT NOT NULL, code TEXT, capabilities TEXT, UNIQUE(owner,attempt)); CREATE TABLE operations(connection TEXT NOT NULL, id TEXT NOT NULL, action TEXT NOT NULL, digest TEXT NOT NULL, phase TEXT NOT NULL, result TEXT, PRIMARY KEY(connection,id));");
  const refs = ['a'.repeat(32), 'b'.repeat(32)];
  for (const ref of refs) {
    legacy.prepare('INSERT INTO connections(id,owner,attempt,invitation_hash,device,origin,phase) VALUES(?,?,?,?,?,?,?)').run(ref, JSON.stringify(owner), ref, 'h', 'registered-130', 'https://device.example', 'disconnected');
    legacy.prepare("INSERT INTO operations VALUES(?,?,'apps_save','d','succeeded','{}')").run(ref, 'op-' + ref);
    createRemoteCredentialStore({directory: credentialDirectory, key: encryptionKey, binding: {issuer: owner[0], principal: owner[1], oauthClientId: owner[2], deviceId: 'registered-130', channel: 'apps', connectionRef: ref}})
      .write({credential: 'secret', requestId: 'r', expires: 0, offset: 0, stream: ''});
  }
  legacy.close(); chmodSync(filename, 0o600);
  let now = Date.UTC(2026, 11, 7);
  const open = () => createRemoteRouter({filename, credentialDirectory, encryptionKey, resolveRegisteredTarget: async () => {throw new Error('unused');}, clock: () => now});
  const count = table => {const db = new DatabaseSync(filename); try {return db.prepare('SELECT COUNT(*) AS count FROM ' + table).get().count;} finally {db.close();}};
  let router = await open();
  try {
    assert.equal(count('connections'), 2, 'legacy connections are kept at upgrade');
    now += 60 * day;
    const db = new DatabaseSync(filename); db.prepare('UPDATE connections SET last_used=? WHERE id=?').run(now, refs[1]); db.close();
    now += 31 * day; router.sweep();
    assert.equal(count('connections'), 1); assert.equal(count('operations'), 1);
    assert.equal(readdirSync(credentialDirectory).length, 1, 'the forgotten connection credential is removed');
    now += 60 * day; router.close(); router = await open();
    assert.equal(count('connections'), 0, 'startup also applies the period');
    assert.equal(count('operations'), 0); assert.equal(readdirSync(credentialDirectory).length, 0);
  } finally {router.close(); rmSync(directory, {recursive: true, force: true});}
});

