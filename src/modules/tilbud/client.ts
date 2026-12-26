/**
 * Danish weekly flyers & supermarket deals via eTilbudsavis / Tjek public v2 API
 * (api.etilbudsavis.dk/v2). Covers Netto, REMA 1000, Føtex, Bilka, Lidl, Meny,
 * SuperBrugsen, Kvickly, 365discount, jem & fix, Bauhaus, Jysk, Imerco, etc.
 * Zero API key, zero login.
 */

import { copenhagenYmd } from '../../core/format.js';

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
  return Object.hasOwn(DK_CITIES, key) ? DK_CITIES[key]! : DK_CITIES.københavn!;
}

export function formatShortDate(iso?: string): string {
  if (!iso) return '?';
  const parsed = Date.parse(iso);
  if (Number.isFinite(parsed)) {
    return copenhagenYmd(new Date(parsed));
  }
  return iso.slice(0, 10);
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
    if (this.cache.has(key)) this.cache.delete(key);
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
    let offers = this.getCached<TilbudOffer[]>(cacheKey);
    if (!offers) {
      const res = await this.fetchImpl(`${BASE}/offers/search?${qs}`, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`eTilbudsavis answered HTTP ${res.status}`);
      }
      const parsed = (await res.json()) as unknown;
      offers = Array.isArray(parsed) ? (parsed as TilbudOffer[]) : [];
      if (offers.length > 0) {
        this.setCached(cacheKey, offers);
      }
    }
    let filtered = offers;
    if (opts.store?.trim()) {
      const needle = opts.store.trim().toLowerCase();
      filtered = offers.filter((o) => (o.dealer?.name ?? '').toLowerCase().includes(needle));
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
    let catalogs = this.getCached<TilbudCatalog[]>(cacheKey);
    if (!catalogs) {
      const res = await this.fetchImpl(`${BASE}/catalogs?${qs}`, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`eTilbudsavis catalogs answered HTTP ${res.status}`);
      }
      const parsed = (await res.json()) as unknown;
      catalogs = Array.isArray(parsed) ? (parsed as TilbudCatalog[]) : [];
      if (catalogs.length > 0) {
        this.setCached(cacheKey, catalogs);
      }
    }
    let filtered = catalogs;
    if (opts.store?.trim()) {
      const needle = opts.store.trim().toLowerCase();
      filtered = catalogs.filter((c) => (c.branding?.name ?? c.dealer?.name ?? '').toLowerCase().includes(needle));
    }
    return { cityLabel: loc.label, catalogs: filtered.slice(0, opts.limit ?? 15) };
  }
}
