/**
 * Niche Danish module: Pollen (birk, græs, el, bynke), European Air Quality (AQI / PM2.5),
 * and Danish sunrise/sunset/daylight & UV index.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { VejrClient } from '../vejr/client.js';

const AQI_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const SUN_URL = 'https://api.open-meteo.com/v1/forecast';

function aqiLabel(aqi: number | null | undefined): string {
  if (aqi == null) return '?';
  if (aqi <= 20) return `${aqi} (God)`;
  if (aqi <= 40) return `${aqi} (Rimelig)`;
  if (aqi <= 60) return `${aqi} (Moderat)`;
  if (aqi <= 80) return `${aqi} (Dårlig)`;
  return `${aqi} (Meget dårlig)`;
}

export function registerLuftTools(
  server: McpServer,
  vejr: VejrClient = new VejrClient(),
  fetchImpl: typeof fetch = fetch,
): void {
  server.registerTool(
    'dk_pollen_aqi',
    {
      title: 'Danish pollen, air quality & daylight (Solopgang/Solnedgang)',
      description:
        'Live Danish pollen counts (birk/birch, græs/grass, el/alder, bynke/mugwort), European Air Quality Index (PM2.5), plus today\'s exact Danish sunrise, sunset, daylight length, and max UV index.',
      inputSchema: {
        place: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .default('København')
          .describe('Danish city or address, e.g. "København", "Aarhus", "Odense"'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ place }) => {
      try {
        const loc = await vejr.resolvePlace(place);
        const aqiQs = new URLSearchParams({
          latitude: String(loc.lat),
          longitude: String(loc.lon),
          current: 'european_aqi,pm2_5,birch_pollen,grass_pollen,alder_pollen,mugwort_pollen',
          timezone: 'Europe/Copenhagen',
        });
        const sunQs = new URLSearchParams({
          latitude: String(loc.lat),
          longitude: String(loc.lon),
          daily: 'sunrise,sunset,daylight_duration,uv_index_max',
          forecast_days: '2',
          timezone: 'Europe/Copenhagen',
        });
        const [aqiSettled, sunSettled] = await Promise.allSettled([
          fetchImpl(`${AQI_URL}?${aqiQs}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12_000) }),
          fetchImpl(`${SUN_URL}?${sunQs}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12_000) }),
        ]);
        const cancelSun = async () => {
          if (sunSettled.status === 'fulfilled') {
            await sunSettled.value.body?.cancel().catch(() => undefined);
          }
        };
        if (aqiSettled.status !== 'fulfilled') {
          await cancelSun();
          throw aqiSettled.reason;
        }
        const aqiRes = aqiSettled.value;
        if (!aqiRes.ok) {
          await Promise.all([aqiRes.body?.cancel().catch(() => undefined), cancelSun()]);
          throw new Error(`Air Quality API answered HTTP ${aqiRes.status}`);
        }
        let aqiRaw: unknown;
        try {
          aqiRaw = await aqiRes.json();
        } catch (err) {
          await cancelSun();
          throw err;
        }
        let sunRaw: unknown;
        if (sunSettled.status === 'fulfilled') {
          if (sunSettled.value.ok) {
            sunRaw = await sunSettled.value.json().catch(() => undefined);
          } else {
            await sunSettled.value.body?.cancel().catch(() => undefined);
          }
        }

        const aqiData = aqiRaw && typeof aqiRaw === 'object' && !Array.isArray(aqiRaw) ? (aqiRaw as { current?: unknown }) : {};
        const c =
          aqiData.current && typeof aqiData.current === 'object' && !Array.isArray(aqiData.current)
            ? (aqiData.current as {
                time?: string;
                european_aqi?: number | null;
                pm2_5?: number | null;
                birch_pollen?: number | null;
                grass_pollen?: number | null;
                alder_pollen?: number | null;
                mugwort_pollen?: number | null;
              })
            : undefined;
        const sunData = sunRaw && typeof sunRaw === 'object' && !Array.isArray(sunRaw) ? (sunRaw as { daily?: unknown }) : undefined;
        const d =
          sunData?.daily && typeof sunData.daily === 'object' && !Array.isArray(sunData.daily)
            ? (sunData.daily as {
                time?: unknown;
                sunrise?: unknown;
                sunset?: unknown;
                daylight_duration?: unknown;
                uv_index_max?: unknown;
              })
            : undefined;

        const duration0 = Array.isArray(d?.daylight_duration) ? d.daylight_duration[0] : undefined;
        const totalMins = typeof duration0 === 'number' && Number.isFinite(duration0) ? Math.round(duration0 / 60) : undefined;
        const hrs = totalMins !== undefined ? `${Math.floor(totalMins / 60)}t ${totalMins % 60}m` : undefined;
        const sunrise0 = Array.isArray(d?.sunrise) && typeof d.sunrise[0] === 'string' ? d.sunrise[0] : undefined;
        const sunset0 = Array.isArray(d?.sunset) && typeof d.sunset[0] === 'string' ? d.sunset[0] : undefined;
        const time0 = Array.isArray(d?.time) && typeof d.time[0] === 'string' ? d.time[0] : undefined;
        const uv0 = Array.isArray(d?.uv_index_max) && typeof d.uv_index_max[0] === 'number' && Number.isFinite(d.uv_index_max[0]) ? d.uv_index_max[0] : undefined;
        const fmtPollen = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : 'n/a');
        const lines = [
          `Pollen, air quality & daylight — ${loc.name} (${c?.time ?? 'now'}):`,
          `- Air quality (EAQI): ${aqiLabel(c?.european_aqi)}${c?.pm2_5 != null ? ` | PM2.5: ${c.pm2_5} µg/m³` : ''}`,
          `- Pollen (grains/m³): Birk ${fmtPollen(c?.birch_pollen)} | Græs ${fmtPollen(c?.grass_pollen)} | El ${fmtPollen(c?.alder_pollen)} | Bynke ${fmtPollen(c?.mugwort_pollen)}`,
          sunrise0 && sunset0
            ? `- Daylight (${time0}): Solopgang ${sunrise0.slice(11)} · Solnedgang ${sunset0.slice(11)}${hrs ? ` (${hrs})` : ''}${uv0 != null ? ` · Max UV ${uv0}` : ''}`
            : undefined,
        ];
        return ok(lines.filter(Boolean).join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
