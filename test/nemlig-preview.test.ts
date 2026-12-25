import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { NemligClient } from '../src/modules/nemlig/client.js';
import { registerNemligWriteTools } from '../src/modules/nemlig/tools.js';

async function setup() {
  const server = new McpServer({ name: 'test', version: '1' });
  const grocery = new NemligClient('test', 'test', async () => { throw new Error('No network'); });
  const state = { raw: { BasketId: 'original' } as Record<string, unknown>, lines: [{ productId: 7, name: 'Milk', quantity: 2 }], writes: 0 };
  grocery.basket = async () => ({ lines: state.lines, raw: state.raw });
  grocery.add = async () => { state.writes++; return 3; };
  grocery.setQuantity = async () => { state.writes++; };
  grocery.clear = async () => { state.writes++; return 1; };
  registerNemligWriteTools(server, () => grocery);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await server.connect(st);
  await client.connect(ct);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]!.text;
    return { text, error: !!res.isError, previewId: text.match(/previewId=([a-f0-9-]+)/)?.[1] };
  };
  return { state, call, close: async () => { await client.close(); await server.close(); } };
}

test('add, set and clear require one matching preview per edit', async (t) => {
  const { state, call, close } = await setup();
  t.after(close);
  for (const [name, args] of [
    ['nemlig_add', { productId: 7 }], ['nemlig_set_quantity', { productId: 7, quantity: 0 }], ['nemlig_clear', {}],
  ] as const) {
    const before = state.writes;
    assert.ok((await call(name, { ...args, confirm: true })).error);
    const preview = await call(name, args);
    assert.match(preview.text, /PREVIEW/);
    assert.ok(preview.previewId);
    assert.equal(state.writes, before);
    const approved = { ...args, confirm: true, previewId: preview.previewId };
    const results = await Promise.all([call(name, approved), call(name, approved)]);
    assert.equal(results.filter((r) => !r.error).length, 1);
    assert.ok((await call(name, approved)).error);
    assert.equal(state.writes, before + 1);
  }
});

test('changed arguments, a changed basket or a stale preview stop the edit', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const { state, call, close } = await setup();
  t.after(close);
  const add = await call('nemlig_add', { productId: 7 });
  assert.ok((await call('nemlig_add', { productId: 8, confirm: true, previewId: add.previewId })).error);
  const clear = await call('nemlig_clear');
  state.lines[0]!.quantity++;
  assert.ok((await call('nemlig_clear', { confirm: true, previewId: clear.previewId })).error);
  const stale = await call('nemlig_clear');
  t.mock.timers.tick(300_001);
  assert.ok((await call('nemlig_clear', { confirm: true, previewId: stale.previewId })).error);
  assert.equal(state.writes, 0);
});

test('the same lines in a different or unidentifiable basket cannot consume approval', async t => {
  const { state, call, close } = await setup();
  t.after(close);
  for (const replacement of [{ BasketId: 'other' }, {}, { BasketId: 'original', basketId: 'other' }]) {
    state.raw = { BasketId: 'original' };
    const preview = await call('nemlig_add', { productId: 7 });
    assert.ok(preview.previewId);
    state.raw = replacement;
    const args = { productId: 7, confirm: true, previewId: preview.previewId };
    assert.ok((await call('nemlig_add', args)).error);
    state.raw = { BasketId: 'original' };
    assert.ok((await call('nemlig_add', args)).error);
    assert.equal(state.writes, 0);
  }
});

test('a preview needs a stable basket ID, never a generic object ID', async t => {
  const { state, call, close } = await setup();
  t.after(close);
  for (const raw of [{}, { Id: 31 }, { BasketId: '  ' }, { basketId: 0 }, { BasketId: {} }]) {
    state.raw = raw;
    assert.ok((await call('nemlig_add', { productId: 7 })).error);
  }
  state.raw = { basketId: 91 };
  assert.ok((await call('nemlig_add', { productId: 7 })).previewId);
  assert.equal(state.writes, 0);
});
