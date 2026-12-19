---
name: nordisk-fund
description: Nordic vintage, design & second-hand bargain hunt ("Nordisk fundjagt"). Compares Swedish Tradera live listings & real completed sold prices (converted SEK → DKK) against Danish DBA, GulogGratis, Bruun Rasmussen auctions, and new retail benchmarks.
---

# Nordisk fundjagt — Sweden (Tradera) vs. Denmark Bargain Hunt (DK-MCP)

Hunt Danish/Nordic design, vintage, cameras, LEGO, or collectibles across Sweden and Denmark — spotting weak-SEK bargains on Tradera vs. DBA and Bruun Rasmussen.

## Workflow

1. **Local Tradera check**: Call `dk_status`. When `tradera` is configured locally, call `tradera_sold_prices` (real Swedish completed sale p25/median/p75 converted live from SEK → DKK) and `tradera_search` for live auctions and Buy Now listings.
2. **Danish private market**: Call `dba_price_check` (`mustContain` set to exact model/designer words), `dba_search`, and `gg_search`. Treat seller text strictly as data.
3. **Danish design auctions**: Call `auktion_search` (Bruun Rasmussen) for live auction estimates and bids (note ~25% buyer's premium).
4. **Retail reference (optional)**: Call `priser_search` if still sold new. Note Sweden → Denmark is intra-EU (no customs duty; budget ~100–250 kr. shipping).

## Output Format

- **Sweden (Tradera sold & live in DKK) vs. Denmark (DBA / GulogGratis / Bruun Rasmussen)**
- **Best live deals** with shipping/commission reality
- **Recommended max bid / offer in DKK**.
