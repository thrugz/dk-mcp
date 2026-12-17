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

  private stopped = false;

  private async req(
    urlOrPath: string,
    init: { method?: string; headers?: Record<string, string>; json?: unknown } = {},
  ): Promise<{ status: number; json: unknown; headers: Headers }> {
    if (this.stopped) throw new NemligError('Session stopped. Check the basket in the app before starting a new session.');
    const url = urlOrPath.startsWith('http') ? urlOrPath : `${BASE}${urlOrPath}`;
    const edit = urlOrPath === '/webapi/basket/AddToBasket';
    const headers: Record<string, string> = { ...HEADERS, ...init.headers };
    if (init.json !== undefined) headers['Content-Type'] = 'application/json';

    try {
      const cookie = await this.cookies.getCookieString(url);
      if (cookie) headers.cookie = cookie;
      if (this.stopped) throw new NemligError('Session stopped. Check the basket in the app.');
      // Login and basket requests must never be resubmitted to a redirect target.
      const res = await this.fetchImpl(url, {
        method: init.method ?? 'GET',
        headers,
        body: init.json === undefined ? undefined : JSON.stringify(init.json),
        redirect: 'error',
        signal: AbortSignal.timeout(25_000),
      });
      if (res.redirected || (res.status >= 300 && res.status < 400) || res.status === 206 ||
          (edit && res.status !== 200)) {
        await res.body?.cancel().catch(() => undefined);
        throw new NemligError(`Unexpected HTTP ${res.status}. Check the basket in the app. Do not retry.`);
      }
      for (const line of res.headers.getSetCookie()) await this.cookies.setCookie(line, url);
      const text = await res.text();
      const json = text && res.ok ? JSON.parse(text) : null;
      if (edit && (!json || typeof json !== 'object' || Array.isArray(json) ||
          json.Success === false || json.success === false || json.Error || json.error ||
          json.Errors?.length || json.errors?.length || json.IsPartial)) {
        throw new NemligError('Unverified change. Check the basket in the app. Do not retry.');
      }
      if (this.stopped) throw new NemligError('Session stopped. Check the basket in the app.');
      return { status: res.status, json, headers: res.headers };
    } catch (error) {
      this.stopped = true;
      if (error instanceof NemligError) throw error;
      throw new NemligError('Request interrupted. Check the basket in the app. Do not retry.');
    }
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
