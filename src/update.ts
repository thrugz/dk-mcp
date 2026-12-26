/**
 * Local update helper (`dk-mcp update`) and lightweight non-tracking version check.
 * Keeps ~/.dk-mcp git installations up to date cleanly without any telemetry or user tracking.
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { VERSION } from './version.js';

const execFileAsync = promisify(execFile);

export interface UpdateCheckResult {
  installDir: string;
  isGitRepo: boolean;
  currentVersion: string;
  currentCommit?: string;
  remoteCommit?: string;
  commitsBehind?: number;
  latestPublicVersion?: string;
  updateAvailable: boolean;
  updated?: boolean;
  message: string;
}

/** Compare two simple semver strings (e.g. "0.2.0" > "0.1.0"). Returns >0 if a > b. */
export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Locate the dk-mcp installation directory (prefers current package root, falls back to DK_MCP_HOME / ~/.dk-mcp). */
export function resolveInstallDir(env: NodeJS.ProcessEnv = process.env): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const pkgRoot = resolve(here, '..');
  if (existsSync(join(pkgRoot, '.git'))) return pkgRoot;
  const homeDir = env.DK_MCP_HOME || join(homedir(), '.dk-mcp');
  if (existsSync(join(homeDir, '.git'))) return homeDir;
  return pkgRoot;
}

export interface NpmInvocation {
  cmd: string;
  args: string[];
  shell: boolean;
}

/**
 * Resolve a safe npm command invocation across platforms.
 * On Windows Node 22+, `execFile('npm.cmd', ...)` without `shell: true` throws EINVAL,
 * so prefer invoking npm's JS entrypoint via `process.execPath` when available, with a
 * `shell: true` fallback for custom layouts (only called with fixed static arguments).
 */
export function resolveNpmCommand(
  args: string[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  execPath: string = process.execPath,
  fileExists: (p: string) => boolean = existsSync,
): NpmInvocation {
  if (platform !== 'win32') {
    return { cmd: 'npm', args, shell: false };
  }
  const npmExecPath = env.npm_execpath?.trim();
  if (npmExecPath && /\.[cm]?js$/i.test(npmExecPath) && fileExists(npmExecPath)) {
    return { cmd: execPath, args: [npmExecPath, ...args], shell: false };
  }
  const bundledNpmCli = join(dirname(execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (fileExists(bundledNpmCli)) {
    return { cmd: execPath, args: [bundledNpmCli, ...args], shell: false };
  }
  return { cmd: 'npm.cmd', args, shell: true };
}

/** Validate a git branch name before passing it to git fetch/pull (blocks option injection). */
export function validateUpdateBranch(rawBranch: string, installDir?: string): string {
  const branch = rawBranch.trim();
  if (!branch || branch === 'HEAD') {
    throw new Error(
      `Detached HEAD detected${installDir ? ` in ${installDir}` : ''}. Check out a branch (e.g. \`git checkout main\`) before running \`dk-mcp update\`.`,
    );
  }
  if (branch.startsWith('-') || /[\s\0]/.test(branch)) {
    throw new Error(`Refusing unsafe git branch name "${branch}".`);
  }
  return branch;
}

async function runCmd(cmd: string, args: string[], cwd: string, shell = false): Promise<string> {
  const { stdout } = await execFileAsync(cmd, args, { cwd, timeout: 120_000, shell });
  return stdout.trim();
}

let cachedRemoteVersion: { fetchedAt: number; version?: string } | undefined;

/**
 * Best-effort, anonymous check against `https://dkmcp.dk/health` (cached 24h, 2.5s timeout).
 * Sends no user data, identifiers, or telemetry. Returns undefined if offline or opt-out (`DK_NO_UPDATE_CHECK=1`).
 */
export async function checkLatestPublicVersion(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> {
  if (env.DK_NO_UPDATE_CHECK === '1' || env.NODE_ENV === 'test') return undefined;
  const now = Date.now();
  if (cachedRemoteVersion && now - cachedRemoteVersion.fetchedAt < 24 * 60 * 60 * 1000) {
    return cachedRemoteVersion.version;
  }
  const healthUrl = env.DK_HEALTH_URL || 'https://dkmcp.dk/health';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  timer.unref?.();
  try {
    const res = await fetchImpl(healthUrl, {
      headers: { accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { version?: string };
    const version = typeof data.version === 'string' ? data.version : undefined;
    cachedRemoteVersion = { fetchedAt: now, version };
    return version;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export interface RunUpdateOptions {
  checkOnly?: boolean;
  installDir?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  log?: (msg: string) => void;
}

/** Check for updates and optionally fast-forward + rebuild a local git-based DK-MCP installation. */
export async function runUpdate(opts: RunUpdateOptions = {}): Promise<UpdateCheckResult> {
  const env = opts.env ?? process.env;
  const installDir = opts.installDir ?? resolveInstallDir(env);
  const log = opts.log ?? ((s: string) => process.stderr.write(`${s}\n`));
  const isGitRepo = existsSync(join(installDir, '.git'));

  if (!isGitRepo) {
    const latest = await checkLatestPublicVersion({ ...env, DK_NO_UPDATE_CHECK: '0' }, opts.fetchImpl);
    const updateAvailable = Boolean(latest && compareSemver(latest, VERSION) > 0);
    const message = updateAvailable
      ? `DK-MCP v${latest} is available (installed: v${VERSION}). Re-run \`curl -fsSL https://dkmcp.dk/install.sh | sh\` or update via npm.`
      : `DK-MCP v${VERSION} appears up to date (not a git checkout at ${installDir}).`;
    log(message);
    return {
      installDir,
      isGitRepo: false,
      currentVersion: VERSION,
      latestPublicVersion: latest,
      updateAvailable,
      message,
    };
  }

  const rawBranch = (await runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], installDir)).trim();
  const branch = validateUpdateBranch(rawBranch, installDir);
  await runCmd('git', ['fetch', '--quiet', 'origin', '--', branch], installDir);
  const currentCommit = await runCmd('git', ['rev-parse', '--short', 'HEAD'], installDir);
  const remoteCommit = await runCmd('git', ['rev-parse', '--short', `origin/${branch}`], installDir);
  const behindRaw = await runCmd('git', ['rev-list', '--count', `HEAD..origin/${branch}`], installDir);
  const commitsBehind = Number.parseInt(behindRaw, 10) || 0;

  if (commitsBehind === 0) {
    const message = `DK-MCP is already up to date (v${VERSION}, ${currentCommit} on ${branch}).`;
    log(message);
    return {
      installDir,
      isGitRepo: true,
      currentVersion: VERSION,
      currentCommit,
      remoteCommit,
      commitsBehind: 0,
      updateAvailable: false,
      updated: false,
      message,
    };
  }

  if (opts.checkOnly) {
    const message = `Update available: ${commitsBehind} new commit(s) on origin/${branch} (${currentCommit} -> ${remoteCommit}). Run \`dk-mcp update\` to install.`;
    log(message);
    return {
      installDir,
      isGitRepo: true,
      currentVersion: VERSION,
      currentCommit,
      remoteCommit,
      commitsBehind,
      updateAvailable: true,
      updated: false,
      message,
    };
  }

  const dirty = await runCmd('git', ['status', '--porcelain'], installDir);
  if (dirty) {
    throw new Error(
      `Local uncommitted changes found in ${installDir}. Commit or stash them first before running \`dk-mcp update\`.`,
    );
  }

  log(`Updating DK-MCP in ${installDir} (${currentCommit} -> ${remoteCommit}, ${commitsBehind} commit(s))...`);
  await runCmd('git', ['pull', '--ff-only', 'origin', '--', branch], installDir);
  log('Installing dependencies...');
  const hasLockfile = existsSync(join(installDir, 'package-lock.json'));
  const installInv = resolveNpmCommand(
    [hasLockfile ? 'ci' : 'install', '--ignore-scripts', '--no-fund', '--no-audit'],
    process.platform,
    env,
  );
  await runCmd(installInv.cmd, installInv.args, installDir, installInv.shell);
  log('Building...');
  const buildInv = resolveNpmCommand(['run', 'build'], process.platform, env);
  await runCmd(buildInv.cmd, buildInv.args, installDir, buildInv.shell);
  const newCommit = await runCmd('git', ['rev-parse', '--short', 'HEAD'], installDir);
  const message = `DK-MCP updated successfully (${currentCommit} -> ${newCommit}). Restart your MCP client if it is currently running.`;
  log(message);
  return {
    installDir,
    isGitRepo: true,
    currentVersion: VERSION,
    currentCommit,
    remoteCommit: newCommit,
    commitsBehind,
    updateAvailable: true,
    updated: true,
    message,
  };
}
