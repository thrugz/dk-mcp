import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NemligClient } from '../src/modules/nemlig/client.js';

function setup(reply: () => Response) {
  const calls: string[] = [];
  const client = new NemligClient('test', 'test', async (url) => {
    const path = new URL(String(url)).pathname;
    calls.push(path);
    if (path.endsWith('/AntiForgery')) return Response.json({ Value: 'fake' });
    if (path.endsWith('/Token')) return Response.json({ access_token: 'fake' });
    if (path.endsWith('/login')) return Response.json({ IsLoggedIn: true, MergeSuccessful: true });
    if (path.endsWith('/GetCurrentUser')) return Response.json({ DebitorId: 7 });
    if (path.endsWith('/GetBasket')) return Response.json({ BasketId: 'test', Lines: [{ Id: 2, Quantity: 1 }] });
    if (path.endsWith('/AddToBasket')) return reply();
    return Response.json({});
  });
  return { client, calls };
}

for (const [label, reply] of Object.entries({
  redirect: () => new Response(null, { status: 307, headers: { location: '/other' } }),
  partial: () => Response.json({}, { status: 206 }),
  refused: () => Response.json({ Success: false }),
  timeout: () => { throw new Error('private-info'); },
  unauthorized: () => new Response(null, { status: 401 }),
  malformed: () => new Response('<html>unexpected</html>'),
})) {
  test('stop after an uncertain basket write: ' + label, async () => {
    const { client, calls } = setup(reply);
    await assert.rejects(client.add(2, 1), e => /check.*basket/i.test(String(e)) && !String(e).includes('private-info'));
    assert.equal(calls.filter(p => p.endsWith('/AddToBasket')).length, 1);
    assert.equal(calls.filter(p => p.endsWith('/login')).length, 1);
    assert.ok(!calls.includes('/other'));
    const count = calls.length;
    await assert.rejects(client.basket(), /session/i);
    assert.equal(calls.length, count);
  });
}

test('do not follow a login redirect, even to another endpoint on the same host', async () => {
  const calls: string[] = [];
  const client = new NemligClient('test', 'test', async url => {
    const path = new URL(String(url)).pathname;
    calls.push(path);
    if (path.endsWith('/AntiForgery')) return Response.json({ Value: 'fake' });
    if (path.endsWith('/Token')) return Response.json({ access_token: 'fake' });
    if (path.endsWith('/login')) return new Response(null, { status: 307, headers: { location: '/other' } });
    return Response.json({});
  });
  await assert.rejects(client.basket());
  assert.equal(calls.at(-1), '/webapi/login');
});
