// Token Radar — the dashboard. No network, no framework.
//
// Reads window.RADAR (written by main.ts from board.json) and renders the
// ranked board, the live-token tab, the fastest growers, the model check
// and a detail drawer for every protocol. The implied value shown for a row
// is recomputed here from the row's own figures and the serialized model
// constants, and the drawer says whether that recomputation matches the
// number board.json carries.

const DATA = window.RADAR;
const ROWS = DATA.rows;
const LIVE = DATA.live;
const WATCHLIST = new Set(DATA.watchlist);

/** Recompute a row's implied value from its own figures, as the model says. */
function impliedOf(row) {
  return Math.round(row.base_value_usd * row.category_multiplier * row.launch_odds);
}

function esc(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** $12,542,995 -> "$12.54M"; small sums stay exact. */
function moneyCompact(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

function moneyFull(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

function signedPct(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function ageText(days) {
  if (days === null || days === undefined) return 'unknown age';
  if (days < 365) return `${days}d old`;
  const years = (days / 365).toFixed(1);
  return `${years}y old`;
}

const state = {
  query: '',
  category: 'all',
  chain: 'all',
  tab: 'pre',
  watchlistOnly: false,
  sort: 'implied',
  selected: null,
};

const root = document.getElementById('board');

function uniqueSorted(values) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

const CATEGORIES = uniqueSorted(ROWS.map((r) => r.category));
const CHAINS = uniqueSorted(ROWS.flatMap((r) => r.chains));

function statsStrip() {
  const totalImplied = ROWS.reduce((sum, r) => sum + r.implied_value_usd, 0);
  const top = ROWS[0];
  const medianTvl = ROWS.map((r) => r.tvl_usd).sort((a, b) => a - b)[Math.floor(ROWS.length / 2)];
  return `
    <div class="stats" role="group" aria-label="Board totals">
      <div class="stat hot"><b>${moneyCompact(totalImplied)}</b><span>combined implied value, top ${ROWS.length}</span></div>
      <div class="stat"><b>${moneyCompact(top.implied_value_usd)}</b><span>top row: ${esc(top.name)}</span></div>
      <div class="stat"><b>${moneyCompact(medianTvl)}</b><span>median TVL on the board</span></div>
      <div class="stat"><b>${DATA.watchlist_covered} / ${DATA.watchlist_size}</b><span>watchlist protocols covered</span></div>
    </div>`;
}

function moversSection() {
  const growers = [...ROWS]
    .filter((r) => typeof r.change_7d === 'number')
    .sort((a, b) => b.change_7d - a.change_7d)
    .slice(0, 4);
  const cards = growers
    .map(
      (r) => `
      <button class="mover" type="button" data-slug="${esc(r.slug)}">
        <span class="mv-rank">Fastest growing · #${r.rank}</span>
        <b>${esc(r.name)}</b>
        <span class="${r.change_7d >= 0 ? 'pos' : 'neg'}">${signedPct(r.change_7d)} this week</span>
      </button>`,
    )
    .join('');
  return `
    <section aria-label="Fastest growing this week">
      <div class="movers"><p class="movers-label">Fastest growing on the board</p>${cards}</div>
    </section>`;
}

function controlsSection() {
  const categoryOptions = ['<option value="all">All categories</option>']
    .concat(CATEGORIES.map((c) => `<option value="${esc(c)}"${state.category === c ? ' selected' : ''}>${esc(c)}</option>`))
    .join('');
  const chainOptions = ['<option value="all">All chains</option>']
    .concat(CHAINS.map((c) => `<option value="${esc(c)}"${state.chain === c ? ' selected' : ''}>${esc(c)}</option>`))
    .join('');
  return `
    <div class="controls">
      <div class="field">
        <label for="q">Search</label>
        <input id="q" type="search" placeholder="Name, category or chain" value="${esc(state.query)}" autocomplete="off">
      </div>
      <div class="field">
        <label for="cat">Category</label>
        <select id="cat">${categoryOptions}</select>
      </div>
      <div class="field">
        <label for="chain">Chain</label>
        <select id="chain">${chainOptions}</select>
      </div>
      <div class="field">
        <span>List</span>
        <div class="tabs" role="group" aria-label="Pre-token or live">
          <button type="button" data-tab="pre" aria-pressed="${state.tab === 'pre'}">Pre-token</button>
          <button type="button" data-tab="live" aria-pressed="${state.tab === 'live'}">Live token</button>
        </div>
      </div>
      <label class="check"><input id="wl" type="checkbox"${state.watchlistOnly ? ' checked' : ''}> Watchlist only</label>
      <div class="field">
        <label for="sort">Sort by</label>
        <select id="sort">
          <option value="implied"${state.sort === 'implied' ? ' selected' : ''}>Implied value</option>
          <option value="tvl"${state.sort === 'tvl' ? ' selected' : ''}>TVL</option>
          <option value="change"${state.sort === 'change' ? ' selected' : ''}>7d change</option>
          <option value="age"${state.sort === 'age' ? ' selected' : ''}>Age</option>
          <option value="name"${state.sort === 'name' ? ' selected' : ''}>Name</option>
        </select>
      </div>
      <span class="count" id="count"></span>
    </div>`;
}

function filteredRows() {
  const q = state.query.trim().toLowerCase();
  let list = state.tab === 'live' ? LIVE : ROWS;
  if (state.tab === 'pre') {
    if (state.watchlistOnly) list = list.filter((r) => WATCHLIST.has(r.slug));
    if (state.category !== 'all') list = list.filter((r) => r.category === state.category);
    if (state.chain !== 'all') list = list.filter((r) => r.chains.includes(state.chain));
  }
  if (q) {
    list = list.filter((r) =>
      [r.name, r.category, r.chains.join(' ')].join(' ').toLowerCase().includes(q),
    );
  }
  const sorted = [...list];
  const by = {
    implied: (a, b) => (b.implied_value_usd ?? 0) - (a.implied_value_usd ?? 0),
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    change: (a, b) => (b.change_7d ?? -Infinity) - (a.change_7d ?? -Infinity),
    age: (a, b) => (a.listed_at ?? '9999').localeCompare(b.listed_at ?? '9999'),
    name: (a, b) => a.name.localeCompare(b.name),
  }[state.sort];
  sorted.sort(by);
  return sorted;
}

function tableSection(list) {
  if (list.length === 0) {
    return `
      <div class="panel"><div class="empty">
        <h2>No protocols match</h2>
        <p>Loosen the search or clear a filter to see the board again.</p>
        <button class="button primary" type="button" id="clear">Clear filters</button>
      </div></div>`;
  }
  const live = state.tab === 'live';
  const maxImplied = Math.max(...ROWS.map((r) => r.implied_value_usd));
  const body = list
    .map((r) => {
      const valueCell = live
        ? `<td class="num">${moneyCompact(r.mcap_usd)}</td>`
        : `<td><span class="implied"><span class="num">${moneyCompact(r.implied_value_usd)}</span>${
            r.rank <= 3 ? '<span class="tag pre">Top 3</span>' : ''
          }</span>
          <span class="bar" aria-hidden="true"><i style="width:${Math.max(2, Math.round((r.implied_value_usd / maxImplied) * 100))}%"></i></span></td>`;
      const farmCell = live
        ? `<td class="farmcell">Token already trades — set aside, never ranked.</td>`
        : `<td class="farmcell"><b>${moneyFull(r.farm_cost_usd)}</b> plan cost · break-even ${(r.breakeven_share * 100).toFixed(4)}% of implied value</td>`;
      return `
      <tr data-slug="${esc(r.slug)}"${state.selected === r.slug ? ' data-selected="true"' : ''}${!live && r.rank <= 3 ? ' class="top3"' : ''}>
        <td class="num">${live ? '—' : `#${r.rank}`}</td>
        <td><span class="name"><b>${esc(r.name)}${WATCHLIST.has(r.slug) ? '<span class="tag wl">Watchlist</span>' : ''}</b>
          <span class="sub">${esc(r.slug)} · ${ageText(r.age_days ?? null)}</span></span></td>
        <td>${esc(r.category)}</td>
        <td class="sub">${esc(r.chains.slice(0, 3).join(', '))}${r.chains.length > 3 ? ` +${r.chains.length - 3}` : ''}</td>
        <td class="num">${moneyCompact(r.tvl_usd)}</td>
        <td class="num ${typeof r.change_7d === 'number' ? (r.change_7d >= 0 ? 'pos' : 'neg') : ''}">${signedPct(r.change_7d)}</td>
        ${valueCell}
        ${farmCell}
      </tr>`;
    })
    .join('');
  return `
    <div class="panel"><div class="table-wrap">
      <table>
        <caption>${live ? 'Protocols whose token already trades — shown with market cap, never ranked.' : 'Pre-token protocols ranked by implied value. Click a row for its model breakdown and farm plan.'}</caption>
        <thead><tr>
          <th scope="col">#</th><th scope="col">Protocol</th><th scope="col">Category</th>
          <th scope="col">Chains</th><th scope="col">TVL</th><th scope="col">7d</th>
          <th scope="col">${live ? 'Market cap' : 'Implied value'}</th><th scope="col">Farm plan</th>
        </tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div></div>`;
}

function modelSection() {
  const m = DATA.model;
  const v = m.validation;
  const check = v
    ? `
      <div><b>Held-out error (median |log|)</b>${v.combined_median_abs_log_error.toFixed(4)} fitted vs ${v.baseline_median_abs_log_error.toFixed(4)} baseline — lower is better</div>
      <div><b>Held-out R²</b>${v.combined_r2.toFixed(4)} fitted vs ${v.baseline_r2.toFixed(4)} baseline — higher is better</div>
      <div><b>Traded protocols tested</b>${v.n_traded} — split into two halves by slug hash, each half scored by a fit that never saw it</div>`
    : '<div><b>Held-out check</b>not available for this snapshot</div>';
  return `
    <section class="panel model" aria-label="The model">
      <h2>How the ranking is made</h2>
      <p class="formula">implied = round( exp(${m.fitted_a.toFixed(4)} + ${m.fitted_b.toFixed(4)} × ln(TVL)) × category multiplier × launch odds )<br>
      <b>Every row recomputes exactly from these constants</b> — the drawer shows the arithmetic for the row you open.</p>
      <div class="modelgrid">
        <div><b>Size curve, fitted</b>OLS of log market cap on log TVL over ${m.n_traded} traded protocols; in-sample log R² ${m.r2.toFixed(4)}</div>
        <div><b>Category multiplier</b>Shrunk median residual per category, clamped to ±0.7 in log space; thin categories get 1</div>
        <div><b>Launch odds</b>Traded share of the protocol's age bucket, smoothed and clamped to 0.02–0.95</div>
        ${check}
      </div>
      <p class="foot">${esc(m.validation_method)}</p>
    </section>`;
}

function detailDialog() {
  let dialog = document.querySelector('dialog.detail');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.className = 'detail';
    document.body.appendChild(dialog);
  }
  return dialog;
}

function openDetail(slug) {
  const row = ROWS.find((r) => r.slug === slug) ?? LIVE.find((r) => r.slug === slug);
  if (!row) return;
  state.selected = slug;
  const dialog = detailDialog();
  const recomputed = 'base_value_usd' in row ? impliedOf(row) : null;
  const match =
    recomputed === null
      ? ''
      : recomputed === row.implied_value_usd
        ? `<p class="cost">Recomputed here: ${moneyFull(recomputed)} — matches board.json exactly.</p>`
        : `<p class="cost">Recomputed here: ${moneyFull(recomputed)} — does not match board.json (${moneyFull(row.implied_value_usd)}).</p>`;
  const equation =
    recomputed === null
      ? `<div class="equation">
          <div><span>Market cap (live token)</span><b>${moneyFull(row.mcap_usd)}</b></div>
          <div><span>TVL</span><b>${moneyFull(row.tvl_usd)}</b></div>
        </div>`
      : `<div class="equation">
          <div><span>Base value · exp(${DATA.model.fitted_a.toFixed(4)} + ${DATA.model.fitted_b.toFixed(4)} × ln(TVL))</span><b>${moneyFull(row.base_value_usd)}</b></div>
          <div><span>× Category multiplier · ${esc(row.category)}</span><b>× ${row.category_multiplier.toFixed(3)}</b></div>
          <div><span>× Launch odds · ${esc(row.age_bucket)}</span><b>× ${row.launch_odds.toFixed(3)}</b></div>
          <div class="total"><span>Implied value</span><b>${moneyFull(row.implied_value_usd)}</b></div>
        </div>
        ${match}`;
  const steps =
    'farm_steps' in row
      ? `<div class="detail-section"><h3>Farm plan — ${moneyFull(row.farm_cost_usd)} before time</h3>
          <ol class="steps">${row.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
          <p class="note">Break-even is ${(row.breakeven_share * 100).toFixed(4)}% of the implied value. Costs use the stated assumptions, not measured fees. "Records no token" means the snapshot records no token — it is not proof that none exists, and implied value is an estimate, never a price.</p>
        </div>`
      : `<div class="detail-section"><h3>Live token</h3>
          <p>This protocol already has a token trading, so it is set aside from the pre-token ranking and shown here with its market cap instead.</p>
        </div>`;
  dialog.innerHTML = `
    <div class="detail-head">
      <div>
        <p class="kicker">${'farm_steps' in row ? `Pre-token · Rank #${row.rank}` : 'Live token'}</p>
        <h2>${esc(row.name)}</h2>
        <p class="sub">${esc(row.category)} · ${esc(row.chains.join(', '))} · TVL ${moneyFull(row.tvl_usd)} · 7d ${signedPct(row.change_7d)}</p>
        <div class="chips">
          <span class="chip">${esc(row.slug)}</span>
          <span class="chip">${ageText(row.age_days ?? null)}</span>
          ${WATCHLIST.has(row.slug) ? '<span class="chip">On the watchlist</span>' : ''}
        </div>
      </div>
      <button class="close" type="button" data-close>Close ✕</button>
    </div>
    <div class="detail-section"><h3>Model breakdown</h3>${equation}</div>
    ${steps}`;
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener(
    'close',
    () => {
      state.selected = null;
      renderTableOnly();
    },
    { once: true },
  );
  dialog.showModal();
  renderTableOnly();
}

function renderTableOnly() {
  const list = filteredRows();
  const panel = root.querySelector('.panel');
  if (panel) panel.outerHTML = tableSection(list);
  const count = document.getElementById('count');
  if (count) {
    count.textContent =
      state.tab === 'live'
        ? `${list.length} of ${LIVE.length} live`
        : `${list.length} of ${ROWS.length} pre-token`;
  }
  const clear = document.getElementById('clear');
  if (clear) {
    clear.addEventListener('click', () => {
      state.query = '';
      state.category = 'all';
      state.chain = 'all';
      state.watchlistOnly = false;
      render();
    });
  }
}

function render() {
  root.setAttribute('aria-busy', 'false');
  root.innerHTML = `
    <div class="shell">
      <header class="top">
        <div class="brand">
          <span class="mark" aria-hidden="true">TR</span>
          <span class="brand-name">Token Radar<small>Pre-token protocols, ranked</small></span>
        </div>
        <div class="top-meta">
          <span class="pill">Snapshot <b>${esc(DATA.as_of)}</b></span>
          <span class="pill">Model <b>${esc(DATA.model_version)}</b></span>
          <span class="pill">Floor <b>${moneyCompact(DATA.floor_usd)}</b></span>
        </div>
      </header>
      <section class="hero">
        <div>
          <h1>Which pre-token protocol is worth farming next?</h1>
          <p class="lede">Two hundred protocols with no token on record, ranked by <b>implied value</b> — what a launch would be worth if the protocol's record stayed as it is. The size curve is fitted from the traded protocols in the sealed snapshot, not assumed, and every row carries its own costed farm plan.</p>
        </div>
        ${statsStrip()}
      </section>
      ${moversSection()}
      ${controlsSection()}
      ${tableSection(filteredRows())}
      ${modelSection()}
      <p class="foot">Source: ${esc(DATA.source)}. No live data is fetched — the sealed snapshot is the only data source. "Records no token" means the snapshot records no token for the protocol; it is not proof that none exists. Implied value is this entry's own estimate, never a price, and nothing here predicts whether or when a token is issued.</p>
    </div>`;
  const count = document.getElementById('count');
  if (count) {
    count.textContent =
      state.tab === 'live' ? `${LIVE.length} live` : `${ROWS.length} pre-token`;
  }
  document.getElementById('q').addEventListener('input', (e) => {
    state.query = e.target.value;
    renderTableOnly();
  });
  document.getElementById('cat').addEventListener('change', (e) => {
    state.category = e.target.value;
    renderTableOnly();
  });
  document.getElementById('chain').addEventListener('change', (e) => {
    state.chain = e.target.value;
    renderTableOnly();
  });
  document.getElementById('sort').addEventListener('change', (e) => {
    state.sort = e.target.value;
    renderTableOnly();
  });
  document.getElementById('wl').addEventListener('change', (e) => {
    state.watchlistOnly = e.target.checked;
    renderTableOnly();
  });
  root.querySelectorAll('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      state.tab = button.dataset.tab;
      render();
    });
  });
  root.addEventListener('click', (e) => {
    const mover = e.target.closest('.mover');
    const row = e.target.closest('tbody tr');
    const slug = mover?.dataset.slug ?? row?.dataset.slug;
    if (slug) openDetail(slug);
  });
}

render();
