/**
 * Service selection, topic bundles, compact mode, and write-mode configuration for dk-mcp.
 *
 *   DK_SERVICES=dba,aula,holdsport,nemlig,elpriser  (default: all public + configured personal)
 *   DK_SERVICES=all,facebook                        (or DK_ENABLE_FACEBOOK=1 for experimental local FB Marketplace)
 *   DK_INCLUDE_UNCONFIGURED=1                       (register personal tools even when not logged in)
 *   DK_MODE=compact                                 (expose only dk_find_tool + dk_call router)
 *   DK_ENABLE_WRITE=1                               (enables write tools for all enabled services)
 *   Or per-service: DBA_ENABLE_WRITE, AULA_ENABLE_WRITE, HOLDSPORT_ENABLE_WRITE, NEMLIG_ENABLE_WRITE, FACEBOOK_ENABLE_WRITE
 */

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isOaseConfigured } from '../modules/oase/store.js';
import { isThetaSessionConfigured } from '../modules/theta/store.js';
import { isTraderaConfigured } from '../modules/tradera/client.js';

export const DEFAULT_SERVICES = [
  'dba',
  'bank',
  'aula',
  'holdsport',
  'nemlig',
  'theta',
  'oase',
  'tradera',
  'elpriser',
  'cvr',
  'adresser',
  'vejr',
  'dr',
  'folketinget',
  'dst',
  'valuta',
  'kalender',
  'rema',
  'guloggratis',
  'hav',
  'luft',
  'bolig',
  'bil',
  'tilbud',
  'love',
  'svoemmehal',
  'priser',
  'udinaturen',
  'arter',
  'havne',
  'broer',
  'findsmiley',
  'domme',
  'statstidende',
  'energi',
  'medicin',
  'bibliotek',
  'udbud',
  'auktioner',
  'affald',
] as const;

/** Strictly opt-in local-only experimental services (never enabled on hosted dkmcp.dk). */
export const EXPERIMENTAL_SERVICES = ['facebook'] as const;

export const ALL_SERVICES = [...DEFAULT_SERVICES, ...EXPERIMENTAL_SERVICES] as const;
export type ServiceName = (typeof ALL_SERVICES)[number];

export const PUBLIC_SERVICES = [
  'dba',
  'theta',
  'elpriser',
  'cvr',
  'adresser',
  'vejr',
  'dr',
  'folketinget',
  'dst',
  'valuta',
  'kalender',
  'rema',
  'guloggratis',
  'hav',
  'luft',
  'bolig',
  'bil',
  'tilbud',
  'love',
  'svoemmehal',
  'priser',
  'udinaturen',
  'arter',
  'havne',
  'broer',
  'findsmiley',
  'domme',
  'statstidende',
  'energi',
  'medicin',
  'bibliotek',
  'udbud',
  'auktioner',
  'affald',
] as const;
export type PublicServiceName = (typeof PUBLIC_SERVICES)[number];

export const PERSONAL_SERVICES = ['bank', 'aula', 'holdsport', 'nemlig', 'oase', 'tradera'] as const;
export type PersonalServiceName = (typeof PERSONAL_SERVICES)[number];
export type PersonalAccountService = 'dba' | 'theta' | PersonalServiceName;

export type ServerMode = 'full' | 'compact';

/** Curated public topic bundles (11–22 tools each) covering all 34 public modules for lean HTTP subscriptions. */
export const PUBLIC_BUNDLES = {
  everyday: ['elpriser', 'vejr', 'kalender', 'dr', 'broer', 'findsmiley', 'medicin', 'bibliotek', 'affald', 'theta'],
  shopping: ['dba', 'guloggratis', 'priser', 'tilbud', 'rema', 'auktioner', 'findsmiley'],
  home: ['bolig', 'adresser', 'elpriser', 'energi', 'love', 'affald'],
  nature: ['udinaturen', 'arter', 'havne', 'broer', 'hav', 'vejr', 'luft', 'svoemmehal'],
  legal: ['cvr', 'love', 'domme', 'statstidende', 'udbud', 'folketinget'],
  civic: ['cvr', 'love', 'folketinget', 'dst', 'valuta', 'adresser', 'bil', 'domme', 'statstidende', 'udbud', 'theta'],
} as const satisfies Record<string, readonly PublicServiceName[]>;
export type PublicBundleName = keyof typeof PUBLIC_BUNDLES;

const BUNDLE_ALIASES: Readonly<Record<string, PublicBundleName>> = Object.freeze({
  everyday: 'everyday',
  hverdag: 'everyday',
  shopping: 'shopping',
  indkoeb: 'shopping',
  'indkøb': 'shopping',
  home: 'home',
  bolig: 'home',
  nature: 'nature',
  natur: 'nature',
  outdoors: 'nature',
  friluft: 'nature',
  legal: 'legal',
  jura: 'legal',
  erhverv: 'legal',
  business: 'legal',
  civic: 'civic',
  samfund: 'civic',
});

export function resolvePublicBundle(raw: string | undefined): PublicBundleName | 'all' | undefined {
  const v = (raw ?? '').trim().toLowerCase();
  if (!v) return undefined;
  if (v === 'all' || v === '*') return 'all';
  return Object.hasOwn(BUNDLE_ALIASES, v) ? BUNDLE_ALIASES[v] : undefined;
}

export type PublicSelectionResult =
  | { ok: true; services: Set<PublicServiceName>; bundle?: PublicBundleName; filtered: boolean }
  | { ok: false; error: string };

/**
 * Parse and strictly validate `?bundle=` / `?services=` (or `?modules=`) for public HTTP `/mcp`.
 * Never permits personal services over HTTP; rejects unknown module or bundle names with a clear error.
 */
export function parsePublicSelection(opts: { servicesRaw?: string; bundleRaw?: string }): PublicSelectionResult {
  const servicesRaw = (opts.servicesRaw ?? '').trim();
  const bundleRaw = (opts.bundleRaw ?? '').trim();
  if (!servicesRaw && !bundleRaw) {
    return { ok: true, services: new Set<PublicServiceName>(PUBLIC_SERVICES), filtered: false };
  }

  const picked = new Set<PublicServiceName>();
  let resolvedBundle: PublicBundleName | undefined;

  if (bundleRaw) {
    const b = resolvePublicBundle(bundleRaw);
    if (!b) {
      return {
        ok: false,
        error: `Unknown bundle "${bundleRaw}". Valid bundles: ${Object.keys(PUBLIC_BUNDLES).join(', ')}, all.`,
      };
    }
    if (b === 'all') {
      for (const s of PUBLIC_SERVICES) picked.add(s);
    } else {
      resolvedBundle = b;
      for (const s of PUBLIC_BUNDLES[b]) picked.add(s);
    }
  }

  if (servicesRaw) {
    const low = servicesRaw.toLowerCase();
    if (low === 'all' || low === '*') {
      for (const s of PUBLIC_SERVICES) picked.add(s);
    } else {
      const tokens = low
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const invalid: string[] = [];
      for (const tok of tokens) {
        if ((PUBLIC_SERVICES as readonly string[]).includes(tok)) {
          picked.add(tok as PublicServiceName);
        } else {
          invalid.push(tok);
        }
      }
      if (invalid.length > 0) {
        const personalHint = invalid.some((x) => (PERSONAL_SERVICES as readonly string[]).includes(x))
          ? ' Personal modules (bank, aula, holdsport, nemlig, oase, tradera) run 100% locally via stdio, never over public HTTP.'
          : '';
        return {
          ok: false,
          error: `Unknown or non-public module(s): ${invalid.join(', ')}.${personalHint} Valid public modules: ${PUBLIC_SERVICES.join(', ')}.`,
        };
      }
    }
  }

  if (picked.size === 0) {
    return {
      ok: false,
      error: `No public modules selected. Valid public modules: ${PUBLIC_SERVICES.join(', ')}.`,
    };
  }

  const filtered = picked.size < PUBLIC_SERVICES.length;
  return { ok: true, services: picked, ...(resolvedBundle ? { bundle: resolvedBundle } : {}), filtered };
}

export function parseServerMode(raw: string | undefined): ServerMode | undefined {
  const v = (raw ?? '').trim().toLowerCase();
  if (!v || v === 'full' || v === 'standard') return 'full';
  if (v === 'compact' || v === 'router') return 'compact';
  return undefined;
}

export function hasExplicitServiceSelection(raw?: string): boolean {
  const v = (raw ?? '').trim().toLowerCase();
  return Boolean(v && v !== 'all' && v !== '*');
}

export function parseEnabledServices(raw?: string, env?: NodeJS.ProcessEnv): Set<ServiceName> {
  const v = (raw ?? '').trim().toLowerCase();
  const out = new Set<ServiceName>();
  if (!v || v === 'all' || v === '*') {
    for (const s of DEFAULT_SERVICES) out.add(s);
  } else {
    for (const token of v.split(/[\s,]+/)) {
      const s = token.trim();
      if (!s) continue;
      if (s === 'all' || s === '*') {
        for (const d of DEFAULT_SERVICES) out.add(d);
      } else if ((ALL_SERVICES as readonly string[]).includes(s)) {
        out.add(s as ServiceName);
      }
    }
    if (out.size === 0) {
      for (const s of DEFAULT_SERVICES) out.add(s);
    }
  }
  if (env && isTruthyEnv(env.DK_ENABLE_FACEBOOK)) {
    out.add('facebook');
  }
  return out;
}

/**
 * Synchronous, zero-I/O-content check for whether a local personal account is configured.
 * Used by local stdio mode to avoid registering 30+ unused personal tools into AI context.
 */
export function isPersonalServiceConfigured(service: PersonalAccountService, env: NodeJS.ProcessEnv = process.env): boolean {
  const home = env.HOME || homedir();
  switch (service) {
    case 'dba': {
      const dir = env.DBA_MCP_DIR || join(home, '.config', 'dba-mcp');
      return existsSync(join(dir, 'session.enc'));
    }
    case 'theta':
      return isThetaSessionConfigured(env);
    case 'oase':
      return isOaseConfigured(env);
    case 'tradera':
      return isTraderaConfigured(env);
    case 'bank': {
      const dir = env.DK_MCP_DIR || join(home, '.config', 'dk-mcp');
      if (existsSync(join(dir, 'bank.enc'))) return true;
      const appId = env.ENABLEBANKING_APP_ID || env.ENABLE_BANKING_APP_ID;
      const key =
        env.ENABLEBANKING_PRIVATE_KEY_PATH ||
        env.ENABLEBANKING_PRIVATE_KEY ||
        env.ENABLE_BANKING_PRIVATE_KEY_PATH ||
        env.ENABLE_BANKING_PRIVATE_KEY;
      return Boolean(appId && key);
    }
    case 'aula': {
      const dir = env.AULA_MCP_DIR || join(home, '.config', 'aula-mcp');
      return existsSync(join(dir, 'tokens.enc'));
    }
    case 'holdsport':
      return Boolean((env.HOLDSPORT_USER || env.HOLDSPORT_USERNAME) && env.HOLDSPORT_PASSWORD);
    case 'nemlig':
      return Boolean((env.NEMLIG_USERNAME || env.NEMLIG_USER) && env.NEMLIG_PASSWORD);
  }
}

export function isTruthyEnv(value: string | undefined): boolean {
  return /^(1|true|yes|on|all)$/i.test((value ?? '').trim());
}

export function isExplicitlyFalsyEnv(value: string | undefined): boolean {
  return /^(0|false|no|off)$/i.test((value ?? '').trim());
}

const AULA_WRITE_TOOL_SET = new Set([
  'aula_report_sick',
  'aula_set_pickup',
  'aula_mark_read',
  'aula_answer_invitation',
]);

export function parseHoldsportWriteSetting(value: string | undefined): {
  writeEnabled: boolean;
  allowJoin: boolean;
  allowDecline: boolean;
} {
  const v = (value ?? '').trim();
  if (!v || isExplicitlyFalsyEnv(v)) {
    return { writeEnabled: false, allowJoin: false, allowDecline: false };
  }
  if (isTruthyEnv(v)) {
    return { writeEnabled: true, allowJoin: true, allowDecline: true };
  }
  let allowJoin = false;
  let allowDecline = false;
  for (const part of v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if (part === 'join' || part === 'holdsport_join') allowJoin = true;
    else if (part === 'decline' || part === 'holdsport_decline') allowDecline = true;
  }
  return { writeEnabled: allowJoin || allowDecline, allowJoin, allowDecline };
}

export function isWriteEnabled(service: ServiceName, env: NodeJS.ProcessEnv = process.env): boolean {
  if (
    service === 'bank' ||
    service === 'tradera' ||
    ((PUBLIC_SERVICES as readonly string[]).includes(service) && service !== 'dba' && service !== 'theta')
  ) {
    return false;
  }
  const perServiceEnv: Partial<Record<ServiceName, string | undefined>> = {
    dba: env.DBA_ENABLE_WRITE,
    theta: env.THETA_ENABLE_WRITE,
    oase: env.OASE_ENABLE_WRITE,
    aula: env.AULA_ENABLE_WRITE,
    holdsport: env.HOLDSPORT_ENABLE_WRITE,
    nemlig: env.NEMLIG_ENABLE_WRITE,
    facebook: env.FACEBOOK_ENABLE_WRITE,
  };
  const specific = perServiceEnv[service];
  if (isExplicitlyFalsyEnv(specific)) return false;
  if (isTruthyEnv(env.DK_ENABLE_WRITE)) return true;
  switch (service) {
    case 'dba':
    case 'theta':
    case 'oase':
    case 'nemlig':
    case 'facebook':
      return isTruthyEnv(specific);
    case 'aula': {
      const v = (specific ?? '').trim();
      if (isTruthyEnv(v)) return true;
      return v
        .split(',')
        .map((x) => x.trim())
        .some((x) => AULA_WRITE_TOOL_SET.has(x));
    }
    case 'holdsport':
      return parseHoldsportWriteSetting(specific).writeEnabled;
    default:
      return false;
  }
}
