(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;

  var WATCH = Object.create(null);
  (DATA.watchlist || []).forEach(function (slug) { WATCH[slug] = true; });
  var state = {
    q: '', category: 'all', chain: 'all', tab: 'pre-token',
    sort: 'implied', dir: -1, wl: false, selected: null
  };
  var usd = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', maximumFractionDigits: 0
  });

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fixed(n, digits) {
    return n === null || n === undefined || !isFinite(n) ? 'n/a' : n.toFixed(digits);
  }
  function fmtPct(n) {
    return n === null || n === undefined || !isFinite(n) ?
      'n/a' : (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtShare(n) {
    return n === null || n === undefined || !isFinite(n) ?
      'undefined' : (n * 100).toPrecision(4) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    return days >= 365 ? (days / 365).toFixed(1) + 'y' :
      Math.max(0, Math.round(days)) + 'd';
  }

  // Match lib/model.ts exactly, including multiplication order and rounding.
  // Row coefficients are displayed as an audit trail; DATA.model supplies fit.
  function impliedOf(row, model) {
    return Math.round(
      Math.exp(model.fitted_a + model.fitted_b * Math.log(row.tvl_usd)) *
      row.category_multiplier * row.launch_odds
    );
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (key) {
      if (key === 'class') node.className = attrs[key];
      else if (key === 'text') node.textContent = attrs[key];
      else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), attrs[key]);
      else if (attrs[key] !== null && attrs[key] !== undefined) node.setAttribute(key, attrs[key]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) {
        child.forEach(function (c) { if (c) node.appendChild(c); });
      } else if (typeof child === 'string') {
        node.appendChild(document.createTextNode(child));
      } else node.appendChild(child);
    }
    return node;
  }

  function capitalFor(p) {
    if (p.tvl_usd >= 1e9) return 10000;
    if (p.tvl_usd >= 1e8) return 1000;
    return 100;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  // Plans are generated once by lib/model.ts and displayed without rewriting.
  function farmSteps(row) {
    return Array.isArray(row.farm_steps) ? row.farm_steps : [];
  }

  function readHash() {
    var params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    state.q = params.get('q') || '';
    state.selected = params.get('p') || null;
    state.category = params.get('category') || 'all';
    state.chain = params.get('chain') || 'all';
    var sort = params.get('sort');
    if (['implied', 'tvl', 'growth', 'age', 'name'].indexOf(sort) >= 0) state.sort = sort;
    state.dir = params.get('dir') === '1' ? 1 :
      params.get('dir') === '-1' ? -1 : state.sort === 'name' ? 1 : -1;
    state.tab = params.get('tab') === 'live' ? 'live' : 'pre-token';
    state.wl = params.get('wl') === '1';
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    if (state.dir !== (state.sort === 'name' ? 1 : -1)) params.set('dir', String(state.dir));
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.wl) params.set('wl', '1');
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    window.history.replaceState(null, '', next ?
      '#' + next : window.location.pathname + window.location.search);
  }

  function matches(row) {
    if (state.wl && !WATCH[row.slug]) return false;
    if (state.category !== 'all' && (row.category || 'Other') !== state.category) return false;
    if (state.chain !== 'all' && (row.chains || []).indexOf(state.chain) < 0) return false;
    var q = state.q.trim().toLowerCase();
    return !q || [row.name, row.slug, row.category, (row.chains || []).join(' ')]
      .join(' ').toLowerCase().indexOf(q) >= 0;
  }
  function rows() {
    return (state.tab === 'live' ? DATA.live || [] : DATA.rows).filter(matches);
  }
  function liveAge(row) {
    if (row.age_days !== undefined) return row.age_days;
    if (!row.listed_at) return null;
    var age = Math.floor((Date.parse(DATA.as_of + 'T00:00:00Z') -
      Date.parse(row.listed_at + 'T00:00:00Z')) / 86400000);
    return isFinite(age) ? Math.max(0, age) : null;
  }
  function sortValue(row, key) {
    if (key === 'name') return row.name.toLowerCase();
    if (key === 'tvl') return row.tvl_usd;
    if (key === 'growth') return row.change_7d == null ? -Infinity : row.change_7d;
    if (key === 'age') {
      var age = liveAge(row);
      return age === null ? -Infinity : age;
    }
    return state.tab === 'live' ? row.mcap_usd : row.implied_value_usd;
  }
  function sortedRows(list) {
    return list.slice().sort(function (a, b) {
      var av = sortValue(a, state.sort);
      var bv = sortValue(b, state.sort);
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }
  function setSort(key) {
    if (state.sort === key) state.dir = -state.dir;
    else {
      state.sort = key;
      state.dir = key === 'name' ? 1 : -1;
    }
    writeHash();
    render();
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' },
        el('span', { class: 'mark', text: 'R' }),
        el('div', { class: 'brand-name' }, 'Token Radar',
          el('small', { text: 'Pre-token launch board' }))
      ),
      el('div', { class: 'top-meta' },
        el('span', { class: 'pill' }, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', { class: 'pill' }, 'Source ', el('b', { text: 'DefiLlama' })),
        el('span', { class: 'pill' }, 'Model ', el('b', { text: DATA.model_version }))
      )
    );
  }

  function hero() {
    var totalTvl = DATA.rows.reduce(function (n, r) { return n + r.tvl_usd; }, 0);
    var totalImplied = DATA.rows.reduce(function (n, r) { return n + r.implied_value_usd; }, 0);
    var growers = DATA.rows.filter(function (r) { return r.change_7d != null && r.change_7d > 0; }).length;
    var covered = DATA.rows.filter(function (r) { return WATCH[r.slug]; }).length;
    return el('section', { class: 'hero' },
      el('div', null,
        el('h1', { text: 'Which pre-token protocol is worth farming next?' }),
        el('p', { class: 'lede' },
          'The full watchlist anchors the board. The early radar adds ',
          el('b', { text: String(DATA.early_size) }),
          ' pre-token protocols below the ',
          el('b', { text: fmtUsd(DATA.floor_usd) }),
          ' TVL floor, selected by TVL. Ranking uses a snapshot-fitted market-cap estimate, a category adjustment and smoothed token-status prevalence by age. These estimates do not establish a future launch or reward.'
        )
      ),
      el('div', { class: 'stats' },
        stat(String(covered) + ' / ' + String(DATA.watchlist_size), 'watchlist covered', true),
        stat(String(DATA.rows.length), 'pre-token rows scored'),
        stat(fmtUsd(totalTvl), 'board TVL tracked'),
        stat(fmtUsd(totalImplied), 'total implied expected value'),
        stat(String(growers), 'rows growing over 7 days'),
        stat(String((DATA.live || []).length), 'live-token protocols set aside')
      )
    );
  }
  function stat(value, label, hot) {
    return el('div', { class: 'stat' + (hot ? ' hot' : '') },
      el('b', { text: value }), el('span', { text: label }));
  }

  function modelCheck() {
    var m = DATA.model;
    var v = m.validation;
    var mismatches = DATA.rows.filter(function (row) {
      return impliedOf(row, m) !== row.implied_value_usd ||
        row.expected_value_usd !== row.implied_value_usd ||
        row.fitted_a !== m.fitted_a || row.fitted_b !== m.fitted_b;
    }).length;
    var comparison = !v ? 'Validation unavailable' :
      v.combined_median_abs_log_error < v.baseline_median_abs_log_error ?
        'Fitted OLS has lower held-out median log error.' :
      v.combined_median_abs_log_error > v.baseline_median_abs_log_error ?
        'Flat baseline has lower held-out median log error.' :
        'Held-out median log errors are equal.';
    return el('section', { class: 'panel model', 'aria-label': 'Model check' },
      el('h2', { text: 'Model check' }),
      el('div', { class: 'modelgrid' },
        stat(fixed(m.fitted_b, 4), 'fitted log-log slope'),
        stat(fixed(m.fitted_a, 4), 'fitted intercept'),
        stat(fixed(m.r2, 4), 'in-snapshot log R²'),
        stat(String(m.n), 'positive-TVL, positive-mcap traded observations'),
        stat(v ? fixed(v.combined_median_abs_log_error, 4) + ' vs ' +
          fixed(v.baseline_median_abs_log_error, 4) : 'n/a',
          'held-out median absolute log error: OLS vs TVL × 0.25'),
        stat(v ? fixed(v.combined_r2, 4) + ' vs ' + fixed(v.baseline_r2, 4) : 'n/a',
          'held-out log R²: OLS vs baseline')
      ),
      el('p', { class: 'sub', text: comparison + ' ' +
        (mismatches ? mismatches + ' row/model mismatches detected.' :
          'All ' + DATA.rows.length + ' rows recompute exactly from the serialized model.') }),
      el('p', { class: 'foot', text: 'Validation measures held-out market-cap prediction, not future launch odds, farming eligibility or individual rewards.' })
    );
  }

  function movers() {
    var top = DATA.rows.filter(function (r) { return r.change_7d != null; })
      .slice().sort(function (a, b) {
        return b.change_7d - a.change_7d || a.rank - b.rank;
      }).slice(0, 4);
    if (!top.length) return null;
    return el('div', { class: 'movers' },
      el('p', { class: 'movers-label', text: 'Fastest growing this week — click to open' }),
      top.map(function (r) {
        return el('button', {
          class: 'mover', type: 'button', onclick: function () { openDetail(r.slug); }
        },
        el('span', { class: 'mv-rank', text: 'Rank ' + r.rank }),
        el('b', { text: r.name }),
        el('span', { class: 'pos', text: fmtPct(r.change_7d) + ' · ' + fmtUsd(r.implied_value_usd) }));
      })
    );
  }

  function selectField(id, label, values, current, onChange) {
    var select = el('select', { id: id, 'aria-label': label },
      values.map(function (v) {
        return el('option', {
          value: v[0], text: v[1], selected: v[0] === current ? 'selected' : null
        });
      }));
    select.addEventListener('change', function () {
      onChange(select.value);
      writeHash();
      render();
    });
    return el('div', { class: 'field' }, el('label', { for: id, text: label }), select);
  }

  function controls() {
    var all = DATA.rows.concat(DATA.live || []);
    var categories = Array.from(new Set(all.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(all.reduce(function (a, r) { return a.concat(r.chains || []); }, []))).sort();
    var search = el('input', {
      type: 'search', id: 'q', placeholder: 'Search name, category or chain',
      value: state.q, 'aria-label': 'Search the board'
    });
    search.addEventListener('input', function () {
      var cursor = search.selectionStart;
      state.q = search.value;
      writeHash();
      render();
      var next = document.getElementById('q');
      next.focus();
      try { next.setSelectionRange(cursor, cursor); } catch (ignored) {}
    });
    function tabButton(tab, label) {
      return el('button', {
        type: 'button', 'aria-pressed': state.tab === tab ? 'true' : 'false',
        text: label, onclick: function () {
          state.tab = tab;
          writeHash();
          render();
        }
      });
    }
    var wl = el('input', { type: 'checkbox', id: 'wl', checked: state.wl ? 'checked' : null });
    wl.addEventListener('change', function () {
      state.wl = wl.checked;
      writeHash();
      render();
    });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      selectField('category', 'Category',
        [['all', 'All categories']].concat(categories.map(function (c) { return [c, c]; })),
        state.category, function (v) { state.category = v; }),
      selectField('chain', 'Chain',
        [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; })),
        state.chain, function (v) { state.chain = v; }),
      selectField('sort', 'Sort by',
        [['implied', state.tab === 'live' ? 'Market cap' : 'Implied value'],
          ['tvl', 'TVL'], ['growth', '7d change'], ['age', 'Age'], ['name', 'Name A–Z']],
        state.sort, function (v) { state.sort = v; state.dir = v === 'name' ? 1 : -1; }),
      el('div', { class: 'field' }, el('span', { text: 'Token status' }),
        el('div', { class: 'tabs' }, tabButton('pre-token', 'Pre-token'), tabButton('live', 'Live token'))),
      el('label', { class: 'check', for: 'wl' }, wl, 'Watchlist only'),
      el('span', { class: 'count', text: rows().length + ' of ' +
        (state.tab === 'live' ? (DATA.live || []).length : DATA.rows.length) + ' rows' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { setSort(key); } }, label,
        state.sort === key ?
          el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' ↓' : ' ↑' }) : null));
  }
  function clearFilters() {
    state.q = '';
    state.category = 'all';
    state.chain = 'all';
    state.wl = false;
    writeHash();
    render();
  }
  function emptyPanel() {
    return el('div', { class: 'panel' }, el('div', { class: 'empty' },
      el('h2', { text: 'No protocol matches that filter' }),
      el('p', { text: 'Clear the search or pick another category or chain.' }),
      el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: clearFilters })));
  }
  function protocolName(row) {
    return el('div', { class: 'name' },
      el('b', { text: row.name }),
      el('span', { class: 'sub', text: (row.category || 'Other') + ' · ' +
        ((row.chains || []).slice(0, 2).join(', ') || 'an unnamed chain') +
        (state.tab === 'pre-token' && !WATCH[row.slug] ? ' · early' : '') }));
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (!list.length) return emptyPanel();
    var max = Math.max.apply(null, DATA.rows.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      tbody.appendChild(el('tr', {
        class: r.rank <= 3 ? 'top3' : null,
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openDetail(r.slug);
          }
        }
      },
      el('td', { class: 'num', text: String(r.rank) }),
      el('td', null, protocolName(r)),
      el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
      el('td', { class: 'num ' + (r.change_7d == null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
      el('td', { class: 'num', text: fmtAge(r.age_days) }),
      el('td', null, el('div', { class: 'implied' },
        el('div', { class: 'bar', 'aria-hidden': 'true' },
          el('i', { style: 'width:' + Math.max(3, Math.round(r.implied_value_usd / max * 100)) + '%' })),
        el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }))),
      el('td', null, el('div', { class: 'farmcell' },
        el('b', { text: usd.format(capitalFor(r)) }), ' deposit tier',
        el('br'), '$' + fixed(r.farm_cost_usd, 2) + ' est. cost',
        el('br'), 'hold ' + holdDaysFor(r.age_days) + 'd')),
      el('td', null, el('span', { class: 'tag pre', text: 'no token' }),
        WATCH[r.slug] ? el('span', { class: 'tag wl', text: 'watchlist' }) : null)));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', { text: 'Pre-token protocols ranked by implied expected value. Select a row for its model breakdown and estimated farm costs.' }),
        el('thead', null, el('tr', null,
          sortHeader('implied', 'Rank'), sortHeader('name', 'Protocol'),
          sortHeader('tvl', 'TVL'), sortHeader('growth', '7d'),
          sortHeader('age', 'Age'), sortHeader('implied', 'Implied value'),
          el('th', { scope: 'col', text: 'Farm estimates' }),
          el('th', { scope: 'col', text: 'Token' }))), tbody)));
  }

  function liveTable() {
    var list = sortedRows(rows());
    if (!list.length) return emptyPanel();
    var tbody = el('tbody');
    list.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, protocolName(r)),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d == null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(liveAge(r)) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'tag live', text: 'already trades' }))));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', { text: 'Live-token protocols are set aside from the pre-token ranking. Market cap is a snapshot observation.' }),
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Status' }),
          sortHeader('name', 'Protocol'), sortHeader('tvl', 'TVL'),
          sortHeader('growth', '7d'), sortHeader('age', 'Age'),
          sortHeader('implied', 'Market cap'),
          el('th', { scope: 'col', text: 'Token' }))), tbody)));
  }

  function metricRow(label, value, total) {
    return el('div', { class: total ? 'total' : null },
      el('span', { text: label }), el('b', { class: 'num', text: value }));
  }

  function modelPanel() {
    var m = DATA.model;
    var v = m.validation;
    var a = m.farm_assumptions;
    var buckets = el('tbody');
    (m.age_buckets || []).forEach(function (b) {
      buckets.appendChild(el('tr', null,
        el('td', { text: b.label }),
        el('td', { class: 'num', text: String(b.traded) }),
        el('td', { class: 'num', text: String(b.pre_token) }),
        el('td', { class: 'num', text: fixed(b.launch_odds * 100, 2) + '%' })));
    });
    var validationRows = el('tbody');
    if (v) v.halves.forEach(function (h) {
      validationRows.appendChild(el('tr', null,
        el('td', { text: h.training_half + ' → ' + h.test_half }),
        el('td', { text: h.n_train + ' / ' + h.n_test }),
        el('td', { text: fixed(h.median_abs_log_error, 4) + ' / ' + fixed(h.baseline_median_abs_log_error, 4) }),
        el('td', { text: fixed(h.r2, 4) + ' / ' + fixed(h.baseline_r2, 4) })));
    });
    var gas = a.gas_usd_per_transaction;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'OLS fits natural log market cap against natural log TVL using traded protocols with positive, finite values. No protocol name is special-cased. Seven-day growth remains visible as context and does not affect scoring.' }),
      el('div', { class: 'formula', text: 'implied = round(exp(a + b × ln(TVL)) × category_multiplier × launch_odds)' }),
      el('div', { class: 'modelgrid' },
        el('div', null, el('b', { text: 'Snapshot-fitted value' }),
          el('span', { class: 'sub', text: 'a = ' + fixed(m.fitted_a, 6) + ', b = ' + fixed(m.fitted_b, 6) +
            ', n = ' + m.n + '. This estimates a market-cap scale conditional on a traded-token analogue.' })),
        el('div', null, el('b', { text: 'Category residual adjustment' }),
          el('span', { class: 'sub', text: 'Median log residual × n/(n+5), clamped to −0.7…+0.7, then exponentiated. Categories with fewer than three valid traded observations use 1.' })),
        el('div', null, el('b', { text: 'Age-based launch-odds proxy' }),
          el('span', { class: 'sub', text: '(traded + 5)/(traded + pre-token + 10), clamped to 2%…95%. The unknown-date bucket is fitted separately. Observed token prevalence is not a calibrated probability of a future launch.' })),
        el('div', null, el('b', { text: 'Deterministic membership' }),
          el('span', { class: 'sub', text: 'All 40 watchlist protocols plus 160 pre-token protocols below the floor, selected by TVL. Expected values sort descending; slug breaks ties.' }))
      ),
      el('h3', { text: 'Age buckets from this snapshot' }),
      el('div', { class: 'table-wrap' }, el('table', null,
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Age' }),
          el('th', { scope: 'col', text: 'Traded' }),
          el('th', { scope: 'col', text: 'Pre-token' }),
          el('th', { scope: 'col', text: 'Smoothed odds proxy' }))), buckets)),
      el('h3', { text: 'Held-out checks' }),
      el('p', { class: 'sub', text: m.validation_method }),
      el('div', { class: 'table-wrap' }, el('table', null,
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Train → test half' }),
          el('th', { scope: 'col', text: 'Train / test n' }),
          el('th', { scope: 'col', text: 'Median |log error|: fitted / baseline' }),
          el('th', { scope: 'col', text: 'Log R²: fitted / baseline' }))), validationRows)),
      el('h3', { text: 'Farm cost assumption table' }),
      el('div', { class: 'equation' },
        metricRow('Ethereum gas per transaction', '$' + gas.ethereum),
        metricRow('Bitcoin gas per transaction', '$' + gas.bitcoin),
        metricRow('Other named chains per transaction', '$' + gas.other),
        metricRow('Unknown chain per transaction', '$' + gas.unknown),
        metricRow('Transactions, including entry and exit', a.transaction_min + '–' + a.transaction_max),
        metricRow('Deposit tiers: TVL < $100M / < $1B / ≥ $1B',
          a.deposit_tiers_usd.map(function (n) { return usd.format(n); }).join(' / ')),
        metricRow('Annual capital opportunity cost', fixed(a.annual_capital_cost * 100, 0) + '%'),
        metricRow('Time cost', '$' + a.time_cost_usd_per_hour + '/hour'),
        metricRow('Active time budget',
          a.setup_minutes + ' min setup + ' + a.review_minutes + ' min review + ' +
          a.minutes_per_transaction + ' min/transaction'),
        metricRow('Illustrative allocation scenario', fmtShare(a.illustrative_airdrop_share))
      ),
      el('p', { class: 'sub', text: a.label + ' Transaction count is ceil(hold days/7), bounded to 3–6. Cost = gas + deposit × annual capital cost × hold days/365 + active hours × hourly time cost. Break-even share = estimated cost / rounded implied value. Deposit principal is not expensed. Net/hour = (illustrative share × implied value − gas − capital cost)/active hours − hourly time cost. Actual losses, trading fees, premiums and extra transactions are excluded.' }),
      el('p', { class: 'foot', text: 'Data: DefiLlama snapshot ' + DATA.as_of + ' (' + DATA.source + '). “Records no token” is a snapshot classification, not proof that no token exists. Expected values, costs and reward scenarios are estimates, not prices or promised outcomes.' })
    );
  }

  var dialog = el('dialog', {
    class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title'
  });
  dialog.addEventListener('close', function () {
    state.selected = null;
    writeHash();
  });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var recomputed = impliedOf(row, DATA.model);
    var conditional = Math.exp(DATA.model.fitted_a + DATA.model.fitted_b * Math.log(row.tvl_usd));
    var cap = capitalFor(row);
    var hold = holdDaysFor(row.age_days);

    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'kicker', text: 'Rank ' + row.rank + ' of ' + DATA.rows.length +
          (WATCH[row.slug] ? ' · Watchlist' : ' · Early radar') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') +
          ' · first listed ' + (row.listed_at || 'date not reported') })),
      el('button', {
        class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close',
        onclick: function () {
          if (typeof dialog.close === 'function') dialog.close();
          else {
            dialog.removeAttribute('open');
            state.selected = null;
            writeHash();
          }
        }
      })));

    var shownChains = (row.chains || []).slice(0, 5);
    var extraChains = (row.chains || []).length - shownChains.length;
    dialog.appendChild(el('div', { class: 'chips' },
      shownChains.map(function (c) { return el('span', { class: 'chip', text: c }); }),
      extraChains > 0 ? el('span', { class: 'chip', text: '+' + extraChains + ' more' }) : null,
      el('span', { class: 'chip', text: 'TVL ' + fmtUsd(row.tvl_usd) }),
      el('span', { class: 'chip', text: '7d ' + fmtPct(row.change_7d) }),
      el('span', { class: 'chip', text: 'Age ' + fmtAge(row.age_days) })));

    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied expected value — line by line' }),
      el('div', { class: 'equation' },
        metricRow('Fitted intercept a', fixed(row.fitted_a, 6)),
        metricRow('Fitted slope b', fixed(row.fitted_b, 6)),
        metricRow('exp(a + b × ln(TVL))', fmtUsd(conditional)),
        metricRow('Category multiplier', fixed(row.category_multiplier, 6)),
        metricRow('Age-bucket odds proxy', fixed(row.launch_odds * 100, 4) + '%'),
        metricRow('Rounded implied expected value', usd.format(row.implied_value_usd), true)),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version +
        ': the page recomputes $' + recomputed.toLocaleString('en-US') +
        (recomputed === row.implied_value_usd ?
          ' — exactly the number carried by board.json.' :
          ' — mismatch detected; the serialized model and row disagree.') +
        ' The odds factor is smoothed snapshot prevalence, not a forecast.' })));

    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan — ' + usd.format(cap) + ' deposit tier, ' + hold + '-day scenario' }),
      el('div', { class: 'equation' },
        metricRow('Estimated economic cost, including time', '$' + fixed(row.farm_cost_usd, 2)),
        metricRow('Break-even share of implied expected value', fmtShare(row.breakeven_share))),
      el('ol', { class: 'steps' }, farmSteps(row).map(function (s) {
        var at = s.indexOf(' Cost: ');
        return el('li', null,
          el('b', { text: at >= 0 ? s.slice(0, at) : s }),
          el('span', { class: 'cost', text: at >= 0 ? s.slice(at + 1) : '' }));
      })),
      el('p', { class: 'note', text: 'All costs use the assumption table below the board. The reward share in step 6 is hypothetical. No eligibility, launch, allocation or return is established by the snapshot.' })));

    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else dialog.setAttribute('open', '');
  }

  function render() {
    // Keep an open dialog connected while rebuilding the board around it.
    Array.from(app.children).forEach(function (child) {
      if (child !== dialog) app.removeChild(child);
    });
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(hero());
    shell.appendChild(modelCheck());
    if (state.tab === 'pre-token') {
      var mv = movers();
      if (mv) shell.appendChild(mv);
    }
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    app.insertBefore(shell, dialog.parentNode === app ? dialog : null);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('hashchange', function () {
    readHash();
    if (!state.selected && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    render();
  });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else {
        dialog.removeAttribute('open');
        state.selected = null;
        writeHash();
      }
    }
  });
})();
