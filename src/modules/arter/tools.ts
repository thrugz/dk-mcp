/** MCP tools for Danish biodiversity & foraging observations (Arter.dk & Danmarks Svampeatlas via GBIF). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { ArterClient } from './client.js';

export function registerArterTools(server: McpServer, client: ArterClient = new ArterClient()): void {
  server.registerTool(
    'arter_observations',
    {
      title: 'Search Danish wildlife, plant & mushroom sightings (Arter.dk & Svampeatlas)',
      description:
        'Search 1.2M+ official Danish biodiversity observations from Arter.dk and Danmarks Svampeatlas (via GBIF). Accepts Danish common names (e.g. "kantarel", "karljohan", "havørn", "ulv", "ramsløg", "odder") or Latin names, plus optional Danish place/radius, kingdom, or year.',
      inputSchema: {
        species: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Danish or scientific species name, e.g. "kantarel", "havørn", "ramsløg", "Boletus edulis"'),
        source: z
          .enum(['all', 'arter', 'svampe'])
          .default('all')
          .describe('Dataset filter: all (Arter.dk + Svampeatlas), arter (Arter.dk), or svampe (Danmarks Svampeatlas)'),
        kingdom: z.enum(['Fungi', 'Animalia', 'Plantae']).optional().describe('Optional kingdom filter (e.g. Fungi for mushrooms)'),
        place: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Optional Danish place or forest, e.g. "Gribskov", "Silkeborg", "Rold Skov", "Bornholm"'),
        radiusKm: z.number().min(2).max(100).default(25).describe('Radius in km around `place` (default 25)'),
        year: z.number().int().min(1990).max(2030).optional().describe('Optional observation year'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const res = await client.searchObservations(args);
        if (!res.items.length) {
          return ok('No Danish species observations matched those filters in Arter.dk / Danmarks Svampeatlas.');
        }
        const header = [
          `Danske artsobservationer (${res.total.toLocaleString('da-DK')} registreringer i alt, viser ${res.items.length})`,
          res.resolvedSpecies ? `Art: ${res.resolvedSpecies}` : undefined,
          res.placeLabel ? `Område: ${res.placeLabel}` : undefined,
          'Kilde: Arter.dk & Danmarks Svampeatlas via GBIF.org (aldrig spis vilde svampe uden sikker artsbestemmelse)',
        ]
          .filter(Boolean)
          .join('\n');

        const lines = res.items.map((o) => {
          const coords = o.lat !== undefined && o.lon !== undefined ? ` (${o.lat.toFixed(3)}, ${o.lon.toFixed(3)})` : '';
          return [
            `- **${o.species}**${o.vernacularName ? ` (${o.vernacularName})` : ''} · ${o.eventDate ?? 'ukendt dato'}`,
            `  Sted: ${o.locality ?? 'Danmark'}${coords} · ${o.dataset}`,
            `  ${o.url}`,
          ].join('\n');
        });

        return ok(`${header}\n\n${lines.join('\n\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'arter_species',
    {
      title: 'Look up Danish species taxonomy & observation counts',
      description:
        'Look up a species by Danish or Latin name to get taxonomy (kingdom, family, scientific name) and total registered observations in Denmark via GBIF / Arter.dk.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(2)
          .max(200)
          .describe('Danish or scientific name, e.g. "kantarel", "havørn", "Cantharellus cibarius"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query }) => {
      try {
        const items = await client.lookupSpecies(query);
        if (!items.length) return ok(`No species matched "${query}".`);
        const lines = items.map((s) =>
          [
            `- **${s.canonicalName ?? s.scientificName}**${s.vernacularName ? ` (${s.vernacularName})` : ''}`,
            `  Taksonomi: ${[s.kingdom, s.family, s.rank].filter(Boolean).join(' · ') || '—'}${
              s.dkObservations !== undefined ? ` · ${s.dkObservations.toLocaleString('da-DK')} observationer i DK` : ''
            }`,
            `  ${s.url}`,
          ].join('\n'),
        );
        return ok(`Artsopslag for "${query}" (GBIF / Arter.dk):\n\n${lines.join('\n\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );
}
