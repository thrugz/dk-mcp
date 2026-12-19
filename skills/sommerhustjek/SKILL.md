---
name: sommerhustjek
description: Complete Danish summerhouse & leisure-plot check ("Sommerhustjek"). Chains BBR property/heating/roof facts, local fritidshus comps, live 75% fritidshus realkredit rates, electric/heat-pump kWh tariff costs, sea/beach/harbour/nature proximity, and Sommerhusloven rules.
---

# Sommerhustjek — Danish Summerhouse & Leisure-Plot Check (DK-MCP)

Evaluate a Danish *sommerhus* or *fritidsgrund* before bidding by combining BBR, financing, electric-heating tariffs, coastal appeal, and statutory rules.

## Workflow

1. **BBR & sales history**: Call `bolig_bbr` on the address to inspect living area, lot size, year built, roof/asbestos materials, heating source (electric panels vs. heat pump), and prior `tinglyste salg`.
2. **Local comparables**: Call `bolig_search` for fritidshuse / fritidsgrunde in the same postcode/area to compare kr./m², lot sizes, and price cuts.
3. **75% Fritidshus financing**: Call `bolig_mortgage_rates` using 75% max fritidshus realkredit LTV to estimate live 30-year fixed vs. F-kort/F3/F5 monthly cost.
4. **Electric/heat-pump tariff cost**: Call `elpriser_today` and `nettarif_lookup` for the local DSO to check all-in kWh costs incl. winter 17–21 peak tariffs.
5. **Coast, beach & nature**: Call `dk_sea_temp`, `udinaturen_nearby`, and `havne_search` near the area.
6. **Sommerhusloven (optional)**: Call `love_search` for `"sommerhusloven"` when year-round use, pensionistreglen, or rental rules apply.

## Output Format

- **Price vs. local comps** & **BBR/heating/roof risks**
- **Monthly 75% realkredit + electric heating reality**
- **Coast/nature highlights** & concrete questions for the realtor.
