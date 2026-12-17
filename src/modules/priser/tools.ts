/**
 * Unified Danish electronics & retail price comparison MCP tools:
 *   - `priser_search`  — search Prisjagt.dk, Komplett.dk, Elgiganten.dk & Power.dk in parallel
 *   - `priser_offers`  — full multi-store offer breakdown via Prisjagt.dk (incl. Proshop, Komplett, Elgiganten, etc.)
 *   - `priser_product` — detailed specs, stock & pricing for a specific product from any of the 4 sources
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatDkk } from '../../core/format.js';
import { fail, ok } from '../../core/result.js';
import {
  PRISER_SOURCES,
  PRISER_SOURCE_LABELS,
  PriserClient,
  PriserItem,
  PriserSource,
} from './client.js';

const SOURCE_ENUM = z.enum(PRISER_SOURCES);

function formatItemLine(item: PriserItem, showSource: boolean): string {
  const priceStr = item.priceDkk !== undefined ? formatDkk(item.priceDkk) : 'pris på siden';
  const beforeStr = item.beforePriceDkk !== undefined ? ` (før ${formatDkk(item.beforePriceDkk)})` : '';
  const clubStr = item.clubPriceDkk !== undefined ? ` · kundeklub ${formatDkk(item.clubPriceDkk)}` : '';
  const stockStr = item.stockText ? ` · ${item.stockText}` : '';
  const tag = showSource ? `[${item.source}:${item.id}]` : `[${item.id}]`;
  const parts = [`- ${tag} ${item.title} — **${priceStr}**${beforeStr}${clubStr}${stockStr}`];
  if (item.summary) parts.push(`  ${item.summary}`);
  parts.push(`  ${item.url}`);
  return parts.join('\n');
}

export function registerPriserTools(server: McpServer, client: PriserClient = new PriserClient()): void {
  server.registerTool(
    'priser_search',
    {
      title: 'Search Danish retail & electronics prices',
      description:
        'Search live Danish product prices in DKK across Prisjagt.dk (indexes 100+ Danish shops including Proshop, Komplett, Elgiganten, Power, CompuMail & Føniks), Komplett.dk (official UCP catalog), Elgiganten.dk, and Power.dk. Use priser_offers on any Prisjagt ID to see every shop price side-by-side.',
      inputSchema: {
        query: z.string().min(2).max(120).describe('Product search query, e.g. "rtx 5060 laptop", "airpods pro", "lego technic"'),
        sources: z
          .array(SOURCE_ENUM)
          .optional()
          .describe('Optional subset of sources: prisjagt, komplett, elgiganten, power (default: all 4)'),
        minPrice: z.number().min(0).optional().describe('Minimum price in DKK'),
        maxPrice: z.number().min(0).optional().describe('Maximum price in DKK'),
        inStockOnly: z.boolean().optional().describe('Exclude items explicitly marked out of stock'),
        sort: z
          .enum(['relevance', 'price_asc', 'price_desc'])
          .default('relevance')
          .describe('Sort results by relevance (grouped by source) or price'),
        limitPerSource: z.number().int().min(1).max(10).default(5).describe('Max hits per source (default 5)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const res = await client.search(args.query, {
          sources: args.sources,
          minPrice: args.minPrice,
          maxPrice: args.maxPrice,
          inStockOnly: args.inStockOnly,
          limitPerSource: args.limitPerSource,
        });

        const lines: string[] = [`Danske priser for "${res.query}" (${res.items.length} fund):`];
        const errEntries = Object.entries(res.sourceErrors) as [PriserSource, string][];

        if (!res.items.length) {
          lines.push('', 'Ingen produkter matchede søgningen med de valgte filtre.');
        } else if (args.sort === 'price_asc' || args.sort === 'price_desc') {
          const sorted = [...res.items].sort((a, b) => {
            const pa = a.priceDkk ?? (args.sort === 'price_asc' ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY);
            const pb = b.priceDkk ?? (args.sort === 'price_asc' ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY);
            return args.sort === 'price_asc' ? pa - pb : pb - pa;
          });
          lines.push('');
          for (const item of sorted) lines.push(formatItemLine(item, true));
        } else {
          const grouped = new Map<PriserSource, PriserItem[]>();
          for (const item of res.items) {
            const arr = grouped.get(item.source) ?? [];
            arr.push(item);
            grouped.set(item.source, arr);
          }
          for (const [src, list] of grouped) {
            lines.push('', `### ${PRISER_SOURCE_LABELS[src]} (${list.length})`);
            for (const item of list) lines.push(formatItemLine(item, false));
          }
        }

        if (res.items.some((i) => i.source === 'prisjagt')) {
          lines.push(
            '',
            'Tip: Brug `priser_offers` med et Prisjagt-ID for at se priser fra alle danske butikker (inkl. Proshop, Komplett, Elgiganten, CompuMail m.fl.) side om side.',
          );
        }

        if (errEntries.length) {
          lines.push(
            '',
            `Bemærk: ${errEntries.map(([s, m]) => `${PRISER_SOURCE_LABELS[s]} svarede ikke (${m})`).join('; ')}.`,
          );
        }

        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'priser_offers',
    {
      title: 'Compare Danish shop offers for a product (Prisjagt.dk)',
      description:
        'Fetch all current Danish store offers for a product via Prisjagt.dk — compares prices (excl./incl. shipping) and stock status across Proshop, Komplett, Elgiganten, Power, CompuMail, Føniks, CDON and more.',
      inputSchema: {
        productId: z
          .union([z.number().int().positive(), z.string().min(1)])
          .describe('Prisjagt product ID from priser_search (e.g. 14604268) or full prisjagt.dk product URL'),
        inStockOnly: z.boolean().optional().describe('Only show shops currently in stock'),
        store: z.string().optional().describe('Optional store name filter, e.g. "Proshop", "Komplett", "Elgiganten"'),
        limit: z.number().int().min(1).max(40).default(20).describe('Max store offers to display (default 20)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const res = await client.getPrisjagtOffers(args.productId);
        let offers = res.offers;
        if (args.inStockOnly) offers = offers.filter((o) => o.inStock === true);
        if (args.store?.trim()) {
          const needle = args.store.trim().toLowerCase();
          offers = offers.filter((o) => o.store.toLowerCase().includes(needle));
        }
        const shown = offers.slice(0, args.limit);

        const header = [
          `**${res.title}** (Prisjagt #${res.id})`,
          [
            res.brand ? `Mærke: ${res.brand}` : undefined,
            res.category ? `Kategori: ${res.category}` : undefined,
          ]
            .filter(Boolean)
            .join(' · '),
          res.url,
        ].filter(Boolean);

        if (!shown.length) {
          return ok([...header, '', 'Ingen butikstilbud matchede de valgte filtre.'].join('\n'));
        }

        const lines = shown.map((o) => {
          const base = o.priceExclShippingDkk !== undefined ? formatDkk(o.priceExclShippingDkk) : '? kr.';
          const ship =
            o.priceInclShippingDkk !== undefined && o.priceInclShippingDkk !== o.priceExclShippingDkk
              ? ` (inkl. fragt ${formatDkk(o.priceInclShippingDkk)})`
              : o.priceInclShippingDkk !== undefined
                ? ' (fri fragt / inkl. fragt)'
                : ' (fragt ukendt)';
          const stock = o.stockStatus ? ` · ${o.stockStatus}` : '';
          const titleNote = o.offerTitle && o.offerTitle.toLowerCase() !== res.title.toLowerCase() ? ` — ${o.offerTitle}` : '';
          const link = o.url ? `\n  ${o.url}` : '';
          return `- **${o.store}**: ${base}${ship}${stock}${titleNote}${link}`;
        });

        return ok([...header, '', `Butikstilbud (${shown.length} af ${offers.length}):`, ...lines].join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'priser_product',
    {
      title: 'Get detailed Danish product specs & stock',
      description:
        'Fetch full product details, pricing, GTIN/model number, stock/Click & Collect availability, and description for a single product from Komplett.dk, Elgiganten.dk, Power.dk, or Prisjagt.dk.',
      inputSchema: {
        source: SOURCE_ENUM.describe('Source store: komplett, elgiganten, power, or prisjagt'),
        id: z.string().min(1).max(120).describe('Product ID from priser_search (or Prisjagt URL when source="prisjagt")'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ source, id }) => {
      try {
        const p = await client.getProduct(source, id);
        const lines: string[] = [
          `**${p.title}** (${PRISER_SOURCE_LABELS[p.source]} #${p.id})`,
          [
            p.priceDkk !== undefined ? `Pris: **${formatDkk(p.priceDkk)}**` : undefined,
            p.beforePriceDkk !== undefined ? `Førpris: ${formatDkk(p.beforePriceDkk)}` : undefined,
            p.clubPriceDkk !== undefined ? `Kundeklub: ${formatDkk(p.clubPriceDkk)}` : undefined,
          ]
            .filter(Boolean)
            .join(' · '),
          [
            p.brand ? `Mærke: ${p.brand}` : undefined,
            p.category ? `Kategori: ${p.category}` : undefined,
            p.modelNumber ? `Modelnr.: ${p.modelNumber}` : undefined,
            p.gtin ? `GTIN/EAN: ${p.gtin}` : undefined,
          ]
            .filter(Boolean)
            .join(' · '),
          p.stockText ? `Lagerstatus: ${p.stockText}` : undefined,
          p.rating ? `Bedømmelse: ${p.rating.average}/5 (${p.rating.count} anmeldelser)` : undefined,
          p.url,
        ].filter((l): l is string => Boolean(l));

        if (p.highlights?.length) {
          lines.push('', 'Specifikationer / highlights:', ...p.highlights.map((h) => `- ${h}`));
        }
        if (p.description && (!p.highlights?.length || p.description !== p.highlights[0])) {
          lines.push('', p.description);
        }
        if (p.offers?.length) {
          lines.push(
            '',
            `Butikstilbud (${p.offers.length} — brug priser_offers for fuld liste):`,
            ...p.offers.slice(0, 8).map((o) => {
              const price = o.priceExclShippingDkk !== undefined ? formatDkk(o.priceExclShippingDkk) : '? kr.';
              return `- ${o.store}: ${price}${o.stockStatus ? ` · ${o.stockStatus}` : ''}`;
            }),
          );
        }

        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
