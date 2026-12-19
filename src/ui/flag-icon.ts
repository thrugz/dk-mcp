/**
 * Official Dannebrog (Danish flag) square icon generator (zero dependencies).
 * Produces crisp, pixel-aligned SVG, PNG (16/32/64/128/180/192), and multi-size ICO
 * buffers cached in memory for HTTP favicon endpoints, MCP server cards, and serverInfo.icons.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const DANNEBROG_RED = [200, 16, 46] as const; // #C8102E (Pantone 186 C)
const DANNEBROG_WHITE = [255, 255, 255] as const; // #FFFFFF

export const DK_FLAG_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
  '<rect width="64" height="64" fill="#C8102E"/>' +
  '<rect x="19" width="10" height="64" fill="#FFFFFF"/>' +
  '<rect y="27" width="64" height="10" fill="#FFFFFF"/>' +
  '</svg>';

export const DK_FLAG_SVG_DATA_URI = `data:image/svg+xml,${encodeURIComponent(DK_FLAG_SVG)}`;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function renderDkFlagPng(size: number): Buffer {
  let bar = Math.max(2, Math.floor((size * 10) / 64));
  if ((size - bar) % 2 !== 0) bar += 1;
  const y0 = (size - bar) / 2;
  const x0 = Math.round((size * 19) / 64);

  const rowStride = 1 + size * 3;
  const raw = Buffer.alloc(rowStride * size);
  for (let y = 0; y < size; y++) {
    const rowOff = y * rowStride;
    raw[rowOff] = 0; // PNG filter type: None
    const inHBar = y >= y0 && y < y0 + bar;
    for (let x = 0; x < size; x++) {
      const inVBar = x >= x0 && x < x0 + bar;
      const color = inHBar || inVBar ? DANNEBROG_WHITE : DANNEBROG_RED;
      const px = rowOff + 1 + x * 3;
      raw[px] = color[0];
      raw[px + 1] = color[1];
      raw[px + 2] = color[2];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = deflateSync(raw, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function buildIco(entries: { size: number; png: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: 1 = ICO
  header.writeUInt16LE(entries.length, 4);

  const dir = Buffer.alloc(entries.length * 16);
  let offset = 6 + dir.length;
  for (let i = 0; i < entries.length; i++) {
    const { size, png } = entries[i]!;
    const off = i * 16;
    dir[off] = size >= 256 ? 0 : size;
    dir[off + 1] = size >= 256 ? 0 : size;
    dir[off + 2] = 0; // color palette count
    dir[off + 3] = 0; // reserved
    dir.writeUInt16LE(1, off + 4); // color planes
    dir.writeUInt16LE(24, off + 6); // bits per pixel
    dir.writeUInt32LE(png.length, off + 8);
    dir.writeUInt32LE(offset, off + 12);
    offset += png.length;
  }

  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

export const DK_FLAG_PNG_16 = renderDkFlagPng(16);
export const DK_FLAG_PNG_32 = renderDkFlagPng(32);
export const DK_FLAG_PNG_64 = renderDkFlagPng(64);
export const DK_FLAG_PNG_128 = renderDkFlagPng(128);
export const DK_FLAG_PNG_180 = renderDkFlagPng(180);
export const DK_FLAG_PNG_192 = renderDkFlagPng(192);
export const DK_FLAG_PNG_512 = renderDkFlagPng(512);

export const DK_FLAG_ICO = buildIco([
  { size: 16, png: DK_FLAG_PNG_16 },
  { size: 32, png: DK_FLAG_PNG_32 },
  { size: 64, png: DK_FLAG_PNG_64 },
]);

export interface StaticIconAsset {
  contentType: string;
  body: Buffer;
}

const FLAG_SVG_BUFFER = Buffer.from(DK_FLAG_SVG, 'utf8');

function loadAssetBuffer(filename: string, fallback: Buffer): Buffer {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, '..', '..', 'assets', filename),
    resolve(here, '..', '..', '..', 'assets', filename),
    resolve(process.cwd(), 'assets', filename),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return readFileSync(p);
  }
  return fallback;
}

export const DK_OG_IMAGE_PNG = loadAssetBuffer('og-image.png', DK_FLAG_PNG_192);
export const DK_OG_IMAGE_DA_PNG = loadAssetBuffer('og-image-da.png', DK_OG_IMAGE_PNG);

const SITE_WEBMANIFEST = Buffer.from(
  JSON.stringify(
    {
      name: 'DK-MCP — Everyday Denmark, connected',
      short_name: 'DK-MCP',
      description:
        'Open-source MCP server for everyday life in Denmark by Skarnlabs. 34 public Danish modules (66 tools) plus 100% local personal connectors.',
      start_url: '/',
      display: 'browser',
      background_color: '#f8f8f5',
      theme_color: '#f8f8f5',
      icons: [
        { src: '/favicon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/favicon-512.png', sizes: '512x512', type: 'image/png' },
        { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
      ],
    },
    null,
    2,
  ),
  'utf8',
);

export const DK_ICON_ROUTES: Record<string, StaticIconAsset> = {
  '/favicon.ico': { contentType: 'image/x-icon', body: DK_FLAG_ICO },
  '/favicon.svg': { contentType: 'image/svg+xml; charset=utf-8', body: FLAG_SVG_BUFFER },
  '/icon.svg': { contentType: 'image/svg+xml; charset=utf-8', body: FLAG_SVG_BUFFER },
  '/favicon-32.png': { contentType: 'image/png', body: DK_FLAG_PNG_32 },
  '/favicon-192.png': { contentType: 'image/png', body: DK_FLAG_PNG_192 },
  '/favicon-512.png': { contentType: 'image/png', body: DK_FLAG_PNG_512 },
  '/apple-touch-icon.png': { contentType: 'image/png', body: DK_FLAG_PNG_180 },
  '/icon.png': { contentType: 'image/png', body: DK_FLAG_PNG_128 },
  '/og-image.png': { contentType: 'image/png', body: DK_OG_IMAGE_PNG },
  '/og-image-da.png': { contentType: 'image/png', body: DK_OG_IMAGE_DA_PNG },
  '/site.webmanifest': { contentType: 'application/manifest+json; charset=utf-8', body: SITE_WEBMANIFEST },
};
