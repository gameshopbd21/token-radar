// Ghost Token Radar dashboard — pricing launches that haven't happened.
// Static and offline: all data arrives as
// window.RADAR from ../data.js, written by main.ts from the sealed snapshot.
// State lives in the URL hash (#p=<slug>&cat=<category>&seg=<segment>&q=<text>)
// so a view can be linked, bookmarked — and screenshotted exactly as linked.
'use strict';

const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function money(usd) {
  if (usd >= 1e9) return '$' + (usd / 1e9).toFixed(2) + 'B';
  if (usd >= 1e6) return '$' + (usd / 1e6).toFixed(1) + 'M';
  if (usd >= 1e3) return '$' + Math.round(usd / 1e3) + 'K';
  return '$' + Math.round(usd);
}
const pct = (x) => (x === null ? '—' : (x > 0 ? '+' : '') + x.toFixed(1) + '%');
const ageText = (d) => (d === null ? 'age unknown'
  : d >= 365 ? (d / 365).toFixed(1).replace(/\.0$/, '') + ' yrs, no token'
  : d + ' days, no token');

const state = { seg: 'all', q: '', cat: '', chain: '', sort: 'rank', slug: null };

function readHash() {
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (h.get('seg')) state.seg = h.get('seg');
  if (h.get('q')) state.q = h.get('q');
  if (h.get('cat')) state.cat = h.get('cat');
  if (h.get('chain')) state.chain = h.get('chain');
  if (h.get('sort')) state.sort = h.get('sort');
  if (h.get('p')) state.slug = h.get('p');
  if (h.get('focus')) state.focus = h.get('focus');
}
function writeHash() {
  const h = new URLSearchParams();
  if (state.seg !== 'all') h.set('seg', state.seg);
  if (state.q) h.set('q', state.q);
  if (state.cat) h.set('cat', state.cat);
  if (state.chain) h.set('chain', state.chain);
  if (state.sort !== 'rank') h.set('sort', state.sort);
  if (state.slug) h.set('p', state.slug);
  history.replaceState(null, '', h.toString() ? '#' + h.toString() : location.pathname);
}

// ------------------------------------------------------------------- header
function renderHeader() {
  const u = R.universe;
  $('meta').innerHTML =
    '<span class="live"></span><b>Sealed snapshot</b> · ' + esc(R.as_of) + '<br>' +
    esc(R.source.replace(/^DefiLlama \S+, /, 'DefiLlama · ')) + '<br>' +
    'Watchlist floor ' + money(R.floor_usd) + ' TVL';
  const top = R.rows[0];
  const early = R.rows.filter((r) => !r.watchlist).length;
  const kpis = [
    [u.protocols, 'protocols in snapshot', ''],
    [u.tokenized, 'already record a token — peers only', ''],
    [R.rows.length, 'pre-token protocols ranked', 'hot'],
    [u.watchlist + ' / ' + u.watchlist, 'watchlist covered', ''],
    [money(top.implied_value_usd), 'top implied · ' + top.name, 'hot'],
  ];
  $('kpis').innerHTML = kpis.map(([v, k, cls]) =>
    '<div class="kpi ' + cls + '"><div class="v">' + esc(v) + '</div><div class="k">' + esc(k) + '</div></div>').join('')
    .replace('pre-token protocols ranked', 'pre-token ranked · ' + early + ' beyond watchlist');
  $('mults').innerHTML = R.category_multiples.map((m) =>
    '<span class="mult">' + esc(m.category) + ' <b>' + m.multiple.toFixed(2) + '×</b> · ' +
    m.peers + (m.peers === 1 ? ' peer' : ' peers') + ', raw median ' + m.median.toFixed(2) + '×</span>').join('') +
    '<span class="mult">Global median <b>' + R.global_multiple.toFixed(2) + '×</b> · ' + u.peer_count + ' tokenized peers</span>';
}

// ------------------------------------------------------------------ controls
function fillSelect(id, label, values) {
  $(id).innerHTML = '<option value="">' + label + '</option>' +
    values.map((v) => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('');
}
function renderControls() {
  const cats = [...new Set(R.rows.map((r) => r.category))].sort();
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  fillSelect('cat', 'All categories', cats);
  fillSelect('chain', 'All chains', chains);
  $('q').value = state.q;
  $('cat').value = state.cat;
  $('chain').value = state.chain;
  $('sort').value = state.sort;
  document.querySelectorAll('[data-seg]').forEach((b) =>
    b.classList.toggle('on', b.dataset.seg === state.seg));
}

function filtered() {
  const q = state.q.trim().toLowerCase();
  let rows = R.rows.filter((r) => {
    if (state.seg === 'watchlist' && !r.watchlist) return false;
    if (state.seg === 'early' && r.watchlist) return false;
    if (state.cat && r.category !== state.cat) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (q && !(r.name + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().includes(q)) return false;
    return true;
  });
  const by = {
    rank: (a, b) => a.rank - b.rank,
    score: (a, b) => b.score - a.score || a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -999) - (a.change_7d ?? -999),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
    name: (a, b) => a.name.localeCompare(b.name),
  };
  return rows.sort(by[state.sort] || by.rank);
}

// --------------------------------------------------------------------- board
function renderBoard() {
  const rows = filtered();
  const maxValue = Math.max(...R.rows.map((r) => r.implied_value_usd));
  const segLabel = { all: 'The Ghost Board — every eligible pre-token protocol',
    watchlist: 'Ghost Watchlist — $50M+ TVL, no token recorded',
    early: 'Early Ghosts — below the $50M floor' }[state.seg];
  $('boardTitle').textContent = segLabel;
  $('boardCount').textContent = rows.length + ' of ' + R.rows.length + ' shown' +
    (state.cat ? ' · ' + state.cat : '') + (state.chain ? ' · on ' + state.chain : '');
  $('empty').hidden = rows.length > 0;
  $('rows').innerHTML = rows.map((r) => {
    const bar = Math.max(2, Math.round(100 * Math.log10(r.implied_value_usd) / Math.log10(maxValue)));
    const g = r.change_7d === null ? 'flat' : r.change_7d > 0.05 ? 'up' : r.change_7d < -0.05 ? 'down' : 'flat';
    return '<tr data-slug="' + esc(r.slug) + '" class="' + (r.rank <= 3 ? 'top3 ' : '') +
      (r.slug === state.slug ? 'sel' : '') + '" tabindex="0" aria-label="Rank ' + r.rank + ', ' + esc(r.name) + '">' +
      '<td class="num rank">#' + r.rank + '</td>' +
      '<td><span class="pname">' + esc(r.name) + '</span>' +
      (r.watchlist ? '<span class="tag watch">WATCHLIST</span>' : '<span class="tag early">EARLY</span>') +
      '<div class="pmeta">' + esc(r.category) + ' · ' + esc(r.chains.slice(0, 3).join(', ')) +
      (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + ' · ' + ageText(r.age_days) + '</div></td>' +
      '<td class="num"><span class="value">' + money(r.implied_value_usd) + '</span>' +
      '<div class="vbar"><i style="width:' + bar + '%"></i></div></td>' +
      '<td class="num tvl">' + money(r.tvl_usd) + '</td>' +
      '<td class="num ' + g + '">' + pct(r.change_7d) + '</td>' +
      '<td class="num"><span class="score' + (r.score >= 70 ? ' hi' : '') + '">' + r.score + '</span></td>' +
      '<td class="chev">›</td></tr>';
  }).join('');
  document.querySelectorAll('#rows tr').forEach((tr) => {
    const open = () => { state.slug = tr.dataset.slug; writeHash(); renderBoard(); renderDetail(); };
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  });
}

// -------------------------------------------------------------------- detail
function factorRow(name, value, note, scale) {
  const width = Math.round(100 * Math.min(1, value / scale));
  return '<div class="factor"><span class="fname">' + name + '</span>' +
    '<span class="fbar"><i style="width:' + width + '%"></i></span>' +
    '<span class="fval">' + value.toFixed(2) + '×<small>' + esc(note) + '</small></span></div>';
}

function renderDetail() {
  const r = R.rows.find((x) => x.slug === state.slug) || R.rows[0];
  state.slug = r.slug;
  const f = r.factors;
  const bandSpan = r.band_high_usd - r.band_low_usd;
  const bandLeft = Math.round(100 * (r.band_low_usd / r.band_high_usd));
  const peerNote = r.peer_count > 0
    ? 'Priced from ' + r.peer_count + ' tokenized ' + r.category + ' peer' + (r.peer_count === 1 ? '' : 's') +
      ' (raw median ' + r.peer_median_raw.toFixed(2) + '× mcap/TVL), log-shrunk toward the ' +
      R.global_multiple.toFixed(2) + '× global median.'
    : 'No tokenized ' + r.category + ' peer in the snapshot, so the ' + R.global_multiple.toFixed(2) +
      '× global median prices it — hence the wide band.';
  $('detail').innerHTML =
    '<div class="d-kicker">Rank #' + r.rank + ' · ghost score ' + r.score + '/100' +
    (r.watchlist ? ' · watchlist' : ' · early, below floor') + '</div>' +
    '<h2>' + esc(r.name) + '</h2>' +
    '<p class="d-sub">' + esc(r.category) + ' · ' + money(r.tvl_usd) + ' TVL · ' + pct(r.change_7d) +
    ' in 7 days · ' + ageText(r.age_days) + (r.listed_at ? ' (tracked since ' + r.listed_at + ')' : '') +
    ' · records no token</p>' +
    '<div class="d-value"><span class="big">' + money(r.implied_value_usd) + '</span>' +
    '<span class="band">implied value if a token launched on today\'s record<br>band ' +
    money(r.band_low_usd) + ' – ' + money(r.band_high_usd) + '</span></div>' +
    '<div class="bandbar"><i style="left:' + bandLeft + '%;width:' + (100 - bandLeft) + '%"></i></div>' +
    '<div class="bandlabels"><span>' + money(r.band_low_usd) + '</span><span>uncertainty band</span><span>' +
    money(r.band_high_usd) + '</span></div>' +
    '<h3>How the number is built</h3><div class="factors">' +
    factorRow('TVL base', 1, money(r.tvl_usd), 1) +
    factorRow('Peer multiple', r.peer_multiple, r.peer_count + ' peers', 1) +
    factorRow('Saturation', f.saturation, 'size discount', 1.3) +
    factorRow('7-day growth', f.growth, pct(r.change_7d), 1.45) +
    factorRow('Maturity', f.maturity, ageText(r.age_days), 1) +
    factorRow('Chain breadth', f.breadth, r.chains.length + ' chains', 1.12) +
    '</div><p class="peer-note">' + esc(peerNote) + '</p>' +
    '<h3>Chains</h3><div class="chips">' +
    r.chains.map((c) => '<span class="chip">' + esc(c) + '</span>').join('') + '</div>' +
    '<h3>Why this ghost glows</h3><ul class="notes signals">' +
    r.signals.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ul>' +
    '<h3>Watch-outs</h3><ul class="notes risks">' +
    r.risks.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ul>' +
    '<h3>Farm plan — ' + r.farm_steps.length + ' steps</h3><ol class="farm">' +
    r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
    '<button type="button" class="copy" id="copyPlan">Copy this farm plan</button>';
  $('copyPlan').addEventListener('click', async (e) => {
    const text = r.name + ' — farm plan (implied ' + money(r.implied_value_usd) + ', rank #' + r.rank + ')\n' +
      r.farm_steps.map((s, i) => (i + 1) + '. ' + s).join('\n');
    try { await navigator.clipboard.writeText(text); e.target.textContent = 'Copied ✓'; }
    catch { e.target.textContent = 'Copy blocked by the browser — select the steps above'; }
    setTimeout(() => { e.target.textContent = 'Copy this farm plan'; }, 2200);
  });
  // Deep link: #p=<slug>&focus=farm lands on the farm plan, not the header.
  if (state.focus === 'farm') {
    const panel = $('detail');
    const plan = panel.querySelector('ol.farm');
    if (plan) panel.scrollTop = Math.max(0, plan.offsetTop - 120);
  }
  void bandSpan;
}

// ---------------------------------------------------------------------- wire
function reset() {
  Object.assign(state, { seg: 'all', q: '', cat: '', chain: '', sort: 'rank' });
  writeHash(); renderControls(); renderBoard();
}
document.querySelectorAll('[data-seg]').forEach((b) => b.addEventListener('click', () => {
  state.seg = b.dataset.seg; writeHash(); renderControls(); renderBoard();
}));
$('q').addEventListener('input', (e) => { state.q = e.target.value; writeHash(); renderBoard(); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; writeHash(); renderBoard(); });
$('chain').addEventListener('change', (e) => { state.chain = e.target.value; writeHash(); renderBoard(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; writeHash(); renderBoard(); });
$('reset').addEventListener('click', reset);
$('emptyReset').addEventListener('click', reset);

readHash();
if (!state.slug || !R.rows.some((r) => r.slug === state.slug)) state.slug = R.rows[0].slug;
renderHeader();
renderControls();
renderBoard();
renderDetail();
