'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { tempDbFile, makeFakeNeon, loadStore } = require('./helpers');

test('file store: update persists, audit collection exists, ping works', async () => {
  const store = loadStore({ dbFile: tempDbFile() });
  const before = await store.readStore();
  assert.ok(Array.isArray(before.audit), 'audit collection is created by normalize()');
  await store.updateStore(db => { db.projects.push({ id: 99, name: 'Test', description: '', progress: 0, color: 'blue' }); });
  assert.ok((await store.readStore()).projects.some(p => p.id === 99));
  assert.equal(await store.pingStore(), 'file');
});

test('postgres store: concurrent writers from two instances never lose an update', async () => {
  const fake = makeFakeNeon();
  const a = loadStore({ fake });
  const b = loadStore({ fake });           // a second "serverless instance" sharing the same database
  await a.readStore();                      // creates + seeds the table
  const bump = store => store.updateStore(async db => {
    db.counter = db.counter || 0;
    const seen = db.counter;
    await new Promise(r => setTimeout(r, 20)); // widen the race window
    db.counter = seen + 1;
  });
  await Promise.all([bump(a), bump(b), bump(a), bump(b)]);
  assert.equal((await a.readStore()).counter, 4);
  assert.ok(fake.table.conflicts > 0, 'the race really happened and was resolved by a retry');
  assert.equal(await a.pingStore(), 'postgres');
});

test('postgres store: gives up with a 409 after repeated conflicts', async () => {
  const fake = makeFakeNeon();
  const store = loadStore({ fake });
  await store.readStore();
  await assert.rejects(
    store.updateStore(async () => { fake.table.version += 1; }),   // someone else always wins
    error => error.status === 409
  );
});
