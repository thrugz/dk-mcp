/**
 * First-party, cookie-free M.A.N.O. web & server analytics proxy (/a.js, /a/track).
 *
 * Uses a scoped spoke bearer token (`MANO_ANALYTICS_TOKEN`, scope `analytics:write`)
 * kept strictly server-side so browsers only talk to dkmcp.dk (ad-blocker resilient,
 * zero third-party script hosts, zero cookies, GPC/DNT honoured, fail-safe 202).
 */

import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readTextBounded } from './core/http-guard.js';

export interface ManoAnalyticsConfig {
  hubUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
}

export interface ManoAnalyticsProxy {
  readonly enabled: boolean;
  serveScript(req: IncomingMessage, res: ServerResponse): Promise<void>;
  handleTrack(req: IncomingMessage, res: ServerResponse, clientIp: string | null): Promise<void>;
  trackServerEvent(input: {
    name: string;
    path?: string | null;
    props?: Record<string, string | number | boolean | null>;
    visitorKey?: string | null;
  }): void;
  getDroppedServerEvents(): number;
}

const MAX_PROXY_BODY_BYTES = 16 * 1024;
const MAX_SCRIPT_BYTES = 64 * 1024;
const SCRIPT_CACHE_TTL_MS = 3_600_000;
const FORWARD_TIMEOUT_MS = 2_000;
const SCRIPT_TIMEOUT_MS = 3_000;
const MAX_INFLIGHT_SERVER_EVENTS = 16;
const EVENT_NAME_RE = /^[a-z][a-z0-9_.:-]{0,63}$/;
const FORBIDDEN_PROP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeProps(raw: unknown): Record<string, string | number | boolean | null> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, string | number | boolean | null> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 12) break;
    const key = k.trim().slice(0, 48);
    if (!key || FORBIDDEN_PROP_KEYS.has(key)) continue;
    if (typeof v === 'string') {
      out[key] = v.slice(0, 120);
      count += 1;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      out[key] = v;
      count += 1;
    } else if (typeof v === 'boolean' || v === null) {
      out[key] = v;
      count += 1;
    }
  }
  return count > 0 ? out : null;
}

function sanitizeVitals(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const allowed = ['lcp', 'inp', 'cls', 'fcp', 'ttfb'] as const;
  const out: Record<string, number> = {};
  let count = 0;
  for (const k of allowed) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 600_000) {
      out[k] = v;
      count += 1;
    }
  }
  return count > 0 ? out : null;
}

function hashVisitorKey(raw: string): string {
  return `sha256:${createHash('sha256').update(raw.trim().toLowerCase(), 'utf8').digest('hex')}`;
}

function readSmallBody(req: IncomingMessage, maxBytes: number): Promise<string | null> {
  const declared = Number(req.headers['content-length'] ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let bytes = 0;
    const chunks: Buffer[] = [];
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      bytes += buf.length;
      if (bytes > maxBytes) {
        finish(null);
        req.resume();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => finish(Buffer.concat(chunks).toString('utf8')));
    req.once('close', () => finish(null));
    req.on('error', () => finish(null));
  });
}

function isAllowedHubUrl(url: string): boolean {
  return url.startsWith('https://') || /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(url);
}

/** Builds the first-party analytics proxy from env (`MANO_HUB_URL` + `MANO_ANALYTICS_TOKEN`), or null when disabled. */
export function createManoAnalyticsFromEnv(env: NodeJS.ProcessEnv = process.env): ManoAnalyticsProxy | null {
  if (env.NODE_ENV === 'test') return null;
  const toggle = env.DK_MANO_ANALYTICS_ENABLED?.trim().toLowerCase();
  if (toggle === 'false' || toggle === '0') return null;
  const hubUrl = (env.MANO_HUB_URL?.trim() || '').replace(/\/+$/, '');
  const token = env.MANO_ANALYTICS_TOKEN?.trim() || '';
  if (!hubUrl || !token || !isAllowedHubUrl(hubUrl)) return null;
  return createManoAnalyticsProxy({ hubUrl, token });
}

export function createManoAnalyticsProxy(config?: ManoAnalyticsConfig | null): ManoAnalyticsProxy {
  const hubUrl = (config?.hubUrl?.trim() || '').replace(/\/+$/, '');
  const token = config?.token?.trim() || '';
  const enabled = Boolean(hubUrl && token && isAllowedHubUrl(hubUrl));
  const fetchImpl = config?.fetchImpl ?? fetch;

  let cachedScript: { body: string; at: number } | null = null;
  let inflightScript: Promise<void> | null = null;
  let inflightServerEvents = 0;
  let droppedServerEvents = 0;

  async function serveScript(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const isHead = (req.method ?? 'GET').toUpperCase() === 'HEAD';
    if (!enabled) {
      if (!res.headersSent && !res.writableEnded) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end();
      }
      return;
    }
    const now = Date.now();
    if (!cachedScript || now - cachedScript.at > SCRIPT_CACHE_TTL_MS) {
      if (!inflightScript) {
        inflightScript = (async () => {
          try {
            const upstream = await fetchImpl(`${hubUrl}/v1/a.js`, {
              signal: AbortSignal.timeout(SCRIPT_TIMEOUT_MS),
            });
            if (upstream.ok) {
              const text = await readTextBounded(upstream, MAX_SCRIPT_BYTES, 'analytics script');
              if (text.length > 0 && text.length <= MAX_SCRIPT_BYTES) {
                cachedScript = { body: text, at: Date.now() };
              }
            } else {
              await upstream.body?.cancel().catch(() => undefined);
            }
          } catch {
            // Keep serving stale cached script if Hub is restarting
          }
        })().finally(() => {
          inflightScript = null;
        });
      }
      await inflightScript;
    }
    if (res.headersSent || res.writableEnded || res.destroyed) return;
    if (!cachedScript) {
      res.writeHead(503, {
        'content-type': 'application/javascript; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(isHead ? undefined : '/* analytics unavailable */');
      return;
    }
    res.writeHead(200, {
      'content-type': 'application/javascript; charset=utf-8',
      'cache-control': 'public, max-age=3600',
      'x-content-type-options': 'nosniff',
    });
    res.end(isHead ? undefined : cachedScript.body);
  }

  async function handleTrack(
    req: IncomingMessage,
    res: ServerResponse,
    clientIp: string | null,
  ): Promise<void> {
    const done = () => {
      if (!res.headersSent && !res.writableEnded && !res.destroyed) {
        res.writeHead(202, { 'cache-control': 'no-store' });
        res.end();
      }
    };
    if (!enabled) {
      done();
      return;
    }
    if (req.headers['sec-gpc'] === '1' || req.headers['dnt'] === '1') {
      done();
      return;
    }
    const raw = await readSmallBody(req, MAX_PROXY_BODY_BYTES);
    if (!raw) {
      done();
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      done();
      return;
    }

    const list = Array.isArray((body as { events?: unknown })?.events)
      ? ((body as { events: unknown[] }).events)
      : [body];

    const events: Array<Record<string, unknown>> = [];
    for (const item of list.slice(0, 20)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      if (rec.type === 'pageview') {
        events.push({
          type: 'pageview',
          name: null,
          url: typeof rec.url === 'string' ? rec.url.slice(0, 2048) : null,
          referrer: typeof rec.referrer === 'string' ? rec.referrer.slice(0, 2048) : null,
          props: sanitizeProps(rec.props),
        });
      } else if (rec.type === 'event') {
        const name = typeof rec.name === 'string' ? rec.name.trim().toLowerCase() : '';
        if (!EVENT_NAME_RE.test(name)) continue;
        events.push({
          type: 'event',
          name,
          url: typeof rec.url === 'string' ? rec.url.slice(0, 2048) : null,
          referrer: typeof rec.referrer === 'string' ? rec.referrer.slice(0, 2048) : null,
          props: sanitizeProps(rec.props),
        });
      } else if (rec.type === 'vitals') {
        const vitals = sanitizeVitals(rec.vitals);
        if (!vitals) continue;
        events.push({
          type: 'vitals',
          url: typeof rec.url === 'string' ? rec.url.slice(0, 2048) : null,
          vitals,
        });
      }
    }

    if (events.length === 0) {
      done();
      return;
    }

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    };
    if (clientIp && clientIp !== 'unknown') headers['x-mano-client-ip'] = clientIp;
    const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
    if (ua) headers['x-mano-client-ua'] = ua.slice(0, 512);

    try {
      const upstream = await fetchImpl(`${hubUrl}/v1/track`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ events }),
        signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      });
      await upstream.body?.cancel().catch(() => undefined);
    } catch {
      // Fail-safe: analytics must never break the application
    }
    done();
  }

  function trackServerEvent(input: {
    name: string;
    path?: string | null;
    props?: Record<string, string | number | boolean | null>;
    visitorKey?: string | null;
  }): void {
    if (!enabled) return;
    const name = input.name.trim().toLowerCase();
    if (!EVENT_NAME_RE.test(name)) return;
    if (inflightServerEvents >= MAX_INFLIGHT_SERVER_EVENTS) {
      droppedServerEvents += 1;
      return;
    }
    const path = typeof input.path === 'string' ? input.path.split('?')[0]!.slice(0, 512) : null;
    const payload = {
      events: [
        {
          type: 'event',
          name,
          path,
          props: sanitizeProps(input.props ?? null) ?? {},
          visitorKey: input.visitorKey ? hashVisitorKey(input.visitorKey) : null,
          at: new Date().toISOString(),
        },
      ],
    };
    inflightServerEvents += 1;
    void fetchImpl(`${hubUrl}/v1/track`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    })
      .then((upstream) => upstream.body?.cancel().catch(() => undefined))
      .catch(() => {
        // Fail-safe: analytics must never surface errors to users
        droppedServerEvents += 1;
      })
      .finally(() => {
        inflightServerEvents = Math.max(0, inflightServerEvents - 1);
      });
  }

  return {
    enabled,
    serveScript,
    handleTrack,
    trackServerEvent,
    getDroppedServerEvents: () => droppedServerEvents,
  };
}
