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
  private authenticating?: Promise<void>;
  private account?: string;
  private expired = false;

  get connected(): boolean {
    return !!this.account && !this.expired;
  }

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

    const bearer = await this.token(xsrf);
    const loginRes = await this.req('/webapi/login', {
      method: 'POST',
      headers: { 'X-XSRF-TOKEN': xsrf, Authorization: `Bearer ${bearer}` },
      // Match the web client's first login. Never retry with the existing-product check off.
      json: {
        username: this.username, password: this.password, AppInstalled: false,
        CheckForExistingProducts: true, DoMerge: true, SaveExistingBasket: false,
      },
    });
    if (loginRes.status >= 400) throw new NemligError(`login: HTTP ${loginRes.status}`);
    const result = loginRes.json as Record<string, unknown> | null;
    if (result?.IsLoggedIn !== true || result.MergeSuccessful !== true ||
        [result.isLoggedIn, result.mergeSuccessful, result.Success, result.success].some(v => v !== undefined && v !== true) ||
        [result.RequiresMerge, result.requiresMerge, result.MergeRequired, result.mergeRequired,
          result.ShowMergeDialog, result.showMergeDialog, result.IsPartial, result.isPartial]
          .some(v => v !== undefined && v !== false) || result.Error || result.error ||
        [result.Errors, result.errors].some(v => v != null && (!Array.isArray(v) || v.length > 0))) {
      throw new NemligError('Nemlig login did not confirm the basket merge. Check the basket in the app.');
    }
    this.xsrf = xsrf;
    // The pre-login token belongs to the previous (anonymous) session.
    await this.acceptToken(await this.token(xsrf), result);
  }

  private async token(xsrf: string): Promise<string> {
    const tok = await this.req('/webapi/Token', { headers: { 'X-XSRF-TOKEN': xsrf } });
    if (tok.status >= 400) throw new NemligError(`bearer token: HTTP ${tok.status}`);
    let bearer = '';
    if (typeof tok.json === 'string') bearer = tok.json;
    else if (tok.json && typeof tok.json === 'object') {
      const obj = tok.json as Record<string, unknown>;
      bearer = String(obj.access_token || obj.token || '');
    }
    if (!bearer) throw new NemligError('login: no bearer token');
    return bearer;
  }

  private async verifyAccount(bearer: string, login?: Record<string, unknown>): Promise<void> {
    // The token endpoint can also issue a guest token. Check the cookie session before using it.
    const user = await this.req('/webapi/User/GetCurrentUser', {
      headers: { 'X-XSRF-TOKEN': this.xsrf, Authorization: `Bearer ${bearer}` },
    });
    const info = user.json as Record<string, unknown> | null;
    const id = info?.DebitorId;
    const account = typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : id;
    if (user.status !== 200 || typeof account !== 'number' || !Number.isSafeInteger(account) || account <= 0 ||
        info?.IsLoggedIn === false || info?.isLoggedIn === false ||
        [this.account, info?.debitorId, login?.DebitorId, login?.debitorId]
          .some(v => v !== undefined && String(v) !== String(account))) {
      throw new NemligError('Nemlig session missing or changed. Check the account in the app.');
    }
    this.account = String(account);
  }

  private async acceptToken(bearer: string, login?: Record<string, unknown>): Promise<void> {
    await this.verifyAccount(bearer, login);
    this.bearer = bearer;
    this.authAt = Date.now();
  }

  async connect(): Promise<void> {
    if (this.expired) throw new NemligError('Nemlig session expired. Start a new session with nemlig_login.');
    if (this.authenticating) return this.authenticating;
    if (this.connected && Date.now() - this.authAt <= TOKEN_TTL_MS) return;
    // One cookie jar, one in-flight login or renewal. A short-lived bearer is not a new login.
    const operation = this.connected ? this.token(this.xsrf).then((token) => this.acceptToken(token)) : this.login();
    this.authenticating = operation.catch((error) => {
      this.expired = true;
      throw error;
    }).finally(() => { this.authenticating = undefined; });
    return this.authenticating;
  }

  private checking?: Promise<void>;

  private async authHeaders(): Promise<Record<string, string>> {
    // A cookie session may change before its bearer expires. Coalesce simultaneous checks.
    if (!this.connected || this.authenticating || Date.now() - this.authAt > TOKEN_TTL_MS) {
      await this.connect();
    } else {
      this.checking ??= this.verifyAccount(this.bearer)
        .catch(() => {
          this.expired = true;
          throw new NemligError('Cannot verify the Nemlig session. Check the account in the app.');
        })
        .finally(() => { this.checking = undefined; });
      await this.checking;
    }
    if (this.expired) throw new NemligError('Nemlig session expired.');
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
      this.expired = true;
      throw new NemligError('Nemlig session expired (HTTP 401). Check the basket before starting a new session.');
    }
    if (this.expired) throw new NemligError('Nemlig session expired during the request.');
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
