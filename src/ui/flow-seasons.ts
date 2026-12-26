/**
 * Hidden seasonal relevance windows for DK-MCP flows, grounded in documented Danish
 * retail & everyday annual rhythms (Dansk Erhverv, Danmarks Statistik, Energinet Nettarif C):
 *   - Dec 19 – Jan 25: Post-Christmas & January sales (Januarudsalg) + gift decluttering
 *   - Jan 26 – Feb 29: Deep winter DSO peak electricity tariffs & peak winter swimming
 *   - Mar 01 – Apr 15: Spring housing market, SKAT årsopgørelse & spring car/EV season
 *   - Apr 16 – May 31: Summerhouse peak (DST seasonal high) & spring holiday weekends
 *   - Jun 01 – Jul 14: Danish summer sales (Sommersalg), sailing & island crossings
 *   - Jul 15 – Aug 22: Studiestart (July 28 admissions), lease/deposit checks & August moves
 *   - Aug 23 – Oct 05: Peak Danish mushroom season & September flagship smartphone launches
 *   - Oct 06 – Nov 10: Winter Nettarif C shift (Oct 1) & Efterårsferie (uge 42)
 *   - Nov 11 – Dec 18: Singles' Day, Black Week / Black Friday & Christmas gift buying
 *
 * Raw MM-DD dates stay strictly internal metadata and are never shown in the UI.
 */

export interface WorkflowSeasonWindow {
  /** Inclusive start in `MM-DD` (Europe/Copenhagen). */
  start: string;
  /** Inclusive end in `MM-DD` (Europe/Copenhagen); may wrap across year-end (e.g. `12-19` -> `01-25`). */
  end: string;
  /** Higher priority wins the primary Featured spotlight slot when multiple windows overlap. */
  priority: number;
  /** Short editorial seasonal pill (EN). */
  tagEn: string;
  /** Short editorial seasonal pill (DA). */
  tagDa: string;
  /** Concise 1-line explanation of why this flow is timely right now (EN). */
  reasonEn: string;
  /** Concise 1-line explanation of why this flow is timely right now (DA). */
  reasonDa: string;
}

export interface SeasonalFlowPick {
  key: string;
  window: WorkflowSeasonWindow;
}

/** Hidden seasonal schedule attached by workflow key. */
export const WORKFLOW_SEASONS: Readonly<Record<string, readonly WorkflowSeasonWindow[]>> = Object.freeze({
  sale_deal_check: [
    {
      start: '12-19',
      end: '01-25',
      priority: 100,
      tagEn: 'Post-Christmas & January sales',
      tagDa: 'Jule- & januarudsalg',
      reasonEn: 'Verify whether Danish January-sale "førpris" banners are genuine savings against Prisjagt, mobile operators, and DBA.',
      reasonDa: 'Tjek om butikkernes "førpris" til jule- og januarudsalget faktisk er billig op mod Prisjagt, teleselskaber og DBA.',
    },
    {
      start: '06-15',
      end: '07-10',
      priority: 94,
      tagEn: 'Danish summer sales',
      tagDa: 'Sommersalg i Danmark',
      reasonEn: 'Separate real summer-sale price drops from inflated before-prices across 100+ Danish shops.',
      reasonDa: 'Skil reelle sommersalgs-kup fra oppustede førpriser på tværs af 100+ danske butikker.',
    },
    {
      start: '11-11',
      end: '12-18',
      priority: 100,
      tagEn: 'Black Week & Christmas gifts',
      tagDa: 'Black Week & julegaver',
      reasonEn: 'Catch fake Black Week & holiday "førpris" discounts with live multi-store, telco, and used-market checks.',
      reasonDa: 'Fang falske Black Week- og julerabatter med live prissammenligning, teleselskaber og brugtmarked.',
    },
  ],
  phone_deal_check: [
    {
      start: '12-19',
      end: '01-25',
      priority: 92,
      tagEn: 'January phone & plan deals',
      tagDa: 'Januarudsalg på mobiler',
      reasonEn: 'Compare live mindstepris across all 8 Danish mobile operators vs. no-plan retail and trade-in resale.',
      reasonDa: 'Sammenlign live mindstepris hos alle 8 danske teleselskaber op mod kontantkøb og salg af din gamle mobil.',
    },
    {
      start: '09-08',
      end: '10-05',
      priority: 96,
      tagEn: 'Autumn phone launches',
      tagDa: 'Efterårets nye mobiler',
      reasonEn: 'New flagship launches trigger Danish telco subsidy wars — compare true 6-month mindstepris live.',
      reasonDa: 'Nye topmodeller udløser tilskudskrig hos danske teleselskaber — sammenlign den reelle mindstepris live.',
    },
    {
      start: '11-11',
      end: '12-18',
      priority: 92,
      tagEn: 'Black Week mobile deals',
      tagDa: 'Black Week på mobiler',
      reasonEn: 'Check whether Black Week carrier subsidies actually beat standalone retail once 6-month binding is counted.',
      reasonDa: 'Tjek om Black Week-mobilrabatter med 6 mdr. binding faktisk slår kontantprisen uden abonnement.',
    },
  ],
  declutter_and_sell: [
    {
      start: '12-26',
      end: '01-31',
      priority: 84,
      tagEn: 'Post-Christmas declutter',
      tagDa: 'Ryd op efter jul',
      reasonEn: 'Price unwanted gifts or upgraded gear against DBA medians and sort the rest cleanly to your nearest Genbrugsplads.',
      reasonDa: 'Prissæt uønskede julegaver og udskiftet udstyr på DBA og få styr på genbrugspladsen for resten.',
    },
  ],
  home_energy_audit: [
    {
      start: '01-26',
      end: '02-29',
      priority: 95,
      tagEn: 'Winter peak tariffs',
      tagDa: 'Vinterens spidslast-tariffer',
      reasonEn: 'Winter Nettarif C peak (17–21) hits hardest in Jan–Feb — check true all-in kWh & district heating costs.',
      reasonDa: 'Vinterens Nettarif C-spidslast (17–21) rammer hårdest nu — tjek din reelle kWh-pris og fjernvarme.',
    },
  ],
  winter_swim_check: [
    {
      start: '01-26',
      end: '02-29',
      priority: 88,
      tagEn: 'Peak winter swimming',
      tagDa: 'Højsæson for vinterbadning',
      reasonEn: 'Live Danish sea temperature, wind chill, daylight hours, harbour saunas, and warm indoor pool backups.',
      reasonDa: 'Live havtemperatur, vindkøling, dagslys, havnesaunaer og varm svømmehal som plan B.',
    },
    {
      start: '10-15',
      end: '11-10',
      priority: 84,
      tagEn: 'Winter-swim season opens',
      tagDa: 'Vinterbadesæsonen starter',
      reasonEn: 'Check sea temperature, gusts, and nearby harbour saunas before heading to the jetty.',
      reasonDa: 'Tjek vandtemperatur, vindstød og nærmeste havnesauna før turen ud på badebroen.',
    },
  ],
  budget_audit: [
    {
      start: '01-15',
      end: '02-20',
      priority: 80,
      tagEn: 'New-year household check',
      tagDa: 'Nytårs-økonomitjek',
      reasonEn: 'Spot forgotten recurring subscriptions and benchmark mortgage rates locally without uploading bank data.',
      reasonDa: 'Find glemte abonnementer og tjek realkreditrenter helt lokalt uden at sende bankdata i skyen.',
    },
  ],
  home_check: [
    {
      start: '03-01',
      end: '04-15',
      priority: 95,
      tagEn: 'Spring housing market',
      tagDa: 'Forårets boligmarked',
      reasonEn: 'Spring listings are surging — verify BBR, DST price index, local rent vs. buy, and live realkredit before bidding.',
      reasonDa: 'Forårets boligudbud topper — tjek BBR, DST-prisindeks, leje vs. køb og live realkredit før du byder.',
    },
  ],
  ev_buyer_check: [
    {
      start: '03-01',
      end: '04-15',
      priority: 88,
      tagEn: 'Spring EV & car season',
      tagDa: 'Forårets elbilsæson',
      reasonEn: 'Check DMR towing weight, syn, debt, DBA fair value, and real overnight charging kr./km before buying a used EV.',
      reasonDa: 'Tjek træk, syn, restgæld, DBA-markedspris og reel kr./km ved hjemmeladning før du køber brugt elbil.',
    },
  ],
  summerhouse_check: [
    {
      start: '04-16',
      end: '05-31',
      priority: 95,
      tagEn: 'Summerhouse peak season',
      tagDa: 'Højsæson for sommerhuse',
      reasonEn: 'Spring is peak Danish summerhouse season — inspect BBR heating, 75% realkredit, electric tariffs & coast proximity.',
      reasonDa: 'Foråret er højsæson for sommerhuskøb — tjek BBR-varme, 75 % realkredit, eltariffer og kystnærhed.',
    },
  ],
  shelter_trip: [
    {
      start: '04-16',
      end: '05-31',
      priority: 88,
      tagEn: 'Spring long weekends',
      tagDa: 'Forårets helligdage',
      reasonEn: 'Plan an Ascension or Whitsun shelter trip with 1,850+ GeoFA shelters, DMI forecast & bridge status.',
      reasonDa: 'Planlæg sheltertur i Kr. Himmelfart eller pinsen med 1.850+ GeoFA-shelters, DMI-vejr og brostatus.',
    },
  ],
  sail_harbour_plan: [
    {
      start: '06-01',
      end: '07-14',
      priority: 90,
      tagEn: 'Summer sailing season',
      tagDa: 'Sommersejlads i Danmark',
      reasonEn: 'Compare 390+ Danish guest harbours by depth, sauna, wind, waves, and Blue Flag beaches.',
      reasonDa: 'Sammenlign 390+ danske gæstehavne på dybde, sauna, vind, bølger og Blå Flag-strande.',
    },
  ],
  road_and_island_trip: [
    {
      start: '06-15',
      end: '07-14',
      priority: 86,
      tagEn: 'Summer holiday crossings',
      tagDa: 'Sommerferie & ø-ture',
      reasonEn: 'Check Storebælt/Øresund wind warnings, island ferries, EV charging windows, and Smiley-checked stops.',
      reasonDa: 'Tjek brovarsler, ø-færger, elbil-ladning og Smiley-tjekkede stop på sommerferieturen.',
    },
  ],
  tenant_rights_check: [
    {
      start: '07-15',
      end: '08-22',
      priority: 98,
      tagEn: 'Student housing & leases',
      tagDa: 'Studiestart & lejebolig',
      reasonEn: 'Admission letters & August leases are live — verify Lejeloven § rules, BBR m², postcode median rent & landlord CVR.',
      reasonDa: 'Studiestart og august-kontrakter — tjek Lejelovens §-regler, BBR m², lokal medianleje og udlejers CVR.',
    },
  ],
  moving_home_dk: [
    {
      start: '07-15',
      end: '08-22',
      priority: 90,
      tagEn: 'August moving peak',
      tagDa: 'Flyttetid & ny adresse',
      reasonEn: 'One relocation brief for your new Danish address: BBR, local DSO & district heating, Genbrugsplads & pools.',
      reasonDa: 'Alt om din nye danske adresse i ét tjek: BBR, lokalt netselskab, fjernvarme, genbrugsplads og svømmehaller.',
    },
  ],
  foraging_and_wildlife: [
    {
      start: '08-23',
      end: '10-05',
      priority: 90,
      tagEn: 'Peak mushroom season',
      tagDa: 'Højsæson for svampejagt',
      reasonEn: 'Check recent Danmarks Svampeatlas & Arter.dk sightings near Danish forests with weather and daylight.',
      reasonDa: 'Tjek friske fund fra Danmarks Svampeatlas og Arter.dk nær danske skove med vejr og dagslys.',
    },
  ],
  smart_power_plan: [
    {
      start: '10-06',
      end: '11-10',
      priority: 95,
      tagEn: 'Winter grid tariff active',
      tagDa: 'Vintertarifferne er startet',
      reasonEn: 'Danish DSO winter 17–21 peak tariffs started Oct 1 — schedule EV charging and appliances for cheapest green hours.',
      reasonDa: 'Vinterens 17–21 spidslast-tarif trådte i kraft 1. okt. — ram de billigste og grønneste strømtimer.',
    },
  ],
  local_community_pulse: [
    {
      start: '10-06',
      end: '11-10',
      priority: 88,
      tagEn: 'Autumn break & local events',
      tagDa: 'Efterårsferie & lokale events',
      reasonEn: 'Discover nearby Theta community groups, autumn events, weather, and indoor pools in your town.',
      reasonDa: 'Find lokale Theta-fællesskaber, efterårs-events, vejr og svømmehaller tæt på dig.',
    },
  ],
  smart_buy_check: [
    {
      start: '11-11',
      end: '12-18',
      priority: 86,
      tagEn: 'Gift-season buy check',
      tagDa: 'Gavesæsonens købstjek',
      reasonEn: 'Compare new Danish retail, mobile plans, DBA used value, free library loans, and EU webshops in DKK.',
      reasonDa: 'Sammenlign ny dansk pris, mobil med abonnement, DBA-brugtpris, gratis bibliotekslån og EU-priser i DKK.',
    },
  ],
});

/** Return the `MM-DD` calendar date in Europe/Copenhagen time. */
export function getCopenhagenMmDd(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Copenhagen',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${month}-${day}`;
}

/** Check whether `mmdd` (`MM-DD`) falls within `[start, end]`, supporting year-wrap ranges like `12-19` -> `01-25`. */
export function isDateInSeasonWindow(mmdd: string, start: string, end: string): boolean {
  if (start <= end) {
    return mmdd >= start && mmdd <= end;
  }
  return mmdd >= start || mmdd <= end;
}

/**
 * Pick the highest-priority seasonally active flows for the current Copenhagen date.
 * Always falls back gracefully to `sale_deal_check` / first available flow if no window matches.
 */
export function pickSeasonalFlows(
  availableKeys: readonly string[],
  now: Date = new Date(),
  maxCount = 3,
): SeasonalFlowPick[] {
  const allowed = new Set(availableKeys);
  const mmdd = getCopenhagenMmDd(now);
  const matches: SeasonalFlowPick[] = [];

  for (const [key, windows] of Object.entries(WORKFLOW_SEASONS)) {
    if (!allowed.has(key)) continue;
    let best: WorkflowSeasonWindow | undefined;
    for (const w of windows) {
      if (!isDateInSeasonWindow(mmdd, w.start, w.end)) continue;
      if (!best || w.priority > best.priority) best = w;
    }
    if (best) matches.push({ key, window: best });
  }

  if (matches.length === 0 && availableKeys.length > 0) {
    const firstKey = availableKeys[0];
    const fallbackKey = allowed.has('sale_deal_check')
      ? 'sale_deal_check'
      : (availableKeys.find((k) => {
          const ws = Object.hasOwn(WORKFLOW_SEASONS, k) ? WORKFLOW_SEASONS[k] : undefined;
          return Array.isArray(ws) && ws.length > 0;
        }) ?? firstKey);
    if (fallbackKey !== undefined) {
      const existingWindows = Object.hasOwn(WORKFLOW_SEASONS, fallbackKey) ? WORKFLOW_SEASONS[fallbackKey] : undefined;
      const existingWindow = existingWindows?.[0];
      matches.push({
        key: fallbackKey,
        window: existingWindow ?? {
          start: '01-01',
          end: '12-31',
          priority: 0,
          tagEn: 'Featured workflow',
          tagDa: 'Udvalgt flow',
          reasonEn: 'Live Danish data workflow ready to run right now.',
          reasonDa: 'Live dansk dataflow klar til brug lige nu.',
        },
      });
    }
  }

  matches.sort((a, b) => b.window.priority - a.window.priority);
  return matches.slice(0, Math.max(1, maxCount));
}
