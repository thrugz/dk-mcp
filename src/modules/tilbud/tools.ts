/** MCP tools for Danish weekly supermarket & retail flyers (eTilbudsavis, zero-PII). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { TilbudClient, formatShortDate } from './client.js';

export function registerTilbudTools(server: McpServer, client: TilbudClient = new TilbudClient()): void {
  server.registerTool(
    'tilbud_search',
    {
      title: 'Search Danish weekly supermarket & store deals',
      description:
        'Search active weekly flyers (tilbudsaviser) across Danish stores — Netto, REMA 1000, Føtex, Bilka, Lidl, Meny, SuperBrugsen, Kvickly, 365discount, jem & fix, Bauhaus, Jysk, Imerco, etc.',
      inputSchema: {
        query: z.string().trim().min(2).max(200).describe('Danish product search, e.g. "kaffe", "smør", "oksekød", "bleer", "øl"'),
        city: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Danish city for local stores (default: København), e.g. "Aarhus", "Odense", "Aalborg"'),
        radiusKm: z.number().min(1).max(100).default(15).describe('Search radius in km'),
        store: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Optional store filter, e.g. "Netto", "REMA", "Føtex", "Bilka", "Lidl"'),
        limit: z.number().int().min(1).max(25).default(12),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const { cityLabel, offers } = await client.searchOffers(args);
        if (!offers.length) {
          return ok(`No active Danish weekly deals found for "${args.query}"${args.store ? ` at ${args.store}` : ''} near ${cityLabel}.`);
        }
        const lines = offers.map((o) => {
          const price =
            typeof o.pricing?.price === 'number'
              ? `${o.pricing.price.toLocaleString('da-DK', { minimumFractionDigits: o.pricing.price % 1 === 0 ? 0 : 2 })} kr.`
              : '?';
          const pre = typeof o.pricing?.pre_price === 'number' ? ` (før ${o.pricing.pre_price.toLocaleString('da-DK')} kr.)` : '';
          const storeName = o.dealer?.name ?? 'Ukendt butik';
          const desc = (o.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
          const dates = `${formatShortDate(o.run_from)} → ${formatShortDate(o.run_till)}`;
          return `- **${storeName}**: ${o.heading} — **${price}**${pre} (${dates})${desc ? `\n  ${desc}` : ''}`;
        });
        return ok(`Danske tilbud for "${args.query}" nær ${cityLabel} (${offers.length}):\n\n${lines.join('\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'tilbud_catalogs',
    {
      title: 'List active Danish weekly flyers (tilbudsaviser)',
      description: 'List currently running weekly flyers (tilbudsaviser) from Danish supermarkets and retail chains.',
      inputSchema: {
        city: z.string().trim().max(200).optional().describe('Danish city (default: København)'),
        radiusKm: z.number().min(1).max(100).default(15),
        store: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Optional store name filter, e.g. "Netto", "Bilka", "jem & fix"'),
        limit: z.number().int().min(1).max(30).default(15),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const { cityLabel, catalogs } = await client.listCatalogs(args);
        if (!catalogs.length) return ok(`No active flyers matched near ${cityLabel}.`);
        const lines = catalogs.map((c) => {
          const name = c.branding?.name ?? c.dealer?.name ?? 'Ukendt butik';
          const counts = [
            c.offer_count ? `${c.offer_count} tilbud` : undefined,
            c.page_count ? `${c.page_count} sider` : undefined,
          ]
            .filter(Boolean)
            .join(', ');
          return `- **${name}**${c.label ? ` — ${c.label}` : ''} (${formatShortDate(c.run_from)} → ${formatShortDate(c.run_till)})${counts ? ` | ${counts}` : ''}`;
        });
        return ok(`Aktive tilbudsaviser nær ${cityLabel} (${catalogs.length}):\n${lines.join('\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );
}
