/**
 * Quiet, grounded Skarnlabs landing page served at GET / on dkmcp.dk.
 *   - Calm editorial light canvas (#f8f8f5) with anchored, gently morphing grey shards
 *   - Restrained Skarnlabs craft: official shattered SL mark, chamfered plate accents, Schibsted Grotesk + JetBrains Mono
 *   - Bilingual EN + DA following browser language with instant DA / EN switcher
 *   - All 37 Danish modules (33 public / 61 tools + 4 personal local + DBA seller), 1-line /install.sh installer,
 *     quiet prompt-first live test, and interactive module guides
 */

import {
  SKARNLABS_HEAD_ASSETS,
  SKARNLABS_LOGO_SVG,
  SKARNLABS_SHARDS_CSS,
  SKARNLABS_SHARDS_HTML,
  SKARNLABS_SHARDS_SCRIPT,
} from './brand.js';
import { pickSeasonalFlows } from './flow-seasons.js';
import type { UiLang } from './i18n.js';
import { PUBLIC_BUNDLES, PUBLIC_SERVICES } from '../core/config.js';
import { escapeHtml, safeJsonForScript, sha256CspHash } from '../core/http-guard.js';
import { formatHourShort } from '../modules/elpriser/client.js';
import { PUBLIC_TOOL_TO_MODULE, type DenmarkPulseSnapshot, type PublicStatsResponse } from '../stats.js';

const SKARNLABS_UTM_BASE = 'https://skarnlabs.dk/?utm_source=dk-mcp&amp;utm_medium=referral&amp;utm_campaign=mcp_landing';

const EU_RING_MONO_SVG = `<svg class="eu-ring-icon" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><circle cx="12" cy="3.6" r="1.15"/><circle cx="16.2" cy="4.73" r="1.15"/><circle cx="19.27" cy="7.8" r="1.15"/><circle cx="20.4" cy="12" r="1.15"/><circle cx="19.27" cy="16.2" r="1.15"/><circle cx="16.2" cy="19.27" r="1.15"/><circle cx="12" cy="20.4" r="1.15"/><circle cx="7.8" cy="19.27" r="1.15"/><circle cx="4.73" cy="16.2" r="1.15"/><circle cx="3.6" cy="12" r="1.15"/><circle cx="4.73" cy="7.8" r="1.15"/><circle cx="7.8" cy="4.73" r="1.15"/></svg>`;

const EU_FLAG_BADGE_SVG = `<svg class="eu-flag-dot" viewBox="0 0 100 100" width="16" height="16" aria-hidden="true"><defs><path id="dk-eu-s" d="M0 -5.6 L1.26 -1.73 L5.33 -1.73 L2.03 0.66 L3.29 4.53 L0 2.14 L-3.29 4.53 L-2.03 0.66 L-5.33 -1.73 L-1.26 -1.73 Z"/></defs><circle cx="50" cy="50" r="50" fill="#003399"/><g fill="#FFCC00"><use href="#dk-eu-s" x="50" y="18"/><use href="#dk-eu-s" x="66" y="22.3"/><use href="#dk-eu-s" x="77.7" y="34"/><use href="#dk-eu-s" x="82" y="50"/><use href="#dk-eu-s" x="77.7" y="66"/><use href="#dk-eu-s" x="66" y="77.7"/><use href="#dk-eu-s" x="50" y="82"/><use href="#dk-eu-s" x="34" y="77.7"/><use href="#dk-eu-s" x="22.3" y="66"/><use href="#dk-eu-s" x="18" y="50"/><use href="#dk-eu-s" x="22.3" y="34"/><use href="#dk-eu-s" x="34" y="22.3"/></g></svg>`;

const EU_GDPR_SEAL_SVG = `<svg class="eu-seal-svg" viewBox="0 0 100 100" width="58" height="58" aria-hidden="true"><defs><path id="dk-eu-seal-s" d="M0 -4.2 L0.94 -1.3 L4 -1.3 L1.52 0.5 L2.47 3.4 L0 1.6 L-2.47 3.4 L-1.52 0.5 L-4 -1.3 L-0.94 -1.3 Z"/></defs><circle cx="50" cy="50" r="47.5" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.35"/><g fill="currentColor"><use href="#dk-eu-seal-s" x="50" y="11"/><use href="#dk-eu-seal-s" x="69.5" y="16.2"/><use href="#dk-eu-seal-s" x="83.8" y="30.5"/><use href="#dk-eu-seal-s" x="89" y="50"/><use href="#dk-eu-seal-s" x="83.8" y="69.5"/><use href="#dk-eu-seal-s" x="69.5" y="83.8"/><use href="#dk-eu-seal-s" x="50" y="89"/><use href="#dk-eu-seal-s" x="30.5" y="83.8"/><use href="#dk-eu-seal-s" x="16.2" y="69.5"/><use href="#dk-eu-seal-s" x="11" y="50"/><use href="#dk-eu-seal-s" x="16.2" y="30.5"/><use href="#dk-eu-seal-s" x="30.5" y="16.2"/></g><text x="50" y="49" text-anchor="middle" fill="currentColor" font-family="Schibsted Grotesk, Helvetica Neue, Arial, sans-serif" font-size="14.5" font-weight="800" letter-spacing="0.06em">GDPR</text><text x="50" y="62.5" text-anchor="middle" fill="currentColor" font-family="JetBrains Mono, ui-monospace, monospace" font-size="8.5" font-weight="600" letter-spacing="0.14em" opacity="0.72">EU · DK</text></svg>`;
interface ServiceCopy {
  badge: string;
  title: string;
  sub: string;
  steps: [string, string][];
  code: string;
  tools: string[];
}

interface ClientSnippet {
  label: string;
  code: string;
  toast: string;
}

interface ClientGuide {
  id: string;
  name: string;
  note: string;
  snippets: ClientSnippet[];
}

type WorkflowCategory = 'home' | 'shop' | 'civic' | 'nature' | 'everyday' | 'local';

interface WorkflowCopy {
  key: string;
  scope: 'hosted' | 'local';
  category: WorkflowCategory;
  promptName: string;
  skillSlug: string;
  badge: string;
  title: string;
  shortDesc: string;
  chain: string;
  sub: string;
  steps: [string, string][];
  examplePrompt: string;
  tools: string[];
}

interface LandingCopy {
  title: string;
  description: string;
  navLive: string;
  navFlows: string;
  navServices: string;
  navPrivacy: string;
  h1: string;
  stageSub: string;
  lead: string;
  decodeItems: { label: string; sig: string; q: string; tool: string; args: Record<string, unknown> }[];
  how1: string;
  how2: string;
  how3: string;
  worksWithLabel: string;
  horizonKicker: string;
  hzDeals: string;
  hzMortgage: string;
  hzPower: string;
  hzDba: string;
  hzLove: string;
  hzRent: string;
  hzCvr: string;
  hzNews: string;
  hzPrevAria: string;
  hzNextAria: string;
  statsKicker: string;
  statsH2: string;
  statsCallsLabel: string;
  statsCallsSinceBoot: string;
  statsCallsAllTime: string;
  statsInstallsLabel: string;
  statsInstallsSub: string;
  statsDataLabel: string;
  statsDataVal: string;
  statsDataSub: string;
  statsTopLabel: string;
  statsTopEmpty: string;
  statsUptimeLabel: string;
  statsJsonLink: string;
  statsNote: string;
  statsUnavailable: string;
  proofVerifiedShort: string;
  proofLiveShort: string;
  proofCallsUnit: string;
  proofInstallsUnit: string;
  proofZero: string;
  proofDetails: string;
  flowsKicker: string;
  flowsH2: string;
  flowsSub: string;
  flowsFooterHtml: string;
  flowFilterAria: string;
  flowCatAll: string;
  flowCatHome: string;
  flowCatShop: string;
  flowCatCivic: string;
  flowCatNature: string;
  flowCatEveryday: string;
  flowCatLocal: string;
  copiedPrompt: string;
  whyMcpKicker: string;
  whyMcpH2: string;
  whyMcpSub: string;
  whyToggleAria: string;
  whyToggleOn: string;
  whyToggleOff: string;
  whyStagePlugged: string;
  whyStageUnplugged: string;
  whyCaptionPlugged: string;
  whyCaptionUnplugged: string;
  whySvgTitle: string;
  whySvgDesc: string;
  whySvgAiLabel: string;
  whySvgBubbleOn: string;
  whySvgBubbleOff: string;
  whySvgPromptHint: string;
  whySvgSrcPower: string;
  whySvgSrcPowerVal: string;
  whySvgSrcWeather: string;
  whySvgSrcWeatherVal: string;
  whySvgSrcLaw: string;
  whySvgSrcLawVal: string;
  whySvgPlugHint: string;
  whyP1Title: string;
  whyP1Body: string;
  whyP2Title: string;
  whyP2Body: string;
  whyP3Title: string;
  whyP3Body: string;
  moduleNames: Record<string, string>;
  copyUrl: string;
  copyShort: string;
  copiedUrl: string;
  copiedCli: string;
  copiedJson: string;
  copiedInstaller: string;
  copiedGeneric: string;
  demoTitle: string;
  demoBtnEl: string;
  demoBtnGreen: string;
  demoBtnCvr: string;
  demoBtnDr: string;
  demoBtnRema: string;
  demoBtnDba: string;
  demoIdle: string;
  demoCalling: string;
  servicesH2: string;
  servicesSub: string;
  pubTag: string;
  pubH3: string;
  pubSub: string;
  catAll: string;
  catDaily: string;
  catShop: string;
  catHome: string;
  catSociety: string;
  svcShowAll: string;
  svcShowLess: string;
  svcSuggestName: string;
  svcSuggestDesc: string;
  svcPrivacyTileName: string;
  svcPrivacyTileDesc: string;
  privTag: string;
  privH3: string;
  privSub: string;
  installNoteHtml: string;
  privacyH2: string;
  privacySub: string;
  p1Title: string;
  p1Body: string;
  p2Title: string;
  p2Body: string;
  p3Title: string;
  p3Body: string;
  p4Title: string;
  p4Body: string;
  verifyChecking: string;
  verifyAllOk: string;
  verifyPartial: string;
  verifyCheckedPrefix: string;
  verifyJustNow: string;
  verifyMinAgo: string;
  verifyHourAgo: string;
  verifyModOk: string;
  verifyModFail: string;
  verifyTierOfficial: string;
  verifyTierCommercial: string;
  techSummary: string;
  techEndpointLabel: string;
  techCliLabel: string;
  techJsonLabel: string;
  techBudgetNote: string;
  techProtoNote: string;
  wizH2: string;
  wizSub: string;
  wizStepEdition: string;
  wizStepModules: string;
  wizStepConnect: string;
  wizBack: string;
  wizEditModules: string;
  wizFullTitle: string;
  wizFullDesc: string;
  wizFullCost: string;
  wizFullTip: string;
  wizFullCta: string;
  wizCompactTitle: string;
  wizCompactBadge: string;
  wizCompactDesc: string;
  wizCompactCost: string;
  wizCompactTip: string;
  wizCompactCta: string;
  wizCustomTitle: string;
  wizCustomDesc: string;
  wizCustomCost: string;
  wizCustomTip: string;
  wizCustomCta: string;
  wizCustomContinue: string;
  wizGuideLabel: string;
  wizBadgeFull: string;
  wizBadgeCompact: string;
  wizBadgeCustom: string;
  builderStep1: string;
  builderStep2: string;
  builderQuickLabel: string;
  builderPackAllCompact: string;
  builderPackEveryday: string;
  builderPackShopping: string;
  builderPackHome: string;
  builderPackNature: string;
  builderPackLegal: string;
  builderPackCivic: string;
  builderClear: string;
  builderSelectAll: string;
  builderAsideKicker: string;
  builderAsideSub: string;
  builderModeCompact: string;
  builderModeDirect: string;
  builderModeAria: string;
  builderCompactTip: string;
  builderDirectTip: string;
  builderHeavyTip: string;
  builderStatusLean: string;
  builderStatusGood: string;
  builderStatusHeavy: string;
  builderEmptyTitle: string;
  builderEmptySub: string;
  builderAllSelected: string;
  builderPasteIn: string;
  builderCopiedCustom: string;
  builderModSingle: string;
  builderModsWord: string;
  builderToolSingle: string;
  builderToolsWord: string;
  builderRouterToolsWord: string;
  builderSelectedWord: string;
  builderMoreAria: string;
  builderInfoAria: string;
  clients: ClientGuide[];
  svcDbaPubName: string;
  svcDbaPubDesc: string;
  svcElName: string;
  svcElDesc: string;
  svcRemaName: string;
  svcRemaDesc: string;
  svcCvrName: string;
  svcCvrDesc: string;
  svcAddrName: string;
  svcAddrDesc: string;
  svcVejrName: string;
  svcVejrDesc: string;
  svcDrName: string;
  svcDrDesc: string;
  svcFtName: string;
  svcFtDesc: string;
  svcDstName: string;
  svcDstDesc: string;
  svcKalName: string;
  svcKalDesc: string;
  svcValName: string;
  svcValDesc: string;
  svcGgName: string;
  svcGgDesc: string;
  svcHavName: string;
  svcHavDesc: string;
  svcLuftName: string;
  svcLuftDesc: string;
  svcBoligName: string;
  svcBoligDesc: string;
  svcBilName: string;
  svcBilDesc: string;
  svcTilbudName: string;
  svcTilbudDesc: string;
  svcLoveName: string;
  svcLoveDesc: string;
  svcSvoemName: string;
  svcSvoemDesc: string;
  svcPriserName: string;
  svcPriserDesc: string;
  svcUdinaturenName: string;
  svcUdinaturenDesc: string;
  svcArterName: string;
  svcArterDesc: string;
  svcHavneName: string;
  svcHavneDesc: string;
  svcBroerName: string;
  svcBroerDesc: string;
  svcFindSmileyName: string;
  svcFindSmileyDesc: string;
  svcDommeName: string;
  svcDommeDesc: string;
  svcStatstidendeName: string;
  svcStatstidendeDesc: string;
  svcEnergiName: string;
  svcEnergiDesc: string;
  svcMedicinName: string;
  svcMedicinDesc: string;
  svcBibliotekName: string;
  svcBibliotekDesc: string;
  svcUdbudName: string;
  svcUdbudDesc: string;
  svcAuktionerName: string;
  svcAuktionerDesc: string;
  svcAffaldName: string;
  svcAffaldDesc: string;
  svcThetaPubName: string;
  svcThetaPubDesc: string;
  svcBankName: string;
  svcBankDesc: string;
  svcDbaLocName: string;
  svcDbaLocDesc: string;
  svcThetaLocName: string;
  svcThetaLocDesc: string;
  svcOaseName: string;
  svcOaseDesc: string;
  svcAulaName: string;
  svcAulaDesc: string;
  svcHoldsportName: string;
  svcHoldsportDesc: string;
  svcNemligName: string;
  svcNemligDesc: string;
  svcTraderaName: string;
  svcTraderaDesc: string;
  svcFacebookName: string;
  svcFacebookDesc: string;
  studioKicker: string;
  studioH3: string;
  studioBody: string;
  studioVisit: string;
  studioSource: string;
  shareKicker: string;
  shareHeading: string;
  shareSub: string;
  sharePostText: string;
  sharePostTitle: string;
  shareCopyLink: string;
  shareNative: string;
  shareCopiedLink: string;
  shareCopiedTheta: string;
  shareCopiedMeningspunktet: string;
  quietNodTag: string;
  quietNodText: string;
  ogImageAlt: string;
  seoKeywords: string;
  euHeroPill: string;
  euSealTitle: string;
  euSealBody: string;
  euMadeLabel: string;
  euMadeTitle: string;
  euMadeBody: string;
  footerLeftHtml: string;
  footerRight: string;
  modalCopy: string;
  modalDone: string;
  modalToolsLabel: string;
  services: Record<string, ServiceCopy>;
  workflows: WorkflowCopy[];
}

function buildClientGuides(mcpUrl: string, lang: UiLang): ClientGuide[] {
  const genericJson = JSON.stringify({ mcpServers: { dk: { url: mcpUrl } } }, null, 2);
  const geminiJson = JSON.stringify({ mcpServers: { dk: { httpUrl: mcpUrl } } }, null, 2);
  const vscodeJson = JSON.stringify({ servers: { dk: { type: 'http', url: mcpUrl } } }, null, 2);
  const codexToml = `[mcp_servers.dk]\nurl = ${JSON.stringify(mcpUrl)}`;

  if (lang === 'da') {
    return [
      {
        id: 'chatgpt',
        name: 'ChatGPT',
        note: 'Web: Plugins → + → Tilføj brugerdefineret MCP-server (ingen auth). Desktop: Indstillinger → MCP-servere → Tilføj server → Streamable HTTP.',
        snippets: [{ label: 'MCP-server URL (Streamable HTTP)', code: mcpUrl, toast: 'MCP-URL kopieret' }],
      },
      {
        id: 'claude',
        name: 'Claude',
        note: 'Claude.ai & Desktop: Tilpas → Connectors → + → Tilføj brugerdefineret connector (intet login). Eller brug Claude Code CLI herunder.',
        snippets: [
          { label: 'Connector URL (Claude.ai / Desktop)', code: mcpUrl, toast: 'MCP-URL kopieret' },
          { label: 'Claude Code CLI', code: `claude mcp add --transport http dk ${mcpUrl}`, toast: 'CLI-kommando kopieret' },
        ],
      },
      {
        id: 'gemini',
        name: 'Gemini',
        note: 'Kør Gemini CLI-kommandoen eller tilføj httpUrl i ~/.gemini/settings.json (bruger) eller .gemini/settings.json (projekt).',
        snippets: [
          { label: 'Gemini CLI', code: `gemini mcp add --transport http dk ${mcpUrl}`, toast: 'CLI-kommando kopieret' },
          { label: '~/.gemini/settings.json', code: geminiJson, toast: 'JSON-konfig kopieret' },
        ],
      },
      {
        id: 'codex',
        name: 'Codex',
        note: 'Tilføj via OpenAI Codex CLI eller indsæt i ~/.codex/config.toml (virker i Codex CLI og Codex App).',
        snippets: [
          { label: 'Codex CLI', code: `codex mcp add dk --url ${mcpUrl}`, toast: 'CLI-kommando kopieret' },
          { label: '~/.codex/config.toml', code: codexToml, toast: 'TOML-konfig kopieret' },
        ],
      },
      {
        id: 'cursor',
        name: 'Cursor',
        note: 'Åbn Indstillinger → Tools & MCP → Add Custom MCP, eller indsæt i ~/.cursor/mcp.json (eller .cursor/mcp.json).',
        snippets: [{ label: '~/.cursor/mcp.json', code: genericJson, toast: 'JSON-konfig kopieret' }],
      },
      {
        id: 'vscode',
        name: 'VS Code',
        note: 'Command Palette → MCP: Add Server… → HTTP, eller gem i .vscode/mcp.json (VS Code & Copilot bruger "servers" og "type": "http").',
        snippets: [{ label: '.vscode/mcp.json', code: vscodeJson, toast: 'JSON-konfig kopieret' }],
      },
      {
        id: 'windsurf',
        name: 'Windsurf / Devin',
        note: 'Åbn Customize → MCPs (eller Cascade → Open MCP config file) og indsæt i ~/.config/devin/mcp_config.json eller ~/.codeium/windsurf/mcp_config.json.',
        snippets: [{ label: 'mcp_config.json', code: genericJson, toast: 'JSON-konfig kopieret' }],
      },
      {
        id: 'generic',
        name: 'Anden MCP',
        note: 'Virker med enhver klient der understøtter MCP Streamable HTTP (ingen OAuth, ingen API-nøgle) — eller lokal stdio via installeren ovenfor.',
        snippets: [
          { label: 'Streamable HTTP-endpoint', code: mcpUrl, toast: 'MCP-URL kopieret' },
          { label: 'Generisk MCP JSON', code: genericJson, toast: 'JSON-konfig kopieret' },
        ],
      },
    ];
  }

  return [
    {
      id: 'chatgpt',
      name: 'ChatGPT',
      note: 'Web: Plugins → + → Add custom MCP server (no auth). Desktop: Settings → MCP servers → Add server → Streamable HTTP.',
      snippets: [{ label: 'MCP Server URL (Streamable HTTP)', code: mcpUrl, toast: 'Copied MCP URL' }],
    },
    {
      id: 'claude',
      name: 'Claude',
      note: 'Claude.ai & Desktop: Customize → Connectors → + → Add custom connector (no sign-in needed). Or use Claude Code CLI below.',
      snippets: [
        { label: 'Connector URL (Claude.ai / Desktop)', code: mcpUrl, toast: 'Copied MCP URL' },
        { label: 'Claude Code CLI', code: `claude mcp add --transport http dk ${mcpUrl}`, toast: 'Copied CLI command' },
      ],
    },
    {
      id: 'gemini',
      name: 'Gemini',
      note: 'Run the Gemini CLI command or add httpUrl to ~/.gemini/settings.json (user) or .gemini/settings.json (project).',
      snippets: [
        { label: 'Gemini CLI', code: `gemini mcp add --transport http dk ${mcpUrl}`, toast: 'Copied CLI command' },
        { label: '~/.gemini/settings.json', code: geminiJson, toast: 'Copied JSON config' },
      ],
    },
    {
      id: 'codex',
      name: 'Codex',
      note: 'Add via OpenAI Codex CLI or paste into ~/.codex/config.toml (works in Codex CLI and Codex App).',
      snippets: [
        { label: 'Codex CLI', code: `codex mcp add dk --url ${mcpUrl}`, toast: 'Copied CLI command' },
        { label: '~/.codex/config.toml', code: codexToml, toast: 'Copied TOML config' },
      ],
    },
    {
      id: 'cursor',
      name: 'Cursor',
      note: 'Open Settings → Tools & MCP → Add Custom MCP, or add to ~/.cursor/mcp.json (or .cursor/mcp.json).',
      snippets: [{ label: '~/.cursor/mcp.json', code: genericJson, toast: 'Copied JSON config' }],
    },
    {
      id: 'vscode',
      name: 'VS Code',
      note: 'Command Palette → MCP: Add Server… → HTTP, or save in .vscode/mcp.json (VS Code & Copilot use "servers" and "type": "http").',
      snippets: [{ label: '.vscode/mcp.json', code: vscodeJson, toast: 'Copied JSON config' }],
    },
    {
      id: 'windsurf',
      name: 'Windsurf / Devin',
      note: 'Open Customize → MCPs (or Cascade → Open MCP config file) and add to ~/.config/devin/mcp_config.json or ~/.codeium/windsurf/mcp_config.json.',
      snippets: [{ label: 'mcp_config.json', code: genericJson, toast: 'Copied JSON config' }],
    },
    {
      id: 'generic',
      name: 'Any MCP',
      note: 'Works with any client supporting MCP Streamable HTTP (no OAuth, no API key required) — or local stdio via the installer above.',
      snippets: [
        { label: 'Streamable HTTP endpoint', code: mcpUrl, toast: 'Copied MCP URL' },
        { label: 'Generic MCP JSON', code: genericJson, toast: 'Copied JSON config' },
      ],
    },
  ];
}

export function buildCopy(mcpUrl: string, version: string): Record<UiLang, LandingCopy> {
  return {
    en: {
      title: 'DK-MCP — Everyday Denmark, connected',
      description:
        'One open-source MCP server for everyday life in Denmark, built by Skarnlabs. Works with ChatGPT, Claude, Gemini, Codex, Cursor, VS Code, Windsurf, and any MCP client.',
      navLive: 'Try',
      navFlows: 'Flows',
      navServices: 'Local',
      navPrivacy: 'Privacy',
      h1: 'Everyday Denmark, connected',
      stageSub: 'One MCP link that gives ChatGPT, Claude, Gemini, Cursor, and any MCP client live Danish data.',
      lead: 'Electricity prices, DBA, CVR, weather, news, and your own personal accounts — directly inside the AI you already use.',
      decodeItems: [
        { label: 'Deals', sig: 'TILBUDSAVISER · DK', q: 'Where is coffee cheapest across Danish supermarkets this week?', tool: 'tilbud_search', args: { query: 'kaffe', city: 'København', limit: 6 } },
        { label: 'Mortgage', sig: 'TOTALKREDIT · NYKREDIT', q: 'What does a 4M DKK mortgage cost at today’s Danish rates?', tool: 'bolig_mortgage_rates', args: { priceDkk: 4000000 } },
        { label: 'Power', sig: 'DK2 · ENERGINET', q: 'When is it cheapest to charge the EV tonight?', tool: 'elpriser_cheapest', args: { area: 'DK2', hours: 2 } },
        { label: 'DBA', sig: 'DBA.DK · PRICE CHECK', q: 'What’s a fair price for a used Christiania bike on DBA?', tool: 'dba_price_check', args: { query: 'christianiacykel', pages: 1 } },
        { label: 'Law', sig: 'RETSINFORMATION · § 59', q: 'What does the Danish Rent Act actually say about deposits?', tool: 'love_read', args: { eliLink: '/eli/lta/2022/341', section: '59', maxSections: 1 } },
        { label: 'Rent', sig: 'LEJEBOLIG · 2100 Ø', q: 'What’s the median apartment rent in Østerbro right now?', tool: 'bolig_rentals', args: { zipCode: '2100', limit: 3 } },
        { label: 'CVR', sig: 'CVR · 24256790', q: 'Look up Novo Nordisk in CVR — owners, board & staff', tool: 'cvr_lookup', args: { cvr: '24256790' } },
        { label: 'News', sig: 'DR NYHEDER · LIVE', q: 'What are Denmark’s top news headlines right now?', tool: 'dk_news', args: { section: 'allenyheder', limit: 4 } },
      ],
      how1: '1. Copy the link',
      how2: '2. Paste in ChatGPT, Claude, Gemini, or any MCP client',
      how3: '3. Ask in plain Danish or English',
      worksWithLabel: 'Setup guides:',
      horizonKicker: 'Denmark, right now — live through this server',
      hzDeals: 'Weekly deals',
      hzMortgage: 'Mortgage · 30y',
      hzPower: 'Power · DK2',
      hzDba: 'DBA · Used',
      hzLove: 'Danish Law',
      hzRent: 'Rent · 2100 Ø',
      hzCvr: 'CVR · Company',
      hzNews: 'DR News',
      hzPrevAria: 'Previous example',
      hzNextAria: 'Next example',
      statsKicker: 'Public MCP counter · Zero tracking',
      statsH2: 'Live stats',
      statsCallsLabel: 'Public tool calls',
      statsCallsSinceBoot: 'since last restart',
      statsCallsAllTime: 'total served',
      statsInstallsLabel: 'Local installer',
      statsInstallsSub: '/install.sh fetches',
      statsDataLabel: 'User data stored',
      statsDataVal: '0 bytes',
      statsDataSub: '0 cookies · 0 IPs · 0 queries',
      statsTopLabel: 'Most called modules',
      statsTopEmpty: 'Waiting for the first call — click a tab above or connect your AI.',
      statsUptimeLabel: 'Uptime',
      statsJsonLink: 'GET /stats →',
      statsNote:
        'Only anonymous tool ticks are counted — zero IPs, zero queries, zero cookies. Personal modules (Bank, Aula, Holdsport, Nemlig) run 100% locally and never touch our server — we couldn’t tell you what anyone bought or traded if we tried.',
      statsUnavailable: '—',
      proofVerifiedShort: 'verified',
      proofLiveShort: 'live',
      proofCallsUnit: 'calls',
      proofInstallsUnit: 'local installs',
      proofZero: '0 bytes user data',
      proofDetails: 'Details ↓',
      flowsKicker: 'Built-in MCP prompts & portable agent skills',
      flowsH2: 'Ready-made Danish flows',
      flowsSub:
        'The real value isn’t 66 isolated tools — it’s chaining them together. All 29 public flows are built into dkmcp.dk/mcp as MCP prompts and ship as portable SKILL.md files.',
      flowsFooterHtml:
        'Using Claude Code, Cursor, or Antigravity? Browse all 38 portable <code>SKILL.md</code> files in <a href="https://github.com/thrugz/dk-mcp/tree/main/skills" target="_blank" rel="noopener">github.com/thrugz/dk-mcp/skills →</a>',
      flowFilterAria: 'Filter Danish flows by category',
      flowCatAll: 'All',
      flowCatHome: 'Home & energy',
      flowCatShop: 'Shop & cars',
      flowCatCivic: 'Law & civic',
      flowCatNature: 'Nature & trips',
      flowCatEveryday: 'Everyday',
      flowCatLocal: 'Local',
      copiedPrompt: 'Copied example prompt',
      whyMcpKicker: 'What is MCP?',
      whyMcpH2: 'Why use an MCP?',
      whyMcpSub:
        'MCP (Model Context Protocol) works like a USB-C port for your AI. Plug in one link and it can pull live Danish data straight from the source instead of guessing.',
      whyToggleAria: 'Compare AI with and without MCP',
      whyToggleOn: 'With MCP',
      whyToggleOff: 'Without MCP',
      whyStagePlugged: 'Plugged in · live Danish data',
      whyStageUnplugged: 'Unplugged · guessing from memory',
      whyCaptionPlugged: 'Plugged in: your AI fetches real Danish facts in one step. Try pulling the plug.',
      whyCaptionUnplugged: 'Without MCP, your AI can only guess from old training data or ask you to open five tabs yourself.',
      whySvgTitle: 'Animation showing how MCP connects an AI assistant to live Danish data sources',
      whySvgDesc: 'An AI assistant plugs a single MCP connector into DK-MCP to receive live power prices, weather, and Danish law instead of guessing.',
      whySvgAiLabel: 'YOUR AI',
      whySvgBubbleOn: '02–04: 0.42 kr/kWh ✓',
      whySvgBubbleOff: 'Hmm… maybe 2 kr?',
      whySvgPromptHint: '“Cheap power tonight?”',
      whySvgSrcPower: 'Power',
      whySvgSrcPowerVal: '0.42 kr',
      whySvgSrcWeather: 'DMI Weather',
      whySvgSrcWeatherVal: '14° · dry',
      whySvgSrcLaw: 'Danish Law',
      whySvgSrcLawVal: '§ 59',
      whySvgPlugHint: 'Click plug',
      whyP1Title: 'Live facts, not guesses',
      whyP1Body: 'Your AI reads today’s power prices, weather, and laws straight from the source instead of answering from memory.',
      whyP2Title: 'One question, not five tabs',
      whyP2Body: 'Ask about a home, car, or weekly shop and your AI checks several Danish sources at once, then gives you one answer.',
      whyP3Title: 'One plug for every AI',
      whyP3Body: 'The same link works in ChatGPT, Claude, Gemini, and Cursor. Switch apps tomorrow and keep all your Danish tools.',
      moduleNames: {
        dba: 'DBA.dk',
        theta: 'Theta',
        elpriser: 'Elpriser & CO2',
        rema: 'REMA 1000',
        cvr: 'CVR',
        adresser: 'Addresses',
        vejr: 'DMI Weather',
        dr: 'DR News',
        folketinget: 'Folketinget',
        dst: 'StatBank',
        kalender: 'Holidays',
        valuta: 'Currency',
        guloggratis: 'GulogGratis',
        hav: 'Sea & Waves',
        luft: 'Pollen & AQI',
        bolig: 'Boligsiden & BBR',
        bil: 'Motorregister',
        tilbud: 'Weekly Offers',
        love: 'Danish Law',
        svoemmehal: 'Swimming Pools',
        priser: 'Danish Prices',
        udinaturen: 'Udinaturen',
        arter: 'Arter & Fungi',
        havne: 'Harbours',
        broer: 'Bridges & Ferries',
        findsmiley: 'FindSmiley',
        domme: 'Court Rulings',
        statstidende: 'Statstidende',
        energi: 'Grid & Heating',
        medicin: 'Medicin.dk',
        bibliotek: 'Bibliotek.dk',
        udbud: 'Public Tenders',
        auktioner: 'Auctions',
        affald: 'Recycling',
      },
      copyUrl: 'Copy URL',
      copyShort: 'Copy',
      copiedUrl: 'Copied MCP URL',
      copiedCli: 'Copied CLI command',
      copiedJson: 'Copied JSON config',
      copiedInstaller: 'Copied installer command',
      copiedGeneric: 'Copied',
      demoTitle: 'Try a live question',
      demoBtnEl: 'Cheapest power',
      demoBtnGreen: 'Greenest power',
      demoBtnCvr: 'Novo Nordisk CVR',
      demoBtnDr: 'DR headlines',
      demoBtnRema: 'REMA deals',
      demoBtnDba: 'DBA cargo bikes',
      demoIdle: 'Pick a prompt above to query live Danish data.',
      demoCalling: 'Fetching',
      servicesH2: '2. Add personal accounts — 100% local',
      servicesSub: 'Optional: connect Bank, Aula, Holdsport, Nemlig, Theta, Oase, Tradera, Facebook Marketplace, or DBA selling. Everything stays on your own machine.',
      pubTag: 'Hosted · 34 modules · 66 tools · 29 flows',
      pubH3: 'Public Danish data',
      pubSub: 'Read-only, stateless, no account needed.',
      catAll: 'All',
      catDaily: 'Daily & weather',
      catShop: 'Shopping & prices',
      catHome: 'Home, car & law',
      catSociety: 'Society & data',
      svcShowAll: 'Show all 34 modules',
      svcShowLess: 'Show fewer',
      svcSuggestName: 'Missing a Danish source?',
      svcSuggestDesc: 'Suggest a module or open a PR on GitHub (MIT)',
      svcPrivacyTileName: 'Keychain & privacy',
      svcPrivacyTileDesc: 'AES-256-GCM locally — never touches our server',
      privTag: 'Local only · 7 local + DBA & Theta',
      privH3: 'Personal accounts',
      privSub: 'Encrypted locally. You approve every write.',
      installNoteHtml: 'Installs into <code>~/.dk-mcp</code> and opens the local setup dashboard. Keep it current anytime with <code>dk-mcp update</code>.',
      privacyH2: 'Privacy, GDPR & reliability',
      privacySub: 'Built in Copenhagen on European infrastructure — separated cleanly between public data and your private life, and continuously verified automatically.',
      p1Title: 'GDPR by design',
      p1Body: 'Stateless and read-only. No accounts, no cookies, and no personal data stored. Basic EU-hosted visit and click counts use daily rotating hashes with no raw IPs or cross-day profiles, and honour Do Not Track and Global Privacy Control.',
      p2Title: 'European infrastructure',
      p2Body: 'Hosted in Europe at dkmcp.dk and open-source (MIT) so anyone can inspect the code or self-host.',
      p3Title: 'Private stays on your machine',
      p3Body: 'Bank (PSD2), Aula (MitID), Holdsport, Nemlig, Theta personal, Oase, Tradera, Facebook Marketplace, and DBA selling never touch our server — encrypted locally with manual approval before every write.',
      p4Title: 'Continuously verified',
      p4Body: 'All 34 public Danish sources (24 official open APIs + 10 commercial sites) are smoke-tested automatically on a schedule and tracked by tier via /status.json with zero user tracking.',
      verifyChecking: 'Automated source verification active · /status.json',
      verifyAllOk: 'public sources verified',
      verifyPartial: 'public sources live',
      verifyCheckedPrefix: 'checked',
      verifyJustNow: 'just now',
      verifyMinAgo: 'm ago',
      verifyHourAgo: 'h ago',
      verifyModOk: 'Verified automatically',
      verifyModFail: 'Upstream check degraded',
      verifyTierOfficial: 'official',
      verifyTierCommercial: 'commercial',
      techSummary: 'Technical details & manual client setup',
      techEndpointLabel: 'Streamable HTTP endpoint',
      techCliLabel: 'Claude Code CLI',
      techJsonLabel: 'Cursor / VS Code / MCP JSON',
      techBudgetNote:
        'Context-polite by design: public /mcp exposes 66 tools across 34 modules (≤4 per module). Pick only what you use above for a tailored ?services=… URL, choose a lean bundle (/mcp/everyday, /mcp/shopping, /mcp/home, /mcp/nature, /mcp/legal, /mcp/civic), or use the 2-tool compact router (/mcp/compact, ~430 tokens). Locally, unconfigured personal modules are auto-skipped (or set DK_MODE=compact).',
      techProtoNote: 'Protocol: MCP Streamable HTTP (hosted) and stdio (local). Per-IP rate limiting, zero cookies, MIT licensed.',
      wizH2: '1. Choose your DK-MCP edition',
      wizSub: 'Go all-in with all 34 Danish sources, or hand-pick only what you need — you can always come back and adjust.',
      wizStepEdition: 'Edition',
      wizStepModules: 'Modules',
      wizStepConnect: 'Connect',
      wizBack: '← Back',
      wizEditModules: 'Edit modules',
      wizFullTitle: 'Full',
      wizFullDesc: 'All 66 tools directly',
      wizFullCost: '~14.6K tok',
      wizFullTip: 'Exposes all 66 tools directly with zero router overhead. Can crowd smaller ChatGPT or Claude windows.',
      wizFullCta: 'Get link →',
      wizCompactTitle: 'Compact',
      wizCompactBadge: 'Recommended',
      wizCompactDesc: 'All 34 modules, lightweight',
      wizCompactCost: '~430 tok',
      wizCompactTip: '2 smart router tools reach all 34 modules while using ~97% fewer tokens — keeps any AI fast.',
      wizCompactCta: 'Get link →',
      wizCustomTitle: 'Custom',
      wizCustomDesc: 'Pick only what you use',
      wizCustomCost: '~0.2–4K tok',
      wizCustomTip: 'Pick individual Danish modules or start from a fast pack for a lean, direct link.',
      wizCustomCta: 'Select modules →',
      wizCustomContinue: 'Get link & guide →',
      wizGuideLabel: 'Setup guide',
      wizBadgeFull: 'Full · 66 tools',
      wizBadgeCompact: 'Compact · 34 modules',
      wizBadgeCustom: 'Custom',
      builderStep1: 'Pick what you use',
      builderStep2: 'Copy URL & paste into your AI',
      builderQuickLabel: 'Packs',
      builderPackAllCompact: 'All',
      builderPackEveryday: 'Everyday',
      builderPackShopping: 'Shopping',
      builderPackHome: 'Home',
      builderPackNature: 'Nature',
      builderPackLegal: 'Legal',
      builderPackCivic: 'Civic',
      builderClear: 'Clear',
      builderSelectAll: 'All',
      builderAsideKicker: 'Your MCP URL',
      builderAsideSub: 'Click any module to toggle — your link updates live.',
      builderModeCompact: 'Compact',
      builderModeDirect: 'Direct',
      builderModeAria: 'Tool mode',
      builderCompactTip: '2 router tools reach every selected module (~430 tokens). Recommended when selecting many modules.',
      builderDirectTip: 'Each selected module exposes its own tools directly — zero extra lookup. Best for a few modules.',
      builderHeavyTip: 'Over 40 direct tools can crowd ChatGPT or Claude Desktop. Pick Compact for just 2 router tools (~430 tokens).',
      builderStatusLean: 'Lean ✓',
      builderStatusGood: 'Good',
      builderStatusHeavy: 'Heavy',
      builderEmptyTitle: 'Pick at least one module',
      builderEmptySub: 'Click module cards or pick a pack above.',
      builderAllSelected: 'All 34 public Danish modules',
      builderPasteIn: 'Paste into',
      builderCopiedCustom: 'Copied tailored MCP URL — paste it into your AI client',
      builderModSingle: 'module',
      builderModsWord: 'modules',
      builderToolSingle: 'tool',
      builderToolsWord: 'tools',
      builderRouterToolsWord: 'router tools',
      builderSelectedWord: 'selected',
      builderMoreAria: 'More URL options',
      builderInfoAria: 'Module details',
      clients: buildClientGuides(mcpUrl, 'en'),
      svcDbaPubName: 'DBA.dk',
      svcDbaPubDesc: 'Search listings & fair price checks',
      svcElName: 'Elpriser & CO2',
      svcElDesc: 'Hourly DK1/DK2 spot prices & greenest hours',
      svcRemaName: 'REMA 1000',
      svcRemaDesc: 'Live supermarket prices & weekly deals',
      svcCvrName: 'CVR Register',
      svcCvrDesc: 'Company lookup, owners & status',
      svcAddrName: 'Adressevælger',
      svcAddrDesc: 'Official Danish addresses & coordinates',
      svcVejrName: 'DMI Vejr',
      svcVejrDesc: 'Harmonie weather forecasts across Denmark',
      svcDrName: 'DR Nyheder',
      svcDrDesc: 'Live Danish news headlines',
      svcFtName: 'Folketinget',
      svcFtDesc: 'Parliamentary bills, laws & politicians',
      svcDstName: 'Danmarks Statistik',
      svcDstDesc: 'Search & query live official StatBank data',
      svcKalName: 'Helligdage',
      svcKalDesc: 'Public holidays, week numbers & school breaks',
      svcValName: 'Valuta',
      svcValDesc: 'Live ECB exchange rates to DKK',
      svcGgName: 'GulogGratis.dk',
      svcGgDesc: 'Second-hand search across Denmark',
      svcHavName: 'Hav & Vinterbadning',
      svcHavDesc: 'Sea temperatures & wave heights at Danish beaches',
      svcLuftName: 'Luft, Pollen & Dagslys',
      svcLuftDesc: 'Birch/grass pollen, European AQI & daylight hours',
      svcBoligName: 'Boligsiden, Byggegrunde & Leje',
      svcBoligDesc: 'Homes & plots for sale, BBR, mortgage rates & postcode rent medians',
      svcBilName: 'Nummerplade (Motorregister)',
      svcBilDesc: 'Vehicle specs, trailer weight, syn/odometer history & debt check',
      svcTilbudName: 'Tilbudsaviser',
      svcTilbudDesc: 'Weekly flyers across Netto, Føtex, Bilka, Lidl, REMA & more',
      svcLoveName: 'Danske Love (Retsinformation)',
      svcLoveDesc: 'Search & read official Danish law paragraphs (§)',
      svcSvoemName: 'Svømmehaller',
      svcSvoemDesc: '104+ Danish pools, facilities, prices & live SvømKBH hours',
      svcPriserName: 'Danske Priser',
      svcPriserDesc: 'Prisjagt, Komplett, Elgiganten, Power & Danish mobile operators in DKK',
      svcUdinaturenName: 'Udinaturen & Shelters',
      svcUdinaturenDesc: '1,850+ shelters, campfires, tent sites, Blue Flag beaches & outdoor spots',
      svcArterName: 'Arter & Svampeatlas',
      svcArterDesc: 'Recent Danish wildlife, bird & mushroom sightings via Arter.dk & GBIF',
      svcHavneName: 'Danske Havne',
      svcHavneDesc: '392 Danish marinas & harbours: depth, coordinates & guest facilities',
      svcBroerName: 'Broer & Færger',
      svcBroerDesc: 'Live Storebælt & Øresund bridge traffic + 9 Danish island ferries',
      svcFindSmileyName: 'FindSmiley',
      svcFindSmileyDesc: 'Official Fødevarestyrelsen food-hygiene smiley reports for restaurants & cafes',
      svcDommeName: 'Domsdatabasen',
      svcDommeDesc: 'Search & read published rulings from Danish courts (Højesteret, landsretter)',
      svcStatstidendeName: 'Statstidende',
      svcStatstidendeDesc: 'Official Danish legal gazette: bankruptcies, probate & company notices',
      svcEnergiName: 'Nettarif & Fjernvarme',
      svcEnergiDesc: 'Hourly grid delivery tariffs (Datahub) & ~380 district heating prices',
      svcMedicinName: 'Min.Medicin.dk',
      svcMedicinDesc: 'Danish medicine lookup: active ingredients, dosing & side effects',
      svcBibliotekName: 'Bibliotek.dk & eReolen',
      svcBibliotekDesc: 'Search Danish public library books, audiobooks & digital loans',
      svcUdbudName: 'Offentlige Udbud',
      svcUdbudDesc: 'Active Danish public procurement tenders via EU TED',
      svcAuktionerName: 'Bruun Rasmussen',
      svcAuktionerDesc: 'Search Danish design, art & antique auction lots and estimates',
      svcAffaldName: 'Affald & Genbrug',
      svcAffaldDesc: 'Official 10-fraction Danish waste sorting & nearby recycling centres',
      svcThetaPubName: 'Theta',
      svcThetaPubDesc: 'Public Danish community groups, local events & posts on app.theta.dk',
      svcBankName: 'Bank (PSD2)',
      svcBankDesc: 'Read-only balances, spending & subscriptions',
      svcDbaLocName: 'DBA.dk Seller',
      svcDbaLocDesc: 'Draft ads with photos & triage buyer chats',
      svcThetaLocName: 'Theta Personal',
      svcThetaLocDesc: 'Home feed, private groups, DMs, RSVPs & posting',
      svcOaseName: 'Oase',
      svcOaseDesc: 'Encrypted group chat, feed posts & media via Promise login',
      svcAulaName: 'Aula (MitID)',
      svcAulaDesc: 'Weekplans, calendar, messages & pickup',
      svcHoldsportName: 'Holdsport',
      svcHoldsportDesc: 'Training, matches, RSVPs & club chat',
      svcNemligName: 'Nemlig.com',
      svcNemligDesc: 'Grocery search, organic filter & basket',
      svcTraderaName: 'Tradera.com',
      svcTraderaDesc: 'Nordic auctions, Buy Now & sold prices in DKK',
      svcFacebookName: 'FB Marketplace (beta)',
      svcFacebookDesc: 'Local browser search, assisted drafts & Marketplace inbox',
      studioKicker: 'Skarnlabs · Copenhagen',
      studioH3: 'AI systems your team actually runs.',
      studioBody:
        'DK-MCP is open-source giftware for Denmark. For private company MCP infrastructure — ERP, e-conomic, or internal agents — talk to us at Skarnlabs.',
      studioVisit: 'skarnlabs.dk →',
      studioSource: 'Source (MIT)',
      shareKicker: 'Share DK-MCP',
      shareHeading: 'Pass it on to a Danish group or colleague',
      shareSub: 'Zero tracking pixels. Danish & open networks first.',
      sharePostText:
        'DK-MCP — one free, EU-hosted open-source MCP link connecting ChatGPT, Claude, Gemini & Cursor to live Danish data (Elpriser, Boligsiden/BBR, Motorregister, Udinaturen, FindSmiley, Domsdatabasen, CVR, DMI, Retsinformation & more).',
      sharePostTitle: 'DK-MCP — Everyday Denmark, connected (free EU-hosted MCP server)',
      shareCopyLink: 'Copy link',
      shareNative: 'Share…',
      shareCopiedLink: 'Link copied',
      shareCopiedTheta: 'Post copied — paste it into a Theta group or message',
      shareCopiedMeningspunktet: 'Post copied — paste it on Meningspunktet',
      quietNodTag: 'Fair play',
      quietNodText:
        'Your blocker hid the share buttons, and we respect that. If you ever want to pass this along, grab the plain link.',
      ogImageAlt:
        'DK-MCP — Everyday Denmark, connected. 34 public Danish MCP modules (66 tools) + 100% local personal mode.',
      seoKeywords:
        'DK-MCP, Denmark MCP server, Danish AI tools, ChatGPT Denmark, Claude MCP Denmark, Elpriser API, Boligsiden BBR, Motorregister nummerplade, Udinaturen shelters, FindSmiley, Domsdatabasen, Statstidende, Medicin.dk, Bibliotek.dk, CVR register, DMI weather, Retsinformation, DBA, Aula, Skarnlabs',
      euHeroPill: 'EU-hosted · GDPR',
      euSealTitle: 'GDPR by design · EU',
      euSealBody: 'Stateless, zero cookies, hosted on European infrastructure. Built in Copenhagen.',
      euMadeLabel: 'Made in Europe',
      euMadeTitle: 'Proudly European',
      euMadeBody: 'Built in Copenhagen. Hosted in Europe. Open-source (MIT).',
      footerLeftHtml: `© 2026 <a href="${SKARNLABS_UTM_BASE}&amp;utm_content=footer">Skarnlabs</a> · MIT · v${escapeHtml(version)}`,
      footerRight:
        'Independent open-source project. Not affiliated with or endorsed by DBA, GulogGratis, Boligsiden, Lejebolig, Totalkredit/Nykredit, TjekBil, eTilbudsavis, Havneguide, Bruun Rasmussen, Medicin.dk, Aula, Holdsport, Nemlig, REMA 1000, or any listed public or commercial Danish service. Public data includes Fødevarestyrelsen (FindSmiley), GeoFA/GeoDanmark, GBIF/Arter.dk, Domsdatabasen, Statstidende, Energinet, Forsyningstilsynet, DBC/Bibliotek.dk, EU TED, OpenStreetMap contributors, and weather/marine/air data via Open-Meteo.com (CC BY 4.0) & DMI.',
      modalCopy: 'Copy',
      modalDone: 'Close',
      modalToolsLabel: 'Tools',
      services: {
        dba_public: {
          badge: 'Hosted · Zero Login',
          title: 'DBA.dk Search & Price Check',
          sub: 'Research fair second-hand prices and browse DBA listings from any MCP client.',
          steps: [
            ['Copy the hosted URL', `Add ${mcpUrl} in ChatGPT, Claude, Gemini, Codex, Cursor, VS Code, or any MCP client.`],
            ['Ask for a price check', 'Try: "Hvad er en fair pris for en brugt Bugaboo Fox 3 på DBA?"'],
            ['Zero personal data', 'Read-only public search with polite caching. No DBA account needed.'],
          ],
          code: mcpUrl,
          tools: ['dba_search', 'dba_get_listing', 'dba_filters', 'dba_price_check'],
        },
        elpriser: {
          badge: 'Hosted · Energinet',
          title: 'Elpriser & CO2 (DK1 & DK2)',
          sub: 'Live Energinet hourly spot prices, cheapest windows, and CO2 intensity.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Pick DK1 or DK2', 'DK1 = Jylland & Fyn · DK2 = Sjælland & Bornholm.'],
            ['Plan appliances & EV', 'Ask: "Hvornår er strømmen billigst og grønnest i DK2 i aften?"'],
          ],
          code: mcpUrl,
          tools: ['elpriser_today', 'elpriser_cheapest', 'elpriser_greenest'],
        },
        rema: {
          badge: 'Hosted · REMA 1000',
          title: 'REMA 1000 Prices & Tilbud',
          sub: 'Live Danish REMA 1000 prices, organic/dietary labels, and campaign offers.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Search groceries or deals', 'Ask: "Hvad er på tilbud i REMA 1000 lige nu?"'],
            ['Combine with Nemlig', 'Pair with the local Nemlig module for meal planning.'],
          ],
          code: mcpUrl,
          tools: ['rema_search'],
        },
        dr: {
          badge: 'Hosted · DR Nyheder',
          title: 'DR Nyheder',
          sub: 'Latest Danish news headlines across indland, udland, penge, politik & sport.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Pick a section or topic', 'Ask: "Giv mig et kort overblik over dagens nyheder fra DR."'],
            ['Always fresh', '5-minute polite cache directly from DR official feeds.'],
          ],
          code: mcpUrl,
          tools: ['dk_news'],
        },
        folketinget: {
          badge: 'Hosted · oda.ft.dk',
          title: 'Folketinget',
          sub: 'Search official Danish bills (Lovforslag), parliamentary cases, and politicians.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Search bills & laws', 'Ask: "Hvilke nye lovforslag om skole eller skat behandler Folketinget?"'],
            ['Official open data', 'Powered by Folketinget Open Data API (oda.ft.dk).'],
          ],
          code: mcpUrl,
          tools: ['ft_search_cases', 'ft_search_politicians'],
        },
        dst: {
          badge: 'Hosted · Statistikbanken',
          title: 'Danmarks Statistik',
          sub: 'Search, inspect, and query live official Statistics Denmark numbers (inflation, housing, population, wages).',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Find any dataset', 'Ask: "Hvad er Danmarks befolkningstal i 2026 fra Danmarks Statistik?"'],
            ['Pull live numbers', 'Queries Statistikbanken POST /v1/data directly for real tables and series.'],
          ],
          code: mcpUrl,
          tools: ['dst_search_tables', 'dst_table_info', 'dst_query_data'],
        },
        kalender: {
          badge: 'Hosted · Denmark Calendar',
          title: 'Helligdage & Ugenummer',
          sub: "Official Danish public holidays, today's ISO week number (uge X), and school breaks.",
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Check uge & holidays', 'Ask: "Hvilken uge er det nu, og hvornår er næste helligdag i Danmark?"'],
            ['School breaks', 'Includes Vinterferie (uge 7/8) and Efterårsferie (uge 42).'],
          ],
          code: mcpUrl,
          tools: ['dk_holidays'],
        },
        valuta: {
          badge: 'Hosted · ECB Rates',
          title: 'Valuta (DKK Converter)',
          sub: 'Live European Central Bank exchange rates for DKK, EUR, USD, SEK, NOK, GBP & more.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Convert instantly', 'Ask: "Hvad er 249 EUR i danske kroner i dag?"'],
            ['Updated daily', 'Direct from ECB reference rates, no API key needed.'],
          ],
          code: mcpUrl,
          tools: ['dk_currency_convert'],
        },
        guloggratis: {
          badge: 'Hosted · Zero Login',
          title: 'GulogGratis.dk',
          sub: 'Search Danish second-hand listings and read full listing details.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Search across Denmark', 'Ask: "Find en brugt trailer på GulogGratis i Jylland."'],
            ['Compare with DBA', 'Combine with DBA.dk for full second-hand market coverage.'],
          ],
          code: mcpUrl,
          tools: ['gg_search', 'gg_get_listing'],
        },
        hav: {
          badge: 'Hosted · Sea Temp & Waves',
          title: 'Hav & Vinterbadning',
          sub: 'Live sea surface temperatures and wave heights at popular Danish bathing spots.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Check your spot', 'Ask: "Hvor varmt er vandet ved Amager Strand eller Aarhus Havnebad i dag?"'],
            ['Bathing spots built in', 'Knows Amager Strand, Islands Brygge, Bellevue, Aarhus Havnebad, Skagen, Klitmøller & more.'],
          ],
          code: mcpUrl,
          tools: ['dk_sea_temp'],
        },
        luft: {
          badge: 'Hosted · Pollen, AQI & Daylight',
          title: 'Luft, Pollen & Dagslys',
          sub: 'Birch/grass/alder pollen counts, European Air Quality Index, and daylight hours.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Check pollen & air', 'Ask: "Hvordan er birkepollen og luftkvaliteten i København i dag?"'],
            ['Includes daylight', 'Shows sunrise, sunset, and total daylight duration.'],
          ],
          code: mcpUrl,
          tools: ['dk_pollen_aqi'],
        },
        bolig: {
          badge: 'Hosted · Boligsiden, BBR, Lejebolig & Realkredit',
          title: 'Danish Real Estate, Mortgage Rates & Rentals',
          sub: 'Search homes & building plots for sale, inspect official BBR facts & past sales, check postcode rent medians, and pull live Danish mortgage rates (Fastforrentet, F-kort, F3, F5) with monthly payment estimates.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Check price & BBR', 'Ask: "Find ejerlejligheder i 2100 under 5 mio. kr. og slå BBR og tidligere handler op."'],
            ['Compare buy vs. rent', 'Ask: "Hvad koster 4 mio. kr. om måneden med dagens realkreditrenter sammenlignet med huslejemedianen i 2100?"'],
          ],
          code: mcpUrl,
          tools: ['bolig_search', 'bolig_bbr', 'bolig_rentals', 'bolig_mortgage_rates'],
        },
        bil: {
          badge: 'Hosted · Motorregister (DMR)',
          title: 'Nummerplade (Motorregister)',
          sub: 'Look up any Danish vehicle by license plate: specs, trailer weight, full inspection (syn) & odometer history, insurance & debt check.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Check before buying', 'Ask: "Slå nummerpladen AB12345 op — tjek syn, km-historik, trækvægt og restgæld."'],
            ['Full inspection trail', 'Shows periodic syn dates, workshops, faults, and odometer readings.'],
          ],
          code: mcpUrl,
          tools: ['bil_lookup'],
        },
        tilbud: {
          badge: 'Hosted · eTilbudsavis',
          title: 'Tilbudsaviser',
          sub: 'Search live weekly supermarket & retail flyers across Netto, Føtex, Bilka, REMA 1000, Lidl, Meny, SuperBrugsen, Kvickly & jem & fix.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Find weekly grocery deals', 'Ask: "Hvor er kaffe og smør billigst på tilbud i København i denne uge?"'],
            ['Browse active catalogs', 'Lists currently running weekly flyers near any Danish city.'],
          ],
          code: mcpUrl,
          tools: ['tilbud_search', 'tilbud_catalogs'],
        },
        love: {
          badge: 'Hosted · Retsinformation.dk',
          title: 'Danske Love (Retsinformation)',
          sub: 'Search official Danish legislation and read exact statutory paragraphs (§) straight from Retsinformation.dk XML.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Look up any Danish law', 'Ask: "Hvad siger Lejeloven om depositum og fraflytning?"'],
            ['Verbatim statutory text', 'Reads real § paragraphs and links directly to Retsinformation.dk.'],
          ],
          code: mcpUrl,
          tools: ['love_search', 'love_read'],
        },
        svoemmehal: {
          badge: 'Hosted · 104+ Pools & Live SvømKBH',
          title: 'Danish Swimming Pools (Svømmehaller)',
          sub: 'Find 104+ public pools across Denmark by city, region, or facility (50m, varmtvandsbassin, familie, sauna, udspring) with live Copenhagen municipal opening hours.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Filter by facility', 'Ask: "Find en svømmehal med varmtvandsbassin og sauna i København eller Aarhus."'],
            ['Check live hours & prices', 'Ask: "Hvornår har Valby Vandkulturhus og Øbro-Hallen åbent i dag?"'],
          ],
          code: mcpUrl,
          tools: ['svoemmehal_search', 'svoemmehal_info'],
        },
        priser: {
          badge: 'Hosted · Prisjagt · Komplett · Elgiganten · Power · Danish Telcos',
          title: 'Danish Retail, Electronics & Mobile-Operator Prices (Danske Priser)',
          sub: 'Compare live DKK prices and stock across Prisjagt.dk (100+ Danish shops including Proshop, CompuMail, Føniks & CDON), Komplett.dk (official UCP catalog), Elgiganten.dk, Power.dk, plus live Danish mobile-operator phone + plan minimum totals across Call me, Norlys, Telenor, YouSee, 3, CBB, Telmore & OiSTER.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Compare retail & shop offers', 'Ask: "Find de bedste danske priser på en RTX 5060 gaming-laptop på Prisjagt, Komplett, Elgiganten og Power."'],
            ['Compare phones with mobile plans', 'Calls priser_mobil to compare live phone + subscription + binding minimum total ("mindstepris") across all 8 Danish operators vs. no-plan retail.'],
          ],
          code: mcpUrl,
          tools: ['priser_search', 'priser_offers', 'priser_product', 'priser_mobil'],
        },
        cvr: {
          badge: 'Hosted · Erhvervsstyrelsen',
          title: 'Danish CVR Register',
          sub: 'Verify Danish companies, owners, management, status, and reklamebeskyttelse.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Search by name or CVR', 'Ask: "Tjek CVR på håndværkeren før jeg bestiller."'],
            ['Respects CVR-loven', 'Always flags reklamebeskyttelse and bankruptcy status.'],
          ],
          code: mcpUrl,
          tools: ['cvr_lookup', 'cvr_search'],
        },
        adresser: {
          badge: 'Hosted · Klimadatastyrelsen',
          title: 'Adressevælger (DAR)',
          sub: 'Official replacement for DAWA with phonetic search and WGS84 coordinates.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Phonetic search', 'Handles typos like "rentemestervej 8 2400".'],
            ['DAR UUID + WGS84', 'Converts EPSG:25832 to WGS84 lat/lon automatically.'],
          ],
          code: mcpUrl,
          tools: ['dk_address_search', 'dk_address_details'],
        },
        vejr: {
          badge: 'Hosted · DMI Harmonie',
          title: 'Danish Weather (DMI)',
          sub: 'Current weather and 3–7 day forecast using DMI Harmonie in m/s and °C.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Any Danish place', 'Resolves Danish addresses automatically via Adressevælger.'],
            ['Ask naturally', 'Try: "Skal børnene have regntøj med i Aarhus i morgen?"'],
          ],
          code: mcpUrl,
          tools: ['dk_weather'],
        },
        udinaturen: {
          badge: 'Hosted · GeoFA / Udinaturen',
          title: 'Udinaturen & Danish Shelters',
          sub: 'Search 1,850+ Danish shelters, 1,130+ campfire sites, 560+ tent pitches, 540+ bathing beaches, 144 Blue Flag beaches, playgrounds & kayak launches via official GeoFA PostGIS.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Find shelters & beaches', 'Ask: "Find en shelter med bålplads i nærheden af Silkeborg eller Gribskov."'],
            ['Nearby outdoor spots', 'Resolves any Danish city or address automatically and sorts spots by distance.'],
          ],
          code: mcpUrl,
          tools: ['udinaturen_search', 'udinaturen_nearby'],
        },
        arter: {
          badge: 'Hosted · Arter.dk & Svampeatlas (GBIF)',
          title: 'Danish Wildlife, Birds & Mushrooms',
          sub: 'Query recent verified Danish species observations from Arter.dk and Danmarks Svampeatlas via GBIF, with built-in Danish common-name shortcuts.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Search sightings nearby', 'Ask: "Er der fundet kantareller eller havørn nær Tisvilde Hegn for nylig?"'],
            ['Species taxonomy lookup', 'Look up Danish and scientific names across birds, plants, insects, mammals & fungi.'],
          ],
          code: mcpUrl,
          tools: ['arter_observations', 'arter_species'],
        },
        havne: {
          badge: 'Hosted · 392 Danish Harbours',
          title: 'Danish Harbours & Marinas (Havneguide)',
          sub: 'Browse 392 Danish marinas and guest harbours with water depth, coordinates, region, and shore facilities (fuel, electricity, slipway, Wi-Fi, sauna).',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Filter by region or depth', 'Ask: "Find gæstehavne i Det Sydfynske Øhav med mindst 2,5 m dybde."'],
            ['Pair with sea & weather', 'Combine with dk_sea_temp and dk_weather for weekend sailing plans.'],
          ],
          code: mcpUrl,
          tools: ['havne_search', 'havne_info'],
        },
        broer: {
          badge: 'Hosted · Storebælt, Øresund & Ferries',
          title: 'Bridges & Island Ferries',
          sub: 'Check live traffic and wind alerts for Storebæltsbroen and Øresundsbron plus links and guidance for 9 Danish island ferry operators (Molslinjen, Bornholmslinjen, Samsø, Ærø & more).',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Check bridge status live', 'Ask: "Er der vindvarsel eller kø på Storebæltsbroen eller Øresundsbron lige nu?"'],
            ['Island ferry quick check', 'Lists active crossings and status links for Samsø, Bornholm, Fanø, Læsø, Ærø & Alslinjen.'],
          ],
          code: mcpUrl,
          tools: ['broer_status'],
        },
        findsmiley: {
          badge: 'Hosted · Fødevarestyrelsen',
          title: 'FindSmiley Food Hygiene Reports',
          sub: 'Look up official Fødevarestyrelsen smiley grades, elite status, recent inspection dates, and full control report links for Danish restaurants, cafes, bakeries & supermarkets.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Check before booking', 'Ask: "Tjek FindSmiley-rapporten for Noma eller en café på Nørrebro."'],
            ['Official daily dataset', 'Streams Fødevarestyrelsen’s official daily Smileydata.xml with direct links to kontrolrapporter.'],
          ],
          code: mcpUrl,
          tools: ['smiley_search', 'smiley_lookup'],
        },
        domme: {
          badge: 'Hosted · Domsdatabasen',
          title: 'Danish Court Rulings (Domsdatabasen)',
          sub: 'Search and read published Danish court judgments from Højesteret, Østre & Vestre Landsret, Sø- og Handelsretten, and byretter directly from Domsdatabasen.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Search case law', 'Ask: "Find danske domme om depositum og fraflytning i Domsdatabasen."'],
            ['Read full summaries', 'Pair with Retsinformation (love_read) to match statutory § text with real rulings.'],
          ],
          code: mcpUrl,
          tools: ['domme_search', 'domme_get'],
        },
        statstidende: {
          badge: 'Hosted · Official Legal Gazette',
          title: 'Statstidende (Bankruptcies & Notices)',
          sub: 'Read the latest official Statstidende edition and section directory covering bankruptcies (konkursboer), probate (proklama), compulsory dissolution, and official public notices.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Check today’s gazette', 'Ask: "Vis seneste udgivelse og sektioner i Statstidende."'],
            ['Combine with CVR', 'Pair with cvr_lookup when verifying suppliers, contractors, or landlords.'],
          ],
          code: mcpUrl,
          tools: ['statstidende_latest', 'statstidende_sections'],
        },
        energi: {
          badge: 'Hosted · Energinet & Forsyningstilsynet',
          title: 'Grid Tariffs (Nettarif) & District Heating',
          sub: 'Look up 24-hour residential electricity grid delivery tariffs (Nettarif C for Radius, Cerius, N1, Dinel, TREFOR, etc.) and compare ~380 Danish district heating utilities from Forsyningstilsynet.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['See full power cost', 'Ask: "Hvad er Radius’ nettarif time for time i dag, især i spidsbelastning kl. 17–21?"'],
            ['Compare fjernvarme', 'Ask: "Sammenlign fjernvarmepriser i København (HOFOR), Aarhus og Odense."'],
          ],
          code: mcpUrl,
          tools: ['nettarif_lookup', 'fjernvarme_priser'],
        },
        medicin: {
          badge: 'Hosted · Min.Medicin.dk',
          title: 'Min.Medicin.dk (Danish Medicine)',
          sub: 'Look up Danish prescription & OTC medicines by brand name or active ingredient: dosing, usage notes, pregnancy/breastfeeding warnings, and side effects.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Look up any medicine', 'Ask: "Slå Panodil eller Ibuprofen op på Min.Medicin.dk — virkning og bivirkninger."'],
            ['Patient-friendly Danish info', 'Informational reference directly from Min.Medicin.dk (always consult a doctor/pharmacist).'],
          ],
          code: mcpUrl,
          tools: ['medicin_search', 'medicin_info'],
        },
        bibliotek: {
          badge: 'Hosted · DBC / Bibliotek.dk & eReolen',
          title: 'Bibliotek.dk & eReolen',
          sub: 'Search Danish public library holdings across physical books, e-books, and audiobooks via DBC OpenSearch before buying.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Search books & audio', 'Ask: "Find bøger og lydbøger af Tove Ditlevsen på Bibliotek.dk og eReolen."'],
            ['Check free library loans', 'Shows author, year, format (bog/e-bog/lydbog), and direct Bibliotek.dk links.'],
          ],
          code: mcpUrl,
          tools: ['bibliotek_search'],
        },
        udbud: {
          badge: 'Hosted · EU TED (Denmark)',
          title: 'Danish Public Tenders (Offentlige Udbud)',
          sub: 'Search active Danish public procurement notices from municipalities, regions, and state agencies via the official EU TED v3 API.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Find active tenders', 'Ask: "Find aktive danske offentlige udbud inden for software eller byggeri."'],
            ['Filter & track deadlines', 'Shows contracting authority, publication date, deadline, and direct TED notice link.'],
          ],
          code: mcpUrl,
          tools: ['udbud_search'],
        },
        auktioner: {
          badge: 'Hosted · Bruun Rasmussen',
          title: 'Bruun Rasmussen Auctions',
          sub: 'Search live Danish design, furniture, art, silver, watches & antique auction lots with valuation estimates and current bids.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Search Danish design', 'Ask: "Søg efter Hans J. Wegner eller Poul Henningsen på Bruun Rasmussen."'],
            ['Compare with DBA', 'Benchmark auction estimates alongside DBA.dk second-hand asking prices.'],
          ],
          code: mcpUrl,
          tools: ['auktion_search'],
        },
        affald: {
          badge: 'Hosted · Miljøstyrelsen & OpenStreetMap',
          title: 'Danish Waste Sorting & Recycling Centres',
          sub: 'Sort everyday household items into Denmark’s official 10 national waste fractions (piktogramsystemet) and locate nearby genbrugspladser.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Sort any tricky item', 'Ask: "Hvor skal pizzabakker, stegepander eller mælkekartoner sorteres i Danmark?"'],
            ['Find nearest genbrugsplads', 'Ask: "Find nærmeste genbrugsplads ved Amager eller Aarhus."'],
          ],
          code: mcpUrl,
          tools: ['affald_sort', 'genbrugsplads_search'],
        },
        theta_public: {
          badge: 'Hosted · app.theta.dk Open API v1',
          title: 'Theta (Danish Communities & Events)',
          sub: 'Search and browse public Danish community groups, local events, posts, and official announcements on nonprofit Theta (app.theta.dk) with zero login.',
          steps: [
            ['Connect once', `Add ${mcpUrl} to your AI assistant.`],
            ['Find local communities', 'Ask: "Find offentlige Theta-grupper i nærheden af Aarhus eller om vinterbadning."'],
            ['Explore upcoming events', 'Ask: "Hvilke offentlige begivenheder er der på Theta i denne uge?"'],
          ],
          code: mcpUrl,
          tools: ['theta_search', 'theta_groups', 'theta_get_post', 'theta_events'],
        },
        bank: {
          badge: 'Local · Read-Only PSD2',
          title: 'Bank (Enable Banking PSD2)',
          sub: 'Your assistant, your computer, your bank. Zero payment tools, zero stored transactions.',
          steps: [
            ['Install locally', 'Run the 1-line installer to launch the loopback UI on 127.0.0.1:4317.'],
            ['Add Enable Banking app', 'Create a free personal app at enablebanking.com/cp/applications.'],
            ['Authorize with MitID', 'Keys stay AES-256-GCM encrypted in your local Keychain.'],
          ],
          code: 'curl -fsSL https://dkmcp.dk/install.sh | sh',
          tools: ['bank_accounts', 'bank_balances', 'bank_transactions', 'bank_spending_summary'],
        },
        dba_local: {
          badge: 'Local · Human-in-the-loop',
          title: 'DBA.dk Seller Suite',
          sub: 'Turn a folder of photos into a priced Danish ad and triage buyer messages.',
          steps: [
            ['Install locally', 'Run the 1-line installer or "node dist/index.js setup --write".'],
            ['Log in locally', 'Run "node dist/index.js login dba".'],
            ['Approve every write', 'Drafts are private; publishing, edits, and replies always preview first.'],
          ],
          code: 'node dist/index.js setup --write\nnode dist/index.js login dba',
          tools: ['dba_status', 'dba_login', 'dba_my_ads', 'dba_my_ad', 'dba_messages', 'dba_conversation', 'dba_draft_ad', 'dba_publish_ad', 'dba_edit_ad', 'dba_send_message', 'dba_ad_action'],
        },
        theta_local: {
          badge: 'Local · Encrypted Session',
          title: 'Theta Personal (Feed, DMs & Posting)',
          sub: 'Read your personal Theta home feed, private groups, direct messages, and notifications — plus preview-gated posting, comments, reactions, and event RSVPs.',
          steps: [
            ['Install locally', 'Run the 1-line installer or "node dist/index.js setup --write".'],
            ['Sign in with 6-digit code', 'Run "node dist/index.js login theta" (6-digit email code or password + 2FA).'],
            ['Approve every write', 'Session token stays AES-256-GCM encrypted locally; posts, DMs, and RSVPs always preview first.'],
          ],
          code: 'node dist/index.js login theta',
          tools: ['theta_feed', 'theta_messages', 'theta_notifications', 'theta_post', 'theta_send_message', 'theta_rsvp'],
        },
        oase: {
          badge: 'Local · E2E AES-256-GCM',
          title: 'Oase (Encrypted Group Spaces)',
          sub: 'Read and decrypt group chat, reply threads, feed posts (opslag), and media attachments inside your Oase communities — with preview-gated replies and posts.',
          steps: [
            ['Sign in with Promise once', 'Run "node dist/index.js login oase" for the one-time local browser login.'],
            ['Join via invite link', 'Paste an invite link from the Oase app with oase_join (with DK_ENABLE_WRITE=1).'],
            ['Client-side encrypted', 'Refresh tokens stay AES-256-GCM encrypted locally; every message & post is encrypted with your oase key.'],
          ],
          code: 'node dist/index.js login oase',
          tools: ['oase_list', 'oase_read_messages', 'oase_read_posts', 'oase_read_media', 'oase_join', 'oase_send_message', 'oase_send_post', 'oase_react', 'oase_manage_item'],
        },
        aula: {
          badge: 'Local · MitID',
          title: 'Aula (School & Daycare)',
          sub: 'Today digest, merged weekplans (EasyIQ, Meebook, Min Uddannelse), calendar & invitations.',
          steps: [
            ['Log in with MitID once', 'Run "AULA_MITID_USERNAME=<id> node dist/index.js login aula" and scan QR.'],
            ['Auto-refreshing tokens', 'Tokens stay AES-256-GCM encrypted in your Keychain.'],
            ['Ask by child name', 'Try: "Hvad skal børnene huske i skolen i morgen?"'],
          ],
          code: 'AULA_MITID_USERNAME=<your-mitid-id> node dist/index.js login aula',
          tools: ['aula_status', 'aula_today', 'aula_weekplan', 'aula_calendar', 'aula_invitations', 'aula_messages', 'aula_posts', 'aula_gallery', 'aula_presence', 'aula_download', 'aula_report_sick', 'aula_set_pickup', 'aula_mark_read', 'aula_answer_invitation'],
        },
        holdsport: {
          badge: 'Local · Sports Clubs',
          title: 'Holdsport',
          sub: 'Upcoming training, matches, RSVPs (Tilmeld/Afmeld), messages & team chat.',
          steps: [
            ['Add local credentials', 'Set HOLDSPORT_USER and HOLDSPORT_PASSWORD in your MCP client env.'],
            ['Danish name matching', 'Understands æ/ø/å and prefixes like "U12 Aarhus".'],
            ['Never marks read', 'Reads messages without changing unread state.'],
          ],
          code: 'HOLDSPORT_USER=you@example.dk HOLDSPORT_PASSWORD=... node dist/index.js status',
          tools: ['holdsport_status', 'holdsport_overview', 'holdsport_activities', 'holdsport_messages', 'holdsport_join', 'holdsport_decline'],
        },
        nemlig: {
          badge: 'Local · Checkout stays with you',
          title: 'Nemlig.com Groceries',
          sub: 'Search products (with organic filter) and fill your basket. Never places an order.',
          steps: [
            ['Add local credentials', 'Set NEMLIG_USERNAME and NEMLIG_PASSWORD in your MCP client env.'],
            ['Plan & fill basket', 'Ask your assistant to add dinner ingredients (preferring Øko).'],
            ['You check out', 'Review and pay yourself on nemlig.com or in the app.'],
          ],
          code: 'NEMLIG_USERNAME=you@example.dk NEMLIG_PASSWORD=... node dist/index.js status',
          tools: ['nemlig_search', 'nemlig_basket', 'nemlig_add', 'nemlig_set_quantity', 'nemlig_clear'],
        },
        tradera: {
          badge: 'Local · Free REST API v4 Key',
          title: 'Tradera.com (Nordic Auctions & Sold Prices)',
          sub: 'Search active auctions and Buy Now listings on Tradera, inspect items, and check real completed sold-price percentiles — automatically converted from SEK to live DKK.',
          steps: [
            ['Get a free API key', 'Register a developer app at api.tradera.com to get TRADERA_APP_ID and TRADERA_APP_KEY.'],
            ['Add to local env', 'Add both variables to mcpServers.dk.env — Tradera auto-loads when configured.'],
            ['Read-only & DKK-ready', 'Every SEK price is converted via live ECB rates; never places bids automatically.'],
          ],
          code: 'TRADERA_APP_ID=1234 TRADERA_APP_KEY=... node dist/index.js tradera-test "Royal Copenhagen"',
          tools: ['tradera_search', 'tradera_get_listing', 'tradera_sold_prices', 'tradera_categories'],
        },
        facebook: {
          badge: 'Local · Opt-in Browser (Beta)',
          title: 'Facebook Marketplace (100% Local Browser)',
          sub: 'Lookup mode searches listings and details in Denmark with zero Facebook login. Optional Full mode adds your own ads, visible-browser draft handoff, and a Marketplace-only inbox.',
          steps: [
            ['Opt in locally', 'Set DK_ENABLE_FACEBOOK=1 (or tick facebook in dk-mcp ui). Never hosted on dkmcp.dk.'],
            ['Lookup mode (no login)', 'Search Danish cities and read full listing details using your local Chromium browser.'],
            ['Optional Full mode', 'Run "node dist/index.js login facebook" for own ads, assisted drafts (stops before Publish), and Marketplace-only messages (personal chats excluded).'],
          ],
          code: 'node dist/index.js fb-test ladcykel --city copenhagen --logged-out',
          tools: ['fb_marketplace_search', 'fb_marketplace_get_listing', 'fb_marketplace_my_ads', 'fb_marketplace_messages', 'fb_marketplace_thread', 'fb_marketplace_status', 'fb_marketplace_draft_ad', 'fb_marketplace_mark_sold', 'fb_marketplace_reply'],
        },
      },
      workflows: [
        {
          key: 'home_check',
          scope: 'hosted',
          category: 'home',
          promptName: 'home_check',
          skillSlug: 'boligtjek',
          badge: 'Hosted MCP Prompt · /home_check',
          title: 'Home buyer check (Boligtjek)',
          shortDesc: 'BBR & asbestos flags, prior sales vs. DST price index, local rent/m² & monthly mortgage cost.',
          chain: 'bolig_bbr → bolig_search → dst → bolig_rentals → bolig_mortgage_rates',
          sub: 'Turns any Danish listing or address into a one-page buyer analysis grounded in BBR, Statistics Denmark, local rent/m², and live Danish mortgage bond rates.',
          steps: [
            ['BBR, past sales & local comps', 'Checks roof/asbestos, energy label, tinglyste sales, municipal taxes, and active listings in the same postcode.'],
            ['Flip vs. market test', 'Queries Statistics Denmark (StatBank) to test if the asking price is market-driven or an inflated markup.'],
            ['Monthly cost vs. local rent', 'Compares brutto/netto mortgage + ejerudgift against the neighbourhood median kr./m² rent.'],
          ],
          examplePrompt: 'Run a full home check (Boligtjek) on Händelsvej 18, 0. th, 2450 København SV.',
          tools: ['bolig_bbr', 'bolig_search', 'dst_search_tables', 'dst_query_data', 'bolig_rentals', 'bolig_mortgage_rates', 'love_search'],
        },
        {
          key: 'used_car_check',
          scope: 'hosted',
          category: 'shop',
          promptName: 'used_car_check',
          skillSlug: 'biltjek',
          badge: 'Hosted MCP Prompt · /used_car_check',
          title: 'Used-car check (Biltjek)',
          shortDesc: 'Motorregister syn & odometer history, debt/insurance check, DBA fair price & buy verdict.',
          chain: 'dba_get_listing → bil_lookup → dba_price_check',
          sub: 'Pass a Danish license plate or DBA/GulogGratis listing to audit inspection history, mileage rollbacks, debt, towing limits, and fair market price.',
          steps: [
            ['Read listing & plate', 'Extracts model, year, claimed mileage, and plate from DBA or GulogGratis (treating seller text as data).'],
            ['Official Motorregister (DMR)', 'Checks periodic syn dates, faults, odometer progression, towing capacity, insurance, and registered debt.'],
            ['Buy / negotiate / walk away', 'Benchmarks asking price against DBA p25–median–p75 comparables.'],
          ],
          examplePrompt: 'Run a used-car check (Biltjek) on plate AB12345 and compare against similar cars on DBA.',
          tools: ['bil_lookup', 'dba_get_listing', 'dba_price_check', 'gg_search'],
        },
        {
          key: 'company_check',
          scope: 'hosted',
          category: 'civic',
          promptName: 'company_check',
          skillSlug: 'virksomhedstjek',
          badge: 'Hosted MCP Prompt · /company_check',
          title: 'Company check (Virksomhedstjek)',
          shortDesc: 'Vet any Danish company, tradesperson, or webshop via CVR status, owners & address sharing.',
          chain: 'cvr_search → cvr_lookup → dk_address_search',
          sub: 'Official due diligence before hiring a håndværker, signing a lease, or prepaying an unfamiliar Danish webshop.',
          steps: [
            ['CVR register lookup', 'Pulls status (active vs. konkurs/tvangsopløsning), age, legal form, staff count, management, and owners.'],
            ['Address & co-location check', 'Verifies the registered address and spots virtual offices or clusters of unrelated entities.'],
            ['Red-flag summary', 'Flags brand-new zero-staff entities, industry mismatches, and reklamebeskyttelse cleanly.'],
          ],
          examplePrompt: 'Run a company check (Virksomhedstjek) on CVR 24256790 and check for red flags.',
          tools: ['cvr_search', 'cvr_lookup', 'dk_address_search'],
        },
        {
          key: 'tenant_rights_check',
          scope: 'hosted',
          category: 'home',
          promptName: 'tenant_rights_check',
          skillSlug: 'lejertjek',
          badge: 'Hosted MCP Prompt · /tenant_rights_check',
          title: 'Tenant & deposit check (Lejertjek)',
          shortDesc: 'Exact Lejeloven § citations, BBR build year, postcode rent/m² benchmark & landlord CVR.',
          chain: 'love_search → love_read → bolig_bbr → bolig_rentals → cvr',
          sub: 'Ground any Danish deposit dispute, move-out claim, or rent increase in verbatim Lejeloven paragraphs, local kr./m², and landlord CVR facts.',
          steps: [
            ['Verbatim Lejeloven § text', 'Reads the exact statutory paragraphs and deadlines (like the 14-day move-out claim window) from Retsinformation.'],
            ['BBR & local rent/m²', 'Checks pre-/post-1991 build year and compares your rent per m² against the local postcode median.'],
            ['Landlord verification', 'Checks the landlord company in CVR and outlines practical Huslejenævnet steps.'],
          ],
          examplePrompt: 'Run a Lejertjek: my landlord wants to keep my depositum after 3 weeks for painting in 2450 København SV.',
          tools: ['love_search', 'love_read', 'bolig_bbr', 'bolig_rentals', 'cvr_lookup'],
        },
        {
          key: 'grocery_deal_hunt',
          scope: 'hosted',
          category: 'shop',
          promptName: 'grocery_deal_hunt',
          skillSlug: 'indkoebstjek',
          badge: 'Hosted MCP Prompt · /grocery_deal_hunt',
          title: 'Weekly grocery hunt (Indkøbstjek)',
          shortDesc: 'Compare weekly flyers across Netto, Føtex, Bilka, Lidl, Meny & live REMA 1000 prices.',
          chain: 'dk_address_search → tilbud_search → rema_search',
          sub: 'Turn your weekly shopping list into the cheapest 1–2 store split near your Danish postcode or neighbourhood.',
          steps: [
            ['Scan weekly flyers', 'Searches live eTilbudsavis campaigns across Netto, Føtex, Bilka, Lidl, Meny, SuperBrugsen & Kvickly.'],
            ['Compare REMA 1000 live', 'Checks live REMA 1000 prices, campaign deals, unit prices (kr./kg), and økologisk labels.'],
            ['Practical 1–2 store route', 'Builds an item-by-item table with validity dates and estimated basket total.'],
          ],
          examplePrompt: 'Where are coffee, butter, minced beef, and organic oats cheapest near 2300 Islands Brygge this week?',
          tools: ['dk_address_search', 'tilbud_search', 'tilbud_catalogs', 'rema_search'],
        },
        {
          key: 'smart_power_plan',
          scope: 'hosted',
          category: 'home',
          promptName: 'smart_power_plan',
          skillSlug: 'elplan',
          badge: 'Hosted MCP Prompt · /smart_power_plan',
          title: 'Smart electricity & EV plan (Elplan)',
          shortDesc: 'Balance lowest DKK/kWh and lowest CO₂ hours for EV charging, dishwasher & laundry.',
          chain: 'elpriser_today → elpriser_cheapest → elpriser_greenest → dk_weather',
          sub: 'Schedules appliances and EV charging in DK1 or DK2 around live Energinet spot prices, CO₂ intensity, and wind/sun weather.',
          steps: [
            ['Spot & cheapest windows', 'Finds exact consecutive cheapest hours (2h appliances, 4–6h EV) in DK1 or DK2.'],
            ['Greenest CO₂ hours', 'Surfaces the cleanest grid hours and highlights the cheap + green overlap.'],
            ['Peak avoidance', 'Flags high-tariff 17:00–21:00 hours in Europe/Copenhagen local time.'],
          ],
          examplePrompt: 'Build an Elplan for DK2 tonight: 4h EV charging + 2h dishwasher, balancing cheapest and greenest hours.',
          tools: ['elpriser_today', 'elpriser_cheapest', 'elpriser_greenest', 'dk_weather'],
        },
        {
          key: 'weekend_denmark',
          scope: 'hosted',
          category: 'nature',
          promptName: 'weekend_denmark',
          skillSlug: 'weekend-dk',
          badge: 'Hosted MCP Prompt · /weekend_denmark',
          title: 'Weekend in Denmark planner',
          shortDesc: 'Holidays/week, DMI weather, pollen/daylight, beach sea temp & open swimming pools.',
          chain: 'dk_holidays → dk_weather → dk_pollen_aqi → dk_sea_temp → svoemmehal',
          sub: 'One call chain for outdoor gear, beach/winter-bathing conditions, and warm-water indoor pool backups.',
          steps: [
            ['Weather, wind & pollen', 'Combines DMI Harmonie forecast, sunrise/sunset, UV, and seasonal pollen counts.'],
            ['Beach & winter bathing', 'Checks sea surface temperature and wave height at nearby Danish bathing spots.'],
            ['Indoor pool backup', 'Finds local pools with warm water/sauna and live SvømKBH opening hours.'],
          ],
          examplePrompt: 'Plan a Weekend i Danmark in København: weather, Amager Strand water temp, pollen, and open pools.',
          tools: ['dk_holidays', 'dk_weather', 'dk_pollen_aqi', 'dk_sea_temp', 'svoemmehal_search', 'svoemmehal_info'],
        },
        {
          key: 'secondhand_bargain',
          scope: 'hosted',
          category: 'shop',
          promptName: 'secondhand_bargain',
          skillSlug: 'brugtfund',
          badge: 'Hosted MCP Prompt · /secondhand_bargain',
          title: 'Second-hand bargain hunt (Brugtfund)',
          shortDesc: 'Compare DBA + GulogGratis listings against fair market p25–median–p75.',
          chain: 'dba_price_check → dba_search → gg_search → bil_lookup',
          sub: 'Cross-shops both major Danish second-hand marketplaces and highlights underpriced listings with opening-bid advice.',
          steps: [
            ['Fair market baseline', 'Computes p25, median, and p75 asking prices for exact model matches on DBA.'],
            ['Cross-marketplace search', 'Searches both DBA.dk and GulogGratis.dk and inspects the best listings.'],
            ['Auto DMR check for vehicles', 'Automatically runs bil_lookup if a car/trailer/MC listing shows a Danish plate.'],
          ],
          examplePrompt: 'Find the best used Christiania cargo bike deal across DBA and GulogGratis near Copenhagen.',
          tools: ['dba_price_check', 'dba_search', 'dba_get_listing', 'gg_search', 'gg_get_listing', 'bil_lookup'],
        },
        {
          key: 'danish_morning_brief',
          scope: 'hosted',
          category: 'everyday',
          promptName: 'danish_morning_brief',
          skillSlug: 'morgenbrief',
          badge: 'Hosted MCP Prompt · /danish_morning_brief',
          title: 'Danish morning pulse (Morgenbrief)',
          shortDesc: '20-second daily card: week number, DMI rain/wind, cheapest power, daylight & DR headlines.',
          chain: 'dk_holidays → dk_weather → elpriser → dk_pollen_aqi → dk_news',
          sub: 'A calm, scannable daily briefing across Denmark’s five most-checked everyday signals.',
          steps: [
            ['Calendar & weather', 'ISO week number, next holiday, and bike-commute wind/rain check from DMI.'],
            ['Power & daylight', 'Cheapest 2-hour electricity block, sunrise/sunset, and pollen alerts.'],
            ['Top DR headlines', 'Five crisp 1-line headlines straight from DR Nyheder.'],
          ],
          examplePrompt: 'Give me my Danish Morgenbrief for København (DK2).',
          tools: ['dk_holidays', 'dk_weather', 'elpriser_today', 'elpriser_cheapest', 'dk_pollen_aqi', 'dk_news'],
        },
        {
          key: 'law_and_policy_brief',
          scope: 'hosted',
          category: 'civic',
          promptName: 'law_and_policy_brief',
          skillSlug: 'lovtjek',
          badge: 'Hosted MCP Prompt · /law_and_policy_brief',
          title: 'Law, court rulings & Folketinget (Lovtjek)',
          shortDesc: 'Current Retsinformation § text paired with Domsdatabasen rulings & Folketinget bills.',
          chain: 'love_search → love_read → domme_search → ft_search_cases → dst',
          sub: 'Separates what Danish law says today, how Danish courts interpret it, and which new bills are moving through Parliament.',
          steps: [
            ['Current statute (§)', 'Finds the governing Lovbekendtgørelse/Bekendtgørelse and quotes exact paragraphs from Retsinformation XML.'],
            ['Case law & pending bills', 'Checks published court rulings in Domsdatabasen and active Lovforslag (L) in Folketinget.'],
            ['Official statistics', 'Surfaces relevant Statistics Denmark tables when quantitative context helps.'],
          ],
          examplePrompt: 'Run a Lovtjek on asbestos rules in Danish buildings (asbest bygninger) and check Folketinget.',
          tools: ['love_search', 'love_read', 'domme_search', 'ft_search_cases', 'dst_search_tables'],
        },
        {
          key: 'shelter_trip',
          scope: 'hosted',
          category: 'nature',
          promptName: 'shelter_trip',
          skillSlug: 'sheltertur',
          badge: 'Hosted MCP Prompt · /shelter_trip',
          title: 'Shelter & nature trip (Sheltertur)',
          shortDesc: 'GeoFA shelters & campfires, DMI rain/wind, daylight, recent wildlife/mushrooms & sea temp.',
          chain: 'udinaturen_nearby → dk_weather → dk_pollen_aqi → arter_observations → dk_sea_temp',
          sub: 'Plans a Danish shelter, campfire, or outdoor weekend trip with coordinates, packing checklist, and recent nearby wildlife sightings.',
          steps: [
            ['Pick shelters & campfires', 'Searches 1,850+ official GeoFA shelters, bålpladser, tent sites, and Blue Flag beaches near your target area.'],
            ['Weather, wind & daylight', 'Checks DMI Harmonie rain/wind, sunrise/sunset, and pollen so you pack the right gear.'],
            ['Local wildlife & mushrooms', 'Queries recent Arter.dk & Svampeatlas sightings nearby plus coastal sea temp if relevant.'],
          ],
          examplePrompt: 'Plan a Sheltertur near Silkeborg this weekend: shelter with campfire, DMI weather, and recent mushroom/wildlife sightings.',
          tools: ['udinaturen_nearby', 'udinaturen_search', 'dk_weather', 'dk_pollen_aqi', 'arter_observations', 'dk_sea_temp'],
        },
        {
          key: 'restaurant_check',
          scope: 'hosted',
          category: 'everyday',
          promptName: 'restaurant_check',
          skillSlug: 'restauranttjek',
          badge: 'Hosted MCP Prompt · /restaurant_check',
          title: 'Restaurant hygiene & CVR check (Restauranttjek)',
          shortDesc: 'Official Fødevarestyrelsen FindSmiley history paired with CVR ownership & status.',
          chain: 'smiley_search → smiley_lookup → cvr_search → cvr_lookup',
          sub: 'Checks official food-inspection smileys, remarks, elite status, and company health before booking a Danish restaurant, café, or caterer.',
          steps: [
            ['FindSmiley inspection history', 'Pulls latest smiley score, inspection dates, elite status, and link to Fødevarestyrelsen’s official report.'],
            ['Company & owner check', 'Verifies the operating entity in CVR to catch bankruptcies, brand-new ApS shells, or rapid owner turnover.'],
            ['Clear dining verdict', 'Summarizes hygiene record and company stability cleanly (attributing Fødevarestyrelsen).'],
          ],
          examplePrompt: 'Run a Restauranttjek on a restaurant in Copenhagen: check its FindSmiley history and CVR status.',
          tools: ['smiley_search', 'smiley_lookup', 'cvr_search', 'cvr_lookup'],
        },
        {
          key: 'sail_harbour_plan',
          scope: 'hosted',
          category: 'nature',
          promptName: 'sail_harbour_plan',
          skillSlug: 'sejltur',
          badge: 'Hosted MCP Prompt · /sail_harbour_plan',
          title: 'Sailing & island trip (Sejltur)',
          shortDesc: 'Guest harbours by depth & facilities, DMI wind, wave heights, bridges & island ferries.',
          chain: 'havne_search → havne_info → dk_weather → dk_sea_temp → broer_status',
          sub: 'Plans a Danish coastal sailing hop or island getaway with harbour depths, wave heights, wind forecasts, and bridge/ferry alerts.',
          steps: [
            ['Match harbours to draft', 'Filters 392 Danish marinas by region, minimum depth, and shore facilities (fuel, electricity, slipway, Wi-Fi).'],
            ['Wind, waves & sea temp', 'Checks DMI Harmonie wind speeds (m/s) and marine wave heights along the route.'],
            ['Bridges & ferries', 'Checks live Storebælt/Øresund wind advisories and island ferry links for crew or shore transfers.'],
          ],
          examplePrompt: 'Plan a Sejltur in Det Sydfynske Øhav: guest harbours with ≥2.2 m depth, wind forecast, wave height, and bridge status.',
          tools: ['havne_search', 'havne_info', 'dk_weather', 'dk_sea_temp', 'broer_status'],
        },
        {
          key: 'tender_radar',
          scope: 'hosted',
          category: 'civic',
          promptName: 'tender_radar',
          skillSlug: 'udbudstjek',
          badge: 'Hosted MCP Prompt · /tender_radar',
          title: 'Public tenders & buyer radar (Udbudstjek)',
          shortDesc: 'Active Danish public tenders via EU TED paired with buyer CVR & Statstidende notices.',
          chain: 'udbud_search → cvr_search → statstidende_latest',
          sub: 'Scans live Danish municipal, regional, and state procurement tenders and enriches buyers or consortium partners with CVR and Statstidende checks.',
          steps: [
            ['Find active Danish tenders', 'Queries EU TED v3 for live Danish procurement notices matching your industry or keyword.'],
            ['Deadlines & authority info', 'Highlights submission deadlines, contracting authority, and direct TED publication links.'],
            ['Partner & gazette check', 'Verifies bidding partners or buyers in CVR and checks Statstidende for official notices.'],
          ],
          examplePrompt: 'Run an Udbudstjek for active Danish public tenders in cloud software or IT consulting.',
          tools: ['udbud_search', 'cvr_search', 'cvr_lookup', 'statstidende_latest'],
        },
        {
          key: 'everyday_dk_helper',
          scope: 'hosted',
          category: 'everyday',
          promptName: 'everyday_dk_helper',
          skillSlug: 'hverdagstjek',
          badge: 'Hosted MCP Prompt · /everyday_dk_helper',
          title: 'Everyday Denmark helper (Hverdagstjek)',
          shortDesc: 'Waste sorting & recycling centres, medicine lookup, library loans & grid/heating tariffs.',
          chain: 'affald_sort → genbrugsplads_search → medicin_search → bibliotek_search → nettarif_lookup',
          sub: 'One practical flow for the Danish everyday questions that pop up at home: sorting waste, checking medicine, borrowing books, and comparing energy tariffs.',
          steps: [
            ['Waste & recycling', 'Maps items to Denmark’s official 10 waste fractions and finds the nearest genbrugsplads.'],
            ['Medicine & library loans', 'Checks Min.Medicin.dk for dosing/side effects and Bibliotek.dk/eReolen before buying books.'],
            ['True energy cost', 'Adds hourly grid delivery tariffs (Nettarif C) and district heating prices to your household picture.'],
          ],
          examplePrompt: 'Hverdagstjek: where do greasy pizza boxes go in Denmark, nearest genbrugsplads in Valby, and today’s Radius grid tariff?',
          tools: ['affald_sort', 'genbrugsplads_search', 'medicin_search', 'medicin_info', 'bibliotek_search', 'nettarif_lookup', 'fjernvarme_priser'],
        },
        {
          key: 'smart_buy_check',
          scope: 'hosted',
          category: 'shop',
          promptName: 'smart_buy_check',
          skillSlug: 'koebstjek',
          badge: 'Hosted MCP Prompt · /smart_buy_check',
          title: 'Smart buy check (Købstjek)',
          shortDesc: 'New Danish retail & mobile-plan prices vs. DBA/GulogGratis used value, free library loans & ECB currency.',
          chain: 'priser_search → priser_offers / priser_mobil → dba_price_check → bibliotek_search → dk_currency_convert',
          sub: 'Compare live Danish shop offers (Prisjagt, Komplett, Elgiganten, Power) and mobile-operator minimum totals against second-hand market medians, foreign prices in DKK, and free library borrowing.',
          steps: [
            ['Best new Danish price (or phone + plan)', 'Checks Prisjagt.dk (100+ stores), Komplett, Elgiganten, Power, and all 8 Danish mobile operators for lowest in-stock total incl. shipping & binding.'],
            ['Used market savings', 'Benchmarks DBA p25–median–p75 and GulogGratis listings to quantify real second-hand savings.'],
            ['Borrow or convert currency', 'Checks Bibliotek.dk/eReolen for books/games/films and converts EUR/USD/SEK webshop prices via ECB rates.'],
          ],
          examplePrompt: 'Run a Købstjek on Sony WH-1000XM5 — compare cheapest Danish retail store, used price on DBA, and €289 from Germany.',
          tools: ['priser_search', 'priser_offers', 'priser_product', 'priser_mobil', 'dba_price_check', 'gg_search', 'bibliotek_search', 'dk_currency_convert', 'cvr_search'],
        },
        {
          key: 'design_auction_hunt',
          scope: 'hosted',
          category: 'shop',
          promptName: 'design_auction_hunt',
          skillSlug: 'auktionsjagt',
          badge: 'Hosted MCP Prompt · /design_auction_hunt',
          title: 'Danish design & auction hunt (Auktionsjagt)',
          shortDesc: 'Compare Bruun Rasmussen auction lots & estimates against DBA & GulogGratis asking prices.',
          chain: 'auktion_search → dba_price_check → dba_search → gg_search → dk_currency_convert',
          sub: 'Benchmark Danish modern furniture, lighting, art, watches & Royal Copenhagen across live auctions and private Danish listings.',
          steps: [
            ['Scan Bruun Rasmussen lots', 'Pulls live auction estimates, current bids, and closing dates for your designer or piece.'],
            ['Compare private market', 'Cross-checks DBA fair price percentiles and GulogGratis listings to spot undervalued pieces.'],
            ['Buyer brief & currency', 'Reminds of auction buyer premium, converts DKK to EUR/USD on request, and lists provenance checks.'],
          ],
          examplePrompt: 'Run an Auktionsjagt for Hans J. Wegner Y-stol or PH 5 lampe across Bruun Rasmussen, DBA, and GulogGratis.',
          tools: ['auktion_search', 'dba_price_check', 'dba_search', 'gg_search', 'dk_currency_convert'],
        },
        {
          key: 'home_energy_audit',
          scope: 'hosted',
          category: 'home',
          promptName: 'home_energy_audit',
          skillSlug: 'energitjek',
          badge: 'Hosted MCP Prompt · /home_energy_audit',
          title: 'True home energy audit (Energitjek)',
          shortDesc: 'All-in kWh price (spot + local DSO Nettarif C 17–21 peak) paired with district heating & BBR.',
          chain: 'bolig_bbr → elpriser_today → nettarif_lookup → fjernvarme_priser → dk_weather',
          sub: 'Goes beyond bare spot prices by adding your local DSO grid tariff (Radius, N1, Cerius, TREFOR…) and official Forsyningstilsynet district heating benchmarks.',
          steps: [
            ['BBR heating & energy label', 'Checks registered heating source, energy label, and living area for the home.'],
            ['True all-in power price', 'Combines DK1/DK2 hourly spot prices with official 24-hour Nettarif C Lavlast/Højlast/Spidslast rates.'],
            ['District heating benchmark', 'Compares your local fjernvarme utility (kr./MWh and annual 75/130 m² cost) against Danish peers.'],
          ],
          examplePrompt: 'Run an Energitjek for 2300 København S (DK2): true all-in kWh price tonight vs. 17–21 peak and HOFOR district heating cost.',
          tools: ['bolig_bbr', 'elpriser_today', 'elpriser_cheapest', 'nettarif_lookup', 'fjernvarme_priser', 'dk_weather'],
        },
        {
          key: 'moving_home_dk',
          scope: 'hosted',
          category: 'home',
          promptName: 'moving_home_dk',
          skillSlug: 'flyttetjek',
          badge: 'Hosted MCP Prompt · /moving_home_dk',
          title: 'Moving to a new address (Flyttetjek)',
          shortDesc: 'DAR coordinates, BBR specs, local power & district heating, nearest Genbrugsplads & pools.',
          chain: 'dk_address_details → bolig_bbr → nettarif_lookup → fjernvarme_priser → genbrugsplads_search',
          sub: 'A complete relocation pack for any Danish address — utilities, recycling centres, neighbourhood pools, and outdoor spots in one call chain.',
          steps: [
            ['Official address & BBR', 'Verifies official DAR postcode, municipality, coordinates, living area, build year, and heating source.'],
            ['Power, heating & recycling', 'Maps your local DSO grid tariff, district heating cost, and closest Genbrugsplads for moving boxes.'],
            ['Local everyday spots', 'Surfaces nearby swimming pools, parks, and Udinaturen outdoor spots plus Danish moving reminders.'],
          ],
          examplePrompt: 'Run a Flyttetjek for moving to Rentemestervej 8, 2400 København NV.',
          tools: ['dk_address_search', 'dk_address_details', 'bolig_bbr', 'nettarif_lookup', 'fjernvarme_priser', 'genbrugsplads_search', 'svoemmehal_search', 'udinaturen_nearby'],
        },
        {
          key: 'court_and_gazette_check',
          scope: 'hosted',
          category: 'civic',
          promptName: 'court_and_gazette_check',
          skillSlug: 'kredittjek',
          badge: 'Hosted MCP Prompt · /court_and_gazette_check',
          title: 'Insolvency, court & gazette vet (Kredittjek)',
          shortDesc: 'CVR status & owners paired with official Statstidende gazette notices & Domsdatabasen rulings.',
          chain: 'cvr_lookup → statstidende_latest → statstidende_sections → domme_search → domme_get',
          sub: 'Deep public-register due diligence on a contractor, developer, supplier, or dispute using CVR, Civilstyrelsen’s Statstidende, and published Danish court judgments.',
          steps: [
            ['CVR legal status', 'Checks company status (NORMAL vs. KONKURS/TVANGSOPLØSNING), age, staff count, owners, and leadership.'],
            ['Statstidende gazette', 'Pulls today’s Civilstyrelsen gazette breakdown, konkurs/tvangsauktion rubrikker, and direct search links.'],
            ['Published court rulings', 'Searches Domsdatabasen and inspects full case metadata and appeal status (Endelig vs. Appelleret).'],
          ],
          examplePrompt: 'Run a Kredittjek on a Danish building dispute or company: check CVR, Statstidende konkurs links, and Domsdatabasen rulings.',
          tools: ['cvr_search', 'cvr_lookup', 'statstidende_latest', 'statstidende_sections', 'domme_search', 'domme_get'],
        },
        {
          key: 'political_fact_brief',
          scope: 'hosted',
          category: 'civic',
          promptName: 'political_fact_brief',
          skillSlug: 'politikbrief',
          badge: 'Hosted MCP Prompt · /political_fact_brief',
          title: 'Politics & data brief (Politikbrief)',
          shortDesc: 'DR Nyheder paired with Folketinget bills, MPs/parties, Statistics Denmark figures & law.',
          chain: 'dk_news → ft_search_cases → ft_search_politicians → dst_query_data → love_search',
          sub: 'Grounds any Danish political debate or breaking story in primary sources: public-service news, parliament records, StatBank numbers, and current statutes.',
          steps: [
            ['News & Parliament', 'Combines latest DR Nyheder reporting with active Folketinget bills (L/B) and official MP/party lookups.'],
            ['Official StatBank numbers', 'Queries Statistics Denmark tables directly so debates are anchored in real public figures.'],
            ['Governing law', 'Links the active statute on Retsinformation.dk with a neutral, citation-first summary.'],
          ],
          examplePrompt: 'Build a Politikbrief on "boligskat" with recent DR headlines, Folketinget bills, and Statistics Denmark data.',
          tools: ['dk_news', 'ft_search_cases', 'ft_search_politicians', 'dst_search_tables', 'dst_query_data', 'love_search'],
        },
        {
          key: 'road_and_island_trip',
          scope: 'hosted',
          category: 'nature',
          promptName: 'road_and_island_trip',
          skillSlug: 'koeretur',
          badge: 'Hosted MCP Prompt · /road_and_island_trip',
          title: 'Road trip & island crossing (Køretur)',
          shortDesc: 'Live Storebælt/Øresund wind warnings, island ferries, DMI road weather, EV power & cafés.',
          chain: 'broer_status → dk_holidays → dk_weather → elpriser_today → udinaturen_nearby → smiley_search',
          sub: 'Checks bridge wind alerts, island ferry operators, holiday traffic weeks, EV charging timing, scenic outdoor stops, and Smiley-checked cafés along your route.',
          steps: [
            ['Bridges & island ferries', 'Checks live Storebælt/Øresundsbron advisories and ferry links (Bornholm, Samsø, Ærø, Fanø, Molslinjen).'],
            ['Weather, holidays & EV power', 'Combines ISO week/holiday traffic context, DMI crosswind/rain forecast, and cheap home-charging hours.'],
            ['Scenic & Smiley stops', 'Surfaces nearby coastal nature stops and Fødevarestyrelsen Smiley-checked bakeries or cafés.'],
          ],
          examplePrompt: 'Plan a Køretur from DK2 to Samsø this weekend: Storebælt status, ferry info, DMI wind, EV charging window, and a Smiley-checked café.',
          tools: ['broer_status', 'dk_holidays', 'dk_weather', 'elpriser_today', 'udinaturen_nearby', 'smiley_search'],
        },
        {
          key: 'foraging_and_wildlife',
          scope: 'hosted',
          category: 'nature',
          promptName: 'foraging_and_wildlife',
          skillSlug: 'naturjagt',
          badge: 'Hosted MCP Prompt · /foraging_and_wildlife',
          title: 'Foraging & wildlife guide (Naturjagt)',
          shortDesc: 'Arter.dk & Svampeatlas species taxonomy and local sightings paired with forests & weather.',
          chain: 'arter_species → arter_observations → udinaturen_nearby → dk_weather → dk_pollen_aqi',
          sub: 'Plans a Danish mushroom, wild herb, or birdwatching outing using 1.2M+ verified Arter.dk & Danmarks Svampeatlas observations (with strict safety warnings).',
          steps: [
            ['Species & Danish sightings', 'Looks up official taxonomy and recent verified Arter.dk / Svampeatlas sightings near your forest or coast.'],
            ['Public forests & trails', 'Finds nearby Udinaturen shelters, campfires, and public nature access points.'],
            ['Moisture, wind & sunset', 'Checks DMI weather and daylight hours so you time the outing cleanly (never eat wild mushrooms without certain ID).'],
          ],
          examplePrompt: 'Plan a Naturjagt for kantarel near Silkeborg: check Svampeatlas sightings, nearby forests, DMI rain, and sunset.',
          tools: ['arter_species', 'arter_observations', 'udinaturen_nearby', 'dk_weather', 'dk_pollen_aqi'],
        },
        {
          key: 'sale_deal_check',
          scope: 'hosted',
          category: 'shop',
          promptName: 'sale_deal_check',
          skillSlug: 'udsalgstjek',
          badge: 'Hosted MCP Prompt · /sale_deal_check',
          title: 'Sale & discount reality check (Udsalgstjek)',
          shortDesc: 'Tests Danish sale "førpris" banners against Prisjagt (100+ stores), telcos, DBA & CVR.',
          chain: 'priser_search → priser_offers → priser_mobil → dba_price_check → cvr_search',
          sub: 'Built for Danish post-Christmas sales, Januarudsalg, Black Week, and Sommerudsalg — separates genuine discounts from inflated before-prices and club-only traps.',
          steps: [
            ['Live multi-store scan', 'Checks Prisjagt.dk (100+ shops), Komplett, Elgiganten & Power incl. before-prices, shipping & stock.'],
            ['Telco & used-market benchmark', 'Runs priser_mobil for smartphones and benchmarks DBA/GulogGratis used medians so you never overpay.'],
            ['Webshop & EU sanity check', 'Verifies unfamiliar cheap webshops in CVR and converts EUR/SEK offers via live ECB rates.'],
          ],
          examplePrompt: 'Run an Udsalgstjek on "LG C5 65 OLED" advertised at 9.999 kr. — is it actually a real January sale bargain?',
          tools: ['priser_search', 'priser_offers', 'priser_product', 'priser_mobil', 'dba_price_check', 'gg_search', 'dk_currency_convert', 'cvr_search'],
        },
        {
          key: 'phone_deal_check',
          scope: 'hosted',
          category: 'shop',
          promptName: 'phone_deal_check',
          skillSlug: 'mobiltjek',
          badge: 'Hosted MCP Prompt · /phone_deal_check',
          title: 'Smartphone + Danish plan check (Mobiltjek)',
          shortDesc: 'Live mindstepris across all 8 Danish mobile operators vs. no-plan retail & DBA trade-in value.',
          chain: 'priser_mobil → priser_offers → dba_price_check → gg_search',
          sub: 'Compares phone price, monthly plan, post-promo rate step-ups, binding period, and fees across Call me, Norlys, Telenor, YouSee, 3, CBB, Telmore & OiSTER against cash retail and selling your old phone.',
          steps: [
            ['All 8 Danish operators live', 'Calls priser_mobil for live mindstepris across Call me, Norlys, Telenor, YouSee, 3, CBB, Telmore & OiSTER.'],
            ['No-plan retail & post-promo catch', 'Benchmarks Proshop/Elgiganten/Power no-plan prices and flags when intro rates jump (e.g. 99 → 149 kr./md.).'],
            ['Net upgrade cost', 'Checks DBA used medians for your current phone so you see the real out-of-pocket upgrade price.'],
          ],
          examplePrompt: 'Run a Mobiltjek for iPhone Duo 256 GB if I sell my current iPhone 15 Pro 256 GB on DBA.',
          tools: ['priser_mobil', 'priser_search', 'priser_offers', 'dba_price_check', 'gg_search', 'dk_currency_convert'],
        },
        {
          key: 'ev_buyer_check',
          scope: 'hosted',
          category: 'home',
          promptName: 'ev_buyer_check',
          skillSlug: 'elbilstjek',
          badge: 'Hosted MCP Prompt · /ev_buyer_check',
          title: 'Used EV buyer check (Elbilstjek)',
          shortDesc: 'Motorregister tow weight, syn & debt + DBA EV value + real overnight home-charging kr./km.',
          chain: 'bil_lookup → dba_price_check → elpriser_cheapest → nettarif_lookup',
          sub: 'Vets a used electric car in Denmark end-to-end: official DMR towing limit (træk), mileage & debt, fair used EV price, and true DKK/kWh home-charging cost.',
          steps: [
            ['DMR tow hook, syn & debt', 'Checks Motorregister for towing weight (med/uden bremser), monotonic odometer logs, and registered restgæld.'],
            ['Used EV market value', 'Benchmarks asking price against DBA p25–median–p75 and GulogGratis comparables.'],
            ['True home-charging kr./km', 'Combines DK1/DK2 overnight spot windows with local DSO Nettarif C night vs. 17–21 peak rates.'],
          ],
          examplePrompt: 'Run an Elbilstjek on plate AB12345 in DK2 (Radius) for 15,000 km/year.',
          tools: ['dba_get_listing', 'gg_get_listing', 'bil_lookup', 'dba_price_check', 'gg_search', 'elpriser_today', 'elpriser_cheapest', 'nettarif_lookup'],
        },
        {
          key: 'summerhouse_check',
          scope: 'hosted',
          category: 'home',
          promptName: 'summerhouse_check',
          skillSlug: 'sommerhustjek',
          badge: 'Hosted MCP Prompt · /summerhouse_check',
          title: 'Summerhouse & plot check (Sommerhustjek)',
          shortDesc: 'BBR heating/roof, fritidshus comps, 75% realkredit, electric tariffs, coast & Sommerhusloven.',
          chain: 'bolig_bbr → bolig_search → bolig_mortgage_rates → nettarif_lookup → dk_sea_temp → love_search',
          sub: 'Evaluates a Danish sommerhus or fritidsgrund before bidding: BBR roof/heating risks, 75% fritidshus financing, electric-heating kWh costs, beaches, and Sommerhusloven.',
          steps: [
            ['BBR, comps & 75% financing', 'Checks BBR heating/asbestos, prior tinglyste sales, local fritidshus comps, and live 75% realkredit rates.'],
            ['Electric-heating reality', 'Combines DK1/DK2 spot prices with local DSO Nettarif C so winter heating costs are never a surprise.'],
            ['Coast, nature & rules', 'Checks sea temp, Blue Flag spots, nearby harbours, and Sommerhusloven rules on rental & year-round use.'],
          ],
          examplePrompt: 'Run a Sommerhustjek for a fritidshus in Tisvildeleje: BBR, local comps, 75% realkredit, electric heating, and nearby coast.',
          tools: ['bolig_bbr', 'bolig_search', 'bolig_mortgage_rates', 'elpriser_today', 'nettarif_lookup', 'dk_sea_temp', 'udinaturen_nearby', 'havne_search', 'love_search'],
        },
        {
          key: 'local_community_pulse',
          scope: 'hosted',
          category: 'everyday',
          promptName: 'local_community_pulse',
          skillSlug: 'lokaltjek',
          badge: 'Hosted MCP Prompt · /local_community_pulse',
          title: 'Local communities & events (Lokaltjek)',
          shortDesc: 'Nearby Danish groups & upcoming events on Theta paired with weather, holidays & pools.',
          chain: 'dk_address_search → theta_groups → theta_events → dk_weather → svoemmehal_search',
          sub: 'Surfaces what is actually happening in your Danish town or neighbourhood on app.theta.dk alongside weather, holidays, pools, and outdoor spots.',
          steps: [
            ['Local Theta groups & events', 'Finds active Danish community groups and upcoming meetups, markets, and workshops near your postcode.'],
            ['Weather & holiday timing', 'Adds 3-day DMI forecast and Danish holiday/week context for planning outings.'],
            ['Nearby public facilities', 'Rounds out the brief with nearby swimming pools and Udinaturen outdoor spots.'],
          ],
          examplePrompt: 'Run a Lokaltjek for Aarhus this week: Theta groups, upcoming community events, weather, and nearby pools.',
          tools: ['dk_address_search', 'theta_groups', 'theta_events', 'dk_holidays', 'dk_weather', 'svoemmehal_search', 'udinaturen_nearby'],
        },
        {
          key: 'winter_swim_check',
          scope: 'hosted',
          category: 'nature',
          promptName: 'winter_swim_check',
          skillSlug: 'vinterbadning',
          badge: 'Hosted MCP Prompt · /winter_swim_check',
          title: 'Winter swimming & sea-dip brief (Vinterbadning)',
          shortDesc: 'Live Danish sea temp & waves, wind chill, daylight hours, harbour saunas & indoor pool backup.',
          chain: 'dk_sea_temp → dk_weather → dk_pollen_aqi → havne_search → svoemmehal_search',
          sub: 'Instant go/no-go check for a Danish sea dip with live water temperature, wind gusts, sunrise/sunset window, harbour saunas, and warm indoor pool backups.',
          steps: [
            ['Water, waves & wind chill', 'Pulls live sea temperature and wave height paired with DMI wind speed, gusts, and air temperature.'],
            ['Daylight window', 'Checks exact Danish sunrise and sunset times so you time the dip safely in daylight.'],
            ['Sauna & warm backup', 'Lists nearby harbours with badstue/sauna and indoor swimming pools (incl. live SvømKBH hours).'],
          ],
          examplePrompt: 'Run a Vinterbadning check for Amager Strand tomorrow morning — water temp, wind chill, sunrise, and indoor pool backup.',
          tools: ['dk_sea_temp', 'dk_weather', 'dk_pollen_aqi', 'havne_search', 'svoemmehal_search', 'svoemmehal_info'],
        },
        {
          key: 'family_dinner_shop',
          scope: 'local',
          category: 'local',
          promptName: 'family_dinner_shop',
          skillSlug: 'madplan-indkoeb',
          badge: 'Local + Public · /family_dinner_shop',
          title: 'Family meal plan & cart (Madplan)',
          shortDesc: 'Syncs Aula & Holdsport busy nights with weekly flyers, REMA & your local Nemlig basket.',
          chain: 'aula + holdsport → tilbud + rema → nemlig_search',
          sub: 'Matches quick 20-minute meals to busy sports/school evenings, checks weekly offers, and previews your Nemlig cart before adding a single item.',
          steps: [
            ['Spot busy evenings', 'Reads Aula calendar and Holdsport training times so busy weeknights get fast dinners.'],
            ['Shop weekly offers', 'Cross-checks Tilbudsaviser and REMA 1000 offers for seasonal ingredients.'],
            ['Human-approved cart', 'Prices on Nemlig.com (with Øko filter) and asks before touching your basket.'],
          ],
          examplePrompt: 'Plan 4 family dinners around our Aula & Holdsport schedule this week and match weekly offers.',
          tools: ['dk_status', 'aula_calendar', 'holdsport_overview', 'tilbud_search', 'rema_search', 'nemlig_search'],
        },
        {
          key: 'budget_audit',
          scope: 'local',
          category: 'local',
          promptName: 'budget_audit',
          skillSlug: 'oekonomitjek',
          badge: 'Local + Public · /budget_audit',
          title: 'Private spending & rate audit (Økonomitjek)',
          shortDesc: '100% local read-only PSD2 bank spending & subscriptions paired with live mortgage rates.',
          chain: 'bank_spending_summary → bolig_mortgage_rates → dst → elpriser',
          sub: 'Combines your encrypted local Danish bank transactions with live mortgage rates, inflation, and electricity benchmarks.',
          steps: [
            ['Spending & subscriptions', 'Categorizes Danish merchants and flags recurring subscriptions locally via Enable Banking (read-only).'],
            ['Live market context', 'Pulls live Danish mortgage rates and Statistics Denmark CPI context.'],
            ['Practical savings levers', 'Highlights subscriptions, power shifting, and fixed-cost checks with zero cloud upload.'],
          ],
          examplePrompt: 'Run an Økonomitjek over the last 90 days and compare my recurring costs against current Danish rates.',
          tools: ['bank_balances', 'bank_spending_summary', 'bolig_mortgage_rates', 'dst_search_tables', 'elpriser_today', 'nettarif_lookup', 'fjernvarme_priser'],
        },
        {
          key: 'kids_week_prep',
          scope: 'local',
          category: 'local',
          promptName: 'kids_week_prep',
          skillSlug: 'boerneuge',
          badge: 'Local + Public · /kids_week_prep',
          title: 'Kids’ week & gear prep (Børneuge)',
          shortDesc: 'Combines Aula school/daycare, Holdsport sports & DMI rain/wind into a daily packing list.',
          chain: 'aula + holdsport → dk_holidays → dk_weather → dk_pollen_aqi',
          sub: 'Turns Sunday night into a calm Mon–Sun family overview: school events, training pickups, unanswered RSVPs, and exact rainwear/allergy gear per day.',
          steps: [
            ['School & sports sync', 'Reads Aula calendar/messages and Holdsport practices locally, flagging unanswered RSVPs cleanly.'],
            ['Weather-to-gear translation', 'Checks 5-day DMI rain, wind, temperature, and pollen to recommend regntøj, boots, or sunscreen.'],
            ['Approval-first actions', 'Never RSVPs or sends messages without showing a preview and getting your explicit yes.'],
          ],
          examplePrompt: 'Build our Børneuge & pakkeliste for next week in København from Aula, Holdsport, and DMI weather.',
          tools: ['dk_status', 'aula_today', 'aula_calendar', 'aula_invitations', 'aula_messages', 'holdsport_overview', 'dk_holidays', 'dk_weather', 'dk_pollen_aqi'],
        },
        {
          key: 'declutter_and_sell',
          scope: 'local',
          category: 'local',
          promptName: 'declutter_and_sell',
          skillSlug: 'ryd-op-saelg',
          badge: 'Local + Public · /declutter_and_sell',
          title: 'Declutter, price & sell (Ryd op & sælg)',
          shortDesc: 'Benchmarks retail vs. DBA used value, drafts local DBA ads & maps unsellable items to waste fractions.',
          chain: 'priser_search → dba_price_check → dba_draft_ad → affald_sort → genbrugsplads_search',
          sub: 'Triages clutter into "worth selling" (with fair DKK pricing and approval-gated DBA drafts) vs. "recycle" (with Denmark’s 10 waste fractions and nearest Genbrugsplads).',
          steps: [
            ['Retail vs. resale check', 'Compares current Danish retail prices (Prisjagt) against DBA p25–median–p75 and GulogGratis comps.'],
            ['Ready-to-approve DBA drafts', 'Picks the right DBA category and drafts honest Danish titles/descriptions locally before publishing.'],
            ['Exact Danish recycling', 'Maps broken or low-value items to Miljøstyrelsen’s 10 waste fractions and locates your nearest Genbrugsplads.'],
          ],
          examplePrompt: 'Ryd op & sælg near 2500 Valby: iPad Air 2022, kids balance bike, and a broken toaster.',
          tools: ['priser_search', 'dba_price_check', 'gg_search', 'dba_filters', 'dba_draft_ad', 'affald_sort', 'genbrugsplads_search'],
        },
        {
          key: 'crosslist_and_sync',
          scope: 'local',
          category: 'local',
          promptName: 'crosslist_and_sync',
          skillSlug: 'saelg-paa-tvaers',
          badge: 'Local + Public · /crosslist_and_sync',
          title: 'Cross-list & sync sold items (Sælg på tværs)',
          shortDesc: 'Price once, publish on DBA, adapt copy for Vinted & Marketplace, and clean up sold duplicates.',
          chain: 'priser_search → dba_price_check → dba_draft_ad → dba_my_ads → dba_ad_action',
          sub: 'A repeatable routine for selling across DBA, Vinted, Facebook Marketplace, and GulogGratis, then taking down matching listings as soon as an item sells.',
          steps: [
            ['Price & draft on DBA', 'Checks retail and used prices, picks the right DBA category, and drafts your ad locally with photos.'],
            ['Tailored platform copy', 'Adapts titles, condition, shipping size, and pickup notes for Vinted, Facebook Marketplace, and GulogGratis.'],
            ['Sold-sync cleanup', 'Checks your live DBA ads against sales on other platforms and removes duplicates only after your approval.'],
          ],
          examplePrompt: 'Run Sælg på tværs: check my active DBA ads against items sold on Vinted and Marketplace, and prepare delist actions.',
          tools: ['priser_search', 'dba_price_check', 'gg_search', 'dba_filters', 'dba_draft_ad', 'dba_publish_ad', 'dba_my_ads', 'dba_ad_action', 'dba_messages'],
        },
        {
          key: 'nordic_vintage_hunt',
          scope: 'local',
          category: 'local',
          promptName: 'nordic_vintage_hunt',
          skillSlug: 'nordisk-fund',
          badge: 'Local + Public · /nordic_vintage_hunt',
          title: 'Nordic vintage & design hunt (Nordisk fundjagt)',
          shortDesc: 'Compares Swedish Tradera sold & live prices (SEK → DKK) against DBA & Bruun Rasmussen.',
          chain: 'tradera_sold_prices → tradera_search → dba_price_check → auktion_search',
          sub: 'Spots weak-SEK bargains on Swedish Tradera vs. Danish DBA, GulogGratis, and Bruun Rasmussen — with live ECB SEK → DKK conversion and intra-EU shipping reality.',
          steps: [
            ['Real Swedish sold prices', 'Checks Tradera completed sale p25/median/p75 and active auctions converted live from SEK to DKK.'],
            ['Danish private & auction comps', 'Benchmarks against DBA p25–median–p75, GulogGratis, and Bruun Rasmussen estimates (+25% buyer’s premium).'],
            ['Target max bid in DKK', 'Factors in Sweden → Denmark shipping (no EU customs) so you know your exact walk-away price.'],
          ],
          examplePrompt: 'Run a Nordisk fundjagt for "PH 5 lampe": compare Tradera sold prices in DKK vs. DBA and Bruun Rasmussen.',
          tools: ['dk_status', 'tradera_sold_prices', 'tradera_search', 'dba_price_check', 'dba_search', 'gg_search', 'auktion_search', 'priser_search'],
        },
        {
          key: 'community_and_group_digest',
          scope: 'local',
          category: 'local',
          promptName: 'community_and_group_digest',
          skillSlug: 'gruppebrief',
          badge: 'Local + Public · /community_and_group_digest',
          title: 'Private Oase & Theta digest (Gruppebrief)',
          shortDesc: 'Calm, read-only digest of your encrypted Oase spaces & Theta groups with weather & holidays.',
          chain: 'oase_list_spaces → oase_list_posts → theta_feed → theta_events → dk_weather',
          sub: 'Pulls open polls, upcoming group events, unread threads, and pending RSVPs across encrypted Oase spaces and Theta into one calm briefing — strictly read-only.',
          steps: [
            ['Encrypted Oase spaces', 'Decrypts recent posts, polls, tasks, and chat threads locally via your Oase KMS keys.'],
            ['Theta groups & notifications', 'Checks your Theta home feed, upcoming events, and unread messages locally.'],
            ['Calendar & weather context', 'Pairs upcoming events with Danish holidays and 3-day DMI forecast; never posts or RSVPs automatically.'],
          ],
          examplePrompt: 'Give me a Gruppebrief across my Oase spaces and Theta groups with open polls and upcoming events.',
          tools: ['dk_status', 'oase_list_spaces', 'oase_list_posts', 'oase_get_messages', 'theta_feed', 'theta_notifications', 'theta_events', 'dk_holidays', 'dk_weather'],
        },
      ],
    },
    da: {
      title: 'DK-MCP — Hverdagens Danmark, forbundet',
      description:
        'Én open-source MCP-server til hverdagen i Danmark, bygget af Skarnlabs. Virker med ChatGPT, Claude, Gemini, Codex, Cursor, VS Code, Windsurf og enhver MCP-klient.',
      navLive: 'Prøv',
      navFlows: 'Flows',
      navServices: 'Lokalt',
      navPrivacy: 'Privatliv',
      h1: 'Hverdagens Danmark, forbundet',
      stageSub: 'Ét MCP-link der giver ChatGPT, Claude, Gemini, Cursor og enhver MCP-klient live danske data.',
      lead: 'Elpriser, DBA, CVR, vejr, nyheder og dine egne personlige konti — direkte i den AI, du allerede bruger.',
      decodeItems: [
        { label: 'Tilbud', sig: 'TILBUDSAVISER · DK', q: 'Hvor er kaffe billigst i tilbudsaviserne i denne uge?', tool: 'tilbud_search', args: { query: 'kaffe', city: 'København', limit: 6 } },
        { label: 'Realkredit', sig: 'TOTALKREDIT · NYKREDIT', q: 'Hvad koster et boliglån på 4 mio. kr. med dagens renter?', tool: 'bolig_mortgage_rates', args: { priceDkk: 4000000 } },
        { label: 'Strøm', sig: 'DK2 · ENERGINET', q: 'Hvornår er det billigst at lade elbilen i nat?', tool: 'elpriser_cheapest', args: { area: 'DK2', hours: 2 } },
        { label: 'DBA', sig: 'DBA.DK · PRISTJEK', q: 'Hvad er en fair pris for en brugt Christianiacykel på DBA?', tool: 'dba_price_check', args: { query: 'christianiacykel', pages: 1 } },
        { label: 'Love', sig: 'RETSINFORMATION · § 59', q: 'Hvad siger Lejeloven præcis om depositum og forudbetalt leje?', tool: 'love_read', args: { eliLink: '/eli/lta/2022/341', section: '59', maxSections: 1 } },
        { label: 'Husleje', sig: 'LEJEBOLIG · 2100 Ø', q: 'Hvad er den typiske husleje for en lejlighed på Østerbro?', tool: 'bolig_rentals', args: { zipCode: '2100', limit: 3 } },
        { label: 'CVR', sig: 'CVR · 24256790', q: 'Slå Novo Nordisk op i CVR — ejere, ledelse og ansatte', tool: 'cvr_lookup', args: { cvr: '24256790' } },
        { label: 'Nyheder', sig: 'DR NYHEDER · LIVE', q: 'Hvad er de vigtigste danske nyheder lige nu?', tool: 'dk_news', args: { section: 'allenyheder', limit: 4 } },
      ],
      how1: '1. Kopiér linket',
      how2: '2. Indsæt i ChatGPT, Claude, Gemini eller en anden MCP-klient',
      how3: '3. Spørg på almindeligt dansk',
      worksWithLabel: 'Opsætningsguides:',
      horizonKicker: 'Danmark lige nu — live gennem denne server',
      hzDeals: 'Ugens tilbud',
      hzMortgage: 'Realkredit · 30 år',
      hzPower: 'Strøm · DK2',
      hzDba: 'DBA · Brugt',
      hzLove: 'Danske Love',
      hzRent: 'Husleje · 2100 Ø',
      hzCvr: 'CVR · Register',
      hzNews: 'DR Nyheder',
      hzPrevAria: 'Forrige eksempel',
      hzNextAria: 'Næste eksempel',
      statsKicker: 'Offentlig MCP-tæller · Ingen sporing',
      statsH2: 'Live statistik',
      statsCallsLabel: 'Offentlige kald',
      statsCallsSinceBoot: 'siden seneste genstart',
      statsCallsAllTime: 'i alt betjent',
      statsInstallsLabel: 'Lokal installer',
      statsInstallsSub: '/install.sh hentninger',
      statsDataLabel: 'Gemt brugerdata',
      statsDataVal: '0 bytes',
      statsDataSub: '0 cookies · 0 IP’er · 0 forespørgsler',
      statsTopLabel: 'Mest kaldte moduler',
      statsTopEmpty: 'Venter på første kald — klik på en fane ovenfor eller forbind din AI.',
      statsUptimeLabel: 'Oppetid',
      statsJsonLink: 'GET /stats →',
      statsNote:
        'Kun anonyme heltal tælles — ingen IP’er, ingen forespørgsler, ingen cookies. Personlige moduler (Bank, Aula, Holdsport, Nemlig) kører 100 % lokalt og rammer aldrig vores server — vi kan bogstaveligt talt ikke se, hvad nogen køber eller handler for.',
      statsUnavailable: '—',
      proofVerifiedShort: 'verificeret',
      proofLiveShort: 'live',
      proofCallsUnit: 'kald',
      proofInstallsUnit: 'lokale installs',
      proofZero: '0 bytes brugerdata',
      proofDetails: 'Detaljer ↓',
      flowsKicker: 'Indbyggede MCP-prompts & bærbare agent-skills',
      flowsH2: 'Færdige danske flows',
      flowsSub:
        'Den virkelige værdi er ikke 66 enkelte værktøjer — det er at kæde dem sammen. Alle 29 offentlige flows er indbygget direkte i dkmcp.dk/mcp som MCP-prompts og følger med som SKILL.md-filer.',
      flowsFooterHtml:
        'Bruger du Claude Code, Cursor eller Antigravity? Se alle 38 bærbare <code>SKILL.md</code>-filer på <a href="https://github.com/thrugz/dk-mcp/tree/main/skills" target="_blank" rel="noopener">github.com/thrugz/dk-mcp/skills →</a>',
      flowFilterAria: 'Filtrér danske flows efter kategori',
      flowCatAll: 'Alle',
      flowCatHome: 'Bolig & energi',
      flowCatShop: 'Indkøb & bil',
      flowCatCivic: 'Lov & samfund',
      flowCatNature: 'Natur & ture',
      flowCatEveryday: 'Hverdag',
      flowCatLocal: 'Lokale konti',
      copiedPrompt: 'Eksempelprompt kopieret',
      whyMcpKicker: 'Hvad er MCP?',
      whyMcpH2: 'Hvorfor bruge en MCP?',
      whyMcpSub:
        'MCP (Model Context Protocol) er som et USB-C-stik til din AI. Med ét link kan den selv hente friske danske tal direkte ved kilden i stedet for at gætte.',
      whyToggleAria: 'Sammenlign AI med og uden MCP',
      whyToggleOn: 'Med MCP',
      whyToggleOff: 'Uden MCP',
      whyStagePlugged: 'Tilsluttet · friske danske data',
      whyStageUnplugged: 'Afbrudt · gætter fra hukommelsen',
      whyCaptionPlugged: 'Tilsluttet: din AI henter rigtige danske tal i ét hug. Prøv at trække stikket ud.',
      whyCaptionUnplugged: 'Uden MCP kan din AI kun gætte ud fra gammel træning eller bede dig åbne fem faner selv.',
      whySvgTitle: 'Animation der viser hvordan MCP forbinder en AI-assistent med live danske datakilder',
      whySvgDesc: 'En AI-assistent sætter ét MCP-stik i DK-MCP og får friske elpriser, vejr og danske love i stedet for at gætte.',
      whySvgAiLabel: 'DIN AI',
      whySvgBubbleOn: '02–04: 0,42 kr/kWh ✓',
      whySvgBubbleOff: 'Hmm… måske 2 kr?',
      whySvgPromptHint: '“Billig strøm i nat?”',
      whySvgSrcPower: 'Elpriser',
      whySvgSrcPowerVal: '0,42 kr',
      whySvgSrcWeather: 'DMI Vejr',
      whySvgSrcWeatherVal: '14° · tør',
      whySvgSrcLaw: 'Danske Love',
      whySvgSrcLawVal: '§ 59',
      whySvgPlugHint: 'Klik på stik',
      whyP1Title: 'Friske tal, ikke gætterier',
      whyP1Body: 'Din AI slår dagens elpriser, vejr og lovparagraffer op direkte ved kilden i stedet for at gætte ud fra hukommelsen.',
      whyP2Title: 'Ét spørgsmål i stedet for fem faner',
      whyP2Body: 'Spørg om en bolig, en brugt bil eller ugens indkøb, så tjekker din AI flere danske kilder på én gang og samler svaret.',
      whyP3Title: 'Ét stik til enhver AI',
      whyP3Body: 'Det samme link virker i ChatGPT, Claude, Gemini og Cursor. Skifter du app i morgen, følger værktøjerne bare med.',
      moduleNames: {
        dba: 'DBA.dk',
        theta: 'Theta',
        elpriser: 'Elpriser & CO2',
        rema: 'REMA 1000',
        cvr: 'CVR',
        adresser: 'Adresser',
        vejr: 'DMI Vejr',
        dr: 'DR Nyheder',
        folketinget: 'Folketinget',
        dst: 'Statistikbanken',
        kalender: 'Helligdage',
        valuta: 'Valuta',
        guloggratis: 'GulogGratis',
        hav: 'Hav & bølger',
        luft: 'Pollen & AQI',
        bolig: 'Boligsiden & BBR',
        bil: 'Motorregister',
        tilbud: 'Tilbudsaviser',
        love: 'Danske Love',
        svoemmehal: 'Svømmehaller',
        priser: 'Danske Priser',
        udinaturen: 'Udinaturen',
        arter: 'Arter & svampe',
        havne: 'Havne',
        broer: 'Broer & færger',
        findsmiley: 'FindSmiley',
        domme: 'Domsdatabasen',
        statstidende: 'Statstidende',
        energi: 'Nettarif & varme',
        medicin: 'Medicin.dk',
        bibliotek: 'Bibliotek.dk',
        udbud: 'Offentlige udbud',
        auktioner: 'Auktioner',
        affald: 'Affald & genbrug',
      },
      copyUrl: 'Kopiér URL',
      copyShort: 'Kopiér',
      copiedUrl: 'MCP-URL kopieret',
      copiedCli: 'CLI-kommando kopieret',
      copiedJson: 'JSON-konfig kopieret',
      copiedInstaller: 'Installationskommando kopieret',
      copiedGeneric: 'Kopieret',
      demoTitle: 'Prøv et live spørgsmål',
      demoBtnEl: 'Billigste strøm',
      demoBtnGreen: 'Grønneste strøm',
      demoBtnCvr: 'Novo Nordisk CVR',
      demoBtnDr: 'DR nyheder',
      demoBtnRema: 'REMA tilbud',
      demoBtnDba: 'DBA ladcykler',
      demoIdle: 'Vælg et spørgsmål ovenfor for at hente live danske data.',
      demoCalling: 'Henter',
      servicesH2: '2. Tilføj personlige konti — 100 % lokalt',
      servicesSub: 'Valgfrit: kobl Bank, Aula, Holdsport, Nemlig, Theta, Oase, Tradera, Facebook Marketplace eller DBA-salg på. Alt forbliver på din egen maskine.',
      pubTag: 'Hostet · 34 moduler · 66 værktøjer · 29 flows',
      pubH3: 'Offentlige danske data',
      pubSub: 'Skrivebeskyttet, uden konto og uden cookies.',
      catAll: 'Alle',
      catDaily: 'Hverdag & vejr',
      catShop: 'Indkøb & priser',
      catHome: 'Bolig, bil & love',
      catSociety: 'Samfund & data',
      svcShowAll: 'Vis alle 34 moduler',
      svcShowLess: 'Vis færre',
      svcSuggestName: 'Mangler en dansk kilde?',
      svcSuggestDesc: 'Foreslå et modul eller åbn en PR på GitHub (MIT)',
      svcPrivacyTileName: 'Nøglering & privatliv',
      svcPrivacyTileDesc: 'AES-256-GCM lokalt — rammer aldrig vores server',
      privTag: 'Kun lokalt · 7 lokale + DBA & Theta',
      privH3: 'Personlige konti',
      privSub: 'Krypteret lokalt. Du godkender hver ændring.',
      installNoteHtml: 'Installerer i <code>~/.dk-mcp</code> og åbner det lokale opsætningspanel. Opdatér når som helst med <code>dk-mcp update</code>.',
      privacyH2: 'Privatliv, GDPR & driftssikkerhed',
      privacySub: 'Bygget i København på europæisk infrastruktur — med klar adskillelse mellem offentlige data og dit privatliv, og løbende automatisk verificeret.',
      p1Title: 'GDPR fra start',
      p1Body: 'Stateless og skrivebeskyttet. Ingen konti, ingen cookies og ingen gemte persondata. Enkel EU-hostet besøgs- og klikstatistik bruger dagligt roterende hashes uden rå IP-adresser eller profiler på tværs af dage og respekterer Do Not Track og Global Privacy Control.',
      p2Title: 'Europæisk infrastruktur',
      p2Body: 'Hostet i Europa på dkmcp.dk og udgivet som open-source (MIT), så alle kan gennemgå koden eller selv hoste den.',
      p3Title: 'Privat bliver på din maskine',
      p3Body: 'Bank (PSD2), Aula (MitID), Holdsport, Nemlig, Theta personlig, Oase, Tradera, Facebook Marketplace og DBA-salg rammer aldrig vores server — alt krypteres lokalt med manuel godkendelse før hver ændring.',
      p4Title: 'Løbende verificeret',
      p4Body: 'Alle 34 offentlige danske datakilder (24 officielle åbne API’er + 10 kommercielle sites) smoke-testes automatisk og følges pr. lag via /status.json uden brugerdata.',
      verifyChecking: 'Automatisk kildeverificering aktiv · /status.json',
      verifyAllOk: 'offentlige kilder verificeret',
      verifyPartial: 'offentlige kilder live',
      verifyCheckedPrefix: 'tjekket',
      verifyJustNow: 'lige nu',
      verifyMinAgo: 'm siden',
      verifyHourAgo: 't siden',
      verifyModOk: 'Verificeret automatisk',
      verifyModFail: 'Kildetjek afviger midlertidigt',
      verifyTierOfficial: 'officiel',
      verifyTierCommercial: 'kommerciel',
      techSummary: 'Tekniske detaljer & manuel klientopsætning',
      techEndpointLabel: 'Streamable HTTP-endpoint',
      techCliLabel: 'Claude Code CLI',
      techJsonLabel: 'Cursor / VS Code / MCP JSON',
      techBudgetNote:
        'Høflig mod din AI’s kontekst: offentlig /mcp rummer 66 værktøjer på tværs af 34 moduler (≤4 pr. modul). Vælg kun det du bruger ovenfor for en skræddersyet ?services=…-URL, vælg en temapakke (/mcp/everyday, /mcp/shopping, /mcp/home, /mcp/nature, /mcp/legal, /mcp/civic), eller brug 2-værktøjs kompakt-routeren (/mcp/compact, ~430 tokens). Lokalt springes uopsatte private moduler automatisk over (eller brug DK_MODE=compact).',
      techProtoNote: 'Protokol: MCP Streamable HTTP (hostet) og stdio (lokalt). Rate limiting pr. IP, ingen cookies, MIT-licens.',
      wizH2: '1. Vælg DK-MCP-udgave',
      wizSub: 'Gå all-in med alle 34 danske kilder, eller håndpluk kun det du bruger — du kan altid vende tilbage og ændre valg.',
      wizStepEdition: 'Udgave',
      wizStepModules: 'Moduler',
      wizStepConnect: 'Forbind',
      wizBack: '← Tilbage',
      wizEditModules: 'Redigér moduler',
      wizFullTitle: 'Fuld',
      wizFullDesc: 'Alle 66 værktøjer direkte',
      wizFullCost: '~14,6K tok',
      wizFullTip: 'Giver alle 66 værktøjer direkte uden ekstra opslag. Kan fylde meget i mindre ChatGPT- eller Claude-vinduer.',
      wizFullCta: 'Få link →',
      wizCompactTitle: 'Kompakt',
      wizCompactBadge: 'Anbefalet',
      wizCompactDesc: 'Alle 34 moduler, let for din AI',
      wizCompactCost: '~430 tok',
      wizCompactTip: '2 smarte router-værktøjer når alle 34 moduler med ~97 % færre tokens — holder enhver AI hurtig.',
      wizCompactCta: 'Få link →',
      wizCustomTitle: 'Tilpas',
      wizCustomDesc: 'Vælg kun de moduler du bruger',
      wizCustomCost: '~0,2–4K tok',
      wizCustomTip: 'Vælg præcis de danske moduler du bruger, eller start med en hurtig startpakke.',
      wizCustomCta: 'Vælg moduler →',
      wizCustomContinue: 'Få link & guide →',
      wizGuideLabel: 'Opsætningsguide',
      wizBadgeFull: 'Fuld · 66 værktøjer',
      wizBadgeCompact: 'Kompakt · 34 moduler',
      wizBadgeCustom: 'Tilpasset',
      builderStep1: 'Vælg hvad du bruger',
      builderStep2: 'Kopiér URL & indsæt i din AI',
      builderQuickLabel: 'Pakker',
      builderPackAllCompact: 'Alle',
      builderPackEveryday: 'Hverdag',
      builderPackShopping: 'Indkøb',
      builderPackHome: 'Bolig',
      builderPackNature: 'Natur',
      builderPackLegal: 'Jura',
      builderPackCivic: 'Samfund',
      builderClear: 'Ryd',
      builderSelectAll: 'Alle',
      builderAsideKicker: 'Din MCP-URL',
      builderAsideSub: 'Klik på moduler for at vælge — dit link opdateres live.',
      builderModeCompact: 'Kompakt',
      builderModeDirect: 'Direkte',
      builderModeAria: 'Værktøjstilstand',
      builderCompactTip: '2 router-værktøjer dækker alle valgte moduler (~430 tokens). Anbefalet ved mange moduler.',
      builderDirectTip: 'Hvert valgt modul giver sine egne værktøjer direkte — ingen ekstra opslag. Bedst ved få moduler.',
      builderHeavyTip: 'Over 40 direkte værktøjer kan fylde meget i ChatGPT eller Claude Desktop. Vælg Kompakt for kun 2 router-værktøjer (~430 tokens).',
      builderStatusLean: 'Let ✓',
      builderStatusGood: 'Fin',
      builderStatusHeavy: 'Tung',
      builderEmptyTitle: 'Vælg mindst ét modul',
      builderEmptySub: 'Klik på modulkort eller vælg en pakke ovenfor.',
      builderAllSelected: 'Alle 34 offentlige danske moduler',
      builderPasteIn: 'Indsæt i',
      builderCopiedCustom: 'Skræddersyet MCP-URL kopieret — indsæt den i din AI-klient',
      builderModSingle: 'modul',
      builderModsWord: 'moduler',
      builderToolSingle: 'værktøj',
      builderToolsWord: 'værktøjer',
      builderRouterToolsWord: 'router-værktøjer',
      builderSelectedWord: 'valgt',
      builderMoreAria: 'Flere URL-indstillinger',
      builderInfoAria: 'Moduldetaljer',
      clients: buildClientGuides(mcpUrl, 'da'),
      svcDbaPubName: 'DBA.dk',
      svcDbaPubDesc: 'Søg annoncer og tjek fair brugtpriser',
      svcElName: 'Elpriser & CO2',
      svcElDesc: 'Timepriser for DK1/DK2 og grønneste timer',
      svcRemaName: 'REMA 1000',
      svcRemaDesc: 'Live supermarkedspriser og ugens tilbud',
      svcCvrName: 'CVR-register',
      svcCvrDesc: 'Virksomhedsopslag, ejere og status',
      svcAddrName: 'Adressevælger',
      svcAddrDesc: 'Officielle danske adresser og koordinater',
      svcVejrName: 'DMI Vejr',
      svcVejrDesc: 'Harmonie-vejrudsigter i hele Danmark',
      svcDrName: 'DR Nyheder',
      svcDrDesc: 'Live danske nyhedsoverskrifter',
      svcFtName: 'Folketinget',
      svcFtDesc: 'Lovforslag, sager og politikere',
      svcDstName: 'Danmarks Statistik',
      svcDstDesc: 'Søg og hent live tal fra Statistikbanken',
      svcKalName: 'Helligdage',
      svcKalDesc: 'Helligdage, ugenumre og skoleferier',
      svcValName: 'Valuta',
      svcValDesc: 'Live ECB-valutakurser til DKK',
      svcGgName: 'GulogGratis.dk',
      svcGgDesc: 'Brugtsøgning på tværs af hele Danmark',
      svcHavName: 'Hav & vinterbadning',
      svcHavDesc: 'Badevandstemperatur og bølgehøjde ved danske strande',
      svcLuftName: 'Luft, pollen & dagslys',
      svcLuftDesc: 'Birke-/græspollen, luftkvalitet (AQI) og dagslængde',
      svcBoligName: 'Boligsiden, Byggegrunde & Leje',
      svcBoligDesc: 'Boliger og grunde, BBR, realkreditrenter & huslejemedian pr. postnr.',
      svcBilName: 'Nummerplade (Motorregister)',
      svcBilDesc: 'Bildata, trækvægt, syns-/km-historik og gældstjek',
      svcTilbudName: 'Tilbudsaviser',
      svcTilbudDesc: 'Ugens tilbud i Netto, Føtex, Bilka, Lidl, REMA m.fl.',
      svcLoveName: 'Danske Love (Retsinformation)',
      svcLoveDesc: 'Søg og læs officielle danske lovparagraffer (§)',
      svcSvoemName: 'Svømmehaller',
      svcSvoemDesc: '104+ danske svømmehaller, bassiner, priser & live SvømKBH-tider',
      svcPriserName: 'Danske Priser',
      svcPriserDesc: 'Prisjagt, Komplett, Elgiganten, Power & danske teleselskaber i DKK',
      svcUdinaturenName: 'Udinaturen & shelters',
      svcUdinaturenDesc: '1.850+ shelters, bålpladser, teltpladser, Blå Flag-strande & friluftsliv',
      svcArterName: 'Arter & Svampeatlas',
      svcArterDesc: 'Seneste danske fund af dyr, fugle og svampe via Arter.dk & GBIF',
      svcHavneName: 'Danske havne',
      svcHavneDesc: '392 danske lystbådehavne: dybde, koordinater & gæstefaciliteter',
      svcBroerName: 'Broer & færger',
      svcBroerDesc: 'Live Storebælts- & Øresundsbro-status + 9 danske ø-færger',
      svcFindSmileyName: 'FindSmiley',
      svcFindSmileyDesc: 'Officielle Fødevarestyrelsen-smiley-rapporter for restauranter & caféer',
      svcDommeName: 'Domsdatabasen',
      svcDommeDesc: 'Søg og læs offentliggjorte domme fra danske domstole',
      svcStatstidendeName: 'Statstidende',
      svcStatstidendeDesc: 'Officielle kundgørelser: konkursboer, proklama & tvangsopløsninger',
      svcEnergiName: 'Nettarif & fjernvarme',
      svcEnergiDesc: 'El-nettariffer time for time (Datahub) & ca. 380 fjernvarmeværker',
      svcMedicinName: 'Min.Medicin.dk',
      svcMedicinDesc: 'Dansk medicinopslag: indholdsstoffer, dosering & bivirkninger',
      svcBibliotekName: 'Bibliotek.dk & eReolen',
      svcBibliotekDesc: 'Søg danske biblioteksbøger, lydbøger og digitale lån',
      svcUdbudName: 'Offentlige udbud',
      svcUdbudDesc: 'Aktive danske offentlige udbud direkte fra EU TED',
      svcAuktionerName: 'Bruun Rasmussen',
      svcAuktionerDesc: 'Søg dansk design, kunst & antikviteter på auktion med vurderinger',
      svcAffaldName: 'Affald & genbrug',
      svcAffaldDesc: 'Officiel dansk 10-fraktions sortering & nærmeste genbrugsplads',
      svcThetaPubName: 'Theta',
      svcThetaPubDesc: 'Offentlige danske fællesskaber, begivenheder & opslag på app.theta.dk',
      svcBankName: 'Bank (PSD2)',
      svcBankDesc: 'Læseadgang til saldi, forbrug og abonnementer',
      svcDbaLocName: 'DBA.dk Sælger',
      svcDbaLocDesc: 'Opret kladder med fotos og håndtér beskeder',
      svcThetaLocName: 'Theta Personlig',
      svcThetaLocDesc: 'Feed, private grupper, beskeder, tilmelding & opslag',
      svcOaseName: 'Oase',
      svcOaseDesc: 'Krypteret gruppechat, opslag & medier med Promise-login',
      svcAulaName: 'Aula (MitID)',
      svcAulaDesc: 'Ugeplaner, kalender, beskeder og hentning',
      svcHoldsportName: 'Holdsport',
      svcHoldsportDesc: 'Træning, kampe, til-/afmelding og holdchat',
      svcNemligName: 'Nemlig.com',
      svcNemligDesc: 'Dagligvaresøgning, økologifilter og kurv',
      svcTraderaName: 'Tradera.com',
      svcTraderaDesc: 'Nordiske auktioner, Køb Nu & solgte priser i DKK',
      svcFacebookName: 'FB Marketplace (beta)',
      svcFacebookDesc: 'Lokal browsersøgning, annoncekladder & Marketplace-indbakke',
      studioKicker: 'Skarnlabs · København',
      studioH3: 'AI-systemer dit team faktisk bruger.',
      studioBody:
        'DK-MCP er open-source til Danmark. Har din virksomhed brug for privat MCP-infrastruktur — ERP, e-conomic eller produktionsklare AI-agenter — så tag fat i Skarnlabs.',
      studioVisit: 'skarnlabs.dk →',
      studioSource: 'Kildekode (MIT)',
      shareKicker: 'Del DK-MCP',
      shareHeading: 'Del med en dansk gruppe eller kollega',
      shareSub: 'Ingen tracking-pixels. Danske og åbne netværk først.',
      sharePostText:
        'DK-MCP — ét gratis, EU-hostet open-source MCP-link, der kobler ChatGPT, Claude, Gemini og Cursor på live danske data (Elpriser, Boligsiden/BBR, Motorregister, Udinaturen, FindSmiley, Domsdatabasen, CVR, DMI, Retsinformation m.m.).',
      sharePostTitle: 'DK-MCP — Hverdagens Danmark, forbundet (gratis EU-hostet MCP-server)',
      shareCopyLink: 'Kopiér link',
      shareNative: 'Del…',
      shareCopiedLink: 'Link kopieret',
      shareCopiedTheta: 'Tekst og link kopieret — indsæt i en gruppe eller besked på Theta',
      shareCopiedMeningspunktet: 'Tekst og link kopieret — indsæt på Meningspunktet',
      quietNodTag: 'God stil',
      quietNodText:
        'Din blocker skjulte deleknapperne, og den slags respekterer vi. Vil du alligevel sende siden videre, ligger linket lige her.',
      ogImageAlt:
        'DK-MCP — Hverdagens Danmark, forbundet. 34 åbne danske MCP-moduler (66 værktøjer) + 100 % lokal privat tilstand.',
      seoKeywords:
        'DK-MCP, dansk MCP-server, danske AI-værktøjer, ChatGPT Danmark, Claude MCP Danmark, elpriser, Boligsiden BBR, Motorregister nummerplade, Udinaturen shelters, FindSmiley, Domsdatabasen, Statstidende, Medicin.dk, Bibliotek.dk, CVR-register, DMI vejr, Retsinformation, DBA, Aula, Skarnlabs',
      euHeroPill: 'EU-hostet · GDPR',
      euSealTitle: 'GDPR fra start · EU',
      euSealBody: 'Stateless, ingen cookies, hostet på europæisk infrastruktur. Bygget i København.',
      euMadeLabel: 'Bygget i Europa',
      euMadeTitle: 'Europæisk fra bunden',
      euMadeBody: 'Bygget i København. Hostet i Europa. Open-source (MIT).',
      footerLeftHtml: `© 2026 <a href="${SKARNLABS_UTM_BASE}&amp;utm_content=footer">Skarnlabs</a> · MIT · v${escapeHtml(version)}`,
      footerRight:
        'Uafhængigt open-source-projekt. Ikke tilknyttet eller godkendt af DBA, GulogGratis, Boligsiden, Lejebolig, Totalkredit/Nykredit, TjekBil, eTilbudsavis, Havneguide, Bruun Rasmussen, Medicin.dk, Aula, Holdsport, Nemlig, REMA 1000 eller andre listede offentlige eller kommercielle danske tjenester. Offentlige data omfatter bl.a. Fødevarestyrelsen (FindSmiley), GeoFA/GeoDanmark, GBIF/Arter.dk, Domsdatabasen, Statstidende, Energinet, Forsyningstilsynet, DBC/Bibliotek.dk, EU TED, OpenStreetMap-bidragydere samt vejr-, hav- og luftdata via Open-Meteo.com (CC BY 4.0) & DMI.',
      modalCopy: 'Kopiér',
      modalDone: 'Luk',
      modalToolsLabel: 'Værktøjer',
      services: {
        dba_public: {
          badge: 'Hostet · Ingen login',
          title: 'DBA.dk søgning & pristjek',
          sub: 'Undersøg fair brugtpriser og gennemse DBA-annoncer fra enhver MCP-klient.',
          steps: [
            ['Kopiér den hostede URL', `Tilføj ${mcpUrl} i ChatGPT, Claude, Gemini, Codex, Cursor, VS Code eller en anden MCP-klient.`],
            ['Bed om et pristjek', 'Prøv: "Hvad er en fair pris for en brugt Bugaboo Fox 3 på DBA?"'],
            ['Ingen persondata', 'Skrivebeskyttet offentlig søgning med skånsom caching. Ingen DBA-konto krævet.'],
          ],
          code: mcpUrl,
          tools: ['dba_search', 'dba_get_listing', 'dba_filters', 'dba_price_check'],
        },
        elpriser: {
          badge: 'Hostet · Energinet',
          title: 'Elpriser & CO2 (DK1 & DK2)',
          sub: 'Live Energinet timepriser, billigste tidsvinduer og CO2-udledning.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Vælg DK1 eller DK2', 'DK1 = Jylland & Fyn · DK2 = Sjælland & Bornholm.'],
            ['Planlæg vask & elbil', 'Spørg: "Hvornår er strømmen billigst og grønnest i DK2 i aften?"'],
          ],
          code: mcpUrl,
          tools: ['elpriser_today', 'elpriser_cheapest', 'elpriser_greenest'],
        },
        rema: {
          badge: 'Hostet · REMA 1000',
          title: 'REMA 1000 priser & tilbud',
          sub: 'Søg live REMA 1000 priser, økologi-/kostmærker og aktuelle kampagnetilbud.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Søg varer eller tilbud', 'Spørg: "Hvad er på tilbud i REMA 1000 lige nu?"'],
            ['Kombinér med Nemlig', 'Brug sammen med det lokale Nemlig-modul til madplanlægning.'],
          ],
          code: mcpUrl,
          tools: ['rema_search'],
        },
        dr: {
          badge: 'Hostet · DR Nyheder',
          title: 'DR Nyheder',
          sub: 'Seneste danske nyhedsoverskrifter på tværs af indland, udland, penge, politik & sport.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Vælg sektion eller emne', 'Spørg: "Giv mig et kort overblik over dagens nyheder fra DR."'],
            ['Altid opdateret', '5 minutters skånsom cache direkte fra DR’s officielle feeds.'],
          ],
          code: mcpUrl,
          tools: ['dk_news'],
        },
        folketinget: {
          badge: 'Hostet · oda.ft.dk',
          title: 'Folketinget',
          sub: 'Søg officielle danske lovforslag, folketings-sager og politikere.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Søg love & sager', 'Spørg: "Hvilke nye lovforslag om skole eller skat behandler Folketinget?"'],
            ['Officielle åbne data', 'Drevet af Folketingets Åbne Data API (oda.ft.dk).'],
          ],
          code: mcpUrl,
          tools: ['ft_search_cases', 'ft_search_politicians'],
        },
        dst: {
          badge: 'Hostet · Statistikbanken',
          title: 'Danmarks Statistik',
          sub: 'Søg, gennemse og hent live tal fra Statistikbanken (inflation, boliger, befolkning, løn).',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Find et datasæt', 'Spørg: "Hvad er Danmarks befolkningstal i 2026 fra Danmarks Statistik?"'],
            ['Hent rigtige tal', 'Kalder Statistikbankens POST /v1/data direkte for tidsserier og tabeller.'],
          ],
          code: mcpUrl,
          tools: ['dst_search_tables', 'dst_table_info', 'dst_query_data'],
        },
        kalender: {
          badge: 'Hostet · Dansk kalender',
          title: 'Helligdage & ugenummer',
          sub: 'Officielle danske helligdage, dagens ISO-ugenummer (uge X) og skoleferier.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Tjek uge & helligdage', 'Spørg: "Hvilken uge er det nu, og hvornår er næste helligdag i Danmark?"'],
            ['Skoleferier', 'Inkluderer Vinterferie (uge 7/8) og Efterårsferie (uge 42).'],
          ],
          code: mcpUrl,
          tools: ['dk_holidays'],
        },
        valuta: {
          badge: 'Hostet · ECB-kurser',
          title: 'Valuta (DKK-omregner)',
          sub: 'Live kurser fra Den Europæiske Centralbank for DKK, EUR, USD, SEK, NOK, GBP m.fl.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Omregn med det samme', 'Spørg: "Hvad er 249 EUR i danske kroner i dag?"'],
            ['Opdateres dagligt', 'Direkte fra ECB’s referencekurser, ingen API-nøgle.'],
          ],
          code: mcpUrl,
          tools: ['dk_currency_convert'],
        },
        guloggratis: {
          badge: 'Hostet · Ingen login',
          title: 'GulogGratis.dk',
          sub: 'Søg danske brugtannoncer og læs fulde annoncedetaljer.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Søg i hele Danmark', 'Spørg: "Find en brugt trailer på GulogGratis i Jylland."'],
            ['Kombinér med DBA', 'Brug sammen med DBA.dk for fuldt overblik over brugtmarkedet.'],
          ],
          code: mcpUrl,
          tools: ['gg_search', 'gg_get_listing'],
        },
        hav: {
          badge: 'Hostet · Vandtemperatur & bølger',
          title: 'Hav & vinterbadning',
          sub: 'Live havtemperatur og bølgehøjde ved populære danske badestrande og havnebade.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Tjek dit badested', 'Spørg: "Hvor varmt er vandet ved Amager Strand eller Aarhus Havnebad i dag?"'],
            ['Kendte badesteder indbygget', 'Kender Amager Strand, Islands Brygge, Bellevue, Aarhus Havnebad, Skagen, Klitmøller m.fl.'],
          ],
          code: mcpUrl,
          tools: ['dk_sea_temp'],
        },
        luft: {
          badge: 'Hostet · Pollen, AQI & dagslys',
          title: 'Luft, pollen & dagslys',
          sub: 'Birke-, græs- og ellepollen, europæisk luftkvalitet (AQI) og dagslængde.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Tjek pollen & luft', 'Spørg: "Hvordan er birkepollen og luftkvaliteten i København i dag?"'],
            ['Inkl. dagslys', 'Viser solopgang, solnedgang og samlet dagslængde.'],
          ],
          code: mcpUrl,
          tools: ['dk_pollen_aqi'],
        },
        bolig: {
          badge: 'Hostet · Boligsiden, BBR, Lejebolig & Realkredit',
          title: 'Boliger, realkreditrenter & lejeboliger',
          sub: 'Søg danske boliger og byggegrunde til salg, slå BBR-data og tidligere handler op, tjek huslejemedian pr. postnummer, og hent live realkreditrenter (Fastforrentet, F-kort, F3, F5) med estimeret månedlig ydelse.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Tjek pris & BBR', 'Spørg: "Find ejerlejligheder i 2100 under 5 mio. kr. og slå BBR og tidligere handler op."'],
            ['Sammenlign køb vs. leje', 'Spørg: "Hvad koster 4 mio. kr. om måneden med dagens realkreditrenter sammenlignet med huslejemedianen i 2100?"'],
          ],
          code: mcpUrl,
          tools: ['bolig_search', 'bolig_bbr', 'bolig_rentals', 'bolig_mortgage_rates'],
        },
        bil: {
          badge: 'Hostet · Motorregister (DMR)',
          title: 'Nummerplade (Motorregister)',
          sub: 'Slå enhver dansk bil op via nummerplade: specifikationer, trækvægt, fuld syns- & km-historik, forsikring og restgæld.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Tjek før du køber', 'Spørg: "Slå nummerpladen AB12345 op — tjek syn, km-historik, trækvægt og restgæld."'],
            ['Komplet synshistorik', 'Viser periodiske syn, synssteder, fejl og kilometertal over tid.'],
          ],
          code: mcpUrl,
          tools: ['bil_lookup'],
        },
        tilbud: {
          badge: 'Hostet · eTilbudsavis',
          title: 'Tilbudsaviser',
          sub: 'Søg live ugetilbud på tværs af Netto, Føtex, Bilka, REMA 1000, Lidl, Meny, SuperBrugsen, Kvickly & jem & fix.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Find ugens billigste tilbud', 'Spørg: "Hvor er kaffe og smør billigst på tilbud i København i denne uge?"'],
            ['Se aktive tilbudsaviser', 'Lister alle igangværende ugeaviser nær din by.'],
          ],
          code: mcpUrl,
          tools: ['tilbud_search', 'tilbud_catalogs'],
        },
        love: {
          badge: 'Hostet · Retsinformation.dk',
          title: 'Danske Love (Retsinformation)',
          sub: 'Søg i officiel dansk lovgivning og læs præcise lovparagraffer (§) direkte fra Retsinformation.dk XML.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Slå enhver dansk lov op', 'Spørg: "Hvad siger Lejeloven om depositum og fraflytning?"'],
            ['Præcis lovtekst', 'Læser rigtige §-paragraffer og linker direkte til Retsinformation.dk.'],
          ],
          code: mcpUrl,
          tools: ['love_search', 'love_read'],
        },
        svoemmehal: {
          badge: 'Hostet · 104+ haller & live SvømKBH',
          title: 'Danske svømmehaller',
          sub: 'Find 104+ offentlige svømmehaller i hele Danmark efter by, region eller facilitet (50m, varmtvandsbassin, familie, sauna, udspring) med live SvømKBH-åbningstider.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Filtrér på faciliteter', 'Spørg: "Find en svømmehal med varmtvandsbassin og sauna i København eller Aarhus."'],
            ['Tjek åbningstider og priser', 'Spørg: "Hvornår har Valby Vandkulturhus og Øbro-Hallen åbent i dag?"'],
          ],
          code: mcpUrl,
          tools: ['svoemmehal_search', 'svoemmehal_info'],
        },
        priser: {
          badge: 'Hostet · Prisjagt · Komplett · Elgiganten · Power · Teleselskaber',
          title: 'Danske Priser (Elektronik, detail & mobil med abonnement)',
          sub: 'Sammenlign live priser i DKK og lagerstatus på tværs af Prisjagt.dk (100+ danske butikker inkl. Proshop, CompuMail, Føniks & CDON), Komplett.dk (officielt UCP-katalog), Elgiganten.dk, Power.dk samt live mindstepriser hos Call me, Norlys, Telenor, YouSee, 3, CBB, Telmore og OiSTER.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Sammenlign butikker i ét opslag', 'Spørg: "Find de bedste danske priser på en RTX 5060 gaming-laptop på Prisjagt, Komplett, Elgiganten og Power."'],
            ['Sammenlign mobil med abonnement', 'Kalder priser_mobil og sammenligner live mobilpris, abonnement, binding og mindstepris på tværs af 8 danske teleselskaber op mod kontantkøb uden abonnement.'],
          ],
          code: mcpUrl,
          tools: ['priser_search', 'priser_offers', 'priser_product', 'priser_mobil'],
        },
        cvr: {
          badge: 'Hostet · Erhvervsstyrelsen',
          title: 'Dansk CVR-register',
          sub: 'Tjek danske virksomheder, ejere, ledelse, status og reklamebeskyttelse.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Søg på navn eller CVR', 'Spørg: "Tjek CVR på håndværkeren før jeg bestiller."'],
            ['Respekterer CVR-loven', 'Markerer altid reklamebeskyttelse og konkursstatus.'],
          ],
          code: mcpUrl,
          tools: ['cvr_lookup', 'cvr_search'],
        },
        adresser: {
          badge: 'Hostet · Klimadatastyrelsen',
          title: 'Adressevælger (DAR)',
          sub: 'Officiel afløser for DAWA med fonetisk søgning og WGS84-koordinater.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Fonetisk søgning', 'Håndterer slåfejl som "rentemestervej 8 2400".'],
            ['DAR UUID + WGS84', 'Konverterer automatisk EPSG:25832 til WGS84 bredde/længde.'],
          ],
          code: mcpUrl,
          tools: ['dk_address_search', 'dk_address_details'],
        },
        vejr: {
          badge: 'Hostet · DMI Harmonie',
          title: 'Dansk vejr (DMI)',
          sub: 'Aktuelt vejr og 3–7 dages prognose fra DMI Harmonie i m/s og °C.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Enhver dansk lokation', 'Slår automatisk danske adresser op via Adressevælger.'],
            ['Spørg naturligt', 'Prøv: "Skal børnene have regntøj med i Aarhus i morgen?"'],
          ],
          code: mcpUrl,
          tools: ['dk_weather'],
        },
        udinaturen: {
          badge: 'Hostet · GeoFA / Udinaturen',
          title: 'Udinaturen & danske shelters',
          sub: 'Søg 1.850+ danske shelters, 1.130+ bålpladser, 560+ teltpladser, 540+ badestrande, 144 Blå Flag-strande, naturlegepladser og kajaksteder via officiel GeoFA PostGIS.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Find shelters & strande', 'Spørg: "Find en shelter med bålplads i nærheden af Silkeborg eller Gribskov."'],
            ['Friluftsliv i nærheden', 'Slår enhver dansk by eller adresse op og sorterer efter afstand.'],
          ],
          code: mcpUrl,
          tools: ['udinaturen_search', 'udinaturen_nearby'],
        },
        arter: {
          badge: 'Hostet · Arter.dk & Svampeatlas (GBIF)',
          title: 'Danske dyr, fugle & svampe',
          sub: 'Hent seneste verificerede danske artsfund fra Arter.dk og Danmarks Svampeatlas via GBIF med indbyggede danske artsnavne.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Søg fund i nærheden', 'Spørg: "Er der fundet kantareller eller havørn nær Tisvilde Hegn for nylig?"'],
            ['Opslag på artsnavn', 'Slå danske og videnskabelige navne op for fugle, planter, insekter, pattedyr og svampe.'],
          ],
          code: mcpUrl,
          tools: ['arter_observations', 'arter_species'],
        },
        havne: {
          badge: 'Hostet · 392 danske havne',
          title: 'Danske havne & marinaer (Havneguide)',
          sub: 'Gennemse 392 danske lystbåde- og gæstehavne med vanddybde, koordinater, farvand og faciliteter (brændstof, el, slæbested, wi-fi, sauna).',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Filtrér på farvand & dybde', 'Spørg: "Find gæstehavne i Det Sydfynske Øhav med mindst 2,5 m dybde."'],
            ['Kombinér med hav & vejr', 'Kæd sammen med dk_sea_temp og dk_weather til weekendens sejltur.'],
          ],
          code: mcpUrl,
          tools: ['havne_search', 'havne_info'],
        },
        broer: {
          badge: 'Hostet · Storebælt, Øresund & færger',
          title: 'Broer & danske ø-færger',
          sub: 'Tjek live trafik- og vindvarsler på Storebæltsbroen og Øresundsbron samt driftslinks til 9 danske ø-færger (Molslinjen, Bornholmslinjen, Samsø, Ærø m.fl.).',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Tjek brostatus live', 'Spørg: "Er der vindvarsel eller kø på Storebæltsbroen eller Øresundsbron lige nu?"'],
            ['Hurtigt overblik til ø-færger', 'Viser relevante overfarter og statussider for Samsø, Bornholm, Fanø, Læsø, Ærø og Alslinjen.'],
          ],
          code: mcpUrl,
          tools: ['broer_status'],
        },
        findsmiley: {
          badge: 'Hostet · Fødevarestyrelsen',
          title: 'FindSmiley kontrolrapporter',
          sub: 'Slå officielle Fødevarestyrelsen-smileys, elite-status, seneste kontroldatoer og direkte kontrolrapport-links op for restauranter, caféer, bagere og supermarkeder.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Tjek før du booker bord', 'Spørg: "Tjek FindSmiley-rapporten for Noma eller en café på Nørrebro."'],
            ['Officielt dagligt datasæt', 'Streamer Fødevarestyrelsens officielle Smileydata.xml med direkte link til kontrolrapporter.'],
          ],
          code: mcpUrl,
          tools: ['smiley_search', 'smiley_lookup'],
        },
        domme: {
          badge: 'Hostet · Domsdatabasen',
          title: 'Danske domme (Domsdatabasen)',
          sub: 'Søg og læs offentliggjorte domme fra Højesteret, Østre & Vestre Landsret, Sø- og Handelsretten samt byretterne direkte fra Domsdatabasen.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Søg retspraksis', 'Spørg: "Find danske domme om depositum og fraflytning i Domsdatabasen."'],
            ['Læs resumé og afgørelse', 'Kombinér med Retsinformation (love_read) for både lovtekst og praksis.'],
          ],
          code: mcpUrl,
          tools: ['domme_search', 'domme_get'],
        },
        statstidende: {
          badge: 'Hostet · Officiel kundgørelse',
          title: 'Statstidende (konkurs & proklama)',
          sub: 'Læs seneste udgivelse og sektionsoversigt i Statstidende om konkursboer, proklama, tvangsopløsninger og officielle kundgørelser.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Tjek dagens udgivelse', 'Spørg: "Vis seneste udgivelse og sektioner i Statstidende."'],
            ['Kombinér med CVR', 'Brug sammen med cvr_lookup ved tjek af leverandører, håndværkere eller udlejere.'],
          ],
          code: mcpUrl,
          tools: ['statstidende_latest', 'statstidende_sections'],
        },
        energi: {
          badge: 'Hostet · Energinet & Forsyningstilsynet',
          title: 'El-nettarif & fjernvarmepriser',
          sub: 'Slå 24-timers el-nettariffer op (Nettarif C for Radius, Cerius, N1, Dinel, TREFOR m.fl.) og sammenlign ca. 380 danske fjernvarmeværker fra Forsyningstilsynet.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Se hele elprisen', 'Spørg: "Hvad er Radius’ nettarif time for time i dag, især i kogespidsen kl. 17–21?"'],
            ['Sammenlign fjernvarme', 'Spørg: "Sammenlign fjernvarmepriser i København (HOFOR), Aarhus og Odense."'],
          ],
          code: mcpUrl,
          tools: ['nettarif_lookup', 'fjernvarme_priser'],
        },
        medicin: {
          badge: 'Hostet · Min.Medicin.dk',
          title: 'Min.Medicin.dk (Dansk medicinopslag)',
          sub: 'Slå dansk recept- og håndkøbsmedicin op efter produktnavn eller indholdsstof: anvendelse, dosering, graviditet/amning og bivirkninger.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Slå et præparat op', 'Spørg: "Slå Panodil eller Ibuprofen op på Min.Medicin.dk — virkning og bivirkninger."'],
            ['Dansk patientinformation', 'Udelukkende til orientering direkte fra Min.Medicin.dk (spørg altid læge eller apotek).'],
          ],
          code: mcpUrl,
          tools: ['medicin_search', 'medicin_info'],
        },
        bibliotek: {
          badge: 'Hostet · DBC / Bibliotek.dk & eReolen',
          title: 'Bibliotek.dk & eReolen',
          sub: 'Søg danske folkebibliotekers bøger, e-bøger og lydbøger via DBC OpenSearch før du køber nyt.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Søg bøger & lydbøger', 'Spørg: "Find bøger og lydbøger af Tove Ditlevsen på Bibliotek.dk og eReolen."'],
            ['Tjek gratis udlån', 'Viser forfatter, udgivelsesår, format (bog/e-bog/lydbog) og direkte Bibliotek.dk-link.'],
          ],
          code: mcpUrl,
          tools: ['bibliotek_search'],
        },
        udbud: {
          badge: 'Hostet · EU TED (Danmark)',
          title: 'Offentlige udbud i Danmark',
          sub: 'Søg aktive danske offentlige udbud fra kommuner, regioner og staten direkte via EU’s officielle TED v3 API.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Find aktuelle udbud', 'Spørg: "Find aktive danske offentlige udbud inden for software eller byggeri."'],
            ['Frist & ordregiver', 'Viser ordregiver, offentliggørelsesdato, tilbudsfrist og direkte link til TED.'],
          ],
          code: mcpUrl,
          tools: ['udbud_search'],
        },
        auktioner: {
          badge: 'Hostet · Bruun Rasmussen',
          title: 'Bruun Rasmussen auktioner',
          sub: 'Søg aktuelle danske auktioner inden for design, møbler, kunst, sølv, ure og antikviteter med vurderinger og højeste bud.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Søg dansk design', 'Spørg: "Søg efter Hans J. Wegner eller Poul Henningsen på Bruun Rasmussen."'],
            ['Sammenlign med DBA', 'Hold auktionsvurderinger op mod brugtpriserne på DBA.dk.'],
          ],
          code: mcpUrl,
          tools: ['auktion_search'],
        },
        affald: {
          badge: 'Hostet · Miljøstyrelsen & OpenStreetMap',
          title: 'Affaldssortering & genbrugspladser',
          sub: 'Sortér hverdagens affald efter Danmarks 10 officielle affaldsfraktioner (piktogramsystemet) og find nærmeste genbrugsplads.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Sortér tvivlstilfælde', 'Spørg: "Hvor skal pizzabakker, stegepander eller mælkekartoner sorteres i Danmark?"'],
            ['Find genbrugsplads', 'Spørg: "Find nærmeste genbrugsplads ved Amager eller Aarhus."'],
          ],
          code: mcpUrl,
          tools: ['affald_sort', 'genbrugsplads_search'],
        },
        theta_public: {
          badge: 'Hostet · app.theta.dk Open API v1',
          title: 'Theta (Danske fællesskaber & begivenheder)',
          sub: 'Søg og udforsk offentlige danske grupper, lokale begivenheder, opslag og nyheder på foreningsdrevne Theta (app.theta.dk) helt uden login.',
          steps: [
            ['Forbind én gang', `Tilføj ${mcpUrl} til din AI-assistent.`],
            ['Find lokale grupper', 'Spørg: "Find offentlige Theta-grupper i nærheden af Aarhus eller om vinterbadning."'],
            ['Se kommende begivenheder', 'Spørg: "Hvilke offentlige begivenheder er der på Theta i denne uge?"'],
          ],
          code: mcpUrl,
          tools: ['theta_search', 'theta_groups', 'theta_get_post', 'theta_events'],
        },
        bank: {
          badge: 'Lokalt · Read-only PSD2',
          title: 'Bank (Enable Banking PSD2)',
          sub: 'Din assistent, din computer, din bank. Ingen betalingsværktøjer, ingen gemte transaktioner.',
          steps: [
            ['Installér lokalt', 'Kør 1-linjers installeren for at åbne opsætningen på 127.0.0.1:4317.'],
            ['Opret Enable Banking-app', 'Lav en gratis personlig app på enablebanking.com/cp/applications.'],
            ['Godkend med MitID', 'Nøgler krypteres med AES-256-GCM lokalt i din Nøglering.'],
          ],
          code: 'curl -fsSL https://dkmcp.dk/install.sh | sh',
          tools: ['bank_accounts', 'bank_balances', 'bank_transactions', 'bank_spending_summary'],
        },
        dba_local: {
          badge: 'Lokalt · Manuel godkendelse',
          title: 'DBA.dk sælgerpakke',
          sub: 'Gør en mappe fotos til en prissat dansk annonce og håndtér køberbeskeder.',
          steps: [
            ['Installér lokalt', 'Kør 1-linjers installeren eller "node dist/index.js setup --write".'],
            ['Log ind lokalt', 'Kør "node dist/index.js login dba".'],
            ['Godkend hver ændring', 'Kladder er private; udgivelse, redigering og svar vises altid først.'],
          ],
          code: 'node dist/index.js setup --write\nnode dist/index.js login dba',
          tools: ['dba_status', 'dba_login', 'dba_my_ads', 'dba_my_ad', 'dba_messages', 'dba_conversation', 'dba_draft_ad', 'dba_publish_ad', 'dba_edit_ad', 'dba_send_message', 'dba_ad_action'],
        },
        theta_local: {
          badge: 'Lokalt · Krypteret session',
          title: 'Theta Personlig (Feed, beskeder & opslag)',
          sub: 'Læs dit personlige Theta-feed, private grupper, direkte beskeder og notifikationer — samt forhåndsvist udgivelse af opslag, kommentarer, reaktioner og tilmeldinger.',
          steps: [
            ['Installér lokalt', 'Kør 1-linjers installeren eller "node dist/index.js setup --write".'],
            ['Log ind med 6-cifret kode', 'Kør "node dist/index.js login theta" (6-cifret e-mailkode eller adgangskode + 2FA).'],
            ['Godkend hver handling', 'Sessionsnøglen gemmes AES-256-GCM-krypteret lokalt; opslag, beskeder og tilmeldinger forhåndsvises altid først.'],
          ],
          code: 'node dist/index.js login theta',
          tools: ['theta_feed', 'theta_messages', 'theta_notifications', 'theta_post', 'theta_send_message', 'theta_rsvp'],
        },
        oase: {
          badge: 'Lokalt · E2E AES-256-GCM',
          title: 'Oase (Krypterede fællesskabsrum)',
          sub: 'Læs og dekryptér gruppechat, svar-tråde, opslag og vedhæftede medier i dine Oase-fællesskaber — med forhåndsvist afsendelse af beskeder og opslag.',
          steps: [
            ['Log ind med Promise én gang', 'Kør "node dist/index.js login oase" til engangs-login i browseren.'],
            ['Deltag via invitationslink', 'Indsæt et invitationslink fra Oase-appen med oase_join (med DK_ENABLE_WRITE=1).'],
            ['Krypteret hos dig', 'Refresh-tokens gemmes AES-256-GCM-krypteret lokalt; alle beskeder & opslag krypteres med oasens nøgle.'],
          ],
          code: 'node dist/index.js login oase',
          tools: ['oase_list', 'oase_read_messages', 'oase_read_posts', 'oase_read_media', 'oase_join', 'oase_send_message', 'oase_send_post', 'oase_react', 'oase_manage_item'],
        },
        aula: {
          badge: 'Lokalt · MitID',
          title: 'Aula (Skole & dagtilbud)',
          sub: 'Dagens overblik, samlede ugeplaner (EasyIQ, Meebook, Min Uddannelse), kalender og invitationer.',
          steps: [
            ['Log ind med MitID én gang', 'Kør "AULA_MITID_USERNAME=<id> node dist/index.js login aula" og scan QR.'],
            ['Automatisk fornyelse', 'Tokens gemmes AES-256-GCM-krypteret i din Nøglering.'],
            ['Spørg på barnets navn', 'Prøv: "Hvad skal børnene huske i skolen i morgen?"'],
          ],
          code: 'AULA_MITID_USERNAME=<dit-mitid-id> node dist/index.js login aula',
          tools: ['aula_status', 'aula_today', 'aula_weekplan', 'aula_calendar', 'aula_invitations', 'aula_messages', 'aula_posts', 'aula_gallery', 'aula_presence', 'aula_download', 'aula_report_sick', 'aula_set_pickup', 'aula_mark_read', 'aula_answer_invitation'],
        },
        holdsport: {
          badge: 'Lokalt · Sportsklubber',
          title: 'Holdsport',
          sub: 'Kommende træning, kampe, til-/afmelding, beskeder og holdchat.',
          steps: [
            ['Tilføj lokale loginoplysninger', 'Sæt HOLDSPORT_USER og HOLDSPORT_PASSWORD i din MCP-klients env.'],
            ['Dansk navnegenkendelse', 'Forstår æ/ø/å og præfikser som "U12 Aarhus".'],
            ['Markerer aldrig som læst', 'Læser beskeder uden at ændre ulæst-status.'],
          ],
          code: 'HOLDSPORT_USER=dig@eksempel.dk HOLDSPORT_PASSWORD=... node dist/index.js status',
          tools: ['holdsport_status', 'holdsport_overview', 'holdsport_activities', 'holdsport_messages', 'holdsport_join', 'holdsport_decline'],
        },
        nemlig: {
          badge: 'Lokalt · Du betaler selv',
          title: 'Nemlig.com dagligvarer',
          sub: 'Søg varer (med økologifilter) og fyld kurven. Gennemfører aldrig en ordre.',
          steps: [
            ['Tilføj lokale loginoplysninger', 'Sæt NEMLIG_USERNAME og NEMLIG_PASSWORD i din MCP-klients env.'],
            ['Planlæg & fyld kurv', 'Bed din assistent tilføje aftensmadens varer (gerne Øko).'],
            ['Du godkender betaling', 'Gennemgå og betal selv på nemlig.com eller i appen.'],
          ],
          code: 'NEMLIG_USERNAME=dig@eksempel.dk NEMLIG_PASSWORD=... node dist/index.js status',
          tools: ['nemlig_search', 'nemlig_basket', 'nemlig_add', 'nemlig_set_quantity', 'nemlig_clear'],
        },
        tradera: {
          badge: 'Lokalt · Gratis REST API v4-nøgle',
          title: 'Tradera.com (Nordiske auktioner & salgspriser)',
          sub: 'Søg aktive auktioner og Køb Nu-annoncer på Tradera, læs detaljer og tjek faktiske solgte priser (p25/median/p75) — automatisk omregnet fra SEK til DKK.',
          steps: [
            ['Hent gratis API-nøgle', 'Opret en developer-app på api.tradera.com for at få TRADERA_APP_ID og TRADERA_APP_KEY.'],
            ['Tilføj til lokal env', 'Indsæt begge nøgler i mcpServers.dk.env — Tradera indlæses automatisk når nøglen er sat.'],
            ['Skrivebeskyttet i DKK', 'Alle SEK-priser omregnes med live ECB-kurs; byder aldrig automatisk på auktioner.'],
          ],
          code: 'TRADERA_APP_ID=1234 TRADERA_APP_KEY=... node dist/index.js tradera-test "Royal Copenhagen"',
          tools: ['tradera_search', 'tradera_get_listing', 'tradera_sold_prices', 'tradera_categories'],
        },
        facebook: {
          badge: 'Lokalt · Tilvalgs-browser (Beta)',
          title: 'Facebook Marketplace (100 % lokal browser)',
          sub: 'Opslagstilstand søger annoncer og detaljer i Danmark helt uden Facebook-login. Valgfri Fuld tilstand tilføjer egne annoncer, kladder i synlig browser og ren Marketplace-indbakke.',
          steps: [
            ['Slå til lokalt', 'Sæt DK_ENABLE_FACEBOOK=1 (eller vælg facebook i dk-mcp ui). Hostes aldrig på dkmcp.dk.'],
            ['Opslag uden login', 'Søg danske byer og læs annoncetekst og billeder via din egen lokale Chromium-browser.'],
            ['Valgfri Fuld tilstand', 'Kør "node dist/index.js login facebook" for egne annoncer, kladder (stopper før Udgiv) og Marketplace-beskeder (private chats udelukkes).'],
          ],
          code: 'node dist/index.js fb-test ladcykel --city copenhagen --logged-out',
          tools: ['fb_marketplace_search', 'fb_marketplace_get_listing', 'fb_marketplace_my_ads', 'fb_marketplace_messages', 'fb_marketplace_thread', 'fb_marketplace_status', 'fb_marketplace_draft_ad', 'fb_marketplace_mark_sold', 'fb_marketplace_reply'],
        },
      },
      workflows: [
        {
          key: 'home_check',
          scope: 'hosted',
          category: 'home',
          promptName: 'home_check',
          skillSlug: 'boligtjek',
          badge: 'Hostet MCP-prompt · /home_check',
          title: 'Boligtjek før køb',
          shortDesc: 'BBR & asbesttag, tidligere handler mod DST-prisindeks, lokal leje/m² og månedlig ydelse.',
          chain: 'bolig_bbr → bolig_search → dst → bolig_rentals → bolig_mortgage_rates',
          sub: 'Gør enhver dansk boligannonce eller adresse til en skarp 1-sides køberanalyse baseret på BBR, Danmarks Statistik, lokal leje/m² og live realkreditrenter.',
          steps: [
            ['BBR, salgshistorik & naboer', 'Tjekker tag/asbest, energimærke, tinglyste handler, kommuneskat og aktive annoncer i samme postnummer.'],
            ['Flip eller markedsstigning?', 'Henter officielle prisindeks fra Danmarks Statistik for at måle udbudsprisen mod markedet.'],
            ['Månedlig ydelse vs. leje', 'Beregner brutto/netto realkredit + ejerudgift op mod lokal median kr./m² husleje.'],
          ],
          examplePrompt: 'Lav et fuldt Boligtjek på Händelsvej 18, 0. th, 2450 København SV.',
          tools: ['bolig_bbr', 'bolig_search', 'dst_search_tables', 'dst_query_data', 'bolig_rentals', 'bolig_mortgage_rates', 'love_search'],
        },
        {
          key: 'used_car_check',
          scope: 'hosted',
          category: 'shop',
          promptName: 'used_car_check',
          skillSlug: 'biltjek',
          badge: 'Hostet MCP-prompt · /used_car_check',
          title: 'Biltjek før brugtkøb',
          shortDesc: 'Motorregister syn & km-historik, restgæld, forsikring, DBA-prisniveau og klar vurdering.',
          chain: 'dba_get_listing → bil_lookup → dba_price_check',
          sub: 'Indsæt en nummerplade eller DBA/GulogGratis-annonce og tjek synshistorik, km-fusk, pant/restgæld, trækvægt og fair markedspris.',
          steps: [
            ['Læs annonce & nummerplade', 'Udtrækker model, årgang, oplyste km og nummerplade fra DBA eller GulogGratis.'],
            ['Officielt Motorregister (DMR)', 'Tjekker periodiske syn, fejl, km-udvikling, anhængervægt, forsikring og restgæld.'],
            ['Køb / forhandl / gå videre', 'Sammenligner udbudsprisen med DBA’s p25–median–p75 prisspænd.'],
          ],
          examplePrompt: 'Lav et Biltjek på nummerpladen AB12345 og sammenlign prisen med tilsvarende biler på DBA.',
          tools: ['bil_lookup', 'dba_get_listing', 'dba_price_check', 'gg_search'],
        },
        {
          key: 'company_check',
          scope: 'hosted',
          category: 'civic',
          promptName: 'company_check',
          skillSlug: 'virksomhedstjek',
          badge: 'Hostet MCP-prompt · /company_check',
          title: 'Virksomheds- & håndværkertjek',
          shortDesc: 'Tjek enhver dansk virksomhed, håndværker eller webshop via CVR, ejere og adresse.',
          chain: 'cvr_search → cvr_lookup → dk_address_search',
          sub: 'Hurtigt faktatjek før du bestiller håndværker, underskriver lejekontrakt eller forudbetaler i en ukendt dansk webshop.',
          steps: [
            ['CVR-opslag', 'Henter status (normal vs. konkurs/tvangsopløsning), alder, selskabsform, ansatte, direktion og ejere.'],
            ['Adressetjek & c/o-mønstre', 'Verificerer adressen og tjekker om mange urelaterede selskaber deler samme adresse.'],
            ['Røde flag på 10 sekunder', 'Fremhæver nystiftede selskaber uden ansatte, branchematch og reklamebeskyttelse.'],
          ],
          examplePrompt: 'Lav et Virksomhedstjek på CVR 24256790 og gennemgå status, ejere og evt. røde flag.',
          tools: ['cvr_search', 'cvr_lookup', 'dk_address_search'],
        },
        {
          key: 'tenant_rights_check',
          scope: 'hosted',
          category: 'home',
          promptName: 'tenant_rights_check',
          skillSlug: 'lejertjek',
          badge: 'Hostet MCP-prompt · /tenant_rights_check',
          title: 'Lejer- & depositumstjek',
          shortDesc: 'Præcise §-henvisninger i Lejeloven, BBR-byggeår, lokal leje/m² og udlejers CVR.',
          chain: 'love_search → love_read → bolig_bbr → bolig_rentals → cvr',
          sub: 'Få styr på depositum, fraflytningskrav eller huslejestigning med direkte paragraffer fra Retsinformation og lokal lejestatistik.',
          steps: [
            ['Direkte lovtekst i Lejeloven', 'Læser relevante §-paragraffer og frister (fx 14-dages fristen ved fraflytning) direkte fra Retsinformation.'],
            ['BBR & lokal leje pr. m²', 'Tjekker byggeår (før/efter 1991) og sammenligner din husleje med postnummerets median kr./m².'],
            ['Tjek udlejer i CVR', 'Slår udlejningsselskabet op i CVR og ridser næste skridt op (Huslejenævnet).'],
          ],
          examplePrompt: 'Lav et Lejertjek: min udlejer vil beholde mit depositum efter 3 uger til maling i 2450 København SV.',
          tools: ['love_search', 'love_read', 'bolig_bbr', 'bolig_rentals', 'cvr_lookup'],
        },
        {
          key: 'grocery_deal_hunt',
          scope: 'hosted',
          category: 'shop',
          promptName: 'grocery_deal_hunt',
          skillSlug: 'indkoebstjek',
          badge: 'Hostet MCP-prompt · /grocery_deal_hunt',
          title: 'Indkøbs- & tilbudsoptimering',
          shortDesc: 'Sammenlign ugens tilbudsaviser i Netto, Føtex, Bilka, Lidl, Meny & live REMA 1000.',
          chain: 'dk_address_search → tilbud_search → rema_search',
          sub: 'Gør ugens indkøbsliste til den billigste 1–2 butikkers rute tæt på dit postnummer eller kvarter.',
          steps: [
            ['Søg alle tilbudsaviser', 'Gennemsøger eTilbudsavis på tværs af Netto, Føtex, Bilka, Lidl, Meny, SuperBrugsen & Kvickly.'],
            ['Tjek REMA 1000 live', 'Sammenligner med REMA 1000’s aktuelle priser, kilopriser og økologi-mærkning.'],
            ['Praktisk indkøbsrute', 'Leverer vare-for-vare tabel med gyldighedsdatoer og anslået total i DKK.'],
          ],
          examplePrompt: 'Hvor er kaffe, smør, hakket oksekød og øko-havregryn billigst tæt på 2300 Islands Brygge i denne uge?',
          tools: ['dk_address_search', 'tilbud_search', 'tilbud_catalogs', 'rema_search'],
        },
        {
          key: 'smart_power_plan',
          scope: 'hosted',
          category: 'home',
          promptName: 'smart_power_plan',
          skillSlug: 'elplan',
          badge: 'Hostet MCP-prompt · /smart_power_plan',
          title: 'Elplan til elbil & opvasker',
          shortDesc: 'Kombinér billigste kr./kWh og grønneste CO₂-timer i DK1/DK2 med DMI-vejr.',
          chain: 'elpriser_today → elpriser_cheapest → elpriser_greenest → dk_weather',
          sub: 'Planlægger elbil-ladning, opvasker og vaskemaskine efter live Energinet-spotpriser, CO₂-prognose og vind/sol.',
          steps: [
            ['Spotpriser & billigste blokke', 'Finder de billigste sammenhængende timer (fx 2t opvasker og 4–6t elbil) i DK1 eller DK2.'],
            ['Grønneste CO₂-timer', 'Viser timerne med lavest g CO₂/kWh og finder det bedste overlap mellem pris og klima.'],
            ['Undgå kogespidsen', 'Markerer de dyre 17:00–21:00 timer i dansk tid.'],
          ],
          examplePrompt: 'Lav en Elplan for DK2 i aften: 4 timers elbil-ladning + 2 timers opvasker, både billigt og grønt.',
          tools: ['elpriser_today', 'elpriser_cheapest', 'elpriser_greenest', 'dk_weather'],
        },
        {
          key: 'weekend_denmark',
          scope: 'hosted',
          category: 'nature',
          promptName: 'weekend_denmark',
          skillSlug: 'weekend-dk',
          badge: 'Hostet MCP-prompt · /weekend_denmark',
          title: 'Weekend i Danmark',
          shortDesc: 'Helligdage/uge, DMI-vejr, pollen/dagslys, badevand og åbne svømmehaller.',
          chain: 'dk_holidays → dk_weather → dk_pollen_aqi → dk_sea_temp → svoemmehal',
          sub: 'Ét samlet overblik til regntøj, vinterbadning/strand og varme indendørs svømmehaller med live åbningstider.',
          steps: [
            ['Vejr, vind & pollen', 'Samler DMI Harmonie-udsigt, solopgang/solnedgang, UV og pollental.'],
            ['Strand & vinterbadning', 'Tjekker vandtemperatur og bølgehøjde ved nærmeste danske badested.'],
            ['Svømmehal som plan B', 'Finder lokale svømmehaller med varmtvandsbassin/sauna og live SvømKBH-tider.'],
          ],
          examplePrompt: 'Planlæg Weekend i Danmark i København: vejr, Amager Strand vandtemperatur, pollen og åbne svømmehaller.',
          tools: ['dk_holidays', 'dk_weather', 'dk_pollen_aqi', 'dk_sea_temp', 'svoemmehal_search', 'svoemmehal_info'],
        },
        {
          key: 'secondhand_bargain',
          scope: 'hosted',
          category: 'shop',
          promptName: 'secondhand_bargain',
          skillSlug: 'brugtfund',
          badge: 'Hostet MCP-prompt · /secondhand_bargain',
          title: 'Brugtfund (DBA + GulogGratis)',
          shortDesc: 'Søg på tværs af DBA & GulogGratis målt mod fair markedspris (p25–median–p75).',
          chain: 'dba_price_check → dba_search → gg_search → bil_lookup',
          sub: 'Finder de skarpeste brugt-tilbud på tværs af begge store danske markedspladser og foreslår et realistisk bud.',
          steps: [
            ['Fair markedspris', 'Beregner p25, median og p75 udbudspriser for præcis den model, du søger.'],
            ['Begge markedspladser', 'Søger på både DBA.dk og GulogGratis.dk og gennemgår de bedste annoncer.'],
            ['Automatisk DMR-tjek', 'Slår automatisk nummerpladen op hvis et køretøj eller en trailer viser pladen.'],
          ],
          examplePrompt: 'Find det bedste brugte Christiania-ladcykel tilbud på tværs af DBA og GulogGratis i København.',
          tools: ['dba_price_check', 'dba_search', 'dba_get_listing', 'gg_search', 'gg_get_listing', 'bil_lookup'],
        },
        {
          key: 'danish_morning_brief',
          scope: 'hosted',
          category: 'everyday',
          promptName: 'danish_morning_brief',
          skillSlug: 'morgenbrief',
          badge: 'Hostet MCP-prompt · /danish_morning_brief',
          title: 'Dansk morgenbrief',
          shortDesc: '20-sekunders morgenkort: ugenummer, DMI-regn/vind, billigste strøm, dagslys & DR.',
          chain: 'dk_holidays → dk_weather → elpriser → dk_pollen_aqi → dk_news',
          sub: 'Et roligt, letlæseligt morgenoverblik på tværs af de fem vigtigste danske hverdagssignaler.',
          steps: [
            ['Kalender & cykelvejr', 'ISO-ugenummer, næste helligdag og regn/vind-tjek fra DMI Harmonie.'],
            ['Strøm & dagslys', 'Dagens billigste 2-timers elvindue, solopgang/solnedgang og pollenvarsel.'],
            ['DR-overskrifter', 'Fem korte 1-linjes overskrifter direkte fra DR Nyheder.'],
          ],
          examplePrompt: 'Giv mig mit danske Morgenbrief for København (DK2).',
          tools: ['dk_holidays', 'dk_weather', 'elpriser_today', 'elpriser_cheapest', 'dk_pollen_aqi', 'dk_news'],
        },
        {
          key: 'law_and_policy_brief',
          scope: 'hosted',
          category: 'civic',
          promptName: 'law_and_policy_brief',
          skillSlug: 'lovtjek',
          badge: 'Hostet MCP-prompt · /law_and_policy_brief',
          title: 'Lov-, doms- & Folketingstjek',
          shortDesc: 'Gældende §-lovtekst fra Retsinformation kombineret med Domsdatabasen og nye lovforslag.',
          chain: 'love_search → love_read → domme_search → ft_search_cases → dst',
          sub: 'Adskiller skarpt hvad dansk lov siger i dag, hvordan domstolene fortolker den, og hvilke nye lovforslag Folketinget behandler.',
          steps: [
            ['Gældende lovtekst (§)', 'Finder den relevante lovbekendtgørelse/bekendtgørelse og citerer præcise paragraffer fra Retsinformation.'],
            ['Retspraksis & nye lovforslag', 'Tjekker offentliggjorte domme i Domsdatabasen og aktuelle lovforslag (L) i Folketinget.'],
            ['Officiel statistik', 'Finder relevante tabeller hos Danmarks Statistik når tal underbygger emnet.'],
          ],
          examplePrompt: 'Lav et Lovtjek om asbest i bygninger og tjek om der er nye lovforslag i Folketinget.',
          tools: ['love_search', 'love_read', 'domme_search', 'ft_search_cases', 'dst_search_tables'],
        },
        {
          key: 'shelter_trip',
          scope: 'hosted',
          category: 'nature',
          promptName: 'shelter_trip',
          skillSlug: 'sheltertur',
          badge: 'Hostet MCP-prompt · /shelter_trip',
          title: 'Shelter- & naturtur',
          shortDesc: 'GeoFA-shelters & bålpladser, DMI-regn/vind, dagslys, artsfund/svampe & havtemperatur.',
          chain: 'udinaturen_nearby → dk_weather → dk_pollen_aqi → arter_observations → dk_sea_temp',
          sub: 'Planlægger en dansk shelter-, bål- eller naturweekend med koordinater, pakkeliste og seneste fund af dyr og svampe i nærheden.',
          steps: [
            ['Find shelters & bålpladser', 'Søger blandt 1.850+ officielle GeoFA-shelters, bålpladser, teltpladser og Blå Flag-strande i området.'],
            ['Vejr, vind & dagslys', 'Tjekker DMI Harmonie for regn og vind, solopgang/solnedgang og pollen, så pakkelisten sidder i skabet.'],
            ['Lokale dyr & svampe', 'Henter seneste fund fra Arter.dk og Danmarks Svampeatlas samt badevandstemperatur ved kysten.'],
          ],
          examplePrompt: 'Planlæg en Sheltertur ved Silkeborg i weekenden: shelter med bålplads, DMI-vejr og seneste svampe-/artsfund.',
          tools: ['udinaturen_nearby', 'udinaturen_search', 'dk_weather', 'dk_pollen_aqi', 'arter_observations', 'dk_sea_temp'],
        },
        {
          key: 'restaurant_check',
          scope: 'hosted',
          category: 'everyday',
          promptName: 'restaurant_check',
          skillSlug: 'restauranttjek',
          badge: 'Hostet MCP-prompt · /restaurant_check',
          title: 'Restaurant- & smileytjek',
          shortDesc: 'Officiel Fødevarestyrelsen FindSmiley-historik kombineret med CVR-ejerskab og status.',
          chain: 'smiley_search → smiley_lookup → cvr_search → cvr_lookup',
          sub: 'Tjekker officielle kontrol-smileys, anmærkninger, elite-status og virksomhedens historik før du booker bord eller catering.',
          steps: [
            ['FindSmiley-historik', 'Henter seneste smiley, kontroldatoer, elite-status og link til Fødevarestyrelsens kontrolrapport.'],
            ['Virksomheds- & ejertjek', 'Slår selskabet op i CVR for at fange konkurser, helt nye ApS’er eller hyppige ejerskift.'],
            ['Klar anbefaling', 'Samler hygiejnehistorik og selskabsstatus overskueligt (med kildeangivelse til Fødevarestyrelsen).'],
          ],
          examplePrompt: 'Lav et Restauranttjek på en restaurant i København: tjek FindSmiley-historik og CVR-status.',
          tools: ['smiley_search', 'smiley_lookup', 'cvr_search', 'cvr_lookup'],
        },
        {
          key: 'sail_harbour_plan',
          scope: 'hosted',
          category: 'nature',
          promptName: 'sail_harbour_plan',
          skillSlug: 'sejltur',
          badge: 'Hostet MCP-prompt · /sail_harbour_plan',
          title: 'Sejl- & ø-tur (Sejltur)',
          shortDesc: 'Gæstehavne efter dybde & faciliteter, DMI-vind, bølgehøjde, broer & ø-færger.',
          chain: 'havne_search → havne_info → dk_weather → dk_sea_temp → broer_status',
          sub: 'Planlægger weekendens sejlads eller ø-tur i Danmark med havnedybder, bølger, vindprognose og live bro-/færgestatus.',
          steps: [
            ['Match havne til dybgang', 'Filtrerer 392 danske havne efter farvand, mindstedybde og faciliteter (el, brændstof, slæbested, wi-fi).'],
            ['Vind, bølger & vandtemperatur', 'Tjekker DMI Harmonie-vind (m/s) og bølgehøjde langs ruten.'],
            ['Broer & ø-færger', 'Tjekker live vindvarsler på Storebælt/Øresund og ø-færger til gæster eller afhentning.'],
          ],
          examplePrompt: 'Planlæg en Sejltur i Det Sydfynske Øhav: gæstehavne med mindst 2,2 m dybde, vindudsigt, bølger og brostatus.',
          tools: ['havne_search', 'havne_info', 'dk_weather', 'dk_sea_temp', 'broer_status'],
        },
        {
          key: 'tender_radar',
          scope: 'hosted',
          category: 'civic',
          promptName: 'tender_radar',
          skillSlug: 'udbudstjek',
          badge: 'Hostet MCP-prompt · /tender_radar',
          title: 'Offentlige udbud & radar (Udbudstjek)',
          shortDesc: 'Aktive danske udbud via EU TED koblet med ordregivers CVR & Statstidende.',
          chain: 'udbud_search → cvr_search → statstidende_latest',
          sub: 'Scanner aktuelle danske offentlige udbud fra kommuner, regioner og stat og beriger ordregivere eller partnere med CVR og Statstidende.',
          steps: [
            ['Find aktive danske udbud', 'Søger direkte i EU TED v3 efter åbne danske udbud inden for din branche eller nøgleord.'],
            ['Frister & ordregiver', 'Fremhæver tilbudsfrist, ordregivende myndighed og direkte link til TED-bekendtgørelsen.'],
            ['Partner- & kundgørelsestjek', 'Verificerer samarbejdspartnere i CVR og tjekker Statstidende for relevante kundgørelser.'],
          ],
          examplePrompt: 'Lav et Udbudstjek efter aktive danske offentlige udbud inden for cloud-software eller IT-rådgivning.',
          tools: ['udbud_search', 'cvr_search', 'cvr_lookup', 'statstidende_latest'],
        },
        {
          key: 'everyday_dk_helper',
          scope: 'hosted',
          category: 'everyday',
          promptName: 'everyday_dk_helper',
          skillSlug: 'hverdagstjek',
          badge: 'Hostet MCP-prompt · /everyday_dk_helper',
          title: 'Hverdags-Danmark (Hverdagstjek)',
          shortDesc: 'Affaldssortering & genbrugsplads, medicinopslag, biblioteksbøger & el-nettarif/fjernvarme.',
          chain: 'affald_sort → genbrugsplads_search → medicin_search → bibliotek_search → nettarif_lookup',
          sub: 'Ét samlet flow til de danske hverdagsspørgsmål derhjemme: affald, medicin, gratis boglån og den fulde energipris.',
          steps: [
            ['Affald & genbrugsplads', 'Matcher ting til Danmarks 10 officielle affaldsfraktioner og finder nærmeste genbrugsplads.'],
            ['Medicin & bibliotek', 'Slår præparater op på Min.Medicin.dk og tjekker Bibliotek.dk/eReolen før du køber bøger.'],
            ['Nettarif & fjernvarme', 'Viser dit netselskabs 24-timers nettarif (inkl. 17–21 spids) og fjernvarmepriser.'],
          ],
          examplePrompt: 'Hverdagstjek: hvor skal fedtede pizzabakker sorteres, nærmeste genbrugsplads i Valby, og Radius’ nettarif i dag?',
          tools: ['affald_sort', 'genbrugsplads_search', 'medicin_search', 'medicin_info', 'bibliotek_search', 'nettarif_lookup', 'fjernvarme_priser'],
        },
        {
          key: 'smart_buy_check',
          scope: 'hosted',
          category: 'shop',
          promptName: 'smart_buy_check',
          skillSlug: 'koebstjek',
          badge: 'Hostet MCP-prompt · /smart_buy_check',
          title: 'Købstjek (ny vs. brugt vs. lån)',
          shortDesc: 'Danske butikspriser & mobil med abonnement op mod DBA/GulogGratis brugtpris, gratis bibliotekslån & ECB-valuta.',
          chain: 'priser_search → priser_offers / priser_mobil → dba_price_check → bibliotek_search → dk_currency_convert',
          sub: 'Sammenligner live danske priser (Prisjagt, Komplett, Elgiganten, Power) og teleselskabernes mindstepris med brugtmarkedet, udenlandske webshops i DKK og gratis lån på biblioteket.',
          steps: [
            ['Billigste nye danske pris (eller mobil m. abn.)', 'Tjekker Prisjagt.dk (100+ butikker), Komplett, Elgiganten, Power og alle 8 danske teleselskaber inkl. fragt og binding.'],
            ['Besparelse ved brugt', 'Beregner DBA’s p25–median–p75 og GulogGratis for at måle den reelle brugtbesparelse.'],
            ['Bibliotek & valuta', 'Tjekker Bibliotek.dk/eReolen for bøger/spil/film og omregner EUR/USD/SEK med ECB-kurser.'],
          ],
          examplePrompt: 'Lav et Købstjek på Sony WH-1000XM5 — sammenlign billigste danske butik, brugtpris på DBA og €289 fra Tyskland.',
          tools: ['priser_search', 'priser_offers', 'priser_product', 'priser_mobil', 'dba_price_check', 'gg_search', 'bibliotek_search', 'dk_currency_convert', 'cvr_search'],
        },
        {
          key: 'design_auction_hunt',
          scope: 'hosted',
          category: 'shop',
          promptName: 'design_auction_hunt',
          skillSlug: 'auktionsjagt',
          badge: 'Hostet MCP-prompt · /design_auction_hunt',
          title: 'Dansk design & auktionsjagt',
          shortDesc: 'Sammenlign Bruun Rasmussen-auktioner og vurderinger med DBA & GulogGratis.',
          chain: 'auktion_search → dba_price_check → dba_search → gg_search → dk_currency_convert',
          sub: 'Find undervurderede danske designklassikere, lamper, kunst, ure og Royal Copenhagen på tværs af auktioner og privatmarkedet.',
          steps: [
            ['Scan Bruun Rasmussen', 'Henter aktuelle auktioner, vurderinger, højeste bud og sluttider for designeren eller emnet.'],
            ['Sammenlign privatmarkedet', 'Måler mod DBA’s prisspænd og GulogGratis-annoncer for at spotte de bedste køb.'],
            ['Salær, valuta & stand', 'Husker købersalær, omregner til EUR/USD ved behov og opstiller stand-/provenienstjek.'],
          ],
          examplePrompt: 'Lav en Auktionsjagt på Hans J. Wegner Y-stol eller PH 5 lampe på tværs af Bruun Rasmussen, DBA og GulogGratis.',
          tools: ['auktion_search', 'dba_price_check', 'dba_search', 'gg_search', 'dk_currency_convert'],
        },
        {
          key: 'home_energy_audit',
          scope: 'hosted',
          category: 'home',
          promptName: 'home_energy_audit',
          skillSlug: 'energitjek',
          badge: 'Hostet MCP-prompt · /home_energy_audit',
          title: 'Fuldt bolig- & energitjek',
          shortDesc: 'Fuld kWh-pris (spot + lokal Nettarif C kl. 17–21) koblet med fjernvarmepriser & BBR.',
          chain: 'bolig_bbr → elpriser_today → nettarif_lookup → fjernvarme_priser → dk_weather',
          sub: 'Går bag om den rå spotpris ved at lægge dit lokale netselskabs tariffer (Radius, N1, Cerius, TREFOR…) og Forsyningstilsynets fjernvarmepriser oveni.',
          steps: [
            ['BBR-varme & energimærke', 'Tjekker boligens varmekilde, energimærke og boligareal i BBR.'],
            ['Fuld timepris på strøm', 'Lægger DK1/DK2-spotpris sammen med officiel 24-timers Nettarif C (lavlast/højlast/spidslast).'],
            ['Fjernvarme-benchmark', 'Sammenligner dit lokale fjernvarmeværk (kr./MWh og årlig pris for 75/130 m²) med landsgennemsnittet.'],
          ],
          examplePrompt: 'Lav et Energitjek for 2300 København S (DK2): fuld kWh-pris i nat vs. kl. 17–21 samt HOFOR fjernvarmepris.',
          tools: ['bolig_bbr', 'elpriser_today', 'elpriser_cheapest', 'nettarif_lookup', 'fjernvarme_priser', 'dk_weather'],
        },
        {
          key: 'moving_home_dk',
          scope: 'hosted',
          category: 'home',
          promptName: 'moving_home_dk',
          skillSlug: 'flyttetjek',
          badge: 'Hostet MCP-prompt · /moving_home_dk',
          title: 'Flyttetjek til ny adresse',
          shortDesc: 'DAR-koordinater, BBR-fakta, lokalt elnet & fjernvarme, nærmeste genbrugsplads & svømmehal.',
          chain: 'dk_address_details → bolig_bbr → nettarif_lookup → fjernvarme_priser → genbrugsplads_search',
          sub: 'En samlet flyttepakke til enhver dansk adresse — forsyning, genbrugsplads, lokale svømmehaller og naturområder i én kæde.',
          steps: [
            ['Officiel adresse & BBR', 'Bekræfter postnummer, kommune, koordinater, m², byggeår og opvarmning.'],
            ['Strøm, varme & affald', 'Finder lokalt netselskab, fjernvarmepris og nærmeste genbrugsplads til flyttekasser.'],
            ['Nærområde & huskeliste', 'Viser nærliggende svømmehaller og Udinaturen-steder samt dansk flyttetjekliste (folkeregister 5 dage).'],
          ],
          examplePrompt: 'Lav et Flyttetjek til min nye adresse: Rentemestervej 8, 2400 København NV.',
          tools: ['dk_address_search', 'dk_address_details', 'bolig_bbr', 'nettarif_lookup', 'fjernvarme_priser', 'genbrugsplads_search', 'svoemmehal_search', 'udinaturen_nearby'],
        },
        {
          key: 'court_and_gazette_check',
          scope: 'hosted',
          category: 'civic',
          promptName: 'court_and_gazette_check',
          skillSlug: 'kredittjek',
          badge: 'Hostet MCP-prompt · /court_and_gazette_check',
          title: 'Konkurs-, doms- & kredittjek',
          shortDesc: 'CVR-status & ejere koblet med officielle Statstidende-kundgørelser og Domsdatabasen.',
          chain: 'cvr_lookup → statstidende_latest → statstidende_sections → domme_search → domme_get',
          sub: 'Dybdegående offentligt registertjek på en entreprenør, leverandør, udlejer eller tvist via CVR, Statstidende og danske domme.',
          steps: [
            ['CVR-status & ejerkreds', 'Tjekker om selskabet er NORMAL, UNDER KONKURS eller TVANGSOPLØSNING, samt alder og ledelse.'],
            ['Statstidende-kundgørelser', 'Henter dagens udgave fra Civilstyrelsen, konkurs-/tvangsauktionsrubrikker og direkte søgelinks.'],
            ['Offentliggjorte domme', 'Søger i Domsdatabasen og tjekker instans, ankesstatus (Endelig/Appelleret) og resumé.'],
          ],
          examplePrompt: 'Lav et Kredittjek på en dansk byggesag eller virksomhed: tjek CVR, Statstidende-konkurslinks og Domsdatabasen.',
          tools: ['cvr_search', 'cvr_lookup', 'statstidende_latest', 'statstidende_sections', 'domme_search', 'domme_get'],
        },
        {
          key: 'political_fact_brief',
          scope: 'hosted',
          category: 'civic',
          promptName: 'political_fact_brief',
          skillSlug: 'politikbrief',
          badge: 'Hostet MCP-prompt · /political_fact_brief',
          title: 'Politik- & faktabrief',
          shortDesc: 'DR Nyheder koblet med Folketingets lovforslag, politikere, Danmarks Statistik & lovtekst.',
          chain: 'dk_news → ft_search_cases → ft_search_politicians → dst_query_data → love_search',
          sub: 'Forankrer enhver dansk politisk debat eller nyhed i primærkilder: DR-dækning, folketingsdokumenter, Statistikbanken og gældende lov.',
          steps: [
            ['Nyheder & Folketinget', 'Samler aktuel DR-dækning med aktive lovforslag (L/B) og officielle opslag på folketingsmedlemmer/partier.'],
            ['Tal fra Danmarks Statistik', 'Henter officielle tal direkte fra Statistikbanken, så debatten måles mod fakta.'],
            ['Gældende lovgivning', 'Linker den gældende lov på Retsinformation.dk i et nøgternt, kildebelagt overblik.'],
          ],
          examplePrompt: 'Lav et Politikbrief om "boligskat" med seneste DR-nyheder, lovforslag i Folketinget og tal fra Danmarks Statistik.',
          tools: ['dk_news', 'ft_search_cases', 'ft_search_politicians', 'dst_search_tables', 'dst_query_data', 'love_search'],
        },
        {
          key: 'road_and_island_trip',
          scope: 'hosted',
          category: 'nature',
          promptName: 'road_and_island_trip',
          skillSlug: 'koeretur',
          badge: 'Hostet MCP-prompt · /road_and_island_trip',
          title: 'Køretur & ø-færgetjek',
          shortDesc: 'Live Storebælt/Øresund-vindvarsler, ø-færger, DMI-vejr, elbil-ladning & Smiley-caféer.',
          chain: 'broer_status → dk_holidays → dk_weather → elpriser_today → udinaturen_nearby → smiley_search',
          sub: 'Tjekker brostatus, ø-færger, helligdags- og ferieuger, vind på vejen, billig elbil-ladning, naturstop og Smiley-tjekkede bagerier på ruten.',
          steps: [
            ['Broer & ø-færger', 'Tjekker live vindvarsler på Storebælt/Øresundsbron og relevante færger (Bornholm, Samsø, Ærø, Fanø, Molslinjen).'],
            ['Vejr, ferieuger & elbil', 'Kombinerer ugenummer/helligdage, DMI sidevind/regn og billigste hjemmeladning før afgang.'],
            ['Natur- & kaffestop', 'Finder kyst-/naturstop på Udinaturen og Fødevarestyrelsen Smiley-tjekkede caféer undervejs.'],
          ],
          examplePrompt: 'Planlæg en Køretur fra DK2 til Samsø i weekenden: Storebælt-status, færgeinfo, DMI-vind, elbil-ladning og en Smiley-tjekket café.',
          tools: ['broer_status', 'dk_holidays', 'dk_weather', 'elpriser_today', 'udinaturen_nearby', 'smiley_search'],
        },
        {
          key: 'foraging_and_wildlife',
          scope: 'hosted',
          category: 'nature',
          promptName: 'foraging_and_wildlife',
          skillSlug: 'naturjagt',
          badge: 'Hostet MCP-prompt · /foraging_and_wildlife',
          title: 'Svampe-, urte- & fuglejagt',
          shortDesc: 'Arter.dk & Svampeatlas taksonomi og lokale fund koblet med skove, vejr & solnedgang.',
          chain: 'arter_species → arter_observations → udinaturen_nearby → dk_weather → dk_pollen_aqi',
          sub: 'Planlægger din næste svampe-, ramsløgs- eller fugletur ud fra 1,2 mio.+ officielle fund på Arter.dk & Svampeatlas (altid med svampeadvarsel).',
          steps: [
            ['Art & lokale fund', 'Slår taksonomi og seneste verificerede fund op på Arter.dk og Danmarks Svampeatlas i området.'],
            ['Skove & friluftsliv', 'Finder nærliggende Udinaturen-shelters, bålpladser og offentlig skovadgang.'],
            ['Fugt, vind & solnedgang', 'Tjekker DMI-vejr og dagslys (spis aldrig vilde svampe uden 100 % sikker artsbestemmelse).'],
          ],
          examplePrompt: 'Planlæg en Naturjagt efter kantarel ved Silkeborg: tjek Svampeatlas-fund, nærliggende skove, DMI-regn og solnedgang.',
          tools: ['arter_species', 'arter_observations', 'udinaturen_nearby', 'dk_weather', 'dk_pollen_aqi'],
        },
        {
          key: 'sale_deal_check',
          scope: 'hosted',
          category: 'shop',
          promptName: 'sale_deal_check',
          skillSlug: 'udsalgstjek',
          badge: 'Hostet MCP-prompt · /sale_deal_check',
          title: 'Udsalgstjek (er rabatten ægte?)',
          shortDesc: 'Tjekker danske udsalgs- og førpriser mod Prisjagt (100+ butikker), teleselskaber, DBA & CVR.',
          chain: 'priser_search → priser_offers → priser_mobil → dba_price_check → cvr_search',
          sub: 'Skabt til jule- og januarudsalg, Black Week og sommersalg — skiller reelle prisfald fra oppustede førpriser og kundeklub-lokketilbud.',
          steps: [
            ['Live butiks-tjek', 'Tjekker Prisjagt.dk (100+ butikker), Komplett, Elgiganten og Power inkl. førpriser, fragt og lagerstatus.'],
            ['Teleselskaber & brugtmarked', 'Kalder priser_mobil på telefoner og sammenligner med DBA/GulogGratis-medianen, så du ikke betaler overpris.'],
            ['Webshop & EU-tjek', 'Verificerer ukendte billige webshops i CVR og omregner EUR/SEK-tilbud med live ECB-kurser.'],
          ],
          examplePrompt: 'Lav et Udsalgstjek på "LG C5 65 OLED" sat ned til 9.999 kr. — er det faktisk et godt januarudsalgs-kup?',
          tools: ['priser_search', 'priser_offers', 'priser_product', 'priser_mobil', 'dba_price_check', 'gg_search', 'dk_currency_convert', 'cvr_search'],
        },
        {
          key: 'phone_deal_check',
          scope: 'hosted',
          category: 'shop',
          promptName: 'phone_deal_check',
          skillSlug: 'mobiltjek',
          badge: 'Hostet MCP-prompt · /phone_deal_check',
          title: 'Mobiltjek (mobil m. abonnement vs. kontant)',
          shortDesc: 'Live mindstepris hos alle 8 danske teleselskaber op mod kontantkøb & salg af din gamle mobil.',
          chain: 'priser_mobil → priser_offers → dba_price_check → gg_search',
          sub: 'Sammenligner mobilpris, abonnement, prisstigning efter kampagne, binding og gebyrer hos Call me, Norlys, Telenor, YouSee, 3, CBB, Telmore og OiSTER op mod kontantkøb og DBA-gensalg.',
          steps: [
            ['Alle 8 danske teleselskaber live', 'Kalder priser_mobil og finder aktuel mindstepris hos Call me, Norlys, Telenor, YouSee, 3, CBB, Telmore og OiSTER.'],
            ['Kontantpris & prisstigning', 'Holder prisen op mod Proshop/Elgiganten/Power uden abonnement og viser præcis hvornår introprisen stiger.'],
            ['Reel opgraderingspris', 'Tjekker DBA-medianen på din nuværende telefon, så du ser netto-prisen for at skifte.'],
          ],
          examplePrompt: 'Lav et Mobiltjek på iPhone Duo 256 GB, hvis jeg sælger min nuværende iPhone 15 Pro 256 GB på DBA.',
          tools: ['priser_mobil', 'priser_search', 'priser_offers', 'dba_price_check', 'gg_search', 'dk_currency_convert'],
        },
        {
          key: 'ev_buyer_check',
          scope: 'hosted',
          category: 'home',
          promptName: 'ev_buyer_check',
          skillSlug: 'elbilstjek',
          badge: 'Hostet MCP-prompt · /ev_buyer_check',
          title: 'Elbilstjek (brugt elbil, træk & kr./km)',
          shortDesc: 'Motorregister (træk, syn & restgæld) + DBA-pris + reel hjemmeladning i kr./km med nettarif.',
          chain: 'bil_lookup → dba_price_check → elpriser_cheapest → nettarif_lookup',
          sub: 'Gennemgår en brugt elbil fra ende til anden: officiel DMR-trækvægt, kilometertal og restgæld, fair markedspris og din faktiske elpris pr. km hjemme.',
          steps: [
            ['DMR-træk, syn & restgæld', 'Tjekker Motorregistret for anhængertræk (med/uden bremser), stigende km-stand ved syn og tinglyst gæld.'],
            ['Fair brugtpris på elbilen', 'Sammenligner udbudsprisen med DBA p25–median–p75 og GulogGratis for samme model og variant.'],
            ['Reel hjemmeladning i kr./km', 'Kombinerer nattens billigste DK1/DK2-spotpris med lokalt netselskabs Nettarif C (lavlast vs. 17–21 spids).'],
          ],
          examplePrompt: 'Lav et Elbilstjek på nummerplade AB12345 i DK2 (Radius) ved 15.000 km/år.',
          tools: ['dba_get_listing', 'gg_get_listing', 'bil_lookup', 'dba_price_check', 'gg_search', 'elpriser_today', 'elpriser_cheapest', 'nettarif_lookup'],
        },
        {
          key: 'summerhouse_check',
          scope: 'hosted',
          category: 'home',
          promptName: 'summerhouse_check',
          skillSlug: 'sommerhustjek',
          badge: 'Hostet MCP-prompt · /summerhouse_check',
          title: 'Sommerhustjek (sommerhus & fritidsgrund)',
          shortDesc: 'BBR-varme/tag, fritidshus-priser, 75 % realkredit, eltariffer, kyst & Sommerhusloven.',
          chain: 'bolig_bbr → bolig_search → bolig_mortgage_rates → nettarif_lookup → dk_sea_temp → love_search',
          sub: 'Vurderer et dansk sommerhus eller en fritidsgrund før bud: BBR-risici, 75 % fritidshus-finansiering, elvarme-omkostning, strand/havn og Sommerhusloven.',
          steps: [
            ['BBR, sammenligninger & 75 % lån', 'Tjekker BBR-varme/asbest, tinglyste salg, lokale fritidshuse og live 75 % realkreditrenter.'],
            ['Elvarme & varmepumpe-økonomi', 'Lægger DK1/DK2-spotpris sammen med lokalt netselskabs Nettarif C inkl. vinterens spidslast.'],
            ['Kyst, natur & regler', 'Tjekker havtemperatur, Blå Flag, nærmeste havne samt Sommerhuslovens regler om helårsbeboelse og udlejning.'],
          ],
          examplePrompt: 'Lav et Sommerhustjek på et fritidshus i Tisvildeleje: BBR, lokale priser, 75 % realkredit, elvarme og kyst.',
          tools: ['bolig_bbr', 'bolig_search', 'bolig_mortgage_rates', 'elpriser_today', 'nettarif_lookup', 'dk_sea_temp', 'udinaturen_nearby', 'havne_search', 'love_search'],
        },
        {
          key: 'local_community_pulse',
          scope: 'hosted',
          category: 'everyday',
          promptName: 'local_community_pulse',
          skillSlug: 'lokaltjek',
          badge: 'Hostet MCP-prompt · /local_community_pulse',
          title: 'Lokaltjek (Theta-fællesskaber & events)',
          shortDesc: 'Lokale danske grupper og kommende events på Theta koblet med vejr, helligdage & svømmehaller.',
          chain: 'dk_address_search → theta_groups → theta_events → dk_weather → svoemmehal_search',
          sub: 'Viser hvad der rører sig i din by eller dit lokalområde på app.theta.dk sammen med vejrudsigt, helligdage, svømmehaller og friluftsliv.',
          steps: [
            ['Lokale Theta-grupper & events', 'Finder aktive danske fællesskaber og kommende møder, markeder og workshops tæt på dit postnummer.'],
            ['Vejr & kalenderkontekst', 'Tilføjer 3-dages DMI-prognose samt danske helligdage og ugenummer.'],
            ['Nærliggende tilbud', 'Supplerer med nærmeste svømmehaller og Udinaturen-steder, der passer til vejret.'],
          ],
          examplePrompt: 'Lav et Lokaltjek for Aarhus i denne uge: Theta-grupper, kommende events, vejr og svømmehaller.',
          tools: ['dk_address_search', 'theta_groups', 'theta_events', 'dk_holidays', 'dk_weather', 'svoemmehal_search', 'udinaturen_nearby'],
        },
        {
          key: 'winter_swim_check',
          scope: 'hosted',
          category: 'nature',
          promptName: 'winter_swim_check',
          skillSlug: 'vinterbadning',
          badge: 'Hostet MCP-prompt · /winter_swim_check',
          title: 'Vinterbadning & svømmetjek',
          shortDesc: 'Live havtemperatur & bølger, vindkøling, dagslys, havnesaunaer & varm svømmehal som plan B.',
          chain: 'dk_sea_temp → dk_weather → dk_pollen_aqi → havne_search → svoemmehal_search',
          sub: 'Hurtigt go/no-go-tjek før et dyp i havet med live vandtemperatur, vindstød, solopgang/solnedgang, havnesaunaer og åbningstider i svømmehallen.',
          steps: [
            ['Vand, bølger & vindkøling', 'Henter live havtemperatur og bølgehøjde koblet med DMI-vind, vindstød og lufttemperatur.'],
            ['Dagslys-vindue', 'Slår præcis solopgang og solnedgang op, så du rammer lyst vand.'],
            ['Sauna & varm plan B', 'Finder nærliggende havne med badstue/sauna samt indendørs svømmehaller (inkl. live SvømKBH-tider).'],
          ],
          examplePrompt: 'Lav et Vinterbadning-tjek for Amager Strand i morgen tidlig — vandtemperatur, vind, solopgang og svømmehal som backup.',
          tools: ['dk_sea_temp', 'dk_weather', 'dk_pollen_aqi', 'havne_search', 'svoemmehal_search', 'svoemmehal_info'],
        },
        {
          key: 'family_dinner_shop',
          scope: 'local',
          category: 'local',
          promptName: 'family_dinner_shop',
          skillSlug: 'madplan-indkoeb',
          badge: 'Lokalt + offentligt · /family_dinner_shop',
          title: 'Madplan & indkøbskurv',
          shortDesc: 'Matcher travle Aula- & Holdsport-aftener med ugens tilbud og din lokale Nemlig-kurv.',
          chain: 'aula + holdsport → tilbud + rema → nemlig_search',
          sub: 'Lægger hurtige 20-minutters retter på træningsaftener, finder ugens tilbud og viser kurven før noget tilføjes på Nemlig.com.',
          steps: [
            ['Find travle aftener', 'Læser Aula-kalender og Holdsport-træning lokalt, så travle hverdage får hurtig mad.'],
            ['Tjek ugens tilbud', 'Henter aktuelle kampagner fra Tilbudsaviser og REMA 1000.'],
            ['Godkendt Nemlig-kurv', 'Prissætter på Nemlig.com (med øko-filter) og spørger altid før kurven ændres.'],
          ],
          examplePrompt: 'Lav 4 dages familiemadplan ud fra vores Aula- & Holdsport-uge og match ugens tilbud.',
          tools: ['dk_status', 'aula_calendar', 'holdsport_overview', 'tilbud_search', 'rema_search', 'nemlig_search'],
        },
        {
          key: 'budget_audit',
          scope: 'local',
          category: 'local',
          promptName: 'budget_audit',
          skillSlug: 'oekonomitjek',
          badge: 'Lokalt + offentligt · /budget_audit',
          title: 'Privat økonomi- & rentetjek',
          shortDesc: '100 % lokal read-only PSD2-bankanalyse koblet med live danske realkreditrenter.',
          chain: 'bank_spending_summary → bolig_mortgage_rates → dst → elpriser',
          sub: 'Kombinerer dine lokalt krypterede bankdata med live realkreditrenter, inflation og elpriser — uden at én byte forlader din maskine.',
          steps: [
            ['Forbrug & abonnementer', 'Kategoriserer danske butikker og finder faste abonnementer lokalt via Enable Banking (read-only).'],
            ['Aktuel rentekontekst', 'Henter live danske realkreditrenter og forbrugerprisindeks fra DST.'],
            ['Konkrete sparepunkter', 'Fremhæver abonnementer, strømflytning og faste udgifter helt privat.'],
          ],
          examplePrompt: 'Lav et Økonomitjek for de sidste 90 dage og sammenlign mine faste udgifter med aktuelle danske renter.',
          tools: ['bank_balances', 'bank_spending_summary', 'bolig_mortgage_rates', 'dst_search_tables', 'elpriser_today', 'nettarif_lookup', 'fjernvarme_priser'],
        },
        {
          key: 'kids_week_prep',
          scope: 'local',
          category: 'local',
          promptName: 'kids_week_prep',
          skillSlug: 'boerneuge',
          badge: 'Lokalt + offentligt · /kids_week_prep',
          title: 'Børneuge & pakkeliste',
          shortDesc: 'Samler Aula, Holdsport og DMI-regn/vind til et roligt dags-for-dags familieoverblik.',
          chain: 'aula + holdsport → dk_holidays → dk_weather → dk_pollen_aqi',
          sub: 'Gør søndag aften til en komplet man–søn familieoversigt: udflugter, træning, ubesvarede tilmeldinger og konkret regntøj/pollen-tjekliste.',
          steps: [
            ['Skole & sport lokalt', 'Læser Aula-kalender/beskeder og Holdsport-aktiviteter lokalt og samler ubesvarede tilmeldinger.'],
            ['Vejr oversat til tøj', 'Tjekker 5-dages DMI-regn, vind, temperatur og pollen for regntøj, støvler eller solcreme.'],
            ['Altid godkendelse først', 'Tilmelder eller svarer aldrig på noget uden din udtrykkelige godkendelse.'],
          ],
          examplePrompt: 'Lav vores Børneuge & pakkeliste for næste uge i København ud fra Aula, Holdsport og DMI-vejr.',
          tools: ['dk_status', 'aula_today', 'aula_calendar', 'aula_invitations', 'aula_messages', 'holdsport_overview', 'dk_holidays', 'dk_weather', 'dk_pollen_aqi'],
        },
        {
          key: 'declutter_and_sell',
          scope: 'local',
          category: 'local',
          promptName: 'declutter_and_sell',
          skillSlug: 'ryd-op-saelg',
          badge: 'Lokalt + offentligt · /declutter_and_sell',
          title: 'Ryd op, prissæt & sælg',
          shortDesc: 'Sammenligner nypris med DBA-brugtværdi, laver DBA-kladde og affaldssorterer resten.',
          chain: 'priser_search → dba_price_check → dba_draft_ad → affald_sort → genbrugsplads_search',
          sub: 'Opdeler ting derhjemme i "sælg på DBA" (med realistisk pris og lokale kladder til godkendelse) og "genbrug" (med de 10 affaldsfraktioner + nærmeste genbrugsplads).',
          steps: [
            ['Nypris vs. brugtværdi', 'Sammenligner aktuel dansk nypris (Prisjagt) med DBA p25–median–p75 og GulogGratis.'],
            ['Klar til DBA-kladde', 'Finder bedste DBA-kategori og skriver ærlige danske annoncetekster lokalt før udgivelse.'],
            ['Præcis affaldssortering', 'Matcher defekte ting til Miljøstyrelsens 10 affaldsfraktioner og nærmeste genbrugsplads.'],
          ],
          examplePrompt: 'Ryd op & sælg ved 2500 Valby: iPad Air 2022, børneløbecykel og en defekt brødrister.',
          tools: ['priser_search', 'dba_price_check', 'gg_search', 'dba_filters', 'dba_draft_ad', 'affald_sort', 'genbrugsplads_search'],
        },
        {
          key: 'crosslist_and_sync',
          scope: 'local',
          category: 'local',
          promptName: 'crosslist_and_sync',
          skillSlug: 'saelg-paa-tvaers',
          badge: 'Lokalt + offentligt · /crosslist_and_sync',
          title: 'Sælg på tværs & fjern solgte',
          shortDesc: 'Prissæt én gang, udgiv på DBA, klargør tekst til Vinted & Marketplace, og ryd op når varen er solgt.',
          chain: 'priser_search → dba_price_check → dba_draft_ad → dba_my_ads → dba_ad_action',
          sub: 'En fast salgsrutine på tværs af DBA, Vinted, Facebook Marketplace og GulogGratis, så solgte ting hurtigt kommer af de andre platforme.',
          steps: [
            ['Pristjek & DBA-kladde', 'Sammenligner nypris og brugtpris, finder DBA-kategori og opretter lokal kladde med billeder.'],
            ['Tekst til hver platform', 'Tilpasser titel, stand, pakkestørrelse og afhentning til Vinted, Facebook Marketplace og GulogGratis.'],
            ['Ryd op ved salg', 'Holder dine DBA-annoncer op mod salg på andre platforme og markerer som solgt eller sletter efter dit ja.'],
          ],
          examplePrompt: 'Kør Sælg på tværs: tjek mine aktive DBA-annoncer op mod ting solgt på Vinted og Marketplace, og gør klar til at fjerne dubletter.',
          tools: ['priser_search', 'dba_price_check', 'gg_search', 'dba_filters', 'dba_draft_ad', 'dba_publish_ad', 'dba_my_ads', 'dba_ad_action', 'dba_messages'],
        },
        {
          key: 'nordic_vintage_hunt',
          scope: 'local',
          category: 'local',
          promptName: 'nordic_vintage_hunt',
          skillSlug: 'nordisk-fund',
          badge: 'Lokalt + offentligt · /nordic_vintage_hunt',
          title: 'Nordisk fundjagt (Tradera SE + DBA)',
          shortDesc: 'Sammenligner svenske Tradera-salgspriser (SEK → DKK) med DBA & Bruun Rasmussen.',
          chain: 'tradera_sold_prices → tradera_search → dba_price_check → auktion_search',
          sub: 'Finder kup i svag svensk krone på Tradera op mod DBA, GulogGratis og Bruun Rasmussen — automatisk omregnet med live ECB-kurs (og uden EU-told).',
          steps: [
            ['Svenske solgte priser i DKK', 'Henter faktiske solgte Tradera-priser (p25/median/p75) og aktive auktioner omregnet live fra SEK til DKK.'],
            ['Danske privat- & auktionspriser', 'Sammenligner med DBA p25–median–p75, GulogGratis og Bruun Rasmussen-vurderinger (+25 % salær).'],
            ['Klart maksbud i DKK', 'Indregner fragt fra Sverige (ingen EU-told), så du kender dit præcise loft før du byder.'],
          ],
          examplePrompt: 'Kør en Nordisk fundjagt på "PH 5 lampe": sammenlign solgte Tradera-priser i DKK med DBA og Bruun Rasmussen.',
          tools: ['dk_status', 'tradera_sold_prices', 'tradera_search', 'dba_price_check', 'dba_search', 'gg_search', 'auktion_search', 'priser_search'],
        },
        {
          key: 'community_and_group_digest',
          scope: 'local',
          category: 'local',
          promptName: 'community_and_group_digest',
          skillSlug: 'gruppebrief',
          badge: 'Lokalt + offentligt · /community_and_group_digest',
          title: 'Gruppebrief (Oase + Theta)',
          shortDesc: 'Roligt, skrivebeskyttet overblik over krypterede Oase-rum & Theta-grupper med vejr & kalender.',
          chain: 'oase_list_spaces → oase_list_posts → theta_feed → theta_events → dk_weather',
          sub: 'Samler åbne afstemninger, kommende events, ulæste tråde og tilmeldinger på tværs af krypterede Oase-rum og Theta i ét roligt overblik — helt skrivebeskyttet.',
          steps: [
            ['Krypterede Oase-rum', 'Dekrypterer seneste opslag, afstemninger, opgaver og chattråde lokalt med dine egne Oase-nøgler.'],
            ['Theta-grupper & notifikationer', 'Tjekker dit Theta-feed, kommende begivenheder og ulæste beskeder lokalt.'],
            ['Kalender & vejr', 'Kobler kommende arrangementer med danske helligdage og 3-dages DMI-vejr — poster aldrig automatisk.'],
          ],
          examplePrompt: 'Giv mig et Gruppebrief på tværs af mine Oase-rum og Theta-grupper med åbne afstemninger og kommende events.',
          tools: ['dk_status', 'oase_list_spaces', 'oase_list_posts', 'oase_get_messages', 'theta_feed', 'theta_notifications', 'theta_events', 'dk_holidays', 'dk_weather'],
        },
      ],
    },
  };
}

export interface RenderLandingOptions {
  mcpUrl?: string;
  version: string;
  lang?: UiLang;
  explicitLang?: UiLang;
  pulse?: DenmarkPulseSnapshot | null;
  stats?: Omit<PublicStatsResponse, 'pulse'> | null;
  now?: Date;
  analyticsEnabled?: boolean;
}

function fmtComma(n: number, digits: number): string {
  return n.toFixed(digits).replace('.', ',');
}

function buildSsrPowerStage(pulse: DenmarkPulseSnapshot | null | undefined, lang: UiLang): {
  rawEn?: string;
  localized?: string;
  tileVal: string;
  tileSub: string;
  live: boolean;
} {
  const win = pulse?.elpriser?.cheapest2h;
  if (win && win.slots.length) {
    const fmtPrice = (n: number) => `${fmtComma(n, 2)} kr/kWh`;
    const rawEn = [
      `Cheapest 2-hour window in DK2 (pure spot price excl. tariffs/VAT):`,
      `${formatHourShort(win.startHourDk)} → ${formatHourShort(win.endHourDk)} (avg ${fmtPrice(win.avgDkkPerKwh)})`,
      '',
      ...win.slots.map((s) => `- ${formatHourShort(s.hourDk)}: ${fmtPrice(s.dkkPerKwh)}`),
    ].join('\n');
    const localized =
      lang === 'da'
        ? [
            `Billigste 2-timers vindue i DK2 (ren spotpris ekskl. tariffer og moms):`,
            `${formatHourShort(win.startHourDk)} → ${formatHourShort(win.endHourDk)} (gns. ${fmtPrice(win.avgDkkPerKwh)})`,
            '',
            ...win.slots.map((s) => `• ${formatHourShort(s.hourDk)}: ${fmtPrice(s.dkkPerKwh)}`),
          ].join('\n')
        : rawEn.replace(/^- /gm, '• ');
    const hhStart = win.startHourDk.slice(11, 16);
    const hhEnd = win.endHourDk.slice(11, 16);
    return {
      rawEn,
      localized,
      tileVal: fmtPrice(win.avgDkkPerKwh),
      tileSub: hhStart && hhEnd ? `${hhStart}–${hhEnd}` : 'Energinet DK2',
      live: true,
    };
  }
  if (typeof pulse?.elpriser?.dk2 === 'number') {
    const price = `${fmtComma(pulse.elpriser.dk2, 2)} kr/kWh`;
    return {
      tileVal: price,
      tileSub: typeof pulse.elpriser.co2Dk2 === 'number' ? `${pulse.elpriser.co2Dk2} g CO2/kWh` : 'Energinet DK2',
      live: true,
    };
  }
  return { tileVal: '—', tileSub: 'Energinet', live: false };
}

function fmtDkkShort(n: number): string {
  const isInt = Math.abs(n - Math.round(n)) < 0.005;
  return `${n.toLocaleString('da-DK', { minimumFractionDigits: isInt ? 0 : 2, maximumFractionDigits: isInt ? 0 : 2 })} kr.`;
}

function formatSsrUptime(sec: number, lang: UiLang): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const hUnit = lang === 'da' ? 't' : 'h';
  if (d > 0) return `${d}d ${h}${hUnit}`;
  if (h > 0) return `${h}${hUnit} ${m}m`;
  return `${Math.max(1, m)}m`;
}

export function renderLandingHtml(opts: RenderLandingOptions): string {
  return renderLandingPage(opts).html;
}

export function renderLandingPage(opts: RenderLandingOptions): { html: string; scriptHash: string } {
  const mcpUrl = opts.mcpUrl ?? 'https://dkmcp.dk/mcp';
  const lang: UiLang = opts.lang ?? 'en';
  const allCopy = buildCopy(mcpUrl, opts.version);
  const c = allCopy[lang];
  const pulse = opts.pulse ?? null;
  const statsSnap = opts.stats ?? null;

  const ssrPower = buildSsrPowerStage(pulse, lang);

  const ssrDealsLive = Boolean(pulse?.coffeeDeal);
  const ssrDealsVal = pulse?.coffeeDeal ? fmtDkkShort(pulse.coffeeDeal.priceDkk) : '—';
  const ssrDealsSubDa = pulse?.coffeeDeal ? `${pulse.coffeeDeal.store} · kaffe` : 'Tilbudsaviser · DK';
  const ssrDealsSubEn = pulse?.coffeeDeal ? `${pulse.coffeeDeal.store} · coffee` : 'Weekly flyers · DK';
  const ssrDealsSub = lang === 'da' ? ssrDealsSubDa : ssrDealsSubEn;

  const ssrMortgageLive = Boolean(pulse?.mortgage);
  const ssrMortgageVal = pulse?.mortgage ? `${fmtComma(pulse.mortgage.fixed30CouponPct, 2)}%` : '—';
  const ssrMortgageSubDa = pulse?.mortgage
    ? [
        pulse.mortgage.fixed30OfferPrice !== undefined ? `Kurs ${fmtComma(pulse.mortgage.fixed30OfferPrice, 2)}` : undefined,
        pulse.mortgage.fKortPct !== undefined ? `F-kort ${fmtComma(pulse.mortgage.fKortPct, 2)}%` : undefined,
      ]
        .filter(Boolean)
        .join(' · ') || 'Totalkredit · Nykredit'
    : 'Totalkredit · Nykredit';
  const ssrMortgageSubEn = pulse?.mortgage
    ? [
        pulse.mortgage.fixed30OfferPrice !== undefined ? `Bond ${fmtComma(pulse.mortgage.fixed30OfferPrice, 2)}` : undefined,
        pulse.mortgage.fKortPct !== undefined ? `F-kort ${fmtComma(pulse.mortgage.fKortPct, 2)}%` : undefined,
      ]
        .filter(Boolean)
        .join(' · ') || 'Totalkredit · Nykredit'
    : 'Totalkredit · Nykredit';
  const ssrMortgageSub = lang === 'da' ? ssrMortgageSubDa : ssrMortgageSubEn;

  const ssrDbaLive = Boolean(pulse?.dbaBike);
  const ssrDbaVal = pulse?.dbaBike ? fmtDkkShort(pulse.dbaBike.medianDkk) : '—';
  const ssrDbaSubDa = pulse?.dbaBike ? `Christianiacykel · ${pulse.dbaBike.count} stk.` : 'Christianiacykel · DBA';
  const ssrDbaSubEn = pulse?.dbaBike ? `Christiania bike · ${pulse.dbaBike.count} ads` : 'Christiania bike · DBA';
  const ssrDbaSub = lang === 'da' ? ssrDbaSubDa : ssrDbaSubEn;

  const ssrLoveVal = '§ 59';
  const ssrLoveSubDa = 'Lejeloven · depositum';
  const ssrLoveSubEn = 'Rent Act · deposit';
  const ssrLoveSub = lang === 'da' ? ssrLoveSubDa : ssrLoveSubEn;

  const ssrRentVal = 'Østerbro';
  const ssrRentSubDa = 'Medianleje · 2100 Ø';
  const ssrRentSubEn = 'Median rent · 2100 Ø';
  const ssrRentSub = lang === 'da' ? ssrRentSubDa : ssrRentSubEn;

  const ssrCvrVal = 'Novo Nordisk';
  const ssrCvrSubDa = 'CVR 24256790 · live';
  const ssrCvrSubEn = 'CVR 24256790 · live';
  const ssrCvrSub = lang === 'da' ? ssrCvrSubDa : ssrCvrSubEn;

  const ssrNewsVal = 'DR.dk';
  const ssrNewsSubDa = 'Seneste overskrifter';
  const ssrNewsSubEn = 'Latest headlines';
  const ssrNewsSub = lang === 'da' ? ssrNewsSubDa : ssrNewsSubEn;

  const initialHorizonPayload = {
    deals: { da: ssrDealsSubDa, en: ssrDealsSubEn },
    mortgage: { da: ssrMortgageSubDa, en: ssrMortgageSubEn },
    dba: { da: ssrDbaSubDa, en: ssrDbaSubEn },
    love: { da: ssrLoveSubDa, en: ssrLoveSubEn },
    rent: { da: ssrRentSubDa, en: ssrRentSubEn },
    cvr: { da: ssrCvrSubDa, en: ssrCvrSubEn },
    news: { da: ssrNewsSubDa, en: ssrNewsSubEn },
  };

  // Hidden seasonal schedule selects the currently relevant Featured Flow(s) without exposing raw MM-DD dates
  const seasonalPicks = pickSeasonalFlows(
    c.workflows.map((w) => w.key),
    opts.now,
    3,
  );
  const seasonalPayload = seasonalPicks.map((p) => ({
    key: p.key,
    tagEn: p.window.tagEn,
    tagDa: p.window.tagDa,
    reasonEn: p.window.reasonEn,
    reasonDa: p.window.reasonDa,
  }));
  const primaryPick = seasonalPicks[0];
  const primaryFlow = primaryPick ? c.workflows.find((w) => w.key === primaryPick.key) : undefined;
  const secondaryPicks = seasonalPicks
    .slice(1)
    .map((p) => ({ pick: p, flow: c.workflows.find((w) => w.key === p.key) }))
    .filter((x): x is { pick: (typeof seasonalPicks)[number]; flow: WorkflowCopy } => Boolean(x.flow));

  const statLoc = lang === 'da' ? 'da-DK' : 'en-GB';
  const ssrCallsVal = statsSnap ? statsSnap.counters.totalToolCalls.toLocaleString(statLoc) : '—';
  const ssrCallsScope = statsSnap
    ? statsSnap.persisted
      ? c.statsCallsAllTime
      : c.statsCallsSinceBoot
    : c.statsCallsSinceBoot;
  const ssrInstallsVal = statsSnap ? statsSnap.counters.installScriptFetches.toLocaleString(statLoc) : '—';
  const ssrUptimeVal = statsSnap ? `${c.statsUptimeLabel}: ${formatSsrUptime(statsSnap.uptimeSeconds, lang)}` : `${c.statsUptimeLabel}: —`;

  const previewBits: string[] = [];
  if (ssrPower.live) {
    previewBits.push(
      lang === 'da'
        ? `Strøm DK2: ${ssrPower.tileVal} (${ssrPower.tileSub})`
        : `Power DK2: ${ssrPower.tileVal} (${ssrPower.tileSub})`,
    );
  }
  if (ssrMortgageLive) {
    previewBits.push(
      lang === 'da' ? `Realkredit 30 år: ${ssrMortgageVal}` : `30y Mortgage: ${ssrMortgageVal}`,
    );
  }
  if (ssrDealsLive) {
    previewBits.push(
      lang === 'da'
        ? `Kaffetilbud: ${ssrDealsVal} (${pulse!.coffeeDeal!.store})`
        : `Coffee deal: ${ssrDealsVal} (${pulse!.coffeeDeal!.store})`,
    );
  }
  if (ssrDbaLive) {
    previewBits.push(
      lang === 'da' ? `DBA Christianiacykel: ${ssrDbaVal}` : `DBA Christiania bike: ${ssrDbaVal}`,
    );
  }
  const metaDescription = previewBits.length ? `${previewBits.join(' · ')} — ${c.description}` : c.description;
  const canonicalOrigin = mcpUrl.replace(/\/mcp\/?$/, '');
  const canonicalPageUrl = opts.explicitLang ? `${canonicalOrigin}/?lang=${opts.explicitLang}` : `${canonicalOrigin}/`;
  const ogImageUrl = `${canonicalOrigin}/${lang === 'da' ? 'og-image-da.png' : 'og-image.png'}`;
  const shareTargetUrl = lang === 'da' ? `${canonicalOrigin}/?lang=da` : `${canonicalOrigin}/`;
  const ssrShareHrefs = {
    theta: 'https://app.theta.dk',
    meningspunktet: 'https://meningspunktet.dk/',
    feddit: `https://feddit.dk/create_post?url=${encodeURIComponent(shareTargetUrl)}&title=${encodeURIComponent(c.sharePostTitle)}`,
    mastodon: `https://share.joinmastodon.org/#text=${encodeURIComponent(`${c.sharePostText} ${shareTargetUrl}`)}`,
    bluesky: `https://bsky.app/intent/compose?text=${encodeURIComponent(`${c.sharePostText} ${shareTargetUrl}`)}`,
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareTargetUrl)}`,
  };

  const initialStagePayload = ssrPower.rawEn
    ? {
        toolName: 'elpriser_cheapest',
        args: { area: 'DK2', hours: 2 },
        rawText: ssrPower.rawEn,
      }
    : null;

  const initialClient = c.clients[0]!;
  const wizClientTabsHtml = c.clients
    .map(
      (cl, idx) =>
        `<button class="wiz-client-tab${idx === 0 ? ' active' : ''}" type="button" role="tab" aria-selected="${idx === 0 ? 'true' : 'false'}" data-client-pill="${cl.id}">${escapeHtml(cl.name)}</button>`,
    )
    .join('');
  const clientTabsHtml = c.clients
    .map(
      (cl, idx) =>
        `<button class="client-tab${idx === 0 ? ' active' : ''}" type="button" role="tab" aria-selected="${idx === 0 ? 'true' : 'false'}" data-client-tab="${cl.id}">${escapeHtml(cl.name)}</button>`,
    )
    .join('');
  const initialClientPanelHtml = `
            <p class="client-guide-note">${escapeHtml(initialClient.note)}</p>
            ${initialClient.snippets
              .map((sn, idx) => {
                const liveCode = sn.code.split(mcpUrl).join(`${mcpUrl}/compact`);
                return `<div>
              <div class="tech-row-label">${escapeHtml(sn.label)}</div>
              <div class="install-row"${liveCode.includes('\n') ? ' style="align-items:flex-start"' : ''}>
                <pre class="cmd"${liveCode.includes('\n') ? ' style="white-space:pre"' : ''}>${escapeHtml(liveCode)}</pre>
                <button class="btn ghost" type="button" data-copy-snippet="${idx}">${escapeHtml(c.copyShort)}</button>
              </div>
            </div>`;
              })
              .join('')}`;

  const faqEntries =
    lang === 'da'
      ? [
          {
            q: 'Hvad er DK-MCP?',
            a: 'DK-MCP er en gratis, EU-hostet open-source MCP-server fra Skarnlabs, der forbinder ChatGPT, Claude, Gemini, Codex, Cursor og VS Code med 34 offentlige danske datakilder (66 værktøjer) som elpriser, nettariffer & fjernvarme, Boligsiden/BBR, Motorregister, Udinaturen & shelters, FindSmiley, Domsdatabasen, Statstidende, Danske Priser, CVR, DMI vejr, Retsinformation, Theta og DBA.',
          },
          {
            q: 'Gemmer dkmcp.dk persondata eller cookies?',
            a: 'Nej. Den hostede server på dkmcp.dk/mcp er stateless og skrivebeskyttet uden konti, cookies eller gemte persondata. Enkel, cookiefri besøgs- og klikstatistik kører på EU-servere med dagligt roterende hashes (uden rå IP-adresser eller profiler på tværs af dage) og respekterer Do Not Track og Global Privacy Control. Personlige moduler som Bank (PSD2), Aula (MitID), Holdsport, Nemlig, Theta personlig, Oase, Tradera og Facebook Marketplace kører udelukkende lokalt på din egen computer.',
          },
          {
            q: 'Hvilke AI-klienter virker med DK-MCP?',
            a: 'DK-MCP understøtter standard MCP Streamable HTTP uden API-nøgle eller OAuth og virker direkte i ChatGPT, Claude, Gemini CLI, OpenAI Codex, Cursor, VS Code, Windsurf og andre MCP-klienter.',
          },
        ]
      : [
          {
            q: 'What is DK-MCP?',
            a: 'DK-MCP is a free, EU-hosted open-source MCP server built by Skarnlabs that connects ChatGPT, Claude, Gemini, Codex, Cursor, and VS Code to 34 public Danish data sources (66 tools), including electricity prices, grid tariffs & district heating, Boligsiden/BBR, Motorregister, Udinaturen shelters, FindSmiley, Domsdatabasen, Statstidende, Danish Prices, CVR, DMI weather, Retsinformation, Theta, and DBA.',
          },
          {
            q: 'Does dkmcp.dk store personal data or use cookies?',
            a: 'No. The hosted server at dkmcp.dk/mcp is stateless and read-only, with no accounts, no cookies, and no personal data stored. Basic cookie-free visit and click counts run on EU servers with daily rotating hashes (no raw IPs or cross-day profiles) and honour Do Not Track and Global Privacy Control. Personal connectors such as Bank (PSD2), Aula (MitID), Holdsport, Nemlig, Theta personal, Oase, Tradera, and Facebook Marketplace run 100% locally on your own machine.',
          },
          {
            q: 'Which AI clients work with DK-MCP?',
            a: 'DK-MCP uses standard MCP Streamable HTTP with no API key or OAuth required and works directly with ChatGPT, Claude, Gemini CLI, OpenAI Codex, Cursor, VS Code, Windsurf, and any MCP-compatible client.',
          },
        ];

  const jsonLd = safeJsonForScript({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': 'https://skarnlabs.dk/#organization',
        name: 'Skarnlabs',
        url: 'https://skarnlabs.dk',
      },
      {
        '@type': 'WebSite',
        '@id': `${canonicalOrigin}/#website`,
        name: 'DK-MCP',
        url: `${canonicalOrigin}/`,
        inLanguage: ['da', 'en'],
        publisher: { '@id': 'https://skarnlabs.dk/#organization' },
      },
      {
        '@type': 'SoftwareApplication',
        name: 'DK-MCP',
        alternateName: 'DK-MCP (Denmark)',
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Cross-platform (Web, macOS, Linux, Windows)',
        softwareVersion: opts.version,
        license: 'https://opensource.org/licenses/MIT',
        url: `${canonicalOrigin}/`,
        image: ogImageUrl,
        screenshot: ogImageUrl,
        codeRepository: 'https://github.com/thrugz/dk-mcp',
        inLanguage: ['da', 'en'],
        description: c.description,
        featureList: [
          'Elpriser, CO2, Nettariffer (Energinet) & Fjernvarmepriser (Forsyningstilsynet)',
          'Boligsiden, BBR, Lejebolig & Realkredit',
          'DBA.dk, GulogGratis.dk & Bruun Rasmussen Auctions',
          'Theta (app.theta.dk Danish communities, local groups & events)',
          'Danske Priser (Prisjagt incl. Proshop, Komplett UCP, Elgiganten, Power & Danish mobile operators)',
          'Udinaturen Shelters, Arter.dk/Svampeatlas, 392 Danish Harbours & Bridges/Ferries',
          'FindSmiley (Fødevarestyrelsen), Min.Medicin.dk, Bibliotek.dk & Waste Sorting',
          'Motorregister (DMR nummerplade), CVR Register & Adressevælger (DAR)',
          'DMI Harmonie Weather, Sea Temp & Pollen/AQI',
          'Retsinformation (Danske Love), Domsdatabasen, Statstidende, EU TED Tenders, Folketinget & Danmarks Statistik',
          'Local mode for Bank (PSD2), Aula (MitID), Holdsport, Nemlig, Theta personal, Oase, Tradera & opt-in Facebook Marketplace',
        ],
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'DKK' },
        author: { '@id': 'https://skarnlabs.dk/#organization' },
      },
      {
        '@type': 'WebAPI',
        name: 'DK-MCP Streamable HTTP MCP Endpoint',
        url: mcpUrl,
        documentation: `${canonicalOrigin}/llms.txt`,
        termsOfService: 'https://github.com/thrugz/dk-mcp/blob/main/LICENSE',
        description:
          'Public stateless read-only Model Context Protocol server exposing 34 Danish public data modules (66 tools) with zero login, zero cookies, and zero user tracking.',
        provider: { '@id': 'https://skarnlabs.dk/#organization' },
      },
      {
        '@type': 'FAQPage',
        inLanguage: lang,
        mainEntity: faqEntries.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.a,
          },
        })),
      },
    ],
  });

  const pubToolCounts: Record<string, number> = {};
  for (const mod of Object.values(PUBLIC_TOOL_TO_MODULE)) {
    pubToolCounts[mod] = (pubToolCounts[mod] ?? 0) + 1;
  }
  const defaultCompactUrl = `${mcpUrl}/compact`;
  const PUBLIC_TILE_SPECS: ReadonlyArray<{
    mod: string;
    serviceKey: string;
    cat: 'daily' | 'shop' | 'home' | 'society';
    nameKey: keyof LandingCopy;
    descKey: keyof LandingCopy;
  }> = [
    { mod: 'elpriser', serviceKey: 'elpriser', cat: 'daily', nameKey: 'svcElName', descKey: 'svcElDesc' },
    { mod: 'vejr', serviceKey: 'vejr', cat: 'daily', nameKey: 'svcVejrName', descKey: 'svcVejrDesc' },
    { mod: 'priser', serviceKey: 'priser', cat: 'shop', nameKey: 'svcPriserName', descKey: 'svcPriserDesc' },
    { mod: 'dba', serviceKey: 'dba_public', cat: 'shop', nameKey: 'svcDbaPubName', descKey: 'svcDbaPubDesc' },
    { mod: 'theta', serviceKey: 'theta_public', cat: 'society', nameKey: 'svcThetaPubName', descKey: 'svcThetaPubDesc' },
    { mod: 'tilbud', serviceKey: 'tilbud', cat: 'shop', nameKey: 'svcTilbudName', descKey: 'svcTilbudDesc' },
    { mod: 'bolig', serviceKey: 'bolig', cat: 'home', nameKey: 'svcBoligName', descKey: 'svcBoligDesc' },
    { mod: 'cvr', serviceKey: 'cvr', cat: 'society', nameKey: 'svcCvrName', descKey: 'svcCvrDesc' },
    { mod: 'rema', serviceKey: 'rema', cat: 'shop', nameKey: 'svcRemaName', descKey: 'svcRemaDesc' },
    { mod: 'guloggratis', serviceKey: 'guloggratis', cat: 'shop', nameKey: 'svcGgName', descKey: 'svcGgDesc' },
    { mod: 'hav', serviceKey: 'hav', cat: 'daily', nameKey: 'svcHavName', descKey: 'svcHavDesc' },
    { mod: 'luft', serviceKey: 'luft', cat: 'daily', nameKey: 'svcLuftName', descKey: 'svcLuftDesc' },
    { mod: 'svoemmehal', serviceKey: 'svoemmehal', cat: 'daily', nameKey: 'svcSvoemName', descKey: 'svcSvoemDesc' },
    { mod: 'kalender', serviceKey: 'kalender', cat: 'daily', nameKey: 'svcKalName', descKey: 'svcKalDesc' },
    { mod: 'bil', serviceKey: 'bil', cat: 'home', nameKey: 'svcBilName', descKey: 'svcBilDesc' },
    { mod: 'adresser', serviceKey: 'adresser', cat: 'home', nameKey: 'svcAddrName', descKey: 'svcAddrDesc' },
    { mod: 'love', serviceKey: 'love', cat: 'home', nameKey: 'svcLoveName', descKey: 'svcLoveDesc' },
    { mod: 'dr', serviceKey: 'dr', cat: 'society', nameKey: 'svcDrName', descKey: 'svcDrDesc' },
    { mod: 'folketinget', serviceKey: 'folketinget', cat: 'society', nameKey: 'svcFtName', descKey: 'svcFtDesc' },
    { mod: 'dst', serviceKey: 'dst', cat: 'society', nameKey: 'svcDstName', descKey: 'svcDstDesc' },
    { mod: 'valuta', serviceKey: 'valuta', cat: 'shop', nameKey: 'svcValName', descKey: 'svcValDesc' },
    { mod: 'udinaturen', serviceKey: 'udinaturen', cat: 'daily', nameKey: 'svcUdinaturenName', descKey: 'svcUdinaturenDesc' },
    { mod: 'arter', serviceKey: 'arter', cat: 'daily', nameKey: 'svcArterName', descKey: 'svcArterDesc' },
    { mod: 'havne', serviceKey: 'havne', cat: 'daily', nameKey: 'svcHavneName', descKey: 'svcHavneDesc' },
    { mod: 'broer', serviceKey: 'broer', cat: 'daily', nameKey: 'svcBroerName', descKey: 'svcBroerDesc' },
    { mod: 'findsmiley', serviceKey: 'findsmiley', cat: 'society', nameKey: 'svcFindSmileyName', descKey: 'svcFindSmileyDesc' },
    { mod: 'domme', serviceKey: 'domme', cat: 'home', nameKey: 'svcDommeName', descKey: 'svcDommeDesc' },
    { mod: 'statstidende', serviceKey: 'statstidende', cat: 'home', nameKey: 'svcStatstidendeName', descKey: 'svcStatstidendeDesc' },
    { mod: 'energi', serviceKey: 'energi', cat: 'home', nameKey: 'svcEnergiName', descKey: 'svcEnergiDesc' },
    { mod: 'medicin', serviceKey: 'medicin', cat: 'daily', nameKey: 'svcMedicinName', descKey: 'svcMedicinDesc' },
    { mod: 'bibliotek', serviceKey: 'bibliotek', cat: 'shop', nameKey: 'svcBibliotekName', descKey: 'svcBibliotekDesc' },
    { mod: 'udbud', serviceKey: 'udbud', cat: 'society', nameKey: 'svcUdbudName', descKey: 'svcUdbudDesc' },
    { mod: 'auktioner', serviceKey: 'auktioner', cat: 'shop', nameKey: 'svcAuktionerName', descKey: 'svcAuktionerDesc' },
    { mod: 'affald', serviceKey: 'affald', cat: 'daily', nameKey: 'svcAffaldName', descKey: 'svcAffaldDesc' },
  ];
  const pubTilesHtml = PUBLIC_TILE_SPECS.map((t) => {
    const nameText = String(c[t.nameKey]);
    const descText = String(c[t.descKey]);
    return `              <div class="svc-btn svc-pick selected" role="checkbox" aria-checked="true" tabindex="0" data-cat="${t.cat}" data-pub-mod="${t.mod}" data-service="${t.serviceKey}" title="${escapeHtml(`${nameText} — ${descText}`)}">
                <span class="svc-head"><span class="svc-name"><span class="svc-dot" data-mod-dot="${t.mod}"></span><span data-i18n="${t.nameKey}">${nameText}</span></span><span class="svc-actions"><button class="svc-info-btn" type="button" data-service-info="${t.serviceKey}" aria-label="${escapeHtml(c.builderInfoAria)}" title="${escapeHtml(c.builderInfoAria)}">ⓘ</button><span class="svc-check" aria-hidden="true">✓</span></span></span>
                <span class="svc-desc" data-i18n="${t.descKey}">${descText}</span>
              </div>`;
  }).join('\n');

  const htmlHeadAndBody = `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${SKARNLABS_HEAD_ASSETS}
  <title>${escapeHtml(c.title)}</title>
  <meta name="application-name" content="DK-MCP" />
  <meta name="author" content="Skarnlabs" />
  <meta name="theme-color" content="#f8f8f5" />
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
  <meta name="description" content="${escapeHtml(metaDescription)}" />
  <meta name="keywords" content="${escapeHtml(c.seoKeywords)}" />
  <link rel="manifest" href="/site.webmanifest" />
  <link rel="canonical" href="${escapeHtml(canonicalPageUrl)}" />
  <link rel="alternate" hreflang="en" href="${escapeHtml(canonicalOrigin)}/?lang=en" />
  <link rel="alternate" hreflang="da" href="${escapeHtml(canonicalOrigin)}/?lang=da" />
  <link rel="alternate" hreflang="x-default" href="${escapeHtml(canonicalOrigin)}/" />
  <link rel="alternate" type="text/markdown" href="${escapeHtml(canonicalOrigin)}/index.md" title="Markdown version for AI agents" />
  <link rel="describedby" type="text/markdown" href="${escapeHtml(canonicalOrigin)}/llms.txt" />
  <meta property="og:site_name" content="DK-MCP" />
  <meta property="og:type" content="website" />
  <meta property="og:locale" content="${lang === 'da' ? 'da_DK' : 'en_GB'}" />
  <meta property="og:locale:alternate" content="${lang === 'da' ? 'en_GB' : 'da_DK'}" />
  <meta property="og:url" content="${escapeHtml(canonicalPageUrl)}" />
  <meta property="og:title" content="${escapeHtml(c.title)}" />
  <meta property="og:description" content="${escapeHtml(metaDescription)}" />
  <meta property="og:image" content="${escapeHtml(ogImageUrl)}" />
  <meta property="og:image:secure_url" content="${escapeHtml(ogImageUrl)}" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="${escapeHtml(c.ogImageAlt)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:url" content="${escapeHtml(canonicalPageUrl)}" />
  <meta name="twitter:title" content="${escapeHtml(c.title)}" />
  <meta name="twitter:description" content="${escapeHtml(metaDescription)}" />
  <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />
  <meta name="twitter:image:alt" content="${escapeHtml(c.ogImageAlt)}" />
  <script type="application/ld+json">${jsonLd}</script>
  <style>
    :root {
      --font-sans: "Schibsted Grotesk", "Helvetica Neue", Arial, sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace;
      --bg: #f8f8f5;
      --surface: #ffffff;
      --surface-soft: #f1f1ec;
      --line: #e5e5df;
      --line-strong: #d4d4cc;
      --ink: #141413;
      --muted: #666660;
      --sig: #EAFF00;
      --plate-bg: #161617;
      --on-dark: #f2f2ec;
      --on-dark-muted: rgba(242, 242, 236, 0.68);
      --ch: 10px;
      --ch-sm: 6px;
      --dur-fast: 140ms;
      --dur-mid: 260ms;
      --dur-slow: 420ms;
      --ease-out: cubic-bezier(.16, 1, .3, 1);
      --ease-spring: cubic-bezier(.34, 1.35, .64, 1);
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: var(--font-sans);
      -webkit-font-smoothing: antialiased;
      line-height: 1.55;
      scroll-behavior: smooth;
      overflow-x: clip;
    }
    a { color: inherit; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .wrap { position: relative; z-index: 1; max-width: 920px; margin: 0 auto; padding: 28px clamp(20px, 4vw, 44px) 96px; }
    ${SKARNLABS_SHARDS_CSS}

    .plate {
      background: var(--plate-bg);
      color: var(--sig);
      clip-path: polygon(0 0, calc(100% - var(--ch)) 0, 100% var(--ch), 100% 100%, var(--ch) 100%, 0 calc(100% - var(--ch)));
    }
    .plate-sm {
      clip-path: polygon(0 0, calc(100% - var(--ch-sm)) 0, 100% var(--ch-sm), 100% 100%, var(--ch-sm) 100%, 0 calc(100% - var(--ch-sm)));
    }

    /* Header */
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      padding-bottom: 24px;
      border-bottom: 1px solid var(--line);
    }
    .dk-brand {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      text-decoration: none;
      flex-shrink: 0;
      color: var(--ink);
      transition: opacity .15s ease;
    }
    .dk-brand:hover { text-decoration: none; opacity: 0.82; }
    .dk-brand:focus-visible { outline: 2px solid var(--ink); outline-offset: 4px; border-radius: 4px; }
    .dk-brand__title {
      font-family: var(--font-sans);
      font-weight: 800;
      font-size: 1.125rem;
      line-height: 1;
      letter-spacing: -0.025em;
      color: var(--ink);
    }
    .dk-brand__flag {
      display: block;
      width: 21px;
      height: 16px;
      border-radius: 2px;
      box-shadow: 0 0 0 1px rgba(20, 20, 19, 0.08);
      flex: none;
    }
    .mark__logo { height: 1.4em; width: auto; flex: none; display: block; transition: transform .35s cubic-bezier(.34,1.56,.64,1); }

    .nav { display: flex; gap: 22px; align-items: center; flex-wrap: nowrap; }
    .nav a {
      position: relative;
      font-size: 13.5px;
      font-weight: 500;
      color: var(--muted);
      text-decoration: none;
      white-space: nowrap;
      transition: color .15s ease;
    }
    .nav a::after {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      bottom: -3px;
      height: 1.5px;
      background: var(--ink);
      transform: scaleX(0);
      transform-origin: left;
      transition: transform .26s cubic-bezier(.16,1,.3,1);
    }
    .nav a:hover { color: var(--ink); text-decoration: none; }
    .nav a:hover::after { transform: scaleX(1); }
    .lang-switch { display: inline-flex; border: 1px solid var(--line); background: var(--surface); border-radius: 6px; overflow: hidden; flex-shrink: 0; }
    .lang-btn {
      background: transparent;
      color: var(--muted);
      border: 0;
      padding: 4px 8px;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      transition: background .2s ease, color .2s ease, transform .15s ease;
    }
    .lang-btn:active { transform: scale(0.93); }
    .lang-btn.active { background: var(--ink); color: var(--on-dark); }

    /* Hero — Option C: 3-size type scale + 4 Live Tiles as Stage Tabs */
    .hero { padding: 48px 0 0; scroll-margin-top: 200px; }
    section[id] { scroll-margin-top: 24px; }
    .hero-head { margin-bottom: 32px; }
    h1 {
      font-size: clamp(32px, 4.4vw, 42px);
      line-height: 1.08;
      letter-spacing: -0.035em;
      margin: 0 0 10px;
      font-weight: 800;
      color: var(--ink);
    }
    .stage-sub {
      margin: 0;
      font-size: 15px;
      color: var(--muted);
      max-width: 56ch;
    }

    .stage-wrap {
      display: grid;
      gap: 12px;
      margin-bottom: 0;
      overflow-anchor: none;
      animation: fadeLift .65s .08s cubic-bezier(.16,1,.3,1) both;
    }
    .stage {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 10px 28px rgba(20, 20, 19, 0.035);
    }
    .stage-prompt {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 15px 20px;
      border-bottom: 1px solid var(--line);
    }
    .decode-q {
      font-size: 15px;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: var(--ink);
      line-height: 1.35;
      min-height: 1.35em;
    }
    .stage-sig {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted);
      white-space: nowrap;
      flex-shrink: 0;
    }
    .stage-answer {
      position: relative;
      padding: 18px 20px 20px;
      background: #fcfcfa;
      overflow: hidden;
    }
    .stage-answer::before {
      content: "";
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 2px;
      background: linear-gradient(90deg, transparent 0%, rgba(234, 255, 0, 0.92) 38%, rgba(255, 122, 0, 0.55) 62%, transparent 100%);
      background-size: 200% 100%;
      opacity: 0;
      transition: opacity .35s ease;
      pointer-events: none;
    }
    .stage-answer.streaming::before {
      opacity: 1;
      animation: siriSheen 1.4s ease-in-out infinite;
    }
    @keyframes siriSheen {
      0% { background-position: 120% 0; }
      100% { background-position: -120% 0; }
    }
    @keyframes siriWord {
      0% { opacity: 0; filter: blur(5px); transform: translateY(3px); }
      55% { opacity: 0.92; filter: blur(0.5px); }
      100% { opacity: 1; filter: blur(0); transform: translateY(0); }
    }
    .siri-tok {
      display: inline-block;
      opacity: 0;
      filter: blur(5px);
      transform: translateY(3px);
      animation: siriWord .44s cubic-bezier(.16, 1, .3, 1) forwards;
      will-change: opacity, filter, transform;
    }
    .stage-out {
      margin: 0;
      font-family: var(--font-sans);
      font-size: 13.5px;
      font-variant-numeric: tabular-nums;
      line-height: 1.65;
      color: var(--ink);
      white-space: pre-wrap;
      height: 168px;
      min-height: 168px;
      max-height: 230px;
      overflow-y: auto;
    }
    .stage-out.muted { color: var(--muted); }
    .stage-out.fresh { animation: outReveal .28s cubic-bezier(.16,1,.3,1) both; }

    /* Active Live Tile Tab state */
    .hz-tile.on {
      background: var(--ink);
      color: var(--on-dark);
      border-color: var(--ink);
      box-shadow: 0 10px 24px rgba(20, 20, 19, 0.12);
    }
    .hz-tile.on .hz-label { color: var(--sig); }
    .hz-tile.on .hz-sub { color: rgba(242, 242, 236, 0.65); }
    .hz-tile.on .hz-sig { background: var(--sig); box-shadow: 0 0 0 3px rgba(234, 255, 0, 0.28); }
    .hz-tile.on::after { display: none; }

    /* Buttons */
    .btn {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      background: var(--ink);
      color: var(--on-dark);
      border: 0;
      border-radius: 8px;
      padding: 9px 16px;
      font-family: var(--font-sans);
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: transform var(--dur-mid) var(--ease-spring), opacity var(--dur-fast) ease, box-shadow var(--dur-mid) ease, background var(--dur-fast) ease;
    }
    .btn:hover { opacity: 0.92; transform: translateY(-1px); }
    .btn:active { transform: scale(0.96); }
    .btn:disabled { opacity: 0.4; cursor: not-allowed; transform: none; }
    .btn:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
    .btn.popped { animation: copyPop .42s var(--ease-spring); box-shadow: 0 0 0 3px rgba(234, 255, 0, 0.72); }
    .btn.ghost {
      background: transparent;
      color: var(--muted);
      border: 1px solid var(--line);
      padding: 7px 12px;
      font-family: var(--font-mono);
      font-size: 12px;
    }
    .btn.ghost:hover { color: var(--ink); border-color: var(--line-strong); opacity: 1; transform: translateY(-1px); }
    .eu-hero-link {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 500;
      color: var(--muted);
      text-decoration: none;
      white-space: nowrap;
      transition: color var(--dur-fast) ease;
    }
    .eu-hero-link:hover, .eu-hero-link:focus-visible { color: var(--ink); text-decoration: none; }
    .eu-hero-link:focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; border-radius: 4px; }
    .eu-ring-icon { flex-shrink: 0; opacity: 0.8; }

    /* Hero Connect Wizard */
    .wizard {
      position: relative;
      z-index: 4;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 12px;
      box-shadow: 0 10px 28px rgba(20, 20, 19, 0.035);
      overflow: visible;
      animation: fadeLift .65s .14s var(--ease-out) both;
    }
    .wiz-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 18px;
      border-bottom: 1px solid var(--line);
      border-radius: 11px 11px 0 0;
      background: #fcfcfa;
      min-height: 46px;
    }
    .wiz-top-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .wiz-back {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--ink);
      border-radius: 7px;
      padding: 4px 10px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: border-color var(--dur-fast) ease, background var(--dur-fast) ease, transform var(--dur-fast) var(--ease-spring);
    }
    .wiz-back:hover { border-color: var(--ink); background: var(--bg); transform: translateX(-2px); }
    .wiz-back:active { transform: scale(0.95); }
    .wiz-back[hidden] { display: none; }
    .wiz-crumbs {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      color: var(--muted);
      letter-spacing: 0.03em;
    }
    .wiz-crumb {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: var(--muted);
      background: transparent;
      border: 0;
      padding: 2px 4px;
      border-radius: 5px;
      font: inherit;
      white-space: nowrap;
      cursor: default;
      transition: color var(--dur-fast) ease;
    }
    .wiz-crumb.done { color: var(--ink); cursor: pointer; }
    .wiz-crumb.done:hover { text-decoration: underline; text-underline-offset: 2px; }
    .wiz-crumb.active { color: var(--ink); }
    .wiz-crumb-dot {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 17px;
      height: 17px;
      border-radius: 50%;
      border: 1px solid var(--line-strong);
      font-size: 10px;
      line-height: 1;
      transition: background var(--dur-mid) var(--ease-out), border-color var(--dur-mid) var(--ease-out), color var(--dur-mid) var(--ease-out);
    }
    .wiz-crumb.active .wiz-crumb-dot {
      background: var(--ink);
      border-color: var(--ink);
      color: var(--sig);
    }
    .wiz-crumb.done .wiz-crumb-dot {
      background: #16a34a;
      border-color: #16a34a;
      color: #ffffff;
    }
    .wiz-crumb-sep { color: var(--line-strong); }
    .wiz-crumb[hidden], .wiz-crumb-sep[hidden] { display: none; }

    .wiz-viewport {
      position: relative;
      overflow: visible;
      transition: height var(--dur-mid) var(--ease-out);
    }
    .wiz-viewport.animating { overflow: hidden; }
    .wiz-slide {
      display: none;
      padding: 18px;
    }
    .wiz-slide.active { display: block; }
    @keyframes wizSlideInNext {
      from { opacity: 0; transform: translateX(26px); }
      to { opacity: 1; transform: translateX(0); }
    }
    @keyframes wizSlideInPrev {
      from { opacity: 0; transform: translateX(-26px); }
      to { opacity: 1; transform: translateX(0); }
    }
    .wiz-slide.enter-next { animation: wizSlideInNext var(--dur-mid) var(--ease-out) both; }
    .wiz-slide.enter-prev { animation: wizSlideInPrev var(--dur-mid) var(--ease-out) both; }

    /* Slide 1: 3 direct Edition cards with token cost, verdict & hover explainer */
    .wiz-editions {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
    }
    .wiz-ed-card {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 6px;
      text-align: left;
      padding: 16px 16px 14px;
      border-radius: 10px;
      border: 1px solid var(--line);
      background: var(--bg);
      color: var(--ink);
      font-family: inherit;
      cursor: pointer;
      transition: transform var(--dur-mid) var(--ease-spring), border-color var(--dur-fast) ease, background var(--dur-fast) ease, box-shadow var(--dur-mid) ease;
    }
    .wiz-ed-card:hover {
      background: var(--surface);
      border-color: var(--ink);
      transform: translateY(-2px);
      box-shadow: 0 10px 24px rgba(20, 20, 19, 0.06);
      z-index: 6;
    }
    .wiz-ed-card:active { transform: translateY(0) scale(0.98); }
    .wiz-ed-card:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; z-index: 6; }
    .wiz-ed-card.featured {
      background: var(--plate-bg);
      color: var(--on-dark);
      border-color: var(--plate-bg);
    }
    .wiz-ed-card.featured:hover {
      background: #1f1f21;
      border-color: #1f1f21;
      box-shadow: 0 12px 28px rgba(20, 20, 19, 0.16);
    }
    .wiz-ed-head {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .wiz-ed-title {
      font-size: 16px;
      font-weight: 800;
      letter-spacing: -0.02em;
    }
    .wiz-ed-badge {
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      padding: 2px 7px;
      border-radius: 999px;
      background: var(--sig);
      color: var(--ink);
    }
    .wiz-ed-desc {
      font-size: 13px;
      color: var(--muted);
      line-height: 1.4;
    }
    .wiz-ed-card.featured .wiz-ed-desc { color: var(--on-dark-muted); }
    .wiz-ed-meta {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      margin-top: 4px;
    }
    .wiz-ed-cost {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .wiz-ed-card.featured .wiz-ed-cost { color: rgba(242, 242, 236, 0.8); }
    .wiz-verdict {
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 700;
      padding: 1.5px 7px;
      border-radius: 999px;
      line-height: 1.45;
      white-space: nowrap;
    }
    .wiz-verdict.lean {
      background: rgba(22, 163, 74, 0.12);
      color: #15803d;
    }
    .wiz-verdict.heavy {
      background: rgba(217, 119, 6, 0.14);
      color: #b45309;
    }
    .wiz-ed-card.featured .wiz-verdict.lean {
      background: rgba(34, 197, 94, 0.22);
      color: #86efac;
    }
    .wiz-ed-cta {
      margin-top: auto;
      padding-top: 6px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 700;
      color: var(--ink);
      transition: transform var(--dur-mid) var(--ease-spring);
    }
    .wiz-ed-card.featured .wiz-ed-cta { color: var(--sig); }
    .wiz-ed-card:hover .wiz-ed-cta { transform: translateX(3px); }

    /* Hover / focus explainer popovers (edition cards + verdict badges) */
    .wiz-ed-tip, .cost-pop {
      position: absolute;
      bottom: calc(100% + 9px);
      left: 0;
      padding: 10px 12px;
      background: rgba(255, 255, 255, 0.97);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      border: 1px solid var(--line-strong);
      border-radius: 10px;
      box-shadow: 0 12px 28px rgba(20, 20, 19, 0.11);
      color: var(--ink);
      font-family: var(--font-sans);
      font-size: 12px;
      font-weight: 400;
      line-height: 1.45;
      text-align: left;
      white-space: normal;
      pointer-events: none;
      opacity: 0;
      visibility: hidden;
      transform: translateY(4px);
      transition: opacity var(--dur-fast) ease, transform var(--dur-mid) var(--ease-out), visibility var(--dur-fast) ease;
      z-index: 30;
    }
    .wiz-ed-tip { right: 0; }
    .cost-pop { width: min(264px, calc(100vw - 44px)); }
    .wiz-ed-card:hover .wiz-ed-tip,
    .wiz-ed-card:focus-visible .wiz-ed-tip {
      opacity: 1;
      visibility: visible;
      transform: translateY(0);
    }
    .cost-tip-wrap {
      position: relative;
      display: inline-flex;
      align-items: center;
      cursor: help;
      border-radius: 999px;
      outline: none;
    }
    .cost-tip-wrap:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
    .cost-tip-wrap:hover .cost-pop,
    .cost-tip-wrap:focus-visible .cost-pop {
      opacity: 1;
      visibility: visible;
      transform: translateY(0);
    }

    /* Slide 2B: Full 33-Module Picker + Fast Starter Packs + Cost/Verdict Footer */
    .wiz-packs {
      display: flex;
      flex-wrap: nowrap;
      align-items: center;
      gap: 6px;
      margin-bottom: 12px;
      overflow-x: auto;
      scrollbar-width: none;
      -ms-overflow-style: none;
    }
    .wiz-packs::-webkit-scrollbar { display: none; }
    .wiz-mod-wrap {
      border: 1px solid var(--line);
      border-radius: 10px;
      background: var(--surface);
      max-height: 404px;
      overflow-x: hidden;
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: var(--line-strong) transparent;
      margin-bottom: 14px;
    }
    .wiz-mod-wrap .svc-grid {
      margin-right: -1px;
      margin-bottom: -1px;
    }
    .wiz-mod-wrap .svc-btn {
      padding: 11px 14px 12px;
    }
    .wiz-mod-wrap .svc-head { min-width: 0; }
    .wiz-mod-wrap .svc-name {
      font-size: 13px;
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
    }
    .wiz-mod-wrap .svc-name > span:last-child {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .wiz-mod-wrap .svc-desc {
      font-size: 12px;
      line-height: 1.38;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    .wiz-custom-foot {
      display: grid;
      gap: 11px;
    }
    .wiz-custom-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px 10px;
      flex-wrap: wrap;
    }
    .wiz-custom-meta {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      min-width: 0;
    }
    .wiz-custom-actions {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-left: auto;
    }

    /* Slide 2A / 3: Connect URL + Integrated Setup Guide */
    .wiz-connect-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 10px;
    }
    .wiz-connect-meta {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      min-width: 0;
    }
    .wiz-edition-tag {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 700;
      color: var(--ink);
    }
    .wiz-edition-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #16a34a;
      flex-shrink: 0;
    }
    .wiz-connect-cost {
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .wiz-connect-actions {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .wiz-link-btn {
      border: 0;
      background: transparent;
      color: var(--muted);
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      padding: 3px 4px;
      text-decoration: underline;
      text-underline-offset: 2px;
      transition: color var(--dur-fast) ease;
    }
    .wiz-link-btn:hover { color: var(--ink); }
    .wiz-link-btn[hidden] { display: none; }
    .wiz-url-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      background: var(--bg);
      border: 1px solid var(--line-strong);
      border-radius: 10px;
      padding: 6px 6px 6px 14px;
      margin-bottom: 16px;
      transition: border-color var(--dur-fast) ease, box-shadow var(--dur-mid) ease;
    }
    .wiz-url-bar:focus-within, .wiz-url-bar:hover {
      border-color: var(--ink);
      box-shadow: 0 6px 20px rgba(20, 20, 19, 0.05);
    }
    .url-box {
      flex: 1 1 180px;
      min-width: 0;
      font-family: var(--font-mono);
      font-size: 13px;
      color: var(--ink);
      user-select: all;
      overflow-x: auto;
      white-space: nowrap;
      padding: 5px 0;
      scrollbar-width: none;
    }
    .url-box::-webkit-scrollbar { display: none; }
    .wiz-guide {
      border-top: 1px solid var(--line);
      padding-top: 14px;
    }
    .wiz-guide-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 10px;
    }
    .wiz-guide-label {
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.07em;
      color: var(--muted);
    }
    .wiz-client-tabs {
      display: flex;
      flex-wrap: nowrap;
      align-items: center;
      gap: 5px;
      overflow-x: auto;
      scrollbar-width: none;
      -ms-overflow-style: none;
      -webkit-overflow-scrolling: touch;
      padding: 2px;
      margin: -2px;
    }
    .wiz-client-tabs::-webkit-scrollbar { display: none; }
    .wiz-client-tab {
      background: var(--bg);
      color: var(--muted);
      border: 1px solid var(--line);
      border-radius: 7px;
      padding: 5px 10px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      white-space: nowrap;
      flex-shrink: 0;
      cursor: pointer;
      transition: background var(--dur-fast) ease, color var(--dur-fast) ease, border-color var(--dur-fast) ease, transform var(--dur-fast) var(--ease-spring);
    }
    .wiz-client-tab:hover { color: var(--ink); border-color: var(--line-strong); }
    .wiz-client-tab:active { transform: scale(0.95); }
    .wiz-client-tab.active {
      background: var(--ink);
      color: var(--on-dark);
      border-color: var(--ink);
    }
    .wiz-guide-panel {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 10px;
      min-width: 0;
    }
    .wiz-guide-panel > div { min-width: 0; }
    .wiz-guide-panel.swap { animation: outReveal var(--dur-mid) var(--ease-out) both; }

    /* Kinetic editorial reveals */
    @keyframes maskRise {
      from { clip-path: inset(0 0 100% 0); transform: translateY(18px); opacity: 0; }
      to { clip-path: inset(0 0 0 0); transform: translateY(0); opacity: 1; }
    }
    @keyframes fadeLift {
      from { opacity: 0; transform: translateY(12px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @keyframes modalUnfold {
      from { opacity: 0; transform: translateY(18px) scale(0.975); clip-path: inset(8% 0 0 0 round 14px); }
      to { opacity: 1; transform: translateY(0) scale(1); clip-path: inset(0 0 0 0 round 14px); }
    }
    @keyframes outReveal {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @keyframes copyPop {
      0% { transform: scale(1); }
      40% { transform: scale(1.06); }
      100% { transform: scale(1); }
    }
    @keyframes hzPing {
      0%, 100% { box-shadow: 0 0 0 3px rgba(234, 255, 0, 0.72); transform: scale(1); }
      50% { box-shadow: 0 0 0 6px rgba(234, 255, 0, 0.14); transform: scale(1.12); }
    }
    @keyframes hzArrive {
      0% { transform: translateY(0) scale(1); }
      45% { transform: translateY(-2px) scale(1.015); }
      100% { transform: translateY(0) scale(1); }
    }
    @keyframes tabPop {
      0% { transform: scale(0.95); }
      60% { transform: scale(1.03); }
      100% { transform: scale(1); }
    }
    @keyframes sparkFly {
      0% { opacity: 1; transform: translate(0, 0) scale(1) rotate(0deg); }
      100% { opacity: 0; transform: translate(var(--dx), var(--dy)) scale(0.2) rotate(var(--rot)); }
    }
    .spark {
      position: fixed;
      width: 5px;
      height: 5px;
      pointer-events: none;
      z-index: 90;
      animation: sparkFly .52s var(--ease-out) forwards;
    }
    .hero h1 { animation: maskRise .75s var(--ease-out) both; }
    .hero .lead { animation: fadeLift .7s .1s var(--ease-out) both; }
    .horizon { animation: fadeLift .8s .3s var(--ease-out) both; }

    .reveal {
      opacity: 0;
      transform: translateY(16px);
      transition: opacity .65s cubic-bezier(.16,1,.3,1), transform .65s cubic-bezier(.16,1,.3,1);
    }
    .reveal.in { opacity: 1; transform: translateY(0); }
    .rule-draw {
      height: 1px;
      background: var(--line);
      transform-origin: left;
      transform: scaleX(0);
      transition: transform .9s cubic-bezier(.16,1,.3,1);
    }
    .rule-draw.in { transform: scaleX(1); }

    /* Live "Denmark, right now" Fading Carousel */
    .horizon {
      margin-top: 44px;
    }
    .horizon-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 12px;
      gap: 12px;
    }
    .horizon-carousel {
      position: relative;
      min-width: 0;
      max-width: 100%;
    }
    .horizon-grid {
      display: flex;
      gap: 10px;
      overflow-x: auto;
      overscroll-behavior-x: contain;
      scroll-behavior: smooth;
      scroll-snap-type: x proximity;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
      padding: 6px 56px 12px;
      margin: -6px 0 -12px;
      -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 54px, #000 calc(100% - 54px), transparent 100%);
      mask-image: linear-gradient(to right, transparent 0%, #000 54px, #000 calc(100% - 54px), transparent 100%);
    }
    .horizon-grid::-webkit-scrollbar { display: none; }
    .hz-nav {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      z-index: 3;
      width: 30px;
      height: 30px;
      border-radius: 999px;
      border: 1px solid var(--line-strong);
      background: rgba(255, 255, 255, 0.92);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      color: var(--ink);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      line-height: 1;
      cursor: pointer;
      box-shadow: 0 4px 12px rgba(20, 20, 19, 0.08);
      opacity: 0.78;
      transition: opacity .2s ease, transform .2s cubic-bezier(.34,1.56,.64,1), background .15s ease, color .15s ease, border-color .15s ease;
    }
    .hz-nav:hover { opacity: 1; background: var(--ink); color: var(--on-dark); border-color: var(--ink); transform: translateY(-50%) scale(1.06); }
    .hz-nav:active { transform: translateY(-50%) scale(0.94); }
    .hz-nav:focus-visible { opacity: 1; outline: 2px solid var(--ink); outline-offset: 2px; }
    .hz-prev { left: 4px; }
    .hz-next { right: 4px; }
    .hz-tile {
      position: relative;
      flex: 0 0 208px;
      scroll-snap-align: center;
      text-align: left;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 10px;
      padding: 15px 16px;
      cursor: pointer;
      font-family: inherit;
      color: var(--ink);
      overflow: hidden;
      transition: transform .24s cubic-bezier(.34,1.56,.64,1), border-color .2s ease, box-shadow .24s ease;
    }
    .hz-tile::after {
      content: "";
      position: absolute;
      left: 0;
      bottom: 0;
      width: 100%;
      height: 2px;
      background: var(--ink);
      transform: scaleX(0);
      transform-origin: left;
      transition: transform .32s cubic-bezier(.16,1,.3,1);
    }
    .hz-tile:hover {
      transform: translateY(-3px);
      border-color: var(--line-strong);
      box-shadow: 0 10px 24px rgba(20, 20, 19, 0.05);
    }
    .hz-tile:active { transform: translateY(-1px) scale(0.98); }
    .hz-tile:hover::after { transform: scaleX(1); }
    .hz-tile.arrived { animation: hzArrive .48s cubic-bezier(.34,1.56,.64,1); }
    .hz-label {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.07em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 8px;
    }
    .hz-sig {
      width: 6px;
      height: 6px;
      flex-shrink: 0;
      border-radius: 50%;
      background: var(--line-strong);
      transition: background .4s ease, box-shadow .4s ease;
    }
    .hz-tile.live .hz-sig {
      background: #141413;
      box-shadow: 0 0 0 3px rgba(234, 255, 0, 0.75);
      animation: hzPing 3.2s ease-in-out infinite;
    }
    .hz-val {
      font-size: 20px;
      font-weight: 800;
      letter-spacing: -0.025em;
      line-height: 1.15;
      min-height: 24px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      transition: opacity .35s ease, transform .35s cubic-bezier(.16,1,.3,1);
    }
    .hz-val.updating { opacity: 0.35; transform: translateY(4px); }
    .hz-sub {
      margin-top: 4px;
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Quiet Live Try */
    .try-box {
      margin-top: 48px;
      padding-top: 32px;
    }
    .section-kicker {
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 14px;
    }
    .demo-tabs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px; }
    .demo-tab {
      background: var(--surface);
      color: var(--ink);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 8px 13px;
      font-family: var(--font-sans);
      font-size: 13.5px;
      font-weight: 500;
      cursor: pointer;
      transition: transform .2s cubic-bezier(.34,1.56,.64,1), border-color .15s ease, background .15s ease, color .15s ease;
    }
    .demo-tab:hover { border-color: var(--line-strong); background: var(--surface-soft); transform: translateY(-2px); }
    .demo-tab:active { transform: scale(0.95); }
    .demo-tab.running { background: var(--ink); color: var(--on-dark); border-color: var(--ink); animation: tabPop .3s cubic-bezier(.34,1.56,.64,1); }
    .demo-out {
      background: var(--surface);
      color: var(--ink);
      border: 1px solid var(--line);
      border-radius: 10px;
      padding: 16px 18px;
      font-family: var(--font-mono);
      font-size: 12.5px;
      line-height: 1.6;
      white-space: pre-wrap;
      min-height: 76px;
      margin: 0;
      overflow-x: auto;
    }
    .demo-out.muted { color: var(--muted); }
    .demo-out.fresh { animation: outReveal .32s cubic-bezier(.16,1,.3,1) both; }

    /* Ready-made Flows & Skills */
    .flow-featured {
      margin: 0 0 18px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .flow-feat-card {
      position: relative;
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 12px 20px;
      align-items: center;
      width: 100%;
      background: var(--surface);
      border: 1px solid var(--ink);
      border-radius: 14px;
      padding: 20px 22px;
      text-align: left;
      font-family: inherit;
      color: var(--ink);
      cursor: pointer;
      transition: transform .22s cubic-bezier(.16,1,.3,1), box-shadow .22s ease, border-color .22s ease;
    }
    .flow-feat-card:hover {
      transform: translateY(-2px);
      box-shadow: 0 10px 26px rgba(20, 20, 19, 0.08);
    }
    .flow-feat-main { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
    .flow-feat-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 12px;
      font-family: var(--font-mono);
      font-size: 10.5px;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: var(--muted);
    }
    .flow-feat-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(217, 56, 41, 0.09);
      color: #b5271a;
      font-weight: 600;
    }
    .flow-feat-pill::before {
      content: "";
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #d93829;
      flex-shrink: 0;
    }
    .flow-feat-title {
      font-weight: 700;
      font-size: 18px;
      letter-spacing: -0.02em;
      line-height: 1.25;
    }
    .flow-feat-reason {
      font-size: 13.5px;
      color: var(--muted);
      line-height: 1.48;
      max-width: 66ch;
    }
    .flow-feat-chain {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--ink);
      opacity: 0.72;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .flow-feat-cta {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 14px;
      border-radius: 999px;
      background: var(--ink);
      color: #fff;
      font-size: 12.5px;
      font-weight: 600;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .flow-feat-also {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      color: var(--muted);
    }
    .flow-feat-also-label {
      font-family: var(--font-mono);
      font-size: 10.5px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .flow-feat-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 11px;
      border-radius: 999px;
      border: 1px solid var(--line-strong);
      background: var(--surface);
      color: var(--ink);
      font-family: inherit;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: border-color .18s ease, background .18s ease;
    }
    .flow-feat-chip:hover { border-color: var(--ink); background: var(--surface-soft); }
    .flow-feat-chip-tag { color: var(--muted); font-size: 11.5px; }
    @media (max-width: 720px) {
      .flow-feat-card { grid-template-columns: minmax(0, 1fr); padding: 16px; }
      .flow-feat-cta { justify-self: start; }
    }
    .flow-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
    }
    .flow-card {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-width: 0;
      max-width: 100%;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 12px;
      padding: 18px 18px 16px;
      text-align: left;
      font-family: inherit;
      color: var(--ink);
      cursor: pointer;
      transition: border-color .22s ease, transform .22s cubic-bezier(.16,1,.3,1), box-shadow .22s ease;
    }
    .flow-card.local { background: var(--surface-soft); }
    .flow-card:hover {
      border-color: var(--ink);
      transform: translateY(-2px);
      box-shadow: 0 8px 22px rgba(20, 20, 19, 0.05);
    }
    .flow-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      min-width: 0;
      font-family: var(--font-mono);
      font-size: 10.5px;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: var(--muted);
    }
    .flow-meta > span:last-child {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .flow-scope {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .flow-scope::before {
      content: "";
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #16a34a;
      flex-shrink: 0;
    }
    .flow-card.local .flow-scope::before { background: var(--muted); }
    .flow-title { font-weight: 700; font-size: 15px; letter-spacing: -0.015em; line-height: 1.25; }
    .flow-desc { font-size: 13px; color: var(--muted); line-height: 1.45; flex: 1; }
    .flow-chain {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--ink);
      opacity: 0.72;
      padding-top: 8px;
      border-top: 1px solid var(--line);
      min-width: 0;
      max-width: 100%;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .flows-foot {
      margin: 16px 0 0;
      font-size: 13px;
      color: var(--muted);
    }
    .flows-foot code { font-family: var(--font-mono); color: var(--ink); font-size: 12px; }
    .flows-foot a { color: var(--ink); font-weight: 600; text-decoration: none; border-bottom: 1px solid var(--line-strong); }
    .flows-foot a:hover { border-bottom-color: var(--ink); }
    @media (max-width: 960px) { .flow-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 640px) { .flow-grid { grid-template-columns: minmax(0, 1fr); } }

    /* Why use an MCP? (Simple explainer + whimsical plug-in animation) */
    .why-stage {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 12px;
      overflow: hidden;
      margin-bottom: 16px;
      box-shadow: 0 10px 28px rgba(20, 20, 19, 0.03);
    }
    .why-stage-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding: 12px 16px;
      border-bottom: 1px solid var(--line);
      background: var(--surface-soft);
    }
    .why-stage-status {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      color: var(--ink);
      letter-spacing: 0.02em;
    }
    .why-stage-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #16a34a;
      box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.16);
      flex-shrink: 0;
      transition: background .2s ease, box-shadow .2s ease;
    }
    .why-stage[data-plugged="false"] .why-stage-dot {
      background: var(--muted);
      box-shadow: 0 0 0 3px rgba(102, 102, 96, 0.14);
    }
    .why-stage-toggle {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 3px;
      border-radius: 8px;
      background: var(--surface);
      border: 1px solid var(--line);
    }
    .why-tog-btn {
      border: 0;
      border-radius: 6px;
      padding: 5px 10px;
      background: transparent;
      color: var(--muted);
      font-family: var(--font-sans);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background var(--dur-fast) ease, color var(--dur-fast) ease;
    }
    .why-tog-btn:hover { color: var(--ink); }
    .why-tog-btn:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
    .why-tog-btn.on {
      background: var(--ink);
      color: var(--on-dark);
    }
    .why-scene-wrap {
      padding: 18px 18px 10px;
      background: radial-gradient(circle at 50% 48%, rgba(234, 255, 0, 0.08), transparent 54%), var(--surface);
      transition: background .35s ease;
    }
    .why-stage[data-plugged="false"] .why-scene-wrap {
      background: var(--surface);
    }
    .why-svg {
      display: block;
      width: 100%;
      height: auto;
      overflow: visible;
      user-select: none;
    }
    .why-stage-caption {
      margin: 0;
      padding: 11px 16px 13px;
      border-top: 1px solid var(--line);
      font-size: 13px;
      color: var(--muted);
      line-height: 1.5;
    }

    /* Whimsical SVG state transitions & gentle loop animations */
    .why-bot {
      transform-box: fill-box;
      transform-origin: center;
      animation: whyBotBob 3.6s ease-in-out infinite;
    }
    .why-stage[data-plugged="false"] .why-bot {
      animation: whyBotBobSlow 4.8s ease-in-out infinite;
    }
    .why-eye {
      transform-box: fill-box;
      transform-origin: center;
      animation: whyBlink 4.6s ease-in-out infinite;
    }
    .why-antenna-tip {
      fill: var(--sig);
      stroke: var(--ink);
      transition: fill .28s ease, stroke .28s ease;
    }
    .why-stage[data-plugged="false"] .why-antenna-tip {
      fill: var(--line-strong);
      stroke: var(--muted);
    }
    .why-face-on, .why-bubble-on {
      opacity: 1;
      transform: translateY(0) scale(1);
      transform-box: fill-box;
      transform-origin: center bottom;
      transition: opacity .26s ease, transform .36s var(--ease-spring);
    }
    .why-stage[data-plugged="false"] .why-face-on,
    .why-stage[data-plugged="false"] .why-bubble-on {
      opacity: 0;
      transform: translateY(4px) scale(0.92);
      pointer-events: none;
    }
    .why-face-off, .why-bubble-off, .why-qmarks {
      opacity: 0;
      transform: translateY(4px) scale(0.92);
      transform-box: fill-box;
      transform-origin: center bottom;
      transition: opacity .26s ease, transform .36s var(--ease-spring);
      pointer-events: none;
    }
    .why-stage[data-plugged="false"] .why-face-off,
    .why-stage[data-plugged="false"] .why-bubble-off,
    .why-stage[data-plugged="false"] .why-qmarks {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    .why-bubble-on {
      animation: whyBubbleFloat 4.2s ease-in-out infinite;
    }
    .why-q1 { animation: whyQFloat 2.4s ease-in-out infinite; }
    .why-q2 { animation: whyQFloat 2.4s 0.7s ease-in-out infinite; }

    .why-plug-group {
      cursor: pointer;
      transform-box: fill-box;
      transform-origin: center;
      transform: translate(0, 0) rotate(0deg);
      transition: transform .48s var(--ease-spring);
    }
    .why-plug-group:focus-visible { outline: none; }
    .why-plug-group:focus-visible .why-plug-body { stroke-width: 2.6; }
    .why-plug-group:hover .why-plug-body { fill: #fcfcf7; }
    .why-stage[data-plugged="false"] .why-plug-group {
      transform: translate(-34px, 12px) rotate(-10deg);
    }
    .why-plug-stripe {
      fill: var(--sig);
      transition: fill .25s ease, opacity .25s ease;
    }
    .why-stage[data-plugged="false"] .why-plug-stripe {
      fill: var(--line-strong);
      opacity: 0.5;
    }
    .why-cord-on {
      opacity: 1;
      transition: opacity .22s ease;
    }
    .why-stage[data-plugged="false"] .why-cord-on { opacity: 0; }
    .why-cord-off {
      opacity: 0;
      transition: opacity .22s ease;
    }
    .why-stage[data-plugged="false"] .why-cord-off { opacity: 1; }

    .why-socket-glow {
      fill: var(--sig);
      opacity: 0.95;
      transition: opacity .25s ease, fill .25s ease;
    }
    .why-stage[data-plugged="false"] .why-socket-glow {
      fill: var(--line);
      opacity: 0.45;
    }
    .why-hub-led {
      fill: #16a34a;
      animation: whyLedPulse 2.4s ease-in-out infinite;
      transition: fill .25s ease;
    }
    .why-stage[data-plugged="false"] .why-hub-led {
      fill: var(--muted);
      animation: none;
    }

    .why-sparks {
      transform-box: fill-box;
      transform-origin: center;
      animation: whySparkTwinkle 2.8s ease-in-out infinite;
      transition: opacity .2s ease;
    }
    .why-stage[data-plugged="false"] .why-sparks {
      opacity: 0;
      animation: none;
    }

    .why-pulse-main {
      stroke-dasharray: 16 84;
      stroke-dashoffset: 100;
      animation: whyFlowFwd 2.8s cubic-bezier(.4, 0, .2, 1) infinite;
    }
    .why-pulse-return {
      stroke-dasharray: 14 86;
      stroke-dashoffset: 0;
      animation: whyFlowBack 2.8s 1.35s cubic-bezier(.4, 0, .2, 1) infinite;
    }
    .why-branch-pulse {
      stroke-dasharray: 18 82;
      stroke-dashoffset: 100;
      animation: whyFlowFwd 2.8s cubic-bezier(.4, 0, .2, 1) infinite;
    }
    .why-branch-pulse.b1 { animation-delay: 0.32s; }
    .why-branch-pulse.b2 { animation-delay: 0.52s; }
    .why-branch-pulse.b3 { animation-delay: 0.72s; }
    .why-branch-back {
      stroke-dasharray: 16 84;
      stroke-dashoffset: 0;
      animation: whyFlowBack 2.8s cubic-bezier(.4, 0, .2, 1) infinite;
    }
    .why-branch-back.b1 { animation-delay: 1.05s; }
    .why-branch-back.b2 { animation-delay: 1.2s; }
    .why-branch-back.b3 { animation-delay: 1.35s; }

    .why-stage[data-plugged="false"] .why-pulse-main,
    .why-stage[data-plugged="false"] .why-pulse-return,
    .why-stage[data-plugged="false"] .why-branch-pulse,
    .why-stage[data-plugged="false"] .why-branch-back {
      opacity: 0;
      animation: none;
    }

    .why-src {
      transform-box: fill-box;
      transform-origin: center;
      transition: opacity .28s ease;
    }
    .why-src.s1 { animation: whyChipNudge 2.8s 0.85s ease-in-out infinite; }
    .why-src.s2 { animation: whyChipNudge 2.8s 1.05s ease-in-out infinite; }
    .why-src.s3 { animation: whyChipNudge 2.8s 1.25s ease-in-out infinite; }
    .why-stage[data-plugged="false"] .why-src {
      opacity: 0.48;
      animation: none;
    }

    .why-points {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
    }
    .why-point {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 12px;
      padding: 18px 18px 16px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .why-point-num {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 700;
      color: var(--muted);
      letter-spacing: 0.06em;
    }
    .why-point h3 {
      margin: 0;
      font-size: 15px;
      font-weight: 700;
      letter-spacing: -0.015em;
      line-height: 1.3;
    }
    .why-point p {
      margin: 0;
      font-size: 13.5px;
      color: var(--muted);
      line-height: 1.5;
    }

    @keyframes whyBotBob {
      0%, 100% { transform: translateY(0px); }
      50% { transform: translateY(-3px); }
    }
    @keyframes whyBotBobSlow {
      0%, 100% { transform: translateY(0px) rotate(0deg); }
      50% { transform: translateY(-2px) rotate(-1.2deg); }
    }
    @keyframes whyBlink {
      0%, 44%, 52%, 100% { transform: scaleY(1); }
      48% { transform: scaleY(0.12); }
    }
    @keyframes whyBubbleFloat {
      0%, 100% { transform: translateY(0px); }
      55% { transform: translateY(-2.5px); }
    }
    @keyframes whyQFloat {
      0%, 100% { transform: translateY(0px); opacity: 0.55; }
      50% { transform: translateY(-5px); opacity: 1; }
    }
    @keyframes whySparkTwinkle {
      0%, 100% { opacity: 0.15; transform: scale(0.84); }
      18% { opacity: 1; transform: scale(1.08); }
      38% { opacity: 0.2; transform: scale(0.9); }
      68% { opacity: 0.95; transform: scale(1.04); }
    }
    @keyframes whyLedPulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.45; }
    }
    @keyframes whyFlowFwd {
      0% { stroke-dashoffset: 116; opacity: 0; }
      10% { opacity: 1; }
      60% { stroke-dashoffset: -16; opacity: 1; }
      72%, 100% { stroke-dashoffset: -16; opacity: 0; }
    }
    @keyframes whyFlowBack {
      0% { stroke-dashoffset: -16; opacity: 0; }
      10% { opacity: 1; }
      60% { stroke-dashoffset: 116; opacity: 1; }
      72%, 100% { stroke-dashoffset: 116; opacity: 0; }
    }
    @keyframes whyChipNudge {
      0%, 100% { transform: translateX(0px); }
      14% { transform: translateX(3px); }
      28% { transform: translateX(0px); }
    }
    @media (max-width: 760px) {
      .why-points { grid-template-columns: minmax(0, 1fr); }
      .why-scene-wrap { padding: 14px 10px 8px; }
    }

    /* Services Directory */
    section { margin-top: 72px; }
    h2 { font-size: clamp(24px, 3.2vw, 30px); letter-spacing: -0.028em; margin: 0 0 8px; font-weight: 800; line-height: 1.15; }
    .section-sub { color: var(--muted); font-size: 15.5px; margin: 0 0 28px; max-width: 58ch; }

    .services-stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; }
    .card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 24px; min-width: 0; }
    .card.soft { background: var(--surface-soft); }
    .card-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 14px 24px;
      flex-wrap: wrap;
      margin-bottom: 18px;
    }
    .card-head-copy { min-width: 0; flex: 1 1 240px; }
    .card-tag {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.07em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 6px;
    }
    .card h3 { margin: 0 0 4px; font-size: 18px; letter-spacing: -0.02em; font-weight: 700; }
    .card-sub { font-size: 13.5px; color: var(--muted); margin: 0; }
    .local-install { flex: 1 1 400px; max-width: 470px; min-width: 0; }
    .local-install .install-note { margin-bottom: 0; }

    .install-row {
      display: flex;
      gap: 8px;
      align-items: center;
      min-width: 0;
      max-width: 100%;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 6px 6px 6px 12px;
      margin-bottom: 8px;
    }
    pre.cmd {
      margin: 0;
      min-width: 0;
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--ink);
      overflow-x: auto;
      flex: 1;
      white-space: nowrap;
    }
    .install-note { font-size: 12px; color: var(--muted); margin: 0 0 16px; }
    .install-note code { font-family: var(--font-mono); color: var(--ink); }

    .svc-filters {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: nowrap;
      overflow-x: auto;
      scrollbar-width: none;
      -ms-overflow-style: none;
      -webkit-overflow-scrolling: touch;
      padding: 2px;
      margin: -2px -2px 14px;
    }
    .svc-filters::-webkit-scrollbar { display: none; }
    .svc-filter {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: var(--bg);
      color: var(--muted);
      border: 1px solid var(--line);
      border-radius: 999px;
      padding: 6px 11px;
      min-height: 34px;
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background .16s ease, color .16s ease, border-color .16s ease;
    }
    .svc-filter:hover { color: var(--ink); border-color: var(--line-strong); }
    .svc-filter:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
    .svc-filter.on {
      background: var(--ink);
      color: var(--on-dark);
      border-color: var(--ink);
    }
    .svc-filter-count {
      font-family: var(--font-mono);
      font-size: 11px;
      opacity: 0.7;
    }

    .svc-grid-wrap {
      margin: 0 -24px -24px;
      border-top: 1px solid var(--line);
      border-radius: 0 0 11px 11px;
      overflow: hidden;
    }
    .svc-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      margin-right: -1px;
      margin-bottom: -1px;
    }
    .svc-btn {
      position: relative;
      width: 100%;
      min-width: 0;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      gap: 4px;
      padding: 14px 18px 15px;
      border: 0;
      border-right: 1px solid var(--line);
      border-bottom: 1px solid var(--line);
      background: transparent;
      color: var(--ink);
      cursor: pointer;
      text-align: left;
      text-decoration: none;
      font-family: inherit;
      transition: background .16s ease;
    }
    .svc-btn:hover { background: var(--bg); text-decoration: none; }
    .card.soft .svc-btn:hover { background: rgba(255, 255, 255, 0.58); }
    .svc-btn:focus-visible { outline: 2px solid var(--ink); outline-offset: -2px; background: var(--bg); }
    .svc-btn:hover .svc-arrow, .svc-btn:focus-visible .svc-arrow { transform: translateX(3px); color: var(--ink); }
    .svc-btn[hidden] { display: none; }
    .svc-head {
      width: 100%;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .svc-name {
      font-weight: 600;
      font-size: 13.5px;
      line-height: 1.3;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }
    .svc-desc { font-size: 12.5px; line-height: 1.42; color: var(--muted); display: block; }
    .svc-arrow { font-size: 13px; color: var(--muted); flex-shrink: 0; transition: transform .18s cubic-bezier(.16,1,.3,1), color .16s ease; }
    .svc-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--line-strong);
      flex-shrink: 0;
      transition: background .25s ease;
    }
    .svc-dot.ok { background: #1e9e56; }
    .svc-dot.degraded { background: #d97706; }

    /* 1-line live proof strip directly beneath the Live Stage */
    .proof-strip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px 14px;
      flex-wrap: wrap;
      margin-top: 12px;
      padding: 9px 14px;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 10px;
      animation: fadeLift .65s .12s var(--ease-out) both;
      transition: border-color var(--dur-fast) ease, box-shadow var(--dur-mid) ease;
    }
    .proof-strip:hover {
      border-color: var(--line-strong);
      box-shadow: 0 6px 18px rgba(20, 20, 19, 0.04);
    }
    .proof-items {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px 12px;
      min-width: 0;
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .proof-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .proof-item strong { color: var(--ink); font-weight: 700; }
    .proof-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--line-strong);
      flex-shrink: 0;
      transition: background var(--dur-mid) ease, box-shadow var(--dur-mid) ease;
    }
    .proof-dot.ok {
      background: #16a34a;
      box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.16);
    }
    .proof-dot.degraded {
      background: #d97706;
      box-shadow: 0 0 0 3px rgba(217, 119, 6, 0.18);
    }
    .proof-sep { color: var(--line-strong); }
    .proof-link {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      color: var(--ink);
      text-decoration: underline;
      text-underline-offset: 2px;
      white-space: nowrap;
      flex-shrink: 0;
      transition: opacity var(--dur-fast) ease;
    }
    .proof-link:hover { opacity: 0.7; }
    .proof-link:focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; border-radius: 4px; }

    /* Starter pack pills & tactile selectable module tiles */
    .connect-section { margin-top: 32px; }
    .local-section { margin-top: 48px; }
    .connect-section .section-sub, .local-section .section-sub { margin-bottom: 18px; }
    .bundle-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 11px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--ink);
      font-family: var(--font-sans);
      font-size: 12px;
      font-weight: 500;
      line-height: 1.25;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background var(--dur-fast) ease, color var(--dur-fast) ease, border-color var(--dur-fast) ease, transform var(--dur-fast) var(--ease-spring);
    }
    .bundle-pill:hover { border-color: var(--ink); background: var(--bg); }
    .bundle-pill:active { transform: scale(0.96); }
    .bundle-pill.active {
      background: var(--ink);
      color: var(--on-dark);
      border-color: var(--ink);
    }
    .bundle-util {
      margin-left: auto;
      flex-shrink: 0;
      background: transparent;
      border: 0;
      color: var(--muted);
      font-family: var(--font-mono);
      font-size: 11.5px;
      cursor: pointer;
      padding: 6px 8px;
      text-decoration: underline;
      text-underline-offset: 2px;
      white-space: nowrap;
    }
    .bundle-util:hover { color: var(--ink); }

    /* Tactile selectable tile + flash animations */
    @keyframes tileFlashOn {
      0% { background: rgba(234, 255, 0, 0.42); box-shadow: inset 0 0 0 2px rgba(22, 163, 74, 0.72); }
      100% { background: rgba(22, 163, 74, 0.055); box-shadow: inset 0 0 0 0 transparent; }
    }
    @keyframes tileFlashOff {
      0% { background: rgba(20, 20, 19, 0.08); }
      100% { background: transparent; }
    }
    @keyframes checkPop {
      0% { transform: scale(0.55); }
      55% { transform: scale(1.22); }
      100% { transform: scale(1); }
    }
    @keyframes urlFlash {
      0% { background: rgba(22, 163, 74, 0.22); border-color: #16a34a; box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.16); }
      100% { background: var(--bg); border-color: var(--line); box-shadow: 0 0 0 0 transparent; }
    }
    .svc-pick {
      user-select: none;
      transition: background var(--dur-fast) ease, opacity var(--dur-fast) ease;
    }
    .svc-pick.selected {
      background: rgba(22, 163, 74, 0.06);
    }
    .svc-pick.selected:hover {
      background: rgba(22, 163, 74, 0.1);
    }
    .svc-pick:not(.selected) {
      opacity: 0.86;
    }
    .svc-pick:not(.selected):hover {
      opacity: 1;
    }
    .svc-pick.flash-on {
      animation: tileFlashOn .42s var(--ease-out);
    }
    .svc-pick.flash-off {
      animation: tileFlashOff .28s ease-out;
    }
    .svc-actions {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .svc-info-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      border: 1px solid transparent;
      background: transparent;
      color: var(--muted);
      font-size: 12px;
      line-height: 1;
      cursor: pointer;
      padding: 0;
      transition: color var(--dur-fast) ease, border-color var(--dur-fast) ease, background var(--dur-fast) ease;
    }
    .svc-info-btn:hover {
      color: var(--ink);
      border-color: var(--line-strong);
      background: var(--surface);
    }
    .svc-check {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 19px;
      height: 19px;
      border-radius: 5px;
      border: 1.5px solid var(--line-strong);
      background: var(--surface);
      color: transparent;
      font-size: 11px;
      font-weight: 800;
      line-height: 1;
      transition: background var(--dur-fast) ease, border-color var(--dur-fast) ease, color var(--dur-fast) ease, transform .18s var(--ease-spring);
    }
    .svc-pick.selected .svc-check {
      background: #16a34a;
      border-color: #16a34a;
      color: #ffffff;
    }
    .svc-pick.flash-on .svc-check {
      animation: checkPop .28s var(--ease-spring);
    }

    /* Token budget badge, animated fill bar & mode toggle inside wizard */
    .budget-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 700;
      padding: 2.5px 8px;
      border-radius: 999px;
      background: rgba(22, 163, 74, 0.12);
      color: #15803d;
      white-space: nowrap;
      transition: background var(--dur-fast) ease, color var(--dur-fast) ease;
    }
    .budget-badge.good { background: rgba(20, 20, 19, 0.08); color: var(--ink); }
    .budget-badge.heavy { background: rgba(217, 119, 6, 0.14); color: #b45309; }
    .budget-stats {
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 600;
      color: var(--ink);
      font-variant-numeric: tabular-nums;
    }
    .budget-track {
      height: 4px;
      border-radius: 999px;
      background: var(--line);
      overflow: hidden;
    }
    .budget-fill {
      height: 100%;
      border-radius: 999px;
      background: #16a34a;
      width: 6%;
      transition: width var(--dur-mid) var(--ease-out), background var(--dur-fast) ease;
    }
    .budget-fill.good { background: var(--ink); }
    .budget-fill.heavy { background: #d97706; }
    .mode-switch {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 3px;
      border-radius: 8px;
      background: var(--bg);
      border: 1px solid var(--line);
    }
    .mode-opt {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      border: 0;
      border-radius: 6px;
      padding: 6px 8px;
      background: transparent;
      color: var(--muted);
      font-family: var(--font-sans);
      font-size: 12px;
      font-weight: 600;
      line-height: 1.2;
      cursor: pointer;
      transition: background var(--dur-fast) ease, color var(--dur-fast) ease, box-shadow var(--dur-fast) ease;
      white-space: nowrap;
    }
    .mode-opt:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
    .mode-opt .mode-sep,
    .mode-opt .mode-count {
      font-family: var(--font-sans);
      font-size: 12px;
      font-weight: 400;
      font-variant-numeric: tabular-nums;
      opacity: 0.78;
    }
    .mode-opt .mode-sep[hidden],
    .mode-opt .mode-count:empty { display: none; }
    .mode-opt:hover { color: var(--ink); }
    .mode-opt.on {
      background: var(--ink);
      color: var(--on-dark);
    }
    .mode-opt.on .mode-sep,
    .mode-opt.on .mode-count { opacity: 0.76; }
    .mode-opt.nudge {
      background: rgba(217, 119, 6, 0.11);
      color: #92400e;
      box-shadow: inset 0 0 0 1px rgba(217, 119, 6, 0.36);
    }
    .mode-opt.nudge:hover {
      background: rgba(217, 119, 6, 0.18);
      color: #78350f;
    }
    .mode-opt .cost-pop {
      left: auto;
      right: 0;
      bottom: calc(100% + 9px);
    }
    .mode-opt:hover .cost-pop,
    .mode-opt:focus-visible .cost-pop {
      opacity: 1;
      visibility: visible;
      transform: translateY(0);
    }
    .url-box.flash {
      animation: urlFlash .46s var(--ease-out);
    }

    .svc-btn.svc-meta-tile {
      background: rgba(241, 241, 236, 0.48);
      justify-content: center;
    }
    .card.soft .svc-btn.svc-meta-tile { background: rgba(255, 255, 255, 0.34); }
    .svc-btn.svc-meta-tile:hover { background: var(--surface-soft); }
    .card.soft .svc-btn.svc-meta-tile:hover { background: rgba(255, 255, 255, 0.72); }
    .svc-btn.svc-span-2 { grid-column: span 2; }
    .svc-btn.svc-span-full { grid-column: 1 / -1; }

    .verify-bar {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin: 0;
      padding: 6px 11px;
      border: 1px solid var(--line);
      border-radius: 999px;
      background: var(--bg);
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
      text-decoration: none;
      white-space: nowrap;
      transition: border-color .15s ease, color .15s ease;
    }
    .verify-bar:hover { border-color: var(--line-strong); color: var(--ink); text-decoration: none; }
    .verify-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--line-strong);
      flex-shrink: 0;
    }
    .verify-dot.ok { background: #1e9e56; }
    .verify-dot.degraded { background: #d97706; }

    /* Privacy, GDPR & Reliability */
    .privacy-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 20px;
      margin-bottom: 28px;
    }
    .privacy-head .section-sub { margin-bottom: 0; }
    .eu-seal {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      color: var(--ink);
      cursor: help;
      border-radius: 50%;
      outline: none;
    }
    .eu-seal-svg {
      display: block;
      opacity: 0.42;
      transition: opacity .22s ease, transform .34s cubic-bezier(.16,1,.3,1);
    }
    .eu-seal:hover .eu-seal-svg,
    .eu-seal:focus-visible .eu-seal-svg {
      opacity: 0.82;
      transform: rotate(-6deg);
    }
    .eu-seal:focus-visible { outline: 2px solid var(--ink); outline-offset: 4px; }
    .eu-pop {
      position: absolute;
      bottom: calc(100% + 10px);
      right: 0;
      width: min(244px, calc(100vw - 40px));
      padding: 11px 13px;
      background: rgba(255, 255, 255, 0.94);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      border: 1px solid var(--line-strong);
      border-radius: 10px;
      box-shadow: 0 12px 28px rgba(20, 20, 19, 0.09);
      text-align: left;
      pointer-events: none;
      opacity: 0;
      visibility: hidden;
      transform: translateY(4px);
      transition: opacity .18s ease, transform .22s cubic-bezier(.16,1,.3,1), visibility .18s ease;
      z-index: 20;
    }
    .eu-pop-left { right: auto; left: 0; }
    .eu-seal:hover .eu-pop,
    .eu-seal:focus-visible .eu-pop,
    .eu-made:hover .eu-pop,
    .eu-made:focus-visible .eu-pop {
      opacity: 1;
      visibility: visible;
      transform: translateY(0);
    }
    .eu-pop-title {
      display: block;
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 700;
      color: var(--ink);
      margin-bottom: 2px;
    }
    .eu-pop-body {
      display: block;
      font-family: var(--font-sans);
      font-size: 12px;
      font-weight: 400;
      line-height: 1.45;
      color: var(--muted);
    }
    .privacy-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
    .privacy-card {
      position: relative;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 10px;
      padding: 20px;
      transition: transform .24s cubic-bezier(.34,1.56,.64,1), border-color .2s ease, box-shadow .24s ease;
    }
    .privacy-card::after {
      content: "";
      position: absolute;
      top: 14px;
      right: 14px;
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--ink);
      box-shadow: 0 0 0 3px rgba(234, 255, 0, 0.7);
      transform: scale(0);
      opacity: 0;
      transition: transform .28s cubic-bezier(.34,1.56,.64,1), opacity .2s ease;
    }
    .privacy-card:hover {
      transform: translateY(-3px);
      border-color: var(--line-strong);
      box-shadow: 0 10px 24px rgba(20, 20, 19, 0.05);
    }
    .privacy-card:hover::after { transform: scale(1); opacity: 1; }
    .privacy-card h3 { margin: 0 0 6px; font-size: 15.5px; font-weight: 700; letter-spacing: -0.015em; }
    .privacy-card p { margin: 0; font-size: 13.5px; color: var(--muted); line-height: 1.55; }

    /* Background Technical Details (collapsible) */
    .tech-details { margin-top: 24px; background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 14px 18px; transition: border-color .2s ease; }
    .tech-details:hover { border-color: var(--line-strong); }
    .tech-details summary { cursor: pointer; font-family: var(--font-mono); font-size: 12px; font-weight: 600; color: var(--muted); list-style: none; display: flex; justify-content: space-between; align-items: center; transition: color .15s ease; }
    .tech-details summary:hover { color: var(--ink); }
    .tech-details summary::-webkit-details-marker { display: none; }
    .tech-details summary::after { content: "+"; font-size: 16px; color: var(--muted); display: inline-block; transition: transform .28s cubic-bezier(.34,1.56,.64,1), color .15s ease; }
    .tech-details[open] summary::after { transform: rotate(45deg); color: var(--ink); }
    .tech-details[open] summary { color: var(--ink); margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
    .tech-details[open] .tech-grid { animation: fadeLift .32s cubic-bezier(.16,1,.3,1) both; }
    .tech-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; min-width: 0; }
    .client-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 4px;
    }
    .client-tab {
      background: var(--bg);
      color: var(--muted);
      border: 1px solid var(--line);
      border-radius: 7px;
      padding: 6px 11px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background .16s ease, color .16s ease, border-color .16s ease, transform .15s ease;
    }
    .client-tab:hover { color: var(--ink); border-color: var(--line-strong); }
    .client-tab:active { transform: scale(0.96); }
    .client-tab.active {
      background: var(--ink);
      color: var(--on-dark);
      border-color: var(--ink);
    }
    .client-panel { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; min-width: 0; }
    .client-guide-note { margin: 2px 0 0; font-size: 13px; color: var(--muted); line-height: 1.5; }
    .tech-row-label { font-family: var(--font-mono); font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin-bottom: 6px; }
    .tech-note { margin: 8px 0 0; font-size: 12.5px; color: var(--muted); line-height: 1.5; overflow-wrap: anywhere; }

    /* Quiet Danish-first Share Band (zero tracking pixels) */
    .share-band {
      margin-top: 48px;
      padding: 20px 24px;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 12px;
      display: grid;
      gap: 14px;
    }
    .share-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px 18px;
      flex-wrap: wrap;
    }
    .share-kicker {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted);
    }
    .share-title {
      margin: 4px 0 2px;
      font-size: 17px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--ink);
    }
    .share-sub {
      margin: 0;
      font-size: 13px;
      color: var(--muted);
    }
    .share-utils {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .share-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: nowrap;
      overflow-x: auto;
      scrollbar-width: none;
      -ms-overflow-style: none;
      -webkit-overflow-scrolling: touch;
      padding: 2px;
      margin: -2px;
    }
    .share-row::-webkit-scrollbar { display: none; }
    .share-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      min-height: 36px;
      padding: 7px 13px;
      border-radius: 999px;
      border: 1px solid var(--line-strong);
      background: var(--bg);
      color: var(--ink);
      font-size: 13px;
      font-weight: 600;
      line-height: 1;
      text-decoration: none;
      white-space: nowrap;
      flex-shrink: 0;
      cursor: pointer;
      transition: transform .15s ease, border-color .15s ease, background .15s ease, color .15s ease;
    }
    .share-pill:hover {
      text-decoration: none;
      border-color: var(--ink);
      background: var(--surface);
      transform: translateY(-1px);
    }
    .share-pill:active { transform: scale(0.97); }
    .share-pill:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
    .share-pill svg { display: block; width: 15px; height: 15px; flex-shrink: 0; }
    .share-pill.primary {
      background: var(--plate-bg);
      border-color: var(--plate-bg);
      color: var(--on-dark);
    }
    .share-pill.primary:hover {
      background: #242426;
      border-color: #242426;
      color: var(--on-dark);
    }
    .share-pill.primary svg { color: var(--sig); }
    .share-pill.subtle {
      background: transparent;
      border-color: var(--line);
      color: var(--muted);
      font-weight: 500;
    }
    .share-pill.subtle:hover {
      color: var(--ink);
      border-color: var(--line-strong);
      background: var(--surface-soft);
    }
    .share-sep {
      width: 1px;
      height: 18px;
      background: var(--line-strong);
      margin: 0 2px;
      flex-shrink: 0;
    }
    @media (max-width: 600px) {
      .share-sep { display: none; }
    }
    .share-util-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 32px;
      padding: 5px 11px;
      border-radius: 7px;
      border: 1px solid var(--line-strong);
      background: var(--surface);
      color: var(--ink);
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: border-color .15s ease, background .15s ease;
    }
    .share-util-btn:hover { border-color: var(--ink); background: var(--surface-soft); }
    .share-util-btn[hidden] { display: none; }
    /* Respectful fallback when a content blocker hides .share-head / .share-row */
    .quiet-nod {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px 20px;
      flex-wrap: wrap;
    }
    .quiet-nod[hidden] { display: none; }
    .quiet-nod-copy {
      display: grid;
      gap: 3px;
      flex: 1 1 260px;
      min-width: 0;
    }
    .quiet-nod-tag {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted);
    }
    .quiet-nod-text {
      margin: 0;
      font-size: 13.5px;
      line-height: 1.5;
      color: var(--ink);
    }
    .quiet-nod-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 32px;
      padding: 5px 11px;
      border-radius: 7px;
      border: 1px solid var(--line-strong);
      background: var(--surface);
      color: var(--ink);
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      flex-shrink: 0;
      transition: border-color .15s ease, background .15s ease;
    }
    .quiet-nod-btn:hover { border-color: var(--ink); background: var(--surface-soft); }
    .quiet-nod-btn:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
    .quiet-nod-btn[hidden] { display: none; }

    /* Grounded Skarnlabs Studio Band */
    .studio {
      margin-top: 24px;
      padding: 28px 30px;
      color: var(--on-dark);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 24px;
      flex-wrap: wrap;
    }
    .studio-copy { max-width: 54ch; }
    .studio-kicker {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--sig);
      margin-bottom: 8px;
    }
    .studio-kicker .mark__logo { height: 1.3em; transition: transform .35s cubic-bezier(.34,1.56,.64,1); }
    .studio:hover .studio-kicker .mark__logo { transform: rotate(-6deg) scale(1.08); }
    .studio h3 { margin: 0 0 6px; font-size: 20px; letter-spacing: -0.02em; font-weight: 700; color: var(--on-dark); }
    .studio p { margin: 0; color: var(--on-dark-muted); font-size: 14px; line-height: 1.55; }
    .studio-actions { display: flex; gap: 10px; flex-wrap: wrap; }
    .studio-btn {
      display: inline-flex;
      align-items: center;
      background: var(--sig);
      color: var(--ink);
      padding: 10px 16px;
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-decoration: none;
      transition: transform .22s cubic-bezier(.34,1.56,.64,1), opacity .15s ease, border-color .15s ease;
    }
    .studio-btn:hover { opacity: 0.92; text-decoration: none; transform: translateY(-2px); }
    .studio-btn:active { transform: scale(0.96); }
    .studio-btn.outline { background: transparent; color: var(--on-dark); border: 1px solid rgba(255, 255, 255, 0.22); }
    .studio-btn.outline:hover { border-color: var(--on-dark); }

    /* Calm Light Modal — smooth enter & exit transitions */
    .backdrop {
      position: fixed;
      inset: 0;
      background: rgba(20, 20, 19, 0.42);
      backdrop-filter: blur(0px);
      -webkit-backdrop-filter: blur(0px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      z-index: 50;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition: opacity .24s cubic-bezier(.16,1,.3,1), visibility 0s linear .24s, backdrop-filter .24s cubic-bezier(.16,1,.3,1), -webkit-backdrop-filter .24s cubic-bezier(.16,1,.3,1);
    }
    .backdrop.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      backdrop-filter: blur(5px);
      -webkit-backdrop-filter: blur(5px);
      transition: opacity .26s cubic-bezier(.16,1,.3,1), visibility 0s linear 0s, backdrop-filter .26s cubic-bezier(.16,1,.3,1), -webkit-backdrop-filter .26s cubic-bezier(.16,1,.3,1);
    }
    .modal {
      background: var(--surface);
      color: var(--ink);
      border: 1px solid var(--line);
      border-radius: 14px;
      max-width: 540px;
      width: 100%;
      padding: 24px 26px;
      max-height: 88vh;
      overflow-y: auto;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.14);
      opacity: 0;
      transform: translateY(16px) scale(0.96);
      transition: transform .22s cubic-bezier(.4,0,.2,1), opacity .18s ease;
      will-change: transform, opacity;
    }
    .backdrop.open .modal {
      opacity: 1;
      transform: translateY(0) scale(1);
      transition: transform .32s cubic-bezier(.34,1.3,.64,1), opacity .22s ease;
    }
    .modal-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 14px; }
    .modal-close {
      background: var(--surface-soft);
      color: var(--ink);
      border: 1px solid var(--line);
      border-radius: 7px;
      width: 32px;
      height: 32px;
      font-size: 16px;
      cursor: pointer;
      transition: transform .28s cubic-bezier(.34,1.56,.64,1), background .15s ease, border-color .15s ease;
    }
    .modal-close:hover { background: var(--bg); border-color: var(--line-strong); transform: rotate(90deg); }
    .modal-close:active { transform: rotate(90deg) scale(0.9); }
    .modal-badge { font-family: var(--font-mono); font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; color: var(--muted); }
    .modal h3 { margin: 4px 0 4px; font-size: 20px; letter-spacing: -0.02em; font-weight: 700; }
    .modal-sub { font-size: 14px; color: var(--muted); }
    .modal-steps { display: grid; gap: 8px; margin: 16px 0; }
    .m-step {
      display: flex;
      gap: 11px;
      align-items: flex-start;
      padding: 10px 12px;
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: 8px;
      opacity: 0;
      transform: translateY(8px);
      transition: opacity .24s ease, transform .3s cubic-bezier(.16,1,.3,1);
    }
    .backdrop.open .m-step { opacity: 1; transform: translateY(0); }
    .backdrop.open .m-step:nth-child(1) { transition-delay: .05s; }
    .backdrop.open .m-step:nth-child(2) { transition-delay: .10s; }
    .backdrop.open .m-step:nth-child(3) { transition-delay: .15s; }
    .m-num { font-family: var(--font-mono); font-size: 11px; font-weight: 700; color: var(--muted); padding-top: 2px; flex-shrink: 0; }
    .m-title { font-weight: 600; font-size: 13.5px; }
    .m-desc { font-size: 12.5px; color: var(--muted); margin-top: 2px; }
    .m-code { font-family: var(--font-mono); font-size: 12px; background: var(--surface-soft); color: var(--ink); border: 1px solid var(--line); border-radius: 8px; padding: 11px 13px; overflow-x: auto; margin: 12px 0; white-space: pre-wrap; word-break: break-word; }
    .m-tools-label { font-family: var(--font-mono); font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); }
    .m-tools { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .m-tool { font-family: var(--font-mono); font-size: 11.5px; background: var(--bg); border: 1px solid var(--line); border-radius: 5px; color: var(--ink); padding: 2px 7px; transition: transform .18s cubic-bezier(.34,1.56,.64,1), border-color .15s ease; }
    a.m-tool { text-decoration: none; font-weight: 600; }
    .m-tool:hover { transform: translateY(-1px); border-color: var(--line-strong); }

    footer {
      margin-top: 48px;
      padding-top: 20px;
      border-top: 1px solid var(--line);
      display: grid;
      gap: 10px;
      font-size: 12.5px;
      color: var(--muted);
    }
    .footer-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px 18px;
    }
    footer a { color: var(--ink); font-weight: 500; }
    .footer-disc { font-size: 12px; opacity: 0.85; }
    .eu-made {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      color: #003399;
      cursor: help;
      border-radius: 999px;
      outline: none;
    }
    .eu-made:focus-visible { outline: 2px solid #003399; outline-offset: 3px; }
    .eu-flag-dot { display: block; flex-shrink: 0; border-radius: 50%; }
    .toast {
      position: fixed;
      bottom: 24px;
      right: 24px;
      background: var(--ink);
      color: var(--on-dark);
      padding: 9px 14px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 500;
      opacity: 0;
      transform: translateY(10px) scale(0.94);
      transition: opacity .2s ease, transform .3s cubic-bezier(.34,1.56,.64,1);
      pointer-events: none;
      z-index: 60;
    }
    .toast.show { opacity: 1; transform: translateY(0) scale(1); }

    /* Zero-Tracking Public MCP Counter & Fun Facts */
    .stats-section { margin-top: 56px; }
    .stats-section h2 { margin-bottom: 18px; }
    .stats-card {
      background: var(--surface-soft);
      border: 1px solid var(--line);
      border-radius: 12px;
      padding: 20px 22px;
    }
    @keyframes statsHighlight {
      0% { box-shadow: 0 0 0 0 rgba(234, 255, 0, 0.9); border-color: var(--ink); }
      40% { box-shadow: 0 0 0 5px rgba(234, 255, 0, 0.55); border-color: var(--ink); }
      100% { box-shadow: 0 0 0 0 transparent; border-color: var(--line); }
    }
    .stats-card.highlight-pulse { animation: statsHighlight 1.1s var(--ease-out); }
    .stats-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .stats-tile {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 9px;
      padding: 12px 14px;
    }
    .stats-label {
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--muted);
    }
    .stats-val {
      font-family: var(--font-sans);
      font-size: 21px;
      font-weight: 800;
      letter-spacing: -0.025em;
      color: var(--ink);
      margin-top: 3px;
      font-variant-numeric: tabular-nums;
    }
    .stats-sub {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
      margin-top: 3px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .stats-bottom {
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px solid var(--line);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 14px;
      flex-wrap: wrap;
    }
    .stats-top-wrap { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .top-mods-list { display: inline-flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .mod-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 6px;
      padding: 3px 8px;
      font-size: 12px;
      font-weight: 500;
      color: var(--ink);
    }
    .mod-pill span { font-family: var(--font-mono); font-size: 11px; color: var(--muted); }
    .top-mods-empty { font-size: 12.5px; color: var(--muted); }
    .stats-meta {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--muted);
    }
    .stats-meta a { color: var(--ink); font-weight: 600; }
    .stats-note {
      margin: 10px 2px 0;
      font-size: 12.5px;
      color: var(--muted);
      line-height: 1.5;
    }

    .privacy-card .verify-bar { margin-top: 12px; max-width: 100%; white-space: normal; }

    @media (max-width: 820px) {
      .svc-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .svc-btn.svc-span-2 { grid-column: span 1; }
    }
    @media (max-width: 760px) {
      .privacy-grid, .stats-grid { grid-template-columns: minmax(0, 1fr); }
      .wiz-editions { grid-template-columns: minmax(0, 1fr); }
      .local-install { max-width: none; flex-basis: 100%; }
      .verify-bar { white-space: normal; }
      .horizon-grid {
        padding: 6px 32px 12px;
        -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 32px, #000 calc(100% - 32px), transparent 100%);
        mask-image: linear-gradient(to right, transparent 0%, #000 32px, #000 calc(100% - 32px), transparent 100%);
      }
      .hz-tile { flex: 0 0 184px; padding: 13px 14px; }
      .hz-val { font-size: 18px; }
      .hz-nav { display: none; }
      header { flex-direction: column; align-items: flex-start; gap: 14px; }
      .nav { flex-wrap: wrap; gap: 14px; }
      .hero { padding: 40px 0 28px; }
      .decode { flex-direction: column; align-items: flex-start; padding: 18px 20px; }
    }
    @media (max-width: 600px) {
      .card { padding: 20px; }
      .svc-grid-wrap { margin: 0 -20px -20px; }
      .svc-grid { grid-template-columns: minmax(0, 1fr); }
      .wiz-top { padding: 10px 14px; gap: 8px; }
      .wizard:not([data-wiz-state="edition"]) .eu-hero-link { display: none; }
      .wiz-crumb:not(.active) span:last-child { display: none; }
      .wiz-slide { padding: 14px; }
      .wiz-mod-wrap { max-height: 356px; }
      .wiz-custom-actions { width: 100%; margin-left: 0; justify-content: space-between; }
      .wiz-custom-actions .btn { flex: 1 1 auto; min-height: 44px; }
      .mode-switch { width: 100%; display: grid; grid-template-columns: 1fr 1fr; }
      .mode-opt { flex-direction: column; gap: 2px; padding: 7px 8px; min-height: 44px; }
      .mode-opt .mode-sep { display: none; }
      #modeCompactBtn .cost-pop { left: 0; right: auto; }
      #modeDirectBtn .cost-pop { right: 0; left: auto; }
      .wiz-url-bar { padding: 8px 10px; gap: 8px; }
      .wiz-url-bar .url-box { flex-basis: 100%; }
      .wiz-url-bar .btn { width: 100%; }
      .wiz-packs {
        flex-wrap: nowrap;
        overflow-x: auto;
        padding-bottom: 4px;
        margin-bottom: 12px;
        scrollbar-width: none;
        -webkit-overflow-scrolling: touch;
      }
      .wiz-packs::-webkit-scrollbar { display: none; }
      .privacy-head { align-items: flex-start; }
      .eu-seal-svg { width: 48px; height: 48px; }
      .eu-made .eu-pop { right: auto; left: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      .hero h1, .hero .decode, .wizard, .proof-strip, .stats-card.highlight-pulse, .horizon, .demo-out.fresh, .hz-tile.live .hz-sig, .hz-tile.arrived, .btn.popped, .demo-tab.running, .tech-details[open] .tech-grid, .spark, .siri-tok, .stage-answer.streaming::before, .svc-pick.flash-on, .svc-pick.flash-off, .svc-pick.flash-on .svc-check, .url-box.flash, .wiz-slide.enter-next, .wiz-slide.enter-prev, .wiz-guide-panel.swap { animation: none !important; }
      .wiz-viewport, .wiz-ed-card, .wiz-ed-cta, .wiz-back, .wiz-ed-tip, .cost-pop, .budget-fill { transition: none !important; }
      .horizon-grid { scroll-behavior: auto; }
      .siri-tok { opacity: 1 !important; filter: none !important; transform: none !important; }
      .reveal { opacity: 1 !important; transform: none !important; transition: none !important; }
      .rule-draw { transform: scaleX(1) !important; transition: none !important; }
      .svc-btn, .svc-arrow, .eu-seal-svg, .eu-pop, .dk-brand { transition: none !important; }
      .eu-seal:hover .eu-seal-svg, .eu-seal:focus-visible .eu-seal-svg { transform: none !important; }
      .backdrop, .backdrop.open, .modal, .backdrop.open .modal, .m-step, .backdrop.open .m-step { transition-duration: .01ms !important; transition-delay: 0s !important; transform: none !important; }
      .why-bot, .why-eye, .why-bubble-on, .why-q1, .why-q2, .why-hub-led, .why-sparks, .why-pulse-main, .why-pulse-return, .why-branch-pulse, .why-branch-back, .why-src { animation: none !important; }
      .why-plug-group, .why-face-on, .why-face-off, .why-bubble-on, .why-bubble-off, .why-qmarks, .why-cord-on, .why-cord-off { transition: none !important; }
      .why-pulse-main, .why-pulse-return, .why-branch-pulse, .why-branch-back { opacity: 0 !important; }
    }
  </style>${opts.analyticsEnabled ? '\n  <script defer src="/a.js" data-site="proxy" data-api="/a/track"></script>' : ''}
</head>
<body>
  ${SKARNLABS_SHARDS_HTML}
  <div class="wrap">
    <header>
      <a class="dk-brand" href="#live" aria-label="DK-MCP">
        <span class="dk-brand__title">DK-MCP</span>
        <svg class="dk-brand__flag" viewBox="0 0 37 28" width="21" height="16" aria-hidden="true">
          <rect width="37" height="28" fill="#C8102E" />
          <rect x="12" width="4" height="28" fill="#FFFFFF" />
          <rect y="12" width="37" height="4" fill="#FFFFFF" />
        </svg>
      </a>
      <nav class="nav">
        <a href="#live" data-i18n="navLive">${c.navLive}</a>
        <a href="#services" data-i18n="navServices">${c.navServices}</a>
        <a href="#workflows" data-i18n="navFlows">${c.navFlows}</a>
        <a href="#privacy" data-i18n="navPrivacy">${c.navPrivacy}</a>
        <a href="https://github.com/thrugz/dk-mcp">GitHub</a>
        <div class="lang-switch" role="group" aria-label="Language">
          <button class="lang-btn ${lang === 'da' ? 'active' : ''}" type="button" id="btnDa" data-lang="da">DA</button>
          <button class="lang-btn ${lang === 'en' ? 'active' : ''}" type="button" id="btnEn" data-lang="en">EN</button>
        </div>
      </nav>
    </header>

    <div class="hero" id="live">
      <div class="hero-head">
        <h1 data-i18n="h1">${c.h1}</h1>
        <p class="stage-sub" data-i18n="stageSub">${c.stageSub}</p>
      </div>

      <div class="stage-wrap" id="decodeBox">
        <div class="horizon-carousel">
          <button class="hz-nav hz-prev" type="button" id="hzPrevBtn" aria-label="${escapeHtml(c.hzPrevAria)}">‹</button>
          <div class="horizon-grid" id="horizonTrack" role="tablist" aria-label="Live Danish signals">
            <button class="hz-tile${ssrDealsLive ? ' live' : ''}" type="button" role="tab" aria-selected="false" data-tile="0" id="hzDealsTile">
              <div class="hz-label"><span data-i18n="hzDeals">${c.hzDeals}</span><span class="hz-sig"></span></div>
              <div class="hz-val" id="hzDealsVal">${escapeHtml(ssrDealsVal)}</div>
              <div class="hz-sub" id="hzDealsSub">${escapeHtml(ssrDealsSub)}</div>
            </button>
            <button class="hz-tile${ssrMortgageLive ? ' live' : ''}" type="button" role="tab" aria-selected="false" data-tile="1" id="hzMortgageTile">
              <div class="hz-label"><span data-i18n="hzMortgage">${c.hzMortgage}</span><span class="hz-sig"></span></div>
              <div class="hz-val" id="hzMortgageVal">${escapeHtml(ssrMortgageVal)}</div>
              <div class="hz-sub" id="hzMortgageSub">${escapeHtml(ssrMortgageSub)}</div>
            </button>
            <button class="hz-tile on${ssrPower.live ? ' live' : ''}" type="button" role="tab" aria-selected="true" data-tile="2" id="hzPowerTile">
              <div class="hz-label"><span data-i18n="hzPower">${c.hzPower}</span><span class="hz-sig"></span></div>
              <div class="hz-val" id="hzPowerVal">${escapeHtml(ssrPower.tileVal)}</div>
              <div class="hz-sub" id="hzPowerSub">${escapeHtml(ssrPower.tileSub)}</div>
            </button>
            <button class="hz-tile${ssrDbaLive ? ' live' : ''}" type="button" role="tab" aria-selected="false" data-tile="3" id="hzDbaTile">
              <div class="hz-label"><span data-i18n="hzDba">${c.hzDba}</span><span class="hz-sig"></span></div>
              <div class="hz-val" id="hzDbaVal">${escapeHtml(ssrDbaVal)}</div>
              <div class="hz-sub" id="hzDbaSub">${escapeHtml(ssrDbaSub)}</div>
            </button>
            <button class="hz-tile live" type="button" role="tab" aria-selected="false" data-tile="4" id="hzLoveTile">
              <div class="hz-label"><span data-i18n="hzLove">${c.hzLove}</span><span class="hz-sig"></span></div>
              <div class="hz-val" id="hzLoveVal">${escapeHtml(ssrLoveVal)}</div>
              <div class="hz-sub" id="hzLoveSub">${escapeHtml(ssrLoveSub)}</div>
            </button>
            <button class="hz-tile" type="button" role="tab" aria-selected="false" data-tile="5" id="hzRentTile">
              <div class="hz-label"><span data-i18n="hzRent">${c.hzRent}</span><span class="hz-sig"></span></div>
              <div class="hz-val" id="hzRentVal">${escapeHtml(ssrRentVal)}</div>
              <div class="hz-sub" id="hzRentSub">${escapeHtml(ssrRentSub)}</div>
            </button>
            <button class="hz-tile" type="button" role="tab" aria-selected="false" data-tile="6" id="hzCvrTile">
              <div class="hz-label"><span data-i18n="hzCvr">${c.hzCvr}</span><span class="hz-sig"></span></div>
              <div class="hz-val" id="hzCvrVal">${escapeHtml(ssrCvrVal)}</div>
              <div class="hz-sub" id="hzCvrSub">${escapeHtml(ssrCvrSub)}</div>
            </button>
            <button class="hz-tile" type="button" role="tab" aria-selected="false" data-tile="7" id="hzNewsTile">
              <div class="hz-label"><span data-i18n="hzNews">${c.hzNews}</span><span class="hz-sig"></span></div>
              <div class="hz-val" id="hzNewsVal">${escapeHtml(ssrNewsVal)}</div>
              <div class="hz-sub" id="hzNewsSub">${escapeHtml(ssrNewsSub)}</div>
            </button>
          </div>
          <button class="hz-nav hz-next" type="button" id="hzNextBtn" aria-label="${escapeHtml(c.hzNextAria)}">›</button>
        </div>

        <div class="stage">
          <div class="stage-prompt">
            <div class="decode-q" id="decodeQ">${c.decodeItems[2]!.q}</div>
            <div class="stage-sig" id="decodeSig">${c.decodeItems[2]!.sig}</div>
          </div>
          <div class="stage-answer">
            ${
              ssrPower.localized
                ? `<pre class="stage-out" id="demoOut">${escapeHtml(ssrPower.localized)}</pre>`
                : `<pre class="stage-out muted" id="demoOut" data-i18n="demoCalling">${c.demoCalling}…</pre>`
            }
          </div>
        </div>
      </div>

      <div class="proof-strip" id="proofStrip" aria-label="Live server metrics">
        <div class="proof-items">
          <span class="proof-item"><span class="proof-dot ok" id="proofVerifyDot"></span><strong id="proofVerifyText">34/34 ${c.proofVerifiedShort}</strong></span>
          <span class="proof-sep" aria-hidden="true">·</span>
          <span class="proof-item"><strong id="proofCallsVal">${escapeHtml(ssrCallsVal)}</strong> <span data-i18n="proofCallsUnit">${c.proofCallsUnit}</span></span>
          <span class="proof-sep" aria-hidden="true">·</span>
          <span class="proof-item"><strong id="proofInstallsVal">${escapeHtml(ssrInstallsVal)}</strong> <span data-i18n="proofInstallsUnit">${c.proofInstallsUnit}</span></span>
          <span class="proof-sep" aria-hidden="true">·</span>
          <span class="proof-item"><strong data-i18n="proofZero">${c.proofZero}</strong></span>
        </div>
        <a class="proof-link" href="#stats" id="proofJumpLink" data-i18n="proofDetails">${c.proofDetails}</a>
      </div>
    </div>

    <section class="connect-section" id="connect">
      <h2 data-i18n="wizH2">${c.wizH2}</h2>
      <p class="section-sub" data-i18n="wizSub">${c.wizSub}</p>
      <div class="wizard" id="connectWizard" data-wiz-state="edition">
        <div class="wiz-top">
          <div class="wiz-top-left">
            <button class="wiz-back" type="button" id="wizBackBtn" hidden data-i18n="wizBack">${c.wizBack}</button>
            <div class="wiz-crumbs" aria-label="Setup steps">
              <button class="wiz-crumb active" type="button" id="wizCrumbEdition" data-wiz-goto="edition">
                <span class="wiz-crumb-dot">1</span>
                <span data-i18n="wizStepEdition">${c.wizStepEdition}</span>
              </button>
              <span class="wiz-crumb-sep" id="wizSepModules" hidden aria-hidden="true">›</span>
              <button class="wiz-crumb" type="button" id="wizCrumbModules" data-wiz-goto="custom" hidden>
                <span class="wiz-crumb-dot">2</span>
                <span data-i18n="wizStepModules">${c.wizStepModules}</span>
              </button>
              <span class="wiz-crumb-sep" aria-hidden="true">›</span>
              <button class="wiz-crumb" type="button" id="wizCrumbConnect" data-wiz-goto="connect">
                <span class="wiz-crumb-dot" id="wizConnectStepNum">2</span>
                <span data-i18n="wizStepConnect">${c.wizStepConnect}</span>
              </button>
            </div>
          </div>
          <a class="eu-hero-link" href="#privacy">${EU_RING_MONO_SVG}<span data-i18n="euHeroPill">${c.euHeroPill}</span></a>
        </div>

        <div class="wiz-viewport" id="wizViewport">
          <!-- Slide 1: Select Edition -->
          <div class="wiz-slide active" id="wizSlideEdition" data-wiz-slide="edition">
            <div class="wiz-editions">
              <button class="wiz-ed-card" type="button" data-wiz-edition="full" aria-describedby="wizFullTip">
                <span class="wiz-ed-head">
                  <span class="wiz-ed-title" data-i18n="wizFullTitle">${c.wizFullTitle}</span>
                </span>
                <span class="wiz-ed-desc" data-i18n="wizFullDesc">${c.wizFullDesc}</span>
                <span class="wiz-ed-meta">
                  <span class="wiz-ed-cost" data-i18n="wizFullCost">${c.wizFullCost}</span>
                  <span class="wiz-verdict heavy" data-i18n="builderStatusHeavy">${c.builderStatusHeavy}</span>
                </span>
                <span class="wiz-ed-cta" data-i18n="wizFullCta">${c.wizFullCta}</span>
                <span class="wiz-ed-tip" id="wizFullTip" role="tooltip" data-i18n="wizFullTip">${c.wizFullTip}</span>
              </button>
              <button class="wiz-ed-card featured" type="button" data-wiz-edition="compact" aria-describedby="wizCompactTip">
                <span class="wiz-ed-head">
                  <span class="wiz-ed-title" data-i18n="wizCompactTitle">${c.wizCompactTitle}</span>
                  <span class="wiz-ed-badge" data-i18n="wizCompactBadge">${c.wizCompactBadge}</span>
                </span>
                <span class="wiz-ed-desc" data-i18n="wizCompactDesc">${c.wizCompactDesc}</span>
                <span class="wiz-ed-meta">
                  <span class="wiz-ed-cost" data-i18n="wizCompactCost">${c.wizCompactCost}</span>
                  <span class="wiz-verdict lean" data-i18n="builderStatusLean">${c.builderStatusLean}</span>
                </span>
                <span class="wiz-ed-cta" data-i18n="wizCompactCta">${c.wizCompactCta}</span>
                <span class="wiz-ed-tip" id="wizCompactTip" role="tooltip" data-i18n="wizCompactTip">${c.wizCompactTip}</span>
              </button>
              <button class="wiz-ed-card" type="button" data-wiz-edition="custom" aria-describedby="wizCustomTip">
                <span class="wiz-ed-head">
                  <span class="wiz-ed-title" data-i18n="wizCustomTitle">${c.wizCustomTitle}</span>
                </span>
                <span class="wiz-ed-desc" data-i18n="wizCustomDesc">${c.wizCustomDesc}</span>
                <span class="wiz-ed-meta">
                  <span class="wiz-ed-cost" data-i18n="wizCustomCost">${c.wizCustomCost}</span>
                  <span class="wiz-verdict lean" data-i18n="builderStatusLean">${c.builderStatusLean}</span>
                </span>
                <span class="wiz-ed-cta" data-i18n="wizCustomCta">${c.wizCustomCta}</span>
                <span class="wiz-ed-tip" id="wizCustomTip" role="tooltip" data-i18n="wizCustomTip">${c.wizCustomTip}</span>
              </button>
            </div>
          </div>

          <!-- Slide 2B: Custom Module Picker (all 33 separate MCP modules + fast starter packs + live cost/verdict) -->
          <div class="wiz-slide" id="wizSlideCustom" data-wiz-slide="custom">
            <div class="wiz-packs" role="group" aria-label="Module packs">
              <button class="bundle-pill active" type="button" data-bundle-preset="all-compact" data-i18n="builderPackAllCompact">${c.builderPackAllCompact}</button>
              <button class="bundle-pill" type="button" data-bundle-preset="everyday" data-i18n="builderPackEveryday">${c.builderPackEveryday}</button>
              <button class="bundle-pill" type="button" data-bundle-preset="shopping" data-i18n="builderPackShopping">${c.builderPackShopping}</button>
              <button class="bundle-pill" type="button" data-bundle-preset="home" data-i18n="builderPackHome">${c.builderPackHome}</button>
              <button class="bundle-pill" type="button" data-bundle-preset="nature" data-i18n="builderPackNature">${c.builderPackNature}</button>
              <button class="bundle-pill" type="button" data-bundle-preset="legal" data-i18n="builderPackLegal">${c.builderPackLegal}</button>
              <button class="bundle-pill" type="button" data-bundle-preset="civic" data-i18n="builderPackCivic">${c.builderPackCivic}</button>
              <button class="bundle-util" type="button" id="builderClearBtn" data-clear-mods="1" data-i18n="builderClear">${c.builderClear}</button>
            </div>
            <div class="wiz-mod-wrap">
              <div class="svc-grid" id="wizModGrid">
${pubTilesHtml}
                <a class="svc-btn svc-meta-tile svc-span-full" id="pubSuggestTile" href="https://github.com/thrugz/dk-mcp/issues/new" target="_blank" rel="noopener noreferrer">
                  <span class="svc-head"><span class="svc-name" data-i18n="svcSuggestName">${c.svcSuggestName}</span><span class="svc-arrow" aria-hidden="true">↗</span></span>
                  <span class="svc-desc" data-i18n="svcSuggestDesc">${c.svcSuggestDesc}</span>
                </a>
              </div>
            </div>
            <div class="wiz-custom-foot">
              <div class="budget-track" aria-hidden="true"><div class="budget-fill" id="builderBarFill"></div></div>
              <div class="wiz-custom-bar">
                <div class="wiz-custom-meta">
                  <span class="budget-stats" id="builderStats">34 ${c.builderModsWord} · 2 ${c.builderRouterToolsWord} · ~430 tok</span>
                  <span class="cost-tip-wrap" tabindex="0" aria-describedby="builderTipPop">
                    <span class="budget-badge" id="builderBadge">${c.builderStatusLean}</span>
                    <span class="cost-pop" id="builderTipPop" role="tooltip">${c.builderCompactTip}</span>
                  </span>
                </div>
                <div class="wiz-custom-actions">
                  <div class="mode-switch" id="builderModeSwitch" role="group" aria-label="${c.builderModeAria}">
                    <button class="mode-opt on" type="button" id="modeCompactBtn" data-builder-mode="compact" aria-pressed="true" aria-describedby="modeCompactTip">
                      <span class="mode-name" data-i18n="builderModeCompact">${c.builderModeCompact}</span>
                      <span class="mode-sep" id="modeCompactSep" aria-hidden="true">·</span>
                      <span class="mode-count" id="modeCompactCount">2 ${c.builderToolsWord}</span>
                      <span class="cost-pop" id="modeCompactTip" role="tooltip" data-i18n="builderCompactTip">${c.builderCompactTip}</span>
                    </button>
                    <button class="mode-opt" type="button" id="modeDirectBtn" data-builder-mode="direct" aria-pressed="false" aria-describedby="modeDirectTip">
                      <span class="mode-name" data-i18n="builderModeDirect">${c.builderModeDirect}</span>
                      <span class="mode-sep" id="modeDirectSep" aria-hidden="true">·</span>
                      <span class="mode-count" id="modeDirectCount">66 ${c.builderToolsWord}</span>
                      <span class="cost-pop" id="modeDirectTip" role="tooltip" data-i18n="builderDirectTip">${c.builderDirectTip}</span>
                    </button>
                  </div>
                  <button class="btn" type="button" id="wizCustomNextBtn" data-i18n="wizCustomContinue">${c.wizCustomContinue}</button>
                </div>
              </div>
            </div>
          </div>

          <!-- Slide 2A / 3: Link & Setup Guide -->
          <div class="wiz-slide" id="wizSlideConnect" data-wiz-slide="connect">
            <div class="wiz-connect-head">
              <div class="wiz-connect-meta">
                <span class="wiz-edition-tag"><span class="wiz-edition-dot"></span><span id="wizEditionBadge">${c.wizBadgeCompact}</span></span>
                <span class="wiz-connect-cost" id="wizConnectCost">~430 tok</span>
                <span class="cost-tip-wrap" tabindex="0" aria-describedby="wizConnectTip">
                  <span class="budget-badge" id="wizConnectBadge">${c.builderStatusLean}</span>
                  <span class="cost-pop" id="wizConnectTip" role="tooltip">${c.builderCompactTip}</span>
                </span>
              </div>
              <div class="wiz-connect-actions">
                <button class="wiz-link-btn" type="button" id="wizEditModsBtn" data-i18n="wizEditModules">${c.wizEditModules}</button>
              </div>
            </div>
            <div class="wiz-url-bar">
              <div class="url-box" id="mcpUrl">${escapeHtml(defaultCompactUrl)}</div>
              <button class="btn" type="button" id="heroCopyBtn" data-i18n="copyUrl">${c.copyUrl}</button>
            </div>
            <div class="wiz-guide">
              <div class="wiz-guide-head">
                <span class="wiz-guide-label" data-i18n="wizGuideLabel">${c.wizGuideLabel}</span>
                <div class="wiz-client-tabs" role="tablist" aria-label="AI client setup guides">
                  ${wizClientTabsHtml}
                </div>
              </div>
              <div class="wiz-guide-panel" id="wizGuidePanel" role="tabpanel">
                ${initialClientPanelHtml}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="local-section" id="services">
      <h2 data-i18n="servicesH2">${c.servicesH2}</h2>
      <p class="section-sub" data-i18n="servicesSub">${c.servicesSub}</p>
      <div class="services-stack">
        <div class="card soft" id="local">
          <div class="card-head">
            <div class="card-head-copy">
              <div class="card-tag" data-i18n="privTag">${c.privTag}</div>
              <h3 data-i18n="privH3">${c.privH3}</h3>
              <p class="card-sub" data-i18n="privSub">${c.privSub}</p>
            </div>
            <div class="local-install">
              <div class="install-row">
                <pre class="cmd">curl -fsSL ${escapeHtml(canonicalOrigin)}/install.sh | sh</pre>
                <button class="btn ghost" type="button" id="installCopyBtn" data-i18n="copyShort">${c.copyShort}</button>
              </div>
              <p class="install-note" data-i18n-html="installNoteHtml">${c.installNoteHtml}</p>
            </div>
          </div>
          <div class="svc-grid-wrap">
            <div class="svc-grid">
              <button class="svc-btn" type="button" data-service="bank">
                <span class="svc-head"><span class="svc-name" data-i18n="svcBankName">${c.svcBankName}</span><span class="svc-arrow" aria-hidden="true">→</span></span>
                <span class="svc-desc" data-i18n="svcBankDesc">${c.svcBankDesc}</span>
              </button>
              <button class="svc-btn" type="button" data-service="dba_local">
                <span class="svc-head"><span class="svc-name" data-i18n="svcDbaLocName">${c.svcDbaLocName}</span><span class="svc-arrow" aria-hidden="true">→</span></span>
                <span class="svc-desc" data-i18n="svcDbaLocDesc">${c.svcDbaLocDesc}</span>
              </button>
              <button class="svc-btn" type="button" data-service="theta_local">
                <span class="svc-head"><span class="svc-name" data-i18n="svcThetaLocName">${c.svcThetaLocName}</span><span class="svc-arrow" aria-hidden="true">→</span></span>
                <span class="svc-desc" data-i18n="svcThetaLocDesc">${c.svcThetaLocDesc}</span>
              </button>
              <button class="svc-btn" type="button" data-service="oase">
                <span class="svc-head"><span class="svc-name" data-i18n="svcOaseName">${c.svcOaseName}</span><span class="svc-arrow" aria-hidden="true">→</span></span>
                <span class="svc-desc" data-i18n="svcOaseDesc">${c.svcOaseDesc}</span>
              </button>
              <button class="svc-btn" type="button" data-service="aula">
                <span class="svc-head"><span class="svc-name" data-i18n="svcAulaName">${c.svcAulaName}</span><span class="svc-arrow" aria-hidden="true">→</span></span>
                <span class="svc-desc" data-i18n="svcAulaDesc">${c.svcAulaDesc}</span>
              </button>
              <button class="svc-btn" type="button" data-service="holdsport">
                <span class="svc-head"><span class="svc-name" data-i18n="svcHoldsportName">${c.svcHoldsportName}</span><span class="svc-arrow" aria-hidden="true">→</span></span>
                <span class="svc-desc" data-i18n="svcHoldsportDesc">${c.svcHoldsportDesc}</span>
              </button>
              <button class="svc-btn" type="button" data-service="nemlig">
                <span class="svc-head"><span class="svc-name" data-i18n="svcNemligName">${c.svcNemligName}</span><span class="svc-arrow" aria-hidden="true">→</span></span>
                <span class="svc-desc" data-i18n="svcNemligDesc">${c.svcNemligDesc}</span>
              </button>
              <button class="svc-btn" type="button" data-service="tradera">
                <span class="svc-head"><span class="svc-name" data-i18n="svcTraderaName">${c.svcTraderaName}</span><span class="svc-arrow" aria-hidden="true">→</span></span>
                <span class="svc-desc" data-i18n="svcTraderaDesc">${c.svcTraderaDesc}</span>
              </button>
              <button class="svc-btn" type="button" data-service="facebook">
                <span class="svc-head"><span class="svc-name" data-i18n="svcFacebookName">${c.svcFacebookName}</span><span class="svc-arrow" aria-hidden="true">→</span></span>
                <span class="svc-desc" data-i18n="svcFacebookDesc">${c.svcFacebookDesc}</span>
              </button>
              <a class="svc-btn svc-meta-tile" href="#privacy">
                <span class="svc-head"><span class="svc-name" data-i18n="svcPrivacyTileName">${c.svcPrivacyTileName}</span><span class="svc-arrow" aria-hidden="true">↓</span></span>
                <span class="svc-desc" data-i18n="svcPrivacyTileDesc">${c.svcPrivacyTileDesc}</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="stats-section" id="stats" aria-labelledby="statsHeading">
      <div class="section-kicker" data-i18n="statsKicker">${c.statsKicker}</div>
      <h2 id="statsHeading" data-i18n="statsH2">${c.statsH2}</h2>
      <div class="stats-card" id="statsCard">
        <div class="stats-grid">
          <div class="stats-tile">
            <div class="stats-label" data-i18n="statsCallsLabel">${c.statsCallsLabel}</div>
            <div class="stats-val" id="statTotalCalls">${escapeHtml(ssrCallsVal)}</div>
            <div class="stats-sub" id="statCallsScope" data-i18n="${statsSnap?.persisted ? 'statsCallsAllTime' : 'statsCallsSinceBoot'}">${escapeHtml(ssrCallsScope)}</div>
          </div>
          <div class="stats-tile">
            <div class="stats-label" data-i18n="statsInstallsLabel">${c.statsInstallsLabel}</div>
            <div class="stats-val" id="statInstalls">${escapeHtml(ssrInstallsVal)}</div>
            <div class="stats-sub" data-i18n="statsInstallsSub">${c.statsInstallsSub}</div>
          </div>
          <div class="stats-tile">
            <div class="stats-label" data-i18n="statsDataLabel">${c.statsDataLabel}</div>
            <div class="stats-val" data-i18n="statsDataVal">${c.statsDataVal}</div>
            <div class="stats-sub" data-i18n="statsDataSub">${c.statsDataSub}</div>
          </div>
        </div>
        <div class="stats-bottom">
          <div class="stats-top-wrap">
            <span class="stats-label" data-i18n="statsTopLabel">${c.statsTopLabel}</span>
            <div class="top-mods-list" id="statTopMods">
              <span class="top-mods-empty" data-i18n="statsTopEmpty">${c.statsTopEmpty}</span>
            </div>
          </div>
          <div class="stats-meta">
            <span id="statUptime">${escapeHtml(ssrUptimeVal)}</span>
            <a href="/stats" target="_blank" rel="noopener noreferrer" data-i18n="statsJsonLink">${c.statsJsonLink}</a>
          </div>
        </div>
      </div>
      <p class="stats-note" data-i18n="statsNote">${c.statsNote}</p>
    </section>

    <section id="workflows">
      <div class="section-kicker" data-i18n="flowsKicker">${c.flowsKicker}</div>
      <h2 data-i18n="flowsH2">${c.flowsH2}</h2>
      <p class="section-sub" data-i18n="flowsSub">${c.flowsSub}</p>
      <div class="flow-featured" id="flowFeatured">
        ${
          primaryPick && primaryFlow
            ? `
        <button class="flow-feat-card" type="button" data-workflow="${escapeHtml(primaryFlow.key)}" data-featured-primary="${escapeHtml(primaryFlow.key)}">
          <div class="flow-feat-main">
            <div class="flow-feat-head">
              <span class="flow-feat-pill">${escapeHtml(lang === 'da' ? `Aktuel nu · ${primaryPick.window.tagDa}` : `Featured now · ${primaryPick.window.tagEn}`)}</span>
              <span>/${escapeHtml(primaryFlow.promptName)}</span>
            </div>
            <div class="flow-feat-title">${escapeHtml(primaryFlow.title)}</div>
            <div class="flow-feat-reason">${escapeHtml(lang === 'da' ? primaryPick.window.reasonDa : primaryPick.window.reasonEn)}</div>
            <div class="flow-feat-chain">${escapeHtml(primaryFlow.chain)}</div>
          </div>
          <span class="flow-feat-cta">${lang === 'da' ? 'Åbn flow →' : 'Open flow →'}</span>
        </button>${
                secondaryPicks.length
                  ? `
        <div class="flow-feat-also">
          <span class="flow-feat-also-label">${lang === 'da' ? 'Også aktuel nu:' : 'Also timely:'}</span>
          ${secondaryPicks
            .map(
              ({ pick, flow }) => `
          <button class="flow-feat-chip" type="button" data-workflow="${escapeHtml(flow.key)}">
            <span>${escapeHtml(flow.title)}</span>
            <span class="flow-feat-chip-tag">· ${escapeHtml(lang === 'da' ? pick.window.tagDa : pick.window.tagEn)}</span>
          </button>`,
            )
            .join('')}
        </div>`
                  : ''
              }`
            : ''
        }
      </div>
      <div class="svc-filters" id="flowFilters" role="tablist" aria-label="${escapeHtml(c.flowFilterAria)}">
        ${(
          [
            ['all', 'flowCatAll', c.workflows.length],
            ['home', 'flowCatHome', c.workflows.filter((w) => w.category === 'home').length],
            ['shop', 'flowCatShop', c.workflows.filter((w) => w.category === 'shop').length],
            ['civic', 'flowCatCivic', c.workflows.filter((w) => w.category === 'civic').length],
            ['nature', 'flowCatNature', c.workflows.filter((w) => w.category === 'nature').length],
            ['everyday', 'flowCatEveryday', c.workflows.filter((w) => w.category === 'everyday').length],
            ['local', 'flowCatLocal', c.workflows.filter((w) => w.category === 'local').length],
          ] as const
        )
          .map(
            ([cat, key, count]) => `
          <button class="svc-filter${cat === 'all' ? ' on' : ''}" type="button" role="tab" aria-selected="${cat === 'all' ? 'true' : 'false'}" data-flow-filter="${cat}"><span data-i18n="${key}">${escapeHtml(c[key])}</span><span class="svc-filter-count">${count}</span></button>`,
          )
          .join('')}
      </div>
      <div class="flow-grid" id="flowGrid">
        ${c.workflows
          .map(
            (w) => `
          <button class="flow-card${w.scope === 'local' ? ' local' : ''}" type="button" data-workflow="${escapeHtml(w.key)}" data-flow-cat="${escapeHtml(w.category)}">
            <div class="flow-meta">
              <span class="flow-scope">${w.scope === 'local' ? (lang === 'da' ? 'Lokalt + offentligt' : 'Local + public') : lang === 'da' ? 'Hostet' : 'Hosted'}</span>
              <span>/${escapeHtml(w.promptName)}</span>
            </div>
            <div class="flow-title">${escapeHtml(w.title)}</div>
            <div class="flow-desc">${escapeHtml(w.shortDesc)}</div>
            <div class="flow-chain">${escapeHtml(w.chain)}</div>
          </button>`,
          )
          .join('')}
      </div>
      <p class="flows-foot" data-i18n-html="flowsFooterHtml">${c.flowsFooterHtml}</p>
    </section>

    <section id="why-mcp">
      <div class="section-kicker" data-i18n="whyMcpKicker">${c.whyMcpKicker}</div>
      <h2 data-i18n="whyMcpH2">${c.whyMcpH2}</h2>
      <p class="section-sub" data-i18n="whyMcpSub">${c.whyMcpSub}</p>

      <div class="why-stage" id="whyMcpStage" data-plugged="true">
        <div class="why-stage-bar">
          <div class="why-stage-status">
            <span class="why-stage-dot" aria-hidden="true"></span>
            <span id="whyStageStatus">${escapeHtml(c.whyStagePlugged)}</span>
          </div>
          <div class="why-stage-toggle" id="whyToggleGroup" role="group" aria-label="${escapeHtml(c.whyToggleAria)}">
            <button class="why-tog-btn on" type="button" data-why-plug="on" aria-pressed="true" data-i18n="whyToggleOn">${c.whyToggleOn}</button>
            <button class="why-tog-btn" type="button" data-why-plug="off" aria-pressed="false" data-i18n="whyToggleOff">${c.whyToggleOff}</button>
          </div>
        </div>

        <div class="why-scene-wrap">
          <svg class="why-svg" viewBox="0 0 680 220" role="img" aria-labelledby="whySvgTitle whySvgDesc">
            <title id="whySvgTitle" data-i18n="whySvgTitle">${c.whySvgTitle}</title>
            <desc id="whySvgDesc" data-i18n="whySvgDesc">${c.whySvgDesc}</desc>
            <defs>
              <pattern id="whyDotGrid" width="18" height="18" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="0.9" fill="#e5e5df" />
              </pattern>
            </defs>

            <rect x="0" y="0" width="680" height="220" rx="8" fill="url(#whyDotGrid)" opacity="0.65" />

            <!-- Right branches (DK-MCP Hub -> 3 Danish live sources) -->
            <g fill="none" stroke-linecap="round">
              <path d="M423 93 C446 93, 446 38, 470 38" stroke="#d4d4cc" stroke-width="2" />
              <path d="M423 109 C446 109, 446 109, 470 109" stroke="#d4d4cc" stroke-width="2" />
              <path d="M423 125 C446 125, 446 180, 470 180" stroke="#d4d4cc" stroke-width="2" />

              <path class="why-branch-pulse b1" pathLength="100" d="M423 93 C446 93, 446 38, 470 38" stroke="#141413" stroke-width="2.6" />
              <path class="why-branch-pulse b2" pathLength="100" d="M423 109 C446 109, 446 109, 470 109" stroke="#141413" stroke-width="2.6" />
              <path class="why-branch-pulse b3" pathLength="100" d="M423 125 C446 125, 446 180, 470 180" stroke="#141413" stroke-width="2.6" />

              <path class="why-branch-back b1" pathLength="100" d="M423 93 C446 93, 446 38, 470 38" stroke="#16a34a" stroke-width="2.8" />
              <path class="why-branch-back b2" pathLength="100" d="M423 109 C446 109, 446 109, 470 109" stroke="#16a34a" stroke-width="2.8" />
              <path class="why-branch-back b3" pathLength="100" d="M423 125 C446 125, 446 180, 470 180" stroke="#16a34a" stroke-width="2.8" />
            </g>

            <!-- 3 Live Danish Source Chips -->
            <g class="why-src s1">
              <rect x="470" y="16" width="196" height="44" rx="10" fill="#ffffff" stroke="#d4d4cc" stroke-width="1.25" />
              <circle cx="491" cy="38" r="11" fill="#EAFF00" stroke="#141413" stroke-width="1.2" />
              <path d="M492.4 31.8 L487.4 38.6 H491.1 L489.7 44.2 L494.7 37.3 H491.1 Z" fill="#141413" />
              <text x="509" y="42.2" fill="#141413" font-family="Schibsted Grotesk, Helvetica Neue, Arial, sans-serif" font-size="12.5" font-weight="700" data-i18n="whySvgSrcPower">${escapeHtml(c.whySvgSrcPower)}</text>
              <text x="656" y="42" text-anchor="end" fill="#15803d" font-family="JetBrains Mono, ui-monospace, monospace" font-size="11" font-weight="700" data-i18n="whySvgSrcPowerVal">${escapeHtml(c.whySvgSrcPowerVal)}</text>
            </g>

            <g class="why-src s2">
              <rect x="470" y="87" width="196" height="44" rx="10" fill="#ffffff" stroke="#d4d4cc" stroke-width="1.25" />
              <circle cx="491" cy="109" r="11" fill="#f1f1ec" stroke="#d4d4cc" stroke-width="1.2" />
              <circle cx="491" cy="109" r="3.8" fill="#141413" />
              <g stroke="#141413" stroke-width="1.35" stroke-linecap="round">
                <line x1="491" y1="101.8" x2="491" y2="103.3" />
                <line x1="491" y1="114.7" x2="491" y2="116.2" />
                <line x1="483.8" y1="109" x2="485.3" y2="109" />
                <line x1="496.7" y1="109" x2="498.2" y2="109" />
                <line x1="485.9" y1="103.9" x2="487" y2="105" />
                <line x1="495" y1="113" x2="496.1" y2="114.1" />
                <line x1="496.1" y1="103.9" x2="495" y2="105" />
                <line x1="487" y1="113" x2="485.9" y2="114.1" />
              </g>
              <text x="509" y="113.2" fill="#141413" font-family="Schibsted Grotesk, Helvetica Neue, Arial, sans-serif" font-size="12.5" font-weight="700" data-i18n="whySvgSrcWeather">${escapeHtml(c.whySvgSrcWeather)}</text>
              <text x="656" y="113" text-anchor="end" fill="#666660" font-family="JetBrains Mono, ui-monospace, monospace" font-size="11" font-weight="600" data-i18n="whySvgSrcWeatherVal">${escapeHtml(c.whySvgSrcWeatherVal)}</text>
            </g>

            <g class="why-src s3">
              <rect x="470" y="158" width="196" height="44" rx="10" fill="#ffffff" stroke="#d4d4cc" stroke-width="1.25" />
              <circle cx="491" cy="180" r="11" fill="#f1f1ec" stroke="#d4d4cc" stroke-width="1.2" />
              <text x="491" y="184.4" text-anchor="middle" fill="#141413" font-family="Schibsted Grotesk, Helvetica Neue, Arial, sans-serif" font-size="13" font-weight="800">§</text>
              <text x="509" y="184.2" fill="#141413" font-family="Schibsted Grotesk, Helvetica Neue, Arial, sans-serif" font-size="12.5" font-weight="700" data-i18n="whySvgSrcLaw">${escapeHtml(c.whySvgSrcLaw)}</text>
              <text x="656" y="184" text-anchor="end" fill="#666660" font-family="JetBrains Mono, ui-monospace, monospace" font-size="11" font-weight="600" data-i18n="whySvgSrcLawVal">${escapeHtml(c.whySvgSrcLawVal)}</text>
            </g>

            <!-- DK-MCP Hub / Socket (Skarnlabs chamfered plate) -->
            <g>
              <rect class="why-socket-glow" x="317" y="93" width="7" height="32" rx="3" />
              <polygon points="321,74 413,74 423,84 423,144 331,144 321,134" fill="#161617" />
              <rect x="336" y="91" width="18" height="13" rx="1.5" fill="#C8102E" />
              <rect x="342" y="91" width="2.4" height="13" fill="#ffffff" />
              <rect x="336" y="96.3" width="18" height="2.4" fill="#ffffff" />
              <text x="360" y="102" fill="#f2f2ec" font-family="Schibsted Grotesk, Helvetica Neue, Arial, sans-serif" font-size="12.5" font-weight="800" letter-spacing="-0.01em">DK-MCP</text>
              <text x="336" y="126" fill="rgba(242,242,236,0.68)" font-family="JetBrains Mono, ui-monospace, monospace" font-size="10" font-weight="600" letter-spacing="0.09em">MCP HUB</text>
              <circle class="why-hub-led" cx="408" cy="88" r="3.5" />
              <circle cx="423" cy="93" r="2.2" fill="#f2f2ec" />
              <circle cx="423" cy="109" r="2.2" fill="#f2f2ec" />
              <circle cx="423" cy="125" r="2.2" fill="#f2f2ec" />
            </g>

            <!-- Whimsical contact sparks at plug seam -->
            <g class="why-sparks" stroke-linecap="round">
              <line x1="319" y1="88" x2="319" y2="80" stroke="#141413" stroke-width="1.8" />
              <line x1="312" y1="91" x2="306" y2="85" stroke="#141413" stroke-width="1.6" />
              <line x1="326" y1="90" x2="331" y2="84" stroke="#EAFF00" stroke-width="2.2" />
              <line x1="319" y1="130" x2="319" y2="138" stroke="#141413" stroke-width="1.8" />
              <line x1="312" y1="127" x2="306" y2="133" stroke="#EAFF00" stroke-width="2.2" />
              <line x1="326" y1="128" x2="331" y2="134" stroke="#141413" stroke-width="1.6" />
            </g>

            <!-- Flexible cords between AI Bot and MCP Plug -->
            <g class="why-cord-on" fill="none" stroke-linecap="round">
              <path d="M148 109 C174 109, 182 126, 208 126 C224 126, 228 109, 244 109" stroke="#141413" stroke-width="2.6" />
              <path class="why-pulse-main" pathLength="100" d="M148 109 C174 109, 182 126, 208 126 C224 126, 228 109, 244 109" stroke="#EAFF00" stroke-width="4.2" />
              <path class="why-pulse-return" pathLength="100" d="M148 109 C174 109, 182 126, 208 126 C224 126, 228 109, 244 109" stroke="#16a34a" stroke-width="3.2" />
            </g>
            <g class="why-cord-off" fill="none" stroke-linecap="round">
              <path d="M148 109 C168 109, 174 148, 194 140 C204 136, 208 126, 214 121" stroke="#b8b8ae" stroke-width="2.4" stroke-dasharray="5 4" />
            </g>

            <!-- Clickable MCP Plug -->
            <g class="why-plug-group" id="whyPlugHit" tabindex="0" role="button" aria-pressed="true" aria-label="${escapeHtml(c.whyToggleAria)}">
              <rect x="307" y="100" width="13" height="5" rx="2" fill="#141413" />
              <rect x="307" y="113" width="13" height="5" rx="2" fill="#141413" />
              <rect x="300" y="96" width="8" height="26" rx="2" fill="#e5e5df" stroke="#141413" stroke-width="1.4" />
              <rect class="why-plug-body" x="244" y="91" width="57" height="36" rx="8" fill="#ffffff" stroke="#141413" stroke-width="1.8" />
              <rect class="why-plug-stripe" x="292" y="95" width="4" height="28" rx="2" />
              <text x="268" y="113.5" text-anchor="middle" fill="#141413" font-family="JetBrains Mono, ui-monospace, monospace" font-size="12.5" font-weight="800" letter-spacing="0.06em">MCP</text>
              <text x="272" y="143" text-anchor="middle" fill="#666660" font-family="JetBrains Mono, ui-monospace, monospace" font-size="9.5" font-weight="600" data-i18n="whySvgPlugHint">${escapeHtml(c.whySvgPlugHint)}</text>
            </g>

            <!-- Left Actor: Friendly Little AI Bot -->
            <g>
              <!-- Speech bubble: Plugged in (live answer) -->
              <g class="why-bubble-on">
                <rect x="10" y="10" width="182" height="34" rx="17" fill="#ffffff" stroke="#141413" stroke-width="1.35" />
                <polygon points="95,44 107,44 101,51" fill="#ffffff" stroke="#141413" stroke-width="1.35" stroke-linejoin="round" />
                <rect x="93" y="41" width="16" height="4" fill="#ffffff" />
                <circle cx="25" cy="27" r="3.5" fill="#16a34a" />
                <text x="108" y="31" text-anchor="middle" fill="#141413" font-family="JetBrains Mono, ui-monospace, monospace" font-size="11" font-weight="700" data-i18n="whySvgBubbleOn">${escapeHtml(c.whySvgBubbleOn)}</text>
              </g>

              <!-- Speech bubble: Unplugged (guessing) -->
              <g class="why-bubble-off">
                <rect x="18" y="10" width="166" height="34" rx="17" fill="#f1f1ec" stroke="#b8b8ae" stroke-width="1.35" stroke-dasharray="4 3" />
                <polygon points="95,44 107,44 101,51" fill="#f1f1ec" stroke="#b8b8ae" stroke-width="1.35" stroke-linejoin="round" />
                <rect x="93" y="41" width="16" height="4" fill="#f1f1ec" />
                <text x="101" y="31.2" text-anchor="middle" fill="#666660" font-family="Schibsted Grotesk, Helvetica Neue, Arial, sans-serif" font-size="12" font-weight="600" data-i18n="whySvgBubbleOff">${escapeHtml(c.whySvgBubbleOff)}</text>
              </g>

              <!-- Floating '?' marks when unplugged -->
              <g class="why-qmarks" fill="#666660" font-family="JetBrains Mono, ui-monospace, monospace" font-weight="700">
                <text class="why-q1" x="48" y="75" font-size="14">?</text>
                <text class="why-q2" x="148" y="71" font-size="12">?</text>
              </g>

              <!-- Bot Character -->
              <g class="why-bot">
                <line x1="101" y1="65" x2="101" y2="78" stroke="#141413" stroke-width="2" stroke-linecap="round" />
                <circle class="why-antenna-tip" cx="101" cy="61" r="4.8" stroke-width="1.5" />
                <rect x="55" y="100" width="6" height="18" rx="3" fill="#161617" />
                <rect x="141" y="101" width="7" height="16" rx="2.5" fill="#161617" />
                <rect x="61" y="78" width="80" height="62" rx="16" fill="#161617" />
                <rect x="71" y="88" width="60" height="38" rx="9" fill="#f8f8f5" />

                <!-- Happy plugged-in face -->
                <g class="why-face-on">
                  <ellipse class="why-eye" cx="90" cy="104" rx="3.8" ry="4.5" fill="#141413" />
                  <ellipse class="why-eye" cx="112" cy="104" rx="3.8" ry="4.5" fill="#141413" />
                  <circle cx="88.8" cy="102.4" r="1.2" fill="#ffffff" />
                  <circle cx="110.8" cy="102.4" r="1.2" fill="#ffffff" />
                  <path d="M93 115 Q101 121 109 115" fill="none" stroke="#141413" stroke-width="2" stroke-linecap="round" />
                </g>

                <!-- Puzzled unplugged face -->
                <g class="why-face-off">
                  <circle cx="90" cy="104" r="2.6" fill="#141413" />
                  <circle cx="112" cy="103" r="4.6" fill="none" stroke="#141413" stroke-width="1.8" />
                  <circle cx="112" cy="103" r="1.4" fill="#141413" />
                  <path d="M93 116 Q97 113 101 116 T109 116" fill="none" stroke="#141413" stroke-width="1.8" stroke-linecap="round" />
                </g>
              </g>

              <text x="101" y="164" text-anchor="middle" fill="#141413" font-family="JetBrains Mono, ui-monospace, monospace" font-size="11" font-weight="700" letter-spacing="0.09em" data-i18n="whySvgAiLabel">${escapeHtml(c.whySvgAiLabel)}</text>
              <text x="101" y="182" text-anchor="middle" fill="#666660" font-family="Schibsted Grotesk, Helvetica Neue, Arial, sans-serif" font-size="11.5" data-i18n="whySvgPromptHint">${escapeHtml(c.whySvgPromptHint)}</text>
            </g>
          </svg>
        </div>

        <p class="why-stage-caption" id="whyStageCaption">${escapeHtml(c.whyCaptionPlugged)}</p>
      </div>

      <div class="why-points">
        <div class="why-point">
          <span class="why-point-num">01</span>
          <h3 data-i18n="whyP1Title">${c.whyP1Title}</h3>
          <p data-i18n="whyP1Body">${c.whyP1Body}</p>
        </div>
        <div class="why-point">
          <span class="why-point-num">02</span>
          <h3 data-i18n="whyP2Title">${c.whyP2Title}</h3>
          <p data-i18n="whyP2Body">${c.whyP2Body}</p>
        </div>
        <div class="why-point">
          <span class="why-point-num">03</span>
          <h3 data-i18n="whyP3Title">${c.whyP3Title}</h3>
          <p data-i18n="whyP3Body">${c.whyP3Body}</p>
        </div>
      </div>
    </section>

    <section id="privacy">
      <div class="privacy-head">
        <div>
          <h2 data-i18n="privacyH2">${c.privacyH2}</h2>
          <p class="section-sub" data-i18n="privacySub">${c.privacySub}</p>
        </div>
        <div class="eu-seal" tabindex="0" aria-describedby="euSealPop">
          ${EU_GDPR_SEAL_SVG}
          <span class="eu-pop" id="euSealPop" role="tooltip">
            <span class="eu-pop-title" data-i18n="euSealTitle">${c.euSealTitle}</span>
            <span class="eu-pop-body" data-i18n="euSealBody">${c.euSealBody}</span>
          </span>
        </div>
      </div>
      <div class="privacy-grid">
        <div class="privacy-card">
          <h3 data-i18n="p1Title">${c.p1Title}</h3>
          <p data-i18n="p1Body">${c.p1Body}</p>
        </div>
        <div class="privacy-card">
          <h3 data-i18n="p2Title">${c.p2Title}</h3>
          <p data-i18n="p2Body">${c.p2Body}</p>
        </div>
        <div class="privacy-card">
          <h3 data-i18n="p3Title">${c.p3Title}</h3>
          <p data-i18n="p3Body">${c.p3Body}</p>
        </div>
        <div class="privacy-card">
          <h3 data-i18n="p4Title">${c.p4Title}</h3>
          <p data-i18n="p4Body">${c.p4Body}</p>
          <a class="verify-bar" id="verifyBar" href="/status.json">
            <span class="verify-dot" id="verifyDot"></span>
            <span id="verifyText" data-i18n="verifyChecking">${c.verifyChecking}</span>
          </a>
        </div>
      </div>

      <details class="tech-details" id="techDetails">
        <summary data-i18n="techSummary">${c.techSummary}</summary>
        <div class="tech-grid">
          <div class="client-tabs" role="tablist" aria-label="AI clients">
            ${clientTabsHtml}
          </div>
          <div class="client-panel" id="clientSetupPanel" role="tabpanel">
            ${initialClientPanelHtml}
          </div>
          <p class="tech-note" data-i18n="techBudgetNote">${c.techBudgetNote}</p>
          <p class="tech-note" data-i18n="techProtoNote">${c.techProtoNote}</p>
        </div>
      </details>
    </section>

    <section class="share-band" id="share" aria-labelledby="shareHeading">
      <div class="share-head">
        <div>
          <div class="share-kicker" data-i18n="shareKicker">${c.shareKicker}</div>
          <h3 class="share-title" id="shareHeading" data-i18n="shareHeading">${c.shareHeading}</h3>
          <p class="share-sub" data-i18n="shareSub">${c.shareSub}</p>
        </div>
        <div class="share-utils">
          <button class="share-util-btn" type="button" id="shareCopyLinkBtn" data-i18n="shareCopyLink">${c.shareCopyLink}</button>
          <button class="share-util-btn" type="button" id="shareNativeBtn" data-i18n="shareNative" hidden>${c.shareNative}</button>
        </div>
      </div>
      <div class="share-row" role="group" aria-label="Share networks">
        <a class="share-pill primary" data-share="theta" href="${escapeHtml(ssrShareHrefs.theta)}" target="_blank" rel="noopener noreferrer">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><ellipse cx="12" cy="12" rx="7" ry="9.2"/><line x1="6.2" y1="12" x2="17.8" y2="12"/></svg>
          <span>Theta</span>
        </a>
        <a class="share-pill" data-share="meningspunktet" href="${escapeHtml(ssrShareHrefs.meningspunktet)}" target="_blank" rel="noopener noreferrer">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-1.9 5.4A8.5 8.5 0 0 1 12.5 20a8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 8.5-8.5h.5a8.5 8.5 0 0 1 8 8.5Z"/><circle cx="12.5" cy="11.5" r="1.4" fill="currentColor" stroke="none"/></svg>
          <span>Meningspunktet</span>
        </a>
        <a class="share-pill" data-share="feddit" href="${escapeHtml(ssrShareHrefs.feddit)}" target="_blank" rel="noopener noreferrer">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 13.5c.8 1.5 2.1 2.2 3.5 2.2s2.7-.7 3.5-2.2"/><circle cx="9.2" cy="10" r="1.1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="10" r="1.1" fill="currentColor" stroke="none"/></svg>
          <span>Feddit.dk</span>
        </a>
        <a class="share-pill" data-share="mastodon" href="${escapeHtml(ssrShareHrefs.mastodon)}" target="_blank" rel="noopener noreferrer">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.3 13.9c-.3 1.5-2.6 3.1-5.2 3.4-1.4.2-2.7.3-4.2.2-2.3-.1-4.2-.6-4.2-.6 0 .2 0 .5.1.7.3 2.1 2.1 2.3 3.9 2.3 1.8.1 3.4-.4 3.4-.4l.1 1.6s-1.2.7-3.5.8c-1.2.1-2.8 0-4.6-.5-3.9-1-4.6-5.2-4.7-9.4v-2.7c0-4.3 2.8-5.6 2.8-5.6C6.6 3 9 2.7 11.9 2.7h.1c2.9 0 5.3.3 6.7 1 0 0 2.8 1.3 2.8 5.6 0 0 0 3.2-.2 4.6ZM18 8.9c0-1-.3-1.8-.8-2.4-.5-.6-1.3-.9-2.2-.9-1.1 0-1.9.4-2.4 1.3l-.5.9-.5-.9c-.5-.9-1.3-1.3-2.4-1.3-.9 0-1.6.3-2.2.9-.5.6-.8 1.4-.8 2.4v5h2V9.1c0-1 .4-1.5 1.3-1.5.9 0 1.4.6 1.4 1.8v2.7h2V9.4c0-1.2.5-1.8 1.4-1.8.9 0 1.3.5 1.3 1.5v4.8h2v-5Z"/></svg>
          <span>Mastodon</span>
        </a>
        <span class="share-sep" aria-hidden="true"></span>
        <a class="share-pill subtle" data-share="bluesky" href="${escapeHtml(ssrShareHrefs.bluesky)}" target="_blank" rel="noopener noreferrer">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5.2 3.9C7.8 5.9 10.6 9.9 12 12.8c1.4-2.9 4.2-6.9 6.8-8.9 1.8-1.4 4.7-2.4 4.7.9 0 .7-.4 5.5-.6 6.3-.8 2.7-3.5 3.4-6 3 4.3.7 5.4 3.1 3 5.5-4.5 4.6-6.5-1.2-7-2.6-.1-.3-.2-.4-.2-.4s-.1.1-.2.4c-.5 1.4-2.5 7.2-7 2.6-2.4-2.4-1.3-4.8 3-5.5-2.5.4-5.2-.3-6-3-.2-.8-.6-5.6-.6-6.3 0-3.3 2.9-2.3 4.7-.9Z"/></svg>
          <span>Bluesky</span>
        </a>
        <a class="share-pill subtle" data-share="linkedin" href="${escapeHtml(ssrShareHrefs.linkedin)}" target="_blank" rel="noopener noreferrer">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.94 8.5H3.56V19.5H6.94V8.5ZM5.25 3.5C4.14 3.5 3.25 4.39 3.25 5.5C3.25 6.6 4.14 7.5 5.25 7.5C6.35 7.5 7.25 6.6 7.25 5.5C7.25 4.39 6.35 3.5 5.25 3.5ZM20.44 13.02C20.44 9.88 18.76 8.22 16.16 8.22C14.37 8.22 13.48 9.2 13.02 9.93V8.5H9.65C9.7 9.48 9.65 19.5 9.65 19.5H13.02V13.36C13.02 13.02 13.05 12.69 13.15 12.45C13.42 11.78 14.03 11.09 15.07 11.09C16.41 11.09 17.06 12.11 17.06 13.6V19.5H20.44V13.02Z"/></svg>
          <span>LinkedIn</span>
        </a>
      </div>
      <div class="quiet-nod" id="quietNod" hidden>
        <div class="quiet-nod-copy">
          <span class="quiet-nod-tag" data-i18n="quietNodTag">${c.quietNodTag}</span>
          <p class="quiet-nod-text" data-i18n="quietNodText">${c.quietNodText}</p>
        </div>
        <button class="quiet-nod-btn" type="button" id="quietCopyBtn" data-i18n="shareCopyLink">${c.shareCopyLink}</button>
      </div>
    </section>

    <div class="plate studio">
      <div class="studio-copy">
        <div class="studio-kicker">${SKARNLABS_LOGO_SVG}<span data-i18n="studioKicker">${c.studioKicker}</span></div>
        <h3 data-i18n="studioH3">${c.studioH3}</h3>
        <p data-i18n="studioBody">${c.studioBody}</p>
      </div>
      <div class="studio-actions">
        <a class="studio-btn plate-sm" href="${SKARNLABS_UTM_BASE}&amp;utm_content=studio_cta" data-i18n="studioVisit">${c.studioVisit}</a>
        <a class="studio-btn outline" href="https://github.com/thrugz/dk-mcp" data-i18n="studioSource">${c.studioSource}</a>
      </div>
    </div>

    <footer>
      <div class="footer-top">
        <div data-i18n-html="footerLeftHtml">${c.footerLeftHtml}</div>
        <div class="eu-made" tabindex="0" aria-describedby="euMadePop">
          ${EU_FLAG_BADGE_SVG}
          <span data-i18n="euMadeLabel">${c.euMadeLabel}</span>
          <span class="eu-pop" id="euMadePop" role="tooltip">
            <span class="eu-pop-title" data-i18n="euMadeTitle">${c.euMadeTitle}</span>
            <span class="eu-pop-body" data-i18n="euMadeBody">${c.euMadeBody}</span>
          </span>
        </div>
      </div>
      <div class="footer-disc" data-i18n="footerRight">${c.footerRight}</div>
    </footer>
  </div>

  <!-- Quiet Service Modal -->
  <div class="backdrop" id="modalBackdrop" aria-hidden="true">
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-head">
        <div>
          <div class="modal-badge" id="mBadge"></div>
          <h3 id="mTitle"></h3>
          <div class="modal-sub" id="mSub"></div>
        </div>
        <button class="modal-close" type="button" data-close-modal="1" aria-label="Close">×</button>
      </div>
      <div class="modal-steps" id="mSteps"></div>
      <pre class="m-code" id="mCode"></pre>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">
        <button class="btn" type="button" id="mCopyBtn" data-i18n="modalCopy">${c.modalCopy}</button>
        <button class="btn ghost" type="button" data-close-modal="1" data-i18n="modalDone">${c.modalDone}</button>
      </div>
      <div class="m-tools-label" data-i18n="modalToolsLabel">${c.modalToolsLabel}</div>
      <div class="m-tools" id="mTools"></div>
    </div>
  </div>

  <div class="toast" id="toast"></div>`;

  const scriptBody = `
    const MCP_URL = ${safeJsonForScript(mcpUrl)};
    const CANONICAL_ORIGIN = ${safeJsonForScript(canonicalOrigin)};
    const COPY = ${safeJsonForScript(allCopy)};
    const PUB_SERVICES = ${safeJsonForScript(Array.from(PUBLIC_SERVICES))};
    const PUB_BUNDLES = ${safeJsonForScript(PUBLIC_BUNDLES)};
    const PUB_TOOL_COUNTS = ${safeJsonForScript(pubToolCounts)};
    const INITIAL_STAGE = ${safeJsonForScript(initialStagePayload)};
    const INITIAL_HORIZON = ${safeJsonForScript(initialHorizonPayload)};
    const SEASONAL_PICKS = ${safeJsonForScript(seasonalPayload)};
    const hzSubs = Object.assign({}, INITIAL_HORIZON);
    const toolCache = new Map();
    let LANG = ${safeJsonForScript(lang)};
    let activeClientKey = 'chatgpt';
    let activeServiceKey = null;
    let activeWorkflowKey = null;
    let activeFlowCat = 'all';
    let statusSnapshot = null;
    let statsSnapshot = null;

    // Connect Wizard unified state
    const selectedPubMods = new Set(PUB_SERVICES);
    let builderModePref = 'auto'; // 'auto' | 'compact' | 'direct'
    let activeMcpUrl = MCP_URL + '/compact';
    let wizardSlide = 'edition'; // 'edition' | 'custom' | 'connect'
    let wizardEdition = 'compact'; // 'full' | 'compact' | 'custom'
    let wizHeightTimer = null;

    function prefersReducedMotion() {
      return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    function setsEqual(a, arr) {
      if (a.size !== arr.length) return false;
      for (let i = 0; i < arr.length; i++) {
        if (!a.has(arr[i])) return false;
      }
      return true;
    }

    function flashEl(el, cls) {
      if (!el) return;
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
    }

    function computeBuilderState() {
      const modCount = selectedPubMods.size;
      const ordered = PUB_SERVICES.filter((m) => selectedPubMods.has(m));
      let directTools = 0;
      for (let i = 0; i < ordered.length; i++) {
        directTools += PUB_TOOL_COUNTS[ordered[i]] || 1;
      }
      const isAll = modCount === PUB_SERVICES.length;
      let matchedBundle = null;
      if (!isAll && modCount > 0) {
        const keys = Object.keys(PUB_BUNDLES);
        for (let i = 0; i < keys.length; i++) {
          if (setsEqual(selectedPubMods, PUB_BUNDLES[keys[i]])) {
            matchedBundle = keys[i];
            break;
          }
        }
      }
      const effectiveMode =
        builderModePref === 'auto'
          ? (isAll || directTools > 30 ? 'compact' : 'direct')
          : builderModePref;
      const effectiveTools = modCount === 0 ? 0 : effectiveMode === 'compact' ? 2 : directTools;
      const estTokens = modCount === 0 ? 0 : effectiveMode === 'compact' ? 430 : Math.round(directTools * 224);

      let url = '';
      if (modCount > 0) {
        if (isAll) {
          url = effectiveMode === 'compact' ? MCP_URL + '/compact' : MCP_URL;
        } else if (matchedBundle) {
          url = MCP_URL + '/' + matchedBundle + (effectiveMode === 'compact' ? '?mode=compact' : '');
        } else {
          url = MCP_URL + (effectiveMode === 'compact' ? '/compact' : '') + '?services=' + ordered.join(',');
        }
      }
      return { modCount, ordered, directTools, effectiveTools, estTokens, isAll, matchedBundle, effectiveMode, url };
    }

    function formatTokensShort(tok) {
      if (tok >= 1000) {
        const num = (tok / 1000).toFixed(1).replace(/\\.0$/, '');
        return '~' + (LANG === 'da' ? num.replace('.', ',') : num) + 'K tok';
      }
      return '~' + tok + ' tok';
    }

    function syncWizardChrome() {
      const wiz = document.getElementById('connectWizard');
      if (!wiz) return;
      wiz.setAttribute('data-wiz-state', wizardSlide);
      const isCustomFlow = wizardEdition === 'custom' || wizardSlide === 'custom';

      const backBtn = document.getElementById('wizBackBtn');
      if (backBtn) backBtn.hidden = wizardSlide === 'edition';

      const sepMod = document.getElementById('wizSepModules');
      const crumbEd = document.getElementById('wizCrumbEdition');
      const crumbMod = document.getElementById('wizCrumbModules');
      const crumbConn = document.getElementById('wizCrumbConnect');
      const connNum = document.getElementById('wizConnectStepNum');

      if (sepMod) sepMod.hidden = !isCustomFlow;
      if (crumbMod) crumbMod.hidden = !isCustomFlow;
      if (connNum) connNum.textContent = isCustomFlow ? '3' : '2';

      if (crumbEd) {
        crumbEd.classList.toggle('active', wizardSlide === 'edition');
        crumbEd.classList.toggle('done', wizardSlide !== 'edition');
      }
      if (crumbMod) {
        crumbMod.classList.toggle('active', wizardSlide === 'custom');
        crumbMod.classList.toggle('done', isCustomFlow && wizardSlide === 'connect');
      }
      if (crumbConn) {
        crumbConn.classList.toggle('active', wizardSlide === 'connect');
        crumbConn.classList.remove('done');
      }
    }

    function goToWizardSlide(nextSlide, dir) {
      if (nextSlide !== 'edition' && nextSlide !== 'custom' && nextSlide !== 'connect') return;
      if (nextSlide === wizardSlide) {
        syncWizardChrome();
        return;
      }
      const vp = document.getElementById('wizViewport');
      const prevEl = document.querySelector('.wiz-slide.active');
      const nextEl = document.querySelector('.wiz-slide[data-wiz-slide="' + nextSlide + '"]');
      if (!nextEl) return;

      const reduced = prefersReducedMotion();
      const startH = vp && !reduced ? vp.offsetHeight : 0;

      if (prevEl) prevEl.classList.remove('active', 'enter-next', 'enter-prev');
      nextEl.classList.add('active');
      if (!reduced) {
        nextEl.classList.remove('enter-next', 'enter-prev');
        void nextEl.offsetWidth;
        nextEl.classList.add(dir === 'prev' ? 'enter-prev' : 'enter-next');
      }

      wizardSlide = nextSlide;
      syncWizardChrome();

      if (vp && !reduced && startH > 0) {
        vp.classList.add('animating');
        vp.style.height = startH + 'px';
        const endH = nextEl.offsetHeight;
        requestAnimationFrame(() => {
          vp.style.height = endH + 'px';
        });
        clearTimeout(wizHeightTimer);
        wizHeightTimer = setTimeout(() => {
          vp.style.height = '';
          vp.classList.remove('animating');
        }, 300);
      }
    }

    function chooseWizardEdition(edition) {
      if (edition === 'full') {
        wizardEdition = 'full';
        selectedPubMods.clear();
        PUB_SERVICES.forEach((m) => selectedPubMods.add(m));
        builderModePref = 'direct';
        renderBuilder('force');
        goToWizardSlide('connect', 'next');
      } else if (edition === 'compact') {
        wizardEdition = 'compact';
        selectedPubMods.clear();
        PUB_SERVICES.forEach((m) => selectedPubMods.add(m));
        builderModePref = 'compact';
        renderBuilder('force');
        goToWizardSlide('connect', 'next');
      } else if (edition === 'custom') {
        wizardEdition = 'custom';
        if (selectedPubMods.size === PUB_SERVICES.length) {
          selectedPubMods.clear();
          builderModePref = 'auto';
        }
        renderBuilder(false);
        goToWizardSlide('custom', 'next');
      }
    }

    function wizardGoBack() {
      if (wizardSlide === 'connect' && wizardEdition === 'custom') {
        goToWizardSlide('custom', 'prev');
      } else {
        goToWizardSlide('edition', 'prev');
      }
    }

    function renderBuilder(shouldFlashUrl) {
      const dict = COPY[LANG];
      if (!dict) return;
      const st = computeBuilderState();
      const prevUrl = activeMcpUrl;
      if (st.url) activeMcpUrl = st.url;

      const modWord = st.modCount === 1 ? dict.builderModSingle : dict.builderModsWord;
      const toolWordDirect = st.directTools === 1 ? dict.builderToolSingle : dict.builderToolsWord;

      // Update fast starter-pack pills inside wizard
      document.querySelectorAll('[data-bundle-preset]').forEach((btn) => {
        const key = btn.getAttribute('data-bundle-preset');
        const active =
          (key === 'all-compact' && st.isAll) ||
          (st.matchedBundle && key === st.matchedBundle);
        btn.classList.toggle('active', Boolean(active));
      });

      // Update clear / select-all utility link
      document.querySelectorAll('#builderClearBtn, [data-clear-mods]').forEach((btn) => {
        btn.textContent = st.modCount === 0 ? dict.builderSelectAll : dict.builderClear;
      });

      // Sync all 33 separate MCP module tiles inside #wizModGrid
      document.querySelectorAll('#wizModGrid .svc-pick[data-pub-mod]').forEach((tile) => {
        const mod = tile.getAttribute('data-pub-mod');
        const on = Boolean(mod && selectedPubMods.has(mod));
        tile.classList.toggle('selected', on);
        tile.setAttribute('aria-checked', on ? 'true' : 'false');
      });

      const badge = document.getElementById('builderBadge');
      const statsEl = document.getElementById('builderStats');
      const fill = document.getElementById('builderBarFill');
      const tipPop = document.getElementById('builderTipPop');
      const modeSwitch = document.getElementById('builderModeSwitch');
      const compactBtn = document.getElementById('modeCompactBtn');
      const directBtn = document.getElementById('modeDirectBtn');
      const compactSep = document.getElementById('modeCompactSep');
      const directSep = document.getElementById('modeDirectSep');
      const compactCount = document.getElementById('modeCompactCount');
      const directCount = document.getElementById('modeDirectCount');

      let tier = 'lean';
      if (st.modCount === 0) tier = 'good';
      else if (st.effectiveMode === 'compact' || st.effectiveTools <= 25) tier = 'lean';
      else if (st.effectiveTools <= 40) tier = 'good';
      else tier = 'heavy';

      const isCompact = st.effectiveMode === 'compact';
      const isDirect = st.effectiveMode === 'direct';
      const isHeavyDirect = st.modCount > 0 && isDirect && tier === 'heavy';

      if (modeSwitch && dict.builderModeAria) {
        modeSwitch.setAttribute('aria-label', dict.builderModeAria);
      }
      if (compactBtn) {
        compactBtn.classList.toggle('on', isCompact);
        compactBtn.classList.toggle('nudge', isHeavyDirect);
        compactBtn.setAttribute('aria-pressed', isCompact ? 'true' : 'false');
      }
      if (compactSep) compactSep.hidden = st.modCount === 0;
      if (compactCount) {
        compactCount.textContent = st.modCount > 0 ? '2 ' + dict.builderToolsWord : '';
      }
      if (directBtn) {
        directBtn.classList.toggle('on', isDirect);
        directBtn.setAttribute('aria-pressed', isDirect ? 'true' : 'false');
      }
      if (directSep) directSep.hidden = st.modCount === 0;
      if (directCount) {
        directCount.textContent = st.modCount > 0 ? st.directTools + ' ' + toolWordDirect : '';
      }

      const statusText =
        st.modCount === 0
          ? '—'
          : tier === 'lean'
            ? dict.builderStatusLean
            : tier === 'good'
              ? dict.builderStatusGood
              : dict.builderStatusHeavy;

      const tipText =
        st.modCount === 0
          ? dict.builderEmptySub
          : isCompact
            ? dict.builderCompactTip
            : tier === 'heavy'
              ? dict.builderHeavyTip
              : dict.builderDirectTip;

      if (badge) {
        badge.className = 'budget-badge' + (tier === 'lean' ? '' : ' ' + tier);
        badge.textContent = statusText;
      }
      if (tipPop) tipPop.textContent = tipText;
      if (statsEl) {
        if (st.modCount === 0) {
          statsEl.textContent = dict.builderEmptyTitle;
        } else {
          const tw = st.effectiveMode === 'compact' ? dict.builderRouterToolsWord : toolWordDirect;
          statsEl.textContent =
            st.modCount + ' ' + modWord + ' · ' + st.effectiveTools + ' ' + tw + ' · ' + formatTokensShort(st.estTokens);
        }
      }
      if (fill) {
        fill.className = 'budget-fill' + (tier === 'lean' ? '' : ' ' + tier);
        const pct = st.modCount === 0 ? 0 : Math.max(6, Math.min(100, Math.round((st.effectiveTools / 66) * 100)));
        fill.style.width = pct + '%';
      }

      const wizNextBtn = document.getElementById('wizCustomNextBtn');
      if (wizNextBtn) wizNextBtn.disabled = st.modCount === 0;

      // Sync Wizard Connect slide edition badge, cost, verdict + hover explainer + live URL
      const edBadge = document.getElementById('wizEditionBadge');
      if (edBadge) {
        if (st.isAll && st.effectiveMode === 'compact') {
          edBadge.textContent = dict.wizBadgeCompact;
        } else if (st.isAll && st.effectiveMode === 'direct') {
          edBadge.textContent = dict.wizBadgeFull;
        } else if (st.modCount > 0) {
          edBadge.textContent =
            dict.wizBadgeCustom + ' · ' + st.modCount + ' ' + modWord +
            (st.effectiveMode === 'compact' ? ' (' + dict.wizCompactTitle + ')' : ' · ' + st.directTools + ' ' + toolWordDirect);
        } else {
          edBadge.textContent = dict.builderEmptyTitle;
        }
      }
      const connCost = document.getElementById('wizConnectCost');
      if (connCost) connCost.textContent = st.modCount > 0 ? formatTokensShort(st.estTokens) : '';
      const connBadge = document.getElementById('wizConnectBadge');
      if (connBadge) {
        connBadge.className = 'budget-badge' + (tier === 'lean' ? '' : ' ' + tier);
        connBadge.textContent = statusText;
      }
      const connTip = document.getElementById('wizConnectTip');
      if (connTip) connTip.textContent = tipText;

      const heroUrlEl = document.getElementById('mcpUrl');
      if (heroUrlEl && st.url) {
        heroUrlEl.textContent = st.url;
        if (shouldFlashUrl && (st.url !== prevUrl || shouldFlashUrl === 'force')) flashEl(heroUrlEl, 'flash');
      }

      syncWizardChrome();
      renderClientSetup(false);
    }

    function togglePubMod(mod, skipTileFlash) {
      if (!mod || PUB_SERVICES.indexOf(mod) === -1) return;
      const turningOn = !selectedPubMods.has(mod);
      if (turningOn) selectedPubMods.add(mod);
      else selectedPubMods.delete(mod);
      if (selectedPubMods.size > 0 && selectedPubMods.size < PUB_SERVICES.length) {
        wizardEdition = 'custom';
      }
      if (builderModePref === 'compact' && selectedPubMods.size > 0 && selectedPubMods.size <= 15) {
        builderModePref = 'auto';
      }
      if (!skipTileFlash) {
        const tile = document.querySelector('#wizModGrid .svc-pick[data-pub-mod="' + mod + '"]');
        if (tile) {
          tile.classList.remove('flash-on', 'flash-off');
          void tile.offsetWidth;
          tile.classList.add(turningOn ? 'flash-on' : 'flash-off');
        }
      }
      renderBuilder('force');
    }

    function applyBundlePreset(preset) {
      selectedPubMods.clear();
      if (preset === 'all-compact') {
        PUB_SERVICES.forEach((m) => selectedPubMods.add(m));
        builderModePref = 'compact';
      } else if (PUB_BUNDLES[preset]) {
        PUB_BUNDLES[preset].forEach((m) => selectedPubMods.add(m));
        wizardEdition = 'custom';
        builderModePref = 'direct';
      } else {
        return;
      }
      renderBuilder('force');
      let idx = 0;
      document.querySelectorAll('#wizModGrid .svc-pick[data-pub-mod]').forEach((el) => {
        const mod = el.getAttribute('data-pub-mod');
        if (mod && selectedPubMods.has(mod)) {
          const delay = Math.min(idx * 12, 180);
          idx++;
          setTimeout(() => flashEl(el, 'flash-on'), delay);
        }
      });
    }

    function clearPubSelection() {
      if (selectedPubMods.size === 0) {
        applyBundlePreset('all-compact');
        return;
      }
      selectedPubMods.clear();
      wizardEdition = 'custom';
      builderModePref = 'auto';
      renderBuilder(false);
    }

    function setBuilderMode(mode) {
      if (mode !== 'compact' && mode !== 'direct') return;
      builderModePref = mode;
      if (selectedPubMods.size === PUB_SERVICES.length && wizardSlide !== 'custom') {
        wizardEdition = mode === 'compact' ? 'compact' : 'full';
      }
      renderBuilder('force');
    }

    function resolveSnippetCode(rawCode) {
      return String(rawCode || '').split(MCP_URL).join(activeMcpUrl);
    }

    function getActiveClient() {
      const list = (COPY[LANG] && COPY[LANG].clients) || [];
      return list.find(cl => cl.id === activeClientKey) || list[0] || null;
    }

    function populateClientPanel(panel, client, dict) {
      if (!panel) return;
      panel.textContent = '';

      const note = document.createElement('p');
      note.className = 'client-guide-note';
      note.textContent = client.note;
      panel.appendChild(note);

      client.snippets.forEach((sn, idx) => {
        const liveCode = resolveSnippetCode(sn.code);
        const block = document.createElement('div');
        const label = document.createElement('div');
        label.className = 'tech-row-label';
        label.textContent = sn.label;
        block.appendChild(label);

        const row = document.createElement('div');
        row.className = 'install-row';
        if (liveCode.indexOf('\\n') !== -1) row.style.alignItems = 'flex-start';

        const pre = document.createElement('pre');
        pre.className = 'cmd';
        if (liveCode.indexOf('\\n') !== -1) pre.style.whiteSpace = 'pre';
        pre.textContent = liveCode;
        row.appendChild(pre);

        const btn = document.createElement('button');
        btn.className = 'btn ghost';
        btn.type = 'button';
        btn.setAttribute('data-copy-snippet', String(idx));
        btn.textContent = dict.copyShort;
        row.appendChild(btn);

        block.appendChild(row);
        panel.appendChild(block);
      });
    }

    function renderClientSetup(animateSwap) {
      const dict = COPY[LANG];
      const list = (dict && dict.clients) || [];
      if (!list.length) return;
      const client = getActiveClient();
      if (!client) return;
      activeClientKey = client.id;

      list.forEach((cl) => {
        const isActive = cl.id === activeClientKey;
        document.querySelectorAll('.wiz-client-tabs [data-client-pill="' + cl.id + '"], [data-client-tab="' + cl.id + '"]').forEach((tab) => {
          tab.textContent = cl.name;
          tab.classList.toggle('active', isActive);
          tab.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });
      });

      const wizPanel = document.getElementById('wizGuidePanel');
      populateClientPanel(wizPanel, client, dict);
      if (animateSwap && wizPanel) flashEl(wizPanel, 'swap');

      const techPanel = document.getElementById('clientSetupPanel');
      populateClientPanel(techPanel, client, dict);
    }

    function selectClientTab(id, animateSwap) {
      activeClientKey = id;
      renderClientSetup(animateSwap !== false);
    }

    function copyClientSnippet(idx, btn) {
      const client = getActiveClient();
      if (!client || !client.snippets || !client.snippets[idx]) return;
      const sn = client.snippets[idx];
      copyText(resolveSnippetCode(sn.code), sn.toast || COPY[LANG].copiedGeneric, btn);
    }

    function openClientSetup(id) {
      selectClientTab(id, true);
    }

    function getShareUrl() {
      return LANG === 'da' ? CANONICAL_ORIGIN + '/?lang=da' : CANONICAL_ORIGIN + '/';
    }

    function syncShareLinks() {
      const dict = COPY[LANG];
      if (!dict) return;
      const shareUrl = getShareUrl();
      const post = dict.sharePostText + ' ' + shareUrl;
      const hrefs = {
        theta: 'https://app.theta.dk',
        meningspunktet: 'https://meningspunktet.dk/',
        feddit: 'https://feddit.dk/create_post?url=' + encodeURIComponent(shareUrl) + '&title=' + encodeURIComponent(dict.sharePostTitle),
        mastodon: 'https://share.joinmastodon.org/#text=' + encodeURIComponent(post),
        bluesky: 'https://bsky.app/intent/compose?text=' + encodeURIComponent(post),
        linkedin: 'https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent(shareUrl),
      };
      document.querySelectorAll('a[data-share]').forEach((el) => {
        const key = el.getAttribute('data-share');
        if (key && hrefs[key]) el.setAttribute('href', hrefs[key]);
      });
      const nativeBtn = document.getElementById('shareNativeBtn');
      if (nativeBtn && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        nativeBtn.hidden = false;
      }
    }

    function syncBlockedShareFallback() {
      const band = document.getElementById('share');
      const nod = document.getElementById('quietNod');
      if (!band || !nod || typeof getComputedStyle !== 'function') return;
      const isHiddenEl = (el) => {
        if (!el) return true;
        const cs = getComputedStyle(el);
        return cs.display === 'none' || cs.visibility === 'hidden';
      };
      if (isHiddenEl(band)) {
        nod.hidden = true;
        return;
      }
      const head = band.querySelector('.share-head');
      const row = band.querySelector('.share-row');
      const headHidden = isHiddenEl(head);
      const pills = row ? Array.from(row.querySelectorAll('a[data-share]')) : [];
      const rowHidden = isHiddenEl(row) || (pills.length > 0 && pills.every(isHiddenEl));
      const blocked = headHidden || rowHidden;
      nod.hidden = !blocked;
      const copyBtn = document.getElementById('quietCopyBtn');
      if (copyBtn) copyBtn.hidden = !headHidden;
    }

    let whyMcpPlugged = true;
    /* Unified Live Stage + Fading Carousel + Signal Decode ("Kodespor") state — declared before applyLang to avoid TDZ */
    const INITIAL_DECODE_IDX = 2;
    let decodeIdx = INITIAL_DECODE_IDX;
    let decodeTimer = null;
    let decodeIv = null;
    let decodePaused = false;
    const decodeReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let streamRunId = 0;
    let stageReqId = 0;
    let streamDoneTimer = null;
    let lastStage = null;
    let stageBusy = false;
    let pendingReadMs = 6000;

    function syncWhyMcpStage() {
      const stage = document.getElementById('whyMcpStage');
      if (!stage) return;
      const dict = COPY[LANG] || {};
      stage.setAttribute('data-plugged', whyMcpPlugged ? 'true' : 'false');
      const statusEl = document.getElementById('whyStageStatus');
      if (statusEl) {
        statusEl.textContent = whyMcpPlugged ? (dict.whyStagePlugged || '') : (dict.whyStageUnplugged || '');
      }
      const capEl = document.getElementById('whyStageCaption');
      if (capEl) {
        capEl.textContent = whyMcpPlugged ? (dict.whyCaptionPlugged || '') : (dict.whyCaptionUnplugged || '');
      }
      const togGroup = document.getElementById('whyToggleGroup');
      if (togGroup && dict.whyToggleAria) togGroup.setAttribute('aria-label', dict.whyToggleAria);
      const plugHit = document.getElementById('whyPlugHit');
      if (plugHit) {
        plugHit.setAttribute('aria-pressed', whyMcpPlugged ? 'true' : 'false');
        if (dict.whyToggleAria) plugHit.setAttribute('aria-label', dict.whyToggleAria);
      }
      stage.querySelectorAll('[data-why-plug]').forEach((btn) => {
        const on = (btn.getAttribute('data-why-plug') === 'on') === whyMcpPlugged;
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    function setWhyMcpPlugged(next) {
      whyMcpPlugged = Boolean(next);
      syncWhyMcpStage();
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
      syncShareLinks();
      syncWhyMcpStage();
      const flowFiltersEl = document.getElementById('flowFilters');
      if (flowFiltersEl && dict.flowFilterAria) flowFiltersEl.setAttribute('aria-label', dict.flowFilterAria);
      if (typeof renderWorkflowGrid === 'function') renderWorkflowGrid();
      if (typeof renderBuilder === 'function') renderBuilder(false);
      else if (typeof renderClientSetup === 'function') renderClientSetup();
      if (typeof renderHorizonSubs === 'function') renderHorizonSubs();
      if (typeof renderFeaturedWorkflow === 'function') renderFeaturedWorkflow();
      const prevBtn = document.getElementById('hzPrevBtn');
      const nextBtn = document.getElementById('hzNextBtn');
      if (prevBtn && dict.hzPrevAria) prevBtn.setAttribute('aria-label', dict.hzPrevAria);
      if (nextBtn && dict.hzNextAria) nextBtn.setAttribute('aria-label', dict.hzNextAria);
      if (typeof renderDecode === 'function') renderDecode(false, false);
      if (typeof renderVerificationStatus === 'function' && statusSnapshot) {
        renderVerificationStatus(statusSnapshot);
      } else {
        const pv = document.getElementById('proofVerifyText');
        if (pv && dict.proofVerifiedShort) pv.textContent = '34/34 ' + dict.proofVerifiedShort;
      }
      if (typeof renderPublicStats === 'function' && statsSnapshot) renderPublicStats(statsSnapshot);
      const modalOpen = document.getElementById('modalBackdrop').classList.contains('open');
      if (activeServiceKey && modalOpen) {
        openService(activeServiceKey);
      } else if (activeWorkflowKey && modalOpen) {
        openWorkflow(activeWorkflowKey);
      }
    }

    function setLang(next) {
      try { localStorage.setItem('dk_mcp_lang', next); } catch (e) {}
      applyLang(next);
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
      syncShareLinks();
    })();

    function setFlowCategory(cat) {
      activeFlowCat = cat || 'all';
      document.querySelectorAll('[data-flow-filter]').forEach((el) => {
        const on = el.getAttribute('data-flow-filter') === activeFlowCat;
        el.classList.toggle('on', on);
        el.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      renderWorkflowGrid();
    }

    function renderFeaturedWorkflow() {
      const box = document.getElementById('flowFeatured');
      const all = (COPY[LANG] && COPY[LANG].workflows) || [];
      if (!box || !Array.isArray(SEASONAL_PICKS) || !SEASONAL_PICKS.length || !all.length) return;
      const byKey = new Map(all.map((w) => [w.key, w]));
      const primary = SEASONAL_PICKS[0];
      const primaryFlow = primary ? byKey.get(primary.key) : null;
      if (!primary || !primaryFlow) return;
      box.textContent = '';

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'flow-feat-card';
      card.setAttribute('data-workflow', primaryFlow.key);
      card.setAttribute('data-featured-primary', primaryFlow.key);

      const main = document.createElement('div');
      main.className = 'flow-feat-main';
      const head = document.createElement('div');
      head.className = 'flow-feat-head';
      const pill = document.createElement('span');
      pill.className = 'flow-feat-pill';
      pill.textContent = LANG === 'da' ? 'Aktuel nu · ' + primary.tagDa : 'Featured now · ' + primary.tagEn;
      const slash = document.createElement('span');
      slash.textContent = '/' + primaryFlow.promptName;
      head.appendChild(pill);
      head.appendChild(slash);

      const title = document.createElement('div');
      title.className = 'flow-feat-title';
      title.textContent = primaryFlow.title;
      const reason = document.createElement('div');
      reason.className = 'flow-feat-reason';
      reason.textContent = LANG === 'da' ? primary.reasonDa : primary.reasonEn;
      const chain = document.createElement('div');
      chain.className = 'flow-feat-chain';
      chain.textContent = primaryFlow.chain;

      main.appendChild(head);
      main.appendChild(title);
      main.appendChild(reason);
      main.appendChild(chain);

      const cta = document.createElement('span');
      cta.className = 'flow-feat-cta';
      cta.textContent = LANG === 'da' ? 'Åbn flow →' : 'Open flow →';

      card.appendChild(main);
      card.appendChild(cta);
      box.appendChild(card);

      const extras = SEASONAL_PICKS.slice(1)
        .map((p) => ({ pick: p, flow: byKey.get(p.key) }))
        .filter((x) => Boolean(x.flow));
      if (extras.length) {
        const also = document.createElement('div');
        also.className = 'flow-feat-also';
        const lbl = document.createElement('span');
        lbl.className = 'flow-feat-also-label';
        lbl.textContent = LANG === 'da' ? 'Også aktuel nu:' : 'Also timely:';
        also.appendChild(lbl);
        extras.forEach(({ pick, flow }) => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'flow-feat-chip';
          chip.setAttribute('data-workflow', flow.key);
          const t = document.createElement('span');
          t.textContent = flow.title;
          const tag = document.createElement('span');
          tag.className = 'flow-feat-chip-tag';
          tag.textContent = '· ' + (LANG === 'da' ? pick.tagDa : pick.tagEn);
          chip.appendChild(t);
          chip.appendChild(tag);
          also.appendChild(chip);
        });
        box.appendChild(also);
      }
    }

    function renderWorkflowGrid() {
      const grid = document.getElementById('flowGrid');
      const all = (COPY[LANG] && COPY[LANG].workflows) || [];
      const list = activeFlowCat === 'all' ? all : all.filter((w) => w.category === activeFlowCat);
      if (!grid || !all.length) return;
      grid.textContent = '';
      list.forEach((w) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'flow-card' + (w.scope === 'local' ? ' local' : '');
        btn.setAttribute('data-workflow', w.key);
        btn.setAttribute('data-flow-cat', w.category || 'everyday');

        const meta = document.createElement('div');
        meta.className = 'flow-meta';
        const scope = document.createElement('span');
        scope.className = 'flow-scope';
        scope.textContent = w.scope === 'local'
          ? (LANG === 'da' ? 'Lokalt + offentligt' : 'Local + public')
          : (LANG === 'da' ? 'Hostet' : 'Hosted');
        const slash = document.createElement('span');
        slash.textContent = '/' + w.promptName;
        meta.appendChild(scope);
        meta.appendChild(slash);

        const title = document.createElement('div');
        title.className = 'flow-title';
        title.textContent = w.title;

        const desc = document.createElement('div');
        desc.className = 'flow-desc';
        desc.textContent = w.shortDesc;

        const chain = document.createElement('div');
        chain.className = 'flow-chain';
        chain.textContent = w.chain;

        btn.appendChild(meta);
        btn.appendChild(title);
        btn.appendChild(desc);
        btn.appendChild(chain);
        grid.appendChild(btn);
      });
    }

    function openWorkflow(key) {
      const list = (COPY[LANG] && COPY[LANG].workflows) || [];
      const w = list.find((item) => item.key === key);
      if (!w) return;
      activeServiceKey = null;
      activeWorkflowKey = key;
      document.getElementById('mBadge').textContent = w.badge;
      document.getElementById('mTitle').textContent = w.title;
      document.getElementById('mSub').textContent = w.sub;

      const stepsEl = document.getElementById('mSteps');
      stepsEl.textContent = '';
      w.steps.forEach((st, idx) => {
        const row = document.createElement('div');
        row.className = 'm-step';
        const num = document.createElement('span');
        num.className = 'm-num';
        num.textContent = '0' + (idx + 1);
        const body = document.createElement('div');
        const t = document.createElement('div');
        t.className = 'm-title';
        t.textContent = st[0];
        const d = document.createElement('div');
        d.className = 'm-desc';
        d.textContent = st[1];
        body.appendChild(t);
        body.appendChild(d);
        row.appendChild(num);
        row.appendChild(body);
        stepsEl.appendChild(row);
      });

      document.getElementById('mCode').textContent = w.examplePrompt;
      document.getElementById('mCopyBtn').onclick = (ev) =>
        copyText(w.examplePrompt, COPY[LANG].copiedPrompt || COPY[LANG].copiedGeneric, ev && ev.currentTarget);

      const toolsEl = document.getElementById('mTools');
      toolsEl.textContent = '';
      w.tools.forEach((toolName) => {
        const chip = document.createElement('span');
        chip.className = 'm-tool';
        chip.textContent = toolName;
        toolsEl.appendChild(chip);
      });
      if (w.skillSlug) {
        const link = document.createElement('a');
        link.className = 'm-tool';
        link.href = 'https://github.com/thrugz/dk-mcp/blob/main/skills/' + encodeURIComponent(w.skillSlug) + '/SKILL.md';
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = 'SKILL.md ↗';
        toolsEl.appendChild(link);
      }

      const backdrop = document.getElementById('modalBackdrop');
      backdrop.setAttribute('aria-hidden', 'false');
      void backdrop.offsetWidth;
      backdrop.classList.add('open');
    }

    function openService(key) {
      const s = COPY[LANG].services[key];
      if (!s) return;
      activeWorkflowKey = null;
      activeServiceKey = key;
      document.getElementById('mBadge').textContent = s.badge;
      document.getElementById('mTitle').textContent = s.title;
      document.getElementById('mSub').textContent = s.sub;
      const stepsEl = document.getElementById('mSteps');
      stepsEl.textContent = '';
      s.steps.forEach((st, idx) => {
        const row = document.createElement('div');
        row.className = 'm-step';
        const num = document.createElement('span');
        num.className = 'm-num';
        num.textContent = '0' + (idx + 1);
        const body = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'm-title';
        title.textContent = st[0];
        const desc = document.createElement('div');
        desc.className = 'm-desc';
        desc.textContent = st[1];
        body.appendChild(title);
        body.appendChild(desc);
        row.appendChild(num);
        row.appendChild(body);
        stepsEl.appendChild(row);
      });
      const liveCode = resolveSnippetCode(s.code);
      document.getElementById('mCode').textContent = liveCode;
      document.getElementById('mCopyBtn').onclick = (ev) => copyText(liveCode, COPY[LANG].copiedGeneric, ev && ev.currentTarget);
      const toolsEl = document.getElementById('mTools');
      toolsEl.textContent = '';
      s.tools.forEach((t) => {
        const span = document.createElement('span');
        span.className = 'm-tool';
        span.textContent = t;
        toolsEl.appendChild(span);
      });
      const backdrop = document.getElementById('modalBackdrop');
      backdrop.setAttribute('aria-hidden', 'false');
      void backdrop.offsetWidth;
      backdrop.classList.add('open');
    }

    function closeModal() {
      activeServiceKey = null;
      activeWorkflowKey = null;
      const backdrop = document.getElementById('modalBackdrop');
      backdrop.classList.remove('open');
      backdrop.setAttribute('aria-hidden', 'true');
    }
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

    function burstSparks(el) {
      if (!el || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const colors = ['#141413', '#EAFF00', '#141413', '#d6d4cc'];
      for (let i = 0; i < 7; i++) {
        const sp = document.createElement('span');
        sp.className = 'spark';
        const angle = (Math.PI * 2 * i) / 7 + (Math.random() - 0.5) * 0.45;
        const dist = 22 + Math.random() * 18;
        sp.style.left = (cx - 2.5) + 'px';
        sp.style.top = (cy - 2.5) + 'px';
        sp.style.background = colors[i % colors.length];
        sp.style.borderRadius = i % 2 === 0 ? '1px' : '50%';
        sp.style.setProperty('--dx', Math.round(Math.cos(angle) * dist) + 'px');
        sp.style.setProperty('--dy', Math.round(Math.sin(angle) * dist - 6) + 'px');
        sp.style.setProperty('--rot', Math.round((Math.random() - 0.5) * 160) + 'deg');
        document.body.appendChild(sp);
        setTimeout(() => sp.remove(), 560);
      }
    }

    async function callMcpTool(toolName, args, isBg) {
      const headers = { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' };
      if (isBg) headers['x-dk-mcp-bg'] = '1';
      const res = await fetch('/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: toolName, arguments: args } })
      });
      const raw = await res.text();
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const dataLine = raw.split('\\n').find(l => l.startsWith('data: '));
      const parsed = JSON.parse(dataLine ? dataLine.slice(6) : raw);
      if (!isBg && typeof loadPublicStats === 'function') void loadPublicStats(true);
      return parsed?.result?.content?.[0]?.text || raw;
    }

    async function runDemo(toolName, args, btn) {
      document.querySelectorAll('.demo-tab').forEach(b => b.classList.remove('running'));
      if (btn) {
        void btn.offsetWidth;
        btn.classList.add('running');
      }
      const out = document.getElementById('demoOut');
      out.classList.remove('fresh');
      out.classList.add('muted');
      out.textContent = COPY[LANG].demoCalling + '…';

      try {
        const text = await callMcpTool(toolName, args, false);
        out.classList.remove('muted');
        out.textContent = text;
        void out.offsetWidth;
        out.classList.add('fresh');
      } catch (e) {
        out.classList.remove('muted');
        out.textContent = 'Error: ' + e.message;
      }
    }

    function triggerFromHorizon(toolName, args) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      runDemo(toolName, args, null);
    }

    function copyHeroUrl() {
      const btn = document.getElementById('heroCopyBtn');
      copyText(activeMcpUrl, COPY[LANG].copiedUrl, btn);
      if (btn) {
        btn.textContent = '✓ ' + COPY[LANG].copiedGeneric;
        btn.classList.remove('popped');
        void btn.offsetWidth;
        btn.classList.add('popped');
        clearTimeout(window._hc);
        window._hc = setTimeout(() => {
          btn.textContent = COPY[LANG].copyUrl;
          btn.classList.remove('popped');
        }, 1800);
      }
    }

    function copyText(text, msg, originEl) {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') return;
      navigator.clipboard.writeText(text).then(() => {
        if (originEl) burstSparks(originEl);
        const t = document.getElementById('toast');
        t.textContent = msg;
        t.classList.add('show');
        clearTimeout(window._tt);
        window._tt = setTimeout(() => t.classList.remove('show'), 2000);
      }).catch(() => {});
    }

    function renderHorizonSubs() {
      const map = {
        deals: 'hzDealsSub',
        mortgage: 'hzMortgageSub',
        dba: 'hzDbaSub',
        love: 'hzLoveSub',
        rent: 'hzRentSub',
        cvr: 'hzCvrSub',
        news: 'hzNewsSub',
      };
      Object.keys(map).forEach((k) => {
        const el = document.getElementById(map[k]);
        const entry = hzSubs[k];
        if (el && entry && entry[LANG]) el.textContent = entry[LANG];
      });
    }

    function setHorizonTile(tileId, valId, subId, val, subKey, subDa, subEn) {
      const tile = document.getElementById(tileId);
      const vEl = document.getElementById(valId);
      const sEl = document.getElementById(subId);
      if (subKey && (subDa || subEn)) {
        hzSubs[subKey] = { da: subDa || subEn, en: subEn || subDa };
      }
      if (!vEl) return;
      const nextSub = subKey && hzSubs[subKey] ? hzSubs[subKey][LANG] : (subDa || subEn || '');
      const changed = vEl.textContent !== val;
      if (changed) vEl.classList.add('updating');
      setTimeout(() => {
        vEl.textContent = val;
        if (nextSub && sEl) sEl.textContent = nextSub;
        vEl.classList.remove('updating');
        if (tile) {
          tile.classList.add('live');
          if (changed) {
            tile.classList.remove('arrived');
            void tile.offsetWidth;
            tile.classList.add('arrived');
          }
        }
      }, changed ? 120 : 0);
    }

    function syncTileFromOutput(toolName, txt) {
      if (!txt) return;
      if (toolName === 'elpriser_cheapest') {
        const m = txt.match(/([0-9]+[.,][0-9]+)\\s*(?:DKK|kr)[/]kWh/i);
        const hr = txt.match(/(\\d{2}:\\d{2})[^\\n]*?(\\d{2}:\\d{2})/);
        if (m) {
          const sub = hr ? hr[1] + '–' + hr[2] : 'Energinet DK2';
          setHorizonTile('hzPowerTile', 'hzPowerVal', 'hzPowerSub', m[1].replace('.', ',') + ' kr/kWh', null, sub, sub);
        }
        return;
      }
      if (toolName === 'bolig_mortgage_rates') {
        const fixed = txt.match(/30\\s*år\\)[^\\n]*?Kupon\\s*([0-9]+[.,][0-9]+)%[^\\n]*?Kurs\\s*([0-9]+[.,][0-9]+)/i);
        const fkort = txt.match(/F-kort[^\\n]*?\\n-\\s*[^\\n]*?\\|\\s*Aktuel rente\\s*([0-9]+[.,][0-9]+)%/i);
        if (fixed) {
          const coupon = Number(fixed[1].replace(',', '.')).toFixed(2).replace('.', ',') + '%';
          const kurs = Number(fixed[2].replace(',', '.')).toFixed(2).replace('.', ',');
          const fk = fkort ? Number(fkort[1].replace(',', '.')).toFixed(2).replace('.', ',') + '%' : '';
          setHorizonTile(
            'hzMortgageTile',
            'hzMortgageVal',
            'hzMortgageSub',
            coupon,
            'mortgage',
            'Kurs ' + kurs + (fk ? ' · F-kort ' + fk : ''),
            'Bond ' + kurs + (fk ? ' · F-kort ' + fk : ''),
          );
        }
        return;
      }
      if (toolName === 'tilbud_search') {
        const lines = txt.split('\\n');
        let bestPrice = Infinity;
        let bestLabel = '';
        let bestStore = '';
        for (const l of lines) {
          const m = /^-\\s*\\*\\*([^*]+)\\*\\*:\\s*[^—]+—\\s*\\*\\*([0-9.,]+)\\s*kr\\./.exec(l);
          if (!m) continue;
          const num = parseFloat(m[2].replace(/\\./g, '').replace(',', '.'));
          if (isFinite(num) && num > 0 && num < bestPrice) {
            bestPrice = num;
            bestLabel = m[2] + ' kr.';
            bestStore = m[1].trim();
          }
        }
        if (bestLabel) {
          setHorizonTile('hzDealsTile', 'hzDealsVal', 'hzDealsSub', bestLabel, 'deals', bestStore + ' · kaffe', bestStore + ' · coffee');
        }
        return;
      }
      if (toolName === 'dba_price_check') {
        const med = txt.match(/median\\s+([0-9.,]+\\s*kr\\.)/i);
        const cnt = txt.match(/Asking prices of\\s+(\\d+)\\s+comparable/i);
        if (med) {
          const n = cnt ? cnt[1] : '';
          setHorizonTile(
            'hzDbaTile',
            'hzDbaVal',
            'hzDbaSub',
            med[1].trim(),
            'dba',
            n ? ('Christianiacykel · ' + n + ' stk.') : 'Christianiacykel · DBA',
            n ? ('Christiania bike · ' + n + ' ads') : 'Christiania bike · DBA',
          );
        }
        return;
      }
      if (toolName === 'bolig_rentals') {
        const med = txt.match(/Lejlighed \\(median\\):\\s*([0-9.,]+\\s*kr\\.)/i);
        const cnt = txt.match(/Aktivitet:\\s*(\\d+)\\s*ledige/i);
        if (med) {
          const n = cnt ? cnt[1] : '';
          setHorizonTile(
            'hzRentTile',
            'hzRentVal',
            'hzRentSub',
            med[1].trim(),
            'rent',
            n ? ('2100 Ø · ' + n + ' ledige') : 'Medianleje · 2100 Ø',
            n ? ('2100 Ø · ' + n + ' listed') : 'Median rent · 2100 Ø',
          );
        }
        return;
      }
      if (toolName === 'cvr_lookup') {
        const emp = txt.match(/Employees:\\s*(\\d+)/i);
        if (emp) {
          const formatted = Number(emp[1]).toLocaleString('da-DK');
          setHorizonTile('hzCvrTile', 'hzCvrVal', 'hzCvrSub', formatted, 'cvr', 'Novo Nordisk · ansatte', 'Novo Nordisk · staff');
        }
        return;
      }
      if (toolName === 'dk_news') {
        const first = txt.match(/^-\\s+(.+)$/m);
        if (first) {
          const shortHead = first[1].trim().slice(0, 34);
          setHorizonTile('hzNewsTile', 'hzNewsVal', 'hzNewsSub', 'DR.dk', 'news', shortHead, shortHead);
        }
      }
    }

    /* Silently hydrate any leading carousel tiles not already pre-rendered via SSR */
    (function hydrateHorizon() {
      const checks = [
        { id: 'hzDealsTile', tool: 'tilbud_search', args: { query: 'kaffe', city: 'København', limit: 6 } },
        { id: 'hzMortgageTile', tool: 'bolig_mortgage_rates', args: { priceDkk: 4000000 } },
        { id: 'hzPowerTile', tool: 'elpriser_cheapest', args: { area: 'DK2', hours: 2 } },
        { id: 'hzDbaTile', tool: 'dba_price_check', args: { query: 'christianiacykel', pages: 1 } },
      ];
      checks.forEach((c) => {
        const el = document.getElementById(c.id);
        if (el && el.classList.contains('live')) return;
        callMcpTool(c.tool, c.args, true).then((txt) => {
          toolCache.set(c.tool + ':' + JSON.stringify(c.args), txt);
          syncTileFromOutput(c.tool, txt);
        }).catch(() => {});
      });
    })();

    function formatRelativeChecked(iso) {
      const d = COPY[LANG];
      const ms = Date.now() - Date.parse(iso);
      if (!isFinite(ms) || ms < 90000) return d.verifyJustNow;
      const mins = Math.round(ms / 60000);
      if (mins < 60) return LANG === 'da' ? ('for ' + mins + d.verifyMinAgo) : (mins + d.verifyMinAgo);
      const hrs = Math.round(mins / 60);
      return LANG === 'da' ? ('for ' + hrs + d.verifyHourAgo) : (hrs + d.verifyHourAgo);
    }

    function renderVerificationStatus(snap) {
      if (!snap || snap.status === 'pending' || !snap.summary || !snap.summary.total) return;
      const d = COPY[LANG];
      const dot = document.getElementById('verifyDot');
      const txt = document.getElementById('verifyText');
      if (dot) {
        dot.classList.toggle('ok', snap.status === 'ok');
        dot.classList.toggle('degraded', snap.status !== 'ok');
      }
      if (txt) {
        const label = snap.status === 'ok' ? d.verifyAllOk : d.verifyPartial;
        const tiers = snap.tiers && snap.tiers.official && snap.tiers.commercial
          ? (' (' + snap.tiers.official.ok + '/' + snap.tiers.official.total + ' ' + d.verifyTierOfficial + ', ' + snap.tiers.commercial.ok + '/' + snap.tiers.commercial.total + ' ' + d.verifyTierCommercial + ')')
          : '';
        const when = snap.checkedAt ? (' · ' + d.verifyCheckedPrefix + ' ' + formatRelativeChecked(snap.checkedAt)) : '';
        txt.textContent = snap.summary.ok + '/' + snap.summary.total + ' ' + label + tiers + when;
      }
      const pDot = document.getElementById('proofVerifyDot');
      const pTxt = document.getElementById('proofVerifyText');
      if (pDot) {
        pDot.classList.toggle('ok', snap.status === 'ok');
        pDot.classList.toggle('degraded', snap.status !== 'ok');
      }
      if (pTxt) {
        const pLabel = snap.status === 'ok' ? d.proofVerifiedShort : d.proofLiveShort;
        pTxt.textContent = snap.summary.ok + '/' + snap.summary.total + ' ' + pLabel;
      }
      if (snap.modules) {
        document.querySelectorAll('[data-mod-dot]').forEach((el) => {
          const mod = el.getAttribute('data-mod-dot');
          const m = mod ? snap.modules[mod] : null;
          if (!m) return;
          el.classList.toggle('ok', Boolean(m.ok));
          el.classList.toggle('degraded', !m.ok);
          const tierLabel = m.tier === 'official' ? d.verifyTierOfficial : m.tier === 'commercial' ? d.verifyTierCommercial : '';
          const tierPart = tierLabel ? (' · ' + tierLabel) : '';
          el.setAttribute('title', (m.ok ? d.verifyModOk : d.verifyModFail) + tierPart + ' (' + m.latencyMs + 'ms)');
        });
      }
    }

    (function hydrateVerificationStatus() {
      fetch('/status.json', { headers: { accept: 'application/json' } })
        .then((r) => (r.ok ? r.json() : null))
        .then((snap) => {
          if (!snap) return;
          statusSnapshot = snap;
          renderVerificationStatus(snap);
        })
        .catch(() => {});
    })();

    function fmtStatNum(n, digits) {
      const loc = LANG === 'da' ? 'da-DK' : 'en-GB';
      return Number(n).toLocaleString(loc, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    }

    function fmtStatUptime(sec) {
      const s = Math.max(0, Math.floor(sec || 0));
      const d = Math.floor(s / 86400);
      const h = Math.floor((s % 86400) / 3600);
      const m = Math.floor((s % 3600) / 60);
      const hUnit = LANG === 'da' ? 't' : 'h';
      if (d > 0) return d + 'd ' + h + hUnit;
      if (h > 0) return h + hUnit + ' ' + m + 'm';
      return Math.max(1, m) + 'm';
    }

    function renderPublicStats(data) {
      if (!data) return;
      const dict = COPY[LANG];
      const dash = dict.statsUnavailable || '—';
      const counters = data.counters || {};
      const callsEl = document.getElementById('statTotalCalls');
      const scopeEl = document.getElementById('statCallsScope');
      const installsEl = document.getElementById('statInstalls');
      const uptimeEl = document.getElementById('statUptime');
      const callsText = fmtStatNum(counters.totalToolCalls || 0, 0);
      const installsText = fmtStatNum(counters.installScriptFetches || 0, 0);
      if (callsEl) callsEl.textContent = callsText;
      if (scopeEl) scopeEl.textContent = data.persisted ? dict.statsCallsAllTime : dict.statsCallsSinceBoot;
      if (installsEl) installsEl.textContent = installsText;
      if (uptimeEl) uptimeEl.textContent = dict.statsUptimeLabel + ': ' + fmtStatUptime(data.uptimeSeconds);
      const pCalls = document.getElementById('proofCallsVal');
      const pInstalls = document.getElementById('proofInstallsVal');
      if (pCalls) pCalls.textContent = callsText;
      if (pInstalls) pInstalls.textContent = installsText;

      const topEl = document.getElementById('statTopMods');
      if (topEl) {
        topEl.textContent = '';
        const mods = Array.isArray(counters.topModules) ? counters.topModules : [];
        if (!mods.length) {
          const empty = document.createElement('span');
          empty.className = 'top-mods-empty';
          empty.textContent = dict.statsTopEmpty;
          topEl.appendChild(empty);
        } else {
          mods.slice(0, 4).forEach((m) => {
            const pill = document.createElement('span');
            pill.className = 'mod-pill';
            const label = (dict.moduleNames && dict.moduleNames[m.module]) || m.module;
            pill.appendChild(document.createTextNode(label + ' '));
            const pct = document.createElement('span');
            pct.textContent = m.sharePct + '%';
            pill.appendChild(pct);
            topEl.appendChild(pill);
          });
        }
      }
    }

    async function loadPublicStats() {
      try {
        const res = await fetch('/stats?pulse=0', { cache: 'no-store' });
        if (!res.ok) return;
        statsSnapshot = await res.json();
        renderPublicStats(statsSnapshot);
      } catch (e) {}
    }

    void loadPublicStats();

    /* Choreographed scroll reveals */
    (function initScrollReveals() {
      const targets = document.querySelectorAll('section, .studio, .rule-draw');
      targets.forEach((el) => { if (!el.classList.contains('rule-draw') && el.id !== 'connect') el.classList.add('reveal'); });
      if (!('IntersectionObserver' in window)) {
        targets.forEach((el) => el.classList.add('in'));
        return;
      }
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('in');
            io.unobserve(entry.target);
          }
        });
      }, { threshold: 0.08, rootMargin: '0px 0px -30px 0px' });
      targets.forEach((el) => io.observe(el));
    })();
    /* Unified Live Stage + Fading Carousel + Signal Decode ("Kodespor") */
    function centerHorizonTile(idx, smooth) {
      const track = document.getElementById('horizonTrack');
      if (!track) return;
      const tile = track.querySelector('.hz-tile[data-tile="' + idx + '"]');
      if (!tile) return;
      const target = Math.max(0, tile.offsetLeft - (track.clientWidth - tile.offsetWidth) / 2);
      if (typeof track.scrollTo === 'function') {
        track.scrollTo({ left: target, behavior: smooth && !decodeReduced ? 'smooth' : 'auto' });
      } else {
        track.scrollLeft = target;
      }
    }

    function animateDecodeText(el, target, animate) {
      clearInterval(decodeIv);
      if (!animate || decodeReduced) {
        el.textContent = target;
        return;
      }
      const glyphs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789·/';
      let step = 0;
      const total = 10;
      decodeIv = setInterval(() => {
        step++;
        const reveal = Math.floor((step / total) * target.length);
        el.textContent = target.split('').map((ch, ci) => {
          if (ch === ' ' || ci < reveal) return ch;
          return glyphs[(ci * 7 + step * 3) % glyphs.length];
        }).join('');
        if (step >= total) {
          clearInterval(decodeIv);
          el.textContent = target;
        }
      }, 24);
    }

    function computeReadMs(text) {
      const chars = String(text || '').trim().length;
      return Math.min(9500, Math.max(5500, Math.round(3200 + chars * 16)));
    }

    function cancelNextDecode() {
      clearTimeout(decodeTimer);
      decodeTimer = null;
    }

    function scheduleNextDecode(delayMs) {
      cancelNextDecode();
      if (decodeReduced || decodePaused || document.hidden || stageBusy) return;
      const ms = typeof delayMs === 'number' ? delayMs : pendingReadMs;
      decodeTimer = setTimeout(() => {
        decodeTimer = null;
        if (decodePaused || document.hidden || stageBusy) return;
        const items = COPY[LANG].decodeItems || [];
        if (!items.length) return;
        decodeIdx = (decodeIdx + 1) % items.length;
        renderDecode(true, true, true, true);
      }, ms);
    }

    function localizeStageText(toolName, rawText, lang) {
      let txt = String(rawText || '').trim();
      if (!txt) return txt;

      if (toolName === 'elpriser_cheapest') {
        if (lang !== 'da') return txt.replace(/^- /gm, '• ');
        return txt
          .replace(/Cheapest (\\d+)-hour window in (DK\\d) \\(pure spot price excl\\. tariffs[/]VAT\\):/i, 'Billigste $1-timers vindue i $2 (ren spotpris ekskl. tariffer og moms):')
          .replace(/\\(avg ([^)]+)\\)/gi, '(gns. $1)')
          .replace(/^- /gm, '• ');
      }

      if (toolName === 'bolig_mortgage_rates') {
        const idx = txt.indexOf('Vejledende månedlig ydelse');
        if (idx !== -1) {
          const lines = txt.slice(idx).split('\\n').filter((l) => l.trim() && !/^Note:/i.test(l.trim()));
          const head = lang === 'da'
            ? 'Dagens realkreditlån for 3.200.000 kr. (80% af 4 mio. kr.) — Totalkredit / Nykredit:'
            : 'Today’s Danish mortgage for 3.2M DKK (80% of 4M DKK) — Totalkredit / Nykredit:';
          const items = lines.slice(1, 6).map((l) => {
            let clean = l.replace(/^- /, '• ').replace(/\\s*\\(hovedstol[^)]+\\)/i, '');
            if (lang !== 'da') {
              clean = clean
                .replace(/Fast /g, 'Fixed ')
                .replace(/30 år m\\. afdrag, kurs /g, '30y amort., bond ')
                .replace(/30 år, 10 års afdragsfri, kurs /g, '30y, 10y IO, bond ')
                .replace(/ med afdrag /g, ' amort. ')
                .replace(/kr\\.\\/md\\. før skat/g, 'DKK/mo gross')
                .replace(/kr\\.\\/md\\. efter skat/g, 'DKK/mo after tax');
            }
            return clean;
          });
          return [head, ...items].join('\\n');
        }
        return txt.replace(/^- /gm, '• ');
      }

      if (toolName === 'tilbud_search') {
        const lines = txt.split('\\n');
        const offers = [];
        for (const l of lines) {
          const m = /^-\\s*\\*\\*([^*]+)\\*\\*:\\s*([^—]+?)\\s*—\\s*\\*\\*([0-9.,]+\\s*kr\\.)\\*\\*(?:\\s*\\([^)]*\\))?\\s*\\((\\d{4}-\\d{2}-\\d{2})\\s*→\\s*(\\d{4}-\\d{2}-\\d{2})\\)/.exec(l);
          if (!m) continue;
          const num = parseFloat(m[3].replace(/[^0-9,]/g, '').replace(',', '.')) || 9999;
          const shortDate = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
          offers.push({
            num,
            line: '• ' + m[1].trim() + ': ' + m[2].trim().slice(0, 48) + ' — ' + m[3].trim() + ' (' + shortDate(m[4]) + ' → ' + shortDate(m[5]) + ')',
          });
        }
        if (offers.length) {
          offers.sort((a, b) => a.num - b.num);
          const head = lang === 'da'
            ? 'Ugens kaffetilbud i København (billigste først):'
            : 'Active coffee deals in Copenhagen (cheapest first):';
          return [head, ...offers.slice(0, 5).map((o) => o.line)].join('\\n');
        }
        return txt.replace(/\\*\\*/g, '').replace(/^- /gm, '• ');
      }

      if (toolName === 'dba_price_check') {
        const lines = txt.split('\\n');
        const summary = lines[0] || '';
        const med = txt.match(/median\\s+([0-9.,]+\\s*kr\\.)\\s*\\(middle half\\s+([0-9.,]+\\s*kr\\.)\\s+to\\s+([0-9.,]+\\s*kr\\.)\\)/i);
        const rng = txt.match(/range\\s+([0-9.,]+\\s*kr\\.)\\s+to\\s+([0-9.,]+\\s*kr\\.)/i);
        const samples = [];
        for (const l of lines) {
          const sm = /^-\\s*\\[\\d+\\]\\s*([^|]+)\\|\\s*([^|]+)\\|\\s*([^|]+)/.exec(l);
          if (sm && samples.length < 3) {
            samples.push('• ' + sm[1].trim() + ' — ' + sm[2].trim() + ' · ' + sm[3].trim());
          }
        }
        if (med) {
          const totalM = summary.match(/^([0-9.,]+)\\s+matching/);
          const compM = txt.match(/Asking prices of\\s+(\\d+)\\s+comparable/i);
          const out = lang === 'da'
            ? [
                'DBA pristjek — ' + (totalM ? totalM[1] + ' annoncer, ' : '') + (compM ? compM[1] + ' sammenlignelige:' : 'sammenlignelige annoncer:'),
                '• Medianpris: ' + med[1] + ' (midterste halvdel ' + med[2] + ' – ' + med[3] + ')',
                rng ? ('• Spænd: ' + rng[1] + ' – ' + rng[2]) : '',
                samples.length ? '' : '',
                ...samples,
              ]
            : [
                'DBA price check — ' + (totalM ? totalM[1] + ' listings, ' : '') + (compM ? compM[1] + ' comparable:' : 'comparable listings:'),
                '• Median asking price: ' + med[1] + ' (middle half ' + med[2] + ' – ' + med[3] + ')',
                rng ? ('• Range: ' + rng[1] + ' – ' + rng[2]) : '',
                ...samples,
              ];
          return out.filter(Boolean).join('\\n');
        }
        return txt.replace(/^- /gm, '• ');
      }

      if (toolName === 'love_read') {
        const bodyIdx = txt.indexOf('### ');
        const body = bodyIdx !== -1 ? txt.slice(bodyIdx).replace(/^###\\s*§\\s*\\d+\\.?\\s*\\n§\\s*\\d+\\.?\\s*\\n?/i, '').trim() : txt;
        const head = lang === 'da'
          ? 'Lejeloven § 59 (officiel lovtekst fra Retsinformation.dk):'
          : 'Danish Rent Act (Lejeloven) § 59 — verbatim official statute from Retsinformation.dk:';
        const shortBody = body.split('\\n').slice(0, 6).join(' ').replace(/\\s+/g, ' ').slice(0, 420);
        return head + '\\n' + shortBody + (body.length > 420 ? '…' : '');
      }

      if (toolName === 'bolig_rentals') {
        const lines = txt.split('\\n');
        const statsLines = lines.filter((l) => /^-\\s+(Lejlighed|Værelse|Median m²-pris|Aktivitet):/i.test(l));
        if (statsLines.length) {
          const head = lang === 'da'
            ? 'Lejemarkedet på Østerbro (2100) — Lejebolig.dk (90 dages median):'
            : 'Østerbro (2100) rental market — Lejebolig.dk (90-day medians):';
          const mapped = statsLines.map((l) => {
            let s = l.replace(/^- /, '• ');
            if (lang !== 'da') {
              s = s
                .replace(/Lejlighed \\(median\\):/i, 'Apartment (median):')
                .replace(/Værelse \\(median\\):/i, 'Room (median):')
                .replace(/Median m²-pris:/i, 'Median per m²:')
                .replace(/Aktivitet:/i, 'Activity:')
                .replace(/kr\\.\\/md\\./g, 'DKK/mo')
                .replace(/kr\\.\\/m²\\/md\\./g, 'DKK/m²/mo')
                .replace(/ledige/g, 'listed')
                .replace(/nye\\/md\\./g, 'new/mo')
                .replace(/median liggetid/g, 'median time on market')
                .replace(/dage/g, 'days')
                .replace(/efterspørgselsindeks/g, 'demand index')
                .replace(/hele landet = 100/g, 'DK avg = 100')
                .replace(/på 1 år/g, 'YoY');
            }
            return s;
          });
          return [head, ...mapped].join('\\n');
        }
        return txt.replace(/^- /gm, '• ');
      }

      if (toolName === 'cvr_lookup') {
        const lines = txt.split('\\n').filter((l) => l.trim() && !/^Production units|^Marketing protection|^Contact:/i.test(l.trim()));
        const clean = lines.slice(0, 6).map((l, i) => {
          if (i === 0) return l.replace(/^#\\s*/, '');
          if (lang !== 'da') return '• ' + l;
          return '• ' + l
            .replace(/^Status:/, 'Status:')
            .replace(/\\|\\s*Type:/, '· Virksomhedsform:')
            .replace(/^Address:/, 'Adresse:')
            .replace(/^Industry:/, 'Branche:')
            .replace(/^Founded:/, 'Stiftet:')
            .replace(/^Employees:/, 'Ansatte:')
            .replace(/^Management:/, 'Direktion:')
            .replace(/^Owners:/, 'Ejere:');
        });
        return clean.join('\\n');
      }

      if (toolName === 'dk_news') {
        const lines = txt.split('\\n').filter((l) => /^-\\s+/.test(l)).slice(0, 4);
        if (lines.length) {
          const head = lang === 'da' ? 'Seneste overskrifter fra DR Nyheder:' : 'Latest headlines from DR Nyheder:';
          return [head, ...lines.map((l) => l.replace(/^- /, '• '))].join('\\n');
        }
        return txt.replace(/^- /gm, '• ');
      }

      return txt.replace(/^- /gm, '• ');
    }

    function streamSiriText(out, text) {
      streamRunId++;
      const runId = streamRunId;
      clearTimeout(streamDoneTimer);
      cancelNextDecode();
      pendingReadMs = computeReadMs(text);
      const wrap = out.closest('.stage-answer');
      out.classList.remove('muted', 'fresh');
      out.textContent = '';

      if (decodeReduced) {
        out.textContent = text;
        if (wrap) wrap.classList.remove('streaming');
        stageBusy = false;
        return;
      }

      stageBusy = true;
      if (wrap) wrap.classList.add('streaming');
      const frag = document.createDocumentFragment();
      const parts = text.split(/(\\s+)/);
      let wordIdx = 0;
      const stepMs = parts.length > 90 ? 14 : 24;
      let maxDelay = 0;

      for (const part of parts) {
        if (!part) continue;
        if (/^\\s+$/.test(part)) {
          frag.appendChild(document.createTextNode(part));
        } else {
          const span = document.createElement('span');
          span.className = 'siri-tok';
          const delay = Math.min(wordIdx * stepMs, 1150);
          span.style.animationDelay = delay + 'ms';
          span.textContent = part;
          frag.appendChild(span);
          maxDelay = delay;
          wordIdx++;
        }
      }
      out.appendChild(frag);
      streamDoneTimer = setTimeout(() => {
        if (runId !== streamRunId) return;
        if (wrap) wrap.classList.remove('streaming');
        stageBusy = false;
        scheduleNextDecode(pendingReadMs);
      }, maxDelay + 480);
    }

    async function loadStageAnswer(toolName, args, isBg) {
      const out = document.getElementById('demoOut');
      if (!out) return;
      const reqId = ++stageReqId;
      const wrap = out.closest('.stage-answer');
      const key = toolName + ':' + JSON.stringify(args);
      cancelNextDecode();
      if (toolCache.has(key)) {
        const raw = toolCache.get(key);
        lastStage = { toolName, rawText: raw };
        syncTileFromOutput(toolName, raw);
        streamSiriText(out, localizeStageText(toolName, raw, LANG));
        return;
      }
      stageBusy = true;
      if (wrap) wrap.classList.add('streaming');
      out.classList.remove('fresh');
      out.classList.add('muted');
      out.textContent = COPY[LANG].demoCalling + '…';
      try {
        const text = await callMcpTool(toolName, args, isBg);
        toolCache.set(key, text);
        syncTileFromOutput(toolName, text);
        if (reqId !== stageReqId) return;
        lastStage = { toolName, rawText: text };
        streamSiriText(out, localizeStageText(toolName, text, LANG));
      } catch (e) {
        if (reqId !== stageReqId) return;
        stageBusy = false;
        lastStage = null;
        if (wrap) wrap.classList.remove('streaming');
        out.classList.remove('muted');
        out.textContent = 'Error: ' + e.message;
        scheduleNextDecode(5500);
      }
    }

    function renderDecode(animate, fetchLive, isBg, scrollTile) {
      const items = COPY[LANG].decodeItems || [];
      if (!items.length) return;
      if (decodeIdx >= items.length) decodeIdx = 0;
      const item = items[decodeIdx];
      const sigEl = document.getElementById('decodeSig');
      const qEl = document.getElementById('decodeQ');
      if (!sigEl || !qEl) return;

      sigEl.textContent = item.sig;
      document.querySelectorAll('.hz-tile[data-tile]').forEach((tile) => {
        const active = Number(tile.getAttribute('data-tile')) === decodeIdx;
        tile.classList.toggle('on', active);
        tile.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      if (scrollTile !== false) centerHorizonTile(decodeIdx, animate);
      animateDecodeText(qEl, item.q, animate);
      if (fetchLive !== false) {
        loadStageAnswer(item.tool, item.args, isBg);
      } else if (lastStage && lastStage.toolName === item.tool) {
        const out = document.getElementById('demoOut');
        if (out) {
          const localized = localizeStageText(lastStage.toolName, lastStage.rawText, LANG);
          if (animate) {
            streamSiriText(out, localized);
          } else {
            out.textContent = localized;
            pendingReadMs = computeReadMs(localized);
            stageBusy = false;
            scheduleNextDecode(pendingReadMs);
          }
        }
      }
    }

    function pickDecode(i) {
      const items = COPY[LANG].decodeItems || [];
      if (!items.length) return;
      decodeIdx = ((i % items.length) + items.length) % items.length;
      cancelNextDecode();
      renderDecode(true, true, false, true);
      if (window.scrollY > 140) window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function stepDecode(delta) {
      pickDecode(decodeIdx + delta);
    }

    function triggerCustomStage(sig, q, tool, args) {
      cancelNextDecode();
      const sigEl = document.getElementById('decodeSig');
      const qEl = document.getElementById('decodeQ');
      document.querySelectorAll('.stage-tab').forEach(b => b.classList.remove('on'));
      if (sigEl) sigEl.textContent = sig;
      if (qEl) animateDecodeText(qEl, q, true);
      loadStageAnswer(tool, args, false);
      if (window.scrollY > 140) window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    (function initDecode() {
      const box = document.getElementById('decodeBox');
      if (box) {
        box.addEventListener('mouseenter', () => {
          decodePaused = true;
          cancelNextDecode();
        });
        box.addEventListener('mouseleave', () => {
          decodePaused = false;
          if (!stageBusy) scheduleNextDecode(Math.min(pendingReadMs, 3600));
        });
        box.addEventListener('focusin', () => {
          decodePaused = true;
          cancelNextDecode();
        });
        box.addEventListener('focusout', () => {
          requestAnimationFrame(() => {
            if (!box.contains(document.activeElement) && !box.matches(':hover')) {
              decodePaused = false;
              if (!stageBusy) scheduleNextDecode(Math.min(pendingReadMs, 3600));
            }
          });
        });
      }
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          cancelNextDecode();
        } else if (!decodePaused && !stageBusy) {
          scheduleNextDecode(Math.min(pendingReadMs, 3600));
        }
      });
      const track = document.getElementById('horizonTrack');
      if (track) {
        track.addEventListener('keydown', (ev) => {
          if (ev.key === 'ArrowRight') { ev.preventDefault(); stepDecode(1); }
          if (ev.key === 'ArrowLeft') { ev.preventDefault(); stepDecode(-1); }
        });
      }
      if (INITIAL_STAGE && INITIAL_STAGE.toolName && INITIAL_STAGE.rawText) {
        const key = INITIAL_STAGE.toolName + ':' + JSON.stringify(INITIAL_STAGE.args || {});
        toolCache.set(key, INITIAL_STAGE.rawText);
        lastStage = { toolName: INITIAL_STAGE.toolName, rawText: INITIAL_STAGE.rawText };
        const out = document.getElementById('demoOut');
        if (out) out.textContent = localizeStageText(INITIAL_STAGE.toolName, INITIAL_STAGE.rawText, LANG);
        renderDecode(false, false, true, true);
      } else {
        renderDecode(false, true, true, true);
      }
      requestAnimationFrame(() => centerHorizonTile(decodeIdx, false));
    })();
    (function initWebMcp() {
      const mc = (typeof document !== 'undefined' && document.modelContext) || (typeof navigator !== 'undefined' && navigator.modelContext);
      if (!mc || typeof mc.registerTool !== 'function') return;
      async function invokePublicMcp(name, args) {
        const res = await fetch('/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
          body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name, arguments: args || {} } }),
        });
        const raw = await res.text();
        const dataLine = raw.split('\\n').find((l) => l.startsWith('data: '));
        const parsed = JSON.parse(dataLine ? dataLine.slice(6) : raw);
        const text = (parsed.result && parsed.result.content && parsed.result.content[0] && parsed.result.content[0].text) || raw;
        return { content: [{ type: 'text', text }] };
      }
      const webTools = [
        {
          name: 'elpriser_today',
          description: 'Get live hourly Danish electricity spot prices (DKK/kWh) for DK1 (west) or DK2 (east).',
          inputSchema: { type: 'object', properties: { area: { type: 'string', enum: ['DK1', 'DK2'] } } },
        },
        {
          name: 'dk_weather',
          description: 'Get official DMI Harmonie weather forecast for any Danish city or address.',
          inputSchema: { type: 'object', properties: { place: { type: 'string' }, days: { type: 'number' } }, required: ['place'] },
        },
        {
          name: 'cvr_search',
          description: 'Search Danish companies in the official CVR registry by name or address.',
          inputSchema: { type: 'object', properties: { name: { type: 'string' }, address: { type: 'string' } } },
        },
        {
          name: 'bolig_search',
          description: 'Search Danish homes and building plots for sale on Boligsiden.dk.',
          inputSchema: { type: 'object', properties: { zipCodes: { type: 'string' }, cities: { type: 'string' }, limit: { type: 'number' } } },
        },
        {
          name: 'bolig_mortgage_rates',
          description: 'Get live Danish mortgage rates (Fastforrentet, F-kort, F3, F5) and monthly payment estimates.',
          inputSchema: { type: 'object', properties: { loanAmountDkk: { type: 'number' } } },
        },
        {
          name: 'bil_lookup',
          description: 'Look up a Danish vehicle by license plate (nummerplade) in Motorregister (DMR): specs, syn, odometer & debt.',
          inputSchema: { type: 'object', properties: { plate: { type: 'string' } }, required: ['plate'] },
        },
        {
          name: 'tilbud_search',
          description: 'Search weekly Danish supermarket and retail offers (eTilbudsavis) across Netto, Føtex, Bilka, REMA 1000, Lidl and more.',
          inputSchema: { type: 'object', properties: { query: { type: 'string' }, city: { type: 'string' } }, required: ['query'] },
        },
        {
          name: 'priser_search',
          description: 'Compare live Danish retail and electronics prices in DKK across Prisjagt.dk (incl. Proshop), Komplett.dk, Elgiganten.dk, and Power.dk.',
          inputSchema: { type: 'object', properties: { query: { type: 'string' }, maxPrice: { type: 'number' } }, required: ['query'] },
        },
        {
          name: 'priser_mobil',
          description: 'Compare live Danish smartphone prices with mobile subscription plans and minimum total cost ("mindstepris") across Call me, Norlys, Telenor, YouSee, 3, CBB, Telmore, and OiSTER.',
          inputSchema: { type: 'object', properties: { query: { type: 'string' }, storage: { type: 'string' } }, required: ['query'] },
        },
        {
          name: 'love_search',
          description: 'Search official Danish legislation on Retsinformation.dk (Lejeloven, Ferieloven, Funktionærloven, etc.).',
          inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        },
      ];
      for (const t of webTools) {
        try {
          mc.registerTool({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: { readOnlyHint: true },
            execute: (args) => invokePublicMcp(t.name, args),
          });
        } catch {
          // Ignore duplicate registrations or browser draft incompatibilities
        }
      }
    })();

    (function bindUiEvents() {
      document.addEventListener('click', (ev) => {
        const target = ev.target instanceof Element ? ev.target : null;
        if (!target) return;

        const langBtn = target.closest('[data-lang]');
        const trackAnalytics = (name, props) => {
          try {
            if (typeof window.manoTrack === 'function') window.manoTrack(name, props || {});
          } catch {}
        };

        if (langBtn) {
          const nextLang = langBtn.getAttribute('data-lang');
          setLang(nextLang);
          if (nextLang) trackAnalytics('lang_switch', { lang: nextLang });
          return;
        }

        const tileBtn = target.closest('.hz-tile[data-tile]');
        if (tileBtn) {
          pickDecode(Number(tileBtn.getAttribute('data-tile')));
          return;
        }

        if (target.closest('#hzPrevBtn')) {
          stepDecode(-1);
          return;
        }

        if (target.closest('#hzNextBtn')) {
          stepDecode(1);
          return;
        }

        if (target.closest('#heroCopyBtn')) {
          copyHeroUrl();
          trackAnalytics('copy_mcp_url', { via: 'hero' });
          return;
        }

        const wizEdBtn = target.closest('[data-wiz-edition]');
        if (wizEdBtn) {
          const ed = wizEdBtn.getAttribute('data-wiz-edition');
          chooseWizardEdition(ed);
          if (ed) trackAnalytics('wizard_edition', { edition: ed });
          return;
        }

        if (target.closest('#wizBackBtn')) {
          wizardGoBack();
          return;
        }

        const wizGoto = target.closest('[data-wiz-goto]');
        if (wizGoto && wizGoto.classList.contains('done')) {
          goToWizardSlide(wizGoto.getAttribute('data-wiz-goto'), 'prev');
          return;
        }

        if (target.closest('#proofJumpLink')) {
          const statsCard = document.getElementById('statsCard');
          if (statsCard) {
            setTimeout(() => flashEl(statsCard, 'highlight-pulse'), 240);
          }
          return;
        }

        if (target.closest('#wizEditModsBtn')) {
          wizardEdition = 'custom';
          goToWizardSlide('custom', 'prev');
          return;
        }

        if (target.closest('#wizCustomNextBtn')) {
          if (selectedPubMods.size > 0) goToWizardSlide('connect', 'next');
          return;
        }

        const pillBtn = target.closest('[data-client-pill]');
        if (pillBtn) {
          const client = pillBtn.getAttribute('data-client-pill');
          openClientSetup(client);
          if (client) trackAnalytics('client_select', { client, via: 'wizard' });
          return;
        }

        const tabBtn = target.closest('[data-client-tab]');
        if (tabBtn) {
          const client = tabBtn.getAttribute('data-client-tab');
          selectClientTab(client, true);
          if (client) trackAnalytics('client_select', { client, via: 'tabs' });
          return;
        }

        const copySnippetBtn = target.closest('[data-copy-snippet]');
        if (copySnippetBtn) {
          const idx = Number(copySnippetBtn.getAttribute('data-copy-snippet'));
          copyClientSnippet(idx, copySnippetBtn);
          trackAnalytics('copy_snippet', { index: Number.isFinite(idx) ? idx : 0 });
          return;
        }

        const presetBtn = target.closest('[data-bundle-preset]');
        if (presetBtn) {
          const bundle = presetBtn.getAttribute('data-bundle-preset');
          applyBundlePreset(bundle);
          if (bundle) trackAnalytics('bundle_preset', { bundle });
          return;
        }

        const clearBtn = target.closest('#builderClearBtn, [data-clear-mods]');
        if (clearBtn) {
          clearPubSelection();
          return;
        }

        const modeBtn = target.closest('[data-builder-mode]');
        if (modeBtn) {
          setBuilderMode(modeBtn.getAttribute('data-builder-mode'));
          return;
        }

        const flowFilterBtn = target.closest('[data-flow-filter]');
        if (flowFilterBtn) {
          setFlowCategory(flowFilterBtn.getAttribute('data-flow-filter'));
          return;
        }

        const wfBtn = target.closest('[data-workflow]');
        if (wfBtn) {
          const wf = wfBtn.getAttribute('data-workflow');
          openWorkflow(wf);
          if (wf) trackAnalytics('workflow_open', { workflow: wf });
          return;
        }

        const whyPlugBtn = target.closest('[data-why-plug]');
        if (whyPlugBtn) {
          setWhyMcpPlugged(whyPlugBtn.getAttribute('data-why-plug') === 'on');
          return;
        }

        if (target.closest('#whyPlugHit')) {
          setWhyMcpPlugged(!whyMcpPlugged);
          return;
        }

        const svcInfoBtn = target.closest('[data-service-info]');
        if (svcInfoBtn) {
          ev.stopPropagation();
          const svc = svcInfoBtn.getAttribute('data-service-info');
          openService(svc);
          if (svc) trackAnalytics('service_open', { service: svc });
          return;
        }

        const pubPickTile = target.closest('.svc-pick[data-pub-mod]');
        if (pubPickTile) {
          togglePubMod(pubPickTile.getAttribute('data-pub-mod'), false);
          return;
        }

        const svcBtn = target.closest('[data-service]');
        if (svcBtn) {
          const svc = svcBtn.getAttribute('data-service');
          openService(svc);
          if (svc) trackAnalytics('service_open', { service: svc });
          return;
        }

        const installBtn = target.closest('#installCopyBtn');
        if (installBtn) {
          copyText('curl -fsSL ' + CANONICAL_ORIGIN + '/install.sh | sh', COPY[LANG].copiedInstaller, installBtn);
          trackAnalytics('copy_installer', {});
          return;
        }

        const shareLink = target.closest('a[data-share]');
        if (shareLink) {
          const network = shareLink.getAttribute('data-share');
          if (network) trackAnalytics('share_click', { network });
          if (network === 'theta' || network === 'meningspunktet') {
            const dict = COPY[LANG];
            const post = dict.sharePostText + '\\n' + getShareUrl();
            const msg = network === 'theta' ? dict.shareCopiedTheta : dict.shareCopiedMeningspunktet;
            copyText(post, msg, shareLink);
          }
          return;
        }

        const copyLinkBtn = target.closest('#shareCopyLinkBtn, #quietCopyBtn');
        if (copyLinkBtn) {
          copyText(getShareUrl(), COPY[LANG].shareCopiedLink, copyLinkBtn);
          trackAnalytics('share_click', { network: 'copy_link' });
          return;
        }

        const nativeShareBtn = target.closest('#shareNativeBtn');
        if (nativeShareBtn && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
          trackAnalytics('share_click', { network: 'native' });
          const dict = COPY[LANG];
          navigator.share({
            title: dict.sharePostTitle,
            text: dict.sharePostText,
            url: getShareUrl(),
          }).catch((err) => {
            if (err && err.name === 'AbortError') return;
            copyText(getShareUrl(), dict.shareCopiedLink, nativeShareBtn);
          });
          return;
        }

        if (target.closest('[data-close-modal]') || target.id === 'modalBackdrop') {
          closeModal();
        }
      });

      document.addEventListener('keydown', (ev) => {
        if (ev.key !== ' ' && ev.key !== 'Enter') return;
        const target = ev.target instanceof Element ? ev.target : null;
        if (!target || target.closest('button, a')) return;
        if (target.closest('#whyPlugHit')) {
          ev.preventDefault();
          setWhyMcpPlugged(!whyMcpPlugged);
          return;
        }
        const pubPickTile = target.closest('.svc-pick[data-pub-mod]');
        if (pubPickTile) {
          ev.preventDefault();
          togglePubMod(pubPickTile.getAttribute('data-pub-mod'), false);
        }
      });

      renderBuilder(false);
      syncBlockedShareFallback();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(syncBlockedShareFallback);
      }
      window.addEventListener('load', syncBlockedShareFallback, { once: true });
      setTimeout(syncBlockedShareFallback, 600);
      if (typeof ResizeObserver === 'function') {
        const shareBandEl = document.getElementById('share');
        if (shareBandEl) {
          const shareHeadEl = shareBandEl.querySelector('.share-head');
          const shareRowEl = shareBandEl.querySelector('.share-row');
          if (shareHeadEl || shareRowEl) {
            const ro = new ResizeObserver(syncBlockedShareFallback);
            if (shareHeadEl) ro.observe(shareHeadEl);
            if (shareRowEl) ro.observe(shareRowEl);
          }
        }
      }
    })();
    ${SKARNLABS_SHARDS_SCRIPT}
  `;

  const scriptHash = sha256CspHash(scriptBody);
  const html = `${htmlHeadAndBody}
  <script>${scriptBody}</script>
</body>
</html>`;
  return { html, scriptHash };
}
