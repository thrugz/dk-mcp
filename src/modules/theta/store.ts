/**
 * Encrypted local session store for Theta (app.theta.dk).
 * Stored AES-256-GCM encrypted at ~/.config/dk-mcp/theta.enc (key in macOS Keychain
 * or 0600 key file ~/.config/dk-mcp/theta.key). Never sent to any server other than app.theta.dk.
 */

import { execFile, spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SERVICE = 'dk-mcp';
const ACCOUNT = 'theta-key';
const KEYCHAIN_TIMEOUT_MS = 10_000;

export interface ThetaSessionRecord {
  v: 1;
  token: string;
  sessionId?: number;
  expiresAt?: string;
  userId?: number;
  userName?: string;
  email?: string;
  savedAt: number;
}

export function thetaConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.HOME || homedir();
  return env.DK_MCP_DIR || join(home, '.config', 'dk-mcp');
}

function vaultPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(thetaConfigDir(env), 'theta.enc');
}

function keyFilePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(thetaConfigDir(env), 'theta.key');
}

export function isThetaSessionConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.THETA_TOKEN?.trim()) return true;
  return existsSync(vaultPath(env));
}

async function readIfExists(p: string): Promise<Buffer | undefined> {
  try {
    return await readFile(p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

async function ensurePrivateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => undefined);
}

async function writeAtomic(p: string, data: string | Buffer): Promise<void> {
  await ensurePrivateDir(dirname(p));
  const tmp = `${p}.${randomBytes(6).toString('hex')}.tmp`;
  const fh = await open(tmp, 'wx', 0o600);
  try {
    await fh.writeFile(data);
    await fh.sync();
  } finally {
    await fh.close();
  }
  try {
    await rename(tmp, p);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

async function createOrReadKeyFile(keyPath: string): Promise<Buffer> {
  await ensurePrivateDir(dirname(keyPath));
  const key = randomBytes(32);
  try {
    const fh = await open(keyPath, 'wx', 0o600);
    try {
      await fh.writeFile(key.toString('hex'), 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    return key;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
      for (let attempt = 0; attempt < 4; attempt++) {
        const existing = (await readFile(keyPath, 'utf8')).trim();
        if (/^[0-9a-f]{64}$/i.test(existing)) return Buffer.from(existing, 'hex');
        if (attempt < 3) await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`Existing Theta key file at ${keyPath} is invalid or corrupt.`);
    }
    throw err;
  }
}

async function keychainRead(): Promise<Buffer | undefined> {
  try {
    const { stdout } = await run(
      '/usr/bin/security',
      ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w'],
      { timeout: KEYCHAIN_TIMEOUT_MS },
    );
    const hex = stdout.trim();
    return /^[0-9a-f]{64}$/i.test(hex) ? Buffer.from(hex, 'hex') : undefined;
  } catch (e) {
    const err = e as { code?: number; stderr?: string; killed?: boolean };
    if (err.killed) throw new Error(`Keychain read timed out after ${KEYCHAIN_TIMEOUT_MS}ms.`);
    if (err.code === 44 || /could not be found/i.test(err.stderr ?? '')) return undefined;
    throw new Error(`Keychain read failed: ${(err.stderr ?? String(e)).trim()}`);
  }
}

async function keychainWrite(key: Buffer): Promise<void> {
  const command = `add-generic-password -U -s ${SERVICE} -a ${ACCOUNT} -l "dk-mcp theta vault key" -w ${key.toString('hex')}\n`;
  await new Promise<void>((resolve, reject) => {
    const child = spawn('/usr/bin/security', ['-i'], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error(`Keychain write timed out after ${KEYCHAIN_TIMEOUT_MS}ms.`));
    }, KEYCHAIN_TIMEOUT_MS);
    timer.unref();
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0 && !/error|fail/i.test(stderr)) resolve();
      else reject(new Error(`Keychain write failed: ${stderr.trim() || `exit ${code}`}`));
    });
    child.stdin.end(command);
  });
}

async function resolveKey(create: boolean, env: NodeJS.ProcessEnv = process.env): Promise<Buffer | undefined> {
  const envKey = env.DK_THETA_KEY?.trim();
  if (envKey) {
    if (!/^[0-9a-f]{64}$/i.test(envKey)) throw new Error('DK_THETA_KEY must be 64 hex characters.');
    return Buffer.from(envKey, 'hex');
  }
  if (process.platform === 'darwin' && env.DK_MCP_NO_KEYCHAIN !== '1') {
    const existing = await keychainRead();
    if (existing) return existing;
    if (!create) return undefined;
    const key = randomBytes(32);
    await keychainWrite(key);
    return key;
  }
  const keyPath = keyFilePath(env);
  const fromFile = (await readIfExists(keyPath))?.toString('utf8').trim();
  if (fromFile && /^[0-9a-f]{64}$/i.test(fromFile)) return Buffer.from(fromFile, 'hex');
  if (!create) return undefined;
  return createOrReadKeyFile(keyPath);
}

export function sealTheta(key: Buffer, plaintext: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([iv, body, c.getAuthTag()]);
}

export function openTheta(key: Buffer, sealed: Buffer): Buffer {
  if (sealed.length < 28) throw new Error('Theta session vault file is corrupt.');
  const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  return Buffer.concat([d.update(sealed.subarray(12, sealed.length - 16)), d.final()]);
}

export async function loadThetaSession(env: NodeJS.ProcessEnv = process.env): Promise<ThetaSessionRecord | undefined> {
  const envToken = env.THETA_TOKEN?.trim();
  if (envToken) {
    return { v: 1, token: envToken, savedAt: 0 };
  }
  const sealed = await readIfExists(vaultPath(env));
  if (!sealed) return undefined;
  const key = await resolveKey(false, env);
  if (!key) throw new Error('Found encrypted Theta session vault but its encryption key is missing.');
  const raw = JSON.parse(openTheta(key, sealed).toString('utf8')) as Partial<ThetaSessionRecord>;
  if (!raw.token || typeof raw.token !== 'string') return undefined;
  return {
    v: 1,
    token: raw.token,
    sessionId: raw.sessionId,
    expiresAt: raw.expiresAt,
    userId: raw.userId,
    userName: raw.userName,
    email: raw.email,
    savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : Date.now(),
  };
}

export async function saveThetaSession(
  record: Omit<ThetaSessionRecord, 'v' | 'savedAt'> & { savedAt?: number },
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const key = await resolveKey(true, env);
  if (!key) throw new Error('No encryption key available for Theta session vault.');
  const payload: ThetaSessionRecord = {
    ...record,
    v: 1,
    savedAt: record.savedAt ?? Date.now(),
  };
  await writeAtomic(vaultPath(env), sealTheta(key, Buffer.from(JSON.stringify(payload), 'utf8')));
}

export async function deleteThetaSession(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await rm(vaultPath(env), { force: true });
}
