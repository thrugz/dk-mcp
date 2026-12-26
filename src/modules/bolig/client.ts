/**
 * Danish real estate, building plots (byggegrunde), BBR property register, rentals, and mortgage rates:
 *  - Homes & building plots for sale + BBR/sold history: Boligsiden public API (api.boligsiden.dk)
 *  - Address resolution to DAR UUID: Klimadatastyrelsen Adressevælger (adressevaelger.dk)
 *  - Danish rentals & postcode market medians: Lejebolig.dk SSR Schema.org JSON-LD (Place Dataset + CollectionPage)
 *  - Live Danish mortgage bond prices & rates (Fastforrentet, F-kort, F3, F5): Totalkredit / Nykredit public price overview API
 * Free, zero API key, zero cookies.
 */

import { assertHttpsAllowedHost, fetchWithRedirectGuard } from '../../core/http-guard.js';
import { AdresserClient } from '../adresser/client.js';

const BASE = 'https://api.boligsiden.dk';
const LEJEBOLIG_BASE = 'https://www.lejebolig.dk';
const LEJEBOLIG_HOST_RE = /^(www\.)?lejebolig\.dk$/;
const MORTGAGE_BASE = 'https://gateway.api.nykredit.it/mortgage-product-and-price-overview';
const MORTGAGE_FIXED_QUERY =
  'bondCouponType==FIXED_RATE_COUPON_BOND;preredemptionType==FULLY_CALLABLE;danishMortgageBondType==SDO;denominationCurrency==DKK;lifeCycleStatus==AVAILABLE;openForLoanOfferFlag==true';
const MORTGAGE_FLOAT_QUERY =
  'bondCouponType==FLOATING_RATE_COUPON_BOND;danishMortgageBondType==SDO;denominationCurrency==DKK;lifeCycleStatus==AVAILABLE;openForLoanOfferFlag==true';
const UA = 'dk-mcp/0.1 (+https://dkmcp.dk)';

const TYPE_ALIASES: Record<string, string> = {
  villa: 'villa',
  hus: 'villa',
  parcelhus: 'villa',
  condo: 'condo',
  ejerlejlighed: 'condo',
  lejlighed: 'condo',
  'terraced house': 'terraced house',
  raekkehus: 'terraced house',
  rækkehus: 'terraced house',
  'holiday house': 'holiday house',
  sommerhus: 'holiday house',
  fritidshus: 'holiday house',
  cooperative: 'cooperative',
  andelsbolig: 'cooperative',
  andel: 'cooperative',
  allotment: 'allotment',
  'allotment house': 'allotment',
  kolonihave: 'allotment',
  farm: 'farm',
  landejendom: 'farm',
  'hobby farm': 'hobby farm',
  hobbylandbrug: 'hobby farm',
  'villa apartment': 'villa apartment',
  villalejlighed: 'villa apartment',
  'full year plot': 'full year plot',
  helårsgrund: 'full year plot',
  helaarsgrund: 'full year plot',
  'holiday plot': 'holiday plot',
  fritidsgrund: 'holiday plot',
  sommerhusgrund: 'holiday plot',
  byggegrund: 'full year plot,holiday plot',
  byggegrunde: 'full year plot,holiday plot',
  grund: 'full year plot,holiday plot',
  plot: 'full year plot,holiday plot',
  plots: 'full year plot,holiday plot',
  forest: 'forest',
  skov: 'forest',
  houseboat: 'houseboat',
  husbåd: 'houseboat',
};

const RENTAL_TYPE_PATH: Record<string, string> = {
  alle: 'lejeboliger',
  all: 'lejeboliger',
  lejlighed: 'lejligheder',
  lejligheder: 'lejligheder',
  apartment: 'lejligheder',
  hus: 'huse',
  huse: 'huse',
  house: 'huse',
  rækkehus: 'raekkehuse',
  raekkehus: 'raekkehuse',
  rækkehuse: 'raekkehuse',
  værelse: 'vaerelser',
  vaerelse: 'vaerelser',
  værelser: 'vaerelser',
  room: 'vaerelser',
};

export interface BoligSearchParams {
  zipCodes?: string;
  municipalities?: string;
  cities?: string;
  addressTypes?: string;
  priceMin?: number;
  priceMax?: number;
  areaMin?: number;
  areaMax?: number;
  lotAreaMin?: number;
  lotAreaMax?: number;
  roomsMin?: number;
  openHouse?: boolean;
  sortBy?:
    | 'price'
    | 'perAreaPrice'
    | 'livingArea'
    | 'lotArea'
    | 'timeOnMarket'
    | 'daysListed'
    | 'lastPriceDropAt';
  sortAscending?: boolean;
  limit?: number;
}

export interface BoligCase {
  caseID: string;
  slug?: string;
  addressType?: string;
  priceCash?: number;
  perAreaPrice?: number;
  monthlyExpense?: number;
  housingArea?: number;
  lotArea?: number;
  numberOfRooms?: number;
  yearBuilt?: number;
  energyLabel?: string;
  daysOnMarket?: number;
  priceChangePercentage?: number;
  descriptionTitle?: string;
  descriptionBody?: string;
  utilitiesConnectionFee?: { includedInPrice?: boolean | null; amount?: number | null };
  realtor?: { name?: string };
  address?: {
    addressID?: string;
    roadName?: string;
    houseNumber?: string;
    floor?: string;
    door?: string;
    zipCode?: number;
    cityName?: string;
    livingArea?: number;
    slug?: string;
  };
}

export interface BbrBuilding {
  buildingName?: string;
  buildingNumber?: string;
  yearBuilt?: number;
  housingArea?: number;
  totalArea?: number;
  basementArea?: number;
  numberOfRooms?: number;
  numberOfBathrooms?: number;
  numberOfToilets?: number;
  numberOfFloors?: number;
  externalWallMaterial?: string;
  roofingMaterial?: string;
  heatingInstallation?: string;
  supplementaryHeating?: string;
}

export interface BoligRegistration {
  date?: string;
  amount?: number;
  perAreaPrice?: number;
  livingArea?: number;
  area?: number;
  type?: string;
}

export interface BoligAddress {
  addressID: string;
  addressType?: string;
  roadName?: string;
  houseNumber?: string;
  floor?: string;
  door?: string;
  zipCode?: number;
  cityName?: string;
  slug?: string;
  livingArea?: number;
  weightedArea?: number;
  lotArea?: number;
  energyLabel?: string;
  latestValuation?: number;
  isOnMarket?: boolean;
  casePrice?: number;
  bfeNumbers?: number[];
  buildings?: BbrBuilding[];
  registrations?: BoligRegistration[];
  municipality?: {
    name?: string;
    municipalityCode?: number;
    councilTaxPercentage?: number;
    churchTaxPercentage?: number;
    landValueTaxLevelPerThousand?: number;
    population?: number;
    numberOfSchools?: number;
  };
  cases?: BoligCase[];
}

export interface RentalHit {
  name: string;
  url: string;
}

export interface RentalMarketStats {
  placeName?: string;
  dateModified?: string;
  availableListings?: number;
  newListingsPerMonth?: number;
  medianRentApartmentDkk?: number;
  medianSizeApartmentSqm?: number;
  medianRentHouseDkk?: number;
  medianSizeHouseSqm?: number;
  medianRentRoomDkk?: number;
  medianRentPerSqmDkk?: number;
  rentPerSqmYoYPct?: number;
  medianDaysToRented?: number;
  demandIndex?: number;
}

export interface RentalSearchResult {
  city: string;
  zipCode?: string;
  url: string;
  headline: string;
  totalCount?: number;
  marketNote?: string;
  marketStats?: RentalMarketStats;
  items: RentalHit[];
}

export interface RentalDetail {
  name: string;
  url: string;
  type?: string;
  priceDkk?: number;
  rooms?: number;
  sqm?: number;
  address?: string;
  datePosted?: string;
}

export interface MortgageBondRate {
  category: 'fixed' | 'floating';
  name: string;
  isin: string;
  tenorYears?: number;
  couponPct: number;
  offerPrice?: number;
  spotPrice?: number;
  effectiveRatePct?: number;
  interestOnlyYears?: number;
  maturityDate?: string;
  updatedAt?: string;
}

export interface MortgageAdjustRate {
  name: string;
  tenorYears?: number;
  cashInterestRatePct: number;
  interestOnlyYears?: number;
  updatedAt?: string;
}

export interface MortgageRatesSnapshot {
  source: string;
  fetchedAt: string;
  fixed: MortgageBondRate[];
  floating: MortgageBondRate[];
  adjustable: MortgageAdjustRate[];
}

export interface MortgageMonthlyEstimate {
  label: string;
  nominalRatePct: number;
  offerPrice?: number;
  principalDkk: number;
  bidragPct: number;
  interestOnly: boolean;
  grossMonthlyDkk: number;
  netMonthlyDkk: number;
  totalWithExpenseGrossDkk?: number;
  totalWithExpenseNetDkk?: number;
}

export function normalizeAddressTypes(raw?: string): string | undefined {
  if (!raw?.trim()) return undefined;
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const k = part.trim().toLowerCase();
    if (!k) continue;
    const mapped = Object.hasOwn(TYPE_ALIASES, k) ? TYPE_ALIASES[k]! : k;
    for (const piece of mapped.split(',')) {
      if (piece && !out.includes(piece)) out.push(piece);
    }
  }
  return out.length ? out.join(',') : undefined;
}

export function slugifyDkCity(city: string): string {
  return city
    .trim()
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'oe')
    .replace(/å/g, 'aa')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function formatDkk(amount?: number): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '?';
  return `${Math.round(amount).toLocaleString('da-DK')} kr.`;
}

export function formatAddressLine(a?: {
  roadName?: string;
  houseNumber?: string;
  floor?: string;
  door?: string;
  zipCode?: number;
  cityName?: string;
}): string {
  if (!a) return 'Ukendt adresse';
  const street = [a.roadName, a.houseNumber].filter(Boolean).join(' ');
  const unit = [a.floor ? `${a.floor}.` : undefined, a.door].filter(Boolean).join(' ');
  const post = [a.zipCode, a.cityName].filter(Boolean).join(' ');
  return [[street, unit].filter(Boolean).join(', '), post].filter(Boolean).join(', ');
}

function extractJsonLdBlocks(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const re = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(m[1]!.trim()) as unknown;
      if (Array.isArray(parsed)) {
        for (const el of parsed) {
          if (el && typeof el === 'object' && !Array.isArray(el)) out.push(el as Record<string, unknown>);
        }
      } else if (parsed && typeof parsed === 'object') {
        out.push(parsed as Record<string, unknown>);
      }
    } catch {
      // ignore malformed ld+json block
    }
  }
  return out;
}

export function parseRentalMarketStats(blocks: Record<string, unknown>[]): RentalMarketStats | undefined {
  const place = blocks.find((b) => b && typeof b === 'object' && b['@type'] === 'Place');
  const dataset = place?.subjectOf as
    | {
        dateModified?: string;
        variableMeasured?: { name?: string; value?: unknown }[];
      }
    | undefined;
  const vars = Array.isArray(dataset?.variableMeasured) ? dataset.variableMeasured : [];
  if (!vars.length) return undefined;

  const num = (v: unknown): number | undefined => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (!trimmed) return undefined;
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
  };

  const stats: RentalMarketStats = {
    placeName: typeof place?.name === 'string' ? place.name : undefined,
    dateModified: typeof dataset?.dateModified === 'string' ? dataset.dateModified : undefined,
  };

  for (const item of vars) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name ?? '').toLowerCase();
    const val = num(item.value);
    if (val === undefined) continue;
    if (name === 'available listings') stats.availableListings = val;
    else if (name === 'new listings per month') stats.newListingsPerMonth = val;
    else if (name === 'median rent, apartment') stats.medianRentApartmentDkk = val;
    else if (name === 'median size, apartment') stats.medianSizeApartmentSqm = val;
    else if (name === 'median rent, house') stats.medianRentHouseDkk = val;
    else if (name === 'median size, house') stats.medianSizeHouseSqm = val;
    else if (name === 'median rent, room') stats.medianRentRoomDkk = val;
    else if (name === 'median monthly rent per square meter') stats.medianRentPerSqmDkk = val;
    else if (name.includes('change in rent per square meter')) stats.rentPerSqmYoYPct = val;
    else if (name.includes('median days from listing to rented')) stats.medianDaysToRented = val;
    else if (name.includes('demand index')) stats.demandIndex = val;
  }

  return stats;
}

export function parseIsoTenorYears(period?: string): number | undefined {
  if (!period) return undefined;
  const m = /^P(\d+)Y$/i.exec(period.trim());
  return m ? Number(m[1]) : undefined;
}

function detectInterestOnlyYears(name: string): number | undefined {
  const m = /(\d+)\s*års?\s*afdragsfri/i.exec(name);
  return m ? Number(m[1]) : undefined;
}

/**
 * Estimate indicative monthly Danish realkredit payment (ydelse før og efter skat).
 * For callable bond loans with offerPrice < 100, adjusts principal for kurstab:
 *   principal = loanAmount / (offerPrice / 100).
 * Applies standard Danish rentefradrag (~33.1% on annual interest+bidrag up to 50,000 kr., ~25.1% above).
 */
export function estimateMortgageMonthly(opts: {
  label: string;
  loanAmountDkk: number;
  nominalRatePct: number;
  offerPrice?: number;
  tenorYears?: number;
  bidragPct?: number;
  interestOnly?: boolean;
  monthlyExpenseDkk?: number;
}): MortgageMonthlyEstimate {
  const tenorYears = opts.tenorYears ?? 30;
  const interestOnly = Boolean(opts.interestOnly);
  const bidragPct = opts.bidragPct ?? (interestOnly ? 1.06 : 0.74);
  // Adjust principal for kurstab when issuing callable bonds below par (kurs < 100)
  const priceFactor =
    typeof opts.offerPrice === 'number' && opts.offerPrice > 50 && opts.offerPrice < 100 ? opts.offerPrice / 100 : 1;
  const principalDkk = Math.round(opts.loanAmountDkk / priceFactor);

  const r = opts.nominalRatePct / 100 / 12;
  const n = tenorYears * 12;
  const monthlyInterest = principalDkk * r;
  const monthlyBidrag = principalDkk * (bidragPct / 100 / 12);
  let monthlyDebtService: number;
  if (interestOnly) {
    monthlyDebtService = monthlyInterest;
  } else if (r <= 0) {
    monthlyDebtService = principalDkk / n;
  } else {
    monthlyDebtService = (principalDkk * r) / (1 - Math.pow(1 + r, -n));
  }

  const grossMonthlyDkk = Math.round(monthlyDebtService + monthlyBidrag);
  const annualDeductible = (monthlyInterest + monthlyBidrag) * 12;
  const lowBracket = Math.min(annualDeductible, 50_000);
  const highBracket = Math.max(0, annualDeductible - 50_000);
  const monthlyTaxSaving = (lowBracket * 0.331 + highBracket * 0.251) / 12;
  const netMonthlyDkk = Math.round(grossMonthlyDkk - monthlyTaxSaving);

  return {
    label: opts.label,
    nominalRatePct: opts.nominalRatePct,
    offerPrice: opts.offerPrice,
    principalDkk,
    bidragPct,
    interestOnly,
    grossMonthlyDkk,
    netMonthlyDkk,
    ...(typeof opts.monthlyExpenseDkk === 'number'
      ? {
          totalWithExpenseGrossDkk: Math.round(grossMonthlyDkk + opts.monthlyExpenseDkk),
          totalWithExpenseNetDkk: Math.round(netMonthlyDkk + opts.monthlyExpenseDkk),
        }
      : {}),
  };
}

interface RawNykreditBond {
  isinCode?: string;
  interestRateInformation?: { interestRate?: { percentage?: number; dateTime?: string } };
  characteristics?: {
    loanTenorPeriod?: string;
    loanTypeDisplayName?: string;
    maturityDate?: string;
  };
  disbursementPriceInformation?: {
    offerPrice?: { value?: number; dateTime?: string };
    spotPrice?: { value?: number; dateTime?: string };
    yieldToMaturity?: { percentage?: number };
  };
}

interface RawNykreditLoan {
  loanTenorPeriod?: string;
  loanTypeDisplayName?: string;
  cashInterestRate?: { percentage?: number; dateTime?: string };
}

export class BoligClient {
  private readonly adresser: AdresserClient;
  private mortgageCache?: { at: number; data: MortgageRatesSnapshot };

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    adresser?: AdresserClient,
  ) {
    this.adresser = adresser ?? new AdresserClient(fetchImpl);
  }

  private async get<T>(path: string): Promise<T> {
    const res = await this.fetchImpl(`${BASE}${path}`, {
      headers: { 'user-agent': UA, accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Boligsiden answered HTTP ${res.status}`);
    }
    const data = (await res.json()) as unknown;
    if (!data || typeof data !== 'object') {
      throw new Error('Boligsiden returned an invalid JSON payload.');
    }
    return data as T;
  }

  async searchCases(params: BoligSearchParams): Promise<{ totalHits: number; cases: BoligCase[] }> {
    const qs = new URLSearchParams();
    if (params.zipCodes) qs.set('zipCodes', params.zipCodes.replace(/\s+/g, ''));
    if (params.municipalities) qs.set('municipalities', params.municipalities.trim());
    if (params.cities) qs.set('cities', params.cities.trim());
    const types = normalizeAddressTypes(params.addressTypes);
    if (types) qs.set('addressTypes', types);
    if (params.priceMin !== undefined) qs.set('priceMin', String(params.priceMin));
    if (params.priceMax !== undefined) qs.set('priceMax', String(params.priceMax));
    if (params.areaMin !== undefined) qs.set('areaMin', String(params.areaMin));
    if (params.areaMax !== undefined) qs.set('areaMax', String(params.areaMax));
    if (params.lotAreaMin !== undefined) qs.set('lotAreaMin', String(params.lotAreaMin));
    if (params.lotAreaMax !== undefined) qs.set('lotAreaMax', String(params.lotAreaMax));
    if (params.roomsMin !== undefined) qs.set('numberOfRoomsMin', String(params.roomsMin));
    if (params.openHouse) qs.set('openHouse', 'true');
    if (params.sortBy) qs.set('sortBy', params.sortBy);
    if (params.sortAscending !== undefined) qs.set('sortAscending', String(params.sortAscending));
    qs.set('per_page', String(Math.min(Math.max(params.limit ?? 10, 1), 25)));

    const data = await this.get<{ totalHits?: number; cases?: BoligCase[] | null }>(`/search/cases?${qs}`);
    return {
      totalHits: typeof data.totalHits === 'number' ? data.totalHits : 0,
      cases: Array.isArray(data.cases) ? data.cases : [],
    };
  }

  async lookupBbr(addressOrId: string): Promise<BoligAddress> {
    const trimmed = addressOrId.trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed);
    const candidateIds: string[] = [];

    if (isUuid) {
      candidateIds.push(trimmed);
    } else {
      const hits = await this.adresser.search(trimmed, 5);
      for (const h of hits) {
        if (h.id && !candidateIds.includes(h.id)) candidateIds.push(h.id);
        if (h.husnummerId && !candidateIds.includes(h.husnummerId)) candidateIds.push(h.husnummerId);
      }
      if (!candidateIds.length) {
        throw new Error(`No Danish address matched "${trimmed}". Try including road name, house number, and postcode.`);
      }
    }

    for (const id of candidateIds) {
      const res = await this.fetchImpl(`${BASE}/addresses/${encodeURIComponent(id)}`, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (res.ok) {
        const data = (await res.json()) as unknown;
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error('Boligsiden BBR returned an invalid response.');
        }
        return data as BoligAddress;
      }
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 404) continue;
      throw new Error(`Boligsiden answered HTTP ${res.status}`);
    }
    throw new Error(
      `No residential BBR/Boligsiden record found for "${trimmed}" (commercial/municipal buildings are not indexed on Boligsiden).`,
    );
  }

  async searchRentals(opts: {
    city?: string;
    zipCode?: string;
    type?: string;
    limit?: number;
  }): Promise<RentalSearchResult> {
    const rawZip = (opts.zipCode ?? '').trim();
    const rawCity = (opts.city ?? '').trim();
    const zipMatch = /^\d{4}$/.exec(rawZip) ?? /^\d{4}$/.exec(rawCity);
    const zipCode = zipMatch ? zipMatch[0] : undefined;
    const slug = zipCode ?? slugifyDkCity(rawCity);
    if (!slug) {
      throw new Error('Please provide a Danish postcode (e.g. "2100", "8000") or city name (e.g. "København", "Aarhus").');
    }

    const typeKey = (opts.type ?? 'alle').trim().toLowerCase();
    const typeSeg = Object.hasOwn(RENTAL_TYPE_PATH, typeKey) ? RENTAL_TYPE_PATH[typeKey]! : 'lejeboliger';
    const url = `${LEJEBOLIG_BASE}/${typeSeg}/${encodeURIComponent(slug)}`;
    const { res, finalUrl: guardedUrl } = await fetchWithRedirectGuard(
      this.fetchImpl,
      url,
      { headers: { 'user-agent': UA, accept: 'text/html' } },
      { allowedHostPattern: LEJEBOLIG_HOST_RE, label: 'Lejebolig.dk', timeoutMs: 12_000 },
    );
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`No rental listings page found on Lejebolig.dk for "${zipCode ?? rawCity}".`);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Lejebolig.dk answered HTTP ${res.status}`);
    }
    const html = await res.text();
    const finalUrl = res.url || guardedUrl;
    const blocks = extractJsonLdBlocks(html);

    const col = blocks.find((b) => b['@type'] === 'CollectionPage');
    const faq = blocks.find((b) => b['@type'] === 'FAQPage');
    let marketStats = parseRentalMarketStats(blocks);

    // Filtered pages (e.g. /lejligheder/2100) omit the Place Dataset JSON-LD; fetch /lejeboliger/{slug} for full postcode medians
    if (!marketStats && typeSeg !== 'lejeboliger') {
      try {
        const { res: statsRes } = await fetchWithRedirectGuard(
          this.fetchImpl,
          `${LEJEBOLIG_BASE}/lejeboliger/${encodeURIComponent(slug)}`,
          { headers: { 'user-agent': UA, accept: 'text/html' } },
          { allowedHostPattern: LEJEBOLIG_HOST_RE, label: 'Lejebolig.dk', timeoutMs: 10_000 },
        );
        if (statsRes.ok) {
          const statsBlocks = extractJsonLdBlocks(await statsRes.text());
          marketStats = parseRentalMarketStats(statsBlocks);
        } else {
          await statsRes.body?.cancel().catch(() => undefined);
        }
      } catch {
        // non-fatal: return listings even if stats sub-fetch fails
      }
    }

    const mainEntity = col?.mainEntity as { numberOfItems?: number; itemListElement?: unknown } | undefined;
    const rawItems = Array.isArray(mainEntity?.itemListElement) ? mainEntity.itemListElement : [];
    const items: RentalHit[] = rawItems
      .filter(
        (x): x is { name: unknown; url: unknown } =>
          Boolean(x && typeof x === 'object' && (x as { name?: unknown }).name && (x as { url?: unknown }).url),
      )
      .slice(0, Math.min(Math.max(opts.limit ?? 10, 1), 25))
      .map((x) => ({ name: String(x.name), url: String(x.url) }));

    let marketNote: string | undefined;
    const faqArr = Array.isArray(faq?.mainEntity) ? (faq.mainEntity as { acceptedAnswer?: { text?: string } }[]) : [];
    const firstAns = faqArr[0]?.acceptedAnswer?.text;
    if (typeof firstAns === 'string' && firstAns) {
      marketNote = firstAns.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    }

    const displayPlace = marketStats?.placeName ?? (rawCity && !zipCode ? rawCity : zipCode ? `Postnr. ${zipCode}` : slug);

    return {
      city: displayPlace,
      zipCode,
      url: finalUrl,
      headline: String(col?.description ?? col?.name ?? `Lejeboliger i ${displayPlace}`),
      totalCount: typeof mainEntity?.numberOfItems === 'number' ? mainEntity.numberOfItems : marketStats?.availableListings,
      marketNote,
      marketStats,
      items,
    };
  }

  async getRentalDetail(listingUrl: string): Promise<RentalDetail> {
    const trimmed = listingUrl.trim();
    let parsed: URL;
    try {
      parsed = assertHttpsAllowedHost(trimmed, LEJEBOLIG_HOST_RE, 'Lejebolig.dk');
    } catch {
      throw new Error('Expected a Lejebolig.dk listing URL starting with https://www.lejebolig.dk/lejebolig/...');
    }
    const rawPath = trimmed.replace(/^https?:\/\/[^/?#]*/i, '').split(/[?#]/)[0] ?? '';
    let decodedRawPath: string;
    let decodedPath: string;
    try {
      decodedRawPath = decodeURIComponent(rawPath);
      decodedPath = decodeURIComponent(parsed.pathname);
    } catch {
      throw new Error('Expected a Lejebolig.dk listing URL starting with https://www.lejebolig.dk/lejebolig/...');
    }
    if (
      !decodedPath.startsWith('/lejebolig/') ||
      rawPath.includes('..') ||
      rawPath.includes('\\') ||
      decodedRawPath.includes('..') ||
      decodedRawPath.includes('\\') ||
      decodedPath.includes('..') ||
      decodedPath.includes('\\') ||
      parsed.pathname.includes('..') ||
      parsed.pathname.includes('\\')
    ) {
      throw new Error('Expected a Lejebolig.dk listing URL starting with https://www.lejebolig.dk/lejebolig/...');
    }
    const { res } = await fetchWithRedirectGuard(
      this.fetchImpl,
      parsed.href,
      { headers: { 'user-agent': UA, accept: 'text/html' } },
      { allowedHostPattern: LEJEBOLIG_HOST_RE, label: 'Lejebolig.dk', timeoutMs: 12_000 },
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Lejebolig.dk listing answered HTTP ${res.status}`);
    }
    const html = await res.text();
    const blocks = extractJsonLdBlocks(html);
    const listing = blocks.find((b) => b['@type'] === 'RealEstateListing');
    if (!listing) throw new Error('Could not find structured RealEstateListing metadata on that Lejebolig.dk page.');

    const item = listing.itemOffered as {
      '@type'?: string;
      numberOfRooms?: number;
      floorSize?: { value?: number };
      address?: { streetAddress?: string; postalCode?: string; addressLocality?: string };
    } | undefined;
    const offers = listing.offers as { price?: number } | undefined;
    const addr = item?.address
      ? [item.address.streetAddress, [item.address.postalCode, item.address.addressLocality].filter(Boolean).join(' ')]
          .filter(Boolean)
          .join(', ')
      : undefined;

    return {
      name: String(listing.name ?? listing.headline ?? 'Lejebolig'),
      url: String(listing.url ?? trimmed),
      type: item?.['@type'],
      priceDkk: typeof offers?.price === 'number' ? offers.price : undefined,
      rooms: typeof item?.numberOfRooms === 'number' ? item.numberOfRooms : undefined,
      sqm: typeof item?.floorSize?.value === 'number' ? item.floorSize.value : undefined,
      address: addr,
      datePosted: listing.datePosted ? String(listing.datePosted) : undefined,
    };
  }

  /**
   * Fetch live Danish mortgage bond prices & rates (Fastforrentet, F-kort, F3, F5)
   * from Totalkredit / Nykredit's official public price overview API (15-min cache).
   */
  async getMortgageRates(): Promise<MortgageRatesSnapshot> {
    if (this.mortgageCache && Date.now() - this.mortgageCache.at < 15 * 60_000) {
      return this.mortgageCache.data;
    }

    const headers = { accept: 'application/json;v=1', 'user-agent': UA };
    const fetchJson = async <T>(url: string): Promise<T> => {
      const res = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`Totalkredit/Nykredit rates API answered HTTP ${res.status}`);
      }
      const data = (await res.json()) as unknown;
      return (data && typeof data === 'object' ? data : {}) as T;
    };

    const [fixedRes, floatRes, adjRes] = await Promise.all([
      fetchJson<{ bondProductsAndPrices?: RawNykreditBond[] }>(
        `${MORTGAGE_BASE}/get-bond-products-and-prices?query=${encodeURIComponent(MORTGAGE_FIXED_QUERY)}`,
      ),
      fetchJson<{ bondProductsAndPrices?: RawNykreditBond[] }>(
        `${MORTGAGE_BASE}/get-bond-products-and-prices?query=${encodeURIComponent(MORTGAGE_FLOAT_QUERY)}`,
      ),
      fetchJson<{ loanProductsAndPrices?: RawNykreditLoan[] }>(`${MORTGAGE_BASE}/get-loan-products-and-prices`),
    ]);

    const mapBond = (category: 'fixed' | 'floating', b: RawNykreditBond): MortgageBondRate | null => {
      if (!b || typeof b !== 'object') return null;
      const coupon = b.interestRateInformation?.interestRate?.percentage;
      if (typeof coupon !== 'number' || !Number.isFinite(coupon)) return null;
      const name = b.characteristics?.loanTypeDisplayName ?? b.isinCode ?? 'Realkreditlån';
      return {
        category,
        name,
        isin: b.isinCode ?? '',
        tenorYears: parseIsoTenorYears(b.characteristics?.loanTenorPeriod),
        couponPct: coupon,
        offerPrice: b.disbursementPriceInformation?.offerPrice?.value,
        spotPrice: b.disbursementPriceInformation?.spotPrice?.value,
        effectiveRatePct: b.disbursementPriceInformation?.yieldToMaturity?.percentage,
        interestOnlyYears: detectInterestOnlyYears(name),
        maturityDate: b.characteristics?.maturityDate,
        updatedAt:
          b.disbursementPriceInformation?.spotPrice?.dateTime ??
          b.disbursementPriceInformation?.offerPrice?.dateTime ??
          b.interestRateInformation?.interestRate?.dateTime,
      };
    };

    const fixedRaw = Array.isArray(fixedRes.bondProductsAndPrices) ? fixedRes.bondProductsAndPrices : [];
    const fixed = fixedRaw
      .map((b) => mapBond('fixed', b))
      .filter((b): b is MortgageBondRate => b !== null && (b.offerPrice ?? 100) >= 85)
      .sort((a, b) => (b.tenorYears ?? 0) - (a.tenorYears ?? 0) || (a.interestOnlyYears ?? 0) - (b.interestOnlyYears ?? 0) || b.couponPct - a.couponPct);

    const floatRaw = Array.isArray(floatRes.bondProductsAndPrices) ? floatRes.bondProductsAndPrices : [];
    const floating = floatRaw
      .map((b) => mapBond('floating', b))
      .filter((b): b is MortgageBondRate => b !== null)
      .sort((a, b) => a.couponPct - b.couponPct);

    const adjRaw = Array.isArray(adjRes.loanProductsAndPrices) ? adjRes.loanProductsAndPrices : [];
    const adjustable: MortgageAdjustRate[] = adjRaw
      .filter((l): l is RawNykreditLoan => Boolean(l && typeof l === 'object' && typeof l.cashInterestRate?.percentage === 'number'))
      .map((l) => {
        const name = l.loanTypeDisplayName ?? 'Tilpasningslån';
        return {
          name,
          tenorYears: parseIsoTenorYears(l.loanTenorPeriod),
          cashInterestRatePct: l.cashInterestRate!.percentage!,
          interestOnlyYears: detectInterestOnlyYears(name),
          updatedAt: l.cashInterestRate?.dateTime,
        };
      });

    const snapshot: MortgageRatesSnapshot = {
      source: 'Totalkredit / Nykredit (public price list)',
      fetchedAt: new Date().toISOString(),
      fixed,
      floating,
      adjustable,
    };
    if (fixed.length > 0 || floating.length > 0 || adjustable.length > 0) {
      this.mortgageCache = { at: Date.now(), data: snapshot };
    }
    return snapshot;
  }
}
