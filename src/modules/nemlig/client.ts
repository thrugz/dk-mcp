/**
 * Native TypeScript client for nemlig.com (ported from thrugz/nemlig).
 * Uses your own customer login (NEMLIG_USERNAME / NEMLIG_PASSWORD).
 * Never places an order: checkout stays with the user on nemlig.com.
 */

import { randomUUID } from 'node:crypto';
import { CookieJar } from 'tough-cookie';

const BASE = 'https://www.nemlig.com';
const SEARCH = 'https://webapi.prod.knl.nemlig.it/productbff/api/v2/web/search/products';
const HEADERS: Record<string, string> = {
  'Device-Size': 'desktop',
  Platform: 'web',
  Version: '11.201.0',
  Accept: 'application/json',
};

const TOKEN_TTL_MS = 280_000;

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

  async search(query: string, limit = 10): Promise<NemligProduct[]> {
    const qs = new URLSearchParams({ query, take: String(limit), skip: '0' });
    const res = await this.authReq(`${SEARCH}?${qs}`);
    if (res.status !== 200) throw new NemligError(`search: HTTP ${res.status}`);
    const data = res.json as (Record<string, unknown> & { searchResult?: Record<string, unknown> }) | null;
    const items = data?.searchResult?.items;
    for (const result of [data, data?.searchResult]) {
      if (!result || result.error || result.Error || result.isPartial || result.IsPartial ||
          result.success === false || result.Success === false ||
          [result.errors, result.Errors].some(v => v != null && (!Array.isArray(v) || v.length > 0))) {
        throw new NemligError('Incomplete Nemlig search response.');
      }
    }
    if (!Array.isArray(items)) throw new NemligError('Unexpected Nemlig search response.');

    const products: NemligProduct[] = [];
    for (const item of items) {
      if (item?.type === 'banner') continue;
      if (item?.type !== 'product') throw new NemligError('Unexpected item in Nemlig search results.');
      const p = item.product as Record<string, unknown> | undefined;
      const id = typeof p?.id === 'string' && /^\d+$/.test(p.id) ? Number(p.id) : p?.id;
      if (!p || typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || typeof p.title !== 'string' || !p.title.trim()) {
        throw new NemligError('Invalid product in Nemlig search results.');
      }
      const certificates = Array.isArray(p.certificates) ? p.certificates : [];
      const labels = certificates.map((c) => String(c?.text ?? '')).filter(Boolean);
      const name = [p.title, p.description].filter(Boolean).join(' / ');
      // Product BFF amounts are in øre, unlike the old search gateway's DKK values.
      const unit = (p.pricePerUnit as { value?: unknown } | null)?.value;
      if ([p.price, unit].some(v => v != null && (!Number.isSafeInteger(v) || Number(v) < 0))) {
        throw new NemligError('Invalid øre amount in Nemlig search results.');
      }
      products.push({
        id, name, labels,
        price: typeof p.price === 'number' && Number.isFinite(p.price) ? p.price / 100 : null,
        unitPrice: typeof unit === 'number' && Number.isFinite(unit) && p.unitOfMeasure
          ? `${(unit / 100).toFixed(2)} kr./${String(p.unitOfMeasure).replace(/\.$/, '')}` : '',
        organic: certificates.some((c) => /^(dk|eu)Organic$/i.test(c?.type)) || /øko/i.test(p.title),
      });
    }
    return products.slice(0, limit);
  }

  async basket(): Promise<NemligBasket> {
    const res = await this.authReq('/webapi/basket/GetBasket');
    if (res.status >= 400) throw new NemligError(`basket: HTTP ${res.status}`);
    const raw = (res.json as Record<string, unknown> | null) ?? {};
    const rawLines = Array.isArray(raw.Lines) ? raw.Lines : Array.isArray(raw.lines) ? raw.lines : [];
    const lines: NemligBasketLine[] = (rawLines as Record<string, unknown>[]).map((l) => {
      const pidNum = Number(l.ProductId || l.productId || l.Id || 0);
      const productId = Number.isFinite(pidNum) && pidNum > 0 ? Math.trunc(pidNum) : 0;
      return {
        productId,
        name: String(l.ProductName ?? l.Name ?? l.name ?? `(product ${productId || '?'})`),
        quantity: Number(l.Quantity ?? l.quantity ?? 0),
        price: typeof l.Price === 'number' ? l.Price : undefined,
        totalPrice: typeof l.TotalPrice === 'number' ? l.TotalPrice : undefined,
      };
    });
    return {
      total: typeof raw.Total === 'number' ? raw.Total : typeof raw.TotalProductPrice === 'number' ? raw.TotalProductPrice : undefined,
      lines,
      raw,
    };
  }

  async setQuantity(productId: number, quantity: number): Promise<void> {
    const res = await this.authReq('/webapi/basket/AddToBasket', {
      method: 'POST',
      json: { ProductId: Math.trunc(productId), Quantity: Math.trunc(quantity) },
    });
    if (res.status >= 400) throw new NemligError(`set quantity of ${productId}: HTTP ${res.status}`);
  }

  async add(productId: number, quantity = 1): Promise<number> {
    const b = await this.basket();
    const existing = b.lines.find((l) => l.productId === Math.trunc(productId))?.quantity ?? 0;
    const next = existing + Math.trunc(quantity);
    await this.setQuantity(productId, next);
    return next;
  }

  async remove(productId: number): Promise<void> {
    await this.setQuantity(productId, 0);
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
