'use strict';
const board=window.RADAR;
const el=id=>document.getElementById(id);
const escapeText=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:2});
const money=n=>dollars.format(n);
const pct=n=>n==null?'—':(n>0?'+':'')+n.toFixed(1)+'%';
const width=n=>Math.min(100,Math.max(0,n*100));
const track=n=>`<span class="track"><i class="fill" style="width:${width(n)}%"></i></span>`;
const sum=board.rows.reduce((s,r)=>s+r.implied_value_usd,0);
el('seal').textContent='Sealed snapshot · '+board.as_of;
el('metrics').innerHTML=[
  ['Combined implied value',money(sum)],['Ranked pre-token',board.rows.length],
  ['Watchlist coverage',board.rows.filter(r=>r.watchlist).length+' / '+board.watchlist_total],
  ['Live tokens · positive cap',board.traded.length]
].map(([k,v])=>`<div class="kpi"><label>${k}</label><strong>${v}</strong></div>`).join('');
function marketCharts(){
  const totals=new Map();
  for(const row of board.rows) totals.set(row.category,(totals.get(row.category)||0)+row.implied_value_usd);
  const sorted=[...totals].sort((a,b)=>b[1]-a[1]);
  const grouped=[...sorted.slice(0,4),['Other categories',sorted.slice(4).reduce((s,item)=>s+item[1],0)]];
  const max=Math.max(...grouped.map(pair=>pair[1]));
  const cat=grouped.map(([label,n],i)=>{
    const y=i*20+15;
    return `<g><title>${escapeText(label)} · ${money(n)}</title><text x="0" y="${y}">${escapeText(label)}</text><rect x="139" y="${y-8}" width="${85*n/max}" height="7" fill="${i===4?'#60816a':'#b7ed76'}"/><text x="298" y="${y}" class="num" text-anchor="end">${money(n)}</text></g>`;
  }).join('');
  el('categories').innerHTML=`<svg viewBox="0 0 300 105" role="img" aria-label="Implied value totals for leading categories and the remainder">${cat}</svg>`;
  const cuts=[0,1e6,3e6,1e7,3e7,Infinity],labels=['<1','1–3','3–10','10–30','30+'];
  const counts=labels.map((_,i)=>board.rows.filter(r=>r.implied_value_usd>=cuts[i]&&r.implied_value_usd<cuts[i+1]).length);
  el('histogram').innerHTML=`<svg viewBox="0 0 280 105" role="img" aria-label="Number of protocols per implied value band in millions of dollars"><path d="M0 76h278" stroke="#405052"/>${counts.map((n,i)=>{
    const h=52*n/Math.max(...counts),x=i*55+26;
    return `<g><title>${labels[i]} million dollars · ${n} protocols</title><rect x="${x-16}" y="${76-h}" width="32" height="${h}" fill="#83b992"/><text x="${x}" y="${69-h}" text-anchor="middle" class="num">${n}</text><text x="${x}" y="93" text-anchor="middle">${labels[i]}M</text></g>`;
  }).join('')}</svg>`;
}
marketCharts();
const validation=board.validation;
el('validation').innerHTML=`<table><thead><tr><th>Cap estimate</th><th class="right">Log R² ↑</th><th class="right">Median |Δ log| ↓</th></tr></thead><tbody>${[['Fitted model',validation.model],['TVL × 0.25',validation.baseline]].map(([name,s])=>`<tr><td>${name}</td><td class="right">${s.r2.toFixed(4)}</td><td class="right">${s.median_abs_log_error.toFixed(4)}</td></tr>`).join('')}</tbody></table><p>${validation.sample} positive caps · ${validation.folds.join(' / ')} slug-hash split. Each cap scored with the opposite fold’s fit. Launch odds are a separate scenario weight.</p>`;
let live=false,sortKey='rank',ascending=true;
const records=()=>live?board.traded:board.rows;
function options(id,title,values){
  el(id).replaceChildren(new Option(title,''));
  for(const v of [...new Set(values.filter(Boolean))].sort()) el(id).add(new Option(v,v));
}
function setView(next){
  live=next;sortKey=live?'mcap_usd':'rank';ascending=!live;
  el('ranked').setAttribute('aria-pressed',String(!live));el('live').setAttribute('aria-pressed',String(live));
  el('watchLabel').hidden=live;el('watch').checked=false;
  options('category','All categories',records().map(p=>p.category));
  options('chain','All chains',records().flatMap(p=>p.chains));
  render();
}
function render(){
  const q=el('search').value.trim().toLowerCase();
  const rows=records().filter(p=>(p.name+' '+p.slug).toLowerCase().includes(q) &&
    (!el('category').value || p.category===el('category').value) &&
    (!el('chain').value || p.chains.includes(el('chain').value)) && (!el('watch').checked || p.watchlist));
  rows.sort((a,b)=>{
    const x=a[sortKey],y=b[sortKey];
    if(x==null || y==null) return Number(x==null)-Number(y==null);
    return (x<y?-1:x>y?1:0)*(ascending?1:-1) || a.slug.localeCompare(b.slug);
  });
  el('count').textContent=rows.length+' / '+records().length+' protocols';
  const columns=[...(live?[]:[['rank','#']]),['name','Protocol'],['category','Category'],['chain_count','Chains'],['age_days','Age'],['tvl_usd','TVL'],['change_7d','7d TVL'],[live?'mcap_usd':'implied_value_usd',live?'Market cap':'Implied value'],['',live?'Profile':'Farm plan']];
  el('head').innerHTML='<tr>'+columns.map(([key,label])=>`<th ${key===sortKey?`aria-sort="${ascending?'ascending':'descending'}"`:''}>${key?`<button data-sort="${key}">${label}${key===sortKey?(ascending?' ↑':' ↓'):''}</button>`:label}</th>`).join('')+'</tr>';
  const maximum=live?board.traded[0].mcap_usd:board.rows[0].implied_value_usd;
  el('body').innerHTML=rows.map(p=>{
    const value=live?p.mcap_usd:p.implied_value_usd,slug=escapeText(p.slug);
    return `<tr>${live?'':`<td>${p.rank}</td>`}<td><div class="protocol"><span class="badge" aria-hidden="true">${escapeText(p.name.slice(0,2).toUpperCase())}</span><button class="link" data-slug="${slug}">${escapeText(p.name)}<span class="mini">${live?escapeText(p.symbol||'Traded'):p.watchlist?'◆ Watchlist':'Discovery'}</span></button></div></td><td>${escapeText(p.category||'Unclassified')}</td><td class="table-chain" title="${escapeText(p.chains.join(', '))}">${escapeText(p.chains[0]||'—')}${p.chain_count>1?' +'+(p.chain_count-1):''}</td><td>${p.age_days==null?'—':p.age_days+'d'}</td><td>${money(p.tvl_usd)}</td><td class="${p.change_7d==null?'':p.change_7d<0?'down':'up'}">${pct(p.change_7d)}</td><td class="money">${money(value)}${track(value/maximum)}</td><td><button class="actions" data-slug="${slug}">${live?'Inspect':'6 steps'} ↗</button></td></tr>`;
  }).join('') || `<tr><td colspan="${columns.length}" class="empty">No matching protocols. Reset filters to see the full board.</td></tr>`;
}
function detail(slug){
  const p=records().find(r=>r.slug===slug);
  if(!p)return;
  const measure=(name,label,fraction)=>`<div class="measure"><div><span>${name}</span><strong>${label}</strong></div>${track(fraction)}</div>`;
  const scale=Math.max(p.base_cap_usd||0,p.fitted_cap_usd||0);
  const content=live?`<p class="facts">Observed market cap <strong>${money(p.mcap_usd)}</strong> · Symbol ${escapeText(p.symbol||'—')}</p>`:
    `<div class="detail-grid"><section class="breakdown"><h3>Launch valuation</h3>
    ${measure('Base market cap',money(p.base_cap_usd),p.base_cap_usd/scale)}
    ${measure('Category multiplier',p.category_multiplier.toFixed(2)+'×',p.category_multiplier/2)}
    ${measure('Fitted market cap',money(p.fitted_cap_usd),p.fitted_cap_usd/scale)}
    ${measure('Launch odds proxy',(100*p.launch_odds).toFixed(1)+'%',p.launch_odds)}
    ${measure('Implied value',money(p.implied_value_usd),p.implied_value_usd/scale)}
    <p class="note">Cap bars share a dollar scale. Category uses a 0–2× scale. Odds use 0–100%.</p><br>
    <p class="note">${escapeText(p.cohort)}. ${p.cohort_tokens} of ${p.cohort_size} peers record a token. The weight adds 10 observations at the universe rate. It measures prevalence in one snapshot.</p></section>
    <section><h3>Farm plan</h3><p class="facts">$25 principal · $4 fee ceiling · 37 min active</p><ol class="ledger">${p.farm_steps.map(step=>'<li>'+escapeText(step)+'</li>').join('')}</ol><p class="note">Illustrative budgets. Allocation, access and rewards are unconfirmed.</p></section></div>`;
  el('detailBody').innerHTML=`<p class="eyebrow">${live?'Traded reference':'Rank '+p.rank+' / '+(p.watchlist?'Watchlist':'Discovery')}</p><h2>${escapeText(p.name)}</h2><p class="facts">${escapeText(p.category||'Unclassified')} · ${money(p.tvl_usd)} TVL · ${pct(p.change_7d)} in 7d · ${p.age_days==null?'Listing date unavailable':p.age_days+' days listed'}</p><p class="facts">${p.chain_count} chains · ${escapeText(p.chains.join(', '))}</p>${content}`;
  el('detail').showModal();el('detail').scrollTop=0;
}
el('ranked').onclick=()=>setView(false);el('live').onclick=()=>setView(true);
el('reset').onclick=()=>{el('search').value='';setView(live)};
for(const id of ['search','category','chain','watch']) el(id).oninput=render;
el('head').onclick=e=>{
  const key=e.target.closest('button')?.dataset.sort;
  if(!key)return;
  ascending=key===sortKey?!ascending:['rank','name','category'].includes(key);sortKey=key;render();
};
el('body').onclick=e=>{const slug=e.target.closest('button')?.dataset.slug;if(slug)detail(slug)};
el('close').onclick=()=>el('detail').close();
el('detail').onclick=e=>{if(e.target===el('detail') && !el('detailBody').contains(e.target)){
  const r=el('detail').getBoundingClientRect();if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)el('detail').close();
}};
setView(false);
