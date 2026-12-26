/** MCP tool for live DR Nyheder Danish news (public, zero-PII). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { DR_SECTIONS, DrNewsClient, DrSection } from './client.js';

const sectionEnum = z.enum(Object.keys(DR_SECTIONS) as [DrSection, ...DrSection[]]);

export function registerDrTools(server: McpServer, client: DrNewsClient = new DrNewsClient()): void {
  server.registerTool(
    'dk_news',
    {
      title: 'Live Danish news (DR Nyheder)',
      description:
        'Latest Danish news headlines and summaries from DR Nyheder (allenyheder, indland, udland, penge, politik, sporten, viden, kultur).',
      inputSchema: {
        section: sectionEnum.default('allenyheder'),
        query: z.string().trim().max(200).optional().describe('Optional keyword filter'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ section, query, limit }) => {
      try {
        let items = await client.headlines(section, query ? 40 : limit);
        if (query) {
          const q = query.trim().toLowerCase();
          items = items.filter((i) => `${i.title} ${i.summary}`.toLowerCase().includes(q)).slice(0, limit);
        }
        if (!items.length) return ok(`No DR Nyheder items in "${section}"${query ? ` matching "${query}"` : ''}.`);
        return ok(
          [
            `DR Nyheder (${section}, ${items.length}):`,
            ...items.map((i) => `- ${i.title}${i.summary ? `\n  ${i.summary.slice(0, 140)}` : ''}\n  ${i.link}`),
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
