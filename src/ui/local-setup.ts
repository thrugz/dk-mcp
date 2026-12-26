/**
 * Authentic Skarnlabs-branded local setup & bank connection UI (`dk-mcp ui`).
 * Runs strictly on 127.0.0.1 (loopback only — never exposed to the network).
 *
 * Security hardening:
 *   - Strict loopback Host header validation (blocks DNS rebinding).
 *   - Per-boot 256-bit CSRF token + Origin/Sec-Fetch-Site + JSON Content-Type checks on all POST routes.
 *   - Mandatory OAuth state verification with 15-minute TTL on `/callback/enablebanking`.
 *   - Escaped HTML + DOM builders + SHA-256 CSP (no `unsafe-inline` scripts).
 *   - Bounded JSON body reader (64 KB) + Slowloris timeouts.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer as createHttpServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ALL_SERVICES, DEFAULT_SERVICES, PERSONAL_SERVICES, PUBLIC_BUNDLES, ServiceName, parseEnabledServices } from '../core/config.js';
import { escapeHtml, safeJsonForScript, sha256CspHash } from '../core/http-guard.js';
import { EnableBankingClient, maskIban } from '../modules/bank/client.js';
import { loadBankVault, saveBankVault } from '../modules/bank/store.js';
import { loadRecord as loadAulaRecord } from '../modules/aula/store/tokens.js';
import { loadSession as loadDbaSession } from '../modules/dba/store/session.js';
import { getFbProfileInfo } from '../modules/facebook/browser.js';
import { loadOaseVault } from '../modules/oase/store.js';
import { loadThetaSession } from '../modules/theta/store.js';
import { isTraderaConfigured } from '../modules/tradera/client.js';
import { buildServerEntry, claudeDesktopConfigPath, mergeDesktopConfig } from '../setup.js';
import { readIfExists, writeFileAtomic } from '../modules/dba/store/files.js';
import { PUBLIC_TOOL_TO_MODULE } from '../stats.js';
import { VERSION } from '../version.js';
import {
  DK_FONT_ROUTES,
  SKARNLABS_HEAD_ASSETS,
  SKARNLABS_LOGO_SVG,
  SKARNLABS_SHARDS_CSS,
  SKARNLABS_SHARDS_HTML,
  SKARNLABS_SHARDS_SCRIPT,
} from './brand.js';
import { DK_ICON_ROUTES } from './flag-icon.js';
import { detectLang, type UiLang } from './i18n.js';

interface PendingAuth {
  bankName: string;
  country: string;
  createdAt: number;
}

const MAX_LOCAL_BODY_BYTES = 64 * 1024;
const PENDING_AUTH_TTL_MS = 15 * 60_000;
const MAX_PENDING_AUTH = 50;

const LOCAL_COPY: Record<
  UiLang,
  {
    title: string;
    brandLabel: string;
    badge: string;
    h1: string;
    lead: string;
    sec1H2: string;
    sec1Sub: string;
    loading: string;
    ready: string;
    setup: string;
    sec2H2: string;
    sec2SubHtml: string;
    copyRedirect: string;
    appIdLabel: string;
    pemLabel: string;
    saveVerify: string;
    loadBanks: string;
    chooseBank: string;
    connectMitid: string;
    connectedBanksLabel: string;
    accountsWord: string;
    sec3H2: string;
    sec3SubHtml: string;
    presetAllCompact: string;
    presetPersonal: string;
    presetEveryday: string;
    presetShopping: string;
    presetHome: string;
    presetNature: string;
    presetLegal: string;
    presetCivic: string;
    presetClear: string;
    compactToggleLabel: string;
    meterModsWord: string;
    meterToolsWord: string;
    meterRouterWord: string;
    meterLean: string;
    meterGood: string;
    meterHeavy: string;
    writeToggleLabel: string;
    saveDesktop: string;
    copyMcpJson: string;
    copiedMcpJson: string;
    noServicesSelected: string;
    verifiedPrefix: string;
    verifiedSuffix: string;
    verifyFailed: string;
    authFailed: string;
    desktopSavedPrefix: string;
    desktopSavedSuffix: string;
    desktopFailed: string;
  }
> = {
  en: {
    title: 'DK-MCP Setup · Skarnlabs',
    brandLabel: 'Skarnlabs · DK-MCP Local Setup',
    badge: `127.0.0.1 Only · Encrypted Locally · v${VERSION}`,
    h1: 'Control your Danish AI tools.',
    lead: 'Everything here stays on your own computer. Bank credentials and sessions are encrypted with AES-256-GCM (Keychain on macOS) and never leave your device.',
    sec1H2: '01 / Service Status',
    sec1Sub: `Live overview of all ${ALL_SERVICES.length} DK-MCP modules on this machine.`,
    loading: 'Loading…',
    ready: 'Ready',
    setup: 'Setup',
    sec2H2: '02 / Connect Your Bank (Enable Banking PSD2 · Read-Only)',
    sec2SubHtml:
      'Zero payment tools. Zero stored transactions. Create a free personal app at <a href="https://enablebanking.com/cp/applications" target="_blank" rel="noopener noreferrer">enablebanking.com/cp/applications</a> using this redirect URL:',
    copyRedirect: 'Copy redirect URL',
    appIdLabel: 'Enable Banking Application ID',
    pemLabel: 'Private Key (.pem)',
    saveVerify: 'Save & Verify Credentials',
    loadBanks: 'Load Danish Banks',
    chooseBank: 'Choose your bank (Denmark)',
    connectMitid: 'Connect with MitID →',
    connectedBanksLabel: 'Connected banks:',
    accountsWord: 'accounts',
    sec3H2: '03 / Pick Modules & Connect Your AI Client',
    sec3SubHtml:
      'Tick only the modules you want (or enable Compact 2-tool mode), then save directly to <code>claude_desktop_config.json</code> or copy the local stdio MCP JSON.',
    presetAllCompact: `All ${DEFAULT_SERVICES.length} (Compact · 2 tools)`,
    presetPersonal: 'Personal only',
    presetEveryday: 'Everyday',
    presetShopping: 'Shopping',
    presetHome: 'Home',
    presetNature: 'Nature',
    presetLegal: 'Legal',
    presetCivic: 'Civic',
    presetClear: 'Clear',
    compactToggleLabel:
      'Compact 2-tool router mode (DK_MODE=compact — ~430 tokens upfront, reaches every enabled module on demand)',
    meterModsWord: 'modules',
    meterToolsWord: 'tools',
    meterRouterWord: 'router tools',
    meterLean: 'Lean ✓',
    meterGood: 'Good',
    meterHeavy: 'Heavy — try Compact',
    writeToggleLabel:
      'Enable write tools (DBA, Theta, Oase, Holdsport, Aula, Nemlig — always preview & confirm first)',
    saveDesktop: 'Save to Claude Desktop',
    copyMcpJson: 'Copy MCP JSON',
    copiedMcpJson: 'Copied local MCP JSON — paste into your AI client config.',
    noServicesSelected: 'Select at least one module first.',
    verifiedPrefix: 'Verified! Connected to Enable Banking (',
    verifiedSuffix: ' Danish banks available).',
    verifyFailed: 'Verification failed.',
    authFailed: 'Could not start bank authorization.',
    desktopSavedPrefix: 'Saved to ',
    desktopSavedSuffix: '. Restart Claude Desktop to activate.',
    desktopFailed: 'Failed to update config.',
  },
  da: {
    title: 'DK-MCP Opsætning · Skarnlabs',
    brandLabel: 'Skarnlabs · DK-MCP Lokal Opsætning',
    badge: `Kun 127.0.0.1 · Krypteret lokalt · v${VERSION}`,
    h1: 'Styr dine danske AI-værktøjer.',
    lead: 'Alt her forbliver på din egen computer. Banknøgler og sessioner krypteres med AES-256-GCM (Nøglering på macOS) og forlader aldrig din enhed.',
    sec1H2: '01 / Tjenestestatus',
    sec1Sub: `Live overblik over alle ${ALL_SERVICES.length} DK-MCP-moduler på denne maskine.`,
    loading: 'Indlæser…',
    ready: 'Klar',
    setup: 'Opsætning',
    sec2H2: '02 / Forbind din bank (Enable Banking PSD2 · Læseadgang)',
    sec2SubHtml:
      'Ingen betalingsværktøjer. Ingen gemte transaktioner. Opret en gratis personlig app på <a href="https://enablebanking.com/cp/applications" target="_blank" rel="noopener noreferrer">enablebanking.com/cp/applications</a> med denne redirect-URL:',
    copyRedirect: 'Kopiér redirect-URL',
    appIdLabel: 'Enable Banking Application ID',
    pemLabel: 'Privat nøgle (.pem)',
    saveVerify: 'Gem & verificér nøgler',
    loadBanks: 'Hent danske banker',
    chooseBank: 'Vælg din bank (Danmark)',
    connectMitid: 'Forbind med MitID →',
    connectedBanksLabel: 'Forbundne banker:',
    accountsWord: 'konti',
    sec3H2: '03 / Vælg moduler & forbind din AI-klient',
    sec3SubHtml:
      'Vælg kun de moduler du bruger (eller slå Kompakt 2-værktøjs tilstand til), og gem direkte i <code>claude_desktop_config.json</code> eller kopiér lokal stdio MCP JSON.',
    presetAllCompact: `Alle ${DEFAULT_SERVICES.length} (Kompakt · 2 værktøjer)`,
    presetPersonal: 'Kun personlige',
    presetEveryday: 'Hverdag',
    presetShopping: 'Indkøb',
    presetHome: 'Bolig',
    presetNature: 'Natur',
    presetLegal: 'Jura',
    presetCivic: 'Samfund',
    presetClear: 'Ryd',
    compactToggleLabel:
      'Kompakt 2-værktøjs router-tilstand (DK_MODE=compact — ~430 tokens, når alle valgte moduler ved behov)',
    meterModsWord: 'moduler',
    meterToolsWord: 'værktøjer',
    meterRouterWord: 'router-værktøjer',
    meterLean: 'Let ✓',
    meterGood: 'Fin',
    meterHeavy: 'Tung — prøv Kompakt',
    writeToggleLabel:
      'Aktivér skriveværktøjer (DBA, Theta, Oase, Holdsport, Aula, Nemlig — altid forhåndsvisning & godkendelse først)',
    saveDesktop: 'Gem til Claude Desktop',
    copyMcpJson: 'Kopiér MCP JSON',
    copiedMcpJson: 'Lokal MCP JSON kopieret — indsæt i din AI-klients konfiguration.',
    noServicesSelected: 'Vælg mindst ét modul først.',
    verifiedPrefix: 'Verificeret! Forbundet til Enable Banking (',
    verifiedSuffix: ' danske banker tilgængelige).',
    verifyFailed: 'Verificering fejlede.',
    authFailed: 'Kunne ikke starte bankgodkendelse.',
    desktopSavedPrefix: 'Gemt i ',
    desktopSavedSuffix: '. Genstart Claude Desktop for at aktivere.',
    desktopFailed: 'Kunne ikke opdatere konfigurationen.',
  },
};

class LocalBodyError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const cl = req.headers['content-length'];
  if (typeof cl === 'string' && cl.trim()) {
    const declared = Number(cl);
    if (Number.isFinite(declared) && declared > MAX_LOCAL_BODY_BYTES) {
      throw new LocalBodyError('Request body too large.', 413);
    }
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    total += buf.length;
    if (total > MAX_LOCAL_BODY_BYTES) {
      throw new LocalBodyError('Request body too large.', 413);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new LocalBodyError('Invalid JSON payload.', 400);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new LocalBodyError('JSON body must be an object.', 400);
  }
  return parsed as Record<string, unknown>;
}

function setLocalSecurityHeaders(res: ServerResponse, kind: 'html' | 'api', scriptHash?: string): void {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('cross-origin-opener-policy', 'same-origin');
  res.setHeader('cross-origin-resource-policy', 'same-origin');
  if (kind === 'html') {
    const csp = [
      "default-src 'none'",
      scriptHash ? `script-src ${scriptHash}` : "script-src 'none'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      "img-src 'self' data:",
      "connect-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
      "object-src 'none'",
    ].join('; ');
    res.setHeader('content-security-policy', csp);
  } else {
    res.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('cache-control', 'no-store');
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  setLocalSecurityHeaders(res, 'api');
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function isAllowedLocalHost(hostHeader: string | undefined, expectedPort: number): boolean {
  if (!hostHeader) return false;
  const m = /^(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/i.exec(hostHeader.trim());
  if (!m) return false;
  const port = Number(m[2]);
  if (expectedPort > 0 && port !== expectedPort) return false;
  return port > 0 && port <= 65535;
}

function isAllowedLocalOrigin(originHeader: string | undefined, expectedPort: number): boolean {
  if (!originHeader) return true;
  try {
    const u = new URL(originHeader.trim());
    if (u.protocol !== 'http:') return false;
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost' && u.hostname !== '[::1]') return false;
    const p = Number(u.port || '80');
    return expectedPort > 0 ? p === expectedPort : p > 0 && p <= 65535;
  } catch {
    return false;
  }
}

function timingSafeMatches(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function verifyMutationRequest(req: IncomingMessage, csrfToken: string, expectedPort: number): { ok: true } | { ok: false; status: number; error: string } {
  const contentType = (req.headers['content-type'] ?? '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return { ok: false, status: 415, error: 'Expected application/json content-type.' };
  }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (!isAllowedLocalOrigin(origin, expectedPort)) {
    return { ok: false, status: 403, error: 'Forbidden cross-origin request.' };
  }
  const fetchSite = typeof req.headers['sec-fetch-site'] === 'string' ? req.headers['sec-fetch-site'].toLowerCase() : '';
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return { ok: false, status: 403, error: 'Forbidden cross-site request.' };
  }
  const providedToken = typeof req.headers['x-dk-csrf-token'] === 'string' ? req.headers['x-dk-csrf-token'].trim() : '';
  if (!providedToken || !timingSafeMatches(csrfToken, providedToken)) {
    return { ok: false, status: 403, error: 'Invalid or missing CSRF token. Reload the setup page and try again.' };
  }
  return { ok: true };
}

function renderLocalUiPage(port: number, csrfToken: string, lang: UiLang = 'en'): { html: string; scriptHash: string } {
  const callbackUrl = `http://127.0.0.1:${port}/callback/enablebanking`;
  const c = LOCAL_COPY[lang];
  const htmlHeadAndBody = `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${SKARNLABS_HEAD_ASSETS}
  <title>${escapeHtml(c.title)}</title>
  <style>
    :root {
      --font-sans: "Schibsted Grotesk", "Helvetica Neue", Arial, sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace;
      --bg: #f6f6f2;
      --surface: #ffffff;
      --line: #dfdfd8;
      --muted: #5a5a56;
      --sig: #EAFF00;
      --ink: #0a0a0a;
      --ink-card: #111112;
      --on-dark: #f4f4ee;
      --ch: 11px;
      --ch-sm: 7px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: var(--font-sans);
      -webkit-font-smoothing: antialiased;
      line-height: 1.55;
    }
    a { color: var(--ink); font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
    .wrap { position: relative; z-index: 1; max-width: 900px; margin: 0 auto; padding: 26px max(18px, 4vw) 80px; }
    ${SKARNLABS_SHARDS_CSS}
    .plate {
      background: var(--ink-card);
      color: var(--sig);
      clip-path: polygon(0 0, calc(100% - var(--ch)) 0, 100% var(--ch), 100% 100%, var(--ch) 100%, 0 calc(100% - var(--ch)));
    }
    .plate-sm {
      clip-path: polygon(0 0, calc(100% - var(--ch-sm)) 0, 100% var(--ch-sm), 100% 100%, var(--ch-sm) 100%, 0 calc(100% - var(--ch-sm)));
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      padding-bottom: 20px;
      border-bottom: 1px solid var(--line);
      margin-bottom: 30px;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 11px;
      padding: 9px 16px;
      font-weight: 900;
      letter-spacing: 0.1em;
      font-size: 0.8rem;
      text-transform: uppercase;
    }
    .mark__logo { height: 1.45em; width: auto; flex: none; display: block; }
    .header-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .badge {
      font-family: var(--font-mono);
      font-size: 0.68rem;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--sig);
      background: var(--ink-card);
      padding: 6px 12px;
    }
    .lang-switch { display: inline-flex; border: 1px solid var(--line); background: var(--surface); }
    .lang-btn {
      background: transparent;
      color: var(--muted);
      border: 0;
      padding: 5px 9px;
      font-family: var(--font-mono);
      font-size: 0.68rem;
      font-weight: 700;
      letter-spacing: 0.09em;
      cursor: pointer;
    }
    .lang-btn.active { background: var(--ink-card); color: var(--sig); }
    h1 { font-size: clamp(30px, 4.8vw, 40px); font-weight: 900; letter-spacing: -0.032em; line-height: 1.05; margin: 0 0 10px; }
    .lead { color: var(--muted); margin: 0 0 28px; font-size: 15.5px; font-weight: 500; max-width: 64ch; }
    .card { border: 1px solid var(--line); background: var(--surface); padding: 24px; margin-bottom: 18px; }
    .card h2 { margin: 0 0 6px; font-size: 19px; font-weight: 800; letter-spacing: -0.02em; }
    .sub { color: var(--muted); font-size: 14px; font-weight: 500; margin: 0 0 18px; }
    .sub code { font-family: var(--font-mono); font-weight: 600; font-size: 12.5px; background: var(--bg); color: var(--ink); padding: 1px 5px; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .svc { border: 1px solid var(--line); padding: 12px 14px; display: flex; flex-direction: column; gap: 4px; background: var(--bg); color: var(--ink); }
    .svc-top { display: flex; justify-content: space-between; align-items: center; font-weight: 700; font-size: 13.5px; text-transform: uppercase; font-family: var(--font-mono); }
    .status-pill { font-family: var(--font-mono); font-size: 0.64rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.07em; padding: 2px 8px; }
    .status-pill.ok { background: var(--ink-card); color: var(--sig); }
    .status-pill.idle { border: 1px solid var(--line); color: var(--muted); background: var(--surface); }
    .svc-meta { font-size: 12px; color: var(--muted); }
    label { display: block; font-family: var(--font-mono); font-size: 0.7rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); margin: 14px 0 6px; }
    input[type=text], textarea, select {
      width: 100%;
      font-family: var(--font-sans);
      font-size: 14px;
      padding: 10px 12px;
      border: 1px solid var(--line);
      background: var(--bg);
      color: var(--ink);
    }
    textarea { font-family: var(--font-mono); font-size: 12px; min-height: 110px; resize: vertical; }
    .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 14px; }
    button {
      background: var(--ink-card);
      color: var(--sig);
      border: 1px solid var(--ink-card);
      padding: 10px 16px;
      font-family: var(--font-mono);
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      cursor: pointer;
    }
    button:hover { opacity: 0.88; }
    button.secondary { background: var(--bg); color: var(--ink); border: 1px solid var(--line); }
    button.secondary:hover { border-color: var(--ink); }
    button.accent { background: var(--ink-card); color: var(--sig); }
    .mono { font-family: var(--font-mono); font-size: 12.5px; font-weight: 600; background: var(--ink-card); color: var(--sig); padding: 9px 12px; word-break: break-all; }
    .msg { margin-top: 12px; font-family: var(--font-mono); font-size: 12.5px; font-weight: 600; padding: 10px 14px; display: none; }
    .msg.ok { display: block; background: var(--ink-card); color: var(--sig); }
    .msg.err { display: block; background: #9b1c1c; color: #fff; }
    .checks { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
    .check {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-family: var(--font-mono);
      font-size: 0.72rem;
      font-weight: 600;
      text-transform: none;
      letter-spacing: 0.02em;
      color: var(--ink);
      background: var(--bg);
      border: 1px solid var(--line);
      padding: 7px 11px;
      cursor: pointer;
      margin: 0;
      transition: background .16s ease, border-color .16s ease;
    }
    .check.on { background: rgba(22, 163, 74, 0.08); border-color: rgba(22, 163, 74, 0.45); }
    @keyframes localFlash { 0% { background: rgba(22, 163, 74, 0.28); border-color: #16a34a; } 100% { background: rgba(22, 163, 74, 0.08); border-color: rgba(22, 163, 74, 0.45); } }
    .check.flash { animation: localFlash .38s ease-out; }
    .presets { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 12px; }
    .preset-btn { background: var(--bg); color: var(--ink); border: 1px solid var(--line); padding: 6px 10px; font-size: 0.68rem; }
    .preset-btn:hover { border-color: var(--ink); }
    .preset-btn.active { background: var(--ink-card); color: var(--sig); border-color: var(--ink-card); }
    .local-meter { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; margin: 10px 0 12px; border: 1px solid var(--line); background: var(--bg); }
    .local-meter-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-family: var(--font-mono); font-size: 12px; font-weight: 600; }
    .local-meter-badge { font-size: 11px; padding: 2px 8px; background: rgba(22, 163, 74, 0.14); color: #15803d; }
    .local-meter-badge.good { background: rgba(20, 20, 19, 0.08); color: var(--ink); }
    .local-meter-badge.heavy { background: rgba(217, 119, 6, 0.15); color: #b45309; }
    .local-meter-track { height: 5px; background: var(--line); overflow: hidden; }
    .local-meter-fill { height: 100%; background: #16a34a; width: 6%; transition: width .24s ease, background .2s ease; }
    .local-meter-fill.good { background: var(--ink); }
    .local-meter-fill.heavy { background: #d97706; }
    @media (max-width: 720px) { .grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  ${SKARNLABS_SHARDS_HTML}
  <div class="wrap">
    <header>
      <div class="plate brand">${SKARNLABS_LOGO_SVG}<span data-i18n="brandLabel">${escapeHtml(c.brandLabel)}</span></div>
      <div class="header-right">
        <div class="lang-switch" role="group" aria-label="Language">
          <button class="lang-btn ${lang === 'da' ? 'active' : ''}" type="button" id="btnDa" data-lang="da">DA</button>
          <button class="lang-btn ${lang === 'en' ? 'active' : ''}" type="button" id="btnEn" data-lang="en">EN</button>
        </div>
        <span class="badge plate-sm" data-i18n="badge">${escapeHtml(c.badge)}</span>
      </div>
    </header>

    <h1 data-i18n="h1">${escapeHtml(c.h1)}</h1>
    <p class="lead" data-i18n="lead">${escapeHtml(c.lead)}</p>

    <div class="card">
      <h2 data-i18n="sec1H2">${escapeHtml(c.sec1H2)}</h2>
      <p class="sub" data-i18n="sec1Sub">${escapeHtml(c.sec1Sub)}</p>
      <div class="grid" id="servicesGrid" data-i18n="loading">${escapeHtml(c.loading)}</div>
    </div>

    <div class="card">
      <h2 data-i18n="sec2H2">${escapeHtml(c.sec2H2)}</h2>
      <p class="sub" data-i18n-html="sec2SubHtml">${c.sec2SubHtml}</p>
      <div class="row" style="margin-top:0">
        <div class="mono" style="flex:1">${escapeHtml(callbackUrl)}</div>
        <button class="secondary" type="button" id="copyRedirectBtn" data-i18n="copyRedirect">${escapeHtml(c.copyRedirect)}</button>
      </div>

      <label for="appId" data-i18n="appIdLabel">${escapeHtml(c.appIdLabel)}</label>
      <input id="appId" type="text" placeholder="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" />

      <label for="pemKey" data-i18n="pemLabel">${escapeHtml(c.pemLabel)}</label>
      <textarea id="pemKey" placeholder="-----BEGIN PRIVATE KEY-----&#10;...&#10;-----END PRIVATE KEY-----"></textarea>

      <div class="row">
        <button class="plate-sm" type="button" id="saveBankBtn" data-i18n="saveVerify">${escapeHtml(c.saveVerify)}</button>
        <button class="secondary" type="button" id="loadBanksBtn" data-i18n="loadBanks">${escapeHtml(c.loadBanks)}</button>
      </div>
      <div class="msg" id="bankAppMsg"></div>

      <div id="bankConnectBox" style="margin-top:20px; padding-top:18px; border-top:2px solid var(--ink); display:none;">
        <label for="bankSelect" data-i18n="chooseBank">${escapeHtml(c.chooseBank)}</label>
        <div class="row" style="margin-top:0">
          <select id="bankSelect" style="flex:1"></select>
          <button class="accent plate-sm" type="button" id="connectBankBtn" data-i18n="connectMitid">${escapeHtml(c.connectMitid)}</button>
        </div>
        <div class="msg" id="bankConnectMsg"></div>
      </div>

      <div id="connectedBanks" style="margin-top:16px;"></div>
    </div>

    <div class="card">
      <h2 data-i18n="sec3H2">${escapeHtml(c.sec3H2)}</h2>
      <p class="sub" data-i18n-html="sec3SubHtml">${c.sec3SubHtml}</p>
      <div class="presets" id="localPresets">
        <button class="preset-btn active" type="button" data-local-preset="all-compact" data-i18n="presetAllCompact">${escapeHtml(c.presetAllCompact)}</button>
        <button class="preset-btn" type="button" data-local-preset="personal" data-i18n="presetPersonal">${escapeHtml(c.presetPersonal)}</button>
        <button class="preset-btn" type="button" data-local-preset="everyday" data-i18n="presetEveryday">${escapeHtml(c.presetEveryday)}</button>
        <button class="preset-btn" type="button" data-local-preset="shopping" data-i18n="presetShopping">${escapeHtml(c.presetShopping)}</button>
        <button class="preset-btn" type="button" data-local-preset="home" data-i18n="presetHome">${escapeHtml(c.presetHome)}</button>
        <button class="preset-btn" type="button" data-local-preset="nature" data-i18n="presetNature">${escapeHtml(c.presetNature)}</button>
        <button class="preset-btn" type="button" data-local-preset="legal" data-i18n="presetLegal">${escapeHtml(c.presetLegal)}</button>
        <button class="preset-btn" type="button" data-local-preset="civic" data-i18n="presetCivic">${escapeHtml(c.presetCivic)}</button>
        <button class="preset-btn" type="button" data-local-preset="clear" data-i18n="presetClear">${escapeHtml(c.presetClear)}</button>
      </div>
      <div class="local-meter">
        <div class="local-meter-row">
          <span id="localBudgetStats">${DEFAULT_SERVICES.length} ${escapeHtml(c.meterModsWord)} · 2 ${escapeHtml(c.meterRouterWord)} · ~430 tok</span>
          <span class="local-meter-badge" id="localBudgetBadge">${escapeHtml(c.meterLean)}</span>
        </div>
        <div class="local-meter-track"><div class="local-meter-fill" id="localBudgetFill"></div></div>
      </div>
      <div class="checks" id="serviceChecks"></div>
      <div style="display:flex; flex-direction:column; gap:8px; margin-top:8px;">
        <label class="check" style="width:fit-content">
          <input type="checkbox" id="compactToggle" checked /> <span data-i18n="compactToggleLabel">${escapeHtml(c.compactToggleLabel)}</span>
        </label>
        <label class="check" style="width:fit-content">
          <input type="checkbox" id="writeToggle" /> <span data-i18n="writeToggleLabel">${escapeHtml(c.writeToggleLabel)}</span>
        </label>
      </div>
      <div class="row">
        <button class="plate-sm" type="button" id="saveDesktopBtn" data-i18n="saveDesktop">${escapeHtml(c.saveDesktop)}</button>
        <button class="secondary" type="button" id="copyMcpBtn" data-i18n="copyMcpJson">${escapeHtml(c.copyMcpJson)}</button>
      </div>
      <div class="msg" id="desktopMsg"></div>
    </div>
  </div>`;

  const localToolCounts: Record<string, number> = {
    dba: 6,
    theta: 3,
    oase: 4,
    tradera: 4,
    bank: 4,
    aula: 10,
    holdsport: 4,
    nemlig: 2,
    facebook: 6,
  };
  for (const mod of Object.values(PUBLIC_TOOL_TO_MODULE)) {
    localToolCounts[mod] = (localToolCounts[mod] ?? 0) + 1;
  }

  const scriptBody = `
    const ALL = ${safeJsonForScript(ALL_SERVICES)};
    const DEFAULTS = new Set(${safeJsonForScript(DEFAULT_SERVICES)});
    const PERSONAL = ${safeJsonForScript(Array.from(PERSONAL_SERVICES))};
    const BUNDLES = ${safeJsonForScript(PUBLIC_BUNDLES)};
    const TOOL_COUNTS = ${safeJsonForScript(localToolCounts)};
    const COPY = ${safeJsonForScript(LOCAL_COPY)};
    const CALLBACK_URL = ${safeJsonForScript(callbackUrl)};
    const CSRF_TOKEN = ${safeJsonForScript(csrfToken)};
    let LANG = ${safeJsonForScript(lang)};

    function updateLocalMeter() {
      const dict = COPY[LANG];
      const checked = Array.from(document.querySelectorAll('input[name="svc"]:checked')).map(x => x.value);
      const compact = Boolean(document.getElementById('compactToggle')?.checked);
      const write = Boolean(document.getElementById('writeToggle')?.checked);
      let directTools = 2; // dk_status + dk_modules
      checked.forEach(name => {
        directTools += TOOL_COUNTS[name] || 1;
        if (write) {
          if (name === 'dba') directTools += 5;
          else if (name === 'theta') directTools += 3;
          else if (name === 'oase') directTools += 5;
          else if (name === 'aula') directTools += 4;
          else if (name === 'holdsport') directTools += 2;
          else if (name === 'nemlig') directTools += 3;
          else if (name === 'facebook') directTools += 3;
        }
      });
      const tools = checked.length === 0 ? 0 : (compact ? 2 : directTools);
      const tok = checked.length === 0 ? 0 : (compact ? 430 : Math.round(directTools * 224));
      const tokStr = tok >= 1000 ? '~' + (tok / 1000).toFixed(1).replace(/\\.0$/, '') + 'K tok' : '~' + tok + ' tok';
      const statsEl = document.getElementById('localBudgetStats');
      const badgeEl = document.getElementById('localBudgetBadge');
      const fillEl = document.getElementById('localBudgetFill');
      if (statsEl) {
        statsEl.textContent = checked.length + ' ' + dict.meterModsWord + ' · ' + tools + ' ' + (compact ? dict.meterRouterWord : dict.meterToolsWord) + ' · ' + tokStr;
      }
      const tier = compact || tools <= 25 ? 'lean' : tools <= 40 ? 'good' : 'heavy';
      if (badgeEl) {
        badgeEl.className = 'local-meter-badge' + (tier === 'lean' ? '' : ' ' + tier);
        badgeEl.textContent = tier === 'lean' ? dict.meterLean : tier === 'good' ? dict.meterGood : dict.meterHeavy;
      }
      if (fillEl) {
        fillEl.className = 'local-meter-fill' + (tier === 'lean' ? '' : ' ' + tier);
        fillEl.style.width = (checked.length === 0 ? 0 : Math.max(6, Math.min(100, Math.round((tools / 80) * 100)))) + '%';
      }
      document.querySelectorAll('#serviceChecks .check').forEach(lbl => {
        const inp = lbl.querySelector('input[name="svc"]');
        lbl.classList.toggle('on', Boolean(inp && inp.checked));
      });
    }

    function applyLocalPreset(preset) {
      const target = new Set();
      const compactBox = document.getElementById('compactToggle');
      if (preset === 'all-compact') {
        DEFAULTS.forEach(s => target.add(s));
        if (compactBox) compactBox.checked = true;
      } else if (preset === 'personal') {
        ['dba', 'theta', ...PERSONAL].forEach(s => target.add(s));
        if (compactBox) compactBox.checked = false;
      } else if (BUNDLES[preset]) {
        BUNDLES[preset].forEach(s => target.add(s));
        if (compactBox) compactBox.checked = false;
      } else if (preset === 'clear') {
        if (compactBox) compactBox.checked = false;
      }
      document.querySelectorAll('#serviceChecks input[name="svc"]').forEach(inp => {
        inp.checked = target.has(inp.value);
        const lbl = inp.closest('.check');
        if (lbl && inp.checked) {
          lbl.classList.remove('flash');
          void lbl.offsetWidth;
          lbl.classList.add('flash');
        }
      });
      document.querySelectorAll('[data-local-preset]').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-local-preset') === preset);
      });
      updateLocalMeter();
    }

    function applyLang(next) {
      if (!COPY[next]) return;
      LANG = next;
      document.documentElement.lang = next;
      const dict = COPY[next];
      document.title = dict.title;
      document.querySelectorAll('[data-i18n]').forEach(el => {
        const k = el.getAttribute('data-i18n');
        if (k && typeof dict[k] === 'string') el.textContent = dict[k];
      });
      document.querySelectorAll('[data-i18n-html]').forEach(el => {
        const k = el.getAttribute('data-i18n-html');
        if (k && typeof dict[k] === 'string') el.innerHTML = dict[k];
      });
      document.getElementById('btnDa').classList.toggle('active', next === 'da');
      document.getElementById('btnEn').classList.toggle('active', next === 'en');
      updateLocalMeter();
    }

    function setLang(next) {
      try { localStorage.setItem('dk_mcp_lang', next); } catch (e) {}
      applyLang(next);
      refreshStatus().catch(() => {});
    }

    (function initClientLang() {
      try {
        const params = new URLSearchParams(location.search);
        const q = (params.get('lang') || '').trim().toLowerCase();
        if (q === 'da' || q.startsWith('da-')) { applyLang('da'); return; }
        if (q === 'en' || q.startsWith('en-')) { applyLang('en'); return; }
        const saved = localStorage.getItem('dk_mcp_lang');
        if (saved === 'da' || saved === 'en') { applyLang(saved); return; }
        const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
        for (const l of langs) {
          const low = (l || '').toLowerCase();
          if (low === 'da' || low.startsWith('da-')) { applyLang('da'); return; }
          if (low === 'en' || low.startsWith('en-')) { applyLang('en'); return; }
        }
      } catch (e) {}
    })();

    function showMsg(id, text, ok) {
      const el = document.getElementById(id);
      el.textContent = text;
      el.className = 'msg ' + (ok ? 'ok' : 'err');
    }

    async function postJson(path, payload) {
      const res = await fetch(path, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-dk-csrf-token': CSRF_TOKEN
        },
        body: JSON.stringify(payload)
      });
      return res.json();
    }

    async function refreshStatus() {
      let r;
      try {
        const res = await fetch('/api/status?lang=' + encodeURIComponent(LANG));
        r = await res.json();
      } catch (e) {
        return;
      }
      const grid = document.getElementById('servicesGrid');
      const dict = COPY[LANG];
      grid.removeAttribute('data-i18n');
      grid.textContent = '';
      (r.services || []).forEach(s => {
        const card = document.createElement('div');
        card.className = 'svc plate-sm';
        const top = document.createElement('div');
        top.className = 'svc-top';
        const nameEl = document.createElement('span');
        nameEl.textContent = String(s.name || '');
        const pill = document.createElement('span');
        pill.className = 'status-pill ' + (s.ready ? 'ok' : 'idle');
        pill.textContent = s.ready ? dict.ready : dict.setup;
        top.appendChild(nameEl);
        top.appendChild(pill);
        const meta = document.createElement('div');
        meta.className = 'svc-meta';
        meta.textContent = String(s.detail || '');
        card.appendChild(top);
        card.appendChild(meta);
        grid.appendChild(card);
      });
      if (r.bank && r.bank.appId) document.getElementById('appId').value = r.bank.appId;
      if (r.bank && r.bank.configured) {
        document.getElementById('bankConnectBox').style.display = 'block';
        loadBanks().catch(() => {});
      }
      const conn = document.getElementById('connectedBanks');
      conn.textContent = '';
      if (r.bank && Array.isArray(r.bank.sessions) && r.bank.sessions.length) {
        const strong = document.createElement('strong');
        strong.textContent = dict.connectedBanksLabel + ' ';
        conn.appendChild(strong);
        const listText = r.bank.sessions
          .map(s => String(s.bankName || '') + ' (' + (Array.isArray(s.accounts) ? s.accounts.length : 0) + ' ' + dict.accountsWord + ')')
          .join(', ');
        conn.appendChild(document.createTextNode(listText));
      }
      const checks = document.getElementById('serviceChecks');
      if (!checks.children.length) {
        ALL.forEach(name => {
          const label = document.createElement('label');
          label.className = DEFAULTS.has(name) ? 'check on' : 'check';
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.name = 'svc';
          input.value = name;
          input.checked = DEFAULTS.has(name);
          input.addEventListener('change', () => {
            if (input.checked) {
              label.classList.remove('flash');
              void label.offsetWidth;
              label.classList.add('flash');
            }
            document.querySelectorAll('[data-local-preset]').forEach(b => b.classList.remove('active'));
            updateLocalMeter();
          });
          label.appendChild(input);
          label.appendChild(document.createTextNode(' ' + name + (DEFAULTS.has(name) ? '' : ' (exp)')));
          checks.appendChild(label);
        });
        updateLocalMeter();
      }
    }

    async function saveBankApp() {
      const appId = document.getElementById('appId').value.trim();
      const privateKeyPem = document.getElementById('pemKey').value.trim();
      const dict = COPY[LANG];
      try {
        const r = await postJson('/api/bank/config', { appId, privateKeyPem });
        if (r.ok) {
          showMsg('bankAppMsg', dict.verifiedPrefix + r.dkBankCount + dict.verifiedSuffix, true);
          document.getElementById('bankConnectBox').style.display = 'block';
          loadBanks().catch(() => {});
          refreshStatus().catch(() => {});
        } else {
          showMsg('bankAppMsg', r.error || dict.verifyFailed, false);
        }
      } catch (e) {
        showMsg('bankAppMsg', dict.verifyFailed, false);
      }
    }

    async function loadBanks() {
      let r;
      try {
        const res = await fetch('/api/bank/aspsps?country=DK');
        r = await res.json();
      } catch (e) {
        return;
      }
      if (!r || !r.ok) return;
      const sel = document.getElementById('bankSelect');
      sel.textContent = '';
      (r.banks || []).forEach(b => {
        const opt = document.createElement('option');
        opt.value = String(b.name || '');
        opt.textContent = String(b.name || '') + (b.bic ? ' (' + String(b.bic) + ')' : '');
        sel.appendChild(opt);
      });
    }

    async function connectBank() {
      const bankName = document.getElementById('bankSelect').value;
      try {
        const r = await postJson('/api/bank/auth', { bankName, country: 'DK' });
        if (r.ok && typeof r.url === 'string' && r.url.startsWith('https://')) {
          window.location.href = r.url;
        } else {
          showMsg('bankConnectMsg', r.error || COPY[LANG].authFailed, false);
        }
      } catch (e) {
        showMsg('bankConnectMsg', COPY[LANG].authFailed, false);
      }
    }

    async function saveClaudeDesktop() {
      const services = Array.from(document.querySelectorAll('input[name="svc"]:checked')).map(x => x.value);
      const dict = COPY[LANG];
      if (!services.length) {
        showMsg('desktopMsg', dict.noServicesSelected, false);
        return;
      }
      const writeEnabled = document.getElementById('writeToggle').checked;
      const compactMode = document.getElementById('compactToggle').checked;
      try {
        const r = await postJson('/api/setup/desktop', { services, writeEnabled, compactMode });
        if (r.ok) showMsg('desktopMsg', dict.desktopSavedPrefix + r.path + dict.desktopSavedSuffix, true);
        else showMsg('desktopMsg', r.error || dict.desktopFailed, false);
      } catch (e) {
        showMsg('desktopMsg', dict.desktopFailed, false);
      }
    }

    function copyLocalMcpJson() {
      const services = Array.from(document.querySelectorAll('input[name="svc"]:checked')).map(x => x.value);
      const dict = COPY[LANG];
      if (!services.length) {
        showMsg('desktopMsg', dict.noServicesSelected, false);
        return;
      }
      const writeEnabled = document.getElementById('writeToggle').checked;
      const compactMode = document.getElementById('compactToggle').checked;
      const env = {};
      const isDefault = services.length === DEFAULTS.size && services.every(s => DEFAULTS.has(s));
      if (services.length && !isDefault) env.DK_SERVICES = services.join(',');
      if (compactMode) env.DK_MODE = 'compact';
      if (writeEnabled) env.DK_ENABLE_WRITE = '1';
      const entry = { command: 'npx', args: ['-y', 'dk-mcp'] };
      if (Object.keys(env).length) entry.env = env;
      const snippet = JSON.stringify({ mcpServers: { dk: entry } }, null, 2);
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(snippet).then(() => {
          showMsg('desktopMsg', dict.copiedMcpJson, true);
        }).catch(() => {});
      }
    }

    document.getElementById('btnDa').addEventListener('click', () => setLang('da'));
    document.getElementById('btnEn').addEventListener('click', () => setLang('en'));
    document.getElementById('copyRedirectBtn').addEventListener('click', () => {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(CALLBACK_URL).catch(() => {});
      }
    });
    document.getElementById('saveBankBtn').addEventListener('click', () => { saveBankApp().catch(() => {}); });
    document.getElementById('loadBanksBtn').addEventListener('click', () => { loadBanks().catch(() => {}); });
    document.getElementById('connectBankBtn').addEventListener('click', () => { connectBank().catch(() => {}); });
    document.getElementById('saveDesktopBtn').addEventListener('click', () => { saveClaudeDesktop().catch(() => {}); });
    document.getElementById('copyMcpBtn').addEventListener('click', copyLocalMcpJson);
    document.getElementById('compactToggle').addEventListener('change', updateLocalMeter);
    document.getElementById('writeToggle').addEventListener('change', updateLocalMeter);
    document.getElementById('localPresets').addEventListener('click', (ev) => {
      const btn = ev.target instanceof Element ? ev.target.closest('[data-local-preset]') : null;
      if (btn) applyLocalPreset(btn.getAttribute('data-local-preset'));
    });

    refreshStatus().catch(() => {});
    ${SKARNLABS_SHARDS_SCRIPT}
  `;

  const scriptHash = sha256CspHash(scriptBody);
  const html = `${htmlHeadAndBody}
  <script>${scriptBody}</script>
</body>
</html>`;
  return { html, scriptHash };
}

export function createLocalSetupApp(port: number): Server {
  const pendingAuth = new Map<string, PendingAuth>();
  const csrfToken = randomBytes(32).toString('hex');

  const prunePendingAuth = (now = Date.now()) => {
    for (const [k, v] of pendingAuth) {
      if (now - v.createdAt > PENDING_AUTH_TTL_MS) pendingAuth.delete(k);
    }
    while (pendingAuth.size > MAX_PENDING_AUTH) {
      const oldest = pendingAuth.keys().next().value;
      if (oldest === undefined) break;
      pendingAuth.delete(oldest);
    }
  };

  const server = createHttpServer((req, res) => {
    void (async () => {
      try {
    const addr = server.address();
    const listenPort = addr && typeof addr === 'object' ? (addr as AddressInfo).port : port;
    const effectivePort = port > 0 ? port : listenPort;
    const callbackUrl = `http://127.0.0.1:${effectivePort}/callback/enablebanking`;

    // DNS rebinding defense: strictly require a loopback Host header matching this server's port
    if (!isAllowedLocalHost(req.headers.host, listenPort)) {
      json(res, 403, { ok: false, error: 'Forbidden host header.' });
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://127.0.0.1:${effectivePort}`);
    } catch {
      json(res, 400, { ok: false, error: 'Malformed URL.' });
      return;
    }

    const iconAsset = Object.hasOwn(DK_ICON_ROUTES, url.pathname) ? DK_ICON_ROUTES[url.pathname] : undefined;
    if (iconAsset && (req.method === 'GET' || req.method === 'HEAD')) {
      setLocalSecurityHeaders(res, 'api');
      res.statusCode = 200;
      res.setHeader('content-type', iconAsset.contentType);
      res.setHeader('content-length', String(iconAsset.body.length));
      res.setHeader('cache-control', 'public, max-age=86400');
      res.end(req.method === 'HEAD' ? undefined : iconAsset.body);
      return;
    }

    const fontAsset = Object.hasOwn(DK_FONT_ROUTES, url.pathname) ? DK_FONT_ROUTES[url.pathname] : undefined;
    if (fontAsset && (req.method === 'GET' || req.method === 'HEAD')) {
      setLocalSecurityHeaders(res, 'api');
      res.statusCode = 200;
      res.setHeader('content-type', fontAsset.contentType);
      res.setHeader('content-length', String(fontAsset.body.length));
      res.setHeader('cache-control', 'public, max-age=31536000, immutable');
      res.end(req.method === 'HEAD' ? undefined : fontAsset.body);
      return;
    }

    if (url.pathname === '/' && req.method === 'GET') {
      const lang = detectLang(req.headers['accept-language'], url.searchParams.get('lang'));
      const { html, scriptHash } = renderLocalUiPage(effectivePort, csrfToken, lang);
      setLocalSecurityHeaders(res, 'html', scriptHash);
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('vary', 'Accept-Language');
      res.end(html);
      return;
    }

    if (url.pathname === '/api/status' && req.method === 'GET') {
      const lang = detectLang(req.headers['accept-language'], url.searchParams.get('lang'));
      const da = lang === 'da';
      const dba = await loadDbaSession().catch(() => undefined);
      const theta = await loadThetaSession().catch(() => undefined);
      const oase = await loadOaseVault().catch(() => undefined);
      const aula = await loadAulaRecord().catch(() => undefined);
      const bankVault = await loadBankVault().catch(() => ({ v: 1 as const, sessions: [] }));
      const bankClient = await EnableBankingClient.fromVaultOrEnv().catch(() => undefined);
      const fbProfile = await getFbProfileInfo().catch(() => undefined);
      const traderaReady = isTraderaConfigured(process.env);
      const hs = Boolean((process.env.HOLDSPORT_USER || process.env.HOLDSPORT_USERNAME) && process.env.HOLDSPORT_PASSWORD);
      const nem = Boolean((process.env.NEMLIG_USERNAME || process.env.NEMLIG_USER) && process.env.NEMLIG_PASSWORD);
      const oaseJoined = oase ? Object.keys(oase.oases).length : 0;

      const services = [
        {
          name: 'dba',
          ready: Boolean(dba),
          detail: dba
            ? da
              ? 'Krypteret session gemt'
              : 'Encrypted session saved'
            : da
              ? 'Offentlig klar · kør `dk-mcp login dba` for salg'
              : 'Public ready · run `dk-mcp login dba` for selling',
        },
        {
          name: 'bank',
          ready: bankVault.sessions.length > 0,
          detail: bankVault.sessions.length
            ? da
              ? `${bankVault.sessions.length} bank(er) forbundet (read-only)`
              : `${bankVault.sessions.length} bank(s) connected (read-only)`
            : bankClient
              ? da
                ? 'App verificeret · vælg din bank nedenfor'
                : 'App verified · pick your bank below'
              : da
                ? 'Konfigurér Enable Banking nedenfor'
                : 'Configure Enable Banking below',
        },
        {
          name: 'aula',
          ready: Boolean(aula),
          detail: aula
            ? da
              ? 'MitID-tokens gemt'
              : 'MitID tokens saved'
            : da
              ? 'Kør `dk-mcp login aula`'
              : 'Run `dk-mcp login aula`',
        },
        {
          name: 'holdsport',
          ready: hs,
          detail: hs
            ? da
              ? 'Env konfigureret'
              : 'Env configured'
            : da
              ? 'Sæt HOLDSPORT_USER & PASSWORD'
              : 'Set HOLDSPORT_USER & PASSWORD',
        },
        {
          name: 'nemlig',
          ready: nem,
          detail: nem
            ? da
              ? 'Env konfigureret'
              : 'Env configured'
            : da
              ? 'Sæt NEMLIG_USERNAME & PASSWORD'
              : 'Set NEMLIG_USERNAME & PASSWORD',
        },
        {
          name: 'theta',
          ready: Boolean(theta),
          detail: theta
            ? da
              ? `Krypteret session gemt (${theta.userName || theta.email || 'app.theta.dk'})`
              : `Encrypted session saved (${theta.userName || theta.email || 'app.theta.dk'})`
            : da
              ? 'Offentlig klar · kør `dk-mcp login theta` for feed & beskeder'
              : 'Public ready · run `dk-mcp login theta` for feed & DMs',
        },
        {
          name: 'oase',
          ready: Boolean(oase?.refreshToken),
          detail: oase?.refreshToken
            ? da
              ? `Promise-session gemt (${oaseJoined} oase${oaseJoined === 1 ? '' : 'r'})`
              : `Promise session saved (${oaseJoined} joined oase${oaseJoined === 1 ? '' : 's'})`
            : da
              ? 'Kør `dk-mcp login oase`'
              : 'Run `dk-mcp login oase`',
        },
        {
          name: 'tradera',
          ready: traderaReady,
          detail: traderaReady
            ? da
              ? 'Officiel REST API v4 konfigureret (read-only · SEK→DKK)'
              : 'Official REST API v4 configured (read-only · SEK→DKK)'
            : da
              ? 'Gratis nøgle fra api.tradera.com · sæt TRADERA_APP_ID & TRADERA_APP_KEY'
              : 'Free key at api.tradera.com · set TRADERA_APP_ID & TRADERA_APP_KEY',
        },
        { name: 'elpriser', ready: true, detail: da ? 'Offentlig · Energinet DK1/DK2' : 'Public · Energinet DK1/DK2' },
        { name: 'cvr', ready: true, detail: da ? 'Offentlig · Dansk CVR' : 'Public · Danish CVR' },
        { name: 'adresser', ready: true, detail: da ? 'Offentlig · Adressevælger' : 'Public · Adressevælger' },
        { name: 'vejr', ready: true, detail: da ? 'Offentlig · DMI Harmonie' : 'Public · DMI Harmonie' },
        { name: 'dr', ready: true, detail: da ? 'Offentlig · DR Nyheder' : 'Public · DR News' },
        { name: 'folketinget', ready: true, detail: da ? 'Offentlig · Folketinget (ODA)' : 'Public · Danish Parliament (ODA)' },
        { name: 'dst', ready: true, detail: da ? 'Offentlig · Danmarks Statistik' : 'Public · Statistics Denmark' },
        { name: 'valuta', ready: true, detail: da ? 'Offentlig · ECB valutakurser' : 'Public · ECB exchange rates' },
        { name: 'kalender', ready: true, detail: da ? 'Offentlig · Helligdage & ugenr.' : 'Public · Holidays & ISO weeks' },
        { name: 'rema', ready: true, detail: da ? 'Offentlig · REMA 1000 priser' : 'Public · REMA 1000 prices' },
        { name: 'guloggratis', ready: true, detail: da ? 'Offentlig · GulogGratis.dk' : 'Public · GulogGratis.dk' },
        { name: 'hav', ready: true, detail: da ? 'Offentlig · Havtemperatur & bølger' : 'Public · Sea temp & waves' },
        { name: 'luft', ready: true, detail: da ? 'Offentlig · Pollen, luftkvalitet & sol' : 'Public · Pollen, AQI & daylight' },
        { name: 'bolig', ready: true, detail: da ? 'Offentlig · Boligsiden, BBR, leje & rente' : 'Public · Boligsiden, BBR, rent & rates' },
        { name: 'bil', ready: true, detail: da ? 'Offentlig · Motorregister & syn' : 'Public · Vehicle register & MOT' },
        { name: 'tilbud', ready: true, detail: da ? 'Offentlig · Tilbudsaviser' : 'Public · Weekly flyers' },
        { name: 'love', ready: true, detail: da ? 'Offentlig · Retsinformation' : 'Public · Danish legislation' },
        { name: 'svoemmehal', ready: true, detail: da ? 'Offentlig · 104+ svømmehaller' : 'Public · 104+ swimming pools' },
        {
          name: 'priser',
          ready: true,
          detail: da
            ? 'Offentlig · Prisjagt (inkl. Proshop), Komplett, Elgiganten & Power'
            : 'Public · Prisjagt (incl. Proshop), Komplett, Elgiganten & Power',
        },
        { name: 'udinaturen', ready: true, detail: da ? 'Offentlig · Shelters, bålpladser & Blå Flag' : 'Public · Shelters, campfires & Blue Flag' },
        { name: 'arter', ready: true, detail: da ? 'Offentlig · Arter.dk & Svampeatlas' : 'Public · Arter.dk & Mushroom Atlas' },
        { name: 'havne', ready: true, detail: da ? 'Offentlig · 390+ danske gæstehavne' : 'Public · 390+ Danish guest harbours' },
        { name: 'broer', ready: true, detail: da ? 'Offentlig · Storebælt, Øresund & færger' : 'Public · Storebælt, Øresund & ferries' },
        { name: 'findsmiley', ready: true, detail: da ? 'Offentlig · Fødevarestyrelsen Smiley' : 'Public · Danish Food Safety Smiley' },
        { name: 'domme', ready: true, detail: da ? 'Offentlig · Domsdatabasen' : 'Public · Danish Court Rulings' },
        { name: 'statstidende', ready: true, detail: da ? 'Offentlig · Statstidende kundgørelser' : 'Public · Official Danish Gazette' },
        { name: 'energi', ready: true, detail: da ? 'Offentlig · Nettariffer & fjernvarmepriser' : 'Public · Grid tariffs & district heating' },
        { name: 'medicin', ready: true, detail: da ? 'Offentlig · Min.Medicin.dk opslag' : 'Public · Danish medicine reference' },
        { name: 'bibliotek', ready: true, detail: da ? 'Offentlig · Bibliotek.dk & eReolen' : 'Public · Bibliotek.dk & eReolen' },
        { name: 'udbud', ready: true, detail: da ? 'Offentlig · Offentlige udbud (TED)' : 'Public · Danish public tenders (TED)' },
        { name: 'auktioner', ready: true, detail: da ? 'Offentlig · Bruun Rasmussen auktioner' : 'Public · Bruun Rasmussen auctions' },
        { name: 'affald', ready: true, detail: da ? 'Offentlig · 10 affaldsfraktioner & genbrug' : 'Public · Waste sorting & recycling centers' },
        {
          name: 'facebook',
          ready: true,
          detail: fbProfile
            ? da
              ? 'Eksperimentel · Fuld tilstand klar (lokal browser-profil gemt)'
              : 'Experimental · Full mode ready (local browser profile saved)'
            : da
              ? 'Eksperimentel · Opslag klar (uden login) · `dk-mcp login facebook` for Fuld tilstand'
              : 'Experimental · Lookup ready (no login) · `dk-mcp login facebook` for Full mode',
        },
      ];
      json(res, 200, {
        services,
        bank: {
          configured: Boolean(bankClient),
          appId: bankClient?.appId ?? '',
          sessions: bankVault.sessions.map((s) => ({
            bankName: s.bankName,
            country: s.country,
            validUntil: s.validUntil,
            accounts: s.accounts.map((a) => ({ name: a.name, iban: maskIban(a.iban), currency: a.currency })),
          })),
        },
      });
      return;
    }

    if (url.pathname === '/api/bank/config' && req.method === 'POST') {
      const check = verifyMutationRequest(req, csrfToken, listenPort);
      if (!check.ok) return json(res, check.status, { ok: false, error: check.error });
      try {
        const body = await readBody(req);
        const appId = String(body.appId ?? '').trim();
        const privateKeyPem = String(body.privateKeyPem ?? '').trim();
        const client = new EnableBankingClient(appId, privateKeyPem);
        const dkBanks = await client.listBanks('DK');
        const vault = await loadBankVault().catch((e: unknown) => {
          if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') {
            return { v: 1 as const, sessions: [] };
          }
          throw e;
        });
        await saveBankVault({ ...vault, appId, privateKeyPem, redirectUrl: callbackUrl });
        json(res, 200, { ok: true, dkBankCount: dkBanks.length });
      } catch (e) {
        const status = e instanceof LocalBodyError ? e.status : 400;
        json(res, status, { ok: false, error: (e as Error).message });
      }
      return;
    }

    if (url.pathname === '/api/bank/aspsps' && req.method === 'GET') {
      try {
        const client = await EnableBankingClient.fromVaultOrEnv();
        if (!client) return json(res, 400, { ok: false, error: 'Not configured' });
        const country = (url.searchParams.get('country') || 'DK').trim().toUpperCase();
        if (!/^[A-Z]{2}$/.test(country)) return json(res, 400, { ok: false, error: 'Invalid country code.' });
        const banks = await client.listBanks(country);
        json(res, 200, { ok: true, banks });
      } catch (e) {
        json(res, 400, { ok: false, error: (e as Error).message });
      }
      return;
    }

    if (url.pathname === '/api/bank/auth' && req.method === 'POST') {
      const check = verifyMutationRequest(req, csrfToken, listenPort);
      if (!check.ok) return json(res, check.status, { ok: false, error: check.error });
      try {
        const body = await readBody(req);
        const bankName = String(body.bankName ?? '').trim();
        const country = String(body.country ?? 'DK').trim().toUpperCase();
        if (!bankName || !/^[A-Z]{2}$/.test(country)) {
          return json(res, 400, { ok: false, error: 'Invalid bank selection.' });
        }
        const client = await EnableBankingClient.fromVaultOrEnv();
        if (!client) return json(res, 400, { ok: false, error: 'Save Enable Banking credentials first.' });
        const { url: authUrl, state } = await client.startAuth({ bankName, country, redirectUrl: callbackUrl });
        const parsedAuthUrl = new URL(authUrl);
        if (parsedAuthUrl.protocol !== 'https:') {
          throw new Error('Upstream bank authorization URL must use HTTPS.');
        }
        prunePendingAuth();
        pendingAuth.set(state, { bankName, country, createdAt: Date.now() });
        json(res, 200, { ok: true, url: parsedAuthUrl.href });
      } catch (e) {
        const status = e instanceof LocalBodyError ? e.status : 400;
        json(res, status, { ok: false, error: (e as Error).message });
      }
      return;
    }

    if (url.pathname === '/callback/enablebanking' && req.method === 'GET') {
      const cbLang = detectLang(req.headers['accept-language'], url.searchParams.get('lang'));
      const code = url.searchParams.get('code');
      const state = (url.searchParams.get('state') ?? '').trim();
      const err = url.searchParams.get('error');
      const backLabel = cbLang === 'da' ? 'Tilbage til opsætning' : 'Back to setup';
      const sendCallbackError = (status: number, message: string) => {
        setLocalSecurityHeaders(res, 'html');
        res.setHeader('cache-control', 'no-store');
        res.setHeader('vary', 'Accept-Language');
        res.statusCode = status;
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.end(`<!doctype html><html lang="${cbLang}"><head><meta charset="utf-8" /><title>DK-MCP</title></head><body><p>${escapeHtml(message)} <a href="/">${escapeHtml(backLabel)}</a></p></body></html>`);
      };

      if (err || !code) {
        sendCallbackError(
          400,
          cbLang === 'da'
            ? `Bankgodkendelsen blev afbrudt eller fejlede (${err ?? 'manglende kode'}).`
            : `Bank authorization was cancelled or failed (${err ?? 'missing code'}).`,
        );
        return;
      }

      prunePendingAuth();
      const pending = state ? pendingAuth.get(state) : undefined;
      if (!pending || Date.now() - pending.createdAt > PENDING_AUTH_TTL_MS) {
        pendingAuth.delete(state);
        sendCallbackError(
          400,
          cbLang === 'da'
            ? 'Ugyldig eller udløbet bankgodkendelses-tilstand. Start forbindelsen igen fra den lokale opsætningsside.'
            : 'Invalid or expired bank authorization state. Please restart the connection from the local setup page.',
        );
        return;
      }
      pendingAuth.delete(state);

      try {
        const client = await EnableBankingClient.fromVaultOrEnv();
        if (!client) {
          throw new Error(
            cbLang === 'da'
              ? 'Enable Banking-nøgler blev ikke fundet i lokal boks.'
              : 'Enable Banking credentials not found in local vault.',
          );
        }
        const session = await client.createSession(code, pending.bankName, pending.country);
        const vault = await loadBankVault();
        vault.sessions = vault.sessions.filter((s) => s.bankName !== session.bankName);
        vault.sessions.push(session);
        await saveBankVault(vault);
        setLocalSecurityHeaders(res, 'api');
        res.statusCode = 302;
        res.setHeader('location', '/');
        res.end();
      } catch (e) {
        sendCallbackError(
          500,
          cbLang === 'da'
            ? `Kunne ikke fuldføre banksession: ${(e as Error).message}.`
            : `Could not complete bank session: ${(e as Error).message}.`,
        );
      }
      return;
    }

    if (url.pathname === '/api/setup/desktop' && req.method === 'POST') {
      const check = verifyMutationRequest(req, csrfToken, listenPort);
      if (!check.ok) return json(res, check.status, { ok: false, error: check.error });
      try {
        const body = await readBody(req);
        let services: ServiceName[];
        if (body.services === undefined) {
          services = Array.from(parseEnabledServices('all'));
        } else {
          if (!Array.isArray(body.services)) {
            return json(res, 400, { ok: false, error: 'services must be an array of module names.' });
          }
          if (body.services.length === 0) {
            return json(res, 400, { ok: false, error: 'Select at least one module.' });
          }
          const allowed = new Set<string>(ALL_SERVICES);
          const normalized: ServiceName[] = [];
          const seen = new Set<string>();
          const unknown: string[] = [];
          for (const entry of body.services) {
            if (typeof entry !== 'string') {
              return json(res, 400, { ok: false, error: 'Each service must be a string.' });
            }
            const name = entry.trim().toLowerCase();
            if (!allowed.has(name)) {
              unknown.push(entry);
            } else if (!seen.has(name)) {
              seen.add(name);
              normalized.push(name as ServiceName);
            }
          }
          if (unknown.length > 0) {
            return json(res, 400, {
              ok: false,
              error: `Unknown service(s): ${unknown.slice(0, 10).join(', ')}`,
            });
          }
          services = normalized;
        }
        const writeEnabled = Boolean(body.writeEnabled);
        const mode = body.compactMode ? 'compact' : 'full';
        const cfgPath = claudeDesktopConfigPath();
        const existing = (await readIfExists(cfgPath))?.toString('utf8');
        const next = mergeDesktopConfig(existing, buildServerEntry({ services, writeEnabled, mode }));
        await writeFileAtomic(cfgPath, next);
        json(res, 200, { ok: true, path: cfgPath });
      } catch (e) {
        const status = e instanceof LocalBodyError ? e.status : 400;
        json(res, status, { ok: false, error: (e as Error).message });
      }
      return;
    }

    json(res, 404, { error: 'Not found' });
      } catch {
        if (!res.headersSent) {
          json(res, 500, { ok: false, error: 'Internal server error.' });
        } else if (!res.writableEnded) {
          res.end();
        }
      }
    })();
  });

  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 64;

  return server;
}

export async function runLocalUi(port = 4317, log: (s: string) => void = (s) => process.stderr.write(`${s}\n`)): Promise<Server> {
  const server = createLocalSetupApp(port);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  log(`DK-MCP local setup UI running on http://127.0.0.1:${port}`);
  log('Loopback only (127.0.0.1): your bank keys and sessions stay encrypted on this machine.');
  return server;
}
