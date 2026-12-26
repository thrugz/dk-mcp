/**
 * Local-only Chromium browser runner for Facebook Marketplace (experimental).
 *
 * Never runs on hosted dkmcp.dk. Uses the user's already-installed local Chromium
 * browser via `playwright-core` (reusing `findBrowser` from `dba/login.ts`).
 *
 * Modes:
 *   - `logged_out`: Fresh ephemeral temp profile (deleted on close). Zero FB login,
 *     zero risk to a personal Facebook account. May hit EU login walls depending on IP.
 *   - `profile`:    Dedicated persistent local Chromium profile (`~/.config/dk-mcp/fb-profile`,
 *     mode 0700) populated once via `dk-mcp login facebook`.
 *   - `auto`:       Uses `profile` if the user explicitly ran `dk-mcp login facebook`,
 *     otherwise tries `logged_out`.
 *
 * Polite personal use only:
 *   - Serialised queue (one navigation at a time)
 *   - Minimum 4 s gap between live loads + 5-minute bounded cache
 *   - Read-only (no messaging, posting, or background polling)
 *   - Idle headless browser automatically closes after 2 minutes
 */

import { existsSync, realpathSync, rmSync, statSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import type { BrowserContext, Locator, Page, Response as PwResponse } from 'playwright-core';
import { setBoundedCache } from '../../core/http-guard.js';
import { findBrowser } from '../dba/login.js';
import { readIfExists, writeFileAtomic } from '../dba/store/files.js';
import {
  FB_BASE,
  FB_CONDITION_LABELS,
  FbAdStatusFilter,
  FbConditionInput,
  FbInboxThread,
  FbListing,
  FbListingDetail,
  FbMyAd,
  FbSort,
  FbThreadMessage,
  buildMarketplaceSearchUrl,
  detectAccessBlock,
  detectMessengerPinPrompt,
  extractJsonScripts,
  extractMarketplaceListingDetail,
  extractMarketplaceListings,
  extractMarketplaceThreads,
  extractMySellingListings,
  extractThreadMessages,
  hasForeignMarketplaceItemLink,
  isMarketplaceThreadContext,
  normalizeMarketplaceItemUrl,
  normalizeMessengerThreadUrl,
  parseGraphqlBody,
  parsePriceAmount,
  validateLocalPhotoPaths,
} from './parser.js';

export type FbAuthMode = 'auto' | 'logged_out' | 'profile';

export interface FbSearchOptions {
  query: string;
  city?: string;
  minPrice?: number;
  maxPrice?: number;
  sort?: FbSort;
  daysSinceListed?: number;
  includeSold?: boolean;
  limit?: number;
  mode?: FbAuthMode;
  headful?: boolean;
}

export interface FbSearchResult {
  items: FbListing[];
  usedMode: 'logged_out' | 'profile';
  searchUrl: string;
  cached: boolean;
}

export interface FbListingResult {
  detail: FbListingDetail;
  usedMode: 'logged_out' | 'profile';
  cached: boolean;
}

export interface FbMyAdsResult {
  items: FbMyAd[];
  cached: boolean;
}

export interface FbDraftAdInput {
  title: string;
  price: number;
  description?: string;
  condition?: FbConditionInput;
  category?: string;
  location?: string;
  photos?: string[];
}

export interface FbDraftAdResult {
  url: string;
  filled: string[];
  needsManual: string[];
  photoCount: number;
  windowOpen: boolean;
}

export type FbMarkSoldAction = 'mark_sold' | 'mark_available';

export interface FbMarkSoldResult {
  id: string;
  url: string;
  action: FbMarkSoldAction;
  buttonClicked: string;
}

export interface FbInboxResult {
  threads: FbInboxThread[];
  pinPromptDetected: boolean;
  cached: boolean;
}

export interface FbThreadResult {
  threadId: string;
  url: string;
  messages: FbThreadMessage[];
  pinPromptDetected: boolean;
}

export interface FbReplyResult {
  threadId: string;
  url: string;
  sent: boolean;
}

export interface FbClientHooks {
  fetchPage?: FbPageFetcher;
  draftAd?: (input: FbDraftAdInput, validPhotos: string[]) => Promise<FbDraftAdResult>;
  markSold?: (id: string, url: string, action: FbMarkSoldAction) => Promise<FbMarkSoldResult>;
  replyToThread?: (threadId: string, url: string, message: string) => Promise<FbReplyResult>;
}

const MIN_GAP_MS = 4_000;
const CACHE_TTL_MS = 5 * 60_000;
const MY_ADS_CACHE_TTL_MS = 60_000;
const INBOX_CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 50;
const NAV_TIMEOUT_MS = 20_000;
const IDLE_CLOSE_MS = 2 * 60_000;
const LOGIN_TIMEOUT_MS = 10 * 60_000;
const MAX_GQL_RESPONSES = 30;
const MAX_GQL_BYTES = 4_000_000;
const CHROMIUM_LAUNCH_ARGS = ['--hide-crash-restore-bubble', '--no-first-run', '--no-default-browser-check'];

export function fbProfileDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.DK_FB_PROFILE_DIR?.trim() || join(homedir(), '.config', 'dk-mcp', 'fb-profile');
}

function profileMarkerPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(fbProfileDir(env), 'dk-mcp-profile.json');
}

export async function getFbProfileInfo(
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ savedAt: string } | undefined> {
  const buf = await readIfExists(profileMarkerPath(env));
  if (!buf) return undefined;
  try {
    const parsed = JSON.parse(buf.toString('utf8')) as { savedAt?: unknown };
    if (typeof parsed.savedAt === 'string') return { savedAt: parsed.savedAt };
  } catch {
    // corrupt marker
  }
  return undefined;
}

export function hasFbProfileSync(env: NodeJS.ProcessEnv = process.env): boolean {
  return existsSync(profileMarkerPath(env));
}

export async function deleteFbProfile(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await rm(fbProfileDir(env), { recursive: true, force: true });
}

export function resolveFbBrowser(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const override = env.DK_FB_BROWSER?.trim();
  if (override) {
    if (!existsSync(override)) {
      throw new Error(`DK_FB_BROWSER points to ${override}, which does not exist.`);
    }
    return override;
  }
  return findBrowser({ env });
}

async function importPlaywright(): Promise<typeof import('playwright-core')> {
  try {
    return await import('playwright-core');
  } catch {
    throw new Error('playwright-core is not installed. Run `npm install` in the dk-mcp folder.');
  }
}

/**
 * Interactive local login for the optional dedicated Facebook Marketplace browser profile.
 * Opens a real Chromium window using `~/.config/dk-mcp/fb-profile` (0700).
 * Nothing is typed for you and no credentials leave your computer.
 */
export async function loginFacebook(
  log: (s: string) => void = (s) => process.stderr.write(`${s}\n`),
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const pw = await importPlaywright();
  const executablePath = resolveFbBrowser(env);
  const dir = fbProfileDir(env);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => undefined);

  log('⚠️  Experimental local-only Facebook Marketplace profile');
  log('   Automating a logged-in Facebook session is against Meta ToS and can trigger');
  log('   security checkpoints if overused. Use low-volume personal searches only.');
  log(`   Profile directory (local only, 0700): ${dir}`);

  const ctx = await pw.chromium
    .launchPersistentContext(dir, {
      ...(executablePath ? { executablePath } : {}),
      headless: false,
      viewport: null,
      locale: 'da-DK',
      args: CHROMIUM_LAUNCH_ARGS,
    })
    .catch((e: Error) => {
      throw new Error(
        `Could not open a browser for Facebook login (${e.message.split('\n')[0]}). ` +
          'Set DK_FB_BROWSER to a Chromium-based browser path, or run `npx playwright-core install chromium`.',
      );
    });

  if (executablePath) log(`Using ${executablePath.split(/[\\/]/).pop()}.`);
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await closeExtraBlankTabs(ctx, page);
    await page.goto(`${FB_BASE}/marketplace/`, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS }).catch(() => undefined);
    log('Log in to Facebook in the browser window that opened (accept cookies/2FA as usual). Waiting up to 10 minutes...');
    const deadline = Date.now() + LOGIN_TIMEOUT_MS;
    let loggedIn = false;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      if (page.isClosed()) throw new Error('The Facebook login window was closed before login completed.');
      const cookies = await ctx.cookies('https://www.facebook.com').catch(() => []);
      const hasUser = cookies.some((c) => c.name === 'c_user' && /^\d+$/.test(c.value));
      const hasXs = cookies.some((c) => c.name === 'xs' && c.value.length > 0);
      if (hasUser && hasXs && !/\/(login|checkpoint|two_step_verification)/i.test(page.url())) {
        loggedIn = true;
        break;
      }
    }
    if (!loggedIn) throw new Error('Timed out waiting for Facebook login.');
    await writeFileAtomic(
      profileMarkerPath(env),
      JSON.stringify({ v: 1, savedAt: new Date().toISOString(), mode: 'local-profile' }, null, 2),
    );
    log('Facebook Marketplace local profile saved. Searches in dk-mcp will reuse this profile locally.');
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

async function closeExtraBlankTabs(ctx: BrowserContext, keepPage: Page): Promise<void> {
  for (const p of ctx.pages()) {
    if (p === keepPage) continue;
    const u = p.url();
    if (!u || u === 'about:blank' || u === 'chrome://newtab/' || u === 'brave://newtab/') {
      await p.close().catch(() => undefined);
    }
  }
}

async function dismissOverlays(page: Page): Promise<void> {
  // Prefer essential-only cookie consent in DA/EN, then dismiss promotional login modal if shown.
  const buttonPatterns = [
    /^Afvis valgfrie cookies$/i,
    /^Kun nødvendige cookies$/i,
    /^Decline optional cookies$/i,
    /^Only allow essential cookies$/i,
    /^Tillad alle cookies$/i,
    /^Allow all cookies$/i,
  ];
  for (const rx of buttonPatterns) {
    const btn = page.getByRole('button', { name: rx }).first();
    if (await btn.isVisible({ timeout: 350 }).catch(() => false)) {
      await btn.click({ timeout: 1500 }).catch(() => undefined);
      await page.waitForTimeout(400);
      break;
    }
  }
  const closeSelectors = ['div[aria-label="Luk"]', 'div[aria-label="Close"]', 'button[aria-label="Luk"]', 'button[aria-label="Close"]'];
  for (const sel of closeSelectors) {
    const el = page.locator(sel).first();
    if (await el.isVisible({ timeout: 300 }).catch(() => false)) {
      await el.click({ timeout: 1000 }).catch(() => undefined);
      await page.waitForTimeout(300);
      break;
    }
  }
}

async function extractDomFallbackListings(page: Page): Promise<FbListing[]> {
  const raw = await page
    .evaluate(() => {
      const anchors = Array.from(document.querySelectorAll('a[href*="/marketplace/item/"]'));
      const seen = new Set<string>();
      const out: Array<{ id: string; text: string; img?: string }> = [];
      for (const a of anchors) {
        const href = a.getAttribute('href') || '';
        const m = href.match(/\/marketplace\/item\/(\d{5,25})/);
        if (!m || !m[1] || seen.has(m[1])) continue;
        seen.add(m[1]);
        const text = (a.textContent || '').trim();
        const img = a.querySelector('img')?.getAttribute('src') || undefined;
        if (text) out.push({ id: m[1], text, img });
      }
      return out;
    })
    .catch(() => []);

  const listings: FbListing[] = [];
  for (const row of raw) {
    const lines = row.text
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!lines.length) continue;
    const priceLine = lines.find((l) => /(\bkr\.?\b|dkk|gratis|free|\d)/i.test(l) && l.length < 32);
    const title = lines.find((l) => l !== priceLine) ?? lines[0]!;
    const location = lines.find((l) => l !== priceLine && l !== title);
    listings.push({
      id: row.id,
      title,
      url: `${FB_BASE}/marketplace/item/${row.id}/`,
      price: parsePriceAmount(undefined, priceLine),
      formattedPrice: priceLine,
      currency: 'DKK',
      location,
      isSold: false,
      isPending: false,
      deliveryTypes: [],
      image: row.img,
    });
  }
  return listings;
}

async function isMarketplaceFolderActive(page: Page): Promise<boolean> {
  const url = page.url();
  if (/\/messages\/marketplace(?:\/|$|\?)|\/marketplace\/inbox(?:\/|$|\?)/i.test(url)) {
    return true;
  }
  return await page
    .evaluate(() => {
      // Only treat Messenger as showing the Marketplace folder when a Marketplace sub-heading
      // appears inside the sidebar navigation (never the top Facebook banner)
      const headings = Array.from(document.querySelectorAll('[role="navigation"] h1, [role="navigation"] h2, [role="main"] h1, [role="main"] h2'));
      return headings.some((h) => !h.closest('[role="banner"]') && /^marketplace$/i.test((h.textContent || '').trim()));
    })
    .catch(() => false);
}

async function openMarketplaceFolderIfNeeded(page: Page): Promise<boolean> {
  if (await isMarketplaceFolderActive(page)) return true;
  // Look inside Messenger's Chats sidebar/grid for a Marketplace folder row (never the top Facebook nav bar app_tab)
  const folderRow = page
    .locator('[role="grid"] [role="row"], [role="navigation"] [role="button"], [role="navigation"] a:not([href*="ref=app_tab"])')
    .filter({ hasText: /^\s*Marketplace\b/i })
    .first();
  if (await folderRow.isVisible({ timeout: 2_500 }).catch(() => false)) {
    const inBanner = await folderRow.evaluate((el) => Boolean(el.closest('[role="banner"]'))).catch(() => true);
    if (!inBanner) {
      await folderRow.click({ timeout: 2_500 }).catch(() => undefined);
      await page.waitForTimeout(1_500);
    }
  }
  return await isMarketplaceFolderActive(page);
}

async function extractDomFallbackThreads(page: Page): Promise<FbInboxThread[]> {
  // Privacy guard: NEVER scrape DOM thread links outside the dedicated Marketplace inbox view
  if (!(await isMarketplaceFolderActive(page))) return [];

  const raw = await page
    .evaluate(() => {
      const hasMpHeading = (el: Element | null) =>
        Boolean(
          el &&
            Array.from(el.querySelectorAll('h1, h2')).some(
              (h) => !h.closest('[role="banner"]') && /^marketplace$/i.test((h.textContent || '').trim()),
            ),
        );
      const navs = Array.from(document.querySelectorAll('[role="navigation"]')).filter(
        (n) => !n.closest('[role="banner"]'),
      );
      const main = document.querySelector('[role="main"]');
      const dedicatedUrl = /\/messages\/marketplace(?:\/|$|\?)|\/marketplace\/inbox(?:\/|$|\?)/i.test(
        window.location.pathname,
      );
      // Prefer the Messenger sidebar that explicitly shows the Marketplace folder heading
      const mpContainer =
        navs.find((n) => hasMpHeading(n)) ??
        (hasMpHeading(main) ? main : dedicatedUrl ? main : null);
      if (!mpContainer) return [];
      const anchors = Array.from(
        mpContainer.querySelectorAll('a[href*="/messages/t/"], a[href*="/messages/e2ee/t/"], a[href*="/marketplace/inbox/"]'),
      );
      const seen = new Set<string>();
      const out: Array<{ id: string; isE2ee: boolean; lines: string[]; unread: boolean }> = [];
      for (const a of anchors) {
        const href = a.getAttribute('href') || '';
        const e2eeMatch = href.match(/\/messages\/e2ee\/t\/(\d{5,25})/);
        const m =
          e2eeMatch ??
          href.match(/\/messages\/t\/(\d{5,25})/) ??
          href.match(/\/marketplace\/inbox\/(\d{5,25})/);
        if (!m || !m[1] || seen.has(m[1])) continue;
        seen.add(m[1]);
        const text = ((a as HTMLElement).innerText || a.textContent || '').trim();
        const lines = text
          .split(/\n+/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (!lines.length) continue;
        const aria = (a.getAttribute('aria-label') || '').toLowerCase();
        const hasUnreadDot = Boolean(a.querySelector('[aria-label*="ulæst" i], [aria-label*="unread" i]'));
        const unread = hasUnreadDot || /ulæst|unread/.test(aria);
        out.push({ id: m[1], isE2ee: Boolean(e2eeMatch), lines, unread });
      }
      return out;
    })
    .catch(() => []);

  return raw.map((row) => ({
    threadId: row.id,
    url: row.isE2ee ? `${FB_BASE}/messages/e2ee/t/${row.id}/` : `${FB_BASE}/messages/t/${row.id}/`,
    title: row.lines[0] ?? `Thread ${row.id}`,
    snippet: row.lines[1],
    timeLabel: row.lines.length > 2 ? row.lines[row.lines.length - 1] : undefined,
    unread: row.unread,
  }));
}

async function extractDomFallbackMessages(page: Page): Promise<FbThreadMessage[]> {
  const raw = await page
    .evaluate(() => {
      // Strictly anchor to [role="main"] so we never scrape the left-hand Chats sidebar grid
      const main = document.querySelector('[role="main"]');
      if (!main) return [];
      const scope =
        main.querySelector('[data-scope="messages_table"]') ??
        main.querySelector('[role="grid"][aria-label]') ??
        main;
      const rows = Array.from(scope.querySelectorAll('[role="row"], [data-scope="messages_table"] [dir="auto"]'));
      const seen = new Set<string>();
      const out: Array<{ text: string; sender?: string }> = [];
      for (const row of rows) {
        // Pick leaf message bubbles (`dir="auto"`) inside each row to avoid chrome/buttons
        const bubbles = row.matches('[dir="auto"]')
          ? [row]
          : Array.from(row.querySelectorAll('[dir="auto"]'));
        const heading = row.querySelector('h4, h5, span[role="presentation"]')?.textContent?.trim();
        for (const b of bubbles) {
          if (b.closest('button, [role="button"], [role="textbox"]')) continue;
          const t = (b.textContent || '').trim();
          if (!t || t.length < 1 || t.length > 4000) continue;
          if (/^(sendt|sent|leveret|delivered|set|seen|skriv en besked|write a message|aa)$/i.test(t)) continue;
          const key = `${heading ?? ''}|${t}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ text: t, sender: heading && heading !== t ? heading : undefined });
        }
      }
      return out.slice(-40);
    })
    .catch(() => []);

  return raw.map((r) => ({ sender: r.sender, text: r.text }));
}

export interface FbPageSnapshot {
  finalUrl: string;
  html: string;
  graphqlPayloads: unknown[];
  domFallbackListings: FbListing[];
  domFallbackThreads?: FbInboxThread[];
  domFallbackMessages?: FbThreadMessage[];
  usedMode: 'logged_out' | 'profile';
}

export type FbPageFetcher = (url: string, opts: { mode: 'logged_out' | 'profile'; headful?: boolean }) => Promise<FbPageSnapshot>;

export class FacebookMarketplaceClient {
  private lastFetchAt = 0;
  private queue: Promise<void> = Promise.resolve();
  private searchCache = new Map<string, { at: number; value: FbSearchResult }>();
  private detailCache = new Map<string, { at: number; value: FbListingResult }>();
  private myAdsCache = new Map<string, { at: number; value: FbMyAdsResult }>();
  private inboxCache = new Map<string, { at: number; value: FbInboxResult }>();
  private knownMarketplaceThreads = new Map<string, FbInboxThread>();

  // Warm pooled Chromium context (reused across calls for up to IDLE_CLOSE_MS)
  private ctx?: BrowserContext;
  private ctxMode?: 'logged_out' | 'profile';
  private ctxHeadful?: boolean;
  private tempProfileDir?: string;
  private idleTimer?: NodeJS.Timeout;
  private exitCleanup?: () => void;
  private activeDraftCtx?: BrowserContext;
  private readonly hooks: FbClientHooks;

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    hooksOrFetcher?: FbPageFetcher | FbClientHooks,
  ) {
    this.hooks = typeof hooksOrFetcher === 'function' ? { fetchPage: hooksOrFetcher } : (hooksOrFetcher ?? {});
  }

  getCachedMarketplaceThread(threadId: string): FbInboxThread | undefined {
    return this.knownMarketplaceThreads.get(threadId);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    this.clearIdleTimer();
    const run = this.queue.then(
      () => {
        this.clearIdleTimer();
        return fn();
      },
      () => {
        this.clearIdleTimer();
        return fn();
      },
    );
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private resolveMode(requested: FbAuthMode = 'auto'): 'logged_out' | 'profile' {
    if (requested === 'logged_out') return 'logged_out';
    if (requested === 'profile') {
      if (!hasFbProfileSync(this.env)) {
        throw new Error('No local Facebook profile saved yet. Run `dk-mcp login facebook` first, or use mode="logged_out".');
      }
      return 'profile';
    }
    return hasFbProfileSync(this.env) ? 'profile' : 'logged_out';
  }

  private requireProfile(): void {
    if (!hasFbProfileSync(this.env)) {
      throw new Error(
        'Full mode requires a local Facebook browser profile. Run `dk-mcp login facebook` first (Lookup search/details still work without logging in).',
      );
    }
  }

  private scheduleIdleClose(): void {
    this.clearIdleTimer();
    const timer = setTimeout(() => {
      if (this.idleTimer !== timer) return;
      this.idleTimer = undefined;
      void this.enqueue(async () => {
        if (!this.idleTimer && !this.activeDraftCtx) {
          await this.close();
        }
      });
    }, IDLE_CLOSE_MS);
    timer.unref();
    this.idleTimer = timer;
  }

  async close(): Promise<void> {
    this.clearIdleTimer();
    if (this.exitCleanup) {
      process.off('exit', this.exitCleanup);
      this.exitCleanup = undefined;
    }
    const ctx = this.ctx;
    const draftCtx = this.activeDraftCtx;
    const tmp = this.tempProfileDir;
    this.ctx = undefined;
    this.ctxMode = undefined;
    this.ctxHeadful = undefined;
    this.activeDraftCtx = undefined;
    this.tempProfileDir = undefined;
    if (ctx) await ctx.close().catch(() => undefined);
    if (draftCtx && draftCtx !== ctx) await draftCtx.close().catch(() => undefined);
    if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }

  private async ensureContext(mode: 'logged_out' | 'profile', headful = false): Promise<BrowserContext> {
    this.clearIdleTimer();
    if (mode === 'profile' && this.activeDraftCtx) {
      throw new Error(
        'A Facebook Marketplace draft browser window is currently open on your local profile. Finish or close that window before running another Full-mode command.',
      );
    }
    if (this.ctx && this.ctxMode === mode && this.ctxHeadful === headful) {
      return this.ctx;
    }
    await this.close();
    const pw = await importPlaywright();
    const executablePath = resolveFbBrowser(this.env);

    let dir: string;
    if (mode === 'profile') {
      dir = fbProfileDir(this.env);
      await mkdir(dir, { recursive: true, mode: 0o700 });
    } else {
      dir = await mkdtemp(join(tmpdir(), 'dk-mcp-fb-'));
      this.tempProfileDir = dir;
      this.exitCleanup = () => {
        try {
          rmSync(dir, { recursive: true, force: true });
        } catch {
          // best-effort cleanup
        }
      };
      process.once('exit', this.exitCleanup);
    }

    const ctx = await pw.chromium
      .launchPersistentContext(dir, {
        ...(executablePath ? { executablePath } : {}),
        headless: !headful,
        locale: 'da-DK',
        viewport: { width: 1280, height: 900 },
        args: CHROMIUM_LAUNCH_ARGS,
      })
      .catch(async (e: Error) => {
        if (this.exitCleanup) {
          process.off('exit', this.exitCleanup);
          this.exitCleanup = undefined;
        }
        if (this.tempProfileDir) {
          await rm(this.tempProfileDir, { recursive: true, force: true }).catch(() => undefined);
          this.tempProfileDir = undefined;
        }
        throw new Error(
          `Could not launch local Chromium for Facebook Marketplace (${e.message.split('\n')[0]}). ` +
            'Set DK_FB_BROWSER to a Chromium-based browser path, or run `npx playwright-core install chromium`.',
        );
      });

    this.ctx = ctx;
    this.ctxMode = mode;
    this.ctxHeadful = headful;
    ctx.once('close', () => {
      if (this.ctx === ctx) {
        this.ctx = undefined;
        this.ctxMode = undefined;
        this.ctxHeadful = undefined;
      }
    });
    return ctx;
  }

  private async fetchPage(url: string, opts: { mode: 'logged_out' | 'profile'; headful?: boolean }): Promise<FbPageSnapshot> {
    if (this.hooks.fetchPage) return this.hooks.fetchPage(url, opts);

    const wait = this.lastFetchAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));

    const ctx = await this.ensureContext(opts.mode, Boolean(opts.headful));
    const page = await ctx.newPage();
    await closeExtraBlankTabs(ctx, page);
    const graphqlPayloads: unknown[] = [];
    const pendingReads: Promise<void>[] = [];

    const onResponse = (res: PwResponse) => {
      if (graphqlPayloads.length >= MAX_GQL_RESPONSES) return;
      const resUrl = res.url();
      if (!/^https:\/\/(?:www\.|m\.)?facebook\.com\/api\/graphql\/?/i.test(resUrl)) return;
      if (res.status() < 200 || res.status() >= 300) return;
      const p = res
        .text()
        .then((body) => {
          if (body.length > MAX_GQL_BYTES) return;
          for (const parsed of parseGraphqlBody(body)) {
            if (graphqlPayloads.length < MAX_GQL_RESPONSES) graphqlPayloads.push(parsed);
          }
        })
        .catch(() => undefined);
      pendingReads.push(p);
    };

    const isThreadUrl = /\/messages\/(?:e2ee\/)?t\/\d+/i.test(url);
    const isInboxUrl = !isThreadUrl && /\/(?:marketplace\/inbox|messages(?:\/marketplace)?\/?$)/i.test(url);

    page.on('response', onResponse);
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
      await dismissOverlays(page);
      if (isInboxUrl) {
        await page.waitForTimeout(1_500);
        await openMarketplaceFolderIfNeeded(page);
        await page
          .waitForSelector('a[href*="/messages/t/"], a[href*="/messages/e2ee/t/"], a[href*="/marketplace/inbox/"]', {
            timeout: 8_000,
          })
          .catch(() => undefined);
        await page.waitForTimeout(1_500);
      } else if (isThreadUrl) {
        await page
          .waitForSelector('[role="row"], [data-scope="messages_table"], div[role="textbox"]', { timeout: 8_000 })
          .catch(() => undefined);
        await page.waitForTimeout(1_200);
      } else {
        // Wait briefly for Marketplace hydration / item anchors to appear
        await page.waitForSelector('a[href*="/marketplace/item/"]', { timeout: 5_000 }).catch(() => undefined);
        await page.waitForTimeout(1_000);
      }
      if (pendingReads.length > 0) {
        let readsTimer: NodeJS.Timeout | undefined;
        try {
          await Promise.race([
            Promise.allSettled(pendingReads),
            new Promise<void>((resolveTimeout) => {
              readsTimer = setTimeout(resolveTimeout, 3_000);
              readsTimer.unref();
            }),
          ]);
        } finally {
          if (readsTimer) clearTimeout(readsTimer);
        }
      }

      const finalUrl = page.url();
      const html = await page.content();
      const domFallbackListings = isInboxUrl || isThreadUrl ? [] : await extractDomFallbackListings(page);
      const domFallbackThreads = isInboxUrl ? await extractDomFallbackThreads(page) : undefined;
      const domFallbackMessages = isThreadUrl ? await extractDomFallbackMessages(page) : undefined;
      this.lastFetchAt = Date.now();
      return {
        finalUrl,
        html,
        graphqlPayloads,
        domFallbackListings,
        domFallbackThreads,
        domFallbackMessages,
        usedMode: opts.mode,
      };
    } finally {
      page.off('response', onResponse);
      await page.close().catch(() => undefined);
      this.scheduleIdleClose();
    }
  }

  async search(opts: FbSearchOptions): Promise<FbSearchResult> {
    const searchUrl = buildMarketplaceSearchUrl(opts);
    const usedMode = this.resolveMode(opts.mode);
    const cacheKey = JSON.stringify({
      searchUrl,
      usedMode,
      minPrice: opts.minPrice,
      maxPrice: opts.maxPrice,
      includeSold: Boolean(opts.includeSold),
      limit: opts.limit ?? 15,
    });
    const hit = this.searchCache.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return { ...hit.value, cached: true };
    }

    return this.enqueue(async () => {
      const hit2 = this.searchCache.get(cacheKey);
      if (hit2 && Date.now() - hit2.at < CACHE_TTL_MS) {
        return { ...hit2.value, cached: true };
      }

      const snap = await this.fetchPage(searchUrl, { mode: usedMode, headful: opts.headful });
      const payloads = [...snap.graphqlPayloads, ...extractJsonScripts(snap.html)];
      let items = extractMarketplaceListings(payloads, {
        minPrice: opts.minPrice,
        maxPrice: opts.maxPrice,
        includeSold: opts.includeSold,
        limit: opts.limit ?? 15,
      });

      if (!items.length && snap.domFallbackListings.length) {
        items = snap.domFallbackListings
          .filter((i) => (opts.minPrice === undefined || i.price === undefined || i.price >= opts.minPrice))
          .filter((i) => (opts.maxPrice === undefined || i.price === undefined || i.price <= opts.maxPrice))
          .slice(0, opts.limit ?? 15);
      }

      if (!items.length) {
        const block = detectAccessBlock(snap.finalUrl, snap.html);
        if (block === 'checkpoint') {
          throw new Error(
            'Facebook triggered a security checkpoint on your local browser profile. Open Facebook manually in your browser to clear it, and avoid frequent automated searches.',
          );
        }
        if (block === 'login_wall') {
          throw new Error(
            usedMode === 'logged_out'
              ? 'Facebook Marketplace showed a login wall for logged-out access from this IP/region. To opt in with a dedicated local browser profile (note Meta ToS & checkpoint risk), run `dk-mcp login facebook`.'
              : 'Facebook asked to log in again on your local profile. Re-run `dk-mcp login facebook` to refresh the local browser session.',
          );
        }
      }

      const value: FbSearchResult = { items, usedMode: snap.usedMode, searchUrl, cached: false };
      setBoundedCache(this.searchCache, cacheKey, { at: Date.now(), value }, MAX_CACHE_ENTRIES);
      return value;
    });
  }

  async getListing(urlOrId: string, opts: { mode?: FbAuthMode; headful?: boolean } = {}): Promise<FbListingResult> {
    const { id, url } = normalizeMarketplaceItemUrl(urlOrId);
    const usedMode = this.resolveMode(opts.mode);
    const cacheKey = `${usedMode}:${id}`;
    const hit = this.detailCache.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return { ...hit.value, cached: true };
    }

    return this.enqueue(async () => {
      const hit2 = this.detailCache.get(cacheKey);
      if (hit2 && Date.now() - hit2.at < CACHE_TTL_MS) {
        return { ...hit2.value, cached: true };
      }

      const snap = await this.fetchPage(url, { mode: usedMode, headful: opts.headful });
      const payloads = [...snap.graphqlPayloads, ...extractJsonScripts(snap.html)];
      const detail = extractMarketplaceListingDetail(payloads, id);
      if (!detail) {
        const block = detectAccessBlock(snap.finalUrl, snap.html);
        if (block === 'checkpoint') {
          throw new Error(
            'Facebook triggered a security checkpoint on your local browser profile. Open Facebook manually to resolve it before retrying.',
          );
        }
        if (block === 'login_wall') {
          throw new Error(
            usedMode === 'logged_out'
              ? 'Facebook Marketplace required login to view this listing. Run `dk-mcp login facebook` if you want to opt in with a local browser profile.'
              : 'Your local Facebook browser session expired. Re-run `dk-mcp login facebook`.',
          );
        }
        throw new Error(`Could not extract listing details for Facebook Marketplace item ${id}. It may have been removed or changed format.`);
      }

      const value: FbListingResult = { detail, usedMode: snap.usedMode, cached: false };
      setBoundedCache(this.detailCache, cacheKey, { at: Date.now(), value }, MAX_CACHE_ENTRIES);
      return value;
    });
  }

  /**
   * Read the authenticated user's own Marketplace listings from `/marketplace/you/selling`.
   * Requires Full mode (`dk-mcp login facebook`).
   */
  async getMyAds(opts: { status?: FbAdStatusFilter; limit?: number; headful?: boolean } = {}): Promise<FbMyAdsResult> {
    this.requireProfile();
    const status = opts.status ?? 'all';
    const limit = opts.limit ?? 30;
    const cacheKey = `${status}:${limit}`;
    const hit = this.myAdsCache.get(cacheKey);
    if (hit && Date.now() - hit.at < MY_ADS_CACHE_TTL_MS) {
      return { ...hit.value, cached: true };
    }

    return this.enqueue(async () => {
      const hit2 = this.myAdsCache.get(cacheKey);
      if (hit2 && Date.now() - hit2.at < MY_ADS_CACHE_TTL_MS) {
        return { ...hit2.value, cached: true };
      }

      const snap = await this.fetchPage(`${FB_BASE}/marketplace/you/selling`, {
        mode: 'profile',
        headful: opts.headful,
      });
      const block = detectAccessBlock(snap.finalUrl, snap.html);
      if (block === 'checkpoint') {
        throw new Error(
          'Facebook triggered a security checkpoint on your local browser profile. Open Facebook manually to resolve it before retrying.',
        );
      }
      if (block === 'login_wall') {
        throw new Error('Your local Facebook browser session expired. Re-run `dk-mcp login facebook`.');
      }

      const payloads = [...snap.graphqlPayloads, ...extractJsonScripts(snap.html)];
      let items = extractMySellingListings(payloads, { status, limit });

      // DOM fallback if Facebook rendered cards outside standard JSON blobs
      if (!items.length && snap.domFallbackListings.length) {
        items = snap.domFallbackListings
          .map((i) => ({
            id: i.id,
            title: i.title,
            url: i.url,
            price: i.price,
            formattedPrice: i.formattedPrice,
            currency: i.currency,
            status: (i.isSold ? 'sold' : i.isPending ? 'pending' : 'active') as FbMyAdsResult['items'][number]['status'],
            image: i.image,
          }))
          .filter((i) => status === 'all' || i.status === status)
          .slice(0, limit);
      }

      const value: FbMyAdsResult = { items, cached: false };
      setBoundedCache(this.myAdsCache, cacheKey, { at: Date.now(), value }, 12);
      return value;
    });
  }

  /** Validate local photo paths before previewing or opening a draft ad. */
  validateDraftPhotos(photos?: string[]): string[] {
    if (!photos?.length) return [];
    return validateLocalPhotoPaths(photos, statSync, resolve, extname, {
      realpathFn: realpathSync,
      env: this.env,
    });
  }

  /**
   * Assisted visible-browser handoff: opens `/marketplace/create/item` in a visible
   * local Chromium window, uploads photos, fills title/price/category/condition/description,
   * and STOPS before clicking Publish so the user reviews and clicks Publish themselves.
   */
  async draftAd(input: FbDraftAdInput, opts: { waitForClose?: boolean } = {}): Promise<FbDraftAdResult> {
    this.requireProfile();
    const title = input.title.trim();
    if (!title) throw new Error('Listing title must not be empty.');
    if (!Number.isFinite(input.price) || input.price < 0) {
      throw new Error('Listing price must be a non-negative number in DKK.');
    }
    const validPhotos = this.validateDraftPhotos(input.photos);

    if (this.hooks.draftAd) {
      return this.hooks.draftAd({ ...input, title, price: Math.round(input.price) }, validPhotos);
    }

    return this.enqueue(async () => {
      if (this.activeDraftCtx) {
        throw new Error(
          'A Facebook Marketplace draft browser window is already open. Finish or close it before opening another draft.',
        );
      }
      // Close any headless context on fb-profile first so Chromium does not hit a profile lock.
      await this.close();

      const pw = await importPlaywright();
      const executablePath = resolveFbBrowser(this.env);
      const dir = fbProfileDir(this.env);
      await mkdir(dir, { recursive: true, mode: 0o700 });

      const ctx = await pw.chromium
        .launchPersistentContext(dir, {
          ...(executablePath ? { executablePath } : {}),
          headless: false,
          viewport: null,
          locale: 'da-DK',
          args: CHROMIUM_LAUNCH_ARGS,
        })
        .catch((e: Error) => {
          throw new Error(
            `Could not open local Chromium for Facebook Marketplace draft (${e.message.split('\n')[0]}). ` +
              'Set DK_FB_BROWSER to a Chromium-based browser path, or run `npx playwright-core install chromium`.',
          );
        });

      this.activeDraftCtx = ctx;
      ctx.once('close', () => {
        if (this.activeDraftCtx === ctx) this.activeDraftCtx = undefined;
      });

      try {
        const page = ctx.pages()[0] ?? (await ctx.newPage());
        await closeExtraBlankTabs(ctx, page);
        const createUrl = `${FB_BASE}/marketplace/create/item`;
        await page.goto(createUrl, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
        await dismissOverlays(page);
        await page.waitForTimeout(1_500);

        const html = await page.content();
        const block = detectAccessBlock(page.url(), html);
        if (block === 'checkpoint') {
          throw new Error(
            'Facebook triggered a security checkpoint on your local browser profile. Open Facebook manually to resolve it before drafting.',
          );
        }
        if (block === 'login_wall') {
          throw new Error('Your local Facebook browser session expired. Re-run `dk-mcp login facebook`.');
        }

        const filled: string[] = [];
        const needsManual: string[] = [];

        // 1. Photos
        if (validPhotos.length) {
          const fileInput = page.locator('input[type="file"][accept*="image"]').first();
          const uploaded = await fileInput
            .setInputFiles(validPhotos, { timeout: 5_000 })
            .then(() => true)
            .catch(() => false);
          if (uploaded) {
            filled.push(`photos (${validPhotos.length})`);
            await page.waitForTimeout(800);
          } else {
            needsManual.push('photos');
          }
        }

        // 2. Title
        if (await tryFillField(page, /^(Titel|Title)$/i, title)) {
          filled.push('title');
        } else {
          needsManual.push('title');
        }

        // 3. Price (DKK integer)
        if (await tryFillField(page, /^(Pris|Price)$/i, String(Math.round(input.price)))) {
          filled.push('price');
        } else {
          needsManual.push('price');
        }

        // 4. Category (optional)
        if (input.category?.trim()) {
          if (await tryPickDropdown(page, /^(Kategori|Category)$/i, [input.category.trim()])) {
            filled.push(`category (${input.category.trim()})`);
          } else {
            needsManual.push(`category ("${input.category.trim()}")`);
          }
        } else {
          needsManual.push('category (pick in browser)');
        }

        // 5. Condition (optional)
        if (input.condition) {
          if (await tryPickDropdown(page, /^(Stand|Condition)$/i, FB_CONDITION_LABELS[input.condition])) {
            filled.push(`condition (${input.condition})`);
          } else {
            needsManual.push(`condition (${input.condition})`);
          }
        }

        // Facebook collapses Description & Location under "More details" / "Flere detaljer"
        if (input.description?.trim() || input.location?.trim()) {
          await expandMoreDetailsIfNeeded(page);
        }

        // 6. Description (optional)
        if (input.description?.trim()) {
          if (await tryFillField(page, /^(Beskrivelse|Description)$/i, input.description.trim())) {
            filled.push('description');
          } else {
            needsManual.push('description');
          }
        }

        // 7. Location (optional — only override default if explicitly provided)
        if (input.location?.trim()) {
          if (await tryFillLocation(page, input.location.trim())) {
            filled.push(`location (${input.location.trim()})`);
          } else {
            needsManual.push(`location ("${input.location.trim()}")`);
          }
        }

        this.myAdsCache.clear();

        if (opts.waitForClose) {
          await new Promise<void>((resolveWait) => {
            ctx.once('close', () => resolveWait());
          });
        }

        return {
          url: page.url(),
          filled,
          needsManual,
          photoCount: validPhotos.length,
          windowOpen: !opts.waitForClose,
        };
      } catch (err) {
        if (this.activeDraftCtx === ctx) this.activeDraftCtx = undefined;
        await ctx.close().catch(() => undefined);
        throw err;
      }
    });
  }

  /**
   * Mark one of the user's own Marketplace listings as sold or available again via `/marketplace/you/selling`.
   * Requires Full mode (`dk-mcp login facebook`).
   */
  async markSold(
    urlOrId: string,
    action: FbMarkSoldAction,
    opts: { headful?: boolean } = {},
  ): Promise<FbMarkSoldResult> {
    this.requireProfile();
    const { id, url } = normalizeMarketplaceItemUrl(urlOrId);

    if (this.hooks.markSold) {
      const res = await this.hooks.markSold(id, url, action);
      this.myAdsCache.clear();
      return res;
    }

    return this.enqueue(async () => {
      const wait = this.lastFetchAt + MIN_GAP_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));

      const ctx = await this.ensureContext('profile', Boolean(opts.headful));
      const page = await ctx.newPage();
      await closeExtraBlankTabs(ctx, page);
      try {
        await page.goto(`${FB_BASE}/marketplace/you/selling`, {
          waitUntil: 'domcontentloaded',
          timeout: NAV_TIMEOUT_MS,
        });
        await dismissOverlays(page);
        await page.waitForSelector('a[href*="/marketplace/item/"]', { timeout: 6_000 }).catch(() => undefined);
        await page.waitForTimeout(1_000);

        const html = await page.content();
        const block = detectAccessBlock(page.url(), html);
        if (block === 'checkpoint') {
          throw new Error(
            'Facebook triggered a security checkpoint on your local browser profile. Open Facebook manually to resolve it before retrying.',
          );
        }
        if (block === 'login_wall') {
          throw new Error('Your local Facebook browser session expired. Re-run `dk-mcp login facebook`.');
        }

        const buttonPattern =
          action === 'mark_sold'
            ? /mark[eé]r som solgt|mark as sold/i
            : /mark[eé]r som tilgængelig|mark as available/i;

        // Locate the seller card containing this listing ID
        const itemLink = page.locator(`a[href*="/marketplace/item/${id}"]`).first();
        if (!(await itemLink.isVisible({ timeout: 4_000 }).catch(() => false))) {
          throw new Error(
            `Could not find listing ${id} on your /marketplace/you/selling page. Check fb_marketplace_my_ads first or scroll/manage it directly on Facebook.`,
          );
        }

        // Walk up to the nearest card container that strictly contains only the target listing ID
        let clickedLabel: string | undefined;
        for (let depth = 1; depth <= 6; depth++) {
          const ancestor = itemLink.locator(`xpath=ancestor::div[${depth}]`);
          const hrefs = await ancestor
            .locator('a[href*="/marketplace/item/"]')
            .evaluateAll((els) => els.map((el) => el.getAttribute('href') || ''))
            .catch(() => [] as string[]);
          if (hasForeignMarketplaceItemLink(hrefs, id)) {
            break;
          }
          const btn = ancestor.getByRole('button', { name: buttonPattern }).first();
          if (await btn.isVisible({ timeout: 400 }).catch(() => false)) {
            clickedLabel = (await btn.innerText().catch(() => '')).trim() || action;
            await btn.click({ timeout: 3_000 });
            break;
          }
        }

        // Fallback: some layouts tuck "Mark as sold / available" under the card's More options ("...") menu
        if (!clickedLabel) {
          for (let depth = 1; depth <= 6; depth++) {
            const ancestor = itemLink.locator(`xpath=ancestor::div[${depth}]`);
            const hrefs = await ancestor
              .locator('a[href*="/marketplace/item/"]')
              .evaluateAll((els) => els.map((el) => el.getAttribute('href') || ''))
              .catch(() => [] as string[]);
            if (hasForeignMarketplaceItemLink(hrefs, id)) {
              break;
            }
            const menuBtn = ancestor
              .locator('[aria-haspopup="menu"], [role="button"][aria-label*="flere" i], [role="button"][aria-label*="more" i]')
              .first();
            if (await menuBtn.isVisible({ timeout: 400 }).catch(() => false)) {
              await menuBtn.click({ timeout: 2_500 }).catch(() => undefined);
              await page.waitForTimeout(500);
              const menuItem = page.getByRole('menuitem', { name: buttonPattern }).first();
              if (await menuItem.isVisible({ timeout: 1_500 }).catch(() => false)) {
                clickedLabel = (await menuItem.innerText().catch(() => '')).trim() || action;
                await menuItem.click({ timeout: 3_000 });
                break;
              }
              await page.keyboard.press('Escape').catch(() => undefined);
              break;
            }
          }
        }

        if (!clickedLabel) {
          throw new Error(
            `Found listing ${id} on /marketplace/you/selling, but no "${action === 'mark_sold' ? 'Mark as sold / Markér som solgt' : 'Mark as available / Markér som tilgængelig'}" button was visible (it may already have that status).`,
          );
        }

        await page.waitForTimeout(1_000);

        // Handle Facebook's optional post-sold survey dialog ("Where did you sell this item?")
        if (action === 'mark_sold') {
          const surveyChoices = [
            /vil helst ikke svare|rather not answer|spring over|skip/i,
            /på facebook|on facebook/i,
          ];
          for (const rx of surveyChoices) {
            const opt = page.getByRole('radio', { name: rx }).or(page.getByRole('button', { name: rx })).first();
            if (await opt.isVisible({ timeout: 500 }).catch(() => false)) {
              await opt.click({ timeout: 1_500 }).catch(() => undefined);
              await page.waitForTimeout(400);
              break;
            }
          }
          const finishBtn = page.getByRole('button', { name: /^(næste|next|færdig|done|send|submit|gem|save)$/i }).first();
          if (await finishBtn.isVisible({ timeout: 800 }).catch(() => false)) {
            await finishBtn.click({ timeout: 2_000 }).catch(() => undefined);
            await page.waitForTimeout(800);
          }
        }

        this.lastFetchAt = Date.now();
        this.myAdsCache.clear();
        return { id, url, action, buttonClicked: clickedLabel };
      } finally {
        await page.close().catch(() => undefined);
        this.scheduleIdleClose();
      }
    });
  }

  /**
   * List Facebook Marketplace buyer/seller message threads from `/marketplace/inbox`.
   * Does not open individual threads, so unread threads stay unread.
   * Requires Full mode (`dk-mcp login facebook`).
   */
  async getInbox(opts: { unreadOnly?: boolean; limit?: number; headful?: boolean } = {}): Promise<FbInboxResult> {
    this.requireProfile();
    const unreadOnly = Boolean(opts.unreadOnly);
    const limit = opts.limit ?? 20;
    const cacheKey = `${unreadOnly}:${limit}`;
    const hit = this.inboxCache.get(cacheKey);
    if (hit && Date.now() - hit.at < INBOX_CACHE_TTL_MS) {
      return { ...hit.value, cached: true };
    }

    return this.enqueue(async () => {
      const hit2 = this.inboxCache.get(cacheKey);
      if (hit2 && Date.now() - hit2.at < INBOX_CACHE_TTL_MS) {
        return { ...hit2.value, cached: true };
      }

      const snap = await this.fetchPage(`${FB_BASE}/messages/`, {
        mode: 'profile',
        headful: opts.headful,
      });
      const block = detectAccessBlock(snap.finalUrl, snap.html);
      if (block === 'checkpoint') {
        throw new Error(
          'Facebook triggered a security checkpoint on your local browser profile. Open Facebook manually to resolve it before retrying.',
        );
      }
      if (block === 'login_wall') {
        throw new Error('Your local Facebook browser session expired. Re-run `dk-mcp login facebook`.');
      }

      const pinPromptDetected = detectMessengerPinPrompt(snap.html);
      const payloads = [...snap.graphqlPayloads, ...extractJsonScripts(snap.html)];
      let allMpThreads = extractMarketplaceThreads(payloads, { unreadOnly: false, limit: 100 });
      if (!allMpThreads.length && snap.domFallbackThreads?.length) {
        allMpThreads = snap.domFallbackThreads;
      }
      for (const t of allMpThreads) {
        setBoundedCache(this.knownMarketplaceThreads, t.threadId, t, 200);
      }
      const threads = allMpThreads
        .filter((t) => (!unreadOnly ? true : t.unread))
        .slice(0, limit);

      const value: FbInboxResult = { threads, pinPromptDetected, cached: false };
      setBoundedCache(this.inboxCache, cacheKey, { at: Date.now(), value }, 12);
      return value;
    });
  }

  /**
   * Read recent messages from one Marketplace/Messenger thread (`https://www.facebook.com/messages/t/<id>/`).
   * Note: opening a thread on Facebook may mark it as read.
   * Requires Full mode (`dk-mcp login facebook`).
   */
  async getThread(
    threadIdOrUrl: string,
    opts: { limit?: number; headful?: boolean } = {},
  ): Promise<FbThreadResult> {
    this.requireProfile();
    const { threadId, url } = normalizeMessengerThreadUrl(threadIdOrUrl);
    const limit = opts.limit ?? 30;

    return this.enqueue(async () => {
      const snap = await this.fetchPage(url, { mode: 'profile', headful: opts.headful });
      const block = detectAccessBlock(snap.finalUrl, snap.html);
      if (block === 'checkpoint') {
        throw new Error(
          'Facebook triggered a security checkpoint on your local browser profile. Open Facebook manually to resolve it before retrying.',
        );
      }
      if (block === 'login_wall') {
        throw new Error('Your local Facebook browser session expired. Re-run `dk-mcp login facebook`.');
      }

      const pinPromptDetected = detectMessengerPinPrompt(snap.html);
      const payloads = [...snap.graphqlPayloads, ...extractJsonScripts(snap.html)];
      const isMarketplace =
        this.knownMarketplaceThreads.has(threadId) ||
        isMarketplaceThreadContext(payloads, snap.html, snap.finalUrl, threadId);
      if (!isMarketplace) {
        throw new Error(
          `Refusing to read thread ${threadId}: could not verify it is a Facebook Marketplace thread (personal Messenger chats are blocked). Run fb_marketplace_messages first.`,
        );
      }
      let messages = extractThreadMessages(payloads, { limit });
      if (!messages.length && snap.domFallbackMessages?.length) {
        messages = snap.domFallbackMessages.slice(-limit);
      }

      return { threadId, url, messages, pinPromptDetected };
    });
  }

  /**
   * Send a reply message in a Facebook Marketplace thread (`https://www.facebook.com/messages/t/<id>/`).
   * Requires Full mode (`dk-mcp login facebook`) and write gating in MCP tools (preview + confirm=true).
   */
  async replyToThread(
    threadIdOrUrl: string,
    message: string,
    opts: { headful?: boolean } = {},
  ): Promise<FbReplyResult> {
    this.requireProfile();
    const { threadId, url } = normalizeMessengerThreadUrl(threadIdOrUrl);
    const clean = message.trim();
    if (!clean) throw new Error('Reply message must not be empty.');
    if (clean.length > 2000) throw new Error('Reply message must be 2000 characters or fewer.');

    if (this.hooks.replyToThread) {
      if (!this.knownMarketplaceThreads.has(threadId) && this.hooks.fetchPage) {
        await this.getInbox({ limit: 40 }).catch(() => undefined);
      }
      if (!this.knownMarketplaceThreads.has(threadId)) {
        throw new Error(
          `Refusing to reply to thread ${threadId}: could not verify it is a Facebook Marketplace thread (personal Messenger chats are blocked). Run fb_marketplace_messages first.`,
        );
      }
      const res = await this.hooks.replyToThread(threadId, url, clean);
      this.inboxCache.clear();
      return res;
    }

    return this.enqueue(async () => {
      const wait = this.lastFetchAt + MIN_GAP_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));

      const ctx = await this.ensureContext('profile', Boolean(opts.headful));
      const page = await ctx.newPage();
      await closeExtraBlankTabs(ctx, page);
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
        await dismissOverlays(page);
        await page.waitForSelector('div[role="textbox"][contenteditable="true"]', { timeout: 8_000 }).catch(() => undefined);
        await page.waitForTimeout(800);

        const html = await page.content();
        const block = detectAccessBlock(page.url(), html);
        if (block === 'checkpoint') {
          throw new Error(
            'Facebook triggered a security checkpoint on your local browser profile. Open Facebook manually to resolve it before retrying.',
          );
        }
        if (block === 'login_wall') {
          throw new Error('Your local Facebook browser session expired. Re-run `dk-mcp login facebook`.');
        }
        if (detectMessengerPinPrompt(html)) {
          throw new Error(
            'Facebook asked for your Messenger PIN to unlock encrypted chats. Run `dk-mcp fb-inbox --headful` and enter your PIN once in the local browser profile.',
          );
        }

        if (!this.knownMarketplaceThreads.has(threadId)) {
          const hasDomItemLink = await page
            .locator('[role="main"] a[href*="/marketplace/item/"]')
            .first()
            .isVisible({ timeout: 500 })
            .catch(() => false);
          const isMp =
            hasDomItemLink || isMarketplaceThreadContext(extractJsonScripts(html), html, page.url(), threadId);
          if (!isMp) {
            throw new Error(
              `Refusing to reply to thread ${threadId}: could not verify it is a Facebook Marketplace thread (personal Messenger chats are blocked). Run fb_marketplace_messages first.`,
            );
          }
        }

        const composer = page
          .locator('div[role="textbox"][contenteditable="true"]')
          .last();
        if (!(await composer.isVisible({ timeout: 3_000 }).catch(() => false))) {
          throw new Error(`Could not find the Messenger reply box on thread ${threadId}.`);
        }

        await composer.click({ timeout: 2_000 });
        // Type line-by-line using Shift+Enter for newlines so Enter only submits once at the end
        const lines = clean.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (i > 0) await page.keyboard.press('Shift+Enter');
          if (lines[i]) await page.keyboard.insertText(lines[i]!);
        }
        await page.waitForTimeout(250);
        await page.keyboard.press('Enter');
        await page.waitForTimeout(1_200);

        this.lastFetchAt = Date.now();
        this.inboxCache.clear();
        return { threadId, url, sent: true };
      } finally {
        await page.close().catch(() => undefined);
        this.scheduleIdleClose();
      }
    });
  }
}

async function expandMoreDetailsIfNeeded(page: Page): Promise<void> {
  // If Description textbox is already visible, no need to click the accordion
  const descAlready = page.getByRole('textbox', { name: /^(Beskrivelse|Description)$/i }).first();
  if (await descAlready.isVisible({ timeout: 300 }).catch(() => false)) return;

  const accordion = page
    .getByRole('button', { name: /flere detaljer|more details/i })
    .or(page.getByText(/^(Flere detaljer|More details)$/i))
    .first();
  if (await accordion.isVisible({ timeout: 1_200 }).catch(() => false)) {
    await accordion.click({ timeout: 2_000 }).catch(() => undefined);
    await page.waitForTimeout(500);
  }
}

async function tryFillField(page: Page, labelPattern: RegExp, value: string): Promise<boolean> {
  const candidates: Locator[] = [
    page.getByRole('textbox', { name: labelPattern }).first(),
    page.getByLabel(labelPattern).first(),
    page.locator(`input[aria-label]`).filter({ hasText: labelPattern }).first(),
  ];
  for (const loc of candidates) {
    if (await loc.isVisible({ timeout: 800 }).catch(() => false)) {
      try {
        await loc.click({ timeout: 1_500 });
        await loc.fill(value, { timeout: 2_500 });
        return true;
      } catch {
        // try next locator strategy
      }
    }
  }
  return false;
}

async function tryPickDropdown(page: Page, labelPattern: RegExp, optionLabels: readonly string[]): Promise<boolean> {
  const trigger = page
    .getByRole('combobox', { name: labelPattern })
    .or(page.getByRole('button', { name: labelPattern }))
    .or(page.getByLabel(labelPattern))
    .first();
  if (!(await trigger.isVisible({ timeout: 1_000 }).catch(() => false))) return false;
  try {
    await trigger.click({ timeout: 2_000 });
    await page.waitForTimeout(450);
    for (const label of optionLabels) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const opt = page
        .getByRole('option', { name: new RegExp(`^${escaped}$`, 'i') })
        .or(page.getByRole('menuitemradio', { name: new RegExp(`^${escaped}$`, 'i') }))
        .or(page.getByRole('button', { name: new RegExp(`^${escaped}$`, 'i') }))
        .or(page.getByText(new RegExp(`^${escaped}$`, 'i')))
        .first();
      if (await opt.isVisible({ timeout: 600 }).catch(() => false)) {
        await opt.click({ timeout: 2_000 });
        await page.waitForTimeout(300);
        return true;
      }
    }
    // Close dropdown if no option matched so subsequent controls aren't obscured
    await page.keyboard.press('Escape').catch(() => undefined);
    return false;
  } catch {
    await page.keyboard.press('Escape').catch(() => undefined);
    return false;
  }
}

async function tryFillLocation(page: Page, location: string): Promise<boolean> {
  const locInput = page
    .getByRole('combobox', { name: /^(Sted|Placering|Location)$/i })
    .or(page.getByLabel(/^(Sted|Placering|Location)$/i))
    .first();
  if (!(await locInput.isVisible({ timeout: 1_000 }).catch(() => false))) return false;
  try {
    await locInput.click({ timeout: 1_500 });
    await locInput.fill(location, { timeout: 2_000 });
    await page.waitForTimeout(700);
    const firstOpt = page.getByRole('option').first();
    if (await firstOpt.isVisible({ timeout: 1_500 }).catch(() => false)) {
      await firstOpt.click({ timeout: 1_500 });
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
