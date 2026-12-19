---
name: vinterbadning
description: Danish winter-swimming & sea-dip brief ("Vinterbadning & svømmetjek"). Chains live sea temperature & waves, DMI wind chill & gusts, daylight/sunrise/sunset times, nearby harbour saunas, and warm indoor pool backups (incl. live SvømKBH hours).
---

# Vinterbadning — Danish Winter-Swimming & Sea-Dip Brief (DK-MCP)

Check whether conditions are right for a sea dip in Denmark — and have a harbour sauna or warm indoor pool backup ready if wind or waves are rough.

## Workflow

1. **Sea temp & waves**: Call `dk_sea_temp` for the beach, harbour bath, or coastal town.
2. **Wind chill & gusts**: Call `dk_weather` (2 days) for air temperature, wind speed/direction, and precipitation.
3. **Daylight window**: Call `dk_pollen_aqi` for exact Danish sunrise and sunset times.
4. **Sauna & indoor backup**: Call `havne_search` for nearby harbours with sauna/badstue and `svoemmehal_search` (plus `svoemmehal_info` for live SvømKBH opening hours in Copenhagen) for a warm indoor fallback.

## Output Format

- **Go/no-go verdict**: Water °C, air °C, wind m/s, waves, sunrise/sunset
- **Best swim window** & quick safety/gear note
- **Nearby harbour sauna or indoor pool backup** with hours.
