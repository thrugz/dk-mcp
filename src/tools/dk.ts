/** Cross-service DK-MCP status tool and unified Danish weekly overview prompt. */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  ALL_SERVICES,
  DEFAULT_SERVICES,
  PUBLIC_BUNDLES,
  PUBLIC_SERVICES,
  ServiceName,
  isWriteEnabled,
  resolvePublicBundle,
} from '../core/config.js';
import { fail, ok } from '../core/result.js';
import { loadSession as loadDbaSession } from '../modules/dba/store/session.js';
import { loadRecord as loadAulaTokens } from '../modules/aula/store/tokens.js';
import { loadBankVault } from '../modules/bank/store.js';
import { getFbProfileInfo, resolveFbBrowser } from '../modules/facebook/browser.js';
import { loadOaseVault } from '../modules/oase/store.js';
import { loadThetaSession } from '../modules/theta/store.js';
import { isTraderaConfigured } from '../modules/tradera/client.js';
import { checkLatestPublicVersion, compareSemver } from '../update.js';
import { VERSION } from '../version.js';

export interface ModuleSnapshot {
  active: ServiceName[];
  inactive: ServiceName[];
  activeToolCount: number;
}

export interface LocalModuleController {
  list(): ModuleSnapshot;
  enable(modules: readonly ServiceName[]): { changed: ServiceName[]; snapshot: ModuleSnapshot };
  disable(modules: readonly ServiceName[]): { changed: ServiceName[]; snapshot: ModuleSnapshot };
  setOnly(modules: readonly ServiceName[]): {
    enabled: ServiceName[];
    disabled: ServiceName[];
    snapshot: ModuleSnapshot;
  };
}

const VALID_SERVICE_SET = new Set<string>(ALL_SERVICES);

export function registerDkTools(
  server: McpServer,
  enabled: Set<ServiceName>,
  env: NodeJS.ProcessEnv = process.env,
  skippedPersonal: ReadonlySet<string> = new Set(),
  controller?: LocalModuleController,
): void {
  server.registerTool(
    'dk_status',
    {
      title: 'DK-MCP status across all Danish services',
      description:
        'Overview of which Danish services are enabled in DK-MCP (all 40 modules + optional local experimental Facebook Marketplace), which personal accounts have credentials configured locally (unconfigured personal tools are auto-skipped to save AI context tokens), and which have write tools enabled.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const lines: string[] = [`DK-MCP v${VERSION} status (100% local personal credentials):`, ''];
        const latest = await checkLatestPublicVersion(env).catch(() => undefined);
        if (latest && compareSemver(latest, VERSION) > 0) {
          lines.push(`Update available: v${latest} (run \`dk-mcp update\` in your terminal to update).`, '');
        }
        for (const svc of ALL_SERVICES) {
          const on = enabled.has(svc);
          const skipped = skippedPersonal.has(svc);
          const write = on && !skipped && isWriteEnabled(svc, env);
          let auth = 'public (no login needed)';
          if (svc === 'dba') {
            const s = await loadDbaSession().catch(() => undefined);
            auth = s
              ? 'session saved (encrypted locally)'
              : skipped
                ? 'public search active; personal ads/messages auto-skipped until login (`dk-mcp login dba`)'
                : 'not logged in (run `dk-mcp login dba` or call dba_login)';
          } else if (svc === 'theta') {
            const t = await loadThetaSession(env).catch(() => undefined);
            auth = t
              ? `session saved (${t.userName || t.email || 'encrypted locally'})`
              : skipped
                ? 'public search/groups/events active; personal feed/DMs auto-skipped until login (`dk-mcp login theta`)'
                : 'public active; not logged in locally (run `dk-mcp login theta`)';
          } else if (svc === 'oase') {
            const v = await loadOaseVault(env).catch(() => undefined);
            const joined = v ? Object.keys(v.oases).length : 0;
            auth = v?.refreshToken
              ? `Promise session saved (${joined} joined oase${joined === 1 ? '' : 's'}, encrypted locally)`
              : 'not logged in (run `dk-mcp login oase`)';
          } else if (svc === 'tradera') {
            const has = isTraderaConfigured(env);
            auth = has
              ? `read-only REST API v4 configured (App ID ${env.TRADERA_APP_ID})`
              : 'not configured (free key at https://api.tradera.com/ -> set TRADERA_APP_ID + TRADERA_APP_KEY)';
          } else if (svc === 'bank') {
            const v = await loadBankVault().catch(() => ({ v: 1 as const, sessions: [] }));
            auth = v.sessions.length
              ? `read-only PSD2 connected (${v.sessions.map((s) => s.bankName).join(', ')})`
              : 'not connected (run `dk-mcp ui` to connect via Enable Banking)';
          } else if (svc === 'aula') {
            const t = await loadAulaTokens().catch(() => undefined);
            auth = t ? 'MitID tokens saved (encrypted locally)' : 'not logged in (run `dk-mcp login aula`)';
          } else if (svc === 'holdsport') {
            const has = Boolean((env.HOLDSPORT_USER || env.HOLDSPORT_USERNAME) && env.HOLDSPORT_PASSWORD);
            auth = has ? `configured (${env.HOLDSPORT_USER || env.HOLDSPORT_USERNAME})` : 'not configured (set HOLDSPORT_USER + HOLDSPORT_PASSWORD)';
          } else if (svc === 'nemlig') {
            const has = Boolean((env.NEMLIG_USERNAME || env.NEMLIG_USER) && env.NEMLIG_PASSWORD);
            auth = has ? `configured (${env.NEMLIG_USERNAME || env.NEMLIG_USER})` : 'not configured (set NEMLIG_USERNAME + NEMLIG_PASSWORD)';
          } else if (svc === 'facebook') {
            const prof = await getFbProfileInfo(env).catch(() => undefined);
            const browser = (() => {
              try {
                return resolveFbBrowser(env);
              } catch {
                return undefined;
              }
            })();
            auth = prof
              ? `Full mode · local browser profile saved (${browser ? browser.split(/[\\/]/).pop() : 'playwright chromium'})`
              : `Lookup mode · logged-out (${browser ? browser.split(/[\\/]/).pop() : 'playwright chromium'}; run \`dk-mcp login facebook\` for Full mode)`;
          }
          const isHybrid = svc === 'dba' || svc === 'theta';
          const state = !on
            ? skipped && !isHybrid
              ? 'auto-skipped (connect to load tools)'
              : svc === 'facebook'
                ? 'disabled (opt-in: DK_ENABLE_FACEBOOK=1 or DK_SERVICES=all,facebook)'
                : 'disabled'
            : skipped && !isHybrid
              ? 'auto-skipped (connect to load tools)'
              : 'ENABLED';
          lines.push(`- ${svc}: ${state}${on || skipped ? ` | write: ${write ? 'ON' : 'off'} | ${auth}` : ''}`);
        }
        if (skippedPersonal.size > 0) {
          lines.push(
            '',
            controller
              ? 'Tip: Unconfigured personal modules are auto-skipped to keep your AI context window lean. After connecting a service, call `dk_modules(action="enable", modules=["..."])`, restart your MCP client, or set `DK_INCLUDE_UNCONFIGURED=1`. Use `DK_MODE=compact` for a 2-tool router.'
              : 'Tip: Unconfigured personal modules are auto-skipped to keep your AI context window lean. After connecting a service, restart your MCP client or set `DK_INCLUDE_UNCONFIGURED=1`.',
          );
        }
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  if (controller) {
    server.registerTool(
      'dk_modules',
      {
        title: 'Enable or disable Danish modules live in this session',
        description:
          'Turn DK-MCP modules on or off mid-session and emit MCP notifications/tools/list_changed so your AI client immediately loads or unloads those tools. Supports action="list" | "enable" | "disable" | "only", individual module names (e.g. ["bolig","bil"]), or a topic bundle (everyday, shopping, home, nature, legal, civic, all). Never bypasses write-permission flags.',
        inputSchema: {
          action: z
            .enum(['list', 'enable', 'disable', 'only'])
            .default('list')
            .describe('list: show active/inactive modules; enable: load modules; disable: hide modules; only: keep only the requested modules active'),
          modules: z
            .array(z.string())
            .optional()
            .describe('Module IDs to toggle, e.g. ["bolig", "bil", "elpriser"]'),
          bundle: z
            .string()
            .optional()
            .describe('Topic bundle name: everyday, shopping, home, nature, legal, civic, or all (Danish aliases: hverdag, indkøb, bolig, natur, jura, samfund)'),
        },
        annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
      },
      async ({ action, modules, bundle }) => {
        try {
          const formatSnapshot = (header: string, snap: ModuleSnapshot, notified: boolean): string => {
            const lines = [
              header,
              '',
              `Active modules (${snap.active.length}/${ALL_SERVICES.length}, ${snap.activeToolCount} tools loaded): ${snap.active.length ? snap.active.join(', ') : '(none)'}`,
              `Inactive modules (${snap.inactive.length}): ${snap.inactive.length ? snap.inactive.join(', ') : '(none)'}`,
            ];
            if (notified) {
              lines.push('', 'Sent MCP notifications/tools/list_changed — your AI client can now use the updated tool list immediately.');
            }
            return lines.join('\n');
          };

          if (action === 'list') {
            return ok(formatSnapshot('DK-MCP live module roster:', controller.list(), false));
          }

          const resolved: ServiceName[] = [];
          const seen = new Set<ServiceName>();
          const addSvc = (s: ServiceName) => {
            if (!seen.has(s)) {
              seen.add(s);
              resolved.push(s);
            }
          };

          if (bundle) {
            const b = resolvePublicBundle(bundle);
            if (!b) {
              return fail(
                `Unknown bundle "${bundle}". Valid bundles: ${Object.keys(PUBLIC_BUNDLES).join(', ')}, all.`,
              );
            }
            const list = b === 'all' ? PUBLIC_SERVICES : PUBLIC_BUNDLES[b];
            for (const s of list) addSvc(s);
          }

          if (modules?.length) {
            const unknown: string[] = [];
            for (const raw of modules) {
              const norm = raw.trim().toLowerCase();
              if (!norm) continue;
              if (norm === 'all' || norm === '*') {
                for (const s of DEFAULT_SERVICES) addSvc(s);
              } else if (VALID_SERVICE_SET.has(norm)) {
                addSvc(norm as ServiceName);
              } else {
                unknown.push(raw);
              }
            }
            if (unknown.length) {
              return fail(
                `Unknown module(s): ${unknown.join(', ')}. Valid modules: ${ALL_SERVICES.join(', ')}.`,
              );
            }
          }

          if (resolved.length === 0) {
            return fail(
              `Provide at least one module name in "modules" or a "bundle" (${Object.keys(PUBLIC_BUNDLES).join(', ')}, all).`,
            );
          }

          if (action === 'enable') {
            const res = controller.enable(resolved);
            const hdr = res.changed.length
              ? `Enabled ${res.changed.length} module(s): ${res.changed.join(', ')}.`
              : `No change — requested module(s) were already active (${resolved.join(', ')}).`;
            return ok(formatSnapshot(hdr, res.snapshot, res.changed.length > 0));
          }

          if (action === 'disable') {
            const res = controller.disable(resolved);
            const hdr = res.changed.length
              ? `Disabled ${res.changed.length} module(s): ${res.changed.join(', ')}.`
              : `No change — requested module(s) were already inactive (${resolved.join(', ')}).`;
            return ok(formatSnapshot(hdr, res.snapshot, res.changed.length > 0));
          }

          const res = controller.setOnly(resolved);
          const parts: string[] = [];
          if (res.enabled.length) parts.push(`enabled ${res.enabled.join(', ')}`);
          if (res.disabled.length) parts.push(`disabled ${res.disabled.join(', ')}`);
          const hdr = parts.length
            ? `Updated active modules (${parts.join('; ')}).`
            : `No change — active modules already match ${resolved.join(', ')}.`;
          return ok(formatSnapshot(hdr, res.snapshot, parts.length > 0));
        } catch (e) {
          return fail(e);
        }
      },
    );
  }

  registerDkWeekOverviewPrompt(server);
}

export function registerDkWeekOverviewPrompt(server: McpServer): void {
  server.registerPrompt(
    'dk_week_overview',
    {
      title: 'Danish everyday week overview',
      description: 'Unified briefing across Aula (school/daycare), Holdsport (sports), DBA (messages & expiring ads), Nemlig (basket), and Elpriser.',
      argsSchema: {},
    },
    () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              'Give me a compact, scannable Danish everyday overview across my configured services in DK-MCP:',
              '1. Call dk_status first to see which services are enabled and logged in. Skip any service that is not logged in without failing.',
              '2. If Aula is logged in: call aula_today and aula_invitations for upcoming school/daycare items and unanswered invitations.',
              '3. If Holdsport is configured: call holdsport_overview for upcoming training/matches, unanswered RSVPs, and unread club messages.',
              '4. If DBA is logged in: call dba_messages (unreadOnly=true) and dba_my_ads (ACTIVE) to flag unread buyer messages and ads expiring soon.',
              '5. If Elpriser is enabled: call elpriser_cheapest (2 hours) so I know the cheapest time to run appliances.',
              '6. Present everything as one clean, bulleted Danish-time briefing, and ask before taking any write action.',
            ].join('\n'),
          },
        },
      ],
    }),
  );
}
