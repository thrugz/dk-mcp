/**
 * Live Danish mobile-operator ("mobil med abonnement") price comparison client.
 *
 * Queries 8 Danish mobile operators directly in parallel (zero login, zero API key)
 * to compare device price, monthly plan cost, binding period, setup/admin/delivery fees,
 * and true all-in minimum total cost ("mindstepris"):
 *   - Call me   (`callme.dk` — Olympus storefront + PDP `:default-variant` & JSON-LD)
 *   - Norlys    (`shop.norlys.dk` — Olympus storefront + PDP `data-vue-query-state`)
 *   - Telenor   (`telenor.dk` — JSON-LD catalog + PDP embedded JSON plans & prices)
 *   - YouSee    (`yousee.dk` — `window.portal.initialState.productsList` `pricingMatrix`)
 *   - 3         (`3.dk` — `window.APOLLO_CONSUMER_STATE` catalog)
 *   - CBB Mobil (`cbb.dk` — Next.js storefront cards + RSC `legalText`)
 *   - Telmore   (`telmore.dk` — storefront SSR catalog cards)
 *   - OiSTER    (`oister.dk` — embedded JSON catalog, cash / 0% installment without binding)
 *
 * All outbound calls use hardcoded HTTPS operator origins, bounded timeouts,
 * in-flight request coalescing, and bounded in-memory caching.
 */

import { fetchWithRedirectGuard, setBoundedCache } from '../../core/http-guard.js';

export const MOBIL_OPERATORS = [
  'callme',
  'norlys',
  'telenor',
  'yousee',
  'tre',
  'cbb',
  'telmore',
  'oister',
] as const;

export type MobilOperator = (typeof MOBIL_OPERATORS)[number];

export const MOBIL_OPERATOR_LABELS: Readonly<Record<MobilOperator, string>> = Object.freeze({
  callme: 'Call me',
  norlys: 'Norlys',
  telenor: 'Telenor',
  yousee: 'YouSee',
  tre: '3',
  cbb: 'CBB Mobil',
  telmore: 'Telmore',
  oister: 'OiSTER',
});

const UA = 'Mozilla/5.0 (compatible; dk-mcp/0.2; +https://dkmcp.dk)';
const TIMEOUT_MS = 10_000;
const CATALOG_CACHE_TTL_MS = 10 * 60_000;
const PDP_CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 120;

const ORIGINS: Readonly<Record<MobilOperator, string>> = Object.freeze({
  callme: 'https://www.callme.dk',
  norlys: 'https://shop.norlys.dk',
  telenor: 'https://www.telenor.dk',
  yousee: 'https://yousee.dk',
  tre: 'https://www.3.dk',
  cbb: 'https://www.cbb.dk',
  telmore: 'https://www.telmore.dk',
  oister: 'https://www.oister.dk',
});

const OPERATOR_HOST_PATTERNS: Readonly<Record<MobilOperator, RegExp>> = Object.freeze({
  callme: /^(?:www\.)?callme\.dk$/i,
  norlys: /^(?:shop\.|www\.)?norlys\.dk$/i,
  telenor: /^(?:www\.)?telenor\.dk$/i,
  yousee: /^(?:www\.)?yousee\.dk$/i,
  tre: /^(?:www\.)?3\.dk$/i,
  cbb: /^(?:www\.)?cbb\.dk$/i,
  telmore: /^(?:www\.)?telmore\.dk$/i,
  oister: /^(?:www\.)?oister\.dk$/i,
});

const ACCESSORY_HINT_RE =
  /\b(airpods|earbuds|watch|ur|ipad|tablet|tab\b|switch|playstation|ps5|xbox|høretelefon|headset|højttaler|speaker|cover|etui|oplader|charger|cable|kabel|laptop|macbook|pc\b|router|modem|tilbehør)\b/i;

export interface MobilPlanOption {
  planName: string;
  devicePriceDkk?: number;
  planMonthlyDkk?: number;
  planAfterMonthlyDkk?: number;
  bindingMonths: number;
  feesDkk?: number;
  minimumTotalDkk: number;
}

export interface MobilOperatorOffer {
  operator: MobilOperator;
  operatorLabel: string;
  title: string;
  brand?: string;
  storage?: string;
  devicePriceDkk?: number;
  cashPriceDkk?: number;
  discountDkk?: number;
  planName?: string;
  planMonthlyDkk?: number;
  planAfterMonthlyDkk?: number;
  bindingMonths?: number;
  feesDkk?: number;
  minimumTotalDkk: number;
  inStock?: boolean;
  stockText?: string;
  url: string;
  note?: string;
  otherPlans?: MobilPlanOption[];
}

export interface MobilSearchResult {
  query: string;
  storageFilter?: string;
  offers: MobilOperatorOffer[];
  operatorErrors: Partial<Record<MobilOperator, string>>;
  fetchedAt: string;
}

export interface MobilSearchOptions {
  operators?: readonly MobilOperator[];
  storage?: string;
}

export interface CatalogLink {
  name: string;
  url: string;
}

/** Parse a Danish currency string such as `"16.742 kr."`, `"17.999,-"`, or `"-2.300,-"` into a finite number. */
export function parseDkkAmount(raw: unknown): number | undefined {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw * 100) / 100 : undefined;
  }
  if (typeof raw !== 'string') return undefined;
  if (/^\s*-?\d+\.\d{1,2}\s*$/.test(raw)) {
    const n = Number.parseFloat(raw.trim());
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
  }
  const m = raw.match(/-?\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|-?\d+(?:,\d{1,2})?/);
  if (!m) return undefined;
  const normalized = m[0]!.replace(/\./g, '').replace(',', '.');
  const n = Number.parseFloat(normalized);
  return Number.isFinite(n) ? n : undefined;
}

/** Extract a normalized storage label such as `"256 GB"` or `"1 TB"` from text. */
export function extractStorageLabel(text: string): string | undefined {
  const m = text.match(/\b(64|128|256|512)\s*gb\b|\b([12])\s*tb\b/i);
  if (!m) return undefined;
  if (m[1]) return `${m[1]} GB`;
  if (m[2]) return `${m[2]} TB`;
  return undefined;
}

/** Decode common HTML entities (named & numeric) for JSON embedded in HTML attributes. */
export function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => {
      const code = Number.parseInt(h, 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, n: string) => {
      const code = Number.parseInt(n, 10);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&');
}

/** Resolve a relative or same-origin URL strictly against a hardcoded operator origin (SSRF guard). */
export function resolveOperatorUrl(origin: string, rawPath: string): string | undefined {
  try {
    const u = new URL(rawPath.trim(), origin);
    if (u.origin !== origin || u.protocol !== 'https:') return undefined;
    return u.href;
  } catch {
    return undefined;
  }
}

function normalizeMatchText(s: string): string {
  return s
    .toLowerCase()
    .replace(/([a-z0-9])\+/g, '$1 plus')
    .replace(/(\d+)\s*(gb|tb)\b/g, '$1$2')
    .replace(/[^a-z0-9æøå]+/g, ' ')
    .trim();
}

const STOP_TOKENS = new Set(['mobil', 'telefon', 'smartphone', '5g', 'med', 'abonnement', 'ny', 'dk']);
const STRICT_TIER_MODIFIERS = new Set([
  'pro',
  'max',
  'plus',
  'ultra',
  'xl',
  'mini',
  'air',
  'lite',
  'fe',
  'fold',
  'flip',
  'duo',
  'edge',
  'neo',
]);

/**
 * Score how well a candidate device title/slug matches a user query (0 = no match, higher = better).
 * Rejects mismatched model tiers (e.g. searching "Galaxy S26" will not match "Galaxy S26+" / "Galaxy S26 Ultra",
 * and searching "Pixel 11 Pro" will not match "Pixel 11 Pro XL") and filters out accessories unless requested.
 */
export function scoreDeviceMatch(
  query: string,
  candidateTitle: string,
  opts: { storageFilter?: string; url?: string } = {},
): number {
  const qNorm = normalizeMatchText(query);
  const qStorage = opts.storageFilter ? normalizeMatchText(opts.storageFilter) : extractStorageLabel(query) ? normalizeMatchText(extractStorageLabel(query)!) : undefined;
  const qTokens = qNorm
    .split(' ')
    .filter((t) => t.length > 0 && !STOP_TOKENS.has(t) && t !== qStorage);

  if (qTokens.length === 0) return 0;

  const queryWantsAccessory = ACCESSORY_HINT_RE.test(query);
  if (!queryWantsAccessory && ACCESSORY_HINT_RE.test(candidateTitle)) return 0;
  if (!queryWantsAccessory && opts.url && /tilbehor|accessories|brugte-mobiler|renew/i.test(opts.url)) return 0;

  const candSlug = opts.url ? opts.url.replace(/\/+$/, '').split('/').pop() ?? '' : '';
  const candNorm = normalizeMatchText(`${candidateTitle} ${candSlug}`);
  const candTokens = new Set(candNorm.split(' ').filter(Boolean));
  const candTitleNorm = normalizeMatchText(candidateTitle);
  const candTitleTokens = new Set(candTitleNorm.split(' ').filter(Boolean));

  // Every required model token must appear as a token (or compact concatenation like "17e" / "s26")
  const candCompact = candNorm.replace(/\s+/g, '');
  for (const tok of qTokens) {
    if (candTokens.has(tok)) continue;
    if (tok.length >= 3 && candCompact.includes(tok)) continue;
    return 0;
  }

  // Reject candidates that introduce an unrequested model tier (e.g. Plus/Ultra/XL/Pro/Max/Fold/Flip/FE)
  const qTokenSet = new Set(qTokens);
  for (const t of candTitleTokens) {
    if (!qTokenSet.has(t) && STRICT_TIER_MODIFIERS.has(t)) {
      return 0;
    }
  }

  let score = 100;

  // Prefer exact token matches in title itself
  for (const tok of qTokens) {
    if (candTitleTokens.has(tok)) score += 15;
  }

  // Exact phrase match bonus
  const phraseNoStorage = qTokens.join(' ');
  if (candTitleNorm.includes(phraseNoStorage)) score += 30;

  // Penalize mismatched model generation numbers
  for (const t of candTitleTokens) {
    if (/^\d{1,2}$/.test(t) && !qTokenSet.has(t)) {
      score -= 18;
    }
  }

  // Storage preference
  if (qStorage) {
    const candStorage = extractStorageLabel(candidateTitle);
    const candStorageNorm = candStorage ? normalizeMatchText(candStorage) : undefined;
    if (candStorageNorm === qStorage) score += 25;
    else if (candStorageNorm && candStorageNorm !== qStorage) score -= 12;
  }

  // Prefer shorter, cleaner titles when tied
  score -= Math.min(candTitleTokens.size, 12);

  return Math.max(score, 1);
}

/** Extract a balanced JSON object literal starting after `marker` (O(n), string-aware). */
export function extractBalancedJsonObject(text: string, marker: string): Record<string, unknown> | undefined {
  const idx = text.indexOf(marker);
  if (idx < 0) return undefined;
  const start = text.indexOf('{', idx + marker.length);
  if (start < 0) return undefined;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else {
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(text.slice(start, i + 1)) as unknown;
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? (parsed as Record<string, unknown>)
              : undefined;
          } catch {
            return undefined;
          }
        }
      }
    }
  }
  return undefined;
}

/** Extract the string-escaped JSON passed to `JSON.parse("...")` after `marker` (used by YouSee). */
export function extractDoubleEncodedJsonParse(text: string, marker: string): Record<string, unknown> | undefined {
  const idx = text.indexOf(marker);
  if (idx < 0) return undefined;
  const jp = text.indexOf('JSON.parse("', idx);
  if (jp < 0) return undefined;
  const litStart = jp + 'JSON.parse('.length;
  let i = litStart + 1;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"') break;
    i++;
  }
  if (i >= text.length) return undefined;
  try {
    // JS string literals may escape single quotes as \' which JSON.parse rejects.
    const rawLiteral = text.slice(litStart, i + 1).replace(/\\'/g, "'");
    const unescaped = JSON.parse(rawLiteral) as unknown;
    if (typeof unescaped !== 'string') return undefined;
    const parsed = JSON.parse(unescaped) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function parseOlympusCatalogLinks(html: string, origin: string): CatalogLink[] {
  const seen = new Set<string>();
  const out: CatalogLink[] = [];
  const re = /<a[^>]+href="(\/shop\/[^"#?]+)"[^>]*>([^<]{2,120})<\/a>/gi;
  for (const m of html.matchAll(re)) {
    const resolved = resolveOperatorUrl(origin, m[1]!);
    const name = decodeHtmlEntities(m[2]!).replace(/\s+/g, ' ').trim();
    if (!resolved || !name || seen.has(resolved)) continue;
    seen.add(resolved);
    out.push({ name, url: resolved });
  }
  return out;
}

/** Parse Call me's `/webshop/mobiler/` catalog links. */
export function parseCallMeCatalog(html: string): CatalogLink[] {
  return parseOlympusCatalogLinks(html, ORIGINS.callme);
}

/** Parse Call me's PDP (`:default-variant` + `application/ld+json` `ProductGroup`). */
export function parseCallMePdp(html: string, pageUrl: string, storageFilter?: string): MobilOperatorOffer | undefined {
  const defMatch = html.match(/:default-variant="([^"]+)"/);
  if (!defMatch) return undefined;

  let def: Record<string, unknown>;
  try {
    const parsed = JSON.parse(decodeHtmlEntities(defMatch[1]!)) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    def = parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }

  const displayName = typeof def.displayName === 'string' ? def.displayName.trim() : '';
  if (!displayName) return undefined;

  const inv = def.inventoryStatus as { name?: string } | undefined;
  const defaultStockText = typeof inv?.name === 'string' ? inv.name.trim() : undefined;
  const defaultInStock =
    defaultStockText !== undefined
      ? /på lager|in stock/i.test(defaultStockText) && !/ikke på lager|udsolgt|out of stock/i.test(defaultStockText)
      : undefined;

  const priceObj = def.price as {
    detailed?: {
      details?: {
        rows?: { property?: string; value?: string }[][];
        total?: { value?: string };
      };
    };
  } | undefined;
  const rawRows = Array.isArray(priceObj?.detailed?.details?.rows) ? priceObj.detailed.details.rows : [];
  const rows = rawRows.flat().filter((r): r is { property?: string; value?: string } => Boolean(r && typeof r === 'object'));
  const detailedTotal = parseDkkAmount(priceObj?.detailed?.details?.total?.value);

  let defaultDevicePrice: number | undefined;
  let feesDkk = 0;
  for (const r of rows) {
    const prop = r.property ?? '';
    const val = parseDkkAmount(r.value);
    if (val === undefined) continue;
    if (/betal her og nu/i.test(prop)) {
      defaultDevicePrice = val;
    } else if (/oprettelse|levering|betalingsadmin/i.test(prop)) {
      feesDkk += val;
    }
  }

  // Check JSON-LD variants for requested storage capacity & stock
  const defaultStorage = extractStorageLabel(displayName);
  const defaultStorageNorm = defaultStorage ? normalizeMatchText(defaultStorage) : undefined;
  const displayNameNorm = normalizeMatchText(displayName);
  let matchedTitle = displayName;
  let matchedStorage = defaultStorage;
  let variantDeviceDelta = 0;
  let inStock = defaultInStock;
  let stockText = defaultStockText;
  let brand: string | undefined;

  const ldMatches = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ldMatches) {
    try {
      const parsedLd = JSON.parse(m[1]!) as unknown;
      if (!parsedLd || typeof parsedLd !== 'object' || Array.isArray(parsedLd)) continue;
      const ld = parsedLd as {
        '@type'?: string;
        brand?: { name?: string };
        hasVariant?: {
          name?: string;
          additionalProperty?: { name?: string; value?: string };
          offers?: { price?: string | number; availability?: string };
        }[];
      };
      if (ld['@type'] !== 'ProductGroup') continue;
      if (typeof ld.brand?.name === 'string') brand = ld.brand.name.trim();
      if (storageFilter && Array.isArray(ld.hasVariant)) {
        const wantNorm = normalizeMatchText(storageFilter);
        const variantCapNorm = (v: { name?: string; additionalProperty?: { value?: string } }): string | undefined => {
          const cap = v.additionalProperty?.value || extractStorageLabel(v.name ?? '');
          return cap ? normalizeMatchText(cap) : undefined;
        };
        const variants = ld.hasVariant.filter((v) => Boolean(v && typeof v === 'object'));
        const matchingVars = variants.filter((v) => variantCapNorm(v) === wantNorm);
        // Prefer an in-stock variant of the requested storage capacity
        const picked =
          matchingVars.find((v) => /InStock/i.test(v.offers?.availability ?? '') && !/NotInStock/i.test(v.offers?.availability ?? '')) ??
          matchingVars[0];
        if (picked && picked.name) {
          const defaultVar =
            variants.find((v) => v.name && normalizeMatchText(v.name) === displayNameNorm) ??
            (defaultStorageNorm
              ? variants.find((v) => variantCapNorm(v) === defaultStorageNorm && parseDkkAmount(v.offers?.price) !== undefined)
              : undefined);
          const resolvedDefaultStorageNorm = defaultStorageNorm ?? (defaultVar ? variantCapNorm(defaultVar) : undefined);
          const storageDiffers = resolvedDefaultStorageNorm !== undefined && resolvedDefaultStorageNorm !== wantNorm;
          if (storageDiffers) {
            const pickedLdPrice = parseDkkAmount(picked.offers?.price);
            const defaultLdPrice = parseDkkAmount(defaultVar?.offers?.price);
            if (pickedLdPrice !== undefined && defaultLdPrice !== undefined) {
              variantDeviceDelta = pickedLdPrice - defaultLdPrice;
            }
          }
          matchedTitle = picked.name.trim();
          matchedStorage = extractStorageLabel(picked.name) ?? storageFilter;
          if (picked.offers?.availability) {
            const avail = picked.offers.availability;
            inStock = /InStock/i.test(avail) && !/NotInStock|OutOfStock/i.test(avail);
            stockText = inStock ? 'På lager' : 'Ikke på lager';
          }
        }
      }
      break;
    } catch {
      // ignore invalid LD+JSON block
    }
  }

  const devicePriceDkk =
    defaultDevicePrice !== undefined
      ? Math.max(0, Math.round((defaultDevicePrice + variantDeviceDelta) * 100) / 100)
      : undefined;

  const rawSubs = Array.isArray(def.subscriptions) ? (def.subscriptions as Record<string, unknown>[]) : [];
  const planOptions: MobilPlanOption[] = [];
  for (const s of rawSubs) {
    if (!s || typeof s !== 'object') continue;
    const rawName = typeof s.name === 'string' ? s.name.replace(/\s+/g, ' ').trim() : '';
    if (!rawName) continue;
    const binding = typeof s.bindingPeriod === 'number' && Number.isFinite(s.bindingPeriod) ? s.bindingPeriod : s.hasBindingPeriod ? 6 : 1;
    const sPrice = s.price as {
      originalPrice?: { value?: number };
      productBasePrice?: { value?: number };
      minimumPrice?: { value?: number };
    } | undefined;
    const baseMin = parseDkkAmount(sPrice?.minimumPrice?.value);
    if (baseMin === undefined || baseMin <= 0) continue;
    const minTotal = Math.round(baseMin + variantDeviceDelta);
    const promoMonthly = parseDkkAmount(sPrice?.productBasePrice?.value);
    const regularMonthly = parseDkkAmount(sPrice?.originalPrice?.value);
    const shortPlanName = rawName.split(/\s+-\s+/)[0]?.trim() || rawName;
    planOptions.push({
      planName: shortPlanName,
      devicePriceDkk,
      planMonthlyDkk: promoMonthly ?? regularMonthly,
      planAfterMonthlyDkk:
        regularMonthly !== undefined && promoMonthly !== undefined && regularMonthly > promoMonthly ? regularMonthly : undefined,
      bindingMonths: binding,
      feesDkk: feesDkk > 0 ? feesDkk : undefined,
      minimumTotalDkk: minTotal,
    });
  }

  planOptions.sort((a, b) => a.minimumTotalDkk - b.minimumTotalDkk);
  const best = planOptions[0];
  const minTotal = best?.minimumTotalDkk ?? (detailedTotal !== undefined ? Math.round(detailedTotal + variantDeviceDelta) : undefined);
  if (minTotal === undefined || minTotal <= 0) return undefined;

  return {
    operator: 'callme',
    operatorLabel: MOBIL_OPERATOR_LABELS.callme,
    title: matchedTitle,
    brand,
    storage: matchedStorage,
    devicePriceDkk,
    planName: best?.planName,
    planMonthlyDkk: best?.planMonthlyDkk,
    planAfterMonthlyDkk: best?.planAfterMonthlyDkk,
    bindingMonths: best?.bindingMonths ?? (def.hasBindingPeriod === true ? 6 : 1),
    feesDkk: feesDkk > 0 ? feesDkk : undefined,
    minimumTotalDkk: minTotal,
    inStock,
    stockText,
    url: pageUrl,
    otherPlans: planOptions.length > 1 ? planOptions.slice(1, 4) : undefined,
  };
}

/** Parse Norlys' `/privat/webshop/mobiler/` catalog links. */
export function parseNorlysCatalog(html: string): CatalogLink[] {
  return parseOlympusCatalogLinks(html, ORIGINS.norlys);
}

/** Parse Norlys' PDP `<script type="application/json" data-vue-query-state>`. */
export function parseNorlysPdp(html: string, pageUrl: string, storageFilter?: string): MobilOperatorOffer | undefined {
  const m = html.match(/<script[^>]*data-vue-query-state[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return undefined;

  let state: { queries?: { state?: { data?: { data?: Record<string, unknown> } } }[] };
  try {
    const parsed = JSON.parse(m[1]!) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    state = parsed as typeof state;
  } catch {
    return undefined;
  }

  const root = Array.isArray(state.queries) ? state.queries[0]?.state?.data?.data : undefined;
  if (!root || typeof root !== 'object') return undefined;

  const offerings = Array.isArray(root.offerings) ? (root.offerings as Record<string, unknown>[]) : [];
  const o0 = offerings[0];
  const sel = root.selectionPrice as {
    priceOverview?: {
      basePrice?: { value?: number };
      discountTotal?: { value?: number };
      monthlySubscriptionTotal?: { value?: number };
      minimumPrice?: { value?: number };
      subscriptions?: { name?: string; bindingPeriod?: number; monthlyPrice?: { value?: number }; totalPrice?: { value?: number } }[];
      shippingFees?: { totalPrice?: { value?: number } }[];
      activationFees?: { totalPrice?: { value?: number } }[];
      paymentFees?: { totalPrice?: { value?: number } }[];
      hardwareFees?: { name?: string; totalPrice?: { value?: number } }[];
    };
  } | undefined;
  const po = sel?.priceOverview;
  if (!po || typeof po !== 'object') return undefined;

  const baseMin = parseDkkAmount(po.minimumPrice?.value);
  if (baseMin === undefined || baseMin <= 0) return undefined;

  const basePrice = parseDkkAmount(po.basePrice?.value);
  const discountTotal = parseDkkAmount(po.discountTotal?.value);
  const hwFee = Array.isArray(po.hardwareFees) ? po.hardwareFees[0] : undefined;
  const defaultDevicePrice =
    parseDkkAmount(hwFee?.totalPrice?.value) ??
    (basePrice !== undefined && discountTotal !== undefined ? Math.max(0, basePrice - discountTotal) : undefined);

  const sub0 = Array.isArray(po.subscriptions) ? po.subscriptions[0] : undefined;
  const planMonthly = parseDkkAmount(sub0?.monthlyPrice?.value) ?? parseDkkAmount(po.monthlySubscriptionTotal?.value);
  const bindingMonths = typeof sub0?.bindingPeriod === 'number' ? sub0.bindingPeriod : 6;
  const planName = typeof sub0?.name === 'string' ? sub0.name.trim() : undefined;

  const sumFees = (arr?: { totalPrice?: { value?: number } }[]): number =>
    Array.isArray(arr) ? arr.reduce((acc, item) => acc + (parseDkkAmount(item?.totalPrice?.value) ?? 0), 0) : 0;
  const feesDkk = sumFees(po.shippingFees) + sumFees(po.activationFees) + sumFees(po.paymentFees);

  const hwLabel = typeof hwFee?.name === 'string' ? hwFee.name.replace(/\s+betal her og nu$/i, '').trim() : undefined;
  const offeringName = typeof o0?.displayName === 'string' ? o0.displayName.trim() : undefined;
  const brand = typeof o0?.brand === 'string' ? o0.brand.trim() : undefined;
  let title = hwLabel || offeringName || '';
  if (!title) return undefined;

  let storage = extractStorageLabel(title);
  let devicePriceDkk = defaultDevicePrice;
  let minimumTotalDkk = baseMin;
  let cashPriceDkk = basePrice;
  let inStock: boolean | undefined;
  let stockText: string | undefined;

  // Check variants for storage match or stock info
  const variants = Array.isArray(o0?.variants)
    ? (o0!.variants as {
        storageCapacity?: string;
        storageCapacityUnit?: string;
        color?: string;
        isShowInStock?: boolean;
        isShowOutOfStock?: boolean;
        prices?: { code?: string; unitPrice?: { amount?: number }; discountedPrice?: { amount?: number } }[];
      }[])
    : [];

  if (variants.length > 0) {
    const wantStorageNorm = storageFilter ? normalizeMatchText(storageFilter) : storage ? normalizeMatchText(storage) : undefined;
    const matching = wantStorageNorm
      ? variants.filter((v) => normalizeMatchText(`${v.storageCapacity ?? ''}${v.storageCapacityUnit ?? ''}`) === wantStorageNorm)
      : variants;
    const picked = matching.find((v) => v.isShowInStock === true) ?? matching[0];
    if (picked) {
      const pickedStorage = picked.storageCapacity && picked.storageCapacityUnit ? `${picked.storageCapacity} ${picked.storageCapacityUnit}` : undefined;
      if (picked.isShowInStock === true) {
        inStock = true;
        stockText = 'På lager';
      } else if (picked.isShowOutOfStock === true) {
        inStock = false;
        stockText = 'Ikke på lager';
      }
      // If user explicitly asked for a different storage variant than the default hardwareFee
      if (storageFilter && pickedStorage && storage && normalizeMatchText(pickedStorage) !== normalizeMatchText(storage)) {
        const defaultVar = variants.find((v) => normalizeMatchText(`${v.storageCapacity ?? ''}${v.storageCapacityUnit ?? ''}`) === normalizeMatchText(storage!));
        const oneTimePrice = (v: typeof picked): number | undefined => {
          const exact = v.prices?.find((p) => p.code === 'OneTimePrice');
          const first = v.prices?.[0];
          return parseDkkAmount(exact?.discountedPrice?.amount ?? exact?.unitPrice?.amount ?? first?.discountedPrice?.amount ?? first?.unitPrice?.amount);
        };
        const pDefault = defaultVar ? oneTimePrice(defaultVar) : undefined;
        const pPicked = oneTimePrice(picked);
        if (pDefault !== undefined && pPicked !== undefined && pPicked !== pDefault) {
          const delta = pPicked - pDefault;
          if (devicePriceDkk !== undefined) devicePriceDkk += delta;
          if (cashPriceDkk !== undefined) cashPriceDkk += delta;
          minimumTotalDkk += delta;
          storage = pickedStorage;
          title = `${offeringName || title} ${pickedStorage}${picked.color ? ` ${picked.color}` : ''}`.trim();
        }
      }
    }
  }

  return {
    operator: 'norlys',
    operatorLabel: MOBIL_OPERATOR_LABELS.norlys,
    title,
    brand,
    storage,
    devicePriceDkk,
    cashPriceDkk: cashPriceDkk && devicePriceDkk && cashPriceDkk > devicePriceDkk ? cashPriceDkk : undefined,
    discountDkk: discountTotal && discountTotal > 0 ? discountTotal : undefined,
    planName,
    planMonthlyDkk: planMonthly,
    bindingMonths,
    feesDkk: feesDkk > 0 ? feesDkk : undefined,
    minimumTotalDkk,
    inStock,
    stockText,
    url: pageUrl,
  };
}

/** Parse Telenor's `/shop/mobiler/` JSON-LD `CollectionPage` catalog. */
export function parseTelenorCatalog(html: string): CatalogLink[] {
  const seen = new Set<string>();
  const out: CatalogLink[] = [];
  const scripts = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of scripts) {
    try {
      const parsed = JSON.parse(m[1]!) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const ld = parsed as {
        mainEntity?: { itemListElement?: { name?: string; Url?: string; url?: string; '@id'?: string }[] };
      };
      const items = ld.mainEntity?.itemListElement;
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const rawUrl = item.Url || item.url || item['@id'];
        const name = typeof item.name === 'string' ? item.name.trim() : '';
        if (!rawUrl || !name) continue;
        const resolved = resolveOperatorUrl(ORIGINS.telenor, rawUrl);
        if (!resolved || seen.has(resolved)) continue;
        seen.add(resolved);
        out.push({ name, url: resolved });
      }
    } catch {
      // ignore non-catalog LD+JSON
    }
  }
  return out;
}

/** Parse Telenor's PDP embedded JSON price & subscription blocks. */
export function parseTelenorPdp(html: string, pageUrl: string, storageFilter?: string): MobilOperatorOffer | undefined {
  let priceEntries: {
    deviceName?: string;
    identifyCode?: string;
    prices?: {
      devicePrice?: string;
      deviceDiscountFromContract?: string;
      devicePriceWithDiscount?: string;
      totalMinimumPrice?: string;
      subscriptionMonthlyPrice?: string;
      subscriptionCommitmentPeriod?: number;
    };
  }[] = [];

  let subEntries: {
    identifyCode?: string;
    atlSubscriptionGroups?: {
      groupName?: string;
      subscriptionVms?: {
        subscriptionNameHeader?: string;
        subscriptionNameBody?: string;
        subscriptionPrice?: string;
        subscriptionDiscountedPrice?: string;
        discountWithSubscription?: string;
        signUpFeePrice?: string;
        isDefaultSubscriptionId?: boolean;
      }[];
    }[];
  }[] = [];

  for (const m of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = m[1]!.trim();
    if (body.length < 150 || (body[0] !== '{' && body[0] !== '[')) continue;
    try {
      const parsed = JSON.parse(body) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0 && typeof (parsed[0] as Record<string, unknown>)?.deviceName === 'string' && (parsed[0] as Record<string, unknown>)?.prices) {
        priceEntries = parsed.filter((e) => Boolean(e && typeof e === 'object')) as typeof priceEntries;
      } else if (!Array.isArray(parsed) && parsed && typeof parsed === 'object' && Array.isArray((parsed as { subscriptions?: unknown }).subscriptions)) {
        const subs = (parsed as { subscriptions: Record<string, unknown>[] }).subscriptions.filter((s) => Boolean(s && typeof s === 'object'));
        if (subs[0] && Array.isArray(subs[0].atlSubscriptionGroups)) {
          subEntries = subs as typeof subEntries;
        }
      }
    } catch {
      // ignore non-JSON scripts
    }
  }

  if (priceEntries.length === 0) return undefined;

  // Pick variant matching requested storage (or matching the page URL slug, or lowest-capacity default)
  const slug = pageUrl.split('/').filter(Boolean).pop()?.toLowerCase() ?? '';
  let pickedPrice = priceEntries.find((e) => e.identifyCode?.toLowerCase() === slug);
  if (storageFilter) {
    const wantCap = normalizeMatchText(storageFilter); // e.g. "256gb" or "512gb"
    const byStorage = priceEntries.find((e) => normalizeMatchText(e.identifyCode ?? '').includes(wantCap));
    if (byStorage) pickedPrice = byStorage;
  }
  if (!pickedPrice) {
    // Prefer smallest storage / cheapest base price when URL slug didn't match
    pickedPrice = [...priceEntries].sort((a, b) => {
      const pa = parseDkkAmount(a.prices?.totalMinimumPrice) ?? Number.POSITIVE_INFINITY;
      const pb = parseDkkAmount(b.prices?.totalMinimumPrice) ?? Number.POSITIVE_INFINITY;
      return pa - pb;
    })[0];
  }
  if (!pickedPrice?.prices) return undefined;

  const p = pickedPrice.prices;
  const cashPrice = parseDkkAmount(p.devicePrice);
  const defaultMin = parseDkkAmount(p.totalMinimumPrice);
  const defaultDevice = parseDkkAmount(p.devicePriceWithDiscount) ?? cashPrice;
  const defaultDiscount = Math.abs(parseDkkAmount(p.deviceDiscountFromContract) ?? 0) || undefined;
  const defaultMonthly = parseDkkAmount(p.subscriptionMonthlyPrice);
  const bindingMonths = typeof p.subscriptionCommitmentPeriod === 'number' && p.subscriptionCommitmentPeriod > 0 ? p.subscriptionCommitmentPeriod : 6;

  // Evaluate all standard ("Til alle") plans on the PDP to find the true lowest minimum total!
  const matchedSubEntry = subEntries.find((s) => s.identifyCode === pickedPrice!.identifyCode) ?? subEntries[0];
  const planOptions: MobilPlanOption[] = [];
  if (Array.isArray(matchedSubEntry?.atlSubscriptionGroups) && cashPrice !== undefined) {
    const allGroups = matchedSubEntry.atlSubscriptionGroups.filter((g) => Boolean(g && typeof g === 'object'));
    const adultGroups = allGroups.filter((g) => !/børn|unge|u13|u24/i.test(g.groupName ?? ''));
    const groupsToUse = adultGroups.length > 0 ? adultGroups : allGroups;
    for (const grp of groupsToUse) {
      const vms = Array.isArray(grp.subscriptionVms) ? grp.subscriptionVms : [];
      for (const vm of vms) {
        if (!vm || typeof vm !== 'object') continue;
        const planName = `${vm.subscriptionNameHeader ?? ''} ${vm.subscriptionNameBody ?? ''}`.replace(/\s+/g, ' ').trim();
        const monthly = parseDkkAmount(vm.subscriptionDiscountedPrice) ?? parseDkkAmount(vm.subscriptionPrice);
        const discount = Math.abs(parseDkkAmount(vm.discountWithSubscription) ?? 0);
        const signUp = Math.max(0, parseDkkAmount(vm.signUpFeePrice) ?? 0);
        if (!planName || monthly === undefined || monthly <= 0) continue;
        const devPrice = Math.max(0, cashPrice - discount);
        const minTotal = Math.round(devPrice + monthly * bindingMonths + signUp);
        planOptions.push({
          planName,
          devicePriceDkk: devPrice,
          planMonthlyDkk: monthly,
          bindingMonths,
          feesDkk: signUp > 0 ? signUp : undefined,
          minimumTotalDkk: minTotal,
        });
      }
    }
  }

  // Sort by lowest minimum total, then lowest monthly plan cost when tied
  planOptions.sort((a, b) => a.minimumTotalDkk - b.minimumTotalDkk || (a.planMonthlyDkk ?? 9999) - (b.planMonthlyDkk ?? 9999));
  const best = planOptions[0];
  const minimumTotalDkk = best?.minimumTotalDkk ?? defaultMin;
  if (minimumTotalDkk === undefined || minimumTotalDkk <= 0) return undefined;

  const storage = extractStorageLabel(pickedPrice.identifyCode ?? '') ?? extractStorageLabel(pickedPrice.deviceName ?? '');
  const titleBase = pickedPrice.deviceName?.trim() || 'Telenor mobil';
  const title = storage && !titleBase.toLowerCase().includes(storage.toLowerCase().replace(' ', '')) ? `${titleBase} ${storage}` : titleBase;
  const devicePriceDkk = best?.devicePriceDkk ?? defaultDevice;
  const discountDkk =
    cashPrice !== undefined && devicePriceDkk !== undefined && cashPrice > devicePriceDkk
      ? cashPrice - devicePriceDkk
      : defaultDiscount;

  return {
    operator: 'telenor',
    operatorLabel: MOBIL_OPERATOR_LABELS.telenor,
    title,
    storage,
    devicePriceDkk,
    cashPriceDkk: cashPrice && devicePriceDkk && cashPrice > devicePriceDkk ? cashPrice : undefined,
    discountDkk,
    planName: best?.planName,
    planMonthlyDkk: best?.planMonthlyDkk ?? defaultMonthly,
    bindingMonths,
    feesDkk: best?.feesDkk,
    minimumTotalDkk,
    url: pageUrl,
    otherPlans: planOptions.length > 1 ? planOptions.slice(1, 4) : undefined,
  };
}

/** Parse YouSee's `/shop/mobiltelefoner` `window.portal.initialState.productsList` catalog. */
export function parseYouSeeCatalog(html: string): MobilOperatorOffer[] {
  const data = extractDoubleEncodedJsonParse(html, 'window.portal.initialState.productsList');
  if (!data || !Array.isArray(data.products)) return [];

  const out: MobilOperatorOffer[] = [];
  for (const raw of data.products as Record<string, unknown>[]) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const displayName = typeof raw.originalOfferingDisplayName === 'string' ? raw.originalOfferingDisplayName.trim() : name;
    const brand = typeof raw.brand === 'string' ? raw.brand.trim() : undefined;
    const url = typeof raw.url === 'string' ? resolveOperatorUrl(ORIGINS.yousee, raw.url) : undefined;
    if (!displayName || !url) continue;

    const planObj = raw.plan as { id?: string; name?: string } | undefined;
    const matrix = raw.pricingMatrix as Record<string, Record<string, Record<string, unknown>>> | undefined;
    if (!matrix || typeof matrix !== 'object' || Array.isArray(matrix)) continue;

    const cashEntry = matrix.null?.null as { device?: { nrc?: { value?: number } } } | undefined;
    const cashPriceDkk = parseDkkAmount(cashEntry?.device?.nrc?.value);

    // Inspect all plan entries in pricingMatrix to pick the lowest minimum total
    const planOptions: MobilPlanOption[] = [];
    for (const [planId, installments] of Object.entries(matrix)) {
      if (planId === 'null' || !installments || typeof installments !== 'object' || Array.isArray(installments)) continue;
      const entry = (installments.null ?? Object.values(installments)[0]) as {
        device?: { nrc?: { value?: number; discount?: number; valueWithoutDiscount?: number } };
        plan?: { mrc?: { value?: number }; mrcs?: number[] };
        oneTimeTotal?: { value?: number };
        minPrice?: number;
        commitmentPeriod?: number;
      } | undefined;
      if (!entry || typeof entry !== 'object') continue;
      const minPrice = parseDkkAmount(entry.minPrice);
      if (minPrice === undefined || minPrice <= 0) continue;
      const devPrice = parseDkkAmount(entry.device?.nrc?.value);
      const planMonthly = parseDkkAmount(entry.plan?.mrc?.value);
      const setupFee = parseDkkAmount(entry.oneTimeTotal?.value);
      const binding = typeof entry.commitmentPeriod === 'number' ? entry.commitmentPeriod : 6;
      planOptions.push({
        planName: planId === planObj?.id ? planObj.name?.trim() || 'Mobilabonnement' : 'Mobilabonnement',
        devicePriceDkk: devPrice,
        planMonthlyDkk: planMonthly,
        bindingMonths: binding,
        feesDkk: setupFee && setupFee > 0 ? setupFee : undefined,
        minimumTotalDkk: minPrice,
      });
    }

    planOptions.sort((a, b) => a.minimumTotalDkk - b.minimumTotalDkk);
    const best = planOptions[0];
    const minimumTotalDkk = best?.minimumTotalDkk ?? cashPriceDkk;
    if (minimumTotalDkk === undefined || minimumTotalDkk <= 0) continue;

    const defOpts = raw.defaultOfferingOptions as { memory?: string } | undefined;
    const storage = defOpts?.memory?.trim() || extractStorageLabel(displayName);
    const devicePriceDkk = best?.devicePriceDkk ?? cashPriceDkk;
    const discountDkk =
      cashPriceDkk !== undefined && devicePriceDkk !== undefined && cashPriceDkk > devicePriceDkk
        ? cashPriceDkk - devicePriceDkk
        : undefined;

    out.push({
      operator: 'yousee',
      operatorLabel: MOBIL_OPERATOR_LABELS.yousee,
      title: displayName,
      brand,
      storage,
      devicePriceDkk,
      cashPriceDkk: cashPriceDkk && devicePriceDkk && cashPriceDkk > devicePriceDkk ? cashPriceDkk : undefined,
      discountDkk,
      planName: best?.planName,
      planMonthlyDkk: best?.planMonthlyDkk,
      bindingMonths: best?.bindingMonths ?? 0,
      feesDkk: best?.feesDkk,
      minimumTotalDkk,
      url,
      otherPlans: planOptions.length > 1 ? planOptions.slice(1, 4) : undefined,
    });
  }
  return out;
}

/** Parse 3.dk's `/shop/mobiler/` `window.APOLLO_CONSUMER_STATE` catalog. */
export function parseTreCatalog(html: string): MobilOperatorOffer[] {
  const state = extractBalancedJsonObject(html, 'window.APOLLO_CONSUMER_STATE');
  if (!state) return [];

  const out: MobilOperatorOffer[] = [];
  const seenSlugs = new Set<string>();

  for (const [key, val] of Object.entries(state)) {
    if (!key.startsWith('LegacyListPageDevice:') || !val || typeof val !== 'object') continue;
    const dev = val as {
      name?: string;
      brand?: string;
      slug?: string;
      variants?: { __ref?: string }[];
    };
    const name = dev.name?.trim();
    const brand = dev.brand?.trim();
    const slug = dev.slug?.trim();
    if (!name || !slug || seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);

    const vRef = Array.isArray(dev.variants) ? dev.variants[0]?.__ref : undefined;
    const variant =
      vRef && Object.hasOwn(state, vRef)
        ? (state[vRef] as { size?: string; color?: string; offering?: { __ref?: string } } | undefined)
        : undefined;
    const oRef = variant?.offering?.__ref;
    const offering =
      oRef && Object.hasOwn(state, oRef)
        ? (state[oRef] as { price?: { sellingPrice?: number; minimumPrice?: number; reductionAmount?: number } } | undefined)
        : undefined;

    const sellingPrice = parseDkkAmount(offering?.price?.sellingPrice);
    const minimumPrice = parseDkkAmount(offering?.price?.minimumPrice);
    const reduction = parseDkkAmount(offering?.price?.reductionAmount);
    if (minimumPrice === undefined || minimumPrice <= 0) continue;

    const brandSlug = (brand ?? 'mobil').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const url = resolveOperatorUrl(ORIGINS.tre, `/mobiler/${brandSlug}/${slug}`) ?? `${ORIGINS.tre}/shop/mobiler/`;
    const storage = variant?.size?.trim() || extractStorageLabel(name);
    const title = storage && !name.toLowerCase().includes(storage.toLowerCase().replace(' ', '')) ? `${name} ${storage}` : name;

    // 3.dk binds for 6 months when minimumPrice > sellingPrice
    const bindingMonths = sellingPrice !== undefined && minimumPrice > sellingPrice ? 6 : 0;
    const impliedMonthly =
      bindingMonths > 0 && sellingPrice !== undefined ? Math.round((minimumPrice - sellingPrice) / bindingMonths) : undefined;

    out.push({
      operator: 'tre',
      operatorLabel: MOBIL_OPERATOR_LABELS.tre,
      title,
      brand,
      storage,
      devicePriceDkk: sellingPrice,
      cashPriceDkk: sellingPrice !== undefined && reduction && reduction > 0 ? sellingPrice + reduction : undefined,
      discountDkk: reduction && reduction > 0 ? reduction : undefined,
      planName: bindingMonths > 0 ? '3-abonnement (6 mdr.)' : undefined,
      planMonthlyDkk: impliedMonthly,
      bindingMonths,
      minimumTotalDkk: minimumPrice,
      url,
      note: bindingMonths > 0 ? 'Månedlig abn.-pris er beregnet fra mindstepris ÷ 6 mdr. (inkl. evt. oprettelse)' : undefined,
    });
  }
  return out;
}

/** Parse CBB Mobil's `/shop/mobiltelefoner/` storefront cards + Next.js RSC `legalText`. */
export function parseCbbCatalog(html: string): MobilOperatorOffer[] {
  // 1. Extract legalText entries from RSC payload (contains exact minimum price & binding period)
  const legalByTitle = new Map<string, { legalText: string; teaserText: string }>();
  const rscRe = /\\"legalText\\":\\"([^"]+)\\",\\"mainTitle\\":\\"([^"]+)\\"[^}]*?\\"teaserText\\":\\"([^"]+)\\"/g;
  for (const m of html.matchAll(rscRe)) {
    const legalText = m[1]!.replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)));
    const mainTitle = m[2]!.replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16))).trim();
    const teaserText = m[3]!.replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16))).trim();
    if (mainTitle) legalByTitle.set(mainTitle.toLowerCase(), { legalText, teaserText });
  }

  // 2. Match rendered HTML BannerCards for exact product URLs
  const out: MobilOperatorOffer[] = [];
  const seen = new Set<string>();
  const cardRe = /<h2[^>]*><span>([^<]+)<\/span><\/h2><p[^>]*><span>([^<]+)<\/span><\/p><\/div><a[^>]+href="(\/shop\/mobiltelefoner\/[^"]+)"/g;
  for (const m of html.matchAll(cardRe)) {
    const title = decodeHtmlEntities(m[1]!).trim();
    const teaser = decodeHtmlEntities(m[2]!).trim();
    const url = resolveOperatorUrl(ORIGINS.cbb, m[3]!);
    if (!title || !url || seen.has(url)) continue;
    seen.add(url);

    const legalInfo = legalByTitle.get(title.toLowerCase());
    const legal = legalInfo?.legalText ?? '';
    const devicePriceDkk = parseDkkAmount(teaser);
    const minMatch = legal.match(/(?:Min\.\s*pris|Mindstepris)(?:\s*i\s*(\d+)\s*mdr\.?)?:?\s*([\d.]+)\s*kr/i);
    const bindingMonths = minMatch?.[1] ? Number.parseInt(minMatch[1], 10) : legal ? 6 : undefined;
    const minimumTotalDkk = minMatch?.[2] ? parseDkkAmount(minMatch[2]) : devicePriceDkk;
    if (minimumTotalDkk === undefined || minimumTotalDkk <= 0) continue;

    const planMatch = legal.match(/abonnement\s+med\s+([^.]+?)(?:\s+og\s+oprettelse|\.|$)/i);
    const planName = planMatch?.[1]?.trim() ? `CBB ${planMatch[1].trim()}` : bindingMonths ? 'CBB Mobilabonnement' : undefined;
    const impliedMonthly =
      bindingMonths && bindingMonths > 0 && devicePriceDkk !== undefined && minimumTotalDkk > devicePriceDkk
        ? Math.round((minimumTotalDkk - devicePriceDkk) / bindingMonths)
        : undefined;

    out.push({
      operator: 'cbb',
      operatorLabel: MOBIL_OPERATOR_LABELS.cbb,
      title,
      storage: extractStorageLabel(title),
      devicePriceDkk,
      planName,
      planMonthlyDkk: impliedMonthly,
      bindingMonths,
      minimumTotalDkk,
      url,
      note: legal || undefined,
    });
  }

  return out;
}

/** Parse Telmore's `/shop/mobiltelefoner` SSR cards. */
export function parseTelmoreCatalog(html: string): MobilOperatorOffer[] {
  const out: MobilOperatorOffer[] = [];
  const seen = new Set<string>();
  const chunks = html.split(/<div class="col-md-6 col-12">/);
  for (const chunk of chunks.slice(1)) {
    const hrefM = chunk.match(/href="(\/shop\/mobiltelefoner\/[^"]+)"/);
    const brandM = chunk.match(/class="gray--text[^"]*"[^>]*>([^<]+)<\/span>/);
    const titleM = chunk.match(/<strong class="h4[^"]*"[^>]*>([^<]+)<\/strong>/);
    const priceM = chunk.match(/class="tlm-product-list-card__price"[^>]*>\s*([\d.]+)/);
    const discM = chunk.match(/Mobilrabat:\s*([\d.]+)\s*kr/i);
    const minM = chunk.match(/Mindstepris:\s*([\d.]+)\s*kr/i);

    const model = titleM ? decodeHtmlEntities(titleM[1]!).replace(/\s+/g, ' ').trim() : '';
    const brand = brandM ? decodeHtmlEntities(brandM[1]!).trim() : undefined;
    const url = hrefM ? resolveOperatorUrl(ORIGINS.telmore, hrefM[1]!) : undefined;
    const devicePriceDkk = parseDkkAmount(priceM?.[1]);
    const discountDkk = parseDkkAmount(discM?.[1]);
    const minimumTotalDkk = parseDkkAmount(minM?.[1]) ?? devicePriceDkk;

    if (!model || !url || minimumTotalDkk === undefined || minimumTotalDkk <= 0 || seen.has(url)) continue;
    seen.add(url);

    const storage = extractStorageLabel(url.replace(/-/g, ' ')) ?? extractStorageLabel(model);
    const fullTitle = [
      brand && !model.toLowerCase().startsWith(brand.toLowerCase()) ? brand : undefined,
      model,
      storage && !model.toLowerCase().includes(storage.toLowerCase().replace(' ', '')) ? storage : undefined,
    ]
      .filter(Boolean)
      .join(' ');

    const bindingMonths = devicePriceDkk !== undefined && minimumTotalDkk > devicePriceDkk ? 6 : 0;
    const impliedMonthly =
      bindingMonths > 0 && devicePriceDkk !== undefined ? Math.round((minimumTotalDkk - devicePriceDkk) / bindingMonths) : undefined;

    out.push({
      operator: 'telmore',
      operatorLabel: MOBIL_OPERATOR_LABELS.telmore,
      title: fullTitle,
      brand,
      storage,
      devicePriceDkk,
      cashPriceDkk: devicePriceDkk !== undefined && discountDkk && discountDkk > 0 ? devicePriceDkk + discountDkk : undefined,
      discountDkk: discountDkk && discountDkk > 0 ? discountDkk : undefined,
      planName: bindingMonths > 0 ? 'Telmore-abonnement (6 mdr.)' : undefined,
      planMonthlyDkk: impliedMonthly,
      bindingMonths,
      minimumTotalDkk,
      url,
    });
  }
  return out;
}

/** Parse OiSTER's `/mobiler/` embedded product JSON + storefront links. */
export function parseOisterCatalog(html: string): MobilOperatorOffer[] {
  // Build slug->URL lookup from rendered links
  const links: string[] = [];
  for (const m of html.matchAll(/href="(\/kundeshop\/mobiler\/[^"?#]+)"/g)) {
    const u = resolveOperatorUrl(ORIGINS.oister, m[1]!);
    if (u && !links.includes(u)) links.push(u);
  }

  const out: MobilOperatorOffer[] = [];
  const seenNames = new Set<string>();
  const re = /\{"name":"([^"]+)","id":"(\d+)","price":"([\d.]+)","originalPrice":(null|"[\d.]+"),"brand":"([^"]+)"/g;
  for (const m of html.matchAll(re)) {
    const name = m[1]!.trim();
    const price = Number.parseFloat(m[3]!);
    const origRaw = m[4] === 'null' ? undefined : Number.parseFloat(m[4]!.replace(/"/g, ''));
    const brand = m[5]!.trim();
    if (!name || !Number.isFinite(price) || price <= 0) continue;
    const dedupKey = normalizeMatchText(name);
    if (seenNames.has(dedupKey)) continue;
    seenNames.add(dedupKey);

    const storage = extractStorageLabel(name);
    // Match best /kundeshop/mobiler/... link by token overlap (strip trailing slash first!)
    const nameTokens = normalizeMatchText(name).split(' ').filter((t) => t.length >= 2);
    let bestUrl = `${ORIGINS.oister}/mobiler/`;
    let bestHits = 0;
    for (const link of links) {
      const cleanPath = link.replace(/\/+$/, '');
      const slugNorm = normalizeMatchText((cleanPath.split('/').pop() ?? '').replace(/-/g, ' '));
      let hits = 0;
      for (const t of nameTokens) if (slugNorm.includes(t)) hits++;
      if (hits > bestHits) {
        bestHits = hits;
        bestUrl = link;
      }
    }

    out.push({
      operator: 'oister',
      operatorLabel: MOBIL_OPERATOR_LABELS.oister,
      title: name,
      brand,
      storage,
      devicePriceDkk: Math.round(price),
      cashPriceDkk: origRaw && Number.isFinite(origRaw) && origRaw > price ? Math.round(origRaw) : Math.round(price),
      discountDkk: origRaw && Number.isFinite(origRaw) && origRaw > price ? Math.round(origRaw - price) : undefined,
      planName: 'Uden binding (kontant / 0% afbetaling)',
      bindingMonths: 0,
      minimumTotalDkk: Math.round(price),
      url: bestUrl,
    });
  }
  return out;
}

/** Pick the single best matching item from a catalog list for a query. */
function pickBestCatalogMatch<T extends { title?: string; name?: string; url: string }>(
  items: T[],
  query: string,
  storageFilter?: string,
): T | undefined {
  let best: T | undefined;
  let bestScore = 0;
  for (const item of items) {
    const label = item.title ?? item.name ?? '';
    const sc = scoreDeviceMatch(query, label, { storageFilter, url: item.url });
    if (sc > bestScore) {
      bestScore = sc;
      best = item;
    }
  }
  return best;
}

interface CacheEntry<T> {
  at: number;
  ttlMs: number;
  value: T;
}

export class MobilPriserClient {
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  private async cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < hit.ttlMs) {
      return hit.value as T;
    }
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;

    const promise = (async () => {
      const value = await loader();
      const isEmpty = (Array.isArray(value) && value.length === 0) || (typeof value === 'string' && value.trim().length === 0);
      if (!isEmpty) {
        setBoundedCache(this.cache, key, { at: Date.now(), ttlMs, value }, CACHE_MAX);
      }
      return value;
    })();
    this.inflight.set(key, promise);
    try {
      return await promise;
    } finally {
      if (this.inflight.get(key) === promise) this.inflight.delete(key);
    }
  }

  private async fetchHtml(url: string, operator: MobilOperator): Promise<string> {
    const label = MOBIL_OPERATOR_LABELS[operator];
    const { res } = await fetchWithRedirectGuard(
      this.fetchImpl,
      url,
      {
        headers: {
          'user-agent': UA,
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'accept-language': 'da-DK,da;q=0.9,en;q=0.5',
        },
      },
      {
        allowedHostPattern: OPERATOR_HOST_PATTERNS[operator],
        label,
        timeoutMs: TIMEOUT_MS,
      },
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`${label} answered HTTP ${res.status}`);
    }
    return res.text();
  }

  private async lookupOperator(operator: MobilOperator, query: string, storageFilter?: string): Promise<MobilOperatorOffer | undefined> {
    switch (operator) {
      case 'callme': {
        const links = await this.cached('cat:callme', CATALOG_CACHE_TTL_MS, async () =>
          parseCallMeCatalog(await this.fetchHtml(`${ORIGINS.callme}/webshop/mobiler/`, 'callme')),
        );
        const match = pickBestCatalogMatch(links, query, storageFilter);
        if (!match) return undefined;
        const html = await this.cached(`pdp:callme:${match.url}`, PDP_CACHE_TTL_MS, () => this.fetchHtml(match.url, 'callme'));
        return parseCallMePdp(html, match.url, storageFilter);
      }

      case 'norlys': {
        const links = await this.cached('cat:norlys', CATALOG_CACHE_TTL_MS, async () =>
          parseNorlysCatalog(await this.fetchHtml(`${ORIGINS.norlys}/privat/webshop/mobiler/`, 'norlys')),
        );
        const match = pickBestCatalogMatch(links, query, storageFilter);
        if (!match) return undefined;
        const html = await this.cached(`pdp:norlys:${match.url}`, PDP_CACHE_TTL_MS, () => this.fetchHtml(match.url, 'norlys'));
        return parseNorlysPdp(html, match.url, storageFilter);
      }

      case 'telenor': {
        const links = await this.cached('cat:telenor', CATALOG_CACHE_TTL_MS, async () =>
          parseTelenorCatalog(await this.fetchHtml(`${ORIGINS.telenor}/shop/mobiler/`, 'telenor')),
        );
        const match = pickBestCatalogMatch(links, query, storageFilter);
        if (!match) return undefined;
        const html = await this.cached(`pdp:telenor:${match.url}`, PDP_CACHE_TTL_MS, () => this.fetchHtml(match.url, 'telenor'));
        return parseTelenorPdp(html, match.url, storageFilter);
      }

      case 'yousee': {
        const items = await this.cached('cat:yousee', CATALOG_CACHE_TTL_MS, async () =>
          parseYouSeeCatalog(await this.fetchHtml(`${ORIGINS.yousee}/shop/mobiltelefoner`, 'yousee')),
        );
        return pickBestCatalogMatch(items, query, storageFilter);
      }

      case 'tre': {
        const items = await this.cached('cat:tre', CATALOG_CACHE_TTL_MS, async () =>
          parseTreCatalog(await this.fetchHtml(`${ORIGINS.tre}/shop/mobiler/`, 'tre')),
        );
        return pickBestCatalogMatch(items, query, storageFilter);
      }

      case 'cbb': {
        const items = await this.cached('cat:cbb', CATALOG_CACHE_TTL_MS, async () =>
          parseCbbCatalog(await this.fetchHtml(`${ORIGINS.cbb}/shop/mobiltelefoner/`, 'cbb')),
        );
        return pickBestCatalogMatch(items, query, storageFilter);
      }

      case 'telmore': {
        const items = await this.cached('cat:telmore', CATALOG_CACHE_TTL_MS, async () =>
          parseTelmoreCatalog(await this.fetchHtml(`${ORIGINS.telmore}/shop/mobiltelefoner`, 'telmore')),
        );
        return pickBestCatalogMatch(items, query, storageFilter);
      }

      case 'oister': {
        const items = await this.cached('cat:oister', CATALOG_CACHE_TTL_MS, async () =>
          parseOisterCatalog(await this.fetchHtml(`${ORIGINS.oister}/mobiler/`, 'oister')),
        );
        return pickBestCatalogMatch(items, query, storageFilter);
      }
    }
  }

  /** Compare live Danish mobile-operator prices + minimum total cost across selected operators in parallel. */
  async search(query: string, opts: MobilSearchOptions = {}): Promise<MobilSearchResult> {
    const q = query.trim();
    if (q.length < 2) throw new Error('Search query must be at least 2 characters.');
    const storageFilter = opts.storage?.trim() || extractStorageLabel(q);
    const operators: MobilOperator[] = opts.operators?.length
      ? Array.from(new Set(opts.operators))
      : [...MOBIL_OPERATORS];

    const settled = await Promise.allSettled(
      operators.map(async (op) => ({ operator: op, offer: await this.lookupOperator(op, q, storageFilter) })),
    );

    const offers: MobilOperatorOffer[] = [];
    const operatorErrors: Partial<Record<MobilOperator, string>> = {};
    for (let i = 0; i < settled.length; i++) {
      const op = operators[i]!;
      const res = settled[i]!;
      if (res.status === 'fulfilled') {
        if (res.value.offer) offers.push(res.value.offer);
      } else {
        operatorErrors[op] = res.reason instanceof Error ? res.reason.message : String(res.reason);
      }
    }

    if (offers.length === 0 && Object.keys(operatorErrors).length === operators.length) {
      const summary = Object.entries(operatorErrors)
        .map(([op, msg]) => `${op}: ${msg}`)
        .join('; ');
      throw new Error(`All Danish mobile operators failed (${summary})`);
    }

    offers.sort((a, b) => a.minimumTotalDkk - b.minimumTotalDkk);
    return {
      query: q,
      storageFilter,
      offers,
      operatorErrors,
      fetchedAt: new Date().toISOString(),
    };
  }
}
