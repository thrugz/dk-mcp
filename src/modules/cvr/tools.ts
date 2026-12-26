/** MCP tools for Danish CVR company lookups (public, zero-PII). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { CvrClient, renderCompany } from './client.js';

export function registerCvrTools(server: McpServer, client: CvrClient = new CvrClient()): void {
  server.registerTool(
    'cvr_lookup',
    {
      title: 'Look up Danish company by CVR',
      description:
        'Look up a Danish company by its 8-digit CVR number: name, address, status, industry, employees, management, legal owners, and reklamebeskyttelse.',
      inputSchema: {
        cvr: z.string().trim().min(8).max(200).describe('8-digit Danish CVR number, e.g. "24256790"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ cvr }) => {
      try {
        return ok(renderCompany(await client.lookup(cvr)));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'cvr_search',
    {
      title: 'Search Danish companies in CVR',
      description: 'Search Danish companies by name (fuzzy/typo-tolerant) or by street address.',
      inputSchema: {
        name: z.string().trim().min(2).max(200).optional().describe('Company name to search for, e.g. "Novo Nordisk"'),
        address: z.string().trim().min(2).max(200).optional().describe('Street address to find companies registered there, e.g. "Novo Alle 1"'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ name, address, limit }) => {
      try {
        if (!name && !address) return ok('Provide either `name` or `address` to search CVR.');
        if (name) {
          const hits = (await client.searchByName(name)).slice(0, limit);
          if (!hits.length) return ok(`No Danish companies matched "${name}".`);
          return ok(
            [
              `CVR matches for "${name}" (${hits.length}):`,
              ...hits.map(
                (h) =>
                  `- [${h.cvr_number}] ${h.name}${h.industrytext ? ` | ${h.industrytext}` : ''}${h.konkurskarantaene?.length ? ' [KONKURSKARANTÆNE]' : ''}`,
              ),
              '',
              'Call cvr_lookup with a CVR number for full details (owners, management, status).',
            ].join('\n'),
          );
        }
        const hits = (await client.searchByAddress(address!)).slice(0, limit);
        if (!hits.length) return ok(`No Danish companies found at "${address}".`);
        return ok(
          [
            `Companies registered at "${address}" (${hits.length}):`,
            ...hits.map((c) => `- [${c.vat}] ${c.name} | ${c.status ?? '?'} | ${c.industrydesc ?? ''}`),
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
