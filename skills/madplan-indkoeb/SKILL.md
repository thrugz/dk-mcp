---
name: madplan-indkoeb
description: Danish family meal planner & grocery cart ("Madplan & Indkøb"). Chains local Aula & Holdsport calendars (to spot busy evenings needing quick dinners), public weekly supermarket offers (Tilbudsaviser & REMA 1000), and local Nemlig.com search/basket with human approval before any basket write.
---

# Madplan & Indkøb — Cross-Service Meal Plan & Cart (DK-MCP)

Plan Danish weeknight dinners around your family's real schedule and this week's supermarket offers.

## Workflow

1. **Check busy weeknights**: Call `dk_status`. If Aula is logged in, call `aula_today` / `aula_calendar`; if Holdsport is configured, call `holdsport_overview`. Mark evenings with late training or school events for 20-minute meals.
2. **Pull weekly offers**: Call `tilbud_search` and `rema_search` for proteins, vegetables, and staples on offer this week.
3. **Price on Nemlig.com (when configured)**: Preview `nemlig_login` and ask before confirming any login (baskets may merge). Once connected, call `nemlig_search` (respecting `organicOnly` filter if asked) to price the consolidated shopping list.
4. **Preview before any write**: Present the day-by-day dinner plan, shopping list, and estimated total. **Never** call `nemlig_add` until the user explicitly approves the list.
