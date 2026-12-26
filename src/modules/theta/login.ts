/**
 * Interactive local CLI login & logout for Theta (app.theta.dk).
 * Supports Theta's default 6-digit email login code as well as email + password (with 2FA TOTP).
 * Credentials are never stored — only the resulting session Bearer token is saved AES-256-GCM encrypted.
 */

import { createInterface } from 'node:readline/promises';
import { stdin, stderr } from 'node:process';
import { ThetaClient } from './client.js';
import { deleteThetaSession, saveThetaSession } from './store.js';

async function promptLine(rl: ReturnType<typeof createInterface>, question: string): Promise<string> {
  return (await rl.question(question)).trim();
}

/** Strip ANSI escape sequences and apply printable chars/backspaces to a password buffer. */
export function applySecretInput(
  buf: string,
  chunk: string,
  state: { inEscape: boolean; inCsi: boolean } = { inEscape: false, inCsi: false },
): { buf: string; action: 'continue' | 'submit' | 'cancel' } {
  for (let i = 0; i < chunk.length; i++) {
    const ch = chunk[i]!;
    const code = ch.charCodeAt(0);
    if (state.inEscape) {
      if (state.inCsi) {
        if (code >= 0x40 && code <= 0x7e) {
          state.inEscape = false;
          state.inCsi = false;
        }
        continue;
      }
      if (ch === '[') {
        state.inCsi = true;
        continue;
      }
      if (ch === 'O') {
        // SS3 sequence: skip next final byte
        state.inCsi = true;
        continue;
      }
      state.inEscape = false;
      continue;
    }
    if (ch === '\u001b') {
      state.inEscape = true;
      state.inCsi = false;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      return { buf, action: 'submit' };
    }
    if (ch === '\u0003' || ch === '\u0004') {
      return { buf, action: 'cancel' };
    }
    if (ch === '\u007f' || ch === '\b') {
      buf = buf.slice(0, -1);
      continue;
    }
    // Ignore other ASCII control characters
    if (code < 0x20) continue;
    buf += ch;
  }
  return { buf, action: 'continue' };
}

export async function promptSecret(
  question: string,
  input: NodeJS.ReadStream = stdin,
  output: NodeJS.WriteStream = stderr,
): Promise<string> {
  output.write(question);
  if (!input.isTTY) {
    const rl = createInterface({ input, output });
    try {
      return (await rl.question('')).trim();
    } finally {
      rl.close();
    }
  }
  return new Promise<string>((resolve, reject) => {
    const wasRaw = input.isRaw;
    if (typeof input.setRawMode === 'function') input.setRawMode(true);
    input.resume();
    let buf = '';
    const escState = { inEscape: false, inCsi: false };
    let settled = false;
    const cleanup = () => {
      input.removeListener('data', onData);
      input.removeListener('end', onEof);
      input.removeListener('close', onEof);
      input.removeListener('error', onError);
      if (typeof input.setRawMode === 'function') input.setRawMode(Boolean(wasRaw));
      input.pause();
    };
    const onEof = () => {
      if (settled) return;
      settled = true;
      cleanup();
      output.write('\n');
      reject(new Error('Login cancelled (EOF).'));
    };
    const onError = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const onData = (chunk: Buffer | string) => {
      if (settled) return;
      const s = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      const res = applySecretInput(buf, s, escState);
      buf = res.buf;
      if (res.action === 'submit') {
        settled = true;
        cleanup();
        output.write('\n');
        resolve(buf);
      } else if (res.action === 'cancel') {
        settled = true;
        cleanup();
        output.write('\n');
        reject(new Error('Login cancelled.'));
      }
    };
    input.on('data', onData);
    input.once('end', onEof);
    input.once('close', onEof);
    input.once('error', onError);
  });
}

export async function loginTheta(args: string[] = []): Promise<void> {
  const client = new ThetaClient();
  const usePassword = args.includes('--password');
  const rl = createInterface({ input: stdin, output: stderr });

  try {
    stderr.write('Theta local login (app.theta.dk) — session token is encrypted on this machine only.\n');
    const email = await promptLine(rl, 'Email address: ');
    if (!email) throw new Error('Email address is required.');

    let method: 'code' | 'password' = usePassword ? 'password' : 'code';
    if (!usePassword) {
      const choice = (await promptLine(rl, 'Sign-in method [1 = 6-digit email code (default), 2 = password]: ')).toLowerCase();
      if (choice === '2' || choice === 'password' || choice === 'p') method = 'password';
    }

    let session;
    if (method === 'code') {
      await client.requestLoginCode(email);
      stderr.write(`Sent a 6-digit login code to ${email}. Check your inbox.\n`);
      const code = await promptLine(rl, '6-digit code: ');
      if (!code) throw new Error('Login code is required.');
      session = await client.redeemLoginCode(email, code);
    } else {
      rl.pause();
      const password = await promptSecret('Password: ');
      rl.resume();
      if (!password) throw new Error('Password is required.');
      session = await client.loginWithPassword(email, password);
    }

    if (!session.token) {
      throw new Error('Theta did not return a session token. Please try again.');
    }

    let sessionToken = session.token;
    if (session.twoStepRequired) {
      stderr.write('Two-step verification is required on this Theta account.\n');
      const code = await promptLine(rl, 'Authenticator (TOTP) or recovery code: ');
      if (!code) throw new Error('Verification code is required.');
      const isRecovery = code.includes('-') || code.length > 8;
      const verified = await client.verifyTwoStep(sessionToken, isRecovery ? 'recoveryCode' : 'totp', code);
      if (verified.token) {
        session = verified;
        sessionToken = verified.token;
      }
    }

    await saveThetaSession({
      token: sessionToken,
      sessionId: session.sessionId,
      expiresAt: session.expiresAt,
      userId: session.user?.id,
      userName: session.user?.name ?? undefined,
      email: session.user?.email ?? email,
    });

    stderr.write(
      `Logged in to Theta as ${session.user?.name || email} (encrypted locally in ~/.config/dk-mcp/theta.enc).\n`,
    );
  } finally {
    rl.close();
  }
}

export async function logoutTheta(): Promise<void> {
  const client = new ThetaClient();
  await client.logoutSession().catch(() => {});
  await deleteThetaSession();
  stderr.write('Deleted the saved Theta session.\n');
}
