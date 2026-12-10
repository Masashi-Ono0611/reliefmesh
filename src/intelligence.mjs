// Disaster Intelligence + Geographic Allocation.
// Deterministic and documented on purpose: judges must be able to ask "why was this zone flagged?"
// and get the same answer every time. See docs/scoring.md.
import fs from 'node:fs'

export const SCENARIO = JSON.parse(fs.readFileSync(new URL('../fixtures/scenario.json', import.meta.url)))
export const RULE_VERSION = 'heat-v1'

// ---------- weather (real data replay, fixture fallback) ----------
export async function fetchWeather({ timeoutMs = 8000 } = {}) {
  const { meshes, event } = SCENARIO
  const url =
    'https://archive-api.open-meteo.com/v1/archive?' +
    new URLSearchParams({
      latitude: meshes.map((m) => m.lat).join(','),
      longitude: meshes.map((m) => m.lon).join(','),
      start_date: event.date,
      end_date: event.date,
      hourly: 'temperature_2m,relative_humidity_2m,wind_speed_10m,shortwave_radiation',
      timezone: 'Asia/Tokyo',
    })
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body = await res.json()
    const list = Array.isArray(body) ? body : [body]
    const out = {}
    list.forEach((x, i) => {
      const h = x.hourly
      const idx = h.time.indexOf(`${event.date}T${event.hour}`)
      out[meshes[i].id] = Object.fromEntries(Object.keys(h).filter((k) => k !== 'time').map((k) => [k, h[k][idx]]))
    })
    return { source: 'open-meteo-archive', fetchedAt: new Date().toISOString(), byMesh: out }
  } catch (e) {
    return { source: `fixture (open-meteo unavailable: ${e.message})`, fetchedAt: new Date().toISOString(), byMesh: SCENARIO.weatherFallback }
  }
}

// Simplified WBGT (Australian Bureau of Meteorology approximation, shade, from T and RH).
export function wbgt(tempC, rh) {
  const e = (rh / 100) * 6.105 * Math.exp((17.27 * tempC) / (237.7 + tempC))
  return 0.567 * tempC + 0.393 * e + 3.94
}
const clamp = (x, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x))

// ---------- field-report classifier ----------
// PoC: keyword classifier + near-duplicate detection. The interface is the same an LLM classifier would fill
// (categories per report, duplicate flags); the scoring below never depends on free-form model output.
const CATEGORIES = {
  water: [/\bwater\b/, /\bthirst/, /\bdehydrat/],
  cooling: [/\bac\b/, /\bair con/, /\bcooling\b/, /\bheat\b/, /\bhot\b/],
  medical: [/\bmedical\b/, /\bambulance\b/, /\bheatstroke\b/, /\bsymptoms?\b/],
  power: [/\boutage\b/, /\bnot charging\b/, /\bblackout\b/],
  capacity: [/\bfull\b/, /\bwaiting outside\b/, /\bcrowded\b/, /\bcannot go out\b/],
  relief: [/\bspare capacity\b/, /\bok\b/, /\bhelps\b/, /\bshops open\b/],
}
const norm = (t) => t.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const tokens = (t) => new Set(norm(t).split(' ').filter((w) => w.length > 2))
const jaccard = (a, b) => { const i = [...a].filter((x) => b.has(x)).length; return i / (a.size + b.size - i || 1) }
const SOURCE_WEIGHT = { municipality: 1.0, shelter: 0.9, ngo: 0.85, 'public-post': 0.5 }

export function classifyReports(reports) {
  const seen = []
  return reports.map((r) => {
    const text = ` ${norm(r.text)} `
    const cats = Object.entries(CATEGORIES).filter(([, kws]) => kws.some((k) => k.test(text))).map(([c]) => c)
    const tk = tokens(r.text)
    const dup = seen.find((s) => s.mesh === r.mesh && jaccard(s.tk, tk) >= 0.7)
    seen.push({ id: r.id, mesh: r.mesh, tk })
    return { ...r, categories: cats, duplicateOf: dup?.id ?? null, weight: SOURCE_WEIGHT[r.source] ?? 0.5 }
  })
}

// ---------- scores ----------
export function scoreMeshes(weather, classified) {
  return SCENARIO.meshes.map((m) => {
    const w = weather.byMesh[m.id]
    const infra = SCENARIO.infrastructure[m.id]
    const reports = classified.filter((r) => r.mesh === m.id && !r.duplicateOf)

    // Hazard: heat stress (WBGT) + urban heat island exposure
    const g = wbgt(w.temperature_2m, w.relative_humidity_2m)
    const heat = clamp(((g - 28) / (37 - 28)) * 100)
    const uhi = clamp((m.builtUpRatio - m.greenRatio) * 100)
    const windRelief = clamp((w.wind_speed_10m - 10) * 2, 0, 15)
    const hazard = Math.round(clamp(0.65 * heat + 0.35 * uhi - windRelief + (infra.powerOutage ? 10 : 0)))

    // Need: who is exposed + what reports say they lack
    const needSignals = reports.reduce((s, r) => {
      // a report that says supply is fine lowers need instead of adding to it
      if (r.categories.includes('relief')) return s - r.weight * 10
      return s + r.weight * r.categories.length * 8
    }, 0)
    const exposure = m.elderlyShare * 100 * 0.6 + (m.coolingCenters <= 1 ? 15 : m.coolingCenters <= 2 ? 8 : 0)
    const need = Math.round(clamp(exposure + needSignals + (infra.powerOutage ? 15 : 0)))

    // Evidence confidence: how much we know, how fresh, how reliable. Shown separately, never used to cut aid.
    const fresh = reports.filter((r) => r.minutesAgo <= 60).length
    const sourceMix = new Set(reports.map((r) => r.source)).size
    const confidence = Math.round(clamp(20 + reports.length * 12 + fresh * 8 + sourceMix * 6 - (infra.commsOutage ? 25 : 0)))

    // Information gap: comms outage and few fresh reports -> treat as disconnected, route to PaperClaim
    const infoGap = infra.commsOutage || fresh === 0
    return {
      meshId: m.id, name: m.name, population: m.population,
      weather: w, wbgt: Number(g.toFixed(1)),
      hazard, need, confidence, infoGap,
      route: infoGap ? 'PaperClaim (disconnected)' : 'Direct RLUSD (connected)',
      reports: reports.length, duplicatesRemoved: classified.filter((r) => r.mesh === m.id && r.duplicateOf).length,
      components: { heat: Math.round(heat), uhi: Math.round(uhi), windRelief: Math.round(windRelief), exposure: Math.round(exposure), needSignals: Math.round(needSignals) },
    }
  })
}

// ---------- allocation ----------
// Budget share ~ hazard x need x affected people. Low confidence does NOT lower the share: a mesh we cannot see
// gets at least an equal floor, because silence after a disaster is not evidence of safety.
export function allocate(scores, poolTotal) {
  const flagged = scores.filter((s) => s.hazard >= 50)
  const weightOf = (s) => (s.hazard / 100) * (s.need / 100) * s.population
  const floor = 0.15
  const raw = flagged.map((s) => ({ s, w: weightOf(s) }))
  const sumW = raw.reduce((a, b) => a + b.w, 0) || 1
  let shares = raw.map(({ s, w }) => ({ meshId: s.meshId, share: Math.max(w / sumW, s.infoGap ? floor : 0) }))
  const sumS = shares.reduce((a, b) => a + b.share, 0) || 1
  shares = shares.map((x) => ({ ...x, share: x.share / sumS, budget: Number(((x.share / sumS) * poolTotal).toFixed(2)) }))
  return { ruleVersion: RULE_VERSION, flagThreshold: 50, floorForInfoGap: floor, shares }
}

// Donor rules, evaluated per beneficiary. The ledger enforces the credential part at release time
// (authorization service), the amounts and deadlines are fixed into each escrow at creation.
export const DONOR_PROGRAMS = {
  donorA: { name: 'National Fund', rule: 'base', amount: 5, dailyAmount: 2, requiredCredentials: ['RM_ELIGIBLE_HEATWAVE'], when: 'resident of a flagged mesh (hazard >= 50)' },
  donorB: { name: 'International Fund', rule: 'topup', amount: 3, requiredCredentials: ['RM_ELIGIBLE_HEATWAVE', 'RM_VULNERABLE_HOUSEHOLD'], when: 'hazard >= 80 and household is vulnerable' },
}

export function entitlements(resident, meshScore) {
  if (!meshScore || meshScore.hazard < 50) return []
  const out = [{ donor: 'donorA', ...DONOR_PROGRAMS.donorA }]
  if (meshScore.hazard >= 80 && resident.vulnerable) out.push({ donor: 'donorB', ...DONOR_PROGRAMS.donorB })
  return out
}
