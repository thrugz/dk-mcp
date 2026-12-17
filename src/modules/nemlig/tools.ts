/** MCP tools for nemlig.com (Danish online groceries). Checkout always stays with the user. */

import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatDkk } from '../../core/format.js';
import { fail, ok } from '../../core/result.js';
import { type NemligBasket, NemligClient } from './client.js';

export function registerNemligTools(
  server: McpServer,
  opts: { writeEnabled: boolean; allowLocalLogin?: boolean; clientFactory?: () => NemligClient },
): void {
  let cached: NemligClient | undefined;
  const getClient = () => {
    if (opts.allowLocalLogin === false) throw new Error('Local Nemlig login is disabled.');
    if (!cached?.connected) throw new Error('No active Nemlig session. Ask before connecting with nemlig_login.');
    return cached;
  };

  // Even the first login can affect a shared basket. A read must never initiate it.
  if (opts.allowLocalLogin !== false) {
    let connecting = false;
    let previewUntil = 0;
    server.registerTool(
      'nemlig_login',
      {
        title: 'Connect to Nemlig.com',
        description: 'Preview first. Login may merge baskets. Only confirm after explicit user approval.',
        inputSchema: { confirm: z.boolean().optional() },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      },
      async ({ confirm }) => {
        if (cached?.connected) return ok('Already connected to Nemlig.');
        if (connecting) return fail('A Nemlig login is already in progress.');
        if (!confirm) {
          previewUntil = Date.now() + 300_000;
          return ok('PREVIEW: Signing in may merge your Nemlig basket. Ask the user before calling with confirm=true.');
        }
        if (Date.now() >= previewUntil) return fail('Preview nemlig_login first, then ask for approval.');
        previewUntil = 0;
        connecting = true;
        try {
          const client = opts.clientFactory ? opts.clientFactory() : NemligClient.fromEnv();
          await client.connect();
          cached = client;
          return ok('Connected to Nemlig. Check the basket before editing it.');
        } catch (e) {
          return fail(e);
        } finally {
          connecting = false;
        }
      },
    );
  }

  server.registerTool(
    'nemlig_search',
    {
      title: 'Search Nemlig.com products',
      description: 'Search groceries on nemlig.com (check availability for your delivery slot on Nemlig). Returns product id, name, price, unit price, and organic label.',
      inputSchema: {
        query: z.string().min(1).describe('Danish product query, e.g. "mælk", "rugbrød", "æbler"'),
        limit: z.number().int().min(1).max(30).default(10),
        organicOnly: z.boolean().optional().describe('Only show organic (økologisk) items'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, limit, organicOnly }) => {
      try {
        const fetchLimit = organicOnly ? Math.min(60, limit * 3) : limit;
        let hits = await getClient().search(query, fetchLimit);
        if (organicOnly) hits = hits.filter((p) => p.organic).slice(0, limit);
        if (!hits.length) return ok(`No Nemlig products found for "${query}"${organicOnly ? ' (organic only)' : ''}.`);
        const lines = hits.map(
          (p) =>
            `- [${p.id}] ${p.name} | ${formatDkk(p.price)}${p.unitPrice ? ` (${p.unitPrice})` : ''}${p.organic ? ' [Øko]' : ''}`,
        );
        return ok([`Nemlig results for "${query}" (${hits.length}):`, ...lines].join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'nemlig_basket',
    {
      title: 'View Nemlig.com basket',
      description: 'Show all items currently in your nemlig.com basket and the total price.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      try {
        const b = await getClient().basket();
        if (!b.lines.length) return ok('Your Nemlig basket is empty.');
        const lines = b.lines.map(
          (l) => `- [${l.productId}] ${l.quantity}x ${l.name}${l.totalPrice !== undefined ? ` (${formatDkk(l.totalPrice)})` : ''}`,
        );
        return ok(
          [
            `Nemlig basket (${b.lines.length} lines${b.total !== undefined ? `, total ${formatDkk(b.total)}` : ''}):`,
            ...lines,
            '',
            'Checkout stays with you on https://www.nemlig.com.',
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  if (opts.writeEnabled) registerNemligWriteTools(server, getClient);
}

type Approval = { confirm?: boolean; previewId?: string };
const approval = {
  confirm: z.boolean().optional(),
  previewId: z.string().uuid().optional().describe('Single-use id from the preview, valid for five minutes'),
};
const instructions = ' Preview first, then pass the returned previewId and confirm=true only after user approval.';

export function registerNemligWriteTools(server: McpServer, getClient: () => NemligClient): void {
  let pending: { id: string; client: NemligClient; key: string; expires: number } | undefined;
  let busy = false;

  async function edit(
    request: Approval,
    action: { kind: 'add' | 'set'; productId: number; quantity: number } | { kind: 'clear' },
    run: (client: NemligClient, basket: NemligBasket) => Promise<string>,
  ) {
    if (busy) return fail('Another Nemlig edit is in progress.');
    busy = true;
    try {
      const previous = pending;
      pending = undefined;
      if (request.confirm && (!previous || previous.id !== request.previewId || previous.expires <= Date.now())) {
        return fail('Missing or expired Nemlig preview. Preview the edit again.');
      }
      const client = getClient();
      const basket = await client.basket();
      const lines = basket.lines.map((l) => [l.productId, l.quantity]);
      // Identical products and counts can belong to a different basket.
      const raw = basket.raw;
      const basketId = raw.BasketId ?? raw.basketId;
      if (('BasketId' in raw && 'basketId' in raw) ||
          !(typeof basketId === 'string' ? basketId.trim() && !/^0+$/.test(basketId.trim())
            : typeof basketId === 'number' && Number.isSafeInteger(basketId) && basketId > 0)) {
        return fail('Cannot verify Nemlig basket identity. Check the basket in the app.');
      }
      const key = JSON.stringify([action, basketId, lines]);
      if (!request.confirm) {
        if (action.kind === 'clear' && !lines.length) return ok('Your Nemlig basket is already empty.');
        const id = randomUUID();
        pending = { id, client, key, expires: Date.now() + 300_000 };
        const items = basket.lines.map((l) => `[${l.productId}] ${l.quantity}x ${l.name}`).join(', ');
        const description = action.kind === 'clear' ? 'Clear basket'
          : action.kind === 'add' ? `Add ${action.quantity}x product ${action.productId}`
          : `Set product ${action.productId} quantity to ${action.quantity}`;
        return ok(`PREVIEW: ${description}. Current basket: ${items || 'empty'}. After approval pass confirm=true and previewId=${id}`);
      }
      if (!previous || previous.client !== client || previous.key !== key || previous.expires <= Date.now()) {
        return fail('Nemlig basket or edit changed. Preview again and ask for approval.');
      }
      return ok(await run(client, basket));
    } catch (e) {
      return fail(e);
    } finally {
      busy = false;
    }
  }

  server.registerTool(
    'nemlig_add',
    {
      title: 'Add product to Nemlig basket',
      description: 'Increment a product quantity. Never places an order.' + instructions,
      inputSchema: {
        productId: z.number().int().positive().describe('Product id from nemlig_search'),
        quantity: z.number().int().min(1).max(50).default(1),
        ...approval,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    (args) => edit(args, { kind: 'add', productId: args.productId, quantity: args.quantity }, async (client) => {
      const next = await client.add(args.productId, args.quantity);
      return `Added ${args.quantity}x product ${args.productId} to your Nemlig basket (quantity is now ${next}).`;
    }),
  );

  server.registerTool(
    'nemlig_set_quantity',
    {
      title: 'Set product quantity in Nemlig basket',
      description: 'Set the exact quantity of a product (0 removes it).' + instructions,
      inputSchema: {
        productId: z.number().int().positive(),
        quantity: z.number().int().min(0).max(50),
        ...approval,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    (args) => edit(args, { kind: 'set', productId: args.productId, quantity: args.quantity }, async (client) => {
      await client.setQuantity(args.productId, args.quantity);
      return args.quantity === 0 ? `Removed product ${args.productId} from your Nemlig basket.` : `Set product ${args.productId} quantity to ${args.quantity}.`;
    }),
  );

  server.registerTool(
    'nemlig_clear',
    {
      title: 'Empty Nemlig basket',
      description: 'Remove all items from your Nemlig basket.' + instructions,
      inputSchema: approval,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    (args) => edit(args, { kind: 'clear' }, async (client, basket) => {
      const removed = await client.clear(basket);
      return `Cleared ${removed} items from your Nemlig basket.`;
    }),
  );
}
