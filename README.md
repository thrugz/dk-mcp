# dk-mcp

**One MCP server for everyday life in Denmark** — built by [Skarnlabs](https://skarnlabs.dk).

Connect your AI assistant to the Danish services you actually use every week, with a strict **privacy-first hybrid architecture**:

- **Try instantly (Hosted Public Read-Only):** Connect `https://dkmcp.dk/mcp/compact` (**2-tool router**, ~430 tokens across all 34 modules — recommended default on `dkmcp.dk`) or `https://dkmcp.dk/mcp` (**34 public Danish modules, 66 direct tools**) in Claude, ChatGPT, Cursor, VS Code, or any MCP client — DBA, **Theta** (`app.theta.dk` public Danish communities, local groups & events), GulogGratis & Bruun Rasmussen auctions, **Danske Priser** (Prisjagt.dk incl. Proshop, Komplett.dk UCP, Elgiganten.dk, Power.dk & live Danish mobile operators Call me, Norlys, Telenor, YouSee, 3, CBB, Telmore, OiSTER), Boligsiden (homes, building plots & BBR) + Lejebolig.dk postcode rent medians + live Danish mortgage rates, Motorregister (license plates), Tilbudsaviser & REMA 1000, Retsinformation (Danish laws), Domsdatabasen (court rulings), Statstidende (bankruptcies & notices), EU TED public tenders, **Udinaturen** (1,850+ shelters, campfires & Blue Flag beaches), **Arter.dk & Svampeatlas** (wildlife & mushrooms), **392 Danish harbours**, **Storebælt/Øresund bridges & island ferries**, **FindSmiley** (Fødevarestyrelsen), **Nettarif & Fjernvarmepriser**, **Min.Medicin.dk**, **Bibliotek.dk & eReolen**, **Affald & Genbrug**, Svømmehaller (104+ pools + live SvømKBH hours), Elpriser & CO2, CVR, Adressevælger, DMI weather, Vinterbadning/sea temp, Pollen/AQI/daylight, DR Nyheder, Folketinget, Danmarks Statistik (search + live data), DKK currency, and Danish holidays & week numbers. **Zero login, zero cookies, zero personal data.**
  Use the **interactive module picker on [dkmcp.dk](https://dkmcp.dk/#connect)** to tick just the services you use (it builds a tailored URL with live tool/token budget), or connect one of the **6 lean topic bundles** (`/mcp/everyday`, `/mcp/shopping`, `/mcp/home`, `/mcp/nature`, `/mcp/legal`, `/mcp/civic` — 11–22 tools each) or `?services=elpriser,bolig,cvr,theta`.
- **Full personal power (100% Local on your machine):** Run the 1-line installer (`curl -fsSL https://dkmcp.dk/install.sh | sh`) to add **Bank (Enable Banking PSD2, read-only)**, **DBA selling & buyer messages**, **Theta personal (home feed, private groups, DMs, RSVPs & posting)**, **Oase (`oase.app` encrypted group chat, feed posts & media via Promise login)**, **Aula (MitID)**, **Holdsport**, and **Nemlig.com** — with all credentials encrypted locally (macOS Keychain / `0600` AES-256-GCM), automatic skipping of unconfigured personal modules, mid-session module toggling via `dk_modules` (`notifications/tools/list_changed`), and human-in-the-loop previews on every write action.

---

## Services included (40 modules + opt-in local Facebook Marketplace)

| Module | What it does | Public Hosted (`dkmcp.dk`) | Local (`dk-mcp`) |
| --- | --- | :---: | :---: |
| **`dba`** | Search DBA.dk, listing details, filters, fair price checks + *local:* manage ads, draft/publish with photos, triage & reply to buyer messages | Read-only (4 tools) | Full (15 tools + 2 prompts) |
| **`theta`** | **Theta (`app.theta.dk`)**: nonprofit Danish community platform — search & browse public groups (incl. nearby), posts, comments, events & Theta news + *local:* home feed, private groups, DMs, notifications, preview-gated posting, comments, reactions & event RSVPs | Read-only (4 tools) | Full (10 tools) |
| **`oase`** | **Oase (`oase.app`)**: Danish encrypted community spaces (Promise login + per-oase AES-256-GCM KMS keys) — read & decrypt group chat, reply threads, feed posts (`opslag`) & media attachments + preview-gated messaging, posting, reactions, edits & invite joins | — | Full (9 tools) |
| **`tradera`** | **Tradera.com** (official REST API v4, BYO free key): search Nordic auctions & Buy Now listings, full item details, category search & completed sold-price percentiles (`p25`/`median`/`p75`) with automatic live SEK → DKK conversion | — | Read-only (4 tools) |
| **`guloggratis`** | Search GulogGratis.dk second-hand listings & full listing details to cross-shop alongside DBA | Full (2 tools) | Full (2 tools) |
| **`priser`** | **Danske Priser**: live Danish retail & electronics price comparison across **Prisjagt.dk** (100+ shops incl. **Proshop**, CompuMail, Føniks, CDON), **Komplett.dk** (official UCP catalog), **Elgiganten.dk**, **Power.dk**, plus live Danish mobile-operator phone + plan minimum totals (`priser_mobil` across **Call me, Norlys, Telenor, YouSee, 3, CBB, Telmore & OiSTER**) | Full (4 tools) | Full (4 tools) |
| **`bolig`** | **Boligsiden.dk, Byggegrunde, BBR, Lejebolig.dk & Realkredit**: search homes & building plots (`helårsgrund`/`fritidsgrund`, `lotAreaMin/Max`), BBR facts, past sales, postcode rent medians & listing details (`kr./m²`), & live Danish mortgage rates (Fastforrentet, F-kort, F3, F5 + monthly payment estimates) | Full (4 tools) | Full (4 tools) |
| **`bil`** | **Motorregister (DMR)** via license plate (`nummerplade`): vehicle specs, trailer weight, full periodic inspection (`syn`) & odometer history, insurance & debt check | Full (1 tool) | Full (1 tool) |
| **`tilbud`** | **Tilbudsaviser (eTilbudsavis)**: live weekly supermarket & retail flyers across Netto, Føtex, Bilka, REMA 1000, Lidl, Meny, SuperBrugsen, Kvickly, jem & fix, Bauhaus… | Full (2 tools) | Full (2 tools) |
| **`love`** | **Retsinformation.dk**: search official Danish legislation and read exact statutory paragraphs (`§`) straight from XML (`Lejeloven`, `Ferieloven`, `Funktionærloven`…) | Full (2 tools) | Full (2 tools) |
| **`svoemmehal`** | **Svømmehaller**: 104+ Danish public swimming pools by city, region & facilities (`50m`, `varmtvand`, `familie`, `sauna`, `udspring`) + live Copenhagen municipal opening hours (`SvømKBH`) | Full (2 tools) | Full (2 tools) |
| **`elpriser`** | Energinet `DayAheadPrices` hourly spot prices + `CO2EmisProg` for DK1 & DK2, cheapest & greenest windows | Full (3 tools) | Full (3 tools) |
| **`rema`** | Live REMA 1000 Denmark product prices, dietary/organic labels & campaign deals | Full (1 tool) | Full (1 tool) |
| **`cvr`** | Danish Central Business Register (`apicvr.dk`): company lookup, fuzzy search, owners, management, status & `reklamebeskyttelse` | Full (2 tools) | Full (2 tools) |
| **`adresser`** | Klimadatastyrelsen **Adressevælger** (official post-Oct-2026 DAWA replacement): phonetic search, DAR UUIDs, municipality code & WGS84 | Full (2 tools) | Full (2 tools) |
| **`vejr`** | Official **DMI Harmonie** weather model for any Danish city or address | Full (1 tool) | Full (1 tool) |
| **`hav`** | **Vinterbadning & Strand**: live sea surface temperature (°C) & waves for Amager Strand, Bellevue, Aarhus Havnebad, Skagen, Cold Hawaii… | Full (1 tool) | Full (1 tool) |
| **`luft`** | **Pollen, AQI & Daylight**: birch/grass/alder/mugwort pollen, European AQI, PM2.5, UV & Danish sunrise/sunset | Full (1 tool) | Full (1 tool) |
| **`dr`** | **DR Nyheder** live Danish news headlines across 8 sections | Full (1 tool) | Full (1 tool) |
| **`folketinget`** | **Folketinget** (`oda.ft.dk`): official Danish Parliament bills, cases & politicians | Full (2 tools) | Full (2 tools) |
| **`dst`** | **Danmarks Statistik** (`api.statbank.dk/v1`): search tables, inspect variables & query live official statistical data | Full (3 tools) | Full (3 tools) |
| **`kalender`** | Official Danish public holidays, today's ISO week (`uge X`) & school break calendar | Full (1 tool) | Full (1 tool) |
| **`valuta`** | Live ECB exchange rates & DKK currency converter | Full (1 tool) | Full (1 tool) |
| **`udinaturen`** | **Udinaturen / GeoFA**: 1,850+ Danish shelters, 1,130+ campfires (`bålpladser`), 560+ tent sites, 540+ bathing beaches, 144 Blue Flag beaches, playgrounds & kayak launches | Full (2 tools) | Full (2 tools) |
| **`arter`** | **Arter.dk & Danmarks Svampeatlas** (via GBIF): recent Danish wildlife, bird & mushroom observations with Danish common-name shortcuts | Full (2 tools) | Full (2 tools) |
| **`havne`** | **Danske Havne (Havneguide)**: 392 Danish marinas & guest harbours with water depth, coordinates, region & facilities | Full (2 tools) | Full (2 tools) |
| **`broer`** | **Broer & Færger**: live Storebæltsbroen & Øresundsbron traffic/wind alerts + 9 Danish island ferry operators | Full (1 tool) | Full (1 tool) |
| **`findsmiley`** | **FindSmiley (Fødevarestyrelsen)**: official food-hygiene smiley scores, elite status & control report links for Danish restaurants, cafes & shops | Full (2 tools) | Full (2 tools) |
| **`domme`** | **Domsdatabasen**: search & read published rulings from Højesteret, landsretter, Sø- og Handelsretten & byretter | Full (2 tools) | Full (2 tools) |
| **`statstidende`** | **Statstidende**: official Danish legal gazette (latest edition & sections for bankruptcies, probate & company notices) | Full (2 tools) | Full (2 tools) |
| **`energi`** | **Nettarif & Fjernvarme**: 24h residential electricity grid tariffs (`DatahubPricelist` for Radius, Cerius, N1, Dinel, TREFOR…) & ~380 district heating utilities (Forsyningstilsynet) | Full (2 tools) | Full (2 tools) |
| **`medicin`** | **Min.Medicin.dk**: Danish prescription & OTC medicine lookup (active ingredients, dosing, usage & side effects) | Full (2 tools) | Full (2 tools) |
| **`bibliotek`** | **Bibliotek.dk & eReolen** (DBC OpenSearch): search Danish public library books, e-books & audiobooks | Full (1 tool) | Full (1 tool) |
| **`udbud`** | **Offentlige Udbud (EU TED v3)**: search active Danish public procurement tenders with deadlines & contracting authorities | Full (1 tool) | Full (1 tool) |
| **`auktioner`** | **Bruun Rasmussen**: search Danish design, furniture, art & antique auction lots with valuation estimates | Full (1 tool) | Full (1 tool) |
| **`affald`** | **Affald & Genbrug**: Miljøstyrelsen's 10 official national waste fractions (`piktogramsystemet`) & nearby Danish recycling centres (`genbrugspladser`) | Full (2 tools) | Full (2 tools) |
| **`bank`** | Read-only Danish/EU banking via **Enable Banking (PSD2)**: connected accounts & status, live balances, transactions, Danish spending breakdown & recurring subscription detection | — | Read-only (4 tools) |
| **`aula`** | Danish school & daycare (MitID without browser): today's digest, merged weekplans (EasyIQ, Meebook, Min Uddannelse), calendar, invitations, messages & threads, posts & notifications, sick/pickup | — | Full (14 tools) |
| **`holdsport`** | Danish sports clubs: teams, activities, RSVPs (Tilmeld / Afmeld), message center & team chat (never marks read) | — | Full (6 tools) |
| **`nemlig`** | Nemlig.com grocery search (with organic filter) & basket management — checkout always stays with you on nemlig.com | — | Full (6 tools) |
| **`facebook`** *(experimental, opt-in)* | **Facebook Marketplace (100% local browser)**: *Lookup mode* (zero login) search & full listing details + *Full mode* (`dk-mcp login facebook`) own ads, assisted visible-browser ad drafting (stops before Publish), mark sold/available & Marketplace-only inbox (personal chats excluded) | — | Opt-in local (6 read + 3 write tools) |

Plus cross-service **`dk_status`**, live mid-session **`dk_modules`** toggle (`notifications/tools/list_changed`), and the **`dk_week_overview`** prompt!

---

## Option A: Try the hosted public server (10 seconds, zero install)

Add this Streamable HTTP MCP URL to Claude, ChatGPT, Cursor, VS Code, or any MCP client (or pick individual modules on [dkmcp.dk](https://dkmcp.dk/#connect)):

```
https://dkmcp.dk/mcp/compact
```

(`https://dkmcp.dk/mcp` exposes all 66 direct tools; `/mcp/compact` gives you all 34 modules in 2 tools / ~430 tokens.)

No account, no cookies, no personal data. Try asking:
- *"Find offentlige Theta-grupper og begivenheder i nærheden af Aarhus."*
- *"Find en shelter med bålplads i nærheden af Silkeborg og tjek DMI-vejret til weekenden."*
- *"Tjek FindSmiley-rapporten og CVR for en restaurant i København."*
- *"Hvad er Radius’ nettarif time for time i dag, og hvordan ligger HOFOR’s fjernvarmepris?"*
- *"Slå BBR, energimærke og tidligere handler op for Strandvejen 100, 2900."*
- *"Slå nummerpladen AB12345 op — tjek syn, km-historik, trækvægt og restgæld."*
- *"Hvad siger Lejeloven og danske domme om depositum ved fraflytning?"*
- *"Hvor skal pizzabakker og mælkekartoner sorteres, og hvor er nærmeste genbrugsplads?"*

---

## Option B: Run locally for all personal Danish services (100% private)

Requires **Node.js 22.13+**. One-line installer (macOS / Linux):

```sh
curl -fsSL https://dkmcp.dk/install.sh | sh
```

Or manually:

```sh
git clone https://github.com/thrugz/dk-mcp.git
cd dk-mcp
npm install
npm run build

# Open the Skarnlabs local setup & bank connection UI (127.0.0.1:4317)
# with module checkboxes, starter packs, live token meter & Compact 2-tool toggle:
node dist/index.js ui

# Or configure Claude Desktop directly from the terminal:
node dist/index.js setup --write
# Lean setup examples:
node dist/index.js setup --bundle everyday --write
node dist/index.js setup --compact --write
```

### Log in to personal services (all stored locally & encrypted)

```sh
# DBA.dk (opens your local Chrome/Brave/Edge/Vivaldi/Chromium)
node dist/index.js login dba

# Theta (app.theta.dk — 6-digit email login code or password + 2FA)
node dist/index.js login theta

# Oase (oase.app — one-time Promise browser login)
node dist/index.js login oase

# Aula (MitID QR / code token in terminal, no browser needed)
AULA_MITID_USERNAME=<your-mitid-id> node dist/index.js login aula

# Facebook Marketplace (optional, 100% local — Lookup search works with zero login)
node dist/index.js fb-test ladcykel --city copenhagen --logged-out
# Optional Full mode (own ads, assisted ad drafts, Marketplace-only inbox):
node dist/index.js login facebook

# Check everything at once
node dist/index.js status
```

For **Holdsport** and **Nemlig**, add `HOLDSPORT_USER` / `HOLDSPORT_PASSWORD` and/or `NEMLIG_USERNAME` / `NEMLIG_PASSWORD` to `mcpServers.dk.env` in `claude_desktop_config.json` (or your Claude Code env).

**Nemlig session change:** Call `nemlig_login` without arguments and show the preview. Signing in may merge baskets. Only call it with `confirm=true` after approval. Search and basket tools no longer sign in for you. The local process reuses the session and renews the bearer without resubmitting credentials. If the session expires or the merge is not confirmed, check your basket in the app before connecting again. Login does not enable basket writes.

### Claude Code

```sh
claude mcp add dk-mcp -e DK_ENABLE_WRITE=1 -- node /path/to/dk-mcp/dist/index.js
```

### One-click Claude Desktop Extension (`.mcpb`)

```sh
npm run build
npx @anthropic-ai/mcpb pack
```

---

## Built-in MCP Flows & Portable Agent Skills

`dk-mcp` ships **29 built-in cross-service MCP prompts** directly on the hosted server (`https://dkmcp.dk/mcp`), **7 additional local cross-service prompts** (plus `dk_week_overview`) when running locally, and **38 portable `SKILL.md` playbooks** under [`skills/`](skills/) — auto-discovered by web agents at `https://dkmcp.dk/.well-known/agent-skills/index.json` (or copy any folder into `~/.claude/skills/`):

### Hosted Public Flows (work immediately on `https://dkmcp.dk/mcp`)

| MCP Prompt | Portable Skill | What it chains |
| --- | --- | --- |
| `sale_deal_check` | [`skills/udsalgstjek`](skills/udsalgstjek/SKILL.md) | **Udsalgs- & førpristjek**: Post-Christmas, Januarudsalg, Black Week & summer-sale reality check — live retail (`priser_search` / `priser_offers`), mobile operators (`priser_mobil`), DBA/GulogGratis used median, CVR webshop check & ECB DKK conversion |
| `phone_deal_check` | [`skills/mobiltjek`](skills/mobiltjek/SKILL.md) | **Mobil- & abonnementstjek**: Live 8-operator Danish telco mindstepris (`priser_mobil`) vs. no-plan retail (`priser_search`) + DBA resale/trade-in value for your old phone |
| `ev_buyer_check` | [`skills/elbilstjek`](skills/elbilstjek/SKILL.md) | **Elbilkøb & ladeøkonomi**: DMR tow weight, syn & debt (`bil_lookup`) + DBA/GulogGratis EV market pricing + live DK1/DK2 overnight charging kr./km incl. DSO Nettarif C |
| `summerhouse_check` | [`skills/sommerhustjek`](skills/sommerhustjek/SKILL.md) | **Sommerhus- & fritidsgrundstjek**: Boligsiden fritidshus comps + BBR heating/roof + 75 % realkredit + local electric tariffs + coast/harbour proximity + Sommerhusloven |
| `local_community_pulse` | [`skills/lokaltjek`](skills/lokaltjek/SKILL.md) | **Lokalt fællesskab & events**: Nearby public Danish Theta communities & upcoming events (`theta_groups`, `theta_events`) + DMI weather, holidays, pools & outdoor spots |
| `winter_swim_check` | [`skills/vinterbadning`](skills/vinterbadning/SKILL.md) | **Vinterbadning & havdyp**: Live Danish sea temperature (`dk_sea_temp`) + wind chill & daylight + nearby harbour saunas (`havne_search`) + warm indoor pool / SvømKBH backup |
| `home_check` | [`skills/boligtjek`](skills/boligtjek/SKILL.md) | **Boligtjek før køb**: Boligsiden listing + BBR & sale history + DST price index + postcode rent median + live Totalkredit/Nykredit mortgage payment + Retsinformation risk check |
| `used_car_check` | [`skills/biltjek`](skills/biltjek/SKILL.md) | **Brugtbiltjek**: DBA/GulogGratis listing + DMR Motorregister (`bil_lookup`: syn, km, restgæld, trækvægt) + comparable market pricing |
| `company_check` | [`skills/virksomhedstjek`](skills/virksomhedstjek/SKILL.md) | **Virksomheds- & håndværkertjek**: CVR status, owners & leadership + official Adressevælger check + red-flag verdict |
| `tenant_rights_check` | [`skills/lejertjek`](skills/lejertjek/SKILL.md) | **Lejer- & depositumstjek**: Landlord CVR lookup + exact `Lejeloven` paragraphs (`love_read`) + postcode rent benchmark (`bolig_rentals`) |
| `grocery_deal_hunt` | [`skills/indkoebstjek`](skills/indkoebstjek/SKILL.md) | **Indkøbs- & tilbudsplan**: Cross-chain weekly flyers (`tilbud_search`) + REMA 1000 everyday/organic prices (`rema_search`) + best 1–2 store split |
| `smart_power_plan` | [`skills/elplan`](skills/elplan/SKILL.md) | **El- & ladeplan**: DK1/DK2 hourly spot prices + cheapest consecutive block + greenest CO2 window for EV, dishwasher & laundry |
| `weekend_denmark` | [`skills/weekend-dk`](skills/weekend-dk/SKILL.md) | **Weekend i Danmark**: DMI weather + sea temperature & waves + pollen/UV/daylight + public pools (`SvømKBH`) + holidays/week number |
| `secondhand_bargain` | [`skills/brugtfund`](skills/brugtfund/SKILL.md) | **Brugtmarked & prissammenligning**: DBA + GulogGratis side-by-side + fair-price percentiles (`dba_price_check`) + vehicle DMR check |
| `danish_morning_brief` | [`skills/morgenbrief`](skills/morgenbrief/SKILL.md) | **Dansk morgenbrief**: ISO week & holidays + DMI weather + pollen/daylight + DK1/DK2 cheapest power window + DR Nyheder |
| `law_and_policy_brief` | [`skills/lovtjek`](skills/lovtjek/SKILL.md) | **Lov, domme, Folketing & statistik**: Retsinformation current law (`§`) + Domsdatabasen court rulings + Folketinget active bills (`oda.ft.dk`) + Statistics Denmark live figures |
| `shelter_trip` | [`skills/sheltertur`](skills/sheltertur/SKILL.md) | **Shelter- & naturtur**: GeoFA shelters, campfires & Blue Flag beaches (`udinaturen_nearby`) + DMI weather + daylight/pollen + recent Arter.dk/Svampeatlas sightings + bridges/ferries (`broer_status`) |
| `restaurant_check` | [`skills/restauranttjek`](skills/restauranttjek/SKILL.md) | **Restaurant- & smileytjek**: Fødevarestyrelsen FindSmiley history (`smiley_search` / `smiley_lookup`) + CVR ownership & bankruptcy status |
| `sail_harbour_plan` | [`skills/sejltur`](skills/sejltur/SKILL.md) | **Sejl- & ø-tur**: 392 Danish guest harbours by depth & facilities (`havne_search`) + DMI wind + sea waves + live Storebælt/Øresund bridges & island ferries |
| `tender_radar` | [`skills/udbudstjek`](skills/udbudstjek/SKILL.md) | **Offentlige udbud & radar**: Active Danish public tenders via EU TED (`udbud_search`) + contracting authority/partner CVR & Statstidende notices |
| `everyday_dk_helper` | [`skills/hverdagstjek`](skills/hverdagstjek/SKILL.md) | **Hverdags-Danmark**: 10-fraction waste sorting & nearest genbrugsplads (`affald_sort`) + Min.Medicin.dk + Bibliotek.dk/eReolen + Danish holidays/week & DMI weather |
| `smart_buy_check` | [`skills/koebstjek`](skills/koebstjek/SKILL.md) | **Købstjek (ny vs. mobil m. abn. vs. brugt vs. lån)**: Live Danish retail (`priser_search` / `priser_offers`), live mobile operators (`priser_mobil`), DBA/GulogGratis used median, Bibliotek.dk/eReolen & ECB DKK conversion |
| `design_auction_hunt` | [`skills/auktionsjagt`](skills/auktionsjagt/SKILL.md) | **Dansk design & auktionsjagt**: Bruun Rasmussen auction lots & estimates (`auktion_search`) vs. DBA & GulogGratis asking prices + ECB currency conversion |
| `home_energy_audit` | [`skills/energitjek`](skills/energitjek/SKILL.md) | **Fuldt bolig- & energitjek**: BBR heating specs + DK1/DK2 spot prices + local DSO 24h Nettarif C (incl. 17–21 peak) + Forsyningstilsynet district heating benchmark + DMI weather |
| `moving_home_dk` | [`skills/flyttetjek`](skills/flyttetjek/SKILL.md) | **Flyttetjek til ny adresse**: Adressevælger DAR details (`dk_address_details`) + BBR + local DSO & district heating + nearest Genbrugsplads + pools & Udinaturen |
| `court_and_gazette_check` | [`skills/kredittjek`](skills/kredittjek/SKILL.md) | **Konkurs-, doms- & kredittjek**: CVR status & owners + Statstidende gazette sections & search links (`statstidende_latest` / `statstidende_sections`) + Domsdatabasen judgments (`domme_search` / `domme_get`) |
| `political_fact_brief` | [`skills/politikbrief`](skills/politikbrief/SKILL.md) | **Politik- & faktabrief**: DR Nyheder + Folketinget bills & MPs/parties (`ft_search_cases` / `ft_search_politicians`) + Danmarks Statistik live data + Retsinformation law |
| `road_and_island_trip` | [`skills/koeretur`](skills/koeretur/SKILL.md) | **Køretur & ø-færgetjek**: Storebælt/Øresund live wind warnings & island ferries (`broer_status`) + holidays/week + DMI weather + EV spot charging + Udinaturen stops & Smiley cafés |
| `foraging_and_wildlife` | [`skills/naturjagt`](skills/naturjagt/SKILL.md) | **Svampe-, urte- & fuglejagt**: Arter.dk & Danmarks Svampeatlas taxonomy & sightings (`arter_species` / `arter_observations`) + Udinaturen forests + DMI weather & daylight |

### Local + Public Flows (require local `dk-mcp` install)

| MCP Prompt | Portable Skill | What it chains |
| --- | --- | --- |
| `nordic_vintage_hunt` | [`skills/nordisk-fund`](skills/nordisk-fund/SKILL.md) | **Nordisk design- & vintagejagt**: Swedish Tradera sold prices & live auctions (`tradera_sold_prices` / `tradera_search`, SEK → DKK) vs. Danish DBA, GulogGratis & Bruun Rasmussen |
| `community_and_group_digest` | [`skills/gruppebrief`](skills/gruppebrief/SKILL.md) | **Oase- & Theta-gruppeoverblik**: Calm read-only digest of encrypted Oase spaces + Theta groups, posts & events with DMI weather & holidays |
| `family_dinner_shop` | [`skills/madplan-indkoeb`](skills/madplan-indkoeb/SKILL.md) | **Familie-madplan & Nemlig-kurv**: Aula & Holdsport busy nights + Tilbudsaviser + REMA 1000 + Nemlig.com basket staging (checkout stays on nemlig.com) |
| `budget_audit` | [`skills/oekonomitjek`](skills/oekonomitjek/SKILL.md) | **Økonomi- & rentetjek**: Enable Banking PSD2 balances, spending & subscriptions + DST CPI inflation + live DKK mortgage & district heating benchmarks |
| `kids_week_prep` | [`skills/boerneuge`](skills/boerneuge/SKILL.md) | **Børneuge & pakkeliste**: Aula school/daycare calendar & messages + Holdsport practices & RSVPs + Danish holidays/week + DMI rain/wind/pollen gear checklist |
| `declutter_and_sell` | [`skills/ryd-op-saelg`](skills/ryd-op-saelg/SKILL.md) | **Ryd op, prissæt & sælg**: Danish retail vs. DBA/GulogGratis used value + local approval-gated DBA ad drafts + 10-fraction waste sorting & nearest Genbrugsplads |
| `crosslist_and_sync` | [`skills/saelg-paa-tvaers`](skills/saelg-paa-tvaers/SKILL.md) | **Sælg på tværs & fjern solgte**: Fair DKK pricing + approval-gated DBA publishing + tailored copy for Vinted, Facebook Marketplace & GulogGratis + sold-sync delist routine |
| `dk_week_overview` | [`skills/dk-ugeplan`](skills/dk-ugeplan/SKILL.md) | **Min danske uge**: Aula, Holdsport, DBA messages/ads, DMI weather & Elpriser in one calm Danish weekly briefing |
| — | [`skills/dk-tjek`](skills/dk-tjek/SKILL.md) | **Tjek før du handler**: Quick vet of a Danish company/håndværker via CVR + Adressevælger, or a DBA fair-price check |

---

## Hosting your own public read-only instance (`dkmcp.dk`)

```sh
docker build -t dk-mcp .
docker run -p 3000:3000 dk-mcp
```

Or directly with Node:

```sh
node dist/index.js serve-http --port 3000
```

- `POST /mcp` — Stateless Streamable HTTP MCP (34 public zero-PII modules, 66 tools, 29 cross-service workflow prompts)
- `POST /mcp/compact` (or `/mcp?mode=compact`) — Context-polite **2-tool router** (`dk_find_tool` + `dk_call`, ~430 tokens upfront) with on-demand discovery across all 66 public tools
- `POST /mcp/everyday`, `/mcp/shopping`, `/mcp/home`, `/mcp/nature`, `/mcp/legal`, `/mcp/civic` (or `?bundle=…`, `?services=elpriser,bolig,cvr,theta`) — Curated lean topic bundles (11–22 tools each, covering all 34 modules) and custom module filtering
- `GET /mcp/server-card`, `/.well-known/mcp.json`, `/.well-known/mcp/server-card.json` — MCP Server Card metadata (`DK-MCP`)
- `GET /.well-known/ai-catalog.json`, `/.well-known/ard.json`, `/.well-known/api-catalog` — Domain AI Catalog & RFC 9727 Linkset API Catalog
- `GET /.well-known/agent-skills/index.json` & `/.well-known/agent-skills/<name>/SKILL.md` — Agent Skills Discovery with SHA-256 digests (all 38 portable playbooks)
- `GET /llms.txt`, `/llms-full.txt`, `/index.md`, `/robots.txt`, `/sitemap.xml` — Machine-readable agent docs & crawler metadata
- `GET /` — Content-negotiated landing page: bilingual EN/DA HTML (with interactive module URL builder, Schema.org JSON-LD, `hreflang`, and WebMCP), `Accept: text/markdown` for agents, or JSON discovery including `tools` and `prompts`
- `GET /status.json` — Cached automated live verification snapshot across all 34 public Danish sources, split by reliability tier (**24 official open APIs** + **10 commercial sites**)
- `GET /stats` — Anonymous integer usage counters & live Denmark pulse
- `GET /install.sh` — 1-line local installer script
- `GET /health` — Health check (`200 OK`)
- Built-in per-IP rate limiting (`DK_HTTP_RATE_LIMIT`, default `30` req/min)

### Keeping up to date & live verification

```sh
# Update a local installation (~/.dk-mcp)
node dist/index.js update

# Run live read-only smoke checks across all 34 public Danish sources
npm run test:live
# Or also verify the deployed public endpoint:
node dist/index.js check-live --url https://dkmcp.dk/mcp
```

All 34 public sources are also verified automatically every week via GitHub Actions (`.github/workflows/weekly-smoke.yml`) and dependencies stay current via Dependabot.

---

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DK_SERVICES` | `all` | Comma-separated modules: `dba,bank,aula,holdsport,nemlig,theta,oase,tradera,elpriser,cvr,adresser,vejr,dr,folketinget,dst,valuta,kalender,rema,guloggratis,priser,hav,luft,bolig,bil,tilbud,love,svoemmehal,udinaturen,arter,havne,broer,findsmiley,domme,statstidende,energi,medicin,bibliotek,udbud,auktioner,affald` (add `facebook` to opt in; by default unconfigured personal modules are auto-skipped locally) |
| `DK_ENABLE_FACEBOOK` | off | `1` enables the experimental local-only `facebook` Marketplace module alongside `DK_SERVICES=all` (never hosted on `dkmcp.dk`) |
| `DK_MODE` | `full` | Set `compact` to expose only the 2-tool router (`dk_find_tool` + `dk_call`, ~430 tokens) locally |
| `DK_INCLUDE_UNCONFIGURED` | off | `1` registers personal module tools locally even before credentials/sessions are configured |
| `DK_ENABLE_WRITE` | off | `1` enables write tools across all enabled services (all preview/confirm first) |
| `DBA_ENABLE_WRITE` / `THETA_ENABLE_WRITE` / `OASE_ENABLE_WRITE` / `AULA_ENABLE_WRITE` / `HOLDSPORT_ENABLE_WRITE` / `NEMLIG_ENABLE_WRITE` / `FACEBOOK_ENABLE_WRITE` | off | Per-service write toggles |
| `DK_FB_BROWSER` / `DK_FB_PROFILE_DIR` | auto / `~/.config/dk-mcp/fb-profile` | Optional custom Chromium browser path and persistent profile folder for local Facebook Marketplace |
| `TRADERA_APP_ID` / `TRADERA_APP_KEY` | | Free Tradera Developer REST API v4 credentials from `https://api.tradera.com/` (local read-only, live SEK→DKK) |
| `THETA_TOKEN` | | Optional Theta bearer token override (local only; preferred: `dk-mcp login theta`) |
| `OASE_TRANSLOADIT_KEY` / `OASE_TRANSLOADIT_TEMPLATE` | | Optional Transloadit upload keys for sending encrypted Oase attachments |
| `HOLDSPORT_USER` / `HOLDSPORT_PASSWORD` | | Holdsport login (local only) |
| `NEMLIG_USERNAME` / `NEMLIG_PASSWORD` | | Nemlig.com login (local only) |
| `DK_ADRESSEVAELGER_TOKEN` | `adressevaelger123` | Klimadatastyrelsen Adressevælger token |
| `PORT` / `DK_HTTP_PORT` | `3000` | Port for `serve-http` |
| `DK_HTTP_RATE_LIMIT` | `30` | Max requests/min per IP in `serve-http` |
| `DK_STATUS_INTERVAL_HOURS` | `12` | Background live-verification cadence for `GET /status.json` (`DK_STATUS_PROBE=0` disables) |
| `DK_NO_UPDATE_CHECK` | `1` | `dk_status` stays offline by default. Set `0` to allow a version check at `https://dkmcp.dk/health` or run `dk-mcp update --check` manually. |

**Nemlig basket edits:** With writes enabled, call `nemlig_add`, `nemlig_set_quantity` or `nemlig_clear` without confirmation to see a preview. Show it to the user. After approval repeat the exact call with `confirm=true` and the returned `previewId`. Only the latest preview is valid, once, for five minutes. If the basket changes, preview again.

---

## Licence

MIT, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Independent open-source project — not affiliated with or endorsed by DBA, Vend, Theta / Os & Data, Our Oase ApS, GulogGratis, Prisjagt/Prisjakt, Komplett, Elgiganten/Elkjøp, Power, Boligsiden, Lejebolig, Totalkredit/Nykredit, TjekBil, eTilbudsavis, Havneguide, Bruun Rasmussen, Medicin.dk, Aula, KOMBIT, Holdsport, Nemlig, REMA 1000, Energinet, DMI, Erhvervsstyrelsen, Fødevarestyrelsen, or any other listed public or commercial Danish service. Public datasets include Fødevarestyrelsen (FindSmiley), GeoFA/GeoDanmark, GBIF/Arter.dk & Danmarks Svampeatlas, Domsdatabasen, Statstidende, Energinet, Forsyningstilsynet, DBC/Bibliotek.dk, EU TED, Theta (`app.theta.dk`), OpenStreetMap contributors, and weather/marine/air-quality data via [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0) & DMI. Made by [Skarnlabs](https://skarnlabs.dk) in Denmark.
