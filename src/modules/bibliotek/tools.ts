/** MCP tool for searching Denmark's national library union catalog (Bibliotek.dk & eReolen). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { BibliotekClient } from './client.js';

export function registerBibliotekTools(server: McpServer, client: BibliotekClient = new BibliotekClient()): void {
  server.registerTool(
    'bibliotek_search',
    {
      title: 'Search Danish public libraries & eReolen (Bibliotek.dk)',
      description:
        'Search Denmark’s national library catalog (Bibliotek.dk / DBC OpenSearch) for books, e-books (eReolen), audiobooks, films (Filmstriben), board games, and music available to borrow for free at Danish folkebiblioteker.',
      inputSchema: {
        query: z.string().trim().min(2).max(200).describe('Title, author, subject, or ISBN — e.g. "Tove Ditlevsen", "Harry Potter", "Wingspan brætspil"'),
        materialType: z
          .enum(['all', 'bog', 'ebog', 'lydbog', 'film', 'spil', 'musik'])
          .default('all')
          .describe('Optional material filter: all, bog, ebog (eReolen), lydbog, film, spil, musik'),
        limit: z.number().int().min(1).max(20).default(8),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const res = await client.search(args);
        if (!res.items.length) {
          return ok(`No materials matched "${args.query}" on Bibliotek.dk.`);
        }
        const lines = res.items.map((m) => {
          const meta = [m.creators.join(', '), m.type, m.year, m.publisher].filter(Boolean).join(' · ');
          return [
            `- **${m.title}**`,
            meta ? `  ${meta}` : undefined,
            m.subjects.length ? `  Emner: ${m.subjects.join(', ')}` : undefined,
            m.description ? `  ${m.description}` : undefined,
            `  Bibliotek.dk: ${m.url}`,
          ]
            .filter(Boolean)
            .join('\n');
        });
        return ok(
          `Bibliotek.dk (${res.hitCount.toLocaleString('da-DK')} resultater for "${args.query}", viser ${res.items.length})\nKilde: DBC / Bibliotek.dk (gratis udlån via folkebibliotekerne & eReolen)\n\n${lines.join('\n\n')}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
