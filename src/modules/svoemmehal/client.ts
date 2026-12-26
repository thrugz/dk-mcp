/**
 * Danish public swimming pools (Svømmehaller):
 *  - Nationwide catalog (104+ Danish pools across all 5 regions): svoemmehalsguide.dk
 *  - Live official Copenhagen municipal opening hours: svoemkbh.kk.dk
 * Zero API key, zero login, zero cookies. Polite 30-minute in-memory cache.
 */

const GUIDE_URL = 'https://svoemmehalsguide.dk/svoemmehaller';
const SVOEMKBH_HOURS_URL = 'https://svoemkbh.kk.dk/opening-hours/aabningstider-svoemmehaller';
const UA = 'dk-mcp/0.1 (+https://dkmcp.dk)';
const CACHE_TTL_MS = 30 * 60_000;

export interface SvoemmehalPrice {
  label: string;
  amount?: number;
  detail?: string;
}

export interface SvoemmehalHour {
  day: string;
  hours: string;
}

export interface Svoemmehal {
  id: string;
  name: string;
  city: string;
  region?: string;
  street?: string;
  postal?: string;
  area?: string;
  features: string[];
  description?: string;
  tip?: string;
  website?: string;
  hoursUrl?: string;
  priceUrl?: string;
  ticketUrl?: string;
  prices: SvoemmehalPrice[];
  hours: SvoemmehalHour[];
  hoursSource?: string;
  aliases: string[];
  status?: string;
  checkedOn?: string;
}

const FEATURE_ALIASES: Record<string, string> = {
  baner: 'baner',
  banesvømning: 'baner',
  lanes: 'baner',
  '50-meter': '50-meter',
  '50m': '50-meter',
  '50 meter': '50-meter',
  udspring: 'udspring',
  vipper: 'udspring',
  diving: 'udspring',
  familie: 'familie',
  børnebassin: 'familie',
  børn: 'familie',
  kids: 'familie',
  family: 'familie',
  sauna: 'sauna',
  saunagus: 'sauna',
  varmtvand: 'varmtvand',
  varmtvandsbassin: 'varmtvand',
  warm: 'varmtvand',
  rutsjebane: 'rutsjebane',
  vandrutsjebane: 'rutsjebane',
  slide: 'rutsjebane',
};

export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'oe')
    .replace(/å/g, 'aa')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeFeature(raw?: string): string | undefined {
  if (!raw?.trim()) return undefined;
  const k = raw.trim().toLowerCase();
  return Object.hasOwn(FEATURE_ALIASES, k) ? FEATURE_ALIASES[k] : k;
}

const MAX_NUXT_DEPTH = 64;

/** Resolve Nuxt 3 serialized __NUXT_DATA__ array graph into plain JS objects. */
export function decodeNuxtData(arr: unknown[]): unknown {
  if (!Array.isArray(arr) || arr.length === 0) return undefined;
  const cache = new Map<number, unknown>();
  const seen = new Set<number>();
  const resolve = (idx: unknown, depth: number): unknown => {
    if (depth > MAX_NUXT_DEPTH) return undefined;
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= arr.length) return idx;
    if (seen.has(idx)) return undefined;
    if (cache.has(idx)) return cache.get(idx);
    seen.add(idx);
    try {
      const val = arr[idx];
      if (Array.isArray(val)) {
        if (
          val.length === 2 &&
          typeof val[0] === 'string' &&
          (val[0] === 'ShallowReactive' || val[0] === 'Reactive' || val[0] === 'Ref' || val[0] === 'ShallowRef')
        ) {
          const inner = resolve(val[1], depth + 1);
          cache.set(idx, inner);
          return inner;
        }
        const out: unknown[] = [];
        cache.set(idx, out);
        for (const item of val) out.push(resolve(item, depth + 1));
        return out;
      }
      if (val && typeof val === 'object') {
        const out: Record<string, unknown> = {};
        cache.set(idx, out);
        for (const [k, v] of Object.entries(val)) out[k] = resolve(v, depth + 1);
        return out;
      }
      cache.set(idx, val);
      return val;
    } finally {
      seen.delete(idx);
    }
  };
  return resolve(0, 0);
}

/** Parse official Copenhagen municipal opening hours from svoemkbh.kk.dk HTML. */
export function parseSvoemKbhHours(html: string): Map<string, SvoemmehalHour[]> {
  const map = new Map<string, SvoemmehalHour[]>();
  const blocks = html.split(/<details\b/i).slice(1);
  for (const rawBlock of blocks) {
    const endIdx = rawBlock.search(/<\/details>/i);
    const b = endIdx >= 0 ? rawBlock.slice(0, endIdx) : rawBlock;
    const sum = b.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i);
    if (!sum) continue;
    const cleanText = (s: string) =>
      s
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&ndash;/gi, '–')
        .replace(/&amp;/gi, '&')
        .replace(/\s+/g, ' ')
        .trim();
    const name = cleanText(sum[1]!.replace(/<svg[\s\S]*?<\/svg>/gi, ''));
    const rows: SvoemmehalHour[] = [];
    const re =
      /kk-contact-opening-hours__label">([\s\S]*?)<\/div>\s*<div class="kk-contact-opening-hours__value">([\s\S]*?)<\/div>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(b)) !== null) {
      const day = cleanText(m[1]!);
      const hours = cleanText(m[2]!);
      if (day && hours) rows.push({ day, hours });
    }
    if (name && rows.length) {
      map.set(normalizeText(name), rows);
    }
  }
  return map;
}

export class SvoemmehalClient {
  private cache?: { at: number; halls: Svoemmehal[] };

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async listAll(): Promise<Svoemmehal[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_TTL_MS) return this.cache.halls;

    const [guideRes, kbhRes] = await Promise.all([
      this.fetchImpl(GUIDE_URL, { headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(12_000) }),
      this.fetchImpl(SVOEMKBH_HOURS_URL, {
        headers: { 'user-agent': UA, accept: 'text/html' },
        signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined),
    ]);
    if (!guideRes.ok) {
      await Promise.all([
        guideRes.body?.cancel().catch(() => undefined),
        kbhRes?.body?.cancel().catch(() => undefined),
      ]);
      throw new Error(`Svømmehalsguide answered HTTP ${guideRes.status}`);
    }

    const guideHtml = await guideRes.text();
    const m = guideHtml.match(/<script[^>]*\bid="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
    if (!m) {
      await kbhRes?.body?.cancel().catch(() => undefined);
      throw new Error('Could not locate catalog payload on svoemmehalsguide.dk');
    }

    const parsedNuxt = JSON.parse(m[1]!) as unknown;
    if (!Array.isArray(parsedNuxt)) {
      await kbhRes?.body?.cancel().catch(() => undefined);
      throw new Error('Invalid catalog payload on svoemmehalsguide.dk');
    }
    const root = decodeNuxtData(parsedNuxt) as {
      data?: Record<string, { halls?: unknown }>;
    } | undefined;
    const rawHallsCandidate = root?.data?.['public-swim-catalog']?.halls;
    const rawHalls = Array.isArray(rawHallsCandidate)
      ? rawHallsCandidate.filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object' && !Array.isArray(r)))
      : [];

    let kbhHours = new Map<string, SvoemmehalHour[]>();
    if (kbhRes) {
      if (kbhRes.ok) {
        kbhHours = parseSvoemKbhHours(await kbhRes.text());
      } else {
        await kbhRes.body?.cancel().catch(() => undefined);
      }
    }

    const halls: Svoemmehal[] = rawHalls.map((r) => {
      const name = String(r.name ?? '');
      const aliases = Array.isArray(r.aliases) ? r.aliases.map(String) : [];
      const rawPrices = Array.isArray(r.prices) ? (r.prices as Record<string, unknown>[]) : [];
      const prices: SvoemmehalPrice[] = rawPrices
        .filter((p) => Boolean(p && typeof p === 'object'))
        .map((p) => ({
          label: String(p.label ?? ''),
          amount: typeof p.amount === 'number' ? p.amount : undefined,
          detail: p.detail ? String(p.detail) : undefined,
        }))
        .filter((p) => p.label);

      // Prefer live municipal opening hours from SvømKBH when matched
      const liveKbh =
        kbhHours.get(normalizeText(name)) ??
        aliases.map((a) => kbhHours.get(normalizeText(a))).find((x) => Boolean(x));

      let hours: SvoemmehalHour[] = [];
      let hoursSource: string | undefined;
      if (liveKbh?.length) {
        hours = liveKbh;
        hoursSource = 'SvømKBH (Københavns Kommune, live)';
      } else if (Array.isArray(r.hours) && r.hours.length) {
        hours = (r.hours as Record<string, unknown>[])
          .filter((h) => Boolean(h && typeof h === 'object'))
          .map((h) => ({
            day: String(h.day ?? h.label ?? h.days ?? ''),
            hours: String(h.hours ?? h.time ?? h.value ?? ''),
          }))
          .filter((h) => h.day && h.hours);
        if (hours.length) hoursSource = 'svoemmehalsguide.dk';
      }

      return {
        id: String(r.id ?? ''),
        name,
        city: String(r.city ?? ''),
        region: r.region ? String(r.region) : undefined,
        street: r.street ? String(r.street) : undefined,
        postal: r.postal ? String(r.postal) : undefined,
        area: r.area ? String(r.area) : undefined,
        features: Array.isArray(r.features) ? r.features.map(String) : [],
        description: r.description ? String(r.description) : undefined,
        tip: r.tip ? String(r.tip) : undefined,
        website: r.website ? String(r.website) : undefined,
        hoursUrl: r.hoursUrl ? String(r.hoursUrl) : undefined,
        priceUrl: r.priceUrl ? String(r.priceUrl) : undefined,
        ticketUrl: r.ticketUrl ? String(r.ticketUrl) : undefined,
        prices,
        hours,
        hoursSource,
        aliases,
        status: r.status ? String(r.status) : undefined,
        checkedOn: r.checkedOn ? String(r.checkedOn) : undefined,
      };
    });

    if (halls.length > 0) {
      this.cache = { at: Date.now(), halls };
    }
    return halls;
  }

  async search(opts: { query?: string; region?: string; feature?: string; limit?: number }): Promise<Svoemmehal[]> {
    const all = await this.listAll();
    const q = opts.query ? normalizeText(opts.query) : '';
    const reg = opts.region ? normalizeText(opts.region) : '';
    const feat = normalizeFeature(opts.feature);

    return all
      .filter((h) => {
        if (reg && normalizeText(h.region ?? '') !== reg) return false;
        if (feat && !h.features.includes(feat)) return false;
        if (q) {
          const hay = normalizeText(
            [h.id, h.name, h.city, h.area, h.postal, h.street, h.region, ...h.aliases, ...h.features].filter(Boolean).join(' '),
          );
          if (!q.split(' ').every((tok) => hay.includes(tok))) return false;
        }
        return true;
      })
      .slice(0, Math.min(Math.max(opts.limit ?? 10, 1), 25));
  }

  async findOne(nameOrId: string): Promise<Svoemmehal | undefined> {
    const all = await this.listAll();
    const needle = normalizeText(nameOrId);
    if (!needle) return undefined;
    return (
      all.find((h) => h.id === nameOrId.trim().toLowerCase() || normalizeText(h.name) === needle) ??
      all.find((h) => h.aliases.some((a) => normalizeText(a) === needle)) ??
      all.find((h) => normalizeText(`${h.name} ${h.city} ${h.aliases.join(' ')}`).includes(needle))
    );
  }
}
