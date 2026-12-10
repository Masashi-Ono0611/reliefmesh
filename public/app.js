const $ = (s) => document.querySelector(s)
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '')
const link = (url, text) => (url ? `<a href="${url}" target="_blank" rel="noopener">${esc(text)}</a>` : '')
const fmtLeft = (s) => (s <= 0 ? 'expired' : s > 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s > 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m ${s % 60}s`)
const bar = (v, cls) => `<div class="bar ${cls}"><span style="width:${v}%"></span><b>${v}</b></div>`
let S = null
let busy = false

function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = bad ? 'show bad' : 'show'
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ''), 4000)
}

async function act(path, body) {
  if (busy) return
  busy = true; document.body.classList.add('busy')
  try {
    const r = await fetch(`/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
    const j = await r.json()
    if (!r.ok || j.ok === false) toast(j.error || j.reason || 'denied', true)
    else toast('done')
  } catch (e) { toast(e.message, true) }
  busy = false; document.body.classList.remove('busy')
  await refresh()
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]')
  if (!b) return
  if (b.dataset.act === 'reset' && !b.dataset.armed) { // two-step instead of a blocking confirm() dialog
    b.dataset.armed = '1'; b.textContent = 'Click again to reset'
    setTimeout(() => { delete b.dataset.armed; b.textContent = 'Reset demo' }, 4000)
    return
  }
  act(b.dataset.act)
})
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-elig]'); if (b) act(`eligibility/${b.dataset.elig}`)
  const c = e.target.closest('[data-claim]'); if (c) act('claim', { key: c.dataset.claim, mockId: c.dataset.mock })
})

function render() {
  const a = S.assessment
  $('#event').innerHTML = `<b>${esc(S.event.name)}</b><span>Day ${S.day} · rules ${esc(S.ruleVersion)}${a ? ` · weather: ${esc(a.weatherSource)}` : ''}</span>`

  // 1 meshes
  $('#meshes').innerHTML = a ? a.scores.map((m) => `
    <div class="card mesh ${m.hazard >= 80 ? 'hot' : m.hazard >= 50 ? 'warm' : ''}">
      <div class="card-head"><b>${m.meshId}</b><span>${esc(m.name)}</span></div>
      <div class="kv"><span>${m.weather.temperature_2m}°C · RH ${m.weather.relative_humidity_2m}% · WBGT≈${m.wbgt}</span></div>
      <label>Hazard</label>${bar(m.hazard, 'hz')}
      <label>Humanitarian need</label>${bar(m.need, 'nd')}
      <label>Evidence confidence</label>${bar(m.confidence, 'cf')}
      <div class="route ${m.infoGap ? 'paper' : ''}">${m.infoGap ? '⚠ information gap → ' : ''}${esc(m.route)}</div>
      <div class="fine">${m.reports} reports, ${m.duplicatesRemoved} duplicate removed · pop. ${m.population}</div>
    </div>`).join('') : '<p class="empty">No assessment yet.</p>'
  $('#reports').innerHTML = a ? `<table class="tbl small"><tr><th>Mesh</th><th>Source</th><th>Report</th><th>Categories</th></tr>${a.classified.map((r) => `<tr class="${r.duplicateOf ? 'dim' : ''}"><td>${r.mesh}</td><td>${r.source}</td><td>${esc(r.text)}</td><td>${r.duplicateOf ? `duplicate of ${r.duplicateOf}` : r.categories.join(', ')}</td></tr>`).join('')}</table>` : ''

  // 2 donors + allocation
  $('#donors').innerHTML = Object.entries(S.donors).map(([id, d]) => `
    <div class="card donor"><div class="card-head"><b>${esc(d.name)}</b><span>${id}</span></div>
      <div class="big">${d.rlusd.toFixed(2)} <small>RLUSD available</small></div>
      <div class="fine">Rule: ${esc(d.when)} · ${d.amount} RLUSD${d.dailyAmount ? ` + ${d.dailyAmount}/day` : ''}</div>
      <div class="fine">Requires: ${d.requiredCredentials.join(' + ')}</div>
      <div class="fine">${link(d.url, short(d.address))}</div></div>`).join('')
  $('#alloc').innerHTML = a ? `<div class="alloc"><span>Allocation of ${a.pool.toFixed(2)} RLUSD pool (hazard × need × population, info-gap floor ${a.allocation.floorForInfoGap * 100}%):</span>${a.allocation.shares.map((s) => `<span class="pill">${s.meshId} ${(s.share * 100).toFixed(0)}% · ${s.budget} RLUSD</span>`).join('')}</div>` : ''

  // 3 residents
  $('#residents').innerHTML = `<tr><th>Mock ID</th><th>Mesh</th><th>Profile</th><th>Credentials (on ledger)</th><th>RLUSD</th><th></th></tr>` +
    S.residents.map((r) => `<tr><td><b>${r.mockId}</b><div class="fine">${link(r.url, short(r.address))}</div></td><td>${r.mesh}</td>
      <td>${r.age} y · ${r.vulnerable ? 'vulnerable' : 'standard'} · ${r.connected ? '📱 connected' : '📄 no phone'}</td>
      <td>${r.address ? `<span class="tag ${r.credentials.eligible ? 'ok' : ''}">ELIGIBLE</span><span class="tag ${r.credentials.vulnerable ? 'ok' : ''}">VULNERABLE</span>` : '<span class="fine">no wallet</span>'}</td>
      <td>${r.address ? r.rlusd.toFixed(2) : '—'}</td>
      <td><button class="small" data-elig="${r.mockId}">Verify ID</button></td></tr>`).join('')

  // 4 escrows
  const live = S.escrows.filter((e) => e.status !== 'failed').sort((x, y) => (y.seq ?? 0) - (x.seq ?? 0))
  const res = Object.fromEntries(S.residents.map((r) => [r.address, r]))
  $('#escrows').innerHTML = live.length ? `<tr><th>Donor</th><th>Resident</th><th>Amount</th><th>Rule</th><th>Status</th><th>Deadline</th><th>Ledger</th><th></th></tr>` +
    live.map((e) => {
      const r = res[e.beneficiary]
      const left = e.cancelAfter - S.ledgerCloseTime
      const canClaim = e.status === 'locked' && r?.connected
      return `<tr class="st-${e.status}"><td>${esc(e.donorName ?? e.donorId)}</td><td>${esc(e.beneficiaryRef)}</td><td>${e.amount} RLUSD</td>
        <td class="fine">${esc(e.ruleVersion)}</td><td><span class="status ${e.status}">${e.status}</span></td>
        <td>${e.status === 'locked' ? `<span class="${left < 300 ? 'urgent' : ''}">${fmtLeft(left)}</span>` : ''}</td>
        <td class="fine">${link(e.createUrl, 'create')} ${link(e.finishUrl, 'finish')} ${link(e.cancelUrl, 'cancel')}</td>
        <td>${canClaim ? `<button class="small" data-claim="${e.key}" data-mock="${r.mockId}">Claim</button>` : ''}</td></tr>`
    }).join('') : '<tr><td class="empty">No escrows yet.</td></tr>'

  // 5 vouchers
  const vs = Object.values(S.vouchers)
  $('#vouchers').innerHTML = vs.length ? vs.map((v) => `<div class="card voucher-card ${v.status}"><div class="card-head"><b>${v.claimId}</b><span>${v.mockId} · ${v.mesh}</span></div>
      <div class="fine">Status: <b>${v.status}</b>${v.redeemedAt ? ` at ${new Date(v.redeemedAt).toLocaleTimeString()}` : ''}</div>
      <a class="btn small ghost" href="/voucher/${v.claimId}" target="_blank">Print voucher</a></div>`).join('') : '<p class="empty">Vouchers are issued when aid is locked for residents without a phone.</p>'

  // 6 reverted
  const rev = live.filter((e) => e.status === 'reverted' || e.status === 'gone')
  $('#reverted').innerHTML = rev.length ? rev.map((e) => `<div class="rev">↩ ${e.amount} RLUSD back to <b>${esc(e.donorName)}</b> from unclaimed escrow for ${esc(e.beneficiaryRef)} ${link(e.cancelUrl, 'EscrowCancel ↗')}</div>`).join('') : '<p class="empty">Nothing has expired yet.</p>'

  // 7 activity
  $('#activity').innerHTML = S.activity.map((x) => `<li class="k-${x.kind}"><time>${new Date(x.at).toLocaleTimeString()}</time><span>${esc(x.text)}</span>${x.url ? link(x.url, 'tx ↗') : ''}</li>`).join('')
}

async function refresh() {
  try { const r = await fetch('/api/state'); S = await r.json(); if (S.error) throw new Error(S.error); render() } catch (e) { toast(`state: ${e.message}`, true) }
}
refresh()
setInterval(() => { if (!busy) refresh() }, 4000)
