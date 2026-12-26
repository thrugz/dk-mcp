/**
 * Danish guest harbours & marinas (Danske Gæstehavne / Havneguide.dk).
 * Parses the full structured JSON catalog (390+ Danish harbours, regions, depths,
 * coordinates, and facilities like sauna, shore power, shower, diesel, slipway).
 * Zero API key, zero login, zero cookies. Polite 60-minute in-memory cache.
 */

import { withTimeoutInit } from '../../core/http-guard.js';

const HAVNEGUIDE_URL = 'https://www.havneguide.dk/havneguide';
const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';
const CACHE_TTL_MS = 60 * 60_000;

export interface DanishHarbour {
  id: string;
  name: string;
  category: string;
  region?: string;
  depthM?: number;
  lat?: number;
  lon?: number;
  facilities: string[];
  url: string;
}

interface RawHarbour {
  id?: string | number;
  name?: string;
  category?: string;
  lat?: number;
  lng?: number;
  region_id?: string | number;
  facility_type_ids?: (string | number)[];
  depth?: number | string | null;
  url?: string;
}

interface RawFilterItem {
  id?: string | number;
  name?: string;
  children?: RawFilterItem[];
}

export function normalizeHarbourText(s: string): string {
  return s
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'oe')
    .replace(/å/g, 'aa')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parseHavneguideHtml(html: string): DanishHarbour[] {
  const m = html.match(/drupal-settings-json">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('Could not locate havneguide catalog JSON on havneguide.dk');

  let parsed: unknown;
  try {
    parsed = JSON.parse(m[1]!);
  } catch {
    throw new Error('Havneguide catalog JSON could not be parsed');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Havneguide catalog returned an unexpected JSON payload');
  }

  const root = parsed as {
    havneguide?: {
      harbors?: { data?: unknown };
      filters?: {
        data?: {
          regioner?: unknown;
          faciliteter?: unknown;
        };
      };
    };
  };

  const hg = root.havneguide && typeof root.havneguide === 'object' && !Array.isArray(root.havneguide) ? root.havneguide : undefined;
  const rawHarbors = Array.isArray(hg?.harbors?.data) ? hg.harbors.data : [];
  if (!rawHarbors.length) throw new Error('Havneguide catalog returned no harbours');

  const regionMap = new Map<string, string>();
  const rawRegions = Array.isArray(hg?.filters?.data?.regioner) ? hg.filters.data.regioner : [];
  for (const r of rawRegions) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    const item = r as RawFilterItem;
    if (item.id !== undefined && item.name) regionMap.set(String(item.id), item.name);
  }

  const facilityMap = new Map<string, string>();
  const walkFac = (items?: unknown) => {
    if (!Array.isArray(items)) return;
    for (const raw of items) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const item = raw as RawFilterItem;
      if (item.id !== undefined && item.name) facilityMap.set(String(item.id), item.name);
      if (Array.isArray(item.children) && item.children.length) walkFac(item.children);
    }
  };
  walkFac(hg?.filters?.data?.faciliteter);

  const harbours = rawHarbors
    .filter((h): h is RawHarbour => Boolean(h) && typeof h === 'object' && !Array.isArray(h) && Boolean((h as RawHarbour).name))
    .map((h) => {
      const depthNum =
        typeof h.depth === 'number'
          ? h.depth
          : typeof h.depth === 'string'
            ? Number.parseFloat(h.depth.replace(',', '.'))
            : NaN;
      const facilityIds = Array.isArray(h.facility_type_ids) ? h.facility_type_ids : [];
      const facilities = facilityIds
        .map((id) => facilityMap.get(String(id)))
        .filter((x): x is string => Boolean(x));
      const relUrl =
        typeof h.url === 'string' && h.url.startsWith('/')
          ? `https://www.havneguide.dk${h.url}`
          : typeof h.url === 'string' && h.url
            ? h.url
            : HAVNEGUIDE_URL;
      return {
        id: String(h.id ?? ''),
        name: String(h.name),
        category: String(h.category ?? 'Havn'),
        region: h.region_id !== undefined ? regionMap.get(String(h.region_id)) : undefined,
        depthM: Number.isFinite(depthNum) && depthNum > 0 ? depthNum : undefined,
        lat: typeof h.lat === 'number' && Number.isFinite(h.lat) ? h.lat : undefined,
        lon: typeof h.lng === 'number' && Number.isFinite(h.lng) ? h.lng : undefined,
        facilities: [...new Set(facilities)],
        url: relUrl,
      };
    });
  if (!harbours.length) throw new Error('Havneguide catalog returned no valid harbours');
  return harbours;
}

export class HavneClient {
  private cache?: { at: number; harbours: DanishHarbour[] };
  private inflight?: Promise<DanishHarbour[]>;

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async listAll(): Promise<DanishHarbour[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_TTL_MS) return this.cache.harbours;
    if (this.inflight) return this.inflight;

    const run = (async () => {
      const res = await this.fetchImpl(
        HAVNEGUIDE_URL,
        withTimeoutInit({ headers: { 'user-agent': UA, accept: 'text/html' } }),
      );
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`Havneguide.dk answered HTTP ${res.status}`);
      }
      const harbours = parseHavneguideHtml(await res.text());
      if (harbours.length > 0) {
        this.cache = { at: Date.now(), harbours };
      }
      return harbours;
    })();

    this.inflight = run;
    try {
      return await run;
    } finally {
      if (this.inflight === run) this.inflight = undefined;
    }
  }

  async search(opts: {
    query?: string;
    region?: string;
    facility?: string;
    minDepthM?: number;
    limit?: number;
  }): Promise<DanishHarbour[]> {
    const all = await this.listAll();
    const q = opts.query ? normalizeHarbourText(opts.query) : '';
    const reg = opts.region ? normalizeHarbourText(opts.region) : '';
    const fac = opts.facility ? normalizeHarbourText(opts.facility) : '';
    const minD = opts.minDepthM ?? 0;

    return all
      .filter((h) => {
        if (minD > 0 && (h.depthM === undefined || h.depthM < minD)) return false;
        if (reg && !normalizeHarbourText(h.region ?? '').includes(reg)) return false;
        if (fac && !h.facilities.some((f) => normalizeHarbourText(f).includes(fac))) return false;
        if (q) {
          const hay = normalizeHarbourText([h.name, h.region, h.category, ...h.facilities].filter(Boolean).join(' '));
          if (!q.split(' ').every((tok) => hay.includes(tok))) return false;
        }
        return true;
      })
      .slice(0, Math.min(Math.max(opts.limit ?? 12, 1), 30));
  }

  async findOne(nameOrId: string): Promise<DanishHarbour | undefined> {
    const all = await this.listAll();
    const needle = normalizeHarbourText(nameOrId);
    if (!needle) return undefined;
    return (
      all.find((h) => h.id === nameOrId.trim() || normalizeHarbourText(h.name) === needle) ??
      all.find((h) => normalizeHarbourText(h.name).includes(needle))
    );
  }
}
