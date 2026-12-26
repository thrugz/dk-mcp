/**
 * Udinaturen.dk / GeoFA (GeoDanmark FKG) open outdoor facility client.
 * Queries Denmark's official public PostGIS catalog (fkg.t_5800_fac_pkt):
 * 1,850+ shelters, 1,130+ bålpladser, 560+ teltpladser, 540+ badestrande,
 * 140+ Blå Flag beaches, 1,140+ playgrounds, fishing spots, kayak landings, etc.
 * Zero API key, zero login, zero PII.
 */

import { setBoundedCache, withTimeoutInit } from '../../core/http-guard.js';
import { VejrClient } from '../vejr/client.js';

const GEOFA_SQL = 'https://geofa.geodanmark.dk/api/v2/sql/fkg';
const UA = 'dk-mcp/0.2 (+https://dkmcp.dk)';
const CACHE_TTL_MS = 15 * 60_000;

export interface OutdoorSpot {
  id: string;
  name: string;
  type: string;
  description?: string;
  city?: string;
  postcode?: string;
  municipality?: string;
  bookable?: string;
  bookingLink?: string;
  payment?: string;
  capacity?: number;
  handicap?: string;
  water?: string;
  open24h?: string;
  link?: string;
  lat?: number;
  lon?: number;
  distanceKm?: number;
}

export const FACILITY_TYPE_ALIASES: Record<string, string[]> = {
  shelter: ['Shelter'],
  shelters: ['Shelter'],
  baalplads: ['Bålplads', 'Bålhytte'],
  bålplads: ['Bålplads', 'Bålhytte'],
  campfire: ['Bålplads', 'Bålhytte'],
  telt: ['Teltplads'],
  teltplads: ['Teltplads'],
  camping: ['Teltplads', 'Shelter'],
  strand: ['Badestrand/-sted', 'Blå flag badested', 'Badebro'],
  beach: ['Badestrand/-sted', 'Blå flag badested', 'Badebro'],
  blaflag: ['Blå flag badested'],
  'blå flag': ['Blå flag badested'],
  badebro: ['Badebro'],
  legeplads: ['Legeplads', 'Naturlegeplads'],
  playground: ['Legeplads', 'Naturlegeplads'],
  fiskeri: ['Fiskeri tilladt'],
  fishing: ['Fiskeri tilladt'],
  kajak: ['Kano-/kajakrasteplads', 'Ophaler-/isætningsplads'],
  kano: ['Kano-/kajakrasteplads', 'Ophaler-/isætningsplads'],
  kayak: ['Kano-/kajakrasteplads', 'Ophaler-/isætningsplads'],
  toilet: ['Toilet'],
  vandpost: ['Vandpost'],
  picnic: ['Borde-bænke/Picnic', 'Tørvejrsrum/Madpakkehus'],
  cykel: ['Cykelpumpestation/-servicepost'],
  fugletaarn: ['Fugletårn/Udsigtstårn'],
  fugletårn: ['Fugletårn/Udsigtstårn'],
  udsigt: ['Udsigtspunkt', 'Fugletårn/Udsigtstårn'],
  hundeskov: ['Hundeskov'],
};

function sqlStr(raw: string): string {
  // Strictly strip NULs, escape single quotes, and escape PostGIS ILIKE metacharacters.
  return raw.replace(/\0/g, '').replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_').replace(/'/g, "''");
}

function cleanText(s: unknown): string | undefined {
  if (typeof s !== 'string') return undefined;
  const trimmed = s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return trimmed || undefined;
}

export function resolveTypes(raw?: string): string[] | undefined {
  if (!raw?.trim()) return undefined;
  const key = raw.trim().toLowerCase();
  if (Object.hasOwn(FACILITY_TYPE_ALIASES, key)) return FACILITY_TYPE_ALIASES[key];
  return [raw.trim()];
}

interface GeoFaFeature {
  properties?: Record<string, unknown>;
}

interface GeoFaResponse {
  success?: boolean;
  message?: string;
  features?: GeoFaFeature[];
}

function mapFeature(f: GeoFaFeature): OutdoorSpot {
  const p = f.properties && typeof f.properties === 'object' && !Array.isArray(f.properties) ? f.properties : {};
  const lat = typeof p.lat === 'number' && Number.isFinite(p.lat) && p.lat >= -90 && p.lat <= 90 ? p.lat : undefined;
  const lon = typeof p.lon === 'number' && Number.isFinite(p.lon) && p.lon >= -180 && p.lon <= 180 ? p.lon : undefined;
  const distM = typeof p.dist_m === 'number' && Number.isFinite(p.dist_m) ? p.dist_m : undefined;
  const capacity = typeof p.antal_pl === 'number' && Number.isFinite(p.antal_pl) && p.antal_pl > 0 ? p.antal_pl : undefined;
  return {
    id: String(p.objekt_id ?? p.noegle ?? ''),
    name: cleanText(p.navn) ?? cleanText(p.facil_ty) ?? 'Naturfacilitet',
    type: cleanText(p.facil_ty) ?? 'Ukendt',
    description: cleanText(p.beskrivels) ?? cleanText(p.lang_beskr),
    city: cleanText(p.postnr_by),
    postcode: p.postnr ? String(p.postnr).trim() : undefined,
    municipality: cleanText(p.beliggenhedskommune),
    bookable: cleanText(p.book),
    bookingLink: cleanText(p.bookinglink),
    payment: cleanText(p.betaling),
    capacity,
    handicap: cleanText(p.handicap),
    water: cleanText(p.vandhane),
    open24h: cleanText(p.doegnaab),
    link: cleanText(p.link),
    lat,
    lon,
    ...(distM !== undefined ? { distanceKm: Math.round((distM / 1000) * 10) / 10 } : {}),
  };
}

export class UdinaturenClient {
  private cache = new Map<string, { at: number; spots: OutdoorSpot[] }>();

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly vejr: VejrClient = new VejrClient(fetchImpl),
  ) {}

  private async querySql(sql: string): Promise<OutdoorSpot[]> {
    const hit = this.cache.get(sql);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.spots;

    const url = `${GEOFA_SQL}?q=${encodeURIComponent(sql)}`;
    const res = await this.fetchImpl(
      url,
      withTimeoutInit({ headers: { 'user-agent': UA, accept: 'application/json' } }),
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`GeoFA / Udinaturen answered HTTP ${res.status}`);
    }
    const raw: unknown = await res.json();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('GeoFA / Udinaturen returned an unexpected JSON payload.');
    }
    const body = raw as GeoFaResponse;
    if (body.success === false) {
      throw new Error(`GeoFA query failed: ${body.message ?? 'unknown error'}`);
    }
    const features = Array.isArray(body.features)
      ? body.features.filter((f): f is GeoFaFeature => Boolean(f) && typeof f === 'object' && !Array.isArray(f))
      : [];
    const spots = features.map(mapFeature);
    setBoundedCache(this.cache, sql, { at: Date.now(), spots }, 128);
    return spots;
  }

  async search(opts: {
    query?: string;
    type?: string;
    postcode?: string;
    bookableOnly?: boolean;
    limit?: number;
  }): Promise<OutdoorSpot[]> {
    const rawLimit = typeof opts.limit === 'number' && Number.isFinite(opts.limit) ? Math.trunc(opts.limit) : 10;
    const limit = Math.min(Math.max(rawLimit, 1), 25);
    const clauses: string[] = ['geometri IS NOT NULL'];

    const types = resolveTypes(opts.type);
    if (types?.length) {
      const ors = types.map((t) => `facil_ty ILIKE '%${sqlStr(t)}%'`).join(' OR ');
      clauses.push(`(${ors})`);
    }

    if (opts.postcode?.trim()) {
      const pc = opts.postcode.replace(/\D/g, '').slice(0, 4);
      if (pc) clauses.push(`CAST(postnr AS text) = '${sqlStr(pc)}'`);
    }

    if (opts.bookableOnly) {
      clauses.push(`(book ILIKE 'ja%' OR bookinglink IS NOT NULL)`);
    }

    if (opts.query?.trim()) {
      const tokens = opts.query
        .trim()
        .split(/\s+/)
        .filter((t) => t.length >= 2)
        .slice(0, 5);
      for (const tok of tokens) {
        const s = sqlStr(tok);
        clauses.push(
          `(navn ILIKE '%${s}%' OR postnr_by ILIKE '%${s}%' OR beskrivels ILIKE '%${s}%' OR beliggenhedskommune ILIKE '%${s}%')`,
        );
      }
    }

    const sql = [
      'SELECT objekt_id, navn, facil_ty, beskrivels, postnr, postnr_by, beliggenhedskommune,',
      'book, bookinglink, betaling, antal_pl, handicap, vandhane, doegnaab, link,',
      'ST_Y(ST_Centroid(ST_Transform(geometri, 4326))) AS lat,',
      'ST_X(ST_Centroid(ST_Transform(geometri, 4326))) AS lon',
      'FROM fkg.t_5800_fac_pkt',
      `WHERE ${clauses.join(' AND ')}`,
      'ORDER BY (bookinglink IS NOT NULL) DESC, navn ASC',
      `LIMIT ${limit}`,
    ].join(' ');

    return this.querySql(sql);
  }

  async nearby(opts: {
    place?: string;
    lat?: number;
    lon?: number;
    type?: string;
    radiusKm?: number;
    bookableOnly?: boolean;
    limit?: number;
  }): Promise<{ centerLabel: string; lat: number; lon: number; spots: OutdoorSpot[] }> {
    let lat = opts.lat;
    let lon = opts.lon;
    let centerLabel = opts.place?.trim() || '';

    if (lat === undefined || lon === undefined) {
      if (lat !== undefined || lon !== undefined) {
        throw new Error('Provide both `lat` and `lon` coordinates, or omit both and provide `place`.');
      }
      if (!opts.place?.trim()) {
        throw new Error('Provide either a Danish place/address (`place`) or `lat`/`lon` coordinates.');
      }
      const resolved = await this.vejr.resolvePlace(opts.place.trim());
      lat = resolved.lat;
      lon = resolved.lon;
      centerLabel = resolved.name;
    }

    if (
      typeof lat !== 'number' ||
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      typeof lon !== 'number' ||
      !Number.isFinite(lon) ||
      lon < -180 ||
      lon > 180
    ) {
      throw new Error('Invalid coordinates: `lat` must be a finite number in [-90, 90] and `lon` in [-180, 180].');
    }

    if (!centerLabel) {
      centerLabel = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
    }

    const rawLimit = typeof opts.limit === 'number' && Number.isFinite(opts.limit) ? Math.trunc(opts.limit) : 10;
    const limit = Math.min(Math.max(rawLimit, 1), 25);
    const rawRadiusKm = typeof opts.radiusKm === 'number' && Number.isFinite(opts.radiusKm) ? opts.radiusKm : 20;
    const radiusM = Math.min(Math.max(rawRadiusKm, 1), 100) * 1000;
    const pt = `ST_Transform(ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326), 25832)`;

    const clauses: string[] = ['geometri IS NOT NULL', `ST_DWithin(geometri, ${pt}, ${radiusM})`];
    const types = resolveTypes(opts.type);
    if (types?.length) {
      const ors = types.map((t) => `facil_ty ILIKE '%${sqlStr(t)}%'`).join(' OR ');
      clauses.push(`(${ors})`);
    }
    if (opts.bookableOnly) {
      clauses.push(`(book ILIKE 'ja%' OR bookinglink IS NOT NULL)`);
    }

    const sql = [
      'SELECT objekt_id, navn, facil_ty, beskrivels, postnr, postnr_by, beliggenhedskommune,',
      'book, bookinglink, betaling, antal_pl, handicap, vandhane, doegnaab, link,',
      'ST_Y(ST_Centroid(ST_Transform(geometri, 4326))) AS lat,',
      'ST_X(ST_Centroid(ST_Transform(geometri, 4326))) AS lon,',
      `ST_Distance(geometri, ${pt}) AS dist_m`,
      'FROM fkg.t_5800_fac_pkt',
      `WHERE ${clauses.join(' AND ')}`,
      'ORDER BY dist_m ASC',
      `LIMIT ${limit}`,
    ].join(' ');

    const spots = await this.querySql(sql);
    return { centerLabel, lat, lon, spots };
  }
}

export function renderOutdoorSpots(spots: OutdoorSpot[], header: string): string {
  if (!spots.length) {
    return `${header}\n\nNo matching outdoor facilities found in GeoFA / Udinaturen. Try broadening the search or increasing the radius.`;
  }
  const lines = spots.map((s) => {
    const loc = [s.postcode, s.city].filter(Boolean).join(' ') || s.municipality || '';
    const dist = s.distanceKm !== undefined ? ` (${s.distanceKm} km)` : '';
    const meta: string[] = [];
    if (s.capacity) meta.push(`${s.capacity} pladser`);
    if (s.bookable) meta.push(`Booking: ${s.bookable}`);
    if (s.payment) meta.push(`Betaling: ${s.payment}`);
    if (s.water && /^ja/i.test(s.water)) meta.push('Vandpost');
    if (s.handicap && /^ja/i.test(s.handicap)) meta.push('Handicapvenlig');
    const coords = s.lat !== undefined && s.lon !== undefined ? `${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}` : undefined;
    const desc = s.description ? (s.description.length > 180 ? `${s.description.slice(0, 177)}…` : s.description) : undefined;
    return [
      `- **${s.name}** (${s.type})${loc ? ` — ${loc}` : ''}${dist}`,
      meta.length ? `  ${meta.join(' · ')}` : undefined,
      desc ? `  ${desc}` : undefined,
      s.bookingLink ? `  Book: ${s.bookingLink}` : s.link ? `  Info: ${s.link}` : undefined,
      coords ? `  Koordinater: ${coords}` : undefined,
    ]
      .filter(Boolean)
      .join('\n');
  });
  return `${header}\nSource: GeoFA / Udinaturen.dk (Naturstyrelsen & danske kommuner)\n\n${lines.join('\n\n')}`;
}
