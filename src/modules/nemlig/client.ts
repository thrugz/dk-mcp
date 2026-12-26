/**
 * Native TypeScript client for nemlig.com (ported from thrugz/nemlig).
 * Uses your own customer login (NEMLIG_USERNAME / NEMLIG_PASSWORD).
 * Never places an order: checkout stays with the user on nemlig.com.
 */

import { randomUUID } from 'node:crypto';
import { CookieJar } from 'tough-cookie';
import { assertHttpsAllowedHost } from '../../core/http-guard.js';

const BASE = 'https://www.nemlig.com';
const SEARCH = 'https://webapi.prod.knl.nemlig.it/searchgateway/api/search';
const NEMLIG_HOSTS = /^(?:www\.nemlig\.com|webapi\.prod\.knl\.nemlig\.it)$/i;
const CROSS_ORIGIN_STRIP = new Set(['authorization', 'x-xsrf-token', 'cookie', 'origin', 'referer']);
const HEADERS: Record<string, string> = {
  'Device-Size': 'desktop',
  Platform: 'web',
  Version: '11.201.0',
  Accept: 'application/json',
};

const TOKEN_TTL_MS = 280_000;
const PARAMS_TTL_MS = 1_800_000;

export class NemligError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NemligError';
  }
}

export interface NemligProduct {
  id: number;
  name: string;
  price: number | null;
  unitPrice: string;
  labels: string[];
  organic: boolean;
}

export interface NemligBasketLine {
  productId: number;
  name: string;
  quantity: number;
  price?: number;
  totalPrice?: number;
}

export interface NemligBasket {
  total?: number;
  lines: NemligBasketLine[];
  raw: Record<string, unknown>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/** Parse a positive safe integer from API payloads, rejecting booleans, NaN, floats, and non-numeric values. */
export function parsePositiveInt(value: unknown): number | undefined {
  if (typeof value === 'boolean' || value === null || value === undefined) return undefined;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return undefined;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  }
  return undefined;
}

/** Parse a non-negative safe integer from API payloads, rejecting booleans, NaN, floats, and non-numeric values. */
export function parseNonNegInt(value: unknown): number | undefined {
  if (typeof value === 'boolean' || value === null || value === undefined) return undefined;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return undefined;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  }
  return undefined;
}

function assertPositiveInt(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new NemligError(`${name} must be a positive integer`);
  }
  return value;
}

function assertNonNegInt(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new NemligError(`${name} must be a non-negative integer`);
  }
  return value;
}

function paramStr(mapping: Record<string, unknown>, key: string): string {
  const val = mapping[key];
  return val === null || val === undefined ? '' : String(val);
}

function firstPositiveInt(obj: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const parsed = parsePositiveInt(obj[key]);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function firstNonNegInt(obj: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const parsed = parseNonNegInt(obj[key]);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function assertNemligUrl(rawUrl: string, base?: string): URL {
  try {
    return assertHttpsAllowedHost(rawUrl, NEMLIG_HOSTS, 'Nemlig', base);
  } catch (e) {
    throw new NemligError(e instanceof Error ? e.message : String(e));
  }
}

function deleteHeadersCaseInsensitive(headers: Record<string, string>, names: Set<string>): void {
  for (const key of Object.keys(headers)) {
    if (names.has(key.toLowerCase())) delete headers[key];
  }
}

export class NemligClient {
  private bearer = '';
  private xsrf = '';
  private authAt = -Infinity;
  private searchParams: Record<string, string> | undefined;
  private paramsAt = -Infinity;
  private cookies = new CookieJar();

  constructor(
    private readonly username: string,
    private readonly password: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!username.trim() || !password) {
      throw new NemligError('Missing Nemlig credentials. Set NEMLIG_USERNAME and NEMLIG_PASSWORD.');
    }
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): NemligClient {
    const user = (env.NEMLIG_USERNAME || env.NEMLIG_USER || '').trim();
    const pass = env.NEMLIG_PASSWORD || '';
    return new NemligClient(user, pass);
  }

  private async req(
    urlOrPath: string,
    init: { method?: string; headers?: Record<string, string>; json?: unknown } = {},
  ): Promise<{ status: number; json: unknown; headers: Headers }> {
    let url = assertNemligUrl(urlOrPath, urlOrPath.startsWith('http') ? undefined : BASE).href;
    let method = init.method ?? 'GET';
    let body: string | undefined;
    const baseHeaders: Record<string, string> = { ...HEADERS, ...init.headers };
    if (init.json !== undefined) {
      baseHeaders['Content-Type'] = 'application/json';
      body = JSON.stringify(init.json);
    }

    for (let hop = 0; hop < 6; hop++) {
      const currentOrigin = assertNemligUrl(url).origin;
      const cookie = await this.cookies.getCookieString(url);
      const headers: Record<string, string> = { ...baseHeaders };
      if (cookie) headers.cookie = cookie;

      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method,
          headers,
          body,
          redirect: 'manual',
          signal: AbortSignal.timeout(25_000),
        });
      } catch (e) {
        throw new NemligError(`${urlOrPath}: ${e instanceof Error ? e.message : String(e)}`);
      }
      const sc = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      for (const line of sc) {
        await this.cookies.setCookie(line, url).catch(() => undefined);
      }

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel().catch(() => undefined);
        if (!loc) break;
        const nextUrl = assertNemligUrl(loc, url);
        if (nextUrl.origin !== currentOrigin) {
          deleteHeadersCaseInsensitive(baseHeaders, CROSS_ORIGIN_STRIP);
        }
        url = nextUrl.href;
        if (res.status !== 307 && res.status !== 308) {
          method = 'GET';
          body = undefined;
          deleteHeadersCaseInsensitive(baseHeaders, new Set(['content-type']));
        }
        continue;
      }

      let text: string;
      try {
        text = await res.text();
      } catch (e) {
        throw new NemligError(`${urlOrPath}: ${e instanceof Error ? e.message : String(e)}`);
      }
      let parsed: unknown = null;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          if (res.status < 400) throw new NemligError(`${urlOrPath}: response was not JSON`);
        }
      }
      return { status: res.status, json: parsed, headers: res.headers };
    }
    throw new NemligError(`${urlOrPath}: too many redirects`);
  }

  private async login(): Promise<void> {
    const af = await this.req('/webapi/AntiForgery');
    if (af.status >= 400) throw new NemligError(`anti-forgery token: HTTP ${af.status}`);
    let xsrf = '';
    if (isRecord(af.json)) {
      const raw = af.json.Value ?? af.json.antiForgeryToken;
      xsrf = typeof raw === 'string' ? raw : '';
    } else if (typeof af.json === 'string') {
      xsrf = af.json;
    }
    if (!xsrf) {
      const list = await this.cookies.getCookies(BASE);
      xsrf = list.find((c) => c.key === 'XSRF-COOKIE-TOKEN')?.value || af.headers.get('x-xsrf-token') || '';
    }
    if (!xsrf) throw new NemligError('login: no anti-forgery token');

    const tok = await this.req('/webapi/Token', { headers: { 'X-XSRF-TOKEN': xsrf } });
    if (tok.status >= 400) throw new NemligError(`bearer token: HTTP ${tok.status}`);
    let bearer = '';
    if (typeof tok.json === 'string') {
      bearer = tok.json;
    } else if (isRecord(tok.json)) {
      const raw = tok.json.access_token ?? tok.json.token;
      bearer = typeof raw === 'string' ? raw : '';
    }
    if (!bearer) throw new NemligError('login: no bearer token');

    const loginRes = await this.req('/webapi/login', {
      method: 'POST',
      headers: { 'X-XSRF-TOKEN': xsrf, Authorization: `Bearer ${bearer}` },
      json: { Username: this.username, Password: this.password },
    });
    if (isRecord(loginRes.json)) {
      const obj = loginRes.json;
      const errorMessage = obj.ErrorMessage ?? obj.Message;
      const errorCode = obj.ErrorCode;
      if (loginRes.status >= 400 || obj.IsLoggedIn === false) {
        const details: string[] = [];
        if (errorMessage) details.push(String(errorMessage));
        if (errorCode !== undefined && errorCode !== null) details.push(`ErrorCode ${String(errorCode)}`);
        if (details.length) throw new NemligError(`login refused: ${details.join(', ')}`);
        if (obj.IsLoggedIn === false) throw new NemligError('login refused: unknown reason');
      }
    }
    if (loginRes.status >= 400) throw new NemligError(`login: HTTP ${loginRes.status}`);
    if (loginRes.json !== null && !isRecord(loginRes.json)) {
      throw new NemligError('login: unexpected response');
    }
    this.bearer = bearer;
    this.xsrf = xsrf;
    this.authAt = performance.now();
  }

  private async authHeaders(): Promise<Record<string, string>> {
    if (!this.bearer || performance.now() - this.authAt > TOKEN_TTL_MS) {
      await this.login();
    }
    return {
      Authorization: `Bearer ${this.bearer}`,
      'X-XSRF-TOKEN': this.xsrf,
      'X-Correlation-Id': randomUUID(),
    };
  }

  private async authReq(
    urlOrPath: string,
    init: { method?: string; headers?: Record<string, string>; json?: unknown } = {},
  ): Promise<{ status: number; json: unknown; headers: Headers }> {
    const res = await this.req(urlOrPath, { ...init, headers: { ...(await this.authHeaders()), ...init.headers } });
    if (res.status === 401) {
      this.bearer = '';
      this.authAt = -Infinity;
      return this.req(urlOrPath, { ...init, headers: { ...(await this.authHeaders()), ...init.headers } });
    }
    return res;
  }

  private async getSearchParams(): Promise<Record<string, string>> {
    if (this.searchParams && performance.now() - this.paramsAt < PARAMS_TTL_MS) return this.searchParams;
    const appRes = await this.authReq('/webapi/v2/AppSettings/Website');
    if (appRes.status >= 400) throw new NemligError(`app settings: HTTP ${appRes.status}`);
    const appSettings = isRecord(appRes.json) ? appRes.json : {};
    const timestamp = paramStr(appSettings, 'CombinedProductsAndSitecoreTimestamp');

    const pageRes = await this.authReq('/?GetAsJson=1');
    if (pageRes.status >= 400) throw new NemligError(`page settings: HTTP ${pageRes.status}`);
    const page = isRecord(pageRes.json) ? pageRes.json : {};
    const settings = isRecord(page.Settings) ? page.Settings : page;
    const params = {
      timestamp,
      timeslotUtc: paramStr(settings, 'TimeslotUtc'),
      deliveryZoneId: paramStr(settings, 'DeliveryZoneId'),
    };
    if (!params.timestamp || !params.timeslotUtc || !params.deliveryZoneId) {
      throw new NemligError('search parameters missing from page settings');
    }
    this.searchParams = params;
    this.paramsAt = performance.now();
    return params;
  }

  async search(query: string, limit = 10): Promise<NemligProduct[]> {
    const take = assertPositiveInt(limit, 'limit');
    const sp = await this.getSearchParams();
    const qs = new URLSearchParams({ query, take: String(take), ...sp });
    const res = await this.authReq(`${SEARCH}?${qs}`);
    if (res.status >= 400) throw new NemligError(`search "${query}": HTTP ${res.status}`);
    if (!isRecord(res.json)) return [];
    const raw = res.json.Products ?? res.json.products;
    const candidateItems = isRecord(raw) ? raw.Products ?? raw.products : raw;
    if (!Array.isArray(candidateItems)) return [];
    const items = candidateItems.filter(isRecord);
    return items
      .map((p) => {
        const idNum = firstPositiveInt(p, ['Id', 'ProductId', 'productId']);
        if (idNum === undefined) return null;
        const labels = Array.isArray(p.Labels)
          ? p.Labels.map((l) => (isRecord(l) ? String(l.Name ?? '') : l === null || l === undefined ? '' : String(l))).filter(Boolean)
          : [];
        const name = String(p.Name ?? '');
        const price = typeof p.Price === 'number' && Number.isFinite(p.Price) ? p.Price : null;
        return {
          id: idNum,
          name,
          price,
          unitPrice: String(p.UnitPrice ?? ''),
          labels,
          organic: labels.some((l) => l.toLowerCase().includes('kologisk')) || name.toLowerCase().includes('øko'),
        };
      })
      .filter((p): p is NemligProduct => p !== null);
  }

  async basket(): Promise<NemligBasket> {
    const res = await this.authReq('/webapi/basket/GetBasket');
    if (res.status >= 400) throw new NemligError(`basket: HTTP ${res.status}`);
    if (res.json !== null && !isRecord(res.json)) {
      throw new NemligError('basket: unexpected response');
    }
    const raw: Record<string, unknown> = isRecord(res.json) ? res.json : {};
    const rawLines = Array.isArray(raw.Lines) ? raw.Lines : Array.isArray(raw.lines) ? raw.lines : [];
    const lines: NemligBasketLine[] = rawLines.filter(isRecord).map((l) => {
      const productId = firstPositiveInt(l, ['ProductId', 'productId', 'Id']) ?? 0;
      const quantity = firstNonNegInt(l, ['Quantity', 'quantity']) ?? 0;
      return {
        productId,
        name: String(l.ProductName ?? l.Name ?? l.name ?? `(product ${productId || '?'})`),
        quantity,
        price: typeof l.Price === 'number' && Number.isFinite(l.Price) ? l.Price : undefined,
        totalPrice: typeof l.TotalPrice === 'number' && Number.isFinite(l.TotalPrice) ? l.TotalPrice : undefined,
      };
    });
    return {
      total:
        typeof raw.Total === 'number' && Number.isFinite(raw.Total)
          ? raw.Total
          : typeof raw.TotalProductPrice === 'number' && Number.isFinite(raw.TotalProductPrice)
            ? raw.TotalProductPrice
            : undefined,
      lines,
      raw,
    };
  }

  async setQuantity(productId: number, quantity: number): Promise<void> {
    const pid = assertPositiveInt(productId, 'productId');
    const qty = assertNonNegInt(quantity, 'quantity');
    const res = await this.authReq('/webapi/basket/AddToBasket', {
      method: 'POST',
      json: { ProductId: pid, Quantity: qty },
    });
    if (res.status >= 400) throw new NemligError(`set quantity of ${pid}: HTTP ${res.status}`);
  }

  async add(productId: number, quantity = 1): Promise<number> {
    const pid = assertPositiveInt(productId, 'productId');
    const qty = assertNonNegInt(quantity, 'quantity');
    const b = await this.basket();
    const existing = b.lines.find((l) => l.productId === pid)?.quantity ?? 0;
    const next = existing + qty;
    await this.setQuantity(pid, next);
    return next;
  }

  async remove(productId: number): Promise<void> {
    const pid = assertPositiveInt(productId, 'productId');
    await this.setQuantity(pid, 0);
  }

  async clear(existingBasket?: NemligBasket): Promise<number> {
    const b = existingBasket ?? (await this.basket());
    const removable = b.lines.filter((line) => line.productId > 0);
    for (const line of removable) {
      await this.remove(line.productId);
    }
    return removable.length;
  }
}
