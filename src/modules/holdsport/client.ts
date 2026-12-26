/**
 * Native TypeScript client for Holdsport (holdsport.dk), ported from thrugz/holdsport.
 * Uses the mobile JSON API (Basic auth) + website session (CSRF + cookies) for
 * message center, chat rooms, and RSVPs. Never marks messages as read.
 */

import * as cheerio from 'cheerio';
import { CookieJar } from 'tough-cookie';
import { assertHttpsAllowedHost, withTimeoutInit } from '../../core/http-guard.js';

const API = 'https://api.holdsport.dk/v1';
const WEB = 'https://www.holdsport.dk';
const HOLDSPORT_API_HOST = /^api\.holdsport\.dk$/i;
const HOLDSPORT_HOSTS = /^(?:www\.)?holdsport\.dk$/i;

export const DECLINE_REASONS = ['Syg', 'Skadet', 'Ferie', 'Skole', 'Arbejde', 'Sport', 'Andet'] as const;
const JOINED = 1;
const DECLINED = 2;

export class HoldsportError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'HoldsportError';
  }
}

export interface HoldsportTeam {
  id: number;
  name: string;
  role?: string;
  [k: string]: unknown;
}

export interface HoldsportActivityUser {
  user_id?: number;
  id?: number;
  name?: string;
  status?: string;
  status_code?: number;
  comment?: string;
  [k: string]: unknown;
}

export interface HoldsportActivity {
  id: number;
  name: string;
  starttime?: string;
  endtime?: string;
  place?: string;
  comment?: string;
  event_type?: string;
  activities_users?: HoldsportActivityUser[];
  no_rsvp?: { id?: number; user_id?: number; name?: string }[];
  [k: string]: unknown;
}

export interface HoldsportMember {
  id: number;
  name?: string;
  firstname?: string;
  lastname?: string;
  email?: string;
  username?: string;
  [k: string]: unknown;
}

export interface HoldsportMessage {
  id: string;
  sender: string;
  when: string;
  subject: string;
  text: string;
  unread: boolean;
}

export interface HoldsportChatRoom {
  id: string;
  name: string;
  when: string;
  last: string;
  unread: boolean;
}

export function normalizeText(value: string, loose = false): string {
  let text = value.trim().toLowerCase().replace(/\s+/g, ' ');
  text = loose
    ? text.replace(/æ/g, 'a').replace(/ø/g, 'o').replace(/å/g, 'a')
    : text.replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa');
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

export function memberName(m: HoldsportMember): string {
  const full = String(m.name ?? '').trim().replace(/\s+/g, ' ');
  if (full) return full;
  const parts = [String(m.firstname ?? '').trim(), String(m.lastname ?? '').trim()].filter(Boolean);
  return parts.join(' ') || String(m.username ?? m.email ?? m.id ?? 'Unknown');
}

function parseIntStrict(value: unknown): number | undefined {
  if (typeof value === 'boolean' || value === null || value === undefined) return undefined;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : undefined;
  if (typeof value === 'string') {
    const s = value.trim();
    if (/^\d+$/.test(s)) {
      const n = Number(s);
      return Number.isSafeInteger(n) ? n : undefined;
    }
  }
  return undefined;
}

function entryMatchesUser(entry: { user_id?: number; id?: number }, userId: number): boolean {
  if (entry.user_id !== undefined && entry.user_id !== null) {
    return entry.user_id === userId;
  }
  return entry.id === userId;
}

/** Return the user's status label on an activity ('Tilmeldt', 'Afmeldt', 'Unanswered', or undefined). */
export function userAnswerForActivity(activity: HoldsportActivity, userId: number | undefined): string | undefined {
  if (userId === undefined) return undefined;
  for (const u of activity.activities_users ?? []) {
    if (entryMatchesUser(u, userId)) {
      const status = String(u.status ?? '').trim();
      if (status) return status;
      if (u.status_code === JOINED) return 'Tilmeldt';
      if (u.status_code === DECLINED) return 'Afmeldt';
      return 'Answered';
    }
  }
  for (const u of activity.no_rsvp ?? []) {
    if (entryMatchesUser(u, userId)) return 'Unanswered';
  }
  return undefined;
}

export function hasChoiceState(html: string, state: 'attending' | 'not_attending'): boolean {
  const $ = cheerio.load(html);
  let matched = false;
  $('.choice').each((_, el) => {
    const classes = ($(el).attr('class') ?? '').split(/\s+/);
    if (classes.includes(state)) matched = true;
  });
  return matched;
}

function stripCrossOriginHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase();
    if (lower === 'x-csrf-token' || lower === 'authorization') continue;
    out[k] = v;
  }
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function matchByNameOrId<T extends { id: number }>(
  items: T[],
  query: string | number,
  getLabel: (item: T) => string,
  kind: string,
): T {
  if (!items.length) throw new HoldsportError(`No ${kind}s available.`);
  const raw = String(query).trim();
  if (!raw) throw new HoldsportError(`Empty ${kind} query.`);
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    const hit = items.find((i) => i.id === id);
    if (hit) return hit;
    throw new HoldsportError(`${kind} ${id} not found. Available: ${items.map((i) => `${getLabel(i)} (${i.id})`).join(', ')}`);
  }
  for (const loose of [false, true]) {
    const q = normalizeText(raw, loose);
    if (!q) continue;
    const exact = items.filter((i) => normalizeText(getLabel(i), loose) === q);
    if (exact.length === 1) return exact[0]!;
    if (exact.length > 1) throw new HoldsportError(`Ambiguous ${kind} "${raw}": ${exact.map((i) => `${getLabel(i)} (${i.id})`).join(', ')}`);
    const prefix = items.filter((i) => normalizeText(getLabel(i), loose).startsWith(q));
    if (prefix.length === 1) return prefix[0]!;
    if (prefix.length > 1) throw new HoldsportError(`Ambiguous ${kind} "${raw}": ${prefix.map((i) => `${getLabel(i)} (${i.id})`).join(', ')}`);
    const contains = items.filter((i) => normalizeText(getLabel(i), loose).includes(q));
    if (contains.length === 1) return contains[0]!;
    if (contains.length > 1) throw new HoldsportError(`Ambiguous ${kind} "${raw}": ${contains.map((i) => `${getLabel(i)} (${i.id})`).join(', ')}`);
  }
  throw new HoldsportError(`${kind} "${raw}" not found. Available: ${items.map((i) => `${getLabel(i)} (${i.id})`).join(', ')}`);
}

export class HoldsportClient {
  private readonly basicHeader: string;
  private webCookies = new CookieJar();
  private webLoggedIn = false;
  private cachedMe: Record<string, unknown> | undefined;

  constructor(
    readonly username: string,
    private readonly password: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly retryDelayMs = 250,
  ) {
    if (!username.trim() || !password) {
      throw new HoldsportError('Missing Holdsport credentials. Set HOLDSPORT_USER and HOLDSPORT_PASSWORD.');
    }
    this.basicHeader = `Basic ${Buffer.from(`${username.trim()}:${password}`).toString('base64')}`;
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): HoldsportClient {
    const user = (env.HOLDSPORT_USER || env.HOLDSPORT_USERNAME || '').trim();
    const pass = env.HOLDSPORT_PASSWORD || '';
    return new HoldsportClient(user, pass);
  }

  private async apiReq<T>(method: string, path: string, json?: unknown): Promise<{ status: number; data: T }> {
    const initialUrl = `${API}${path}`;
    assertHttpsAllowedHost(initialUrl, HOLDSPORT_API_HOST, 'Holdsport API');

    const isIdempotent = method.toUpperCase() === 'GET';
    const maxRetries = isIdempotent ? 2 : 0;
    for (let attempt = 0; ; attempt++) {
      let url = initialUrl;
      let m = method.toUpperCase();
      let body: string | undefined = json !== undefined ? JSON.stringify(json) : undefined;
      let headers: Record<string, string> = {
        Accept: 'application/json',
        Authorization: this.basicHeader,
      };
      if (body !== undefined) headers['Content-Type'] = 'application/json';

      let res: Response | undefined;
      for (let hop = 0; hop <= 5; hop++) {
        assertHttpsAllowedHost(url, HOLDSPORT_API_HOST, 'Holdsport API');
        res = await this.fetchImpl(url, withTimeoutInit({ method: m, headers, body, redirect: 'manual' }, 20_000));
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location');
          await res.body?.cancel().catch(() => undefined);
          if (!loc) break;
          if (hop === 5) throw new HoldsportError(`${method} ${path}: too many redirects`);
          const prevOrigin = new URL(url).origin;
          const next = assertHttpsAllowedHost(loc, HOLDSPORT_API_HOST, 'Holdsport API', url);
          if (next.origin !== prevOrigin) {
            headers = stripCrossOriginHeaders(headers);
          }
          if (res.status !== 307 && res.status !== 308) {
            m = 'GET';
            body = undefined;
            delete headers['Content-Type'];
          }
          url = next.href;
          continue;
        }
        break;
      }

      const finalRes = res!;
      if ((finalRes.status === 429 || finalRes.status >= 500) && attempt < maxRetries) {
        await finalRes.body?.cancel().catch(() => undefined);
        const ra = Number(finalRes.headers.get('retry-after'));
        const delay =
          this.retryDelayMs > 0
            ? Number.isFinite(ra) && ra > 0
              ? Math.min(ra * 1000, 10_000)
              : this.retryDelayMs * 2 ** attempt
            : 0;
        if (delay > 0) await sleep(delay);
        continue;
      }

      if (finalRes.status === 401 || finalRes.status === 403) {
        await finalRes.body?.cancel().catch(() => undefined);
        throw new HoldsportError(`${method} ${path}: HTTP ${finalRes.status} (check HOLDSPORT_USER and HOLDSPORT_PASSWORD)`, finalRes.status);
      }
      if (finalRes.status === 404) {
        await finalRes.body?.cancel().catch(() => undefined);
        throw new HoldsportError(`${method} ${path}: HTTP 404`, 404);
      }
      if (finalRes.status < 200 || finalRes.status >= 300) {
        await finalRes.body?.cancel().catch(() => undefined);
        throw new HoldsportError(`${method} ${path}: HTTP ${finalRes.status}`, finalRes.status);
      }
      const text = await finalRes.text();
      if (!text) return { status: finalRes.status, data: {} as T };
      try {
        return { status: finalRes.status, data: JSON.parse(text) as T };
      } catch {
        throw new HoldsportError(`${method} ${path}: response was not valid JSON`);
      }
    }
  }

  /** The authenticated user's profile (`GET /user`, cached). */
  async me(): Promise<Record<string, unknown>> {
    if (this.cachedMe !== undefined) return this.cachedMe;
    const { data } = await this.apiReq<unknown>('GET', '/user');
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new HoldsportError('GET /user: expected a JSON object');
    }
    this.cachedMe = data as Record<string, unknown>;
    return this.cachedMe;
  }

  /** Resolve the authenticated account's numeric user ID via `me()`, falling back to login-matched team members. */
  async authenticatedUserId(teamId?: number): Promise<number | undefined> {
    try {
      const me = await this.me();
      const uid = parseIntStrict(me.id);
      if (uid !== undefined) return uid;
    } catch (e) {
      if (!(e instanceof HoldsportError && e.status === 404)) {
        // Non-404 errors (e.g. auth failure) should propagate rather than silently falling back.
        throw e;
      }
    }

    const login = this.username.trim().toLowerCase();
    let teamIds: number[] = [];
    if (teamId !== undefined) {
      teamIds = [teamId];
    } else {
      try {
        teamIds = (await this.teams())
          .map((t) => parseIntStrict(t.id))
          .filter((id): id is number => id !== undefined);
      } catch (e) {
        if (e instanceof HoldsportError) return undefined;
        throw e;
      }
    }

    for (const tid of teamIds) {
      let members: HoldsportMember[];
      try {
        members = await this.members(tid);
      } catch (e) {
        if (e instanceof HoldsportError) continue;
        throw e;
      }
      for (const field of ['email', 'username'] as const) {
        const exact = members.filter((m) => String(m[field] ?? '').trim().toLowerCase() === login);
        if (exact.length === 1) {
          const uid = parseIntStrict(exact[0]!.id);
          if (uid !== undefined) return uid;
        }
      }
    }
    return undefined;
  }

  async teams(): Promise<HoldsportTeam[]> {
    const data = (await this.apiReq<HoldsportTeam[]>('GET', '/teams')).data;
    return Array.isArray(data) ? data : [];
  }

  async activities(teamId: number): Promise<HoldsportActivity[]> {
    const data = (await this.apiReq<HoldsportActivity[]>('GET', `/teams/${teamId}/activities`)).data;
    return Array.isArray(data) ? data : [];
  }

  async activity(teamId: number, activityId: number): Promise<HoldsportActivity> {
    const list = await this.activities(teamId);
    const hit = list.find((a) => a.id === activityId);
    if (!hit) throw new HoldsportError(`Activity ${activityId} not found in team ${teamId}`, 404);
    return hit;
  }

  async status(teamId: number, activityId: number, userId: number): Promise<string | undefined> {
    const act = await this.activity(teamId, activityId);
    return userAnswerForActivity(act, userId);
  }

  async members(teamId: number): Promise<HoldsportMember[]> {
    const data = (await this.apiReq<HoldsportMember[]>('GET', `/teams/${teamId}/members`)).data;
    return Array.isArray(data) ? data : [];
  }

  async findTeam(query: string | number): Promise<HoldsportTeam> {
    return matchByNameOrId(await this.teams(), query, (t) => t.name, 'team');
  }

  async resolveUser(teamId: number, user?: string | number): Promise<HoldsportMember> {
    const members = await this.members(teamId);
    const matchMember = (q: string | number): HoldsportMember => {
      const qLow = String(q).trim().toLowerCase();
      const byExactField = members.filter(
        (m) =>
          String(m.email ?? '').trim().toLowerCase() === qLow ||
          String(m.username ?? '').trim().toLowerCase() === qLow,
      );
      if (byExactField.length === 1) return byExactField[0]!;
      return matchByNameOrId(members, q, memberName, 'member');
    };
    if (user !== undefined && String(user).trim()) {
      return matchMember(user);
    }
    const envId = process.env.HOLDSPORT_USER_ID?.trim();
    if (envId) return matchMember(envId);
    const envMember = process.env.HOLDSPORT_MEMBER?.trim();
    if (envMember) return matchMember(envMember);

    const login = this.username.trim().toLowerCase();
    const byEmail = members.filter((m) => String(m.email ?? '').trim().toLowerCase() === login);
    if (byEmail.length === 1) return byEmail[0]!;
    const byUser = members.filter((m) => String(m.username ?? '').trim().toLowerCase() === login);
    if (byUser.length === 1) return byUser[0]!;
    if (members.length === 1) return members[0]!;
    throw new HoldsportError(`Could not match login "${this.username}" to a member in team ${teamId}. Pass \`user\` or set HOLDSPORT_USER_ID.`);
  }

  // ---- Website session (messages, chat, decline, fallback join) ----

  private async webReq(
    method: string,
    path: string,
    opts: { form?: Record<string, string>; headers?: Record<string, string> } = {},
  ): Promise<{ status: number; text: string; url: string }> {
    let url = path.startsWith('http') ? path : `${WEB}${path}`;
    assertHttpsAllowedHost(url, HOLDSPORT_HOSTS, 'Holdsport');
    let m = method.toUpperCase();
    let body: string | undefined = opts.form ? new URLSearchParams(opts.form).toString() : undefined;
    let extraHeaders: Record<string, string> | undefined = opts.headers ? { ...opts.headers } : undefined;

    for (let hop = 0; hop < 6; hop++) {
      assertHttpsAllowedHost(url, HOLDSPORT_HOSTS, 'Holdsport');
      const cookie = await this.webCookies.getCookieString(url);
      const headers: Record<string, string> = {
        Accept: 'text/html,application/xhtml+xml',
        ...extraHeaders,
      };
      if (cookie) headers.cookie = cookie;
      if (body && !headers['Content-Type']) headers['Content-Type'] = 'application/x-www-form-urlencoded';

      const res = await this.fetchImpl(url, withTimeoutInit({ method: m, headers, body, redirect: 'manual' }, 20_000));
      const sc = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      for (const line of sc) await this.webCookies.setCookie(line, url).catch(() => undefined);

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel().catch(() => undefined);
        if (!loc) break;
        const prevOrigin = new URL(url).origin;
        const nextUrl = assertHttpsAllowedHost(loc, HOLDSPORT_HOSTS, 'Holdsport', url);
        const originChanged = nextUrl.origin !== prevOrigin;
        url = nextUrl.href;
        if (res.status !== 307 && res.status !== 308) {
          m = 'GET';
          body = undefined;
          extraHeaders = undefined;
        } else if (originChanged && extraHeaders) {
          extraHeaders = stripCrossOriginHeaders(extraHeaders);
        }
        continue;
      }
      return { status: res.status, text: await res.text(), url };
    }
    throw new HoldsportError('Too many redirects on holdsport.dk');
  }

  private async ensureWebLogin(): Promise<void> {
    if (this.webLoggedIn) return;
    const front = await this.webReq('GET', '/');
    if (front.status !== 200) throw new HoldsportError(`Holdsport web login: front page HTTP ${front.status}`, front.status);
    const $ = cheerio.load(front.text);
    const formToken = $('input[name="_csrf_token"]').attr('value') ?? '';
    const railsToken = $('meta[name="csrf-token"]').attr('content') ?? '';
    if (!formToken && !railsToken) throw new HoldsportError('Holdsport web login: no CSRF token found');
    const form: Record<string, string> = {
      'session[username]': this.username,
      'session[password]': this.password,
      'session[remember_me]': '0',
    };
    if (railsToken) form.authenticity_token = railsToken;
    if (formToken) form._csrf_token = formToken;
    const res = await this.webReq('POST', '/sessions', { form });
    if (res.url.includes('invalid_login')) throw new HoldsportError('Holdsport web login rejected credentials.');
    if (!res.text.includes('/sign_out')) throw new HoldsportError('Holdsport web login did not establish a session.');
    this.webLoggedIn = true;
  }

  private async webGet(path: string): Promise<string> {
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.ensureWebLogin();
      const res = await this.webReq('GET', path);
      if (res.status === 404) throw new HoldsportError(`GET ${WEB}${path}: HTTP 404`, 404);
      if (res.status !== 200) throw new HoldsportError(`GET ${WEB}${path}: HTTP ${res.status}`, res.status);
      if (res.text.includes('/sign_out')) return res.text;
      this.webLoggedIn = false;
      this.webCookies = new CookieJar();
    }
    throw new HoldsportError(`GET ${WEB}${path}: web session expired`);
  }

  async messages(): Promise<HoldsportMessage[]> {
    const html = await this.webGet('/message_center');
    const $ = cheerio.load(html);
    const out: HoldsportMessage[] = [];
    $('.message_row').each((_, el) => {
      const row = $(el);
      const cls = (row.attr('class') ?? '').split(/\s+/);
      out.push({
        id: row.attr('phx-value-id') ?? '',
        sender: row.find('.sender').text().replace(/\s+/g, ' ').trim(),
        when: row.find('.timestamp').text().replace(/\s+/g, ' ').trim(),
        subject: row.find('.subject').text().replace(/\s+/g, ' ').trim(),
        text: row.find('.message').text().replace(/\s+/g, ' ').trim(),
        unread: cls.includes('unread'),
      });
    });
    return out;
  }

  async chatRooms(): Promise<HoldsportChatRoom[]> {
    const html = await this.webGet('/chat');
    const $ = cheerio.load(html);
    const out: HoldsportChatRoom[] = [];
    $('.chat_room_row').each((_, el) => {
      const row = $(el);
      const cls = (row.attr('class') ?? '').split(/\s+/);
      const last = row
        .find('.chat_room_message')
        .map((__, m) => $(m).text().replace(/\s+/g, ' ').trim())
        .get()
        .find(Boolean) ?? '';
      out.push({
        id: row.attr('phx-value-id') ?? '',
        name: row.find('.chat_room_name').text().replace(/\s+/g, ' ').trim(),
        when: row.find('.timestamp').text().replace(/\s+/g, ' ').trim(),
        last,
        unread: cls.includes('unread') || row.find('.unread').length > 0,
      });
    });
    return out;
  }

  /** Re-read `/activities/${activityId}` on the website to verify the resulting RSVP choice state. */
  async expectStatus(activityId: number, expected: 'attending' | 'not_attending', errorMessage?: string): Promise<void> {
    const page = await this.webGet(`/activities/${activityId}`);
    if (!hasChoiceState(page, expected)) {
      throw new HoldsportError(errorMessage ?? `activity ${activityId}: expected ${expected} state`);
    }
  }

  async join(activityId: number, userId: number): Promise<void> {
    const { data } = await this.apiReq<{ status_code?: number }>('POST', `/activities/${activityId}/activities_users`, {
      activities_user: { user_id: userId, picked: 1, joined_status: JOINED },
    });
    if (data?.status_code === JOINED) return;

    const authUserId = await this.authenticatedUserId();
    if (authUserId === undefined) {
      throw new HoldsportError(
        `join ${activityId}: API did not update attendance for user ${userId}, and could not verify the authenticated user before falling back to the website form`,
      );
    }
    if (authUserId !== userId) {
      throw new HoldsportError(
        `join ${activityId}: API did not update attendance for user ${userId}; cannot fall back to the website form because it only updates the logged-in account (user_id=${authUserId})`,
      );
    }

    const html = await this.webGet(`/activities/${activityId}`);
    const $ = cheerio.load(html);
    const formEl = $('form')
      .filter((_, el) => new RegExp(`^/activities/${activityId}/activities_users/\\d+$`).test($(el).attr('action') ?? ''))
      .first();
    const action = formEl.attr('action');
    const token = formEl.find('input[name="authenticity_token"]').attr('value') || $('meta[name="csrf-token"]').attr('content');
    if (!action || !token) throw new HoldsportError(`join ${activityId}: could not find web RSVP update form`);
    const postRes = await this.webReq('POST', action, {
      form: {
        utf8: '✓',
        _method: 'put',
        authenticity_token: token,
        'activities_user[joined_status]': String(JOINED),
      },
    });
    // The website has answered HTTP 500 while still saving the RSVP, so re-read to verify state.
    await this.expectStatus(activityId, 'attending', `join ${activityId}: HTTP ${postRes.status}, still not signed up`);
  }

  async decline(activityId: number, reason: string): Promise<void> {
    const cleaned = reason.trim();
    if (!cleaned) throw new HoldsportError('Holdsport requires a reason to decline.');
    const html = await this.webGet(`/activities/${activityId}`);
    const $ = cheerio.load(html);
    const expectedAction = `/activities/${activityId}/unattends`;
    const formEl = $('form')
      .filter((_, el) => $(el).attr('action') === expectedAction)
      .first();
    const token = formEl.find('input[name="authenticity_token"]').attr('value') || $('meta[name="csrf-token"]').attr('content');
    if (!token) throw new HoldsportError(`decline ${activityId}: no CSRF token found`);
    const postRes = await this.webReq('POST', expectedAction, {
      form: { utf8: '✓', authenticity_token: token, unattend_reason: cleaned },
      headers: { 'X-CSRF-Token': token },
    });
    await this.expectStatus(activityId, 'not_attending', `decline ${activityId}: HTTP ${postRes.status}, still not declined`);
  }
}
