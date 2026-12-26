/** MCP tools for official Danish address search and DAR lookup (Adressevælger, zero-PII). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { AdresserClient, DAR_UUID_RE } from './client.js';

export function registerAdresserTools(server: McpServer, client: AdresserClient = new AdresserClient()): void {
  server.registerTool(
    'dk_address_search',
    {
      title: 'Search & validate Danish addresses (Adressevælger)',
      description:
        'Phonetic, typo-tolerant search for official Danish addresses via Klimadatastyrelsen\'s Adressevælger (the replacement for DAWA). Returns official DAR UUIDs and husnummerIds.',
      inputSchema: {
        query: z.string().trim().min(2).max(200).describe('Danish address text, e.g. "Rentemestervej 8, 2400"'),
        limit: z.number().int().min(1).max(25).default(8),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, limit }) => {
      try {
        const hits = await client.search(query, limit);
        if (!hits.length) return ok(`No Danish addresses matched "${query}".`);
        const lines = hits.map(
          (h) => `- ${h.titel} (${h.type}) | id: ${h.id}${h.husnummerId ? ` | husnummerId: ${h.husnummerId}` : ''}`,
        );
        return ok([`Danish address matches for "${query}" (${hits.length}):`, ...lines].join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'dk_address_details',
    {
      title: 'Get Danish house-number details & coordinates',
      description:
        'Resolve a DAR husnummerId (from dk_address_search) to municipality code, postcode, road code, and WGS84 lat/lon coordinates (converted from EPSG:25832).',
      inputSchema: {
        husnummerId: z
          .string()
          .trim()
          .max(64)
          .regex(DAR_UUID_RE, 'Expected a valid DAR husnummer UUID')
          .describe('DAR husnummer UUID from dk_address_search'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ husnummerId }) => {
      try {
        const d = await client.houseNumber(husnummerId);
        const lines = [
          `# ${d.label || d.id}`,
          `DAR husnummerId: ${d.id}`,
          d.postcode || d.city ? `Postcode: ${[d.postcode, d.city].filter(Boolean).join(' ')}` : undefined,
          d.municipalityCode ? `Municipality code: ${d.municipalityCode}${d.roadCode ? ` | Road code: ${d.roadCode}` : ''}` : undefined,
          d.wgs84 ? `WGS84: ${d.wgs84.lat}, ${d.wgs84.lon} (https://www.openstreetmap.org/?mlat=${d.wgs84.lat}&mlon=${d.wgs84.lon}#map=16/${d.wgs84.lat}/${d.wgs84.lon})` : undefined,
          d.utm32 ? `EPSG:25832: x=${d.utm32.x}, y=${d.utm32.y}` : undefined,
        ];
        return ok(lines.filter(Boolean).join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
