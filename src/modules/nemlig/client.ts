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
