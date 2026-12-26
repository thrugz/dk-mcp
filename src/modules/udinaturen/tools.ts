/** MCP tools for Udinaturen.dk / GeoFA Danish outdoor facilities (shelters, campfires, Blue Flag beaches, etc.). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { renderOutdoorSpots, UdinaturenClient } from './client.js';

export function registerUdinaturenTools(server: McpServer, client: UdinaturenClient = new UdinaturenClient()): void {
  server.registerTool(
    'udinaturen_search',
    {
      title: 'Search Danish shelters, campfires & outdoor spots (Udinaturen / GeoFA)',
      description:
        'Search Denmark’s official GeoFA / Udinaturen.dk catalog of 1,850+ shelters, 1,130+ campfires (bålpladser), tent sites (teltpladser), Blue Flag beaches (Blå Flag), playgrounds, fishing spots, kayak landings, water taps & toilets. Filter by city/keyword, postcode, type, or bookable shelters.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('City, forest, island, or spot name — e.g. "Silkeborg", "Gribskov", "Bornholm", "Mols"'),
        type: z
          .string()
          .trim()
          .max(100)
          .optional()
          .describe(
            'Facility type: "shelter", "bålplads", "teltplads", "blå flag", "strand", "badebro", "legeplads", "fiskeri", "kajak", "vandpost", "toilet", "picnic", "fugletårn", "cykel"',
          ),
        postcode: z.string().trim().max(20).optional().describe('Optional 4-digit Danish postcode, e.g. "8600"'),
        bookableOnly: z.boolean().default(false).describe('Only return spots that can be booked (e.g. via book.udinaturen.dk)'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const spots = await client.search(args);
        const header = `Udinaturen / GeoFA (${spots.length} resultater${args.type ? ` · type: ${args.type}` : ''}${args.query ? ` · "${args.query}"` : ''})`;
        return ok(renderOutdoorSpots(spots, header));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'udinaturen_nearby',
    {
      title: 'Find nearest Danish shelters & outdoor spots around a location',
      description:
        'Find the closest shelters, campfires, Blue Flag beaches, kayak landings, or playgrounds near any Danish city, address, or coordinates using live PostGIS spatial search.',
      inputSchema: {
        place: z.string().trim().max(200).optional().describe('Danish city or address — e.g. "Aarhus", "Tisvildeleje", "Ribe"'),
        lat: z.number().finite().min(54).max(58.5).optional().describe('Latitude (WGS84), optional if `place` is given'),
        lon: z.number().finite().min(7.5).max(16).optional().describe('Longitude (WGS84), optional if `place` is given'),
        type: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .default('shelter')
          .describe('Facility type, e.g. "shelter", "bålplads", "blå flag", "teltplads", "kajak", "legeplads"'),
        radiusKm: z.number().finite().min(1).max(100).default(20).describe('Search radius in kilometres (1–100, default 20)'),
        bookableOnly: z.boolean().default(false),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        if ((args.lat !== undefined && !Number.isFinite(args.lat)) || (args.lon !== undefined && !Number.isFinite(args.lon))) {
          throw new Error('Invalid coordinates: `lat` and `lon` must be finite numbers.');
        }
        const res = await client.nearby(args);
        const header = `Nærmeste ${args.type} inden for ${args.radiusKm} km fra ${res.centerLabel} (${res.spots.length} fundet)`;
        return ok(renderOutdoorSpots(res.spots, header));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
