/** MCP tools for Folketinget (Danish Parliament Open Data, oda.ft.dk). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { FolketingetClient } from './client.js';

export function registerFolketingetTools(server: McpServer, client: FolketingetClient = new FolketingetClient()): void {
  server.registerTool(
    'ft_search_cases',
    {
      title: 'Search Folketinget bills & parliamentary cases',
      description: 'Search official Danish Parliament (Folketinget) bills, laws, and parliamentary cases via oda.ft.dk.',
      inputSchema: {
        query: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Danish keyword in title, e.g. "skole", "klima", "skat"; omit for latest cases'),
        limit: z.number().int().min(1).max(20).default(8),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, limit }) => {
      try {
        const cases = await client.searchCases(query, limit);
        if (!cases.length) return ok(`No Folketinget cases found${query ? ` for "${query}"` : ''}.`);
        return ok(
          [
            `Folketinget cases${query ? ` matching "${query}"` : ' (latest)'} (${cases.length}):`,
            ...cases.map(
              (c) =>
                `- [${c.nummer || c.id}] ${c.titel}${c.opdateringsdato ? ` (${c.opdateringsdato.slice(0, 10)})` : ''}${c.resume ? `\n  ${c.resume.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`,
            ),
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'ft_search_politicians',
    {
      title: 'Search Danish politicians & parliamentary actors',
      description: 'Search Danish MPs, ministers, parties, and committees in Folketinget (oda.ft.dk).',
      inputSchema: {
        name: z.string().trim().min(2).max(200).describe('Name of politician, minister, or party'),
        limit: z.number().int().min(1).max(20).default(8),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ name, limit }) => {
      try {
        const actors = await client.searchPoliticians(name, limit);
        if (!actors.length) return ok(`No Folketinget actors matched "${name}".`);
        return ok(
          [
            `Folketinget actors matching "${name}" (${actors.length}):`,
            ...actors.map((a) => `- [${a.id}] ${a.navn}`),
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
