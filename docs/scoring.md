# Scoring method (rule version `heat-v1`)

Everything here is deterministic: the same inputs always give the same scores, so "why was this zone flagged?" always has the same answer. Code: `src/intelligence.mjs`. Inputs: `fixtures/scenario.json`.

## Inputs

| Input | Source in the PoC | Real deployment |
|---|---|---|
| Temperature, humidity, wind, radiation at 14:00 | Open-Meteo historical archive for 2025-08-05 (a real Tokyo heat day), fixture fallback if offline | Wellbian Labs 50 m / 10 min grid, signed at source |
| Built-up and green ratio, population, elderly share, cooling centres | Synthetic per-mesh fixture | Municipal GIS + census |
| Field reports (shelters, NGOs, municipality, public posts) | 9 synthetic reports | Shelter/NGO feeds, opt-in posts |
| Power / comms outage | Synthetic flags | Utility + carrier outage feeds |

The archive grid is ~10 km, so the three meshes are placed far apart (Adachi, Koto, Nerima) to get distinct readings. A 50 m grid would let the same rules run street by street.

## Report classifier

Each report is tagged with need categories (water, cooling, medical, power, capacity) or `relief` (supply is fine) using word-boundary keyword rules, and near-duplicates in the same mesh (token Jaccard >= 0.7) are dropped. Source weights: municipality 1.0, shelter 0.9, NGO 0.85, public post 0.5.

The classifier is the slot where an LLM would go. Only its structured output (categories, duplicate flag) feeds the scores; free-form model text never does.

## Scores (0-100)

**Hazard**: how dangerous the environment is.

```
WBGT  = 0.567 T + 0.393 e + 3.94          (BoM shade approximation, e = vapour pressure from T and RH)
heat  = clamp((WBGT - 28) / (37 - 28) * 100)
uhi   = clamp((builtUp - green) * 100)     (urban heat island exposure)
wind  = clamp((windSpeed - 10) * 2, 0, 15) (relief from wind)
hazard = clamp(0.65 heat + 0.35 uhi - wind + 10 if power outage)
```

**Humanitarian need**: who is exposed and what reports say they lack.

```
exposure = 0.6 * elderly% + 15 if <=1 cooling centre (+8 if 2)
signals  = sum over non-duplicate reports: weight * 8 * #need categories,  or  -10 * weight for a 'relief' report
need     = clamp(exposure + signals + 15 if power outage)
```

**Evidence confidence**: how much we know, shown separately.

```
confidence = clamp(20 + 12 * reports + 8 * fresh(<=60 min) + 6 * distinct sources - 25 if comms outage)
```

**Information gap** = comms outage or no fresh report. Such a mesh is routed to PaperClaim, and confidence is never used to cut its aid.

## Allocation

Meshes with hazard >= 50 are flagged. Each gets a share of the donor pool proportional to `hazard/100 * need/100 * population`, and a mesh with an information gap gets at least a 15 % floor (silence after a disaster is not evidence of safety). Shares are renormalised to 100 %.

## Donor rules (fixed into each escrow)

| Donor | Rule | Amount | Required credentials |
|---|---|---|---|
| National Fund (donorA) | resident of a flagged mesh | 5 RLUSD + 2 RLUSD per extra day while hazard >= 50 | RM_ELIGIBLE_HEATWAVE |
| International Fund (donorB) | hazard >= 80 and vulnerable household | 3 RLUSD | RM_ELIGIBLE_HEATWAVE + RM_VULNERABLE_HOUSEHOLD |

Result on the 2025-08-05 replay: MESH-A hazard 87 / need 78 / confidence 100 (base + top-up); MESH-B 61 / 7 / 92 (base only); MESH-C 96 / 71 / 13 (information gap, routed to PaperClaim). Amounts are demo-scale.
