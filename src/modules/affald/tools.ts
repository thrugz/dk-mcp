/** MCP tools for Danish waste sorting (Miljøstyrelsen 10 fractions) & Genbrugspladser. */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { AffaldClient, DANISH_WASTE_RULES, sortDanishWaste } from './client.js';

export function registerAffaldTools(server: McpServer, client: AffaldClient = new AffaldClient()): void {
  server.registerTool(
    'affald_sort',
    {
      title: 'Sort waste according to Denmark’s 10 national fractions (Affaldssortering)',
      description:
        'Find out which of Denmark’s 10 official Miljøstyrelsen waste fractions (Mad, Papir, Pap, Metal, Glas, Plast, Mad- og drikkekartoner, Farligt affald, Tekstilaffald, Restaffald + Elektronik) a household item belongs to — e.g. "Pringles-rør", "pizzabakke", "mælkekarton", "batterier", "stegepande", "porcelæn", "hullede strømper".',
      inputSchema: {
        item: z.string().trim().min(2).max(200).describe('Item to sort in Danish or English, e.g. "Pringles-rør", "pizzabakke", "mælkekarton", "LED-pære", "porcelæn"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ item }) => {
      const hits = sortDanishWaste(item);
      if (!hits.length) {
        const list = DANISH_WASTE_RULES.map((r) => `- **${r.fraction}** (${r.englishName})`).join('\n');
        return ok(
          `Intet direkte match for "${item}". Danmarks 10 officielle affaldsfraktioner (Miljøstyrelsen):\n\n${list}\n\nTjek din kommunes lokale sorteringsguide for særlige genstande.`,
        );
      }
      const blocks = hits.map((r) =>
        [
          `### ${r.fraction} (${r.englishName})`,
          r.rule,
          `Eksempler: ${r.examples.join(', ')}`,
          r.caveat ? `Vigtigt: ${r.caveat}` : undefined,
        ]
          .filter(Boolean)
          .join('\n'),
      );
      return ok(
        `Affaldssortering i Danmark for "${item}" (Miljøstyrelsens nationale piktogramsystem — lokale detaljer kan variere pr. kommune):\n\n${blocks.join('\n\n')}`,
      );
    },
  );

  server.registerTool(
    'genbrugsplads_search',
    {
      title: 'Find nearby Danish recycling centers (Genbrugspladser)',
      description:
        'Find Danish municipal recycling centers (genbrugspladser / nærgenbrugsstationer) by city, municipality, or postcode via OpenStreetMap Denmark.',
      inputSchema: {
        place: z.string().trim().min(2).max(200).describe('Danish city, municipality, or postcode — e.g. "København", "Aarhus", "Odense", "Roskilde", "Aalborg"'),
        limit: z.number().int().min(1).max(15).default(8),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ place, limit }) => {
      try {
        const centers = await client.searchRecyclingCenters(place, limit);
        if (!centers.length) {
          return ok(`No Danish genbrugspladser found for "${place}". Try searching by municipality name (kommune).`);
        }
        const lines = centers.map(
          (c) =>
            `- **${c.name}**\n  ${c.displayName}\n  Koordinater: ${c.lat.toFixed(5)}, ${c.lon.toFixed(5)} · ${c.osmUrl}`,
        );
        return ok(
          `Genbrugspladser nær "${place}" (${centers.length} fundet · Data © OpenStreetMap contributors):\n\n${lines.join('\n\n')}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
