---
name: mobiltjek
description: Live Danish smartphone + mobile-plan deal check ("Mobiltjek"). Compares phone price, monthly plan, post-promo rate jumps, binding period, and all-in minimum total ("mindstepris") across all 8 Danish operators (Call me, Norlys, Telenor, YouSee, 3, CBB, Telmore, OiSTER) against standalone retail and DBA trade-in/resale value.
---

# Mobiltjek — Danish Smartphone & Mobile-Plan Check (DK-MCP)

Find the true cheapest way to buy a smartphone in Denmark by comparing live operator bundles against standalone retail and estimating your net upgrade cost after selling your old phone.

## Workflow

1. **All 8 Danish operators + standalone retail**: Call `priser_mobil` (`includeRetail: true`, optional `storage`) to compare Call me, Norlys, Telenor, YouSee, 3, CBB Mobil, Telmore, and OiSTER side-by-side with the cheapest no-plan Danish store on Prisjagt.
2. **Full no-plan retail breakdown (optional)**: Call `priser_offers` on the Prisjagt ID to inspect all in-stock no-plan stores (Proshop, Elgiganten, Power, Bilka, Komplett) incl. shipping.
3. **Used & trade-in resale value**: Call `dba_price_check` (`mustContain` set to exact model words) for the target phone — and for the user's current phone if replacing one — to calculate realistic net upgrade cost.
4. **Foreign EU price check (optional)**: Call `dk_currency_convert` if comparing an EU/SEK/EUR price.

## Output Format

- **Comparison table** sorted by live all-in minimum total (`mindstepris`)
- **Post-promo reminder** (exact month when intro monthly rates step up)
- **Net upgrade cost** after estimated DBA resale of the user's current phone.
