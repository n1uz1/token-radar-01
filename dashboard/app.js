(() => {
  const board = document.getElementById('board');
  const data = window.RADAR;
  if (!data) {
    board.textContent = 'Board data is unavailable. Open the dashboard from the generated output folder.';
    board.setAttribute('aria-busy', 'false');
    return;
  }

  const { rows, live, model } = data;
  const watchlist = new Set(data.watchlist);
  const protocols = new Map([...rows, ...live].map((row) => [row.slug, row]));
  const state = { view: 'pre', query: '', category: '', chain: '', watchOnly: false, sort: 'value' };
  const compactUsd = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2,
  });
  const fullUsd = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', maximumFractionDigits: 0,
  });
  const costUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const dayMs = 86_400_000;

  function escape(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
  }

  function money(value, formatter = compactUsd) {
    return Number.isFinite(value) ? formatter.format(value) : '—';
  }

  function growth(value) {
    if (!Number.isFinite(value)) return '—';
    const color = value < 0 ? 'neg' : 'pos';
    return `<span class="${color}">${value > 0 ? '+' : ''}${value.toFixed(2)}%</span>`;
  }

  function daysOld(row) {
    if ('age_days' in row) return row.age_days;
    if (!row.listed_at) return null;
    const elapsed = Date.parse(data.as_of) - Date.parse(row.listed_at);
    return Number.isFinite(elapsed) ? Math.max(0, Math.floor(elapsed / dayMs)) : null;
  }

  function ageLabel(row) {
    const days = daysOld(row);
    if (days === null) return 'Age unknown';
    return days < 365 ? `${days}d old` : `${(days / 365).toFixed(1)}y old`;
  }

  function breakEven(row) {
    return `${(row.breakeven_share * 100).toFixed(4)}%`;
  }

  function stats() {
    const total = rows.reduce((sum, row) => sum + row.implied_value_usd, 0);
    return `<div class="stats" role="group" aria-label="Board totals">
      <div class="stat hot"><b>${money(total)}</b><span>Combined implied value</span></div>
      <div class="stat"><b>${rows.length}</b><span>Ranked pre-token protocols</span></div>
      <div class="stat"><b>${data.watchlist_covered}/${data.watchlist_size}</b><span>Watchlist coverage</span></div>
      <div class="stat"><b>${live.length}</b><span>Live-token protocols</span></div>
    </div>`;
  }

  function movers() {
    const top = rows.filter((row) => Number.isFinite(row.change_7d))
      .sort((a, b) => b.change_7d - a.change_7d || a.rank - b.rank)
      .slice(0, 4);
    if (!top.length) return '';
    return `<section class="movers" aria-labelledby="movers-title">
      <h2 class="movers-label" id="movers-title">Fastest growers · 7d TVL change</h2>
      ${top.map((row) => `<button class="mover" type="button" data-protocol="${escape(row.slug)}">
        <b>${escape(row.name)}</b>
        ${growth(row.change_7d)}
      </button>`).join('')}
    </section>`;
  }

  function modelCheck() {
    const result = model.validation;
    const metric = (value) => value.toFixed(4);
    return `<section class="model panel" aria-labelledby="model-title">
      <h2 id="model-title">Model check</h2>
      ${result ? `<div class="modelgrid">
        <div><b>Held-out median absolute log error</b>
          ${metric(result.combined_median_abs_log_error)} fitted · ${metric(result.baseline_median_abs_log_error)} baseline
        </div>
        <div><b>Held-out log R²</b>
          ${metric(result.combined_r2)} fitted · ${metric(result.baseline_r2)} baseline
        </div>
        <div><b>${result.n_traded} traded protocols</b>Two slug-hash folds · TVL × 0.25 baseline</div>
      </div>` : '<p>Too few traded protocols for two-fold validation.</p>'}
      <p class="formula">Implied value = fitted market cap × category multiplier × age-bucket odds</p>
      <p class="sub">${escape(model.validation_method)}</p>
    </section>`;
  }

  board.innerHTML = `<div class="shell">
    <header class="top">
      <div class="brand"><span class="mark" aria-hidden="true">TR</span><span class="brand-name">Token Radar</span></div>
      <div class="top-meta">
        <span class="pill">Snapshot <b>${escape(data.as_of)}</b></span>
        <span class="pill">Model <b>${escape(data.model_version)}</b></span>
        <span class="pill">Watchlist floor <b>${money(data.floor_usd)}</b></span>
      </div>
    </header>
    <section class="hero">
      <div>
        <h1>Pre-token launch radar</h1>
        <p class="lede">Explore protocols ranked by implied value and open a costed farm plan. Estimates combine traded market caps, category adjustments and token prevalence by protocol age.</p>
      </div>
      ${stats()}
    </section>
    ${movers()}
    ${modelCheck()}
    <div class="controls">
      <div class="tabs" role="group" aria-label="Token status">
        <button type="button" data-view="pre" aria-controls="results">Pre-token</button>
        <button type="button" data-view="live" aria-controls="results">Live-token</button>
      </div>
      <div class="field"><label for="q">Search</label>
        <input id="q" type="search" placeholder="Name, category or chain" autocomplete="off">
      </div>
      <div class="field"><label for="cat">Category</label><select id="cat"></select></div>
      <div class="field"><label for="chain">Chain</label><select id="chain"></select></div>
      <div class="field"><label for="sort">Sort by</label><select id="sort">
        <option value="value">Implied value</option>
        <option value="tvl">TVL</option>
        <option value="change">7d TVL change</option>
        <option value="age">Age</option>
        <option value="name">Name</option>
      </select></div>
      <label class="check" id="watch-filter"><input id="wl" type="checkbox"> Watchlist only</label>
      <span class="count" id="count" role="status"></span>
    </div>
    <div class="panel" id="results"></div>
    <p class="foot">${escape(data.source)}</p>
    <dialog class="detail" aria-labelledby="detail-title"></dialog>
  </div>`;

  const dialog = board.querySelector('dialog');
  const results = board.querySelector('#results');
  const count = board.querySelector('#count');
  const searchInput = board.querySelector('#q');
  const categoryInput = board.querySelector('#cat');
  const chainInput = board.querySelector('#chain');
  const sortInput = board.querySelector('#sort');
  const watchFilter = board.querySelector('#watch-filter');
  const watchInput = board.querySelector('#wl');

  function activeRows() {
    return state.view === 'pre' ? rows : live;
  }

  function fillOptions(select, values, label, selected) {
    const options = [...new Set(values)].sort((a, b) => a.localeCompare(b));
    select.replaceChildren(new Option(label, ''), ...options.map((value) => new Option(value, value)));
    select.value = options.includes(selected) ? selected : '';
    return select.value;
  }

  function syncControls() {
    const active = activeRows();
    const isPre = state.view === 'pre';
    state.category = fillOptions(categoryInput, active.map((row) => row.category), 'All categories', state.category);
    state.chain = fillOptions(chainInput, active.flatMap((row) => row.chains), 'All chains', state.chain);
    watchFilter.style.display = isPre ? '' : 'none';
    watchInput.disabled = !isPre;
    sortInput.options[0].textContent = isPre ? 'Implied value' : 'Market cap';
    board.querySelectorAll('[data-view]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
    });
  }

  function descending(a, b) {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return b - a;
  }

  function filteredRows() {
    const query = state.query.trim().toLowerCase();
    const order = {
      value: (a, b) => descending(a.implied_value_usd ?? a.mcap_usd, b.implied_value_usd ?? b.mcap_usd),
      tvl: (a, b) => descending(a.tvl_usd, b.tvl_usd),
      change: (a, b) => descending(a.change_7d, b.change_7d),
      age: (a, b) => descending(daysOld(a), daysOld(b)),
      name: (a, b) => a.name.localeCompare(b.name),
    }[state.sort];

    return activeRows().filter((row) => {
      if (state.view === 'pre' && state.watchOnly && !watchlist.has(row.slug)) return false;
      if (state.category && row.category !== state.category) return false;
      if (state.chain && !row.chains.includes(state.chain)) return false;
      return [row.name, row.slug, row.category, ...row.chains].join(' ').toLowerCase().includes(query);
    }).sort(order);
  }

  function tableRow(row, isPre) {
    const chains = row.chains.slice(0, 3).join(', ');
    const extra = row.chains.length > 3 ? ` +${row.chains.length - 3}` : '';
    return `<tr data-slug="${escape(row.slug)}"${isPre && row.rank <= 3 ? ' class="top3"' : ''}>
      ${isPre ? `<td class="num">#${row.rank}</td>` : ''}
      <td><div class="name">
        <div><button type="button" data-protocol="${escape(row.slug)}"
          style="padding:0;border:0;background:none;text-align:left;font-weight:600">${escape(row.name)}</button>
          ${watchlist.has(row.slug) ? '<span class="tag wl">Watchlist</span>' : ''}
        </div>
        <span class="sub">${escape(row.slug)} · ${ageLabel(row)}</span>
      </div></td>
      <td>${escape(row.category)}</td>
      <td class="sub" title="${escape(row.chains.join(', '))}">${escape(chains)}${extra}</td>
      <td class="num">${money(row.tvl_usd)}</td>
      <td class="num">${growth(row.change_7d)}</td>
      <td class="num">${money(isPre ? row.implied_value_usd : row.mcap_usd)}</td>
      ${isPre ? `<td class="farmcell"><b>${money(row.farm_cost_usd, costUsd)}</b> · ${breakEven(row)} break-even</td>` : ''}
    </tr>`;
  }

  function renderResults() {
    const visible = filteredRows();
    const isPre = state.view === 'pre';
    const label = isPre ? 'Pre-token' : 'Live-token';
    count.textContent = `${visible.length} of ${activeRows().length}`;
    if (!visible.length) {
      results.innerHTML = `<div class="empty"><h2>No protocols match</h2>
        <button type="button" class="button" data-clear>Clear filters</button></div>`;
      return;
    }
    const headers = ['Protocol', 'Category', 'Chains', 'TVL', '7d TVL change'];
    if (isPre) headers.unshift('Rank');
    headers.push(isPre ? 'Implied value' : 'Market cap');
    if (isPre) headers.push('Farm plan');
    results.innerHTML = `<div class="table-wrap"><table aria-label="${label} protocols">
      <thead><tr>${headers.map((header) => `<th scope="col">${header}</th>`).join('')}</tr></thead>
      <tbody>${visible.map((row) => tableRow(row, isPre)).join('')}</tbody>
    </table></div>`;
  }

  function showDetail(slug, trigger) {
    const row = protocols.get(slug);
    if (!row || dialog.open) return;
    const isPre = 'rank' in row;
    const base = Math.exp(model.fitted_a + model.fitted_b * Math.log(row.tvl_usd));
    const value = isPre ? Math.max(1, Math.round(base * row.category_multiplier * row.launch_odds)) : row.mcap_usd;
    dialog.innerHTML = `<div class="detail-head">
      <div>
        <p class="kicker">${isPre ? `Pre-token · Rank #${row.rank}` : 'Live-token'}</p>
        <h2 id="detail-title">${escape(row.name)}</h2>
        <p class="sub">${escape(row.category)} · ${escape(row.chains.join(', '))} · ${ageLabel(row)}</p>
      </div>
      <form method="dialog"><button type="submit" class="close" autofocus>Close ×</button></form>
    </div>
    <section class="detail-section">
      <h3>${isPre ? 'Model breakdown' : 'Market data'}</h3>
      <div class="equation">
        <div><span>TVL</span><b>${money(row.tvl_usd, fullUsd)}</b></div>
        <div><span>7d TVL change</span><b>${growth(row.change_7d)}</b></div>
        ${isPre ? `<div><span>Fitted market cap</span><b>${money(base, fullUsd)}</b></div>
        <div><span>Category multiplier</span><b>× ${row.category_multiplier.toFixed(4)}</b></div>
        <div><span>Launch odds · ${escape(row.age_bucket)}</span><b>× ${row.launch_odds.toFixed(4)}</b></div>` : ''}
        <div class="total"><span>${isPre ? 'Implied value' : 'Market cap'}</span><b>${money(value, fullUsd)}</b></div>
      </div>
    </section>
    ${isPre ? `<section class="detail-section">
      <h3>Farm plan</h3>
      <p class="note">${money(row.farm_cost_usd, costUsd)} before labor · ${breakEven(row)} break-even share. Costs are illustrative.</p>
      <ol class="steps">${row.farm_steps.map((step) => `<li>${escape(step)}</li>`).join('')}</ol>
    </section>` : ''}`;
    const tableRow = trigger.closest('tr');
    if (tableRow) tableRow.dataset.selected = 'true';
    dialog.addEventListener('close', () => {
      if (tableRow) delete tableRow.dataset.selected;
      trigger.focus();
    }, { once: true });
    dialog.showModal();
  }

  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    renderResults();
  });

  for (const [input, field] of [[categoryInput, 'category'], [chainInput, 'chain'], [sortInput, 'sort']]) {
    input.addEventListener('change', () => {
      state[field] = input.value;
      renderResults();
    });
  }

  watchInput.addEventListener('change', () => {
    state.watchOnly = watchInput.checked;
    renderResults();
  });

  board.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-view]');
    if (tab) {
      state.view = tab.dataset.view;
      syncControls();
      renderResults();
      return;
    }

    if (event.target.closest('[data-clear]')) {
      state.query = state.category = state.chain = '';
      state.watchOnly = false;
      searchInput.value = categoryInput.value = chainInput.value = '';
      watchInput.checked = false;
      renderResults();
      searchInput.focus();
      return;
    }

    const trigger = event.target.closest('[data-protocol]')
      ?? event.target.closest('tr[data-slug]')?.querySelector('[data-protocol]');
    if (trigger) showDetail(trigger.dataset.protocol, trigger);
  });

  syncControls();
  renderResults();
  board.setAttribute('aria-busy', 'false');
})();
