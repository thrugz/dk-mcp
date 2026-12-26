/**
 * Danish public holidays (date.nager.at/api/v3/PublicHolidays/{year}/DK),
 * ISO week numbers (uge X), and standard Danish school breaks.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { copenhagenYmd } from '../../core/format.js';
import { setBoundedCache } from '../../core/http-guard.js';
import { fail, ok } from '../../core/result.js';

export interface DkHoliday {
  date: string;
  localName: string;
  name: string;
}

export function isoWeekNumber(date: Date = new Date()): { year: number; week: number } {
  const [y, m, day] = copenhagenYmd(date).split('-').map(Number);
  const d = new Date(Date.UTC(y!, m! - 1, day!));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return { year: d.getUTCFullYear(), week };
}

const CACHE_TTL_MS = 24 * 60 * 60_000;
const MIN_YEAR = 1900;
const MAX_YEAR = 2100;

export class KalenderClient {
  private cache = new Map<number, { at: number; list: DkHoliday[] }>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async holidays(year: number): Promise<DkHoliday[]> {
    if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
      throw new Error(`Invalid year: ${year}. Expected an integer between ${MIN_YEAR} and ${MAX_YEAR}.`);
    }
    const hit = this.cache.get(year);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.list;
    const res = await this.fetchImpl(`https://date.nager.at/api/v3/PublicHolidays/${year}/DK`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Holiday API answered HTTP ${res.status}`);
    }
    if (res.status === 204) {
      await res.body?.cancel().catch(() => undefined);
      return [];
    }
    const parsed = (await res.json()) as unknown;
    if (!Array.isArray(parsed)) return [];
    const list = parsed.filter(
      (h): h is DkHoliday =>
        Boolean(
          h &&
            typeof h === 'object' &&
            typeof (h as DkHoliday).date === 'string' &&
            typeof (h as DkHoliday).localName === 'string',
        ),
    );
    if (list.length > 0) {
      setBoundedCache(this.cache, year, { at: Date.now(), list }, 32);
    }
    return list;
  }
}

export function registerKalenderTools(server: McpServer, client: KalenderClient = new KalenderClient()): void {
  server.registerTool(
    'dk_holidays',
    {
      title: 'Danish public holidays & current week number (uge)',
      description:
        'List Danish public holidays (helligdage) for a year, show today\'s Danish ISO week number (uge X), the next upcoming holiday, and standard Danish school break weeks (uge 7/8 & uge 42).',
      inputSchema: {
        year: z.number().int().min(2020).max(2035).optional().describe('Year (default current year)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ year }) => {
      try {
        const now = new Date();
        const today = copenhagenYmd(now);
        const y = year ?? Number(today.slice(0, 4));
        const { week } = isoWeekNumber(now);
        const list = await client.holidays(y);
        const next = list.find((h) => h.date >= today);
        return ok(
          [
            `Denmark — today is ${today} (uge ${week}).`,
            next ? `Next public holiday in ${y}: ${next.localName} (${next.date})` : undefined,
            '',
            `Danish public holidays ${y}:`,
            ...list.map((h) => `- ${h.date}: ${h.localName} (${h.name})`),
            '',
            'Typical Danish school breaks: Vinterferie (uge 7 or 8 depending on municipality), Efterårsferie (uge 42).',
          ]
            .filter((x) => x !== undefined)
            .join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
