'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { tempDbFile, makeFakeNeon, loadStore } = require('./helpers');

const sample = n => ({ id: `a${n}`, name: `file${n}.zip`, mimeType: 'application/zip', size: 3, description: '', createdBy: 'me@example.com', contentBase64: 'YWJj', createdAt: new Date(2026, 0, 1, 0, 0, n).toISOString() });

test('postgres store: artifacts live in their own table, not in the workspace document', async () => {
  const fake = makeFakeNeon();
  const store = loadStore({ fake });
  await store.readStore();
  await store.addArtifact(sample(1));
  assert.equal(fake.table.artifacts.length, 1);
  assert.equal(fake.table.row.artifacts?.length || 0, 0, 'zip content is not stored in the JSON document');
  const list = await store.listArtifacts();
  assert.equal(list[0].name, 'file1.zip');
  assert.equal(list[0].contentBase64, undefined, 'listing never returns file content');
  assert.equal((await store.getArtifact('a1')).contentBase64, 'YWJj');
  assert.equal(await store.getArtifact('missing'), null);
});

test('postgres store: findUser reads users without loading the workspace', async () => {
  const fake = makeFakeNeon();
  const store = loadStore({ fake });
  await store.readStore();
  await store.updateStore(db => { db.users.push({ id: 'u1', email: 'a@b.co', role: 'user' }); });
  assert.equal((await store.findUser('u1')).email, 'a@b.co');
  assert.equal(await store.findUser('nope'), null);
});

test('file store: artifacts round-trip and the seed workspace is empty', async () => {
  const store = loadStore({ dbFile: tempDbFile() });
  const db = await store.readStore();
  assert.deepEqual([db.employees, db.tasks, db.approvals, db.projects, db.activity], [[], [], [], [], []]);
  await store.addArtifact(sample(2));
  assert.equal((await store.getArtifact('a2')).name, 'file2.zip');
});

test('session tokens carry exact issue time so sign-in right after sign-out is accepted', () => {
  process.env.SESSION_SECRET = 'x'.repeat(40);
  delete require.cache[require.resolve('../server/src/security')];
  const { signToken, verifyToken } = require('../server/src/security');
  const logoutAt = Date.now();
  const token = signToken({ id: 'u', email: 'a@b.co' });
  const session = verifyToken(token);
  assert.ok(session.issuedAtMs >= logoutAt, 'a token issued after logout is newer than sessionsValidAfter');
});
