/**
 * Outgoing attachment helpers for Oase: local-file validation, `.oase` AES-256-GCM
 * encrypted container framing, and image dimension sniffing.
 *
 * Adapted from oase-app/oase-mcp (MIT License, Copyright Our Oase ApS) with expanded
 * credential-directory exclusions covering all dk-mcp vaults and keys.
 */

import { createCipheriv, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { oaseConfigDir } from './store.js';

export const OASE_ENCRYPTED_MIME = 'application/x.oase-encrypted';
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;

export interface AttachmentInput {
  path: string;
  name?: string;
  mime?: string;
}

export interface ValidatedAttachment {
  realPath: string;
  name: string;
  size: number;
  mime?: string;
}

export interface LoadedAttachment {
  data: Buffer;
  name: string;
  mime: string;
  realPath?: string;
  width?: number;
  height?: number;
}

export class AttachmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AttachmentError';
  }
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export function sniffMimeFromBytes(data: Buffer): string | undefined {
  if (data.length < 12) return undefined;
  const tag = (s: number, e: number) => data.subarray(s, e).toString('latin1');
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (tag(0, 4) === 'GIF8') return 'image/gif';
  if (tag(0, 4) === 'RIFF' && tag(8, 12) === 'WEBP') return 'image/webp';
  if (tag(0, 4) === '%PDF') return 'application/pdf';
  if (tag(0, 4) === 'OggS') return 'audio/ogg';
  if (tag(0, 3) === 'ID3') return 'audio/mpeg';
  if (tag(4, 8) === 'ftyp') return tag(8, 11) === 'M4A' ? 'audio/mp4' : 'video/mp4';
  return undefined;
}

export function imageSize(data: Buffer): { width: number; height: number } | undefined {
  try {
    if (data.length > 24 && data.readUInt32BE(0) === 0x89504e47) {
      return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
    }
    if (data.length > 10 && data.subarray(0, 3).toString('latin1') === 'GIF') {
      return { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
    }
    if (data.length > 30 && data.subarray(8, 12).toString('latin1') === 'WEBP') {
      const kind = data.subarray(12, 16).toString('latin1');
      if (kind === 'VP8X') {
        return { width: 1 + data.readUIntLE(24, 3), height: 1 + data.readUIntLE(27, 3) };
      }
      if (kind === 'VP8 ') {
        return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
      }
      if (kind === 'VP8L') {
        const b = data.readUInt32LE(21);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
      return undefined;
    }
    if (data[0] === 0xff && data[1] === 0xd8) {
      let i = 2;
      while (i + 9 < data.length) {
        if (data[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = data[i + 1]!;
        if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
          i += 2;
          continue;
        }
        const len = data.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch {
    /* fall through */
  }
  return undefined;
}

const BLOCKED_HOME_DIRS = [
  '.oase-mcp',
  '.config/dk-mcp',
  '.config/dba-mcp',
  '.config/aula-mcp',
  '.ssh',
  '.aws',
  '.gnupg',
  '.config/gcloud',
  '.kube',
];

function expandHome(p: string, env: NodeJS.ProcessEnv = process.env): string {
  const home = env.HOME || os.homedir();
  return p === '~' || p.startsWith('~/') ? path.join(home, p.slice(1)) : p;
}

function isSecretLooking(base: string): boolean {
  return (
    /^\.env(\..*)?$/i.test(base) ||
    /^id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/.test(base) ||
    /(^|[._-])(token|secret|credentials)s?([._-]|$)/i.test(base) ||
    /\.(pem|key|enc|p12|pfx)$/i.test(base) ||
    base === '.npmrc' ||
    base === '.netrc'
  );
}

async function resolveDirReal(rawDir: string, env: NodeJS.ProcessEnv): Promise<string> {
  const resolved = path.resolve(expandHome(rawDir, env));
  return fs.realpath(resolved).catch(() => resolved);
}

async function collectBlockedDirs(env: NodeJS.ProcessEnv): Promise<Array<{ dir: string; label: string }>> {
  const homes = new Set<string>();
  homes.add(await fs.realpath(os.homedir()).catch(() => os.homedir()));
  const envHome = env.HOME?.trim();
  if (envHome) {
    homes.add(await fs.realpath(path.resolve(envHome)).catch(() => path.resolve(envHome)));
  }
  const blocked: Array<{ dir: string; label: string }> = [];
  for (const home of homes) {
    for (const d of BLOCKED_HOME_DIRS) {
      blocked.push({ dir: path.join(home, d), label: `~/${d}` });
    }
  }
  const dynamicEntries: Array<[string | undefined, string]> = [
    [oaseConfigDir(env), 'Oase config dir'],
    [env.DK_MCP_DIR?.trim(), 'DK_MCP_DIR'],
    [env.DBA_MCP_DIR?.trim(), 'DBA_MCP_DIR'],
    [env.AULA_MCP_DIR?.trim(), 'AULA_MCP_DIR'],
  ];
  for (const [raw, label] of dynamicEntries) {
    if (!raw) continue;
    blocked.push({ dir: await resolveDirReal(raw, env), label });
  }
  return blocked;
}

export async function validateAttachment(
  input: AttachmentInput,
  maxBytes = MAX_UPLOAD_BYTES,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ValidatedAttachment> {
  const raw = input.path?.trim();
  if (!raw) throw new AttachmentError('Attachment path is empty.');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    throw new AttachmentError(`Only local file paths are accepted, not URLs (got "${raw}").`);
  }
  let real: string;
  try {
    real = await fs.realpath(path.resolve(expandHome(raw, env)));
  } catch {
    throw new AttachmentError(`File not found: ${raw}`);
  }
  const blockedDirs = await collectBlockedDirs(env);
  for (const { dir: blocked, label } of blockedDirs) {
    if (real === blocked || real.startsWith(blocked + path.sep)) {
      throw new AttachmentError(`Refusing to send ${raw}: it is inside ${label}, which holds credentials.`);
    }
  }
  if (isSecretLooking(path.basename(real))) {
    throw new AttachmentError(`Refusing to send ${raw}: the filename looks like a credentials or key file.`);
  }
  const st = await fs.stat(real);
  if (!st.isFile()) throw new AttachmentError(`Not a regular file: ${raw}`);
  if (st.size === 0) throw new AttachmentError(`File is empty: ${raw}`);
  if (st.size > maxBytes) {
    throw new AttachmentError(`File too large: ${raw} is ${st.size} bytes (limit ${maxBytes}).`);
  }
  const name = (input.name?.trim() || path.basename(real)).replace(/[\\/]/g, '_');
  const mimeOverride = input.mime?.trim();
  if (mimeOverride && !/^[\w.+-]+\/[\w.+-]+$/.test(mimeOverride)) {
    throw new AttachmentError(`Invalid mime type: ${mimeOverride}`);
  }
  return { realPath: real, name, size: st.size, mime: mimeOverride };
}

export async function validateAttachments(
  inputs: AttachmentInput[],
  env: NodeJS.ProcessEnv = process.env,
  maxBytes = MAX_UPLOAD_BYTES,
): Promise<ValidatedAttachment[]> {
  if (inputs.length === 0) return [];
  if (inputs.length > MAX_ATTACHMENTS) {
    throw new AttachmentError(`Too many attachments (${inputs.length}; limit ${MAX_ATTACHMENTS}).`);
  }
  const validated: ValidatedAttachment[] = [];
  for (const input of inputs) {
    validated.push(await validateAttachment(input, maxBytes, env));
  }
  return validated;
}

export async function loadAttachment(
  input: AttachmentInput,
  maxBytes = MAX_UPLOAD_BYTES,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LoadedAttachment> {
  const checked = await validateAttachment(input, maxBytes, env);
  const data = await fs.readFile(checked.realPath);
  if (data.length === 0) throw new AttachmentError(`File is empty: ${input.path}`);
  if (data.length > maxBytes) {
    throw new AttachmentError(`File too large: ${input.path} is ${data.length} bytes (limit ${maxBytes}).`);
  }
  const mime =
    checked.mime ||
    sniffMimeFromBytes(data) ||
    MIME_BY_EXT[path.extname(checked.realPath).toLowerCase()] ||
    'application/octet-stream';
  if (!/^[\w.+-]+\/[\w.+-]+$/.test(mime)) {
    throw new AttachmentError(`Invalid mime type: ${mime}`);
  }
  const dims = mime.startsWith('image/') ? imageSize(data) : undefined;
  return { data, name: checked.name, mime, realPath: checked.realPath, width: dims?.width, height: dims?.height };
}

export interface EncryptedContainerMeta {
  version?: number;
  alg?: string;
  kid: string;
  oaseId: string;
  ivBase64: string;
}

export function encryptContainer(plain: Buffer, key: Buffer, oaseId: string, kid: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  const meta: EncryptedContainerMeta = {
    version: 1,
    alg: 'AES-GCM',
    kid,
    oaseId,
    ivBase64: iv.toString('base64'),
  };
  const metaBytes = Buffer.from(JSON.stringify(meta), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32LE(metaBytes.length, 0);
  return Buffer.concat([len, metaBytes, enc, tag]);
}
