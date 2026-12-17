/**
 * Danish weekly flyers & supermarket deals via eTilbudsavis / Tjek public v2 API
 * (api.etilbudsavis.dk/v2). Covers Netto, REMA 1000, Føtex, Bilka, Lidl, Meny,
 * SuperBrugsen, Kvickly, 365discount, jem & fix, Bauhaus, Jysk, Imerco, etc.
 * Zero API key, zero login.
 */

import { copenhagenYmd, COPENHAGEN_TZ } from '../../core/format.js';

const BASE = 'https://api.etilbudsavis.dk/v2';
const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';

const DK_CITIES: Record<string, { lat: number; lng: number; label: string }> = {
  københavn: { lat: 55.6761, lng: 12.5683, label: 'København' },
  koebenhavn: { lat: 55.6761, lng: 12.5683, label: 'København' },
  copenhagen: { lat: 55.6761, lng: 12.5683, label: 'København' },
  frederiksberg: { lat: 55.6794, lng: 12.5346, label: 'Frederiksberg' },
  aarhus: { lat: 56.1629, lng: 10.2039, label: 'Aarhus' },
  århus: { lat: 56.1629, lng: 10.2039, label: 'Aarhus' },
  odense: { lat: 55.4038, lng: 10.4024, label: 'Odense' },
  aalborg: { lat: 57.0488, lng: 9.9217, label: 'Aalborg' },
  ålborg: { lat: 57.0488, lng: 9.9217, label: 'Aalborg' },
  esbjerg: { lat: 55.4765, lng: 8.4594, label: 'Esbjerg' },
  randers: { lat: 56.4607, lng: 10.0364, label: 'Randers' },
  kolding: { lat: 55.4904, lng: 9.4722, label: 'Kolding' },
  horsens: { lat: 55.8607, lng: 9.8503, label: 'Horsens' },
  vejle: { lat: 55.7093, lng: 9.5357, label: 'Vejle' },
  roskilde: { lat: 55.6415, lng: 12.0803, label: 'Roskilde' },
  herning: { lat: 56.1362, lng: 8.9766, label: 'Herning' },
  helsingør: { lat: 56.0361, lng: 12.6136, label: 'Helsingør' },
  helsingoer: { lat: 56.0361, lng: 12.6136, label: 'Helsingør' },
  silkeborg: { lat: 56.1697, lng: 9.5451, label: 'Silkeborg' },
  næstved: { lat: 55.2299, lng: 11.7609, label: 'Næstved' },
  naestved: { lat: 55.2299, lng: 11.7609, label: 'Næstved' },
  viborg: { lat: 56.4532, lng: 9.402, label: 'Viborg' },
  køge: { lat: 55.458, lng: 12.1821, label: 'Køge' },
  koege: { lat: 55.458, lng: 12.1821, label: 'Køge' },
  holstebro: { lat: 56.3601, lng: 8.6161, label: 'Holstebro' },
  slagelse: { lat: 55.4028, lng: 11.3546, label: 'Slagelse' },
  hillerød: { lat: 55.9279, lng: 12.3008, label: 'Hillerød' },
  hilleroed: { lat: 55.9279, lng: 12.3008, label: 'Hillerød' },
  sønderborg: { lat: 54.909, lng: 9.7922, label: 'Sønderborg' },
  soenderborg: { lat: 54.909, lng: 9.7922, label: 'Sønderborg' },
  svendborg: { lat: 55.0598, lng: 10.6068, label: 'Svendborg' },
  hjørring: { lat: 57.4642, lng: 9.9823, label: 'Hjørring' },
  hjoerring: { lat: 57.4642, lng: 9.9823, label: 'Hjørring' },
  holbæk: { lat: 55.7175, lng: 11.7112, label: 'Holbæk' },
  holbaek: { lat: 55.7175, lng: 11.7112, label: 'Holbæk' },
  fredericia: { lat: 55.5657, lng: 9.7526, label: 'Fredericia' },
  nyborg: { lat: 55.3127, lng: 10.7896, label: 'Nyborg' },
  ringsted: { lat: 55.4426, lng: 11.7901, label: 'Ringsted' },
  kalundborg: { lat: 55.6795, lng: 11.0886, label: 'Kalundborg' },
  ribe: { lat: 55.3282, lng: 8.7634, label: 'Ribe' },
  skagen: { lat: 57.7209, lng: 10.5839, label: 'Skagen' },
  bornholm: { lat: 55.1009, lng: 14.7066, label: 'Rønne (Bornholm)' },
  rønne: { lat: 55.1009, lng: 14.7066, label: 'Rønne (Bornholm)' },
  roenne: { lat: 55.1009, lng: 14.7066, label: 'Rønne (Bornholm)' },
  frederikshavn: { lat: 57.4407, lng: 10.5366, label: 'Frederikshavn' },
  haderslev: { lat: 55.2533, lng: 9.4898, label: 'Haderslev' },
  aabenraa: { lat: 55.0443, lng: 9.4174, label: 'Aabenraa' },
};

export interface TilbudOffer {
  id: string;
  heading: string;
  description?: string;
  pricing?: { price?: number; pre_price?: number | null; currency?: string };
  quantity?: {
    unit?: { symbol?: string };
    size?: { from?: number; to?: number };
    pieces?: { from?: number; to?: number };
  };
  run_from?: string;
  run_till?: string;
  dealer?: { id?: string; name?: string; website?: string };
}

export interface TilbudCatalog {
  id: string;
  label?: string;
  run_from?: string;
  run_till?: string;
  page_count?: number;
  offer_count?: number;
  branding?: { name?: string; website?: string };
  dealer?: { name?: string; website?: string };
}

export function resolveDkCity(city?: string): { lat: number; lng: number; label: string } {
  const key = (city ?? 'København').trim().toLowerCase();
  if (!Object.hasOwn(DK_CITIES, key)) throw new Error('Unsupported city. Specify a known Danish city.');
  return DK_CITIES[key]!;
}

// Dates are whole Danish trading days. Timestamps are instants with an exclusive end.
const wallClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: COPENHAGEN_TZ, dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23',
});
function instant(value: string, end = false): number {
  const iso = value.replace(/^(\d{2})[./](\d{2})[./](\d{4})$/, '$3-$2-$1');
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(\.\d{1,7})?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(iso);
  if (!match) return NaN;
  const [, day, hour, minute, second, fraction, zone] = match;
  const date = new Date(day! + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return NaN;
  if (!hour && end) date.setUTCDate(date.getUTCDate() + 1);
  const local = date.toISOString().slice(0, 10) + 'T' +
    [hour ?? '00', minute ?? '00', second ?? '00'].join(':') + (fraction ?? '');
  if (zone) return Date.parse(local + zone);
  // Try both Copenhagen offsets. Reject ambiguous and nonexistent local clock times.
  const possible = ['+01:00', '+02:00'].map(offset => Date.parse(local + offset))
    .filter(ms => wallClock.format(ms).replace(' ', 'T') === local.slice(0, 19));
  return possible.length === 1 ? possible[0]! : NaN;
}

export function formatShortDate(iso?: string, end = false): string {
  const parsed = instant(iso?.trim() ?? '', end) - (end ? 1 : 0);
  return Number.isFinite(parsed) ? copenhagenYmd(new Date(parsed)) : '?';
}

function activeRows<T extends TilbudOffer | TilbudCatalog>(rows: T[]): T[] {
  if (!Array.isArray(rows)) throw new Error('Unexpected weekly flyer response.');
  const now = Date.now();
  return rows.filter(row => {
    const start = instant(row?.run_from ?? '');
    const end = instant(row?.run_till ?? '', true);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
      throw new Error('Cannot verify weekly flyer dates. Check the store flyer.');
    return start <= now && now < end;
  });
}

export class TilbudClient {
  private readonly cache = new Map<string, { at: number; data: unknown }>();
  private readonly cacheTtlMs: number;

  constructor(private readonly fetchImpl: typeof fetch = fetch, cacheTtlMs: number = 10 * 60_000) {
    this.cacheTtlMs = cacheTtlMs;
  }

  private getCached<T>(key: string): T | undefined {
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at >= this.cacheTtlMs) {
      this.cache.delete(key);
      return undefined;
    }
    return hit.data as T;
  }

  private setCached(key: string, data: unknown): void {
    this.cache.set(key, { at: Date.now(), data });
    if (this.cache.size > 100) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
  }

  async searchOffers(opts: {
    query: string;
    city?: string;
    radiusKm?: number;
    store?: string;
    limit?: number;
  }): Promise<{ cityLabel: string; offers: TilbudOffer[] }> {
    const loc = resolveDkCity(opts.city);
    const radiusM = Math.min(Math.max(Math.round((opts.radiusKm ?? 15) * 1000), 1000), 100000);
    const fetchLimit = opts.store ? Math.min((opts.limit ?? 12) * 4, 60) : Math.min(Math.max(opts.limit ?? 12, 1), 30);
    const qs = new URLSearchParams({
      query: opts.query.trim(),
      r_lat: String(loc.lat),
      r_lng: String(loc.lng),
      r_radius: String(radiusM),
      limit: String(fetchLimit),
    });
    const cacheKey = `offers:${qs.toString()}`;
    const cached = this.getCached<TilbudOffer[]>(cacheKey);
    let offers = cached;
    if (!offers) {
      const res = await this.fetchImpl(`${BASE}/offers/search?${qs}`, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) throw new Error(`eTilbudsavis answered HTTP ${res.status}`);
      offers = (await res.json()) as TilbudOffer[];
    }
    let filtered = activeRows(offers);
    if (!cached) this.setCached(cacheKey, offers);
    if (opts.store?.trim()) {
      const needle = opts.store.trim().toLowerCase();
      filtered = filtered.filter((o) => (o.dealer?.name ?? '').toLowerCase().includes(needle));
    }
    return { cityLabel: loc.label, offers: filtered.slice(0, opts.limit ?? 12) };
  }

  async listCatalogs(opts: {
    city?: string;
    radiusKm?: number;
    store?: string;
    limit?: number;
  }): Promise<{ cityLabel: string; catalogs: TilbudCatalog[] }> {
    const loc = resolveDkCity(opts.city);
    const radiusM = Math.min(Math.max(Math.round((opts.radiusKm ?? 15) * 1000), 1000), 100000);
    const fetchLimit = opts.store ? 60 : Math.min(Math.max(opts.limit ?? 15, 1), 30);
    const qs = new URLSearchParams({
      r_lat: String(loc.lat),
      r_lng: String(loc.lng),
      r_radius: String(radiusM),
      limit: String(fetchLimit),
    });
    const cacheKey = `catalogs:${qs.toString()}`;
    const cached = this.getCached<TilbudCatalog[]>(cacheKey);
    let catalogs = cached;
    if (!catalogs) {
      const res = await this.fetchImpl(`${BASE}/catalogs?${qs}`, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) throw new Error(`eTilbudsavis catalogs answered HTTP ${res.status}`);
      catalogs = (await res.json()) as TilbudCatalog[];
    }
    let filtered = activeRows(catalogs);
    if (!cached) this.setCached(cacheKey, catalogs);
    if (opts.store?.trim()) {
      const needle = opts.store.trim().toLowerCase();
      filtered = filtered.filter((c) => (c.branding?.name ?? c.dealer?.name ?? '').toLowerCase().includes(needle));
    }
    return { cityLabel: loc.label, catalogs: filtered.slice(0, opts.limit ?? 15) };
  }
}
