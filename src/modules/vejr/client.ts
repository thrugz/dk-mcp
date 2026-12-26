/**
 * Danish weather forecast powered by DMI's official Harmonie model via Open-Meteo (`dmi_seamless`).
 * Free, zero API key, zero PII — safe for local and hosted read-only mode.
 */

import { setBoundedCache } from '../../core/http-guard.js';
import { AdresserClient } from '../adresser/client.js';

const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
const FORECAST_CACHE_TTL_MS = 10 * 60_000;
const PLACE_CACHE_TTL_MS = 24 * 60 * 60_000;

const DK_CITIES: Record<string, { name: string; lat: number; lon: number }> = {
  københavn: { name: 'København', lat: 55.6761, lon: 12.5683 },
  koebenhavn: { name: 'København', lat: 55.6761, lon: 12.5683 },
  copenhagen: { name: 'København', lat: 55.6761, lon: 12.5683 },
  frederiksberg: { name: 'Frederiksberg', lat: 55.6794, lon: 12.5346 },
  aarhus: { name: 'Aarhus', lat: 56.1629, lon: 10.2039 },
  århus: { name: 'Aarhus', lat: 56.1629, lon: 10.2039 },
  odense: { name: 'Odense', lat: 55.4038, lon: 10.4024 },
  aalborg: { name: 'Aalborg', lat: 57.0488, lon: 9.9217 },
  ålborg: { name: 'Aalborg', lat: 57.0488, lon: 9.9217 },
  esbjerg: { name: 'Esbjerg', lat: 55.4765, lon: 8.4594 },
  roskilde: { name: 'Roskilde', lat: 55.6415, lon: 12.0804 },
  vejle: { name: 'Vejle', lat: 55.7093, lon: 9.5357 },
  kolding: { name: 'Kolding', lat: 55.4904, lon: 9.4722 },
  horsens: { name: 'Horsens', lat: 55.8607, lon: 9.8503 },
  randers: { name: 'Randers', lat: 56.4607, lon: 10.0364 },
  herning: { name: 'Herning', lat: 56.1393, lon: 8.9738 },
  silkeborg: { name: 'Silkeborg', lat: 56.1697, lon: 9.5451 },
  helsingør: { name: 'Helsingør', lat: 56.0361, lon: 12.6136 },
  helsingoer: { name: 'Helsingør', lat: 56.0361, lon: 12.6136 },
  bornholm: { name: 'Rønne (Bornholm)', lat: 55.1009, lon: 14.7066 },
  rønne: { name: 'Rønne (Bornholm)', lat: 55.1009, lon: 14.7066 },
  roenne: { name: 'Rønne (Bornholm)', lat: 55.1009, lon: 14.7066 },
  ribe: { name: 'Ribe', lat: 55.3282, lon: 8.7634 },
  skagen: { name: 'Skagen', lat: 57.7209, lon: 10.5839 },
  tisvildeleje: { name: 'Tisvildeleje', lat: 56.0631, lon: 12.0789 },
  køge: { name: 'Køge', lat: 55.458, lon: 12.1821 },
  koege: { name: 'Køge', lat: 55.458, lon: 12.1821 },
  hillerød: { name: 'Hillerød', lat: 55.9279, lon: 12.3008 },
  hilleroed: { name: 'Hillerød', lat: 55.9279, lon: 12.3008 },
  næstved: { name: 'Næstved', lat: 55.2299, lon: 11.7609 },
  naestved: { name: 'Næstved', lat: 55.2299, lon: 11.7609 },
  viborg: { name: 'Viborg', lat: 56.4532, lon: 9.402 },
  fredericia: { name: 'Fredericia', lat: 55.5657, lon: 9.7526 },
  nyborg: { name: 'Nyborg', lat: 55.3127, lon: 10.7896 },
  svendborg: { name: 'Svendborg', lat: 55.0598, lon: 10.6068 },
  holbæk: { name: 'Holbæk', lat: 55.7175, lon: 11.7112 },
  holbaek: { name: 'Holbæk', lat: 55.7175, lon: 11.7112 },
  slagelse: { name: 'Slagelse', lat: 55.4028, lon: 11.3546 },
  ringsted: { name: 'Ringsted', lat: 55.4426, lon: 11.7901 },
  kalundborg: { name: 'Kalundborg', lat: 55.6795, lon: 11.0886 },
  sønderborg: { name: 'Sønderborg', lat: 54.909, lon: 9.7922 },
  soenderborg: { name: 'Sønderborg', lat: 54.909, lon: 9.7922 },
  hjørring: { name: 'Hjørring', lat: 57.4642, lon: 9.9823 },
  hjoerring: { name: 'Hjørring', lat: 57.4642, lon: 9.9823 },
  frederikshavn: { name: 'Frederikshavn', lat: 57.4407, lon: 10.5366 },
  holstebro: { name: 'Holstebro', lat: 56.3601, lon: 8.6161 },
  haderslev: { name: 'Haderslev', lat: 55.2533, lon: 9.4898 },
  aabenraa: { name: 'Aabenraa', lat: 55.0443, lon: 9.4174 },
  åbenrå: { name: 'Aabenraa', lat: 55.0443, lon: 9.4174 },
  thisted: { name: 'Thisted', lat: 56.9552, lon: 8.6949 },
  skive: { name: 'Skive', lat: 56.5667, lon: 9.027 },
  middelfart: { name: 'Middelfart', lat: 55.5059, lon: 9.7305 },
  nykøbing: { name: 'Nykøbing Falster', lat: 54.7691, lon: 11.8743 },
  gilleleje: { name: 'Gilleleje', lat: 56.1225, lon: 12.3106 },
  klitmoeller: { name: 'Klitmøller', lat: 57.0394, lon: 8.4878 },
  klitmøller: { name: 'Klitmøller', lat: 57.0394, lon: 8.4878 },
  samsø: { name: 'Samsø', lat: 55.862, lon: 10.614 },
  samsoe: { name: 'Samsø', lat: 55.862, lon: 10.614 },
  ærø: { name: 'Ærøskøbing', lat: 54.8891, lon: 10.4112 },
  aeroe: { name: 'Ærøskøbing', lat: 54.8891, lon: 10.4112 },
  fanø: { name: 'Nordby (Fanø)', lat: 55.446, lon: 8.404 },
  fanoe: { name: 'Nordby (Fanø)', lat: 55.446, lon: 8.404 },
};

const WMO: Record<number, string> = {
  0: 'Klart vejr',
  1: 'Mest klart',
  2: 'Delvist skyet',
  3: 'Overskyet',
  45: 'Tåge',
  48: 'Rimtåge',
  51: 'Let finregn',
  53: 'Finregn',
  55: 'Tæt finregn',
  56: 'Let isslag (finregn)',
  57: 'Isslag (tæt finregn)',
  61: 'Let regn',
  63: 'Regn',
  65: 'Kraftig regn',
  66: 'Let isslag',
  67: 'Kraftigt isslag',
  71: 'Let sne',
  73: 'Sne',
  75: 'Kraftig sne',
  77: 'Snekorn',
  80: 'Regnbyger',
  81: 'Kraftige byger',
  82: 'Skybrud',
  85: 'Let snebyger',
  86: 'Kraftige snebyger',
  95: 'Tordenvejr',
  96: 'Tordenvejr med let hagl',
  99: 'Tordenvejr med kraftigt hagl',
};

function describeWmo(code?: number | null): string {
  if (typeof code !== 'number' || !Number.isFinite(code)) return 'Ukendt vejr';
  return Object.hasOwn(WMO, code) ? WMO[code]! : `WMO ${code}`;
}

export interface WeatherForecast {
  place: string;
  lat: number;
  lon: number;
  current?: {
    time: string;
    tempC?: number;
    feelsLikeC?: number;
    windMs?: number;
    precipMm: number;
    condition: string;
  };
  daily: {
    date: string;
    minC?: number;
    maxC?: number;
    precipMm: number;
    maxWindMs?: number;
    condition: string;
  }[];
}

export class VejrClient {
  private placeCache = new Map<string, { at: number; loc: { name: string; lat: number; lon: number } }>();
  private forecastCache = new Map<string, { at: number; forecast: WeatherForecast }>();

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly adresser: AdresserClient = new AdresserClient(fetchImpl),
  ) {}

  async resolvePlace(place: string): Promise<{ name: string; lat: number; lon: number }> {
    const clean = place.trim();
    if (!clean) throw new Error('Place name cannot be empty.');
    const key = clean.toLowerCase();
    const known = Object.hasOwn(DK_CITIES, key) ? DK_CITIES[key] : undefined;
    if (known) return known;

    const cached = this.placeCache.get(key);
    if (cached && Date.now() - cached.at < PLACE_CACHE_TTL_MS) return cached.loc;

    const hits = await this.adresser.search(clean, 10);
    // Avoid resolving a bare town name like "Ribe" to "Ribegade 1, København Ø":
    // prefer hits where the postcode/city matches or where a house number is already given.
    const hasDigit = /\d/.test(clean);
    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const streetSuffixRe = new RegExp(`${escapedKey}(gade|vej|all[eé]|stræde|plads)`, 'i');
    let candidate = hits.find(
      (h) => h.husnummerId && (hasDigit || (h.titel.toLowerCase().includes(key) && !streetSuffixRe.test(h.titel))),
    );
    if (!candidate) {
      // If top hit is a postnummer/by (e.g. "6760 Ribe"), search for an address inside that postcode/town
      const areaHit = hits.find((h) => !h.husnummerId && h.titel);
      if (areaHit) {
        const subHits = await this.adresser.search(`${areaHit.titel} 1`, 5);
        candidate = subHits.find((h) => h.husnummerId);
      }
    }
    if (!candidate) {
      candidate = hits.find((h) => h.husnummerId);
    }
    if (candidate?.husnummerId) {
      const details = await this.adresser.houseNumber(candidate.husnummerId);
      if (details.wgs84) {
        const loc = { name: details.label || candidate.titel, lat: details.wgs84.lat, lon: details.wgs84.lon };
        setBoundedCache(this.placeCache, key, { at: Date.now(), loc }, 256);
        return loc;
      }
    }
    throw new Error(`Could not resolve Danish location "${place}". Try a Danish city name or full address.`);
  }

  async forecast(place: string, days = 3): Promise<WeatherForecast> {
    const loc = await this.resolvePlace(place);
    if (!Number.isFinite(loc.lat) || !Number.isFinite(loc.lon)) {
      throw new Error(`Invalid coordinates resolved for "${place}".`);
    }
    const cappedDays = Math.min(Math.max(days, 1), 7);
    const cacheKey = `${loc.lat.toFixed(3)},${loc.lon.toFixed(3)}:${cappedDays}`;
    const hit = this.forecastCache.get(cacheKey);
    if (hit && Date.now() - hit.at < FORECAST_CACHE_TTL_MS) {
      return { ...hit.forecast, place: loc.name };
    }

    const qs = new URLSearchParams({
      latitude: String(loc.lat),
      longitude: String(loc.lon),
      models: 'dmi_seamless',
      timezone: 'Europe/Copenhagen',
      wind_speed_unit: 'ms',
      forecast_days: String(cappedDays),
      current: 'temperature_2m,apparent_temperature,precipitation,wind_speed_10m,weather_code',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max',
    });
    const res = await this.fetchImpl(`${ENDPOINT}?${qs}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`DMI/Open-Meteo answered HTTP ${res.status}`);
    }
    const raw: unknown = await res.json();
    const data =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { current?: unknown; daily?: unknown }) : {};

    const dailyRaw =
      data.daily && typeof data.daily === 'object' && !Array.isArray(data.daily)
        ? (data.daily as {
            time?: unknown;
            weather_code?: unknown;
            temperature_2m_max?: unknown;
            temperature_2m_min?: unknown;
            precipitation_sum?: unknown;
            wind_speed_10m_max?: unknown;
          })
        : undefined;
    const dailyTimes = Array.isArray(dailyRaw?.time) ? dailyRaw.time : [];
    const dailyMin = Array.isArray(dailyRaw?.temperature_2m_min) ? dailyRaw.temperature_2m_min : [];
    const dailyMax = Array.isArray(dailyRaw?.temperature_2m_max) ? dailyRaw.temperature_2m_max : [];
    const dailyWind = Array.isArray(dailyRaw?.wind_speed_10m_max) ? dailyRaw.wind_speed_10m_max : [];
    const dailyPrecip = Array.isArray(dailyRaw?.precipitation_sum) ? dailyRaw.precipitation_sum : [];
    const dailyCodes = Array.isArray(dailyRaw?.weather_code) ? dailyRaw.weather_code : [];

    const daily: WeatherForecast['daily'] = [];
    for (let i = 0; i < dailyTimes.length; i++) {
      const date = dailyTimes[i];
      if (typeof date !== 'string') continue;
      const minV = dailyMin[i];
      const maxV = dailyMax[i];
      const windV = dailyWind[i];
      const precipV = dailyPrecip[i];
      const codeV = dailyCodes[i];
      daily.push({
        date,
        minC: typeof minV === 'number' && Number.isFinite(minV) ? minV : undefined,
        maxC: typeof maxV === 'number' && Number.isFinite(maxV) ? maxV : undefined,
        precipMm: typeof precipV === 'number' && Number.isFinite(precipV) ? precipV : 0,
        maxWindMs: typeof windV === 'number' && Number.isFinite(windV) ? windV : undefined,
        condition: describeWmo(typeof codeV === 'number' ? codeV : undefined),
      });
    }

    const currentRaw =
      data.current && typeof data.current === 'object' && !Array.isArray(data.current)
        ? (data.current as {
            time?: unknown;
            temperature_2m?: unknown;
            apparent_temperature?: unknown;
            precipitation?: unknown;
            wind_speed_10m?: unknown;
            weather_code?: unknown;
          })
        : undefined;

    const forecast: WeatherForecast = {
      place: loc.name,
      lat: loc.lat,
      lon: loc.lon,
      current: currentRaw
        ? {
            time: typeof currentRaw.time === 'string' ? currentRaw.time : 'now',
            tempC:
              typeof currentRaw.temperature_2m === 'number' && Number.isFinite(currentRaw.temperature_2m)
                ? currentRaw.temperature_2m
                : undefined,
            feelsLikeC:
              typeof currentRaw.apparent_temperature === 'number' && Number.isFinite(currentRaw.apparent_temperature)
                ? currentRaw.apparent_temperature
                : undefined,
            windMs:
              typeof currentRaw.wind_speed_10m === 'number' && Number.isFinite(currentRaw.wind_speed_10m)
                ? currentRaw.wind_speed_10m
                : undefined,
            precipMm:
              typeof currentRaw.precipitation === 'number' && Number.isFinite(currentRaw.precipitation)
                ? currentRaw.precipitation
                : 0,
            condition: describeWmo(typeof currentRaw.weather_code === 'number' ? currentRaw.weather_code : undefined),
          }
        : undefined,
      daily,
    };
    setBoundedCache(this.forecastCache, cacheKey, { at: Date.now(), forecast }, 128);
    return forecast;
  }
}

export function renderForecast(f: WeatherForecast): string {
  const lines = [`DMI Harmonie forecast for ${f.place} (${f.lat}, ${f.lon}):`];
  if (f.current) {
    const tempPart = f.current.tempC !== undefined ? `${f.current.tempC}°C` : '?°C';
    const feelsPart = f.current.feelsLikeC !== undefined ? ` (feels like ${f.current.feelsLikeC}°C)` : '';
    const windPart = f.current.windMs !== undefined ? `${f.current.windMs} m/s` : '? m/s';
    lines.push(
      `Now (${f.current.time}): ${tempPart}${feelsPart} | ${f.current.condition} | Wind ${windPart} | Rain ${f.current.precipMm} mm`,
    );
  }
  if (f.daily.length) {
    lines.push('', 'Daily:');
    for (const d of f.daily) {
      const range = d.minC !== undefined && d.maxC !== undefined ? `${d.minC}..${d.maxC}°C` : '?°C';
      const wind = d.maxWindMs !== undefined ? `${d.maxWindMs} m/s` : '? m/s';
      lines.push(`- ${d.date}: ${range} | ${d.condition} | Rain ${d.precipMm} mm | Max wind ${wind}`);
    }
  }
  return lines.join('\n');
}
