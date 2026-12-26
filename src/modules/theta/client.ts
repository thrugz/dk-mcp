/**
 * Client for Theta (app.theta.dk/api/v1) — Denmark's nonprofit community platform by Os & Data.
 *
 * Supports both:
 *   - Public read-only access (zero login, cached politely for 60s, safe for hosted dkmcp.dk)
 *   - Authenticated personal access (local Bearer token loaded from encrypted vault)
 */

import { randomUUID } from 'node:crypto';
import * as cheerio from 'cheerio';
import { assertHttpsAllowedHost, DEFAULT_UPSTREAM_TIMEOUT_MS, setBoundedCache } from '../../core/http-guard.js';
import { VERSION } from '../../version.js';
import { loadThetaSession, ThetaSessionRecord } from './store.js';

export const THETA_DEFAULT_BASE = 'https://app.theta.dk';
const THETA_HOST_RE = /^(?:app\.)?theta\.dk$/i;
const PUBLIC_CACHE_TTL_MS = 60_000;
const PUBLIC_CACHE_MAX = 100;

export class ThetaApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ThetaApiError';
  }
}

export interface ThetaAuthor {
  id?: number;
  name?: string | null;
  isBot?: boolean;
}

export interface ThetaGroupSummary {
  id: number;
  slug?: string;
  name: string;
  description?: string | null;
  descriptionHtml?: string | null;
  privacyLevel?: string;
  memberCount?: number;
  baseLocation?: string | null;
  requiresApproval?: boolean;
  isFavourite?: boolean;
  isFollowing?: boolean;
  unreadCount?: number;
  createdAt?: string;
}

export interface ThetaPost {
  id: number;
  title?: string | null;
  excerpt?: string | null;
  bodyHtml?: string | null;
  bodyMarkdown?: string | null;
  author?: ThetaAuthor | null;
  group?: { id: number; slug?: string; name: string } | null;
  replyCount?: number;
  topLevelCommentCount?: number;
  isPinned?: boolean;
  isPublic?: boolean;
  permalink?: string | null;
  createdAt?: string;
  publishedAt?: string;
  reactions?: Array<{ emoji?: string; count?: number; reacted?: boolean }>;
}

export interface ThetaComment {
  id: number;
  author?: ThetaAuthor | null;
  bodyHtml?: string | null;
  bodyMarkdown?: string | null;
  parentId?: number | null;
  replyCount?: number;
  publishedAt?: string;
  createdAt?: string;
}

export interface ThetaEvent {
  id: number;
  title: string;
  description?: string | null;
  descriptionHtml?: string | null;
  location?: string | null;
  locationUrl?: string | null;
  startsAt?: string;
  endsAt?: string | null;
  isPrivate?: boolean;
  isPublic?: boolean;
  capacity?: number | null;
  myRsvp?: string | null;
  rsvpSummary?: { going?: number; interested?: number; notGoing?: number } | null;
  hostGroup?: { id: number; slug?: string; name: string } | null;
  groups?: Array<{ id: number; slug?: string; name: string }>;
}

export interface ThetaSearchItem {
  resultType: string;
  id: number;
  title?: string | null;
  excerpt?: string | null;
  slug?: string | null;
  privacyLevel?: string | null;
  memberCount?: number | null;
  permalink?: string | null;
  group?: { id?: number; name?: string; slug?: string } | null;
  author?: ThetaAuthor | null;
  startsAt?: string | null;
  location?: string | null;
  createdAt?: string | null;
}

export interface ThetaConversation {
  id: number;
  name?: string | null;
  isGroup?: boolean;
  state?: string;
  unreadCount?: number;
  lastMessageAt?: string | null;
  preview?: string | null;
  group?: { id?: number; name?: string } | null;
  participants?: Array<{ id?: number; name?: string | null }>;
  lastMessage?: {
    id?: number;
    bodyHtml?: string | null;
    bodyMarkdown?: string | null;
    author?: ThetaAuthor | null;
    createdAt?: string;
  } | null;
}

export interface ThetaMessage {
  id: number;
  conversationId?: number;
  author?: ThetaAuthor | null;
  isMine?: boolean;
  bodyHtml?: string | null;
  bodyMarkdown?: string | null;
  kind?: string;
  replyToMessageId?: number | null;
  createdAt?: string;
  publishedAt?: string;
}

export interface ThetaNotification {
  id: number;
  notificationType?: string;
  isRead?: boolean;
  text?: string | null;
  excerpt?: string | null;
  actor?: ThetaAuthor | null;
  group?: { id?: number; name?: string } | null;
  postId?: number | null;
  eventId?: number | null;
  href?: string | null;
  createdAt?: string;
}

export interface ThetaMe {
  id: number;
  name?: string | null;
  email?: string | null;
  admin?: boolean;
  moderator?: boolean;
  verified?: boolean;
}

export interface ThetaAuthSession {
  sessionId: number;
  token?: string;
  expiresAt: string;
  twoStepRequired: boolean;
  user: ThetaMe;
}

export interface ThetaClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** When true, never loads or sends user credentials (enforced in hosted public mode). */
  publicOnly?: boolean;
  /** Custom session loader (primarily for tests). */
  sessionLoader?: () => Promise<ThetaSessionRecord | undefined>;
  env?: NodeJS.ProcessEnv;
}

/** Strip HTML cleanly to readable plain text. */
export function thetaHtmlToText(html?: string | null, fallback?: string | null): string {
  const raw = (html ?? '').trim();
  if (!raw) return (fallback ?? '').trim();
  try {
    const normalized = raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '\n');
    const $ = cheerio.load(normalized);
    return $.text()
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch {
    return (fallback ?? raw.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  }
}

function validateRef(ref: string | number, label: string): string {
  const s = String(ref).trim();
  if (!s || !/^[a-zA-Z0-9_-]{1,120}$/.test(s)) {
    throw new Error(`Invalid Theta ${label}: "${s}"`);
  }
  return encodeURIComponent(s);
}

export class ThetaClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly publicOnly: boolean;
  private readonly sessionLoader: () => Promise<ThetaSessionRecord | undefined>;
  private readonly cache = new Map<string, { at: number; value: unknown }>();

  constructor(opts: ThetaClientOptions = {}) {
    const rawBase = (opts.baseUrl ?? opts.env?.THETA_API_ROOT ?? THETA_DEFAULT_BASE).replace(/\/+$/, '');
    // Validate base URL against Theta host pattern (unless custom localhost/mock in unit tests with injected fetchImpl)
    if (!opts.fetchImpl || rawBase === THETA_DEFAULT_BASE) {
      assertHttpsAllowedHost(rawBase, THETA_HOST_RE, 'Theta');
    } else if (!/^https?:\/\//i.test(rawBase)) {
      throw new Error('Invalid Theta base URL.');
    }
    this.baseUrl = rawBase;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.publicOnly = Boolean(opts.publicOnly);
    this.sessionLoader = opts.sessionLoader ?? (() => loadThetaSession(opts.env));
  }

  get origin(): string {
    return this.baseUrl;
  }

  private async getToken(required: boolean): Promise<string | undefined> {
    if (this.publicOnly) {
      if (required) throw new Error('Theta personal tools require local DK-MCP (`dk-mcp login theta`).');
      return undefined;
    }
    const rec = await this.sessionLoader();
    if (!rec?.token) {
      if (required) {
        throw new Error('Not logged in to Theta. Run `dk-mcp login theta` in your terminal to sign in locally.');
      }
      return undefined;
    }
    return rec.token;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    opts: {
      query?: Record<string, string | number | boolean | undefined>;
      body?: unknown;
      auth?: 'none' | 'optional' | 'required';
      tokenOverride?: string;
      cacheTtlMs?: number;
      idempotent?: boolean;
    } = {},
  ): Promise<T> {
    const authMode = opts.auth ?? 'optional';
    const token = opts.tokenOverride ?? (authMode === 'none' ? undefined : await this.getToken(authMode === 'required'));

    const url = new URL(`/api/v1${path}`, this.baseUrl);
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
      }
    }

    const canCache = method === 'GET' && !token && (opts.cacheTtlMs ?? 0) > 0;
    const cacheKey = url.href;
    if (canCache) {
      const hit = this.cache.get(cacheKey);
      if (hit && Date.now() - hit.at < (opts.cacheTtlMs ?? PUBLIC_CACHE_TTL_MS)) {
        return hit.value as T;
      }
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': `dk-mcp/${VERSION} (+https://dkmcp.dk)`,
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (method !== 'GET') {
      headers['X-Theta-Client'] = `dk-mcp/${VERSION}`;
      if (opts.idempotent) {
        headers['Idempotency-Key'] = randomUUID();
      }
    }
    let bodyText: string | undefined;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyText = JSON.stringify(opts.body);
    }

    const res = await this.fetchImpl(url.href, {
      method,
      headers,
      body: bodyText,
      signal: AbortSignal.timeout(DEFAULT_UPSTREAM_TIMEOUT_MS),
    });

    const text = await res.text();
    let parsed: unknown;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
    }

    if (!res.ok) {
      const errObj = (parsed as { error?: { code?: string; message?: string } } | undefined)?.error;
      const code = errObj?.code;
      const msg = errObj?.message || `Theta API error (${res.status})`;
      if (res.status === 401) {
        throw new ThetaApiError(
          `Theta session expired or invalid (${msg}). Run \`dk-mcp login theta\` to sign in again.`,
          res.status,
          code,
        );
      }
      throw new ThetaApiError(`${msg}${code ? ` [${code}]` : ''}`, res.status, code);
    }

    if (res.status !== 204 && parsed === undefined) {
      throw new ThetaApiError(
        `Theta API returned unexpected non-JSON response (${res.status}).`,
        res.status,
        'INVALID_JSON',
      );
    }

    if (canCache) {
      setBoundedCache(this.cache, cacheKey, { at: Date.now(), value: parsed }, PUBLIC_CACHE_MAX);
    }
    return parsed as T;
  }

  private requireData<T>(res: { data?: T } | undefined, label: string): T {
    if (!res || typeof res !== 'object' || res.data === undefined || res.data === null || typeof res.data !== 'object') {
      throw new ThetaApiError(`Theta API returned unexpected empty ${label} payload.`, 502, 'INVALID_RESPONSE');
    }
    return res.data;
  }

  // ---- Public (and optionally authenticated) reads ----

  async search(opts: {
    q: string;
    types?: string;
    inGroup?: number;
    limit?: number;
  }): Promise<ThetaSearchItem[]> {
    const res = await this.request<{ data?: ThetaSearchItem[] }>('GET', '/search', {
      query: {
        q: opts.q,
        types: opts.types,
        inGroup: opts.inGroup,
        limit: opts.limit ?? 15,
      },
      auth: 'optional',
      cacheTtlMs: PUBLIC_CACHE_TTL_MS,
    });
    return Array.isArray(res?.data) ? res.data : [];
  }

  async groups(opts: {
    q?: string;
    sort?: 'recent_activity' | 'largest' | 'newest' | 'favourite' | 'personal' | 'recommended';
    member?: 'me' | 'invited' | 'following';
    location?: string;
    publicOnly?: boolean;
    limit?: number;
  } = {}): Promise<ThetaGroupSummary[]> {
    const res = await this.request<{ data?: ThetaGroupSummary[] }>('GET', '/groups', {
      query: {
        q: opts.q,
        sort: opts.sort,
        member: opts.member,
        location: opts.location,
        public: opts.publicOnly ? 'true' : undefined,
        limit: opts.limit ?? 20,
      },
      auth: opts.member ? 'required' : 'optional',
      cacheTtlMs: opts.member ? 0 : PUBLIC_CACHE_TTL_MS,
    });
    return Array.isArray(res?.data) ? res.data : [];
  }

  async groupsNear(opts: {
    lat: number;
    lng: number;
    publicOnly?: boolean;
  }): Promise<{ near: Array<{ group: ThetaGroupSummary; distanceM?: number }>; inYourArea: ThetaGroupSummary[] }> {
    const res = await this.request<{
      data?: {
        near?: Array<{ group?: ThetaGroupSummary; distanceM?: number } & Partial<ThetaGroupSummary>>;
        inYourArea?: ThetaGroupSummary[];
      };
    }>('GET', '/groups/near', {
      query: {
        lat: opts.lat,
        lng: opts.lng,
        public: opts.publicOnly ? 'true' : undefined,
      },
      auth: 'optional',
      cacheTtlMs: PUBLIC_CACHE_TTL_MS,
    });
    const nearRaw = Array.isArray(res?.data?.near) ? res.data.near : [];
    const near: Array<{ group: ThetaGroupSummary; distanceM?: number }> = [];
    for (const item of nearRaw) {
      const g = item.group ?? (item.id && item.name ? (item as ThetaGroupSummary) : undefined);
      if (g) {
        near.push(item.distanceM !== undefined ? { group: g, distanceM: item.distanceM } : { group: g });
      }
    }
    return { near, inYourArea: Array.isArray(res?.data?.inYourArea) ? res.data.inYourArea : [] };
  }

  async groupCount(): Promise<{ total: number; withoutLocation: number }> {
    const res = await this.request<{ data?: { total?: number; withoutLocation?: number } }>('GET', '/group-count', {
      auth: 'none',
      cacheTtlMs: PUBLIC_CACHE_TTL_MS,
    });
    return {
      total: res?.data?.total ?? 0,
      withoutLocation: res?.data?.withoutLocation ?? 0,
    };
  }

  async group(ref: string | number): Promise<ThetaGroupSummary> {
    const res = await this.request<{ data?: ThetaGroupSummary }>('GET', `/groups/${validateRef(ref, 'group ref')}`, {
      auth: 'optional',
      cacheTtlMs: PUBLIC_CACHE_TTL_MS,
    });
    return this.requireData(res, 'group');
  }

  async groupPosts(ref: string | number, limit = 15): Promise<ThetaPost[]> {
    const res = await this.request<{ data?: ThetaPost[] }>('GET', `/groups/${validateRef(ref, 'group ref')}/posts`, {
      query: { limit },
      auth: 'optional',
      cacheTtlMs: PUBLIC_CACHE_TTL_MS,
    });
    return Array.isArray(res?.data) ? res.data : [];
  }

  async post(id: number | string): Promise<ThetaPost> {
    const res = await this.request<{ data?: ThetaPost }>('GET', `/posts/${validateRef(id, 'post id')}`, {
      auth: 'optional',
      cacheTtlMs: PUBLIC_CACHE_TTL_MS,
    });
    return this.requireData(res, 'post');
  }

  async postComments(id: number | string, limit = 25): Promise<ThetaComment[]> {
    const res = await this.request<{ data?: ThetaComment[] }>('GET', `/posts/${validateRef(id, 'post id')}/comments`, {
      query: { limit },
      auth: 'optional',
      cacheTtlMs: PUBLIC_CACHE_TTL_MS,
    });
    return Array.isArray(res?.data) ? res.data : [];
  }

  async events(opts: {
    group?: string;
    from?: string;
    to?: string;
    past?: boolean;
    attendingMe?: boolean;
    limit?: number;
  } = {}): Promise<ThetaEvent[]> {
    const res = await this.request<{ data?: ThetaEvent[] }>('GET', '/events', {
      query: {
        group: opts.group,
        from: opts.from,
        to: opts.to,
        past: opts.past !== undefined ? String(opts.past) : undefined,
        attending: opts.attendingMe ? 'me' : undefined,
        limit: opts.limit ?? 15,
      },
      auth: opts.attendingMe ? 'required' : 'optional',
      cacheTtlMs: opts.attendingMe ? 0 : PUBLIC_CACHE_TTL_MS,
    });
    return Array.isArray(res?.data) ? res.data : [];
  }

  async event(id: number | string): Promise<ThetaEvent> {
    const res = await this.request<{ data?: ThetaEvent }>('GET', `/events/${validateRef(id, 'event id')}`, {
      auth: 'optional',
      cacheTtlMs: PUBLIC_CACHE_TTL_MS,
    });
    return this.requireData(res, 'event');
  }

  async thetaNews(limit = 5): Promise<Array<ThetaPost & { thetaNews?: { headline?: string; publishAt?: string } }>> {
    const res = await this.request<{
      data?: Array<ThetaPost & { thetaNews?: { headline?: string; publishAt?: string } }>;
    }>('GET', '/theta-news', {
      query: { limit },
      auth: 'none',
      cacheTtlMs: PUBLIC_CACHE_TTL_MS,
    });
    return Array.isArray(res?.data) ? res.data : [];
  }

  // ---- Authenticated personal reads ----

  async me(tokenOverride?: string): Promise<ThetaMe> {
    const res = await this.request<{ data?: ThetaMe }>('GET', '/me', {
      auth: 'required',
      tokenOverride,
    });
    return this.requireData(res, 'me');
  }

  async feed(opts: { sort?: 'newest' | 'recent_comments' | 'popular'; limit?: number } = {}): Promise<ThetaPost[]> {
    const res = await this.request<{ data?: ThetaPost[] }>('GET', '/feed', {
      query: { sort: opts.sort ?? 'newest', limit: opts.limit ?? 15 },
      auth: 'required',
    });
    return Array.isArray(res?.data) ? res.data : [];
  }

  async bookmarks(limit = 20): Promise<ThetaPost[]> {
    const res = await this.request<{ data?: ThetaPost[] }>('GET', '/me/bookmarks', {
      query: { limit },
      auth: 'required',
    });
    return Array.isArray(res?.data) ? res.data : [];
  }

  async conversations(opts: { state?: 'accepted' | 'pending'; unreadOnly?: boolean; q?: string; limit?: number } = {}): Promise<ThetaConversation[]> {
    const res = await this.request<{ data?: ThetaConversation[] }>('GET', '/conversations', {
      query: {
        state: opts.state,
        unreadOnly: opts.unreadOnly ? 'true' : undefined,
        q: opts.q,
        limit: opts.limit ?? 20,
      },
      auth: 'required',
    });
    return Array.isArray(res?.data) ? res.data : [];
  }

  async conversationMessages(conversationId: number | string, limit = 25): Promise<ThetaMessage[]> {
    const res = await this.request<{ data?: ThetaMessage[] }>(
      'GET',
      `/conversations/${validateRef(conversationId, 'conversation id')}/messages`,
      { query: { limit }, auth: 'required' },
    );
    return Array.isArray(res?.data) ? res.data : [];
  }

  async notifications(opts: { unreadOnly?: boolean; limit?: number } = {}): Promise<ThetaNotification[]> {
    const res = await this.request<{ data?: ThetaNotification[] }>('GET', '/notifications', {
      query: {
        unreadOnly: opts.unreadOnly ? 'true' : undefined,
        limit: opts.limit ?? 20,
      },
      auth: 'required',
    });
    return Array.isArray(res?.data) ? res.data : [];
  }

  // ---- Authenticated personal writes ----

  async createPost(ref: string | number, bodyMarkdown: string, opts: { title?: string } = {}): Promise<ThetaPost> {
    const body: Record<string, unknown> = { bodyMarkdown };
    if (opts.title?.trim()) body.title = opts.title.trim();
    const res = await this.request<{ data?: ThetaPost }>('POST', `/groups/${validateRef(ref, 'group ref')}/posts`, {
      body,
      auth: 'required',
      idempotent: true,
    });
    return this.requireData(res, 'created post');
  }

  async createComment(postId: number | string, bodyMarkdown: string): Promise<ThetaComment> {
    const res = await this.request<{ data?: ThetaComment }>('POST', `/posts/${validateRef(postId, 'post id')}/comments`, {
      body: { bodyMarkdown },
      auth: 'required',
      idempotent: true,
    });
    return this.requireData(res, 'created comment');
  }

  async setReaction(postId: number | string, emoji: string): Promise<void> {
    await this.request('PUT', `/posts/${validateRef(postId, 'post id')}/reaction`, {
      body: { emoji },
      auth: 'required',
    });
  }

  async removeReaction(postId: number | string, emoji?: string): Promise<void> {
    await this.request('DELETE', `/posts/${validateRef(postId, 'post id')}/reaction`, {
      query: emoji ? { emoji } : undefined,
      auth: 'required',
    });
  }

  async sendMessage(
    conversationId: number | string,
    bodyMarkdown: string,
    replyToMessageId?: number,
  ): Promise<ThetaMessage> {
    const body: Record<string, unknown> = { bodyMarkdown };
    if (replyToMessageId !== undefined) body.replyToMessageId = replyToMessageId;
    const res = await this.request<{ data?: ThetaMessage }>(
      'POST',
      `/conversations/${validateRef(conversationId, 'conversation id')}/messages`,
      { body, auth: 'required', idempotent: true },
    );
    return this.requireData(res, 'sent message');
  }

  async setRsvp(eventId: number | string, status: 'going' | 'interested' | 'not_going', joinGroup?: boolean): Promise<void> {
    const body: Record<string, unknown> = { status };
    if (joinGroup !== undefined) body.joinGroup = joinGroup;
    await this.request('PUT', `/events/${validateRef(eventId, 'event id')}/rsvp`, {
      body,
      auth: 'required',
    });
  }

  async joinGroup(ref: string | number, applicationAnswers?: Record<string, string>): Promise<void> {
    await this.request('PUT', `/groups/${validateRef(ref, 'group ref')}/membership`, {
      body: applicationAnswers ? { applicationAnswers } : {},
      auth: 'required',
    });
  }

  async leaveGroup(ref: string | number): Promise<void> {
    await this.request('DELETE', `/groups/${validateRef(ref, 'group ref')}/membership`, {
      auth: 'required',
    });
  }

  // ---- Authentication (used by `dk-mcp login theta` / `logout theta`) ----

  async requestLoginCode(email: string): Promise<void> {
    await this.request('POST', '/login-codes', {
      body: { email: email.trim(), client: 'app' },
      auth: 'none',
    });
  }

  async redeemLoginCode(email: string, code: string): Promise<ThetaAuthSession> {
    const res = await this.request<{ data?: ThetaAuthSession }>('POST', '/login-codes/redeem', {
      body: { email: email.trim(), code: code.trim() },
      auth: 'none',
    });
    return this.requireData(res, 'login session');
  }

  async loginWithPassword(login: string, password: string): Promise<ThetaAuthSession> {
    const res = await this.request<{ data?: ThetaAuthSession }>('POST', '/sessions', {
      body: { login: login.trim(), password },
      auth: 'none',
    });
    return this.requireData(res, 'login session');
  }

  async verifyTwoStep(
    token: string,
    method: 'totp' | 'recoveryCode',
    code: string,
  ): Promise<ThetaAuthSession> {
    const res = await this.request<{ data?: ThetaAuthSession }>('POST', '/two-step/verify', {
      body: { method, code: code.trim() },
      tokenOverride: token,
    });
    return this.requireData(res, 'two-step session');
  }

  async logoutSession(): Promise<void> {
    const token = await this.getToken(false);
    if (!token) return;
    await this.request('DELETE', '/sessions/current', { tokenOverride: token }).catch(() => {});
  }
}
