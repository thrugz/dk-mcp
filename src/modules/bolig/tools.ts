/** MCP tools for Danish real estate, building plots (byggegrunde), BBR, and rentals (zero-PII). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fail, ok } from '../../core/result.js';
import { BoligClient, estimateMortgageMonthly, formatAddressLine, formatDkk } from './client.js';

export function registerBoligTools(server: McpServer, client: BoligClient = new BoligClient()): void {
  server.registerTool(
    'bolig_search',
    {
      title: 'Search Danish real estate & building plots (Boligsiden)',
      description:
        'Search Danish homes and building plots for sale via Boligsiden.dk — supports byggegrunde (helårsgrund / fritidsgrund), villa, ejerlejlighed, rækkehus, sommerhus, andelsbolig, kolonihave, landejendom, skov & husbåd. Filter by postcode, municipality, city, price, living area, lot size (grund m²), rooms, and open house.',
      inputSchema: {
        zipCodes: z.string().trim().max(200).optional().describe('Danish postcode(s), comma-separated, e.g. "2100" or "2100,2200"'),
        municipalities: z.string().trim().max(200).optional().describe('Municipality name, e.g. "Aarhus", "København", "Odense", "Roskilde"'),
        cities: z.string().trim().max(200).optional().describe('City/postal district name, e.g. "København Ø", "Frederiksberg"'),
        addressTypes: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe(
            'Comma-separated types: byggegrund (both plot types), helårsgrund, fritidsgrund, villa/hus, ejerlejlighed/condo, rækkehus, sommerhus, andelsbolig, kolonihave, landejendom, skov, husbåd',
          ),
        priceMin: z.number().int().min(0).optional().describe('Minimum cash price in DKK'),
        priceMax: z.number().int().min(0).optional().describe('Maximum cash price in DKK'),
        areaMin: z.number().int().min(0).optional().describe('Minimum living area in m²'),
        areaMax: z.number().int().min(0).optional().describe('Maximum living area in m²'),
        lotAreaMin: z.number().int().min(0).optional().describe('Minimum plot/lot area (grundareal) in m² — ideal for building plots'),
        lotAreaMax: z.number().int().min(0).optional().describe('Maximum plot/lot area (grundareal) in m²'),
        roomsMin: z.number().int().min(1).optional().describe('Minimum number of rooms'),
        openHouse: z.boolean().optional().describe('Only show properties with upcoming Åbent Hus'),
        sortBy: z
          .enum(['price', 'perAreaPrice', 'livingArea', 'lotArea', 'timeOnMarket', 'daysListed', 'lastPriceDropAt'])
          .optional()
          .describe('Sort field'),
        sortAscending: z.boolean().optional().describe('Sort ascending (true) or descending (false)'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const res = await client.searchCases(args);
        if (!res.cases.length) {
          return ok('No Danish properties or building plots matched those filters on Boligsiden.dk.');
        }
        const lines = res.cases.map((c) => {
          const addr = formatAddressLine(c.address);
          const util =
            c.utilitiesConnectionFee?.includedInPrice === true
              ? 'tilslutning inkl.'
              : c.utilitiesConnectionFee?.includedInPrice === false
                ? 'tilslutning ekskl.'
                : undefined;
          const meta = [
            c.addressType,
            c.housingArea ? `bolig ${c.housingArea} m²` : undefined,
            c.lotArea ? `grund ${c.lotArea.toLocaleString('da-DK')} m²` : undefined,
            c.numberOfRooms ? `${c.numberOfRooms} vær.` : undefined,
            c.yearBuilt ? `bygget ${c.yearBuilt}` : undefined,
            c.energyLabel ? `energi ${c.energyLabel.toUpperCase()}` : undefined,
            util,
            c.daysOnMarket !== undefined ? `${c.daysOnMarket} dage` : undefined,
          ]
            .filter(Boolean)
            .join(' · ');
          const priceParts = [
            formatDkk(c.priceCash),
            c.perAreaPrice ? `${Math.round(c.perAreaPrice).toLocaleString('da-DK')} kr./m²` : undefined,
            c.monthlyExpense ? `ejerudg. ${formatDkk(c.monthlyExpense)}/md` : undefined,
            typeof c.priceChangePercentage === 'number' && c.priceChangePercentage !== 0
              ? `prisændring ${c.priceChangePercentage > 0 ? '+' : ''}${c.priceChangePercentage}%`
              : undefined,
          ]
            .filter(Boolean)
            .join(' | ');
          const url = c.slug ? `https://www.boligsiden.dk/adresse/${c.slug}` : undefined;
          return [
            `- ${addr} — ${priceParts}`,
            c.descriptionTitle ? `  "${c.descriptionTitle}"` : undefined,
            `  ${meta}${c.realtor?.name ? ` | ${c.realtor.name}` : ''}`,
            c.address?.addressID ? `  BBR addressID: ${c.address.addressID}${url ? ` | ${url}` : ''}` : url ? `  ${url}` : undefined,
          ]
            .filter(Boolean)
            .join('\n');
        });
        return ok(`Boligsiden.dk: ${res.totalHits.toLocaleString('da-DK')} matching listings (showing ${res.cases.length}):\n\n${lines.join('\n\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'bolig_bbr',
    {
      title: 'Danish BBR building, plot & sales history lookup',
      description:
        'Look up official Danish BBR building facts (year built, area, rooms, roof/wall materials, heating, energy label), previous sold prices (tinglyste handler), public valuation, municipal tax rates, and active listing description for ANY residential address or building plot.',
      inputSchema: {
        address: z
          .string()
          .trim()
          .min(4)
          .max(300)
          .describe('Danish address (e.g. "Strandvejen 100, 2900") OR DAR addressID UUID from bolig_search / dk_address_search'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ address }) => {
      try {
        const b = await client.lookupBbr(address);
        const activeCase = b.cases?.[0];
        const lotArea = b.lotArea ?? activeCase?.lotArea;
        const lines: string[] = [
          `# ${formatAddressLine(b)}`,
          `Address ID: ${b.addressID}${b.bfeNumbers?.length ? ` | BFE: ${b.bfeNumbers.join(', ')}` : ''}`,
          [
            b.addressType ? `Type: ${b.addressType}` : undefined,
            b.livingArea ? `Boligareal: ${b.livingArea} m²` : undefined,
            b.weightedArea ? `Vægtet areal: ${b.weightedArea} m²` : undefined,
            lotArea ? `Grund: ${lotArea.toLocaleString('da-DK')} m²` : undefined,
            b.energyLabel ? `Energimærke: ${b.energyLabel.toUpperCase()}` : undefined,
          ]
            .filter(Boolean)
            .join(' | '),
          b.latestValuation ? `Offentlig vurdering: ${formatDkk(b.latestValuation)}` : undefined,
          b.isOnMarket
            ? `Til salg nu: JA (${formatDkk(b.casePrice ?? activeCase?.priceCash)}${activeCase?.realtor?.name ? ` · ${activeCase.realtor.name}` : ''})`
            : 'Til salg nu: Nej',
        ].filter((x): x is string => Boolean(x));

        if (b.municipality?.name) {
          const m = b.municipality;
          const tax = [
            m.councilTaxPercentage !== undefined ? `Kommuneskat ${m.councilTaxPercentage}%` : undefined,
            m.churchTaxPercentage !== undefined ? `Kirkeskat ${m.churchTaxPercentage}%` : undefined,
            m.landValueTaxLevelPerThousand !== undefined ? `Grundskyld ${m.landValueTaxLevelPerThousand}‰` : undefined,
          ]
            .filter(Boolean)
            .join(' · ');
          lines.push(`Kommune: ${m.name}${tax ? ` (${tax})` : ''}`);
        }

        if (activeCase?.descriptionBody) {
          lines.push('', 'Salgsopstilling (aktiv annonce):');
          if (activeCase.descriptionTitle) lines.push(`**${activeCase.descriptionTitle}**`);
          lines.push(activeCase.descriptionBody.replace(/\s+/g, ' ').trim().slice(0, 900));
        }

        if (b.buildings?.length) {
          lines.push('', 'BBR bygninger:');
          for (const bld of b.buildings) {
            const parts = [
              bld.yearBuilt ? `opført ${bld.yearBuilt}` : undefined,
              bld.housingArea ? `bolig ${bld.housingArea} m²` : bld.totalArea ? `areal ${bld.totalArea} m²` : undefined,
              bld.basementArea ? `kælder ${bld.basementArea} m²` : undefined,
              bld.numberOfRooms ? `${bld.numberOfRooms} vær.` : undefined,
              bld.numberOfBathrooms ? `${bld.numberOfBathrooms} bad` : undefined,
              bld.numberOfFloors ? `${bld.numberOfFloors} plan` : undefined,
              bld.externalWallMaterial ? `ydervæg: ${bld.externalWallMaterial}` : undefined,
              bld.roofingMaterial ? `tag: ${bld.roofingMaterial}` : undefined,
              bld.heatingInstallation ? `varme: ${bld.heatingInstallation}` : undefined,
            ]
              .filter(Boolean)
              .join(' | ');
            lines.push(`- [${bld.buildingNumber ?? '?'}] ${bld.buildingName ?? 'Bygning'}: ${parts}`);
          }
        }

        if (b.registrations?.length) {
          lines.push('', 'Tidligere handler (tinglyste salg):');
          for (const reg of b.registrations.slice(0, 8)) {
            lines.push(
              `- ${reg.date ?? '?'}: ${formatDkk(reg.amount)}${reg.perAreaPrice ? ` (${Math.round(reg.perAreaPrice).toLocaleString('da-DK')} kr./m²)` : ''}${reg.type ? ` · ${reg.type}` : ''}`,
            );
          }
        }

        if (b.slug) {
          lines.push('', `Boligsiden: https://www.boligsiden.dk/adresse/${b.slug}`);
        }
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'bolig_rentals',
    {
      title: 'Search Danish rentals, postcode rent medians & listing details (Lejebolig.dk)',
      description:
        'Look up Danish rental market medians by postcode (e.g. zipCode="2100", "8000", "2400") or city via Lejebolig.dk — returns median apartment/house/room rent, median kr./m²/month, 1-year change, days to rented, demand index, size-adjusted rent estimate, and active listings. Or pass a Lejebolig.dk listing url to read full structured listing details.',
      inputSchema: {
        url: z
          .string()
          .trim()
          .url()
          .max(500)
          .optional()
          .describe('Optional Lejebolig.dk listing URL to read full structured details (rent, m², rooms, address, date posted)'),
        zipCode: z
          .string()
          .trim()
          .regex(/^\d{4}$/, 'Danish 4-digit postcode, e.g. "2100"')
          .optional()
          .describe('Danish 4-digit postcode for local median rent & kr./m², e.g. "2100" (Østerbro), "2200" (Nørrebro), "8000" (Aarhus C)'),
        city: z
          .string()
          .trim()
          .min(2)
          .max(200)
          .optional()
          .describe('Danish city name (e.g. "København", "Aarhus", "Odense", "Frederiksberg") or 4-digit postcode'),
        type: z
          .enum(['alle', 'lejlighed', 'hus', 'rækkehus', 'værelse'])
          .default('alle')
          .describe('Rental type filter'),
        sqm: z
          .number()
          .int()
          .min(10)
          .max(1000)
          .optional()
          .describe('Optional living area in m² to estimate monthly rent using the postcode median kr./m² (for rent-vs-buy checks)'),
        limit: z.number().int().min(1).max(25).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url, zipCode, city, type, sqm, limit }) => {
      try {
        if (url) {
          const d = await client.getRentalDetail(url);
          const lines = [
            `# ${d.name}`,
            [
              d.priceDkk !== undefined ? `Husleje: ${formatDkk(d.priceDkk)}/md.` : undefined,
              d.sqm !== undefined ? `${d.sqm} m²` : undefined,
              d.rooms !== undefined ? `${d.rooms} vær.` : undefined,
              d.type ? `Type: ${d.type}` : undefined,
            ]
              .filter(Boolean)
              .join(' | '),
            d.address ? `Adresse: ${d.address}` : undefined,
            d.datePosted ? `Oprettet: ${d.datePosted}` : undefined,
            `URL: ${d.url}`,
          ].filter((x): x is string => Boolean(x));
          return ok(lines.join('\n'));
        }
        if (!zipCode && !city) {
          return fail(new Error('Provide url (Lejebolig.dk listing), zipCode (e.g. "2100"), or city (e.g. "København").'));
        }
        const res = await client.searchRentals({ zipCode, city, type, limit });
        const areaLabel = res.zipCode ? `${res.city} (${res.zipCode})` : res.city;
        const lines: string[] = [`# Lejebolig.dk — ${areaLabel} (${type})`, res.headline];

        const s = res.marketStats;
        if (s) {
          lines.push('', `Lejemarked (medianer, 90 dage${s.dateModified ? `, opdateret ${s.dateModified}` : ''}):`);
          if (s.medianRentApartmentDkk !== undefined) {
            lines.push(
              `- Lejlighed (median): ${formatDkk(s.medianRentApartmentDkk)}/md.${s.medianSizeApartmentSqm ? ` (median ${s.medianSizeApartmentSqm} m²)` : ''}`,
            );
          }
          if (s.medianRentHouseDkk !== undefined) {
            lines.push(
              `- Hus/villa (median): ${formatDkk(s.medianRentHouseDkk)}/md.${s.medianSizeHouseSqm ? ` (median ${s.medianSizeHouseSqm} m²)` : ''}`,
            );
          }
          if (s.medianRentRoomDkk !== undefined) {
            lines.push(`- Værelse (median): ${formatDkk(s.medianRentRoomDkk)}/md.`);
          }
          if (s.medianRentPerSqmDkk !== undefined) {
            const yoy =
              s.rentPerSqmYoYPct !== undefined
                ? ` (${s.rentPerSqmYoYPct > 0 ? '+' : ''}${s.rentPerSqmYoYPct.toFixed(1).replace('.', ',')}% på 1 år)`
                : '';
            lines.push(`- Median m²-pris: ${Math.round(s.medianRentPerSqmDkk).toLocaleString('da-DK')} kr./m²/md.${yoy}`);
            if (sqm !== undefined) {
              lines.push(
                `- Estimeret markedsleje for ${sqm} m²: ~${formatDkk(sqm * s.medianRentPerSqmDkk)}/md. (baseret på ${Math.round(s.medianRentPerSqmDkk)} kr./m²/md.)`,
              );
            }
          }
          const activity = [
            s.availableListings !== undefined ? `${s.availableListings} ledige` : undefined,
            s.newListingsPerMonth !== undefined ? `${s.newListingsPerMonth} nye/md.` : undefined,
            s.medianDaysToRented !== undefined ? `median liggetid ${s.medianDaysToRented} dage` : undefined,
            s.demandIndex !== undefined ? `efterspørgselsindeks ${s.demandIndex} (hele landet = 100)` : undefined,
          ]
            .filter(Boolean)
            .join(' · ');
          if (activity) lines.push(`- Aktivitet: ${activity}`);
        } else if (res.marketNote) {
          lines.push(`Markedstal: ${res.marketNote}`);
        }

        if (res.items.length) {
          lines.push('', 'Aktuelle annoncer:', ...res.items.map((it) => `- ${it.name}\n  ${it.url}`));
        }
        lines.push('', `Se alle: ${res.url}`);
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'bolig_mortgage_rates',
    {
      title: 'Live Danish mortgage rates, bond prices & monthly cost estimate',
      description:
        'Fetch live official Danish realkredit mortgage rates and bond prices (Fastforrentet 30/20/10-year, F-kort, F3, F5 — coupon, offer kurs, spot kurs, effective rate) from Totalkredit / Nykredit. Optionally pass priceDkk (or loanAmountDkk) and monthlyExpenseDkk (ejerudgift) to calculate indicative monthly mortgage payments (før og efter skat).',
      inputSchema: {
        priceDkk: z
          .number()
          .int()
          .min(100_000)
          .max(100_000_000)
          .optional()
          .describe('Optional property purchase price in DKK (e.g. 4000000); calculates 80% realkredit monthly cost by default'),
        loanAmountDkk: z
          .number()
          .int()
          .min(100_000)
          .max(80_000_000)
          .optional()
          .describe('Optional explicit realkredit loan amount in DKK (overrides priceDkk * ltvPct)'),
        ltvPct: z
          .number()
          .min(10)
          .max(80)
          .default(80)
          .describe('Realkredit loan-to-value % of priceDkk (max 80% in Denmark; default 80%)'),
        monthlyExpenseDkk: z
          .number()
          .int()
          .min(0)
          .max(100_000)
          .optional()
          .describe('Optional monthly ejerudgift in DKK (from bolig_search) to show total monthly housing cost'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ priceDkk, loanAmountDkk, ltvPct, monthlyExpenseDkk }) => {
      try {
        const snap = await client.getMortgageRates();
        const pct = (n?: number) => (typeof n === 'number' ? `${n.toFixed(2).replace('.', ',')}%` : '?');
        const kurs = (n?: number) => (typeof n === 'number' ? n.toFixed(2).replace('.', ',') : '?');
        const lines: string[] = [
          `# Danske realkreditrenter & kurser (${snap.source})`,
          `Hentet: ${snap.fetchedAt.slice(0, 16).replace('T', ' ')} UTC`,
        ];

        if (snap.fixed.length) {
          lines.push('', 'Fastforrentet (åbne SDO-obligationer):');
          for (const b of snap.fixed) {
            lines.push(
              `- ${b.name} (${b.tenorYears ?? '?'} år) | Kupon ${pct(b.couponPct)} | Kurs ${kurs(b.offerPrice)} (spot ${kurs(b.spotPrice)}) | Eff. rente ${pct(b.effectiveRatePct)} | ISIN ${b.isin}`,
            );
          }
        }

        if (snap.adjustable.length) {
          lines.push('', 'Tilpasningslån (F3 / F5):');
          for (const a of snap.adjustable) {
            lines.push(`- ${a.name} (${a.tenorYears ?? '?'} år) | Kontantrente ${pct(a.cashInterestRatePct)}`);
          }
        }

        if (snap.floating.length) {
          lines.push('', 'F-kort (variabel rente):');
          for (const b of snap.floating) {
            lines.push(
              `- ${b.name} (${b.tenorYears ?? '?'} år) | Aktuel rente ${pct(b.couponPct)} | Kurs ${kurs(b.offerPrice)} | Eff. rente ${pct(b.effectiveRatePct)} | ISIN ${b.isin}`,
            );
          }
        }

        const effectiveLoan = loanAmountDkk ?? (priceDkk !== undefined ? Math.round((priceDkk * ltvPct) / 100) : undefined);
        if (effectiveLoan !== undefined) {
          lines.push(
            '',
            `Vejledende månedlig ydelse for ${formatDkk(effectiveLoan)} realkreditlån${loanAmountDkk === undefined && priceDkk ? ` (${ltvPct}% af ${formatDkk(priceDkk)})` : ''}:`,
          );
          const scenarios: ReturnType<typeof estimateMortgageMonthly>[] = [];
          const fixed30 = snap.fixed.find((b) => b.tenorYears === 30 && !b.interestOnlyYears);
          if (fixed30) {
            scenarios.push(
              estimateMortgageMonthly({
                label: `Fast ${fixed30.couponPct.toFixed(1).replace('.', ',')}% (30 år m. afdrag, kurs ${kurs(fixed30.offerPrice)})`,
                loanAmountDkk: effectiveLoan,
                nominalRatePct: fixed30.couponPct,
                offerPrice: fixed30.offerPrice,
                tenorYears: 30,
                interestOnly: false,
                monthlyExpenseDkk,
              }),
            );
          }
          const fixed30Io = snap.fixed.find((b) => b.tenorYears === 30 && b.interestOnlyYears === 10);
          if (fixed30Io) {
            scenarios.push(
              estimateMortgageMonthly({
                label: `Fast ${fixed30Io.couponPct.toFixed(1).replace('.', ',')}% (30 år, 10 års afdragsfri, kurs ${kurs(fixed30Io.offerPrice)})`,
                loanAmountDkk: effectiveLoan,
                nominalRatePct: fixed30Io.couponPct,
                offerPrice: fixed30Io.offerPrice,
                tenorYears: 30,
                interestOnly: true,
                monthlyExpenseDkk,
              }),
            );
          }
          const f5 = snap.adjustable.find((a) => /^F5\b/i.test(a.name) && !a.interestOnlyYears);
          if (f5) {
            scenarios.push(
              estimateMortgageMonthly({
                label: `F5 med afdrag (${pct(f5.cashInterestRatePct)})`,
                loanAmountDkk: effectiveLoan,
                nominalRatePct: f5.cashInterestRatePct,
                tenorYears: 30,
                interestOnly: false,
                monthlyExpenseDkk,
              }),
            );
          }
          const f3 = snap.adjustable.find((a) => /^F3\b/i.test(a.name) && !a.interestOnlyYears);
          if (f3) {
            scenarios.push(
              estimateMortgageMonthly({
                label: `F3 med afdrag (${pct(f3.cashInterestRatePct)})`,
                loanAmountDkk: effectiveLoan,
                nominalRatePct: f3.cashInterestRatePct,
                tenorYears: 30,
                interestOnly: false,
                monthlyExpenseDkk,
              }),
            );
          }
          const fkort = snap.floating[0];
          if (fkort) {
            scenarios.push(
              estimateMortgageMonthly({
                label: `F-kort med afdrag (${pct(fkort.couponPct)})`,
                loanAmountDkk: effectiveLoan,
                nominalRatePct: fkort.couponPct,
                offerPrice: fkort.offerPrice,
                tenorYears: 30,
                interestOnly: false,
                monthlyExpenseDkk,
              }),
            );
          }

          for (const sc of scenarios) {
            const totalStr =
              sc.totalWithExpenseNetDkk !== undefined
                ? ` | inkl. ejerudg. ${formatDkk(monthlyExpenseDkk)}: ${formatDkk(sc.totalWithExpenseNetDkk)}/md. netto (${formatDkk(sc.totalWithExpenseGrossDkk)}/md. brutto)`
                : '';
            lines.push(
              `- ${sc.label}: ${formatDkk(sc.grossMonthlyDkk)}/md. før skat · ~${formatDkk(sc.netMonthlyDkk)}/md. efter skat (hovedstol ${formatDkk(sc.principalDkk)}, bidrag ~${sc.bidragPct.toFixed(2).replace('.', ',')}%)${totalStr}`,
            );
          }
          lines.push(
            'Note: Vejledende estimat inkl. kurstab, typisk bidragssats (80% belåning) og dansk rentefradrag (~33,1%/25,1%). Ekskl. evt. banklån (80–95%), stiftelsesomkostninger og Kundekroner-rabat.',
          );
        }

        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
