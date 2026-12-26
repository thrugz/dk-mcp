/**
 * Niche Danish module: Vinterbadning & Strand — live sea temperature, wave height & wave period
 * for iconic Danish beaches and harbour baths (plus any Danish location), via Open-Meteo Marine API.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { VejrClient } from '../vejr/client.js';

const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';

export const DK_BATHING_SPOTS: Record<string, { name: string; lat: number; lon: number }> = {
  'amager strand': { name: 'Amager Strandpark (København)', lat: 55.656, lon: 12.648 },
  'islands brygge': { name: 'Islands Brygge Havnebad (København)', lat: 55.668, lon: 12.578 },
  bellevue: { name: 'Bellevue Strand (Klampenborg)', lat: 55.778, lon: 12.593 },
  'aarhus havnebad': { name: 'Aarhus Havnebad / Bassin 7', lat: 56.163, lon: 10.224 },
  skagen: { name: 'Skagen / Grenen', lat: 57.744, lon: 10.648 },
  hornbæk: { name: 'Hornbæk Strand', lat: 56.093, lon: 12.456 },
  tisvilde: { name: 'Tisvildeleje Strand', lat: 56.063, lon: 12.078 },
  klitmøller: { name: 'Klitmøller (Cold Hawaii)', lat: 57.043, lon: 8.486 },
  'cold hawaii': { name: 'Klitmøller (Cold Hawaii)', lat: 57.043, lon: 8.486 },
  blåvand: { name: 'Blåvand Strand', lat: 55.556, lon: 8.084 },
  kerteminde: { name: 'Kerteminde Nordstrand', lat: 55.456, lon: 10.666 },
  rønne: { name: 'Rønne / Bornholm', lat: 55.098, lon: 14.688 },
  helsingør: { name: 'Helsingør / Øresund', lat: 56.038, lon: 12.625 },
  københavn: { name: 'Amager Strandpark (København)', lat: 55.656, lon: 12.648 },
  aarhus: { name: 'Aarhus Bugt / Havnebad', lat: 56.163, lon: 10.224 },
};

export function registerHavTools(
  server: McpServer,
  vejr: VejrClient = new VejrClient(),
  fetchImpl: typeof fetch = fetch,
): void {
  server.registerTool(
    'dk_sea_temp',
    {
      title: 'Danish sea temperature & waves (Vinterbadning & Strand)',
      description:
        'Live Danish sea surface temperature (°C), wave height (m), and wave period (s) for winter swimming (vinterbadning), surfing (Cold Hawaii), or beach trips. Supports spots like Amager Strand, Bellevue, Aarhus Havnebad, Skagen, Hornbæk, Tisvilde, Klitmøller, Blåvand, or any Danish coastal city.',
      inputSchema: {
        spot: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .default('Amager Strand')
          .describe('Danish beach, harbour bath, or coastal town'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ spot }) => {
      try {
        const key = spot.trim().toLowerCase();
        const loc = Object.hasOwn(DK_BATHING_SPOTS, key) ? DK_BATHING_SPOTS[key]! : await vejr.resolvePlace(spot);
        const qs = new URLSearchParams({
          latitude: String(loc.lat),
          longitude: String(loc.lon),
          current: 'sea_surface_temperature,wave_height,wave_period',
          timezone: 'Europe/Copenhagen',
        });
        const res = await fetchImpl(`${MARINE_URL}?${qs}`, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          throw new Error(`Marine API answered HTTP ${res.status}`);
        }
        const raw: unknown = await res.json();
        const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { current?: unknown }) : {};
        const c =
          data.current && typeof data.current === 'object' && !Array.isArray(data.current)
            ? (data.current as {
                time?: string;
                sea_surface_temperature?: number | null;
                wave_height?: number | null;
                wave_period?: number | null;
              })
            : undefined;
        if (!c || (c.sea_surface_temperature == null && c.wave_height == null)) {
          return ok(`No marine data right at ${loc.name} (may be too far inland). Try a coastal spot like Amager Strand, Bellevue, Aarhus Havnebad, Skagen, or Klitmøller.`);
        }
        return ok(
          [
            `Danish sea conditions — ${loc.name} (${c.time ?? 'now'}):`,
            c.sea_surface_temperature != null ? `- Sea temperature: ${c.sea_surface_temperature}°C` : undefined,
            c.wave_height != null ? `- Wave height: ${c.wave_height} m` : undefined,
            c.wave_period != null ? `- Wave period: ${c.wave_period} s` : undefined,
          ]
            .filter(Boolean)
            .join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );
}
