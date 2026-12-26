/**
 * Public Danish REMA 1000 supermarket product & campaign deals module (zero login, zero API key).
 * Uses REMA 1000's public catalog API (`cphapp.rema1000.dk/api/v3/products`).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatDkk } from '../../core/format.js';
import { fail, ok } from '../../core/result.js';

const BASE = 'https://cphapp.rema1000.dk/api/v3';

interface RemaPrice {
  price: number;
  is_campaign?: boolean;
  is_advertised?: boolean;
  compare_unit?: string;
  compare_unit_price?: number;
}

interface RemaProduct {
  id: number;
  name: string;
  underline?: string;
  labels?: { name: string }[];
  prices?: RemaPrice[];
}

export class RemaClient {
  private cache?: { at: number; products: RemaProduct[] };

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  /** Fetch & cache REMA 1000 catalog pages (polite 30-min cache, never caches empty errors). */
  async catalog(): Promise<RemaProduct[]> {
    if (this.cache && Date.now() - this.cache.at < 30 * 60_000) return this.cache.products;
    const all: RemaProduct[] = [];
    for (let page = 1; page <= 8; page++) {
      const res = await this.fetchImpl(`${BASE}/products?per_page=100&page=${page}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        if (page === 1) throw new Error(`REMA 1000 answered HTTP ${res.status}`);
        break;
      }
      const raw: unknown = await res.json();
      const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { data?: unknown }).data : undefined;
      if (!Array.isArray(data) || !data.length) break;
      const valid = data.filter(
        (item): item is RemaProduct => Boolean(item) && typeof item === 'object' && !Array.isArray(item),
      );
      all.push(...valid);
      if (data.length < 100) break;
    }
    if (all.length > 0) {
      this.cache = { at: Date.now(), products: all };
    }
    return all;
  }

  async productById(id: number): Promise<RemaProduct> {
    if (!Number.isInteger(id) || id <= 0) throw new Error(`Invalid REMA 1000 product ID: ${id}`);
    const res = await this.fetchImpl(`${BASE}/products/${id}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`REMA 1000 answered HTTP ${res.status}`);
    }
    const raw: unknown = await res.json();
    const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { data?: unknown }).data : undefined;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error(`REMA 1000 product ${id} not found.`);
    }
    return data as RemaProduct;
  }
}

function renderRema(p: RemaProduct): string {
  const prices = Array.isArray(p.prices) ? p.prices : [];
  const campaign = prices.find((pr) => pr && (pr.is_campaign || pr.is_advertised));
  const active = campaign ?? prices[0];
  const priceStr = active && typeof active.price === 'number' && Number.isFinite(active.price) ? formatDkk(active.price) : '? kr.';
  const tag = active?.is_campaign || active?.is_advertised ? ' [TILBUD]' : '';
  const labels = (Array.isArray(p.labels) ? p.labels : [])
    .map((l) => (l && typeof l === 'object' ? l.name : undefined))
    .filter((name): name is string => typeof name === 'string' && Boolean(name));
  return `- [${p.id}] ${p.name}${p.underline ? ` (${p.underline})` : ''} | ${priceStr}${tag}${labels.length ? ` · ${labels.join(', ')}` : ''}`;
}

export function registerRemaTools(server: McpServer, client: RemaClient = new RemaClient()): void {
  server.registerTool(
    'rema_search',
    {
      title: 'Search REMA 1000 Danish grocery prices & deals',
      description: 'Search REMA 1000 Denmark products, prices in DKK, organic/dietary labels, and current campaign offers (tilbud).',
      inputSchema: {
        query: z.string().trim().max(200).optional().describe('Danish product keyword, e.g. "mælk", "kaffe", "kylling"'),
        dealsOnly: z.boolean().optional().describe('Only show active campaign / advertised deals (tilbud)'),
        limit: z.number().int().min(1).max(30).default(12),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, dealsOnly, limit }) => {
      try {
        let items = await client.catalog();
        if (dealsOnly) {
          items = items.filter((p) => Array.isArray(p.prices) && p.prices.some((pr) => pr && (pr.is_campaign || pr.is_advertised)));
        }
        if (query?.trim()) {
          const q = query.trim().toLowerCase();
          items = items.filter((p) => `${p.name ?? ''} ${p.underline ?? ''}`.toLowerCase().includes(q));
        }
        const shown = items.slice(0, limit);
        if (!shown.length) return ok(`No REMA 1000 products matched${query ? ` "${query}"` : ''}${dealsOnly ? ' (deals only)' : ''}.`);
        return ok([`REMA 1000 Denmark (${shown.length} shown):`, ...shown.map(renderRema)].join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
