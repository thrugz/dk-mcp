/**
 * Native TypeScript client for nemlig.com (ported from thrugz/nemlig).
 * Uses your own customer login (NEMLIG_USERNAME / NEMLIG_PASSWORD).
 * Never places an order: checkout stays with the user on nemlig.com.
 */

import { randomUUID } from 'node:crypto';
import { CookieJar } from 'tough-cookie';

const BASE = 'https://www.nemlig.com';
const SEARCH = 'https://webapi.prod.knl.nemlig.it/searchgateway/api/search';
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

export class NemligClient {
  private bearer = '';
  private xsrf = '';
  private authAt = 0;
  private searchParams: Record<string, string> | undefined;
  private paramsAt = 0;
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
    let url = urlOrPath.startsWith('http') ? urlOrPath : `${BASE}${urlOrPath}`;
    let method = init.method ?? 'GET';
    let body: string | undefined;
    const baseHeaders: Record<string, string> = { ...HEADERS, ...init.headers };
    if (init.json !== undefined) {
      baseHeaders['Content-Type'] = 'application/json';
      body = JSON.stringify(init.json);
    }

    for (let hop = 0; hop < 6; hop++) {
      const cookie = await this.cookies.getCookieString(url);
      const headers: Record<string, string> = { ...baseHeaders };
      if (cookie) headers.cookie = cookie;

      const res = await this.fetchImpl(url, {
        method,
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(25_000),
      });
      const sc = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      for (const line of sc) {
        await this.cookies.setCookie(line, url).catch(() => undefined);
      }

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel().catch(() => undefined);
        if (!loc) break;
        const nextUrl = new URL(loc, url);
        if (nextUrl.protocol !== 'https:' || !/(^|\.)nemlig\.(com|it)$/i.test(nextUrl.hostname)) {
          throw new NemligError(`Blocked unexpected redirect to ${nextUrl.hostname}`);
        }
        url = nextUrl.href;
        if (res.status !== 307 && res.status !== 308) {
          method = 'GET';
          body = undefined;
          delete baseHeaders['Content-Type'];
        }
        continue;
      }

      const text = await res.text();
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
    if (af.json && typeof af.json === 'object') {
      const obj = af.json as Record<string, unknown>;
      xsrf = String(obj.Value || obj.antiForgeryToken || '');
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
    if (typeof tok.json === 'string') bearer = tok.json;
    else if (tok.json && typeof tok.json === 'object') {
      const obj = tok.json as Record<string, unknown>;
      bearer = String(obj.access_token || obj.token || '');
    }
    if (!bearer) throw new NemligError('login: no bearer token');

    const loginRes = await this.req('/webapi/login', {
      method: 'POST',
      headers: { 'X-XSRF-TOKEN': xsrf, Authorization: `Bearer ${bearer}` },
      json: { Username: this.username, Password: this.password },
    });
    if (loginRes.json && typeof loginRes.json === 'object') {
      const obj = loginRes.json as Record<string, unknown>;
      if (obj.IsLoggedIn === false || loginRes.status >= 400) {
        const msg = obj.ErrorMessage || obj.Message;
        if (msg) throw new NemligError(`login refused: ${String(msg)}`);
      }
    }
    if (loginRes.status >= 400) throw new NemligError(`login: HTTP ${loginRes.status}`);
    this.bearer = bearer;
    this.xsrf = xsrf;
    this.authAt = Date.now();
  }

  private async authHeaders(): Promise<Record<string, string>> {
    if (!this.bearer || Date.now() - this.authAt > TOKEN_TTL_MS) {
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
      this.authAt = 0;
      return this.req(urlOrPath, { ...init, headers: { ...(await this.authHeaders()), ...init.headers } });
    }
    return res;
  }

  private async getSearchParams(): Promise<Record<string, string>> {
    if (this.searchParams && Date.now() - this.paramsAt < PARAMS_TTL_MS) return this.searchParams;
    const appRes = await this.authReq('/webapi/v2/AppSettings/Website');
    if (appRes.status >= 400) throw new NemligError(`app settings: HTTP ${appRes.status}`);
    const timestamp = String(((appRes.json as Record<string, unknown> | null) ?? {}).CombinedProductsAndSitecoreTimestamp ?? '');

    const pageRes = await this.authReq('/?GetAsJson=1');
    if (pageRes.status >= 400) throw new NemligError(`page settings: HTTP ${pageRes.status}`);
    const page = (pageRes.json as Record<string, unknown> | null) ?? {};
    const settings = (page.Settings && typeof page.Settings === 'object' ? (page.Settings as Record<string, unknown>) : page);
    const params = {
      timestamp,
      timeslotUtc: String(settings.TimeslotUtc ?? ''),
      deliveryZoneId: String(settings.DeliveryZoneId ?? ''),
    };
    if (!params.timestamp || !params.timeslotUtc || !params.deliveryZoneId) {
      throw new NemligError('search parameters missing from page settings');
    }
    this.searchParams = params;
    this.paramsAt = Date.now();
    return params;
  }

  async search(query: string, limit = 10): Promise<NemligProduct[]> {
    const sp = await this.getSearchParams();
    const qs = new URLSearchParams({ query, take: String(limit), ...sp });
    const res = await this.authReq(`${SEARCH}?${qs}`);
    if (res.status >= 400) throw new NemligError(`search "${query}": HTTP ${res.status}`);
    const data = (res.json as Record<string, unknown> | null) ?? {};
    const raw = data.Products ?? data.products ?? [];
    const items: Record<string, unknown>[] = Array.isArray(raw)
      ? (raw as Record<string, unknown>[])
      : Array.isArray((raw as Record<string, unknown>)?.Products)
        ? ((raw as Record<string, unknown>).Products as Record<string, unknown>[])
        : [];
    return items
      .map((p) => {
        const idNum = Number(p.Id || p.ProductId);
        if (!Number.isFinite(idNum) || idNum <= 0) return null;
        const labels = Array.isArray(p.Labels)
          ? p.Labels.map((l) => (typeof l === 'object' && l ? String((l as Record<string, unknown>).Name ?? '') : String(l))).filter(Boolean)
          : [];
        const name = String(p.Name ?? '');
        const price = typeof p.Price === 'number' && Number.isFinite(p.Price) ? p.Price : null;
        return {
          id: Math.trunc(idNum),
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
    const basket = await this.fetchBasket();
    if (this.hadProducts && !basket.lines.length) {
      throw new NemligError('Basket unexpectedly empty. Check the app. If intentional, restart the local server.');
    }
    this.hadProducts = basket.lines.length > 0;
    return basket;
  }

  private async fetchBasket(): Promise<NemligBasket> {
    if (this.unverifiedEdit) throw new NemligError('Cannot verify previous basket change. Check the app. Do not retry.');
    const res = await this.authReq('/webapi/basket/GetBasket');
    if (res.status !== 200) throw new NemligError(`basket: HTTP ${res.status}`);
    const raw = res.json as Record<string, unknown> | null;
    const rawLines = raw?.Lines ?? raw?.lines;
    if (!raw || !Array.isArray(rawLines)) throw new NemligError('Cannot read Nemlig basket lines. Check the app.');
    const id = raw.BasketId ?? raw.basketId;
    if (('BasketId' in raw && 'basketId' in raw) ||
        (id != null && !(typeof id === 'string' ? id.trim() && !/^0+$/.test(id.trim()) : positiveInteger(id))) ||
        (this.basketId !== undefined && this.basketId !== id)) {
      throw new NemligError('Missing or changed Nemlig basket identity. Check the app.');
    }
    // Never present a partial basket as complete.
    if (('Lines' in raw && 'lines' in raw) || raw.Error || raw.error ||
        [raw.errors, raw.Errors].some(v => v != null && (!Array.isArray(v) || v.length > 0)) ||
        [raw.Success, raw.success, raw.IsComplete, raw.isComplete].some(v => v !== undefined && v !== true) ||
        [raw.IsPartial, raw.isPartial, raw.Partial, raw.partial, raw.HasMore, raw.hasMore].some(v => v !== undefined && v !== false) ||
        [raw.Recipes, raw.MealBoxes, raw.recipes, raw.mealBoxes].some((v) => v != null && (!Array.isArray(v) || v.length)) ||
        (!rawLines.length && Number(raw.NumberOfProducts) > 0)) {
      throw new NemligError('Incomplete or ambiguous Nemlig basket. Check the app.');
    }
    const ids = new Set<number>();
    const lines: NemligBasketLine[] = rawLines.map((l) => {
      if (!l || typeof l !== 'object' || ('ProductId' in l && 'productId' in l) || ('Quantity' in l && 'quantity' in l)) {
        throw new NemligError('Ambiguous Nemlig basket line.');
      }
      const productId = positiveInteger('ProductId' in l ? l.ProductId : 'productId' in l ? l.productId : l.Id);
      const quantity = positiveInteger('Quantity' in l ? l.Quantity : l.quantity);
      if (!productId || !quantity || ids.has(productId)) throw new NemligError('Invalid or duplicate Nemlig basket line.');
      ids.add(productId);
      return {
        productId,
        name: String(l.ProductName ?? l.Name ?? l.name ?? `(product ${productId})`),
        quantity,
        price: typeof l.Price === 'number' ? l.Price : undefined,
        totalPrice: typeof l.TotalPrice === 'number' ? l.TotalPrice : undefined,
      };
    });
    if ([raw.LineCount, raw.lineCount, raw.NumberOfLines, raw.numberOfLines]
        .some(v => v !== undefined && v !== lines.length && v !== String(lines.length))) {
      throw new NemligError('Incomplete Nemlig basket. Check the app.');
    }
    if (typeof id === 'string' || typeof id === 'number') this.basketId = id;
    const total = raw.Total ?? raw.TotalProductsPrice ?? raw.TotalProductPrice;
    return { total: typeof total === 'number' ? total : undefined, lines, raw };
  }

  private hadProducts = false;
  private basketId?: string | number;
  private unverifiedEdit = false;

  private async update(before: NemligBasket, productId: number, quantity: number): Promise<NemligBasket> {
    if (!Number.isSafeInteger(productId) || productId <= 0 || !Number.isSafeInteger(quantity) || quantity < 0) {
      throw new NemligError('Invalid basket product or quantity.');
    }
    if (this.unverifiedEdit || this.basketId === undefined || (before.raw.BasketId ?? before.raw.basketId) !== this.basketId) {
      throw new NemligError('Cannot verify basket identity. Check the app.');
    }
    const res = await this.authReq('/webapi/basket/AddToBasket', {
      method: 'POST', json: { ProductId: productId, Quantity: quantity },
    });
    if (res.status >= 400) throw new NemligError(`set quantity of ${productId}: HTTP ${res.status}`);
    // A successful HTTP response alone does not mean the requested quantity was applied.
    const expected = new Map(before.lines.map(l => [l.productId, l.quantity]));
    if (quantity === 0) expected.delete(productId);
    else expected.set(productId, quantity);
    const after = await this.fetchBasket().catch(() => undefined);
    if (!after || after.lines.length !== expected.size ||
        after.lines.some(l => expected.get(l.productId) !== l.quantity)) {
      this.unverifiedEdit = true;
      throw new NemligError('Could not verify the basket change. Check the app. Do not retry.');
    }
    this.hadProducts = after.lines.length > 0;
    return after;
  }

  async setQuantity(productId: number, quantity: number): Promise<void> {
    await this.update(await this.basket(), productId, quantity);
  }

  async add(productId: number, quantity = 1): Promise<number> {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new NemligError('Invalid basket increment.');
    const b = await this.basket();
    const existing = b.lines.find((l) => l.productId === productId)?.quantity ?? 0;
    const next = existing + quantity;
    await this.update(b, productId, next);
    return next;
  }

  async remove(productId: number): Promise<void> {
    await this.setQuantity(productId, 0);
  }

  async clear(existingBasket?: NemligBasket): Promise<number> {
    let current = existingBasket ?? (await this.basket());
    const initial = current.lines;
    for (const line of initial) {
      current = await this.update(current, line.productId, 0);
    }
    if (current.lines.length) throw new NemligError('Cannot verify an empty basket. Check the app.');
    return initial.length;
  }
}

function positiveInteger(value: unknown): number | undefined {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : undefined;
}
