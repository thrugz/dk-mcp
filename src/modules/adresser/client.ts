/**
 * Danish address lookup via Klimadatastyrelsen's official Adressevælger (adressevaelger.dk),
 * the replacement for DAWA (which closed 1 October 2026).
 * Includes a pure-math EPSG:25832 (ETRS89 / UTM 32N) -> WGS84 (lat, lon) converter.
 */

const BASE = 'https://adressevaelger.dk';
const DEFAULT_TOKEN = 'adressevaelger123';

export interface AddressHit {
  type: string;
  id: string;
  titel: string;
  husnummerId?: string;
}

export interface HouseNumberDetails {
  id: string;
  label: string;
  roadName?: string;
  houseNo?: string;
  postcode?: string;
  city?: string;
  municipalityCode?: string;
  roadCode?: string;
  utm32?: { x: number; y: number };
  wgs84?: { lat: number; lon: number };
}

/** Convert EPSG:25832 (ETRS89 / UTM zone 32N, metres) to WGS84 (lat, lon in degrees). */
export function utm32nToWgs84(easting: number, northing: number): { lat: number; lon: number } {
  const a = 6378137.0;
  const f = 1 / 298.257222101; // GRS80 (ETRS89)
  const k0 = 0.9996;
  const e2 = 2 * f - f * f;
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const ep2 = e2 / (1 - e2);

  const x = easting - 500000.0;
  const y = northing;
  const m = y / k0;
  const mu = m / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);

  const sin1 = Math.sin(phi1);
  const cos1 = Math.cos(phi1);
  const tan1 = Math.tan(phi1);
  const n1 = a / Math.sqrt(1 - e2 * sin1 * sin1);
  const t1 = tan1 * tan1;
  const c1 = ep2 * cos1 * cos1;
  const r1 = (a * (1 - e2)) / Math.pow(1 - e2 * sin1 * sin1, 1.5);
  const d = x / (n1 * k0);

  const latRad =
    phi1 -
    ((n1 * tan1) / r1) *
      (d ** 2 / 2 -
        ((5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * ep2) * d ** 4) / 24 +
        ((61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * ep2 - 3 * c1 * c1) * d ** 6) / 720);

  const lon0 = (9 * Math.PI) / 180; // UTM zone 32 central meridian = 9°E
  const lonRad =
    lon0 +
    (d -
      ((1 + 2 * t1 + c1) * d ** 3) / 6 +
      ((5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * ep2 + 24 * t1 * t1) * d ** 5) / 120) /
      cos1;

  return {
    lat: Math.round(((latRad * 180) / Math.PI) * 1_000_000) / 1_000_000,
    lon: Math.round(((lonRad * 180) / Math.PI) * 1_000_000) / 1_000_000,
  };
}

/** Strict RFC 4122-shape UUID regex for DAR address / husnummer IDs. */
export const DAR_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class AdresserClient {
  private readonly token: string;

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    token: string = process.env.DK_ADRESSEVAELGER_TOKEN || DEFAULT_TOKEN,
  ) {
    this.token = token;
  }

  private async get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const qs = new URLSearchParams({ ...params, token: this.token });
    const res = await this.fetchImpl(`${BASE}${path}?${qs}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Adressevælger answered HTTP ${res.status}`);
    }
    const raw: unknown = await res.json();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Adressevælger returned an unexpected JSON payload.');
    }
    const data = raw as { status?: string; beskrivelse?: string } & T;
    if (data.status && data.status !== 'ok') {
      throw new Error(`Adressevælger error: ${data.beskrivelse || data.status}`);
    }
    return data;
  }

  async search(text: string, max = 10): Promise<AddressHit[]> {
    const data = await this.get<{ fund?: unknown }>('/adresser/soeg', {
      tekst: text.trim(),
      maksimum: String(Math.min(Math.max(max, 1), 50)),
    });
    return Array.isArray(data.fund)
      ? data.fund.filter((h): h is AddressHit => Boolean(h) && typeof h === 'object' && !Array.isArray(h))
      : [];
  }

  async houseNumber(husnummerId: string): Promise<HouseNumberDetails> {
    const cleanId = husnummerId.trim();
    if (!DAR_UUID_RE.test(cleanId)) {
      throw new Error(`"${husnummerId}" is not a valid DAR husnummer UUID.`);
    }
    const data = await this.get<{ husnummer?: unknown }>(`/husnumre/${encodeURIComponent(cleanId)}`);
    const hn =
      data.husnummer && typeof data.husnummer === 'object' && !Array.isArray(data.husnummer)
        ? (data.husnummer as Record<string, unknown>)
        : undefined;
    if (!hn) throw new Error(`House number ${husnummerId} not found.`);
    const ap =
      hn.adgangspunkt && typeof hn.adgangspunkt === 'object' && !Array.isArray(hn.adgangspunkt)
        ? (hn.adgangspunkt as { koordinater?: { x?: number; y?: number } })
        : undefined;
    const x = ap?.koordinater?.x;
    const y = ap?.koordinater?.y;
    const utm32 =
      typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y) ? { x, y } : undefined;
    const wgs84 = utm32 ? utm32nToWgs84(utm32.x, utm32.y) : undefined;
    const post =
      hn.postnummer && typeof hn.postnummer === 'object' && !Array.isArray(hn.postnummer)
        ? (hn.postnummer as { postnr?: string; navn?: string })
        : undefined;
    const kom =
      hn.navngivenvejkommunedel && typeof hn.navngivenvejkommunedel === 'object' && !Array.isArray(hn.navngivenvejkommunedel)
        ? (hn.navngivenvejkommunedel as { kommune?: string; vejkode?: string })
        : undefined;
    return {
      id: String(hn.id_lokalid ?? cleanId),
      label: String(hn.adgangsadressebetegnelse ?? ''),
      roadName: hn.vejnavn ? String(hn.vejnavn) : undefined,
      houseNo: hn.husnummertekst ? String(hn.husnummertekst) : undefined,
      postcode: post?.postnr,
      city: post?.navn,
      municipalityCode: kom?.kommune,
      roadCode: kom?.vejkode,
      utm32,
      wgs84,
    };
  }
}
