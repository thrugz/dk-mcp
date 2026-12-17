import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TilbudClient } from '../src/modules/tilbud/client.js';

test('reject unknown cities before fetching and keep explicit Danish aliases', async () => {
  let n = 0;
  const c = new TilbudClient(async () => { n++; return Response.json([]); });
  await assert.rejects(c.searchOffers({ city: 'missing', query: 'kaffe' }), /city/i);
  await assert.rejects(c.listCatalogs({ city: 'constructor' }), /city/i);
  assert.equal(n, 0);
  assert.equal((await c.listCatalogs({ city: 'Århus' })).cityLabel, 'Aarhus');
  assert.equal((await c.listCatalogs({})).cityLabel, 'København');
});

test('cached flyers enter and leave the Copenhagen calendar day across DST', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-28T22:59:59Z') });
  const row = { id: 'a', dealer: { name: 'Test' }, heading: 'Kaffe', run_from: '2026-03-29', run_till: '2026-03-29' };
  let n = 0;
  const c = new TilbudClient(async () => { n++; return Response.json([row]); }, 2 * 86400000);
  const read = async () => [(await c.listCatalogs({})).catalogs.length, (await c.searchOffers({ query: 'kaffe' })).offers.length];
  assert.deepEqual(await read(), [0, 0]);
  t.mock.timers.tick(1000);
  assert.deepEqual(await read(), [1, 1]);
  t.mock.timers.tick(23 * 3600000);
  assert.deepEqual(await read(), [0, 0]);
  assert.equal(n, 2);
});

test('expired, future or invalid rows cannot appear as active deals', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-07-14T22:01:00Z') });
  const row = { id: 'a', heading: 'Kaffe', dealer: { name: 'Test' }, run_from: '2026-07-15T00:00:00', run_till: '2026-07-15T00:02:00' };
  const c = new TilbudClient(async () => Response.json([
    row, { ...row, id: 'b', run_till: '2026-07-14T22:00:59Z' },
    { ...row, id: 'c', run_from: '2026-07-15T00:01:01+02:00' },
  ]));
  assert.deepEqual((await c.searchOffers({ query: 'kaffe' })).offers.map(r => r.id), ['a']);
  let calls = 0;
  const bad = new TilbudClient(async () => Response.json(++calls === 1 ? [{ ...row, run_from: '2026-02-31' }] : []));
  await assert.rejects(bad.listCatalogs({}));
  assert.deepEqual((await bad.listCatalogs({})).catalogs, []);
});
