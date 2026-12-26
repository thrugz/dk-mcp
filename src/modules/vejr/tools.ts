/** MCP tool for Danish DMI Harmonie weather forecasts (public, zero-PII). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { VejrClient, renderForecast } from './client.js';

export function registerVejrTools(server: McpServer, client: VejrClient = new VejrClient()): void {
  server.registerTool(
    'dk_weather',
    {
      title: 'Danish weather forecast (DMI Harmonie)',
      description:
        'Current weather and multi-day forecast for any Danish city or address, using DMI\'s Harmonie model (via Open-Meteo, Europe/Copenhagen time, wind in m/s).',
      inputSchema: {
        place: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .default('København')
          .describe('Danish city name or address, e.g. "Aarhus" or "Rentemestervej 8, 2400"'),
        days: z.number().int().min(1).max(7).default(3),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ place, days }) => {
      try {
        return ok(renderForecast(await client.forecast(place, days)));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
