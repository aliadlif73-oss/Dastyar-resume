/** Run: npx tsx scripts/room-path.test.ts (no network or real credentials). */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { selectedRoomMediaPath } from '../src/lib/roomMediaPath';

const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hovida-room-path-'));
Object.assign(process.env, {
  DATA_DIR: fixtureDir,
  STORAGE_DRIVER: 'fs',
  STORAGE_URL: '',
  APP_SECRET: 'room-path-isolated-test-secret',
});
delete process.env.ROOM_ICE_SERVERS;

const db = await import('../server/db');
const { encryptSecret } = await import('../server/secret');
const { roomIceFor, turnStatus } = await import('../server/turn');

try {
  assert.equal(roomIceFor('missing', 'host').relaySource, 'none');
  db.patchOrgSecrets('broken', { turn: {
    urls: 'turn:broken.example.test:3478',
    secretEnc: 'v1:invalid-fixture',
    usernameEnc: null,
    credentialEnc: null,
    ttlMin: 30,
    updatedAtISO: new Date().toISOString(),
    updatedByName: 'Fixture',
  } });
  assert.equal(turnStatus('broken').configured, true);
  assert.equal(roomIceFor('broken', 'host').relaySource, 'none');
  assert.match(roomIceFor('broken', 'candidate').note, /قابل استفاده نیست/);

  process.env.ROOM_ICE_SERVERS = JSON.stringify([
    null,
    { urls: ['turn:invalid.example.test', 'stun:fallback.example.test'] },
    { urls: 'turn:operator.example.test', username: 'test-user', credential: 'test-password' },
  ]);
  assert.equal(roomIceFor('broken', 'host').relaySource, 'operator');
  assert.equal(roomIceFor('missing', 'candidate').relaySource, 'operator');
  assert.match(roomIceFor('broken', 'candidate').note, /رلهٔ پلتفرم/);
  assert.deepEqual(roomIceFor('missing', 'host').servers[0].urls, ['stun:fallback.example.test']);

  db.patchOrgSecrets('company', { turn: {
    urls: 'turn:company.example.test:3478',
    secretEnc: encryptSecret('test-shared-key'),
    usernameEnc: null,
    credentialEnc: null,
    ttlMin: 30,
    updatedAtISO: new Date().toISOString(),
    updatedByName: 'Fixture',
  } });
  for (const role of ['host', 'candidate'] as const) {
    const ice = roomIceFor('company', role);
    assert.equal(ice.relaySource, 'company');
    assert.equal(ice.relayConfigured, true);
    assert.match(ice.servers.at(-1)?.username || '', new RegExp(`:${role}$`));
    assert.ok(!JSON.stringify(ice).includes('test-shared-key'));
    assert.ok(!JSON.stringify(ice).includes('test-password'));
  }

  process.env.ROOM_ICE_SERVERS = JSON.stringify([{ urls: 'turn:incomplete.example.test', username: 'test-user' }]);
  assert.equal(roomIceFor('missing', 'host').relaySource, 'none');
  assert.ok(roomIceFor('missing', 'host').servers.every((server) => !server.username));

  const stats = (local: string, remote: string) => new Map([
    ['t', { id: 't', type: 'transport', selectedCandidatePairId: 'p' }],
    ['p', { id: 'p', type: 'candidate-pair', localCandidateId: 'l', remoteCandidateId: 'r' }],
    ['l', { id: 'l', type: 'local-candidate', candidateType: local }],
    ['r', { id: 'r', type: 'remote-candidate', candidateType: remote }],
  ]);
  assert.equal(selectedRoomMediaPath(stats('host', 'srflx')), 'direct');
  assert.equal(selectedRoomMediaPath(stats('host', 'relay')), 'relay');
  assert.equal(selectedRoomMediaPath(stats('relay', 'host')), 'relay');
  assert.equal(selectedRoomMediaPath(stats('host', 'obscured')), 'unknown');
  const unknown = stats('host', 'srflx');
  unknown.delete('p');
  assert.equal(selectedRoomMediaPath(unknown), 'unknown');
  console.log('Room relay and selected-media-path fixtures passed.');
} finally {
  await db.flushSave();
  await fs.rm(fixtureDir, { recursive: true, force: true });
}
