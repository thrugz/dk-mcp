/**
 * Danish Motorregister (DMR) license plate lookup via TjekBil public JSON endpoint.
 * Returns vehicle specs, trailer weight, inspection (syn) history & odometer readings,
 * insurance status, and debt/lien flags. Zero API key, zero login.
 */

const BASE = 'https://www.tjekbil.dk/api/v3/dmr/regnr';
const UA = 'dk-mcp/0.1 (+https://dkmcp.dk)';

export interface BilBasic {
  regNr?: string;
  stelNr?: string;
  status?: string;
  statusDato?: string;
  foersteRegistreringDatoFormateret?: string;
  foersteRegistreringDato?: string;
  bilLeaset?: boolean;
  leasingGyldigFra?: string | null;
  leasingGyldigTil?: string | null;
  koeretoejArtNavn?: string;
  koeretoejAnvendelseNavn?: string;
  maerkeTypeNavn?: string;
  modelTypeNavn?: string;
  variantTypeNavn?: string;
  modelAar?: string;
  farveTypeNavn?: string;
  karrosseriTypeNavn?: string;
  drivkraftTypeNavn?: string;
  motorHestekraefter?: number;
  motorStoersteEffekt?: number;
  motorStoerrelse?: number;
  motorKmPerLiter?: number;
  motorKilometerstand?: number;
  motorElektriskForbrug?: number | null;
  miljoeOplysningCO2Udslip?: number;
  normTypeNavn?: string;
  totalVaegt?: number;
  koereklarVaegtMinimum?: number;
  tilkoblingsmulighed?: boolean;
  tilkoblingsvaegtMedBremser?: number;
  tilkoblingsvaegtUdenBremser?: number;
  siddepladserMinimum?: number;
  antalDoere?: number;
}

export interface BilInspection {
  synsdato?: string;
  synstype?: string;
  synsresultat?: string;
  kmstand?: number;
  firma?: string;
  adresse?: string;
  fejl?: { tekst?: string; beskrivelse?: string }[];
}

export interface BilLookupResponse {
  basic?: BilBasic;
  inspectionData?: { rapporter?: BilInspection[] };
  extended?: {
    insurance?: { selskab?: string; status?: string; oprettet?: string };
  };
  debtData?: {
    laaneDokumenter?: { kreditor?: string; hovedstol?: number; oprettet?: string }[];
    konkurs?: unknown;
  };
  lookupLimitReached?: boolean;
}

export function normalizePlate(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9ÆØÅ]/g, '');
  if (clean.length < 2 || clean.length > 9) {
    throw new Error(`"${raw}" does not look like a valid Danish license plate (e.g. AB12345).`);
  }
  return clean;
}

export class BilClient {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async lookup(plate: string): Promise<BilLookupResponse> {
    const clean = normalizePlate(plate);
    const res = await this.fetchImpl(`${BASE}/${encodeURIComponent(clean)}`, {
      headers: { 'user-agent': UA, accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`No Danish vehicle found for plate "${clean}".`);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Motorregister lookup answered HTTP ${res.status}`);
    }
    const raw: unknown = await res.json();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`No vehicle record returned for plate "${clean}".`);
    }
    const data = raw as BilLookupResponse;
    if (data.lookupLimitReached) {
      throw new Error('Daily public lookup limit reached on TjekBil upstream. Try again later.');
    }
    if (!data.basic?.regNr) {
      throw new Error(`No vehicle record returned for plate "${clean}".`);
    }
    return data;
  }
}
