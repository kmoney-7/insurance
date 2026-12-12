/* 보험 분석 – 화면 로직 */
{
const C = window.Core;
const $ = s => document.querySelector(s);
const esc = C.esc;
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
const K = { seen: 'ins.seen.v1', local: 'ins.local.v1', ui: 'ins.ui.v1', base: 'ins.base.v1' };
const IS_APP = /BoheomApp/.test(navigator.userAgent);
const POLL_MS = 30000;
const UI_DEFAULT = () => ({ qTerms: '', cos: [], fCat: '', fStatus: '', sTerms: 'company', qCases: '', fKind: '', fResult: '', fCaseCat: '', sCases: 'company', cmp: ['', '', ''] });
const TABS = ['terms', 'compare', 'cases'];
function loadUI() {
  const u = Object.assign(UI_DEFAULT(), LS.get(K.ui, {}));
  if (!Array.isArray(u.cos)) u.cos = [];
  if (!u.cos.length && (u.coTerms || u.coCases)) u.cos = [u.coTerms || u.coCases];   // 이전 버전(보험사 하나만 선택) 설정 옮기기
  delete u.coTerms; delete u.coCases;
  u.cmp = [0, 1, 2].map(i => (Array.isArray(u.cmp) && typeof u.cmp[i] === 'string') ? u.cmp[i] : '');
  return u;
}

/* ---------- 화면 틀: PC는 갤럭시 Z 폴드5 펼친 화면 비율 그대로 확대·축소 ---------- */
const FRAME = { w: 768, h: 922 };   // 1812×2176 px 화면의 웹 기준 크기
function fitFrame() {
  const pc = !IS_APP && matchMedia('(hover:hover) and (pointer:fine)').matches && innerWidth >= 640;
  const root = document.documentElement;
  root.classList.toggle('pc', pc);
  if (pc) root.style.setProperty('--z', Math.max(0.4, Math.min((innerHeight - 24) / FRAME.h, (innerWidth - 24) / FRAME.w)).toFixed(4));
}
fitFrame(); addEventListener('resize', fitFrame);

const S = {
  companies: [], cmap: {}, rank: {}, sorted: [], meta: {},
  baseProducts: [], baseCases: [], products: [], cases: [],
  server: false, loaded: false,
  local: Object.assign({ products: {}, cases: {} }, LS.get(K.local, {})),
  seen: LS.get(K.seen, null), diff: { added: [], changed: [] }, caseDiff: { added: [], changed: [] },
  live: null, tab: 'terms', today: C.todayStr(), base: LS.get(K.base, ''), baseFailed: false,
  ui: loadUI(), cpOpen: false
};
const caseKeyList = list => list.map(c => ({ id: c.id, version: c.result, updatedAt: c.updatedAt || c.date }));
const saveUI = () => LS.set(K.ui, S.ui);

/* ---------- 데이터 ---------- */
const api = url => (S.base && !S.baseFailed ? S.base.replace(/\/+$/, '') + '/' : '') + url;
async function fetchJSON(url) {
  const r = await fetch(`${api(url)}?t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.json();
}
async function detectServer() {
  try { const r = await fetch(`${api('api/status')}?t=${Date.now()}`, { cache: 'no-store' }); if (!r.ok) return false; const j = await r.json(); return j?.ok === true; } catch { return false; }
}
function remerge() {
  S.products = C.mergeLocal(S.baseProducts, S.local.products);
  S.cases = C.mergeLocal(S.baseCases, S.local.cases);
  if (S.seen) {
    S.diff = C.diffSnapshot(S.seen.snap, S.products);
    S.caseDiff = C.diffSnapshot(S.seen.cases || {}, caseKeyList(S.cases));
  }
}
function markSeen() {
  S.seen = { at: new Date().toISOString(), snap: C.snapshot(S.products), cases: C.snapshot(caseKeyList(S.cases)) };
  LS.set(K.seen, S.seen);
  S.diff = { added: [], changed: [] }; S.caseDiff = { added: [], changed: [] };
}
const fetchAll = () => Promise.all([fetchJSON('data/companies.json'), fetchJSON('data/terms.json'), fetchJSON('data/cases.json')]);
async function load(initial) {
  let co, te, ca;
  try { [co, te, ca] = await fetchAll(); if (S.base) S.baseFailed = false; }
  catch (e) { if (!S.base || S.baseFailed) throw e; S.baseFailed = true; S.server = false; [co, te, ca] = await fetchAll(); }
  S.companies = co.companies || [];
  S.cmap = Object.fromEntries(S.companies.map(c => [c.id, c]));
  const r = C.companyRank(S.companies); S.rank = r.rank; S.sorted = r.sorted;
  S.meta = te.meta || {};
  S.baseProducts = te.products || []; S.baseCases = ca.cases || [];
  S.today = C.todayStr();
  remerge();
  if (!S.seen) markSeen();          // 첫 방문: 현재 상태를 기준점으로 저장
  const live = { p: C.snapshot(S.products), c: C.snapshot(caseKeyList(S.cases)) };
  let changes = null;
  if (!initial && S.live) {
    const dp = C.diffSnapshot(S.live.p, S.products), dc = C.diffSnapshot(S.live.c, caseKeyList(S.cases));
    changes = { added: dp.added.length, changed: dp.changed.length, cases: dc.added.length + dc.changed.length };
  }
  S.live = live; S.loaded = true; S.lastCheck = new Date();
  return changes;
}

/* ---------- 공통 렌더 ---------- */
const fmtTime = d => d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '';
function renderSync() {
  const t = S.meta.updatedAt ? S.meta.updatedAt.slice(0, 16).replace('T', ' ') : '-';
  $('#sync').innerHTML = S.server
    ? `<i></i>${S.base ? '동기화 서버' : '서버'} 연결 · 30초마다 자동 업데이트 · 데이터 기준 ${esc(t)} · 확인 ${esc(fmtTime(S.lastCheck))}`
    : `<i class="off"></i>${S.baseFailed ? '동기화 서버 연결 안 됨 · 내장 데이터 사용' : IS_APP ? '앱 내장 데이터' : '단독 모드'} · 수정 내용은 이 기기에만 저장 · 데이터 기준 ${esc(t)}`;
}
async function copyText(text) {
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch {}
  try {
    const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:-100px;opacity:0';
    document.body.append(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch { return false; }
}
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 3200);
}
const coName = id => S.cmap[id]?.name || id;
const kpi = (n, label, hl) => `<div class="kpi${hl ? ' hl' : ''}"><b>${esc(n)}</b><span>${esc(label)}</span></div>`;

function renderKpis() {
  if (S.tab === 'terms') {
    const f = S.products.map(p => C.flags(p, S.today, S.diff));
    $('#kpis').innerHTML = kpi(S.products.length, '등록 상품') + kpi(new Set(S.products.map(p => p.company)).size, '보험사')
      + kpi(f.filter(x => x.isNew).length, '신규 상품 (30일)', true) + kpi(f.filter(x => x.isChanged).length, '약관 변경 (30일)', true)
      + kpi(S.products.filter(p => p.status === '판매중지').length, '판매중지');
  } else if (S.tab === 'compare') {
    const list = cmpProducts();
    const refs = new Set(list.flatMap(p => [p.id]));
    const rel = S.cases.filter(c => refs.has(c.relatedProduct)).length;
    const kw = C.compareKeywords(list, 999);
    $('#kpis').innerHTML = kpi(`${list.length}/3`, '비교 중인 상품', true) + kpi(new Set(list.map(p => p.company)).size, '보험사')
      + kpi(list.length > 1 ? kw.filter(k => k.n === list.length).length : '-', '공통 보장 키워드') + kpi(rel, '관련 판례·사례')
      + kpi(S.products.filter(p => p.company !== 'common' && coOk(p.company)).length, '비교 가능 상품');
  } else {
    const y = S.cases.filter(c => caseAge(c) <= 365);
    const paid = y.filter(c => c.result === '지급' || c.result === '일부지급').length;
    $('#kpis').innerHTML = kpi(S.cases.filter(c => caseAge(c) <= RECENT).length, '최근 30일', true) + kpi(y.length, '최근 1년')
      + kpi(y.filter(c => c.kind === '분쟁조정').length, '분쟁조정 (1년)') + kpi(S.cases.length, '전체 사례')
      + kpi(y.length ? Math.round(paid / y.length * 100) + '%' : '-', '가입자 측 인정 (1년)', true);
  }
}
function renderBanner() {
  const a = S.diff.added.length, c = S.diff.changed.length, k = S.caseDiff.added.length + S.caseDiff.changed.length;
  if (!a && !c && !k) { $('#banner').innerHTML = ''; return; }
  const parts = [a && `신규 상품 ${a}건`, c && `약관 변경 ${c}건`, k && `사례·판례 ${k}건`].filter(Boolean).join(' · ');
  $('#banner').innerHTML = `<div class="banner"><p>지난 확인 이후 업데이트: ${esc(parts)}</p><button type="button" id="bnView">업데이트만 보기</button><button type="button" id="bnOk">확인 완료</button></div>`;
}
/* ---------- 보험사 선택 (모든 탭 공통, 여러 곳 선택 가능) ---------- */
const coOk = id => !S.ui.cos.length || S.ui.cos.includes(id);
function renderCoPick() {
  const list = S.tab === 'cases' ? filteredCases(true) : S.tab === 'compare' ? S.products.filter(p => p.company !== 'common') : filteredProducts(true);
  const unit = S.tab === 'cases' ? '건' : '개';
  const counts = {}; list.forEach(x => counts[x.company] = (counts[x.company] || 0) + 1);
  const cos = S.ui.cos.filter(id => S.cmap[id]);
  const names = cos.map(coName);
  const summary = !cos.length ? `전체 보험사 (${S.companies.filter(c => c.id !== 'common').length}개사)` : names.length <= 3 ? names.join(' · ') : `${names.slice(0, 2).join(' · ')} 외 ${names.length - 2}곳`;
  const btn = c => `<button type="button" data-cot="${esc(c.id)}" aria-pressed="${cos.includes(c.id)}"${S.tab === 'compare' && c.id === 'common' ? ' disabled' : ''}><span>${esc(c.name)}</span><small>${counts[c.id] || 0}${unit}</small></button>`;
  const groups = [['손해보험', S.sorted.filter(c => c.type === '손해보험')], ['생명보험', S.sorted.filter(c => c.type === '생명보험')], ['공통 (법령·표준약관·익명 사례)', S.sorted.filter(c => c.id === 'common')]];
  $('#coPick').innerHTML = `<button type="button" class="cp-head" id="cpToggle" aria-expanded="${S.cpOpen}" aria-controls="cpBody"><span class="lb">보험사 선택</span><span class="sel">${esc(summary)}</span><span class="tg">${S.cpOpen ? '닫기' : '고르기'}</span></button>`
    + (cos.length && !S.cpOpen ? `<div class="cp-sel">${cos.map(id => `<button type="button" data-cot="${esc(id)}" aria-label="${esc(coName(id))} 선택 해제">${esc(coName(id))}<span aria-hidden="true">×</span></button>`).join('')}<button type="button" data-cosel="none" style="background:transparent;color:var(--muted);border-color:var(--line)">전체 보기</button></div>` : '')
    + (S.cpOpen ? `<div class="cp-body" id="cpBody"><div class="cp-acts"><button type="button" data-cosel="none"${cos.length ? '' : ' aria-pressed="true"'}>전체 보험사</button><button type="button" data-cosel="손해보험">손해보험사만</button><button type="button" data-cosel="생명보험">생명보험사만</button></div>
      ${groups.map(([t, cs]) => cs.length ? `<h4>${esc(t)}</h4><div class="cp-grid" role="group" aria-label="${esc(t)}">${cs.map(btn).join('')}</div>` : '').join('')}
      <button type="button" class="primary cp-done" id="cpDone">선택 완료 · ${cos.length ? `${cos.length}곳` : '전체'} 보기</button></div>` : '');
}
function fillSelect(el, label, values, cur) {
  el.innerHTML = `<option value="">${esc(label)}</option>` + values.map(v => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
}
const uniq = a => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y, 'ko'));
function groupHead(cid, n, unit) {
  const c = S.cmap[cid] || { name: cid };
  return `<div class="ghead"><h2>${esc(c.name)}</h2>${c.pinned ? '<span class="pin">우선 표시</span>' : ''}<span>${esc(c.type || '')} · ${n}${unit}</span>${c.pubCo || c.pub ? `<a href="${esc(c.pubCo || c.pub)}" target="_blank" rel="noopener">${cid === 'common' ? '법령 원문' : '상품공시실'}</a>` : ''}</div>`;
}
const cardWrap = (inner, attr, cls = '') => `<div class="card${cls ? ' ' + cls : ''}" role="button" tabindex="0" ${attr}>${inner}</div>`;
function renderGroups(list, sortMode, cardFn, unit) {
  if (!list.length) return '<p class="empty">조건에 맞는 항목이 없습니다. 검색어나 필터를 바꿔 보세요.</p>';
  if (sortMode !== 'company') return `<div class="grid">${list.map(cardFn).join('')}</div>`;
  return C.groupBy(list).map(([cid, items]) => `<section class="group">${groupHead(cid, items.length, unit)}<div class="grid">${items.map(cardFn).join('')}</div></section>`).join('');
}

/* ---------- 약관 탭 ---------- */
function productBadges(p) {
  const f = C.flags(p, S.today, S.diff);
  return [f.isNew && '<span class="b new">NEW</span>', f.isChanged && '<span class="b chg">변경</span>',
    p.status === '판매중지' && '<span class="b stop">판매중지</span>', `<span class="b">${esc(p.category)}</span>`,
    p._local && '<span class="b loc">이 기기 수정</span>', p.sample && '<span class="b">샘플</span>'].filter(Boolean).join('');
}
function statusOk(p) {
  const s = S.ui.fStatus; if (!s) return true;
  const f = C.flags(p, S.today, S.diff);
  if (s === 'new') return f.isNew;
  if (s === 'changed') return f.isChanged;
  if (s === 'since') return S.diff.added.includes(p.id) || S.diff.changed.includes(p.id);
  return p.status === s;
}
function filteredProducts(ignoreCompany) {
  const u = S.ui;
  return S.products.filter(p => (ignoreCompany || coOk(p.company)) && (!u.fCat || p.category === u.fCat) && statusOk(p) && C.matches(C.productText(p, S.cmap), u.qTerms));
}
function productCard(p) {
  const q = S.ui.qTerms, h = s => C.highlight(s, q);
  const snip = q ? C.snippet([...(p.coverages || []).map(c => `${c.name}: ${c.trigger} (${c.amount})`), ...(p.clauses || []).map(c => `${c.no} – ${c.text}`), ...(p.exclusions || []).map(x => `면책: ${x}`), ...(p.history || []).map(x => `개정: ${x.summary}`)], q) : '';
  const last = (p.history || [])[0];
  const inCmp = S.ui.cmp.includes(p.id);
  return cardWrap(`${p.company !== 'common' ? `<button type="button" class="cmp-tg" data-cmp-tg="${esc(p.id)}" aria-pressed="${inCmp}" aria-label="${esc(p.name)} ${inCmp ? '비교에서 빼기' : '비교에 담기'}">${inCmp ? '비교 ✓' : '+ 비교'}</button>` : ''}<div class="badges">${productBadges(p)}</div><h3>${h(p.name)}</h3>
    <div class="meta">${esc(coName(p.company))}${p.version ? ` · v${esc(p.version)}` : ''}${p.updatedAt ? ` · ${esc(p.dateLabel || '최종 개정')} ${esc(p.updatedAt)}` : ''}</div>
    <p class="cov">${((p.coverages || []).length ? p.coverages : (p.clauses || []).map(c => ({ name: c.no }))).slice(0, 4).map(c => h(c.name)).join(' · ')}</p>
    ${snip ? `<p class="snip">${h(snip)}</p>` : ''}
    ${last ? `<p class="last">${last.date ? esc(last.date) + ' · ' : ''}${h(last.summary)}</p>` : ''}`, `data-p="${esc(p.id)}"`);
}
function renderTerms() {
  const u = S.ui;
  if (u.fStatus === 'since' && !S.diff.added.length && !S.diff.changed.length) u.fStatus = '';
  fillSelect($('#fCat'), '전체 분류', uniq(S.products.map(p => p.category)), u.fCat);
  if (!$('#fStatus option[value=since]') && (S.diff.added.length || S.diff.changed.length)) $('#fStatus').insertAdjacentHTML('beforeend', '<option value="since">지난 확인 이후 업데이트</option>');
  $('#fStatus').value = u.fStatus; $('#sTerms').value = u.sTerms;
  const list = C.sortProducts(filteredProducts(), u.sTerms, S.rank, S.today);
  const nUpd = list.filter(p => { const f = C.flags(p, S.today, S.diff); return f.isNew || f.isChanged; }).length;
  $('#countTerms').innerHTML = `${list.length}개 상품${u.qTerms ? ` · '${esc(u.qTerms)}' 검색 결과` : ''}${nUpd ? ` · 최근 30일 갱신 ${nUpd}개` : ''}`;
  $('#listTerms').innerHTML = renderGroups(list, u.sTerms, productCard, '개 상품');
}

/* ---------- 사례 탭 ---------- */
const RES_CLASS = { 지급: 1, 일부지급: 2, 부지급: 3 };
const resLabel = r => `<span class="res"><span class="dot d${RES_CLASS[r] || 1}"></span>${esc(r || '-')}</span>`;
function filteredCases(ignoreCompany) {
  const u = S.ui;
  return S.cases.filter(c => (ignoreCompany || coOk(c.company)) && (!u.fKind || c.kind === u.fKind) && (!u.fResult || c.result === u.fResult) && (!u.fCaseCat || c.category === u.fCaseCat) && C.matches(C.caseText(c, S.cmap), u.qCases));
}
function caseCard(c) {
  const q = S.ui.qCases, h = s => C.highlight(s, q);
  const isNew = C.isRecent(c.date, S.today) || S.caseDiff.added.includes(c.id);
  const snip = q ? C.snippet([c.facts, c.decision, ...(c.points || [])], q) : '';
  return cardWrap(`<div class="badges"><span class="b kind">${esc(c.kind)}</span>${isNew ? '<span class="b new">NEW</span>' : ''}<span class="b">${esc(c.category)}</span>${c._local ? '<span class="b loc">이 기기 수정</span>' : ''}${c.sample ? '<span class="b">샘플</span>' : ''}</div>
    <h3>${h(c.title)}</h3>
    <div class="meta">${esc(coName(c.company))} · ${h(c.org)} · ${esc(c.dateLabel || '선고')} ${esc(c.dateText || c.date)}</div>
    <div class="meta">${h(c.caseNo)}</div>
    <p class="cov">${resLabel(c.result)} — ${h(c.issue)}</p>
    ${snip ? `<p class="snip">${h(snip)}</p>` : ''}`, `data-c="${esc(c.id)}"`);
}
const RECENT = C.RECENT_DAYS;
const caseAge = c => { const d = C.daysAgo(c.date, S.today); return d < 0 ? 0 : d; };
function renderChart(list, scope) {
  const stats = C.resultStats(list, S.rank);
  const paid = list.filter(c => c.result !== '부지급').length;
  const max = Math.max(1, ...stats.map(s => s.total));
  const seg = (s, k, cls) => s[k] ? `<span class="${cls}" style="width:${s[k] / max * 100}%" data-tip="${esc(coName(s.company))} · ${k} ${s[k]}건"></span>` : '';
  $('#chart').innerHTML = `<h2>${list.length}건 중 ${paid}건이 가입자 측 전부·일부 인정</h2>
    <p class="sub">보험사별 결과 분포 (가입자 기준) · ${esc(scope)} · 현재 검색·필터 기준</p>
    <div class="legend"><span><span class="dot d1"></span>지급·가입자 유리</span><span><span class="dot d2"></span>일부지급</span><span><span class="dot d3"></span>부지급·보험사 유리</span></div>
    <div class="rows">${stats.map(s => `<div class="row"><span class="nm">${esc(coName(s.company))}</span><div class="bar">${seg(s, '지급', 's1')}${seg(s, '일부지급', 's2')}${seg(s, '부지급', 's3')}</div><span class="n">${s.total}건</span></div>`).join('') || '<p class="sub">표시할 사례가 없습니다.</p>'}</div>`;
}
function renderCases() {
  const u = S.ui;
  fillSelect($('#fCaseCat'), '전체 분류', uniq(S.cases.map(c => c.category)), u.fCaseCat);
  $('#fKind').value = u.fKind; $('#fResult').value = u.fResult; $('#sCases').value = u.sCases;
  const all = C.sortCases(filteredCases(), u.sCases, S.rank);
  const recent = all.filter(c => caseAge(c) <= RECENT), year = all.filter(c => caseAge(c) <= 365), older = all.length - year.length;
  const tier = S.caseTier || 0;
  const shown = tier === 0 ? recent : tier === 1 ? year : all;
  renderChart(tier === 2 ? all : year, tier === 2 ? '전체 기간' : '최근 1년');
  $('#countCases').textContent = `최근 30일 ${recent.length}건 · 최근 1년 ${year.length}건 · 전체 ${all.length}건${u.qCases ? ` · '${u.qCases}' 검색 결과` : ''}`;
  const head = tier === 0 ? `<h2 class="tier">최근 30일 <small>${recent.length}건</small></h2>` : tier === 1 ? `<h2 class="tier">최근 1년 <small>${year.length}건</small></h2>` : `<h2 class="tier">전체 기간 <small>${all.length}건</small></h2>`;
  const body = shown.length ? renderGroups(shown, u.sCases, caseCard, '건')
    : `<p class="empty">${all.length ? '최근 30일 안의 사례가 없습니다. 아래 더보기로 지난 1년 사례를 볼 수 있습니다.' : '조건에 맞는 항목이 없습니다. 검색어나 필터를 바꿔 보세요.'}</p>`;
  const more = tier === 0 && year.length > recent.length ? `<button type="button" class="more" data-more="1">더보기 · 최근 1년 사례 ${year.length - recent.length}건</button>`
    : tier <= 1 && older ? `<button type="button" class="more" data-more="2">더보기 · 1년 이전 판례 ${older}건</button>`
    : tier > 0 ? `<button type="button" class="more ghost" data-more="0">접기 · 최근 30일만 보기</button>` : '';
  $('#listCases').innerHTML = head + body + more;
}

/* ---------- 상품 비교 탭 ---------- */
const cmpProducts = () => S.ui.cmp.map(id => S.products.find(p => p.id === id)).filter(Boolean);
function cmpToggle(id) {
  const u = S.ui, i = u.cmp.indexOf(id);
  if (i >= 0) { u.cmp[i] = ''; saveUI(); return false; }
  const j = u.cmp.indexOf('');
  if (j < 0) { toast('비교는 3개까지 담을 수 있습니다. 상품 비교 탭에서 하나를 빼 주세요.'); return null; }
  u.cmp[j] = id; saveUI(); return true;
}
function renderSlots() {
  S.cmpCo ||= ['', '', ''];
  const cos = S.sorted.filter(c => c.id !== 'common' && S.products.some(p => p.company === c.id));
  $('#cmpSlots').innerHTML = [0, 1, 2].map(i => {
    const pid = S.ui.cmp[i], p = S.products.find(x => x.id === pid);
    const co = p ? p.company : S.cmpCo[i];
    const coList = cos.filter(c => coOk(c.id) || c.id === co);
    const prods = co ? C.sortProducts(S.products.filter(x => x.company === co), 'name', S.rank, S.today) : [];
    return `<div class="slot${p ? ' on' : ''}"><b>상품 ${i + 1}</b>
      <select data-slot-co="${i}" aria-label="상품 ${i + 1} 보험사"><option value="">보험사 고르기</option>${coList.map(c => `<option value="${esc(c.id)}"${c.id === co ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <select data-slot="${i}" aria-label="상품 ${i + 1} 상품"${co ? '' : ' disabled'}><option value="">${co ? '상품 고르기' : '보험사를 먼저 고르세요'}</option>${prods.map(x => `<option value="${esc(x.id)}"${x.id === pid ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>`;
  }).join('');
}
function renderCompare() {
  renderSlots();
  const fams = C.compareFamilies(S.products);
  $('#cmpQuick').innerHTML = `<option value="">보험 종류로 빠르게 비교 (3개 자동 채우기)</option>` + fams.map(f => `<option value="${esc(f.family)}">${esc(f.family)} · ${f.companies}개사 ${f.products}개 상품</option>`).join('');
  const list = cmpProducts();
  if (!list.length) {
    $('#cmpOut').innerHTML = `<div class="cmp-empty"><b>비교할 상품을 고르세요. 최대 3개까지 나란히 비교합니다.</b><ol><li>위 칸에서 보험사와 상품을 고르거나</li><li>보험 종류(예: 건강보험, 종신보험)를 고르면 서로 다른 보험사 상품 3개를 자동으로 채웁니다.</li><li>약관 탭 상품 카드의 <b>+ 비교</b> 버튼으로도 담을 수 있습니다.</li></ol></div>`;
    return;
  }
  const NA = '<span class="na">공개 자료에 없음</span>';
  let hidden = 0;
  const row = (label, fn) => { const cells = list.map(fn); if (cells.every(x => !x)) { hidden++; return ''; } return `<tr><th scope="row">${esc(label)}</th>${cells.map(x => `<td>${x || NA}</td>`).join('')}</tr>`; };
  const sec = t => `<tr class="sec"><th colspan="${list.length + 1}" scope="colgroup">${esc(t)}</th></tr>`;
  const ul = a => a.length ? `<ul>${a.map(x => `<li>${x}</li>`).join('')}</ul>` : '';
  const relOf = p => S.cases.filter(c => c.relatedProduct === p.id);
  const flagTxt = p => { const f = C.flags(p, S.today, S.diff); return f.isNew ? ' · NEW (30일 내 출시)' : f.isChanged ? ' · 30일 내 변경' : ''; };
  const kw = C.compareKeywords(list);
  const body = sec('기본 정보')
    + row('보험사', p => `${esc(coName(p.company))}<br><span class="amt">${esc(S.cmap[p.company]?.type || '')}</span>`)
    + row('보험 종류', p => esc(p.category))
    + row('판매 상태', p => esc(p.status) + esc(flagTxt(p)))
    + row('출시·발표', p => p.launchDate ? `${esc(p.launchDate)}<br><span class="amt">${esc(p.dateLabel || '출시')}</span>` : '')
    + row('최종 개정', p => p.updatedAt && p.updatedAt !== p.launchDate ? esc(p.updatedAt) : '')
    + row('가입나이', p => esc(p.joinAge)) + row('보험기간', p => esc(p.period)) + row('납입기간', p => esc(p.payPeriod))
    + sec('보장 내용')
    + row('주요 보장·특징', p => ul((p.coverages || []).map(c => `<b>${esc(c.name)}</b>${c.amount ? ` <span class="amt">${esc(c.amount)}</span>` : ''}`)))
    + row('보장 수', p => (p.coverages || []).length ? `${p.coverages.length}개 항목` : '')
    + row('보상하지 않는 사항', p => ul((p.exclusions || []).map(esc)))
    + sec('약관·판례')
    + row('약관 주요 조항', p => ul((p.clauses || []).map(c => esc(c.no))))
    + row('적용 법령·표준약관', p => ul((p.standards || []).map(id => S.products.find(x => x.id === id)).filter(Boolean).map(x => `<a href="#" data-open-p="${esc(x.id)}">${esc(x.name)}</a>`)))
    + row('관련 판례·사례', p => { const r = relOf(p); return r.length ? `${r.length}건<ul>${r.map(c => `<li><a href="#" data-open-c="${esc(c.id)}">${esc(c.title)}</a> <span class="amt">${esc(c.result)}</span></li>`).join('')}</ul>` : ''; })
    + row('약관 원문', p => { const co = S.cmap[p.company] || {}; return co.pubCo || co.pub ? `<a class="terms-go" href="${esc(co.pubCo || co.pub)}" target="_blank" rel="noopener" data-copy="${esc(p.name)}">약관 보기</a>` : ''; })
    + row('출처', p => p.source ? `<a href="${esc(p.source)}" target="_blank" rel="noopener">출처 기사</a>` : '')
    + (list.length > 1 && kw.length ? sec(`보장 키워드 비교 (✓ 있음 · — 없음 · 공통 ${kw.filter(k => k.n === list.length).length}개)`)
      + kw.map(k => `<tr${k.n === list.length ? ' class="common"' : ''}><th scope="row">${esc(k.tag)}</th>${k.has.map(h => h ? '<td class="y">✓</td>' : '<td class="na">—</td>').join('')}</tr>`).join('') : '');
  const head = `<thead><tr><th scope="col">항목</th>${list.map(p => `<th scope="col"><span class="co">${esc(coName(p.company))}</span><button type="button" class="pn" data-open-p="${esc(p.id)}">${esc(p.name)}</button><br><button type="button" class="rm" data-cmp-rm="${esc(p.id)}" aria-label="${esc(p.name)} 비교에서 빼기">빼기 ×</button></th>`).join('')}</tr></thead>`;
  const fam = C.catFamily(list[0].category);
  const sugg = list.length < 3 ? S.products.filter(p => p.company !== 'common' && !S.ui.cmp.includes(p.id) && C.catFamily(p.category) === fam)
    .sort((a, b) => (coOk(b.company) ? 1 : 0) - (coOk(a.company) ? 1 : 0) || (list.some(x => x.company === a.company) ? 1 : 0) - (list.some(x => x.company === b.company) ? 1 : 0) || String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 6) : [];
  $('#cmpOut').innerHTML = `<div class="cmp-wrap"><table class="cmp"><colgroup><col class="k">${list.map(() => '<col>').join('')}</colgroup>${head}<tbody>${body}</tbody></table></div>
    <p class="cmp-note">보험사 출시 발표·보도 기준 요약입니다. ${hidden ? `세 상품 모두 자료가 없는 항목 ${hidden}개는 숨겼습니다. ` : ''}가입 조건, 보장금액, 면책은 <b>약관 보기</b>로 원문을 확인하세요. 키워드는 상품마다 정리한 검색 태그 기준입니다.</p>
    ${sugg.length ? `<div class="sugg"><h3>같은 종류(${esc(fam)}) 상품 더 담기</h3><div class="rel">${sugg.map(p => `<button type="button" data-cmp-add="${esc(p.id)}">+ ${esc(coName(p.company))} · ${esc(p.name)}</button>`).join('')}</div></div>` : ''}`;
}

function render() {
  if (!S.loaded) return;
  renderSync(); renderKpis(); renderBanner(); renderCoPick();
  for (const v of TABS) $(`#view-${v}`).hidden = S.tab !== v;
  document.querySelectorAll('[data-tab]').forEach(a => a.dataset.tab === S.tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  const n = cmpProducts().length; $('#cmpBadge').hidden = !n; $('#cmpBadge').textContent = n;
  if (S.tab === 'terms') renderTerms(); else if (S.tab === 'compare') renderCompare(); else renderCases();
}

/* ---------- 상세 대화상자 ---------- */
const dlg = $('#dlg');
function openDlg(html) { $('#dlgBody').innerHTML = html; if (!dlg.open) { try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); } } $('#dlgBody').scrollTop = 0; dlg.scrollTop = 0; }
function closeDlg() { try { dlg.close(); } catch { dlg.removeAttribute('open'); } }
const head = (co, title, badges) => `<div class="dh"><div><div class="co">${co}</div><h2>${title}</h2>${badges ? `<div class="badges" style="margin-top:8px">${badges}</div>` : ''}</div><button type="button" data-close>닫기</button></div>`;
const fact = (k, v) => v ? `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>` : '';

const termsLink = (p, co) => p.company !== 'common' && (co.pubCo || co.pub)
  ? `<a class="terms-go" href="${esc(co.pubCo || co.pub)}" target="_blank" rel="noopener" data-copy="${esc(p.name)}">약관 보기 (${esc(co.name)} 상품공시실)</a>` : '';
function showProduct(id) {
  const p = S.products.find(x => x.id === id); if (!p) return;
  const q = S.ui.qTerms, h = s => C.highlight(s, q);
  const refs = [p.id, ...(p.standards || [])];
  const rel = S.cases.filter(c => refs.includes(c.relatedProduct));
  const stds = (p.standards || []).map(id => S.products.find(x => x.id === id)).filter(Boolean);
  const users = p.company === 'common' ? S.products.filter(x => (x.standards || []).includes(p.id)) : [];
  const co = S.cmap[p.company] || {};
  openDlg(head(`${esc(coName(p.company))} · ${esc(p.category)}`, h(p.name), productBadges(p)) + `<div class="db">
    <dl class="facts">${fact('상태', esc(p.status))}${p.version ? fact('버전', 'v' + esc(p.version)) : ''}${fact(p.dateLabel || '출시일', esc(p.launchDate))}${p.updatedAt && p.updatedAt !== p.launchDate ? fact('최종 개정', esc(p.updatedAt)) : ''}${fact('가입나이', esc(p.joinAge))}${fact('보험기간', esc(p.period))}${fact('납입기간', esc(p.payPeriod))}</dl>
    ${termsLink(p, co) ? `<div class="acts top">${termsLink(p, co)}</div>` : ''}
    ${(p.coverages || []).length ? `<h3>${p.company === 'common' ? '핵심 기준' : '주요 보장·특징'}</h3>
    <table class="stack"><thead><tr><th>담보·특징</th><th>내용</th><th>금액·비율</th></tr></thead><tbody>${p.coverages.map(c => `<tr><td data-l="담보·특징"><b>${h(c.name)}</b></td><td data-l="내용">${h(c.trigger)}</td><td data-l="금액·비율">${c.amount ? h(c.amount) : '<span class="sub">원문 확인</span>'}</td></tr>`).join('')}</tbody></table>` : ''}
    ${(p.exclusions || []).length ? `<h3>보상하지 않는 사항</h3><ul class="plain">${p.exclusions.map(x => `<li>${h(x)}</li>`).join('')}</ul>` : ''}
    ${(p.clauses || []).length ? `<h3>${p.company === 'common' ? '조항' : '약관 주요 조항'}</h3>${p.clauses.map(c => `<p class="clause"><b>${h(c.no)}</b>${h(c.text)}</p>`).join('')}` : ''}
    ${stds.length ? `<h3>적용 법령·표준약관</h3><div class="rel">${stds.map(x => `<button type="button" data-open-p="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>` : ''}
    ${users.length ? `<h3>이 기준이 적용되는 상품 (${users.length}개)</h3><div class="rel">${users.map(x => `<button type="button" data-open-p="${esc(x.id)}">${esc(coName(x.company))} · ${esc(x.name)}</button>`).join('')}</div>` : ''}
    <h3>이력</h3><ol class="tl">${(p.history || []).map(x => `<li><b>${esc(x.date || '-')}</b><span>${x.version ? 'v' + esc(x.version) : ''}</span><span>${h(x.summary)}</span></li>`).join('')}</ol>
    <h3>관련 판례·사례 (${rel.length}건)</h3>
    <div class="rel">${rel.map(c => `<button type="button" data-open-c="${esc(c.id)}">${esc(coName(c.company))} · ${esc(c.title)} — ${esc(c.result)}</button>`).join('') || '<p class="sub">연결된 판례가 없습니다.</p>'}</div>
    <p class="sub" style="margin-top:16px">${p.company === 'common' ? '법령·표준약관 요약입니다. 정확한 문언은 법령 원문을 확인하세요.' : '보험사 출시 발표·보도 내용 기준 요약입니다. 보장금액, 면책, 감액 조건은 약관 원문을 확인하세요.'}</p>
    ${p.company !== 'common' && (co.pubCo || co.pub) ? `<p class="terms-tip">약관 보기를 누르면 상품명 <b>${esc(p.name)}</b>이(가) 복사되고 ${esc(co.name)} 상품공시실이 열립니다. 공시실 검색창에 붙여넣기만 하면 약관 PDF를 찾을 수 있습니다.</p>` : ''}
    <div class="acts">${termsLink(p, co)}${p.source ? `<a href="${esc(p.source)}" target="_blank" rel="noopener">${p.company === 'common' ? '원문 보기' : '출처 기사'}</a>` : ''}${co.site ? `<a href="${esc(co.site)}" target="_blank" rel="noopener">${esc(co.name)} 홈페이지</a>` : ''}${p.company !== 'common' ? `<button type="button" data-cmp-tg="${esc(p.id)}" aria-pressed="${S.ui.cmp.includes(p.id)}">${S.ui.cmp.includes(p.id) ? '비교에 담김 ✓' : '비교에 담기'}</button>` : ''}<button type="button" data-edit-p="${esc(p.id)}">약관 수정·개정 등록</button></div>
  </div>`);
}
function showCase(id) {
  const c = S.cases.find(x => x.id === id); if (!c) return;
  const q = S.ui.qCases, h = s => C.highlight(s, q);
  const p = S.products.find(x => x.id === c.relatedProduct);
  openDlg(head(`${esc(coName(c.company))} · ${esc(c.kind)} · ${esc(c.category)}`, h(c.title), resLabel(c.result).replace('class="res"', 'class="b" style="background:#fff;color:#10201c"')) + `<div class="db">
    <dl class="facts">${fact('구분', esc(c.kind))}${fact('결과', resLabel(c.result))}${fact('기관', h(c.org))}${fact(c.dateLabel || '일자', esc(c.dateText || c.date))}${fact('사건·관리번호', h(c.caseNo))}${fact('인정 금액', c.amount ? esc(Number(c.amount).toLocaleString('ko-KR')) + '원' : '')}</dl>
    <h3>사실관계</h3><p class="para">${h(c.facts)}</p>
    <h3>쟁점</h3><p class="para">${h(c.issue)}</p>
    <h3>판단</h3><p class="para">${h(c.decision)}</p>
    <h3>시사점</h3><ul class="plain">${(c.points || []).map(x => `<li>${h(x)}</li>`).join('')}</ul>
    ${p ? `<h3>${p.company === 'common' ? '관련 법령·표준약관' : '관련 상품 약관'}</h3><div class="rel"><button type="button" data-open-p="${esc(p.id)}">${esc(coName(p.company))} · ${esc(p.name)}</button></div>` : ''}
    <div class="acts">${c.source ? `<a href="${esc(c.source)}" target="_blank" rel="noopener">출처 원문 (판결문·보도)</a>` : ''}<a href="https://glaw.scourt.go.kr" target="_blank" rel="noopener">대법원 종합법률정보</a><button type="button" data-edit-c="${esc(c.id)}">사례 수정</button></div>
  </div>`);
}

/* ---------- 등록·수정 ---------- */
const coOptions = cur => S.sorted.map(c => `<option value="${esc(c.id)}"${c.id === cur ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
const opts = (vals, cur) => vals.map(v => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
const dl = (id, vals) => `<datalist id="${id}">${vals.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;

function editProduct(id) {
  const p = S.products.find(x => x.id === id);
  const isNew = !p, v = p || { company: S.ui.cos[0] || S.sorted[0]?.id, status: '판매중', launchDate: S.today, version: '1.0', coverages: [], exclusions: [], clauses: [], tags: [] };
  openDlg(head(isNew ? '신규 상품 등록' : `${esc(coName(v.company))}${v.version ? ` · v${esc(v.version)} → v${esc(C.bumpVersion(v.version))}` : ' · 개정 등록'}`, isNew ? '보험상품 약관 등록' : esc(v.name)) + `<div class="db"><form class="ed" id="fP">
    <div class="two"><label>보험사<select id="eCo">${coOptions(v.company)}</select></label>
    <label>분류<input id="eCat" list="cats" value="${esc(v.category || '')}" required></label></div>
    <label>상품명<input id="eName" value="${esc(v.name || '')}" required></label>
    <div class="two"><label>판매 상태<select id="eSt">${opts([...new Set(['판매중', '판매중지', v.status].filter(Boolean))], v.status)}</select></label>
    <label>출시일<input id="eLaunch" type="date" value="${esc(v.launchDate || '')}"></label></div>
    <div class="two"><label>보험기간<input id="ePer" value="${esc(v.period || '')}"></label><label>가입나이<input id="eAge" value="${esc(v.joinAge || '')}"></label></div>
    <label>주요 보장 <small>한 줄에 하나: 담보명 | 지급사유 | 지급금액</small><textarea id="eCov">${esc(C.rowsText(v.coverages, ['name', 'trigger', 'amount']))}</textarea></label>
    <label>보상하지 않는 사항 <small>한 줄에 하나</small><textarea id="eExc">${esc((v.exclusions || []).join('\n'))}</textarea></label>
    <label>약관 주요 조항 <small>한 줄에 하나: 조항 | 내용</small><textarea id="eCl">${esc(C.rowsText(v.clauses, ['no', 'text']))}</textarea></label>
    <div class="two"><label>검색 태그 <small>쉼표로 구분</small><input id="eTags" value="${esc((v.tags || []).join(', '))}"></label>
    <label>약관 원문 링크<input id="eSrc" type="url" value="${esc(v.source || S.cmap[v.company]?.pub || '')}"></label></div>
    <label>${isNew ? '출시 내용 요약' : '변경 내용 요약 (개정 이력에 기록)'}<input id="eSum" ${isNew ? '' : 'required'} placeholder="${isNew ? '예: 신규 출시' : '예: 통원 한도 상향, 면책 조항 문구 변경'}"></label>
    <p class="err" id="eErr"></p>
    <div class="acts"><button class="primary" type="submit">${isNew ? '등록' : '개정 저장'}</button>${isNew ? '' : `<button type="button" class="danger" data-del-p="${esc(v.id)}">삭제</button>`}<button type="button" data-close>취소</button></div>
    ${dl('cats', uniq(S.products.map(x => x.category)))}
  </form></div>`);
  $('#fP').addEventListener('submit', async e => {
    e.preventDefault();
    const val = id => $(id).value.trim();
    const today = C.todayStr();
    const o = {
      id: p?.id || C.slug('p'), company: val('#eCo'), name: val('#eName'), category: val('#eCat'), status: val('#eSt'),
      launchDate: val('#eLaunch'), period: val('#ePer'), joinAge: val('#eAge'),
      coverages: C.parseRows($('#eCov').value, ['name', 'trigger', 'amount']), exclusions: $('#eExc').value.split('\n').map(s => s.trim()).filter(Boolean),
      clauses: C.parseRows($('#eCl').value, ['no', 'text']), tags: val('#eTags').split(',').map(s => s.trim()).filter(Boolean), source: val('#eSrc'), sample: false
    };
    if (isNew) { o.version = '1.0'; o.updatedAt = today; o.history = [{ version: '1.0', date: today, summary: val('#eSum') || '신규 출시' }]; }
    else { o.version = p.version ? C.bumpVersion(p.version) : ''; o.updatedAt = today; o.dateLabel = p.dateLabel; o.standards = p.standards || []; o.payPeriod = p.payPeriod || ''; o.history = [{ version: o.version, date: today, summary: val('#eSum') }, ...(p.history || [])]; }
    if (isNew) { o.dateLabel = '출시'; o.standards = []; o.payPeriod = ''; }
    const errs = C.validate('products', [o], S.companies.map(c => c.id));
    if (errs.length) { $('#eErr').textContent = errs.join(', '); return; }
    if (await save('products', o)) { closeDlg(); toast(isNew ? `신규 상품 등록: ${o.name}` : `약관 개정 저장: ${o.name} v${o.version}`); }
  });
}

function editCase(id) {
  const c = S.cases.find(x => x.id === id);
  const isNew = !c, v = c || { company: S.ui.cos[0] || S.sorted[0]?.id, kind: '보상사례', result: '지급', date: S.today, points: [], tags: [] };
  const prodOpts = `<option value="">(없음)</option>` + C.sortProducts(S.products, 'company', S.rank, S.today).map(p => `<option value="${esc(p.id)}"${p.id === v.relatedProduct ? ' selected' : ''}>${esc(coName(p.company))} · ${esc(p.name)}</option>`).join('');
  openDlg(head(isNew ? '신규 사례 등록' : esc(coName(v.company)), isNew ? '보상 사례·판례 등록' : esc(v.title)) + `<div class="db"><form class="ed" id="fC">
    <div class="two"><label>보험사<select id="eCo">${coOptions(v.company)}</select></label><label>구분<select id="eKind">${opts(['보상사례', '분쟁조정', '판례'], v.kind)}</select></label></div>
    <label>제목<input id="eTitle" value="${esc(v.title || '')}" required></label>
    <div class="two"><label>분류<input id="eCat" list="ccats" value="${esc(v.category || '')}" required></label><label>결과<select id="eRes">${opts(['지급', '일부지급', '부지급'], v.result)}</select></label></div>
    <div class="two"><label>일자<input id="eDate" type="date" value="${esc(v.date)}" required></label><label>기관 (법원·위원회·보상팀)<input id="eOrg" value="${esc(v.org || '')}"></label></div>
    <div class="two"><label>사건·관리번호<input id="eNo" value="${esc(v.caseNo || '')}"></label><label>인정 금액 (원)<input id="eAmt" type="number" min="0" inputmode="numeric" value="${esc(v.amount ?? '')}"></label></div>
    <label>사실관계<textarea id="eFacts">${esc(v.facts || '')}</textarea></label>
    <label>쟁점<textarea id="eIssue">${esc(v.issue || '')}</textarea></label>
    <label>판단<textarea id="eDec">${esc(v.decision || '')}</textarea></label>
    <label>시사점 <small>한 줄에 하나</small><textarea id="ePts">${esc((v.points || []).join('\n'))}</textarea></label>
    <div class="two"><label>관련 상품<select id="eRel">${prodOpts}</select></label><label>검색 태그 <small>쉼표로 구분</small><input id="eTags" value="${esc((v.tags || []).join(', '))}"></label></div>
    <label>원문 링크<input id="eSrc" type="url" value="${esc(v.source || '')}"></label>
    <p class="err" id="eErr"></p>
    <div class="acts"><button class="primary" type="submit">${isNew ? '등록' : '저장'}</button>${isNew ? '' : `<button type="button" class="danger" data-del-c="${esc(v.id)}">삭제</button>`}<button type="button" data-close>취소</button></div>
    ${dl('ccats', uniq(S.cases.map(x => x.category)))}
  </form></div>`);
  $('#fC').addEventListener('submit', async e => {
    e.preventDefault();
    const val = id => $(id).value.trim();
    const amt = val('#eAmt');
    const o = { id: c?.id || C.slug('c'), company: val('#eCo'), kind: val('#eKind'), category: val('#eCat'), title: val('#eTitle'), date: val('#eDate'), org: val('#eOrg'),
      caseNo: val('#eNo'), result: val('#eRes'), amount: amt ? Number(amt) : null, facts: val('#eFacts'), issue: val('#eIssue'), decision: val('#eDec'),
      points: $('#ePts').value.split('\n').map(s => s.trim()).filter(Boolean), tags: val('#eTags').split(',').map(s => s.trim()).filter(Boolean),
      relatedProduct: val('#eRel') || null, source: val('#eSrc') || null, updatedAt: C.todayStr(), sample: false };
    const errs = C.validate('cases', [o], S.companies.map(x => x.id));
    if (errs.length) { $('#eErr').textContent = errs.join(', '); return; }
    if (await save('cases', o)) { closeDlg(); toast(isNew ? `사례 등록: ${o.title}` : `사례 저장: ${o.title}`); }
  });
}

const clean = o => { const { _local, ...r } = o; return r; };
async function putServer(kind, list) {
  const body = kind === 'products' ? { meta: S.meta, products: list } : { meta: S.meta, cases: list };
  const r = await fetch(api(`api/${kind === 'products' ? 'terms' : 'cases'}`), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`);
}
async function save(kind, obj, del) {
  try {
    if (S.server) {
      const base = (kind === 'products' ? S.baseProducts : S.baseCases).map(clean);
      const i = base.findIndex(x => x.id === obj.id);
      if (del) { if (i >= 0) base.splice(i, 1); } else if (i >= 0) base[i] = clean(obj); else base.push(clean(obj));
      await putServer(kind, base);
      if (S.local[kind][obj.id]) { delete S.local[kind][obj.id]; LS.set(K.local, S.local); }
      await load(false);
    } else {
      S.local[kind][obj.id] = del ? { _deleted: true } : clean(obj);
      LS.set(K.local, S.local);
      remerge();
    }
    render();
    return true;
  } catch (e) {
    toast(`저장 실패: ${e.message}`);
    return false;
  }
}

/* ---------- 데이터 관리 ---------- */
function download(name, text) {
  try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); } catch { toast('이 환경에서는 파일 저장이 막혀 있습니다. 복사를 사용하세요.'); }
}
const exportJSON = kind => JSON.stringify(kind === 'products' ? { meta: { ...S.meta, updatedAt: new Date().toISOString() }, products: S.products.map(clean) } : { meta: { ...S.meta, updatedAt: new Date().toISOString() }, cases: S.cases.map(clean) }, null, 1);
function showData() {
  const nLocal = Object.keys(S.local.products).length + Object.keys(S.local.cases).length;
  openDlg(head('데이터 관리', '업데이트 · 가져오기 · 내보내기') + `<div class="db">
    <dl class="facts">${fact('연결 상태', S.server ? '서버 연결 (모든 기기 공유)' : '단독 모드 (이 기기만)')}${fact('데이터 기준', esc((S.meta.updatedAt || '').slice(0, 16).replace('T', ' ')))}${fact('상품 / 사례', `${S.products.length} / ${S.cases.length}`)}${fact('이 기기 수정', nLocal + '건')}</dl>
    <h3>업데이트 방법</h3>
    <ul class="plain">
      <li><b>앱에서 바로</b>: 약관 탭의 <b>상품 등록</b>으로 신상품을 추가하고, 상품 상세의 <b>약관 수정·개정 등록</b>으로 변경 약관을 기록합니다. 버전과 개정 이력이 자동으로 쌓이고 NEW·변경 표시가 붙습니다.</li>
      <li><b>파일로 일괄</b>: <code>data/terms.json</code>, <code>data/cases.json</code>을 교체하거나 아래 가져오기를 쓰면, 열려 있는 모든 화면이 30초 안에 새 내용을 표시합니다.</li>
      <li>서버(<code>실행.bat</code>)로 열면 저장 내용이 파일에 기록되어 PC와 휴대폰이 같은 데이터를 봅니다.</li>
    </ul>
    <h3>동기화 서버 (PC 연결)</h3>
    <p class="para">PC에서 <code>실행.bat</code>을 켜고 표시된 주소(예: http://192.168.0.10:8000)를 넣으면, 이 기기도 PC와 같은 데이터를 보고 저장합니다. 비워 두면 ${IS_APP ? '앱에 내장된 데이터' : '이 페이지의 데이터'}를 씁니다.</p>
    <div class="acts" style="margin-top:0"><input id="baseUrl" type="url" inputmode="url" placeholder="http://192.168.0.10:8000" value="${esc(S.base)}" style="flex:1 1 240px;min-height:44px;border:1px solid var(--line);border-radius:10px;padding:0 12px;background:var(--bg)"><button type="button" id="saveBase">연결</button>${S.base ? '<button type="button" id="clearBase">연결 해제</button>' : ''}</div>
    <h3>내보내기</h3>
    <div class="acts" style="margin-top:0"><button type="button" data-copy="products">약관 JSON 복사</button><button type="button" data-copy="cases">사례 JSON 복사</button><button type="button" data-dl="products">terms.json 저장</button><button type="button" data-dl="cases">cases.json 저장</button></div>
    <h3>가져오기</h3>
    <p class="para">terms.json 또는 cases.json 형식 파일을 선택하면 같은 id는 갱신, 새 id는 추가됩니다.</p>
    <input id="imp" type="file" accept=".json,application/json">
    <p class="err" id="impErr"></p>
    <div class="acts">${nLocal ? '<button type="button" class="danger" id="resetLocal">이 기기 수정 내용 지우기</button>' : ''}<button type="button" id="resetSeen">NEW·변경 표시 기준 초기화</button><button type="button" data-close>닫기</button></div>
  </div>`);
  $('#imp').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      const kind = Array.isArray(j.products) ? 'products' : Array.isArray(j.cases) ? 'cases' : null;
      if (!kind) throw new Error('products 또는 cases 배열이 없습니다');
      const items = j[kind];
      const errs = C.validate(kind, items, S.companies.map(c => c.id));
      if (errs.length) throw new Error(errs.slice(0, 3).join(', '));
      if (S.server) {
        const base = (kind === 'products' ? S.baseProducts : S.baseCases).map(clean);
        for (const it of items) { const i = base.findIndex(x => x.id === it.id); if (i >= 0) base[i] = it; else base.push(it); }
        await putServer(kind, base); await load(false);
      } else { for (const it of items) S.local[kind][it.id] = it; LS.set(K.local, S.local); remerge(); }
      render(); closeDlg(); toast(`${items.length}건 가져오기 완료`);
    } catch (err) { $('#impErr').textContent = `가져오기 실패: ${err.message}`; }
  });
}

/* ---------- 업데이트 확인 ---------- */
async function check(manual) {
  try {
    S.server = await detectServer();
    const ch = await load(false);
    render();
    if (ch && (ch.added || ch.changed || ch.cases)) toast(`업데이트 반영: ${[ch.added && `신규 상품 ${ch.added}`, ch.changed && `약관 변경 ${ch.changed}`, ch.cases && `사례 ${ch.cases}`].filter(Boolean).join(' · ')}건`);
    else if (manual) toast('최신 상태입니다');
  } catch (e) { if (manual) toast(`확인 실패: ${e.message}`); }
}

/* ---------- 이벤트 ---------- */
function setTab(t) { const n = TABS.includes(t) ? t : 'terms'; if (n !== S.tab) $('#scroller').scrollTop = 0; S.tab = n; render(); }
const onHash = () => setTab(location.hash.replace('#', ''));
window.addEventListener('hashchange', onHash);

const bindInput = (sel, key) => {
  const el = $(sel); el.value = S.ui[key] || '';
  let t; el.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { S.ui[key] = el.value; saveUI(); render(); }, 120); });
};
bindInput('#qTerms', 'qTerms'); bindInput('#qCases', 'qCases');
for (const [sel, key] of [['#fCat', 'fCat'], ['#fStatus', 'fStatus'], ['#sTerms', 'sTerms'], ['#fKind', 'fKind'], ['#fResult', 'fResult'], ['#fCaseCat', 'fCaseCat'], ['#sCases', 'sCases']])
  $(sel).addEventListener('change', e => { S.ui[key] = e.target.value; saveUI(); render(); });

document.addEventListener('click', async e => {
  const cp = e.target.closest('a[data-copy]');
  if (cp) { copyText(cp.dataset.copy).then(ok => toast(ok ? `상품명 복사됨: ${cp.dataset.copy} — 공시실 검색창에 붙여넣으세요` : `공시실에서 '${cp.dataset.copy}'을(를) 검색하세요`)); return; }
  const t = e.target.closest('button,[data-p],[data-c],a[data-open-p],a[data-open-c]'); if (!t) return;
  if (t.tagName === 'A') e.preventDefault();
  const d = t.dataset;
  if (d.cot) { const c = S.ui.cos, i = c.indexOf(d.cot); if (i >= 0) c.splice(i, 1); else c.push(d.cot); saveUI(); render(); return; }
  if (d.cosel) { S.ui.cos = d.cosel === 'none' ? [] : S.sorted.filter(c => c.type === d.cosel).map(c => c.id); saveUI(); render(); return; }
  if (d.cmpTg || d.cmpAdd) {
    const id = d.cmpTg || d.cmpAdd, r = cmpToggle(id); if (r === null) return;
    if (t.closest('dialog')) { t.setAttribute('aria-pressed', r); t.textContent = r ? '비교에 담김 ✓' : '비교에 담기'; }
    render(); toast(r ? `비교에 담았습니다 (${cmpProducts().length}/3) · 상품 비교 탭에서 확인` : '비교에서 뺐습니다'); return;
  }
  if (d.cmpRm) { const i = S.ui.cmp.indexOf(d.cmpRm); if (i >= 0) { S.ui.cmp[i] = ''; S.cmpCo && (S.cmpCo[i] = ''); } saveUI(); render(); return; }
  if (d.more !== undefined) { const top = Number(d.more) === 0; S.caseTier = Number(d.more); render(); if (top) $('#countCases').scrollIntoView({ block: 'start' }); return; }
  if (d.p) return showProduct(d.p);
  if (d.c) return showCase(d.c);
  if (d.openP) return showProduct(d.openP);
  if (d.openC) return showCase(d.openC);
  if (d.editP) return editProduct(d.editP);
  if (d.editC) return editCase(d.editC);
  if (d.close !== undefined) return closeDlg();
  if (d.delP || d.delC) {
    if (t.dataset.armed !== '1') { t.dataset.armed = '1'; t.textContent = '한 번 더 누르면 삭제'; return; }
    const kind = d.delP ? 'products' : 'cases', id = d.delP || d.delC;
    const obj = (kind === 'products' ? S.products : S.cases).find(x => x.id === id);
    if (obj && await save(kind, obj, true)) { closeDlg(); toast('삭제했습니다'); }
    return;
  }
  if (d.copy) { try { await navigator.clipboard.writeText(exportJSON(d.copy)); toast('복사했습니다'); } catch { toast('복사가 막혀 있습니다. 파일 저장을 사용하세요.'); } return; }
  if (d.dl) return download(d.dl === 'products' ? 'terms.json' : 'cases.json', exportJSON(d.dl));
  switch (t.id) {
    case 'btnRefresh': return check(true);
    case 'cpToggle': S.cpOpen = !S.cpOpen; render(); return;
    case 'cpDone': S.cpOpen = false; render(); $('#coPick').scrollIntoView({ block: 'start' }); return;
    case 'cmpClear': S.ui.cmp = ['', '', '']; S.cmpCo = ['', '', '']; saveUI(); render(); return toast('비교를 비웠습니다');
    case 'btnData': return showData();
    case 'btnAddProduct': return editProduct(null);
    case 'btnAddCase': return editCase(null);
    case 'bnOk': markSeen(); if (S.ui.fStatus === 'since') S.ui.fStatus = ''; $('#fStatus option[value=since]')?.remove(); saveUI(); render(); return toast('확인 완료');
    case 'bnView': S.tab = 'terms'; S.ui.fStatus = 'since'; S.ui.cos = []; S.ui.qTerms = ''; $('#qTerms').value = ''; saveUI(); history.replaceState(null, '', '#terms'); render(); return;
    case 'resetLocal': S.local = { products: {}, cases: {} }; LS.del(K.local); remerge(); render(); closeDlg(); return toast('이 기기 수정 내용을 지웠습니다');
    case 'resetSeen': markSeen(); render(); closeDlg(); return toast('현재 상태를 기준으로 저장했습니다');
    case 'saveBase': case 'clearBase': {
      const v = t.id === 'clearBase' ? '' : $('#baseUrl').value.trim();
      if (v && !/^https?:\/\/[^\s]+$/i.test(v)) return toast('http:// 로 시작하는 주소를 넣어 주세요');
      S.base = v; S.baseFailed = false; LS.set(K.base, v); closeDlg();
      await check(false);
      return toast(!v ? '연결을 해제했습니다' : S.server ? '동기화 서버에 연결했습니다' : '서버에 연결하지 못해 내장 데이터를 씁니다');
    }
  }
});
document.addEventListener('change', e => {
  const el = e.target, d = el.dataset || {};
  if (d.slotCo !== undefined) {
    const i = +d.slotCo; S.cmpCo ||= ['', '', '']; S.cmpCo[i] = el.value;
    const cur = S.products.find(p => p.id === S.ui.cmp[i]);
    if (cur && cur.company !== el.value) S.ui.cmp[i] = '';
    const only = S.products.filter(p => p.company === el.value);
    if (el.value && only.length === 1 && !S.ui.cmp.includes(only[0].id)) S.ui.cmp[i] = only[0].id;
    saveUI(); render(); return;
  }
  if (d.slot !== undefined) {
    const i = +d.slot, v = el.value;
    S.ui.cmp = S.ui.cmp.map((x, j) => j !== i && x === v ? '' : x); S.ui.cmp[i] = v;
    saveUI(); render(); return;
  }
  if (el.id === 'cmpQuick' && el.value) {
    const fam = el.value, ids = C.pickCompare(S.products, fam, S.ui.cos, S.rank);
    S.ui.cmp = [0, 1, 2].map(i => ids[i] || ''); S.cmpCo = ['', '', ''];
    saveUI(); render(); toast(`${fam} ${ids.length}개 상품을 비교합니다`);
  }
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.card')) { e.preventDefault(); e.target.click(); }
});
dlg.addEventListener('click', e => { if (e.target === dlg) closeDlg(); });

// 차트 툴팁
const tip = $('#tip');
document.addEventListener('pointerover', e => { const s = e.target.closest?.('[data-tip]'); if (!s) return; tip.textContent = s.dataset.tip; tip.hidden = false; });
document.addEventListener('pointermove', e => { if (!tip.hidden) { tip.style.left = Math.min(e.clientX + 12, innerWidth - 250) + 'px'; tip.style.top = (e.clientY + 14) + 'px'; } });
document.addEventListener('pointerout', e => { if (e.target.closest?.('[data-tip]')) tip.hidden = true; });

// 다른 탭에서 기기 수정이 바뀐 경우
window.addEventListener('storage', e => { if (e.key === K.local) { S.local = Object.assign({ products: {}, cases: {} }, LS.get(K.local, {})); remerge(); render(); } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.loaded) check(false); });
setInterval(() => { if (document.visibilityState === 'visible' && S.loaded) check(false); }, POLL_MS);

// 안드로이드 앱 뒤로가기: 대화상자 → 보험사 선택 닫기 → 약관 탭 → 앱 종료
window.__appBack = () => { if (dlg.open) { closeDlg(); return true; } if (S.cpOpen) { S.cpOpen = false; render(); return true; } if (S.tab !== 'terms') { location.hash = '#terms'; return true; } return false; };

// PWA 서비스 워커 (https 또는 localhost에서만)
if (!IS_APP && 'serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  try { navigator.serviceWorker.register('sw.js').catch(() => {}); } catch {}
}

(async () => {
  S.tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'terms';
  try {
    S.server = await detectServer();
    await load(true);
    render();
  } catch (e) {
    $('#sync').textContent = '데이터를 불러오지 못했습니다';
    $('#listTerms').innerHTML = `<p class="empty">데이터 파일을 불러오지 못했습니다 (${esc(e.message)}).<br>폴더의 <b>실행.bat</b>으로 열어 주세요. 파일을 더블클릭해 열면 브라우저가 데이터 읽기를 막습니다.</p>`;
    $('#view-terms').hidden = false;
  }
})();
}
