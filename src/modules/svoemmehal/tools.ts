/** MCP tools for Danish public swimming pools / Svømmehaller (zero-PII). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { Svoemmehal, SvoemmehalClient } from './client.js';

const FEATURE_LABELS: Record<string, string> = {
  baner: 'Banesvømning',
  '50-meter': '50m bassin',
  udspring: 'Udspring/vipper',
  familie: 'Familie/børnebassin',
  sauna: 'Sauna',
  varmtvand: 'Varmtvandsbassin',
  rutsjebane: 'Vandrutsjebane',
};

function formatFeatures(features: string[]): string {
  return features.map((f) => (Object.hasOwn(FEATURE_LABELS, f) ? FEATURE_LABELS[f] : f)).join(', ');
}

function formatAddress(h: Svoemmehal): string {
  const postCity = [h.postal, h.area || h.city].filter(Boolean).join(' ');
  return [h.street, postCity].filter(Boolean).join(', ');
}

export function registerSvoemmehalTools(server: McpServer, client: SvoemmehalClient = new SvoemmehalClient()): void {
  server.registerTool(
    'svoemmehal_search',
    {
      title: 'Search Danish public swimming pools (svømmehaller)',
      description:
        'Find public swimming pools (svømmehaller) across Denmark by city, postcode, name, region, or facility (e.g. 50-meter, varmtvand, familie/børnebassin, sauna, udspring, rutsjebane). Includes live municipal opening hours for Copenhagen pools and official links nationwide.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('City, postcode, neighborhood, or pool name — e.g. "København", "Aarhus", "2000", "Valby", "Odense"'),
        region: z
          .enum(['hovedstaden', 'sjaelland', 'syddanmark', 'midtjylland', 'nordjylland'])
          .optional()
          .describe('Optional Danish region filter'),
        feature: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Optional facility: baner, 50-meter, varmtvand, familie, sauna, udspring, rutsjebane'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const hits = await client.search(args);
        if (!hits.length) {
          return ok('No Danish svømmehaller matched those filters. Try broadening the city or removing a facility filter.');
        }
        const lines = hits.map((h) => {
          const priceStr = h.prices.length
            ? ` | Priser: ${h.prices
                .slice(0, 2)
                .map((p) => `${p.label} ${p.amount !== undefined ? `${p.amount} kr.` : ''}`.trim())
                .join(', ')}`
            : '';
          const hoursHint = h.hours.length ? ` | Live åbningstider tilgængelige (${h.hoursSource ?? 'officiel'})` : '';
          return [
            `- **${h.name}** (\`${h.id}\`) — ${formatAddress(h)}`,
            `  Faciliteter: ${formatFeatures(h.features) || 'Offentlig svømmehal'}${priceStr}${hoursHint}`,
            h.hoursUrl || h.website ? `  ${h.hoursUrl || h.website}` : undefined,
          ]
            .filter(Boolean)
            .join('\n');
        });
        return ok(`Danske svømmehaller (${hits.length} vist — brug svoemmehal_info for fulde åbningstider og detaljer):\n\n${lines.join('\n\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'svoemmehal_info',
    {
      title: 'Get Danish svømmehal opening hours, prices & facilities',
      description:
        'Get detailed info for a specific Danish svømmehal by name or ID (e.g. "Valby Vandkulturhus", "Bellahøj", "Flintholm", "Aarhus Svømmestadion"): address, facilities, live municipal opening hours (Copenhagen SvømKBH & catalog), prices, tips, and official ticket/schedule links.',
      inputSchema: {
        pool: z
          .string()
          .trim()
          .min(2)
          .max(200)
          .describe('Pool name, alias, or ID from svoemmehal_search, e.g. "Valby Vandkulturhus" or "bellahoej-svoemmestadion"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ pool }) => {
      try {
        const h = await client.findOne(pool);
        if (!h) {
          return ok(`No Danish svømmehal matched "${pool}". Call svoemmehal_search with a city or region to list nearby pools.`);
        }
        const lines: string[] = [
          `# ${h.name}`,
          `Adresse: ${formatAddress(h)}${h.region ? ` (${h.region})` : ''}`,
          h.features.length ? `Faciliteter: ${formatFeatures(h.features)}` : undefined,
          h.description ? `\n${h.description}` : undefined,
          h.tip ? `Tip: ${h.tip}` : undefined,
        ].filter((x): x is string => Boolean(x));

        if (h.hours.length) {
          lines.push('', `Åbningstider (${h.hoursSource ?? 'officiel'}):`);
          for (const row of h.hours) {
            lines.push(`- ${row.day}: ${row.hours}`);
          }
        } else if (h.hoursUrl) {
          lines.push('', `Aktuelle åbningstider: ${h.hoursUrl}`);
        }

        if (h.prices.length) {
          lines.push('', 'Entrépriser:');
          for (const p of h.prices) {
            lines.push(`- ${p.label}: ${p.amount !== undefined ? `${p.amount} kr.` : '?'}${p.detail ? ` (${p.detail})` : ''}`);
          }
        }

        const links = [
          h.website ? `Hjemmeside: ${h.website}` : undefined,
          h.hoursUrl && h.hoursUrl !== h.website ? `Åbningstider: ${h.hoursUrl}` : undefined,
          h.priceUrl ? `Priser: ${h.priceUrl}` : undefined,
          h.ticketUrl ? `Billetter: ${h.ticketUrl}` : undefined,
        ].filter((x): x is string => Boolean(x));
        if (links.length) lines.push('', ...links);

        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
