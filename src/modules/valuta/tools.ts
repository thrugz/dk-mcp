/**
 * Live DKK currency exchange rates via ECB/Frankfurter (api.frankfurter.dev, free, zero API key).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { setBoundedCache } from '../../core/http-guard.js';
import { fail, ok } from '../../core/result.js';

const BASE = 'https://api.frankfurter.dev/v1';

export class ValutaClient {
  private cache = new Map<string, { at: number; date: string; rates: Record<string, number> }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async rates(base = 'DKK', symbols?: string[]): Promise<{ date: string; base: string; rates: Record<string, number> }> {
    const b = base.trim().toUpperCase();
    const sym = symbols?.length ? symbols.map((s) => s.trim().toUpperCase()).sort().join(',') : '';
    const key = `${b}:${sym}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < 30 * 60_000) return { base: b, date: hit.date, rates: hit.rates };

    const qs = new URLSearchParams({ base: b });
    if (sym) qs.set('symbols', sym);
    const res = await this.fetchImpl(`${BASE}/latest?${qs}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Currency "${b}" or "${sym}" is not supported by ECB rates.`);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Valuta API answered HTTP ${res.status}`);
    }
    const raw: unknown = await res.json();
    const data =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { date?: unknown; rates?: unknown }) : {};
    const rawRates =
      data.rates && typeof data.rates === 'object' && !Array.isArray(data.rates)
        ? (data.rates as Record<string, unknown>)
        : {};
    const rates: Record<string, number> = {};
    for (const [k, v] of Object.entries(rawRates)) {
      if (typeof v === 'number' && Number.isFinite(v)) rates[k] = v;
    }
    const date = typeof data.date === 'string' ? data.date : '';
    if (Object.keys(rates).length > 0) {
      setBoundedCache(this.cache, key, { at: Date.now(), date, rates }, 64);
    }
    return { base: b, date, rates };
  }
}

export function registerValutaTools(server: McpServer, client: ValutaClient = new ValutaClient()): void {
  server.registerTool(
    'dk_currency_convert',
    {
      title: 'Convert DKK & foreign currencies (ECB rates)',
      description: 'Convert between DKK and major currencies (EUR, USD, SEK, NOK, GBP, CHF, JPY, etc.) using live European Central Bank rates.',
      inputSchema: {
        amount: z.number().finite().positive().default(100).describe('Amount to convert'),
        from: z
          .string()
          .trim()
          .max(10)
          .regex(/^[A-Za-z]{3}$/, 'Expected a 3-letter ISO currency code')
          .default('EUR')
          .describe('Source 3-letter currency code, e.g. "EUR", "USD", "DKK"'),
        to: z
          .string()
          .trim()
          .max(10)
          .regex(/^[A-Za-z]{3}$/, 'Expected a 3-letter ISO currency code')
          .default('DKK')
          .describe('Target 3-letter currency code, default "DKK"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ amount, from, to }) => {
      try {
        const f = from.toUpperCase();
        const t = to.toUpperCase();
        if (f === t) {
          const fmt = amount.toLocaleString('da-DK');
          return ok(`${fmt} ${f} = ${fmt} ${t}`);
        }
        const { date, rates } = await client.rates(f, [t]);
        const rate = Object.hasOwn(rates, t) ? rates[t] : undefined;
        if (typeof rate !== 'number' || !Number.isFinite(rate)) {
          return ok(`Currency "${t}" is not available from ECB rates.`);
        }
        const converted = amount * rate;
        return ok(
          `${amount.toLocaleString('da-DK')} ${f} = ${converted.toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t}\nRate (${date}): 1 ${f} = ${rate.toFixed(4)} ${t}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
