/** MCP tools for Danish electricity spot prices (public, zero-PII). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { currentCopenhagenHourDk } from '../../core/format.js';
import { fail, ok } from '../../core/result.js';
import { ElpriserClient, PriceArea, findCheapestWindow, formatHourShort, renderPrices } from './client.js';

export function registerElpriserTools(server: McpServer, client: ElpriserClient = new ElpriserClient()): void {
  server.registerTool(
    'elpriser_today',
    {
      title: 'Danish electricity spot prices (today & tomorrow)',
      description:
        'Hourly Danish electricity spot prices in DKK/kWh from Energinet Energi Data Service (excl. grid tariffs and VAT). ' +
        'DK1 = West of Great Belt (Jylland & Fyn), DK2 = East of Great Belt (Sjælland & Bornholm). Tomorrow is usually published after 13:00 Copenhagen time.',
      inputSchema: {
        area: z.enum(['DK1', 'DK2']).default('DK2').describe('DK1 (West / Jylland & Fyn) or DK2 (East / Sjælland & Bornholm)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ area }) => {
      try {
        const prices = await client.todayAndTomorrow(area as PriceArea);
        return ok(renderPrices(area as PriceArea, prices));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'elpriser_cheapest',
    {
      title: 'Cheapest upcoming electricity window',
      description:
        'Find the cheapest contiguous N-hour window for running appliances or charging an EV in Denmark (DK1 or DK2), starting from the current hour.',
      inputSchema: {
        area: z.enum(['DK1', 'DK2']).default('DK2'),
        hours: z.number().int().min(1).max(12).default(2).describe('Number of consecutive hours needed (default 2)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ area, hours }) => {
      try {
        const prices = await client.todayAndTomorrow(area as PriceArea);
        const nowKey = currentCopenhagenHourDk();
        const best = findCheapestWindow(prices, hours, nowKey);
        if (!best) return ok(`Not enough upcoming hourly prices available for a ${hours}-hour window in ${area}.`);
        const fmt = (n: number) => `${n.toFixed(2).replace('.', ',')} kr/kWh`;
        return ok(
          [
            `Cheapest ${hours}-hour window in ${area} (pure spot price excl. tariffs/VAT):`,
            `${formatHourShort(best.startHourDk)} → ${formatHourShort(best.endHourDk)} (avg ${fmt(best.avgDkkPerKwh)})`,
            '',
            ...best.slots.map((s) => `- ${formatHourShort(s.hourDk)}: ${fmt(s.dkkPerKwh)}`),
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'elpriser_greenest',
    {
      title: 'Danish electricity CO2 intensity (greenest hours)',
      description:
        'Live & upcoming CO2 emission prognosis (g CO2/kWh) for Denmark (DK1 or DK2) from Energinet CO2EmisProg, showing the greenest hours right now.',
      inputSchema: {
        area: z.enum(['DK1', 'DK2']).default('DK2'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ area }) => {
      try {
        const hourly = await client.co2Prognosis(area);
        if (!hourly.length) return ok(`No CO2 prognosis returned for ${area}.`);
        const greenest = [...hourly].sort((a, b) => a.gCo2 - b.gCo2)[0]!;
        return ok(
          [
            `Energinet CO2 prognosis for ${area} (${hourly.length} hours):`,
            `Greenest hour: ${formatHourShort(greenest.hourDk)} (${greenest.gCo2} g CO2/kWh)`,
            '',
            ...hourly.map((x) => `- ${formatHourShort(x.hourDk)}: ${x.gCo2} g CO2/kWh`),
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
