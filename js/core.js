/* 보험 분석 – 순수 로직 (브라우저 window.Core / Node require 겸용) */
(function (root) {
  const RECENT_DAYS = 30;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s ?? '').toLowerCase().replace(/\s+/g, '');
  const terms = q => String(q ?? '').trim().split(/\s+/).filter(Boolean).map(norm);

  // 날짜: 'YYYY-MM-DD'를 로컬 날짜로 해석
  const parseDay = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
  const todayStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const daysAgo = (s, today) => { const a = parseDay(s), b = parseDay(today); return a && b ? Math.round((b - a) / 864e5) : Infinity; };
  const isRecent = (s, today) => { const d = daysAgo(s, today); return d >= 0 && d <= RECENT_DAYS; };

  // 보험사 순서: pinned(현대해상) → order
  const companyRank = companies => {
    const sorted = [...companies].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name, 'ko'));
    const rank = {}; sorted.forEach((c, i) => rank[c.id] = i);
    return { sorted, rank };
  };

  const productText = (p, cmap) => [
    cmap?.[p.company]?.name, p.name, p.category, p.status, p.version, p.period, p.joinAge, p.payPeriod, p.dateLabel,
    ...(p.coverages || []).flatMap(c => [c.name, c.trigger, c.amount]),
    ...(p.exclusions || []), ...(p.clauses || []).flatMap(c => [c.no, c.text]),
    ...(p.history || []).map(h => h.summary), ...(p.tags || [])
  ].join(' ');

  const caseText = (c, cmap) => [
    cmap?.[c.company]?.name, c.kind, c.category, c.title, c.org, c.caseNo, c.result,
    c.facts, c.issue, c.decision, ...(c.points || []), ...(c.tags || [])
  ].join(' ');

  const matches = (text, q) => { const t = terms(q); if (!t.length) return true; const h = norm(text); return t.every(x => h.includes(x)); };

  // 검색어가 처음 등장하는 문장 조각 (카드 미리보기용)
  const snippet = (fields, q) => {
    const t = terms(q); if (!t.length) return '';
    for (const f of fields) { if (f && t.some(x => norm(f).includes(x))) return f; }
    return '';
  };

  // 하이라이트: 띄어쓰기 무시 매칭을 원문 위치로 매핑
  const highlight = (text, q) => {
    const s = String(text ?? ''); const t = terms(q);
    if (!t.length) return esc(s);
    const idx = []; let flat = '';
    for (let i = 0; i < s.length; i++) if (!/\s/.test(s[i])) { flat += s[i].toLowerCase(); idx.push(i); }
    const hit = new Array(s.length).fill(false);
    for (const x of t) { let p = flat.indexOf(x); while (p >= 0) { for (let j = idx[p]; j <= idx[p + x.length - 1]; j++) hit[j] = true; p = flat.indexOf(x, p + 1); } }
    let out = '', on = false;
    for (let i = 0; i < s.length; i++) { if (hit[i] !== on) { out += hit[i] ? '<mark>' : '</mark>'; on = hit[i]; } out += esc(s[i]); }
    return on ? out + '</mark>' : out;
  };

  // 업데이트 감지용 스냅샷: id → version|updatedAt
  const snapshot = list => Object.fromEntries(list.map(p => [p.id, `${p.version}|${p.updatedAt}`]));
  const diffSnapshot = (prev, list) => {
    const added = [], changed = [];
    if (!prev) return { added, changed };
    for (const p of list) {
      if (!(p.id in prev)) added.push(p.id);
      else if (prev[p.id] !== `${p.version}|${p.updatedAt}`) changed.push(p.id);
    }
    return { added, changed };
  };

  // 상품 플래그: 신규(출시 30일 이내 또는 지난 확인 이후 추가), 변경(개정 30일 이내 또는 지난 확인 이후 변경)
  const flags = (p, today, diff) => {
    const isNew = isRecent(p.launchDate, today) || !!diff?.added?.includes(p.id);
    const isChanged = !isNew && ((isRecent(p.updatedAt, today) && p.updatedAt !== p.launchDate) || !!diff?.changed?.includes(p.id));
    return { isNew, isChanged };
  };

  const byDateDesc = k => (a, b) => String(b[k] || '').localeCompare(String(a[k] || ''));
  const sortProducts = (list, mode, rank, today) => {
    const l = [...list];
    const nf = p => { const f = flags(p, today); return f.isNew ? 0 : f.isChanged ? 1 : 2; };
    if (mode === 'updated') return l.sort((a, b) => byDateDesc('updatedAt')(a, b) || (rank[a.company] - rank[b.company]));
    if (mode === 'launch') return l.sort((a, b) => byDateDesc('launchDate')(a, b) || (rank[a.company] - rank[b.company]));
    if (mode === 'name') return l.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    return l.sort((a, b) => (rank[a.company] ?? 99) - (rank[b.company] ?? 99) || nf(a) - nf(b) || byDateDesc('updatedAt')(a, b));
  };
  const sortCases = (list, mode, rank) => {
    const l = [...list];
    if (mode === 'date') return l.sort((a, b) => byDateDesc('date')(a, b));
    return l.sort((a, b) => (rank[a.company] ?? 99) - (rank[b.company] ?? 99) || byDateDesc('date')(a, b));
  };

  // 정렬된 목록을 보험사별로 묶음 (보험사 순서 유지)
  const groupBy = (list, key = 'company') => {
    const m = new Map(); for (const x of list) { if (!m.has(x[key])) m.set(x[key], []); m.get(x[key]).push(x); } return [...m];
  };

  // 서버 데이터 + 기기 내 수정(오버레이) 병합
  const mergeLocal = (base, local) => {
    if (!local) return base.map(x => ({ ...x }));
    const out = []; const seen = new Set();
    for (const x of base) { seen.add(x.id); const o = local[x.id]; if (o?._deleted) continue; out.push(o ? { ...o, _local: true } : { ...x }); }
    for (const [id, o] of Object.entries(local)) if (!seen.has(id) && !o._deleted) out.push({ ...o, _local: true });
    return out;
  };

  const RESULTS = ['지급', '일부지급', '부지급'];
  const resultStats = (cases, rank) => {
    const m = {}; for (const c of cases) { (m[c.company] ||= { company: c.company, 지급: 0, 일부지급: 0, 부지급: 0, total: 0 }); if (RESULTS.includes(c.result)) m[c.company][c.result]++; m[c.company].total++; }
    return Object.values(m).sort((a, b) => (rank[a.company] ?? 99) - (rank[b.company] ?? 99));
  };

  const bumpVersion = v => { const m = /^(\d+)\.(\d+)$/.exec(String(v || '')); return m ? `${m[1]}.${+m[2] + 1}` : '1.0'; };
  const slug = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  // 편집기 텍스트 ↔ 구조 변환 ("항목 | 항목 | 항목" 한 줄씩)
  const parseRows = (text, keys) => String(text || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => { const parts = l.split('|').map(s => s.trim()); const o = {}; keys.forEach((k, i) => o[k] = i === keys.length - 1 ? parts.slice(i).join(' | ') : (parts[i] || '')); return o; });
  const rowsText = (rows, keys) => (rows || []).map(r => keys.map(k => r[k] || '').join(' | ')).join('\n');

  const validate = (kind, list, companyIds) => {
    const errs = []; const ids = new Set();
    for (const x of list) {
      if (!x.id) errs.push('id 없음'); else if (ids.has(x.id)) errs.push(`중복 id: ${x.id}`); ids.add(x.id);
      if (!companyIds.includes(x.company)) errs.push(`${x.id}: 알 수 없는 보험사 ${x.company}`);
      if (kind === 'products') { if (!x.name) errs.push(`${x.id}: 상품명 없음`); if (x.updatedAt && !parseDay(x.updatedAt)) errs.push(`${x.id}: 개정일 형식 오류`); if (x.launchDate && !parseDay(x.launchDate)) errs.push(`${x.id}: 출시일 형식 오류`); }
      if (kind === 'cases') { if (!x.title) errs.push(`${x.id}: 제목 없음`); if (!parseDay(x.date)) errs.push(`${x.id}: 날짜 형식 오류`); }
    }
    return errs;
  };

  // 상품 비교: 보험 종류(괄호 속 세부 구분을 뺀 분류)
  const catFamily = cat => String(cat || '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim() || '기타';
  // 종류별 빠른 비교 후보: 서로 다른 보험사 상품, 선택한 보험사 → 최근 개정순
  const pickCompare = (products, family, cos = [], rank = {}, n = 3) => {
    const pool = products.filter(p => p.company !== 'common' && catFamily(p.category) === family)
      .sort((a, b) => (cos.includes(b.company) ? 1 : 0) - (cos.includes(a.company) ? 1 : 0) || String(b.updatedAt).localeCompare(String(a.updatedAt)) || (rank[a.company] ?? 99) - (rank[b.company] ?? 99));
    const out = [], used = new Set();
    for (const p of pool) { if (out.length >= n) break; if (!used.has(p.company)) { used.add(p.company); out.push(p.id); } }
    for (const p of pool) { if (out.length >= n) break; if (!out.includes(p.id)) out.push(p.id); }
    return out;
  };
  // 비교 가능한 종류 목록: 2개 이상 보험사가 있는 종류
  const compareFamilies = products => {
    const m = {}; for (const p of products) if (p.company !== 'common') { const f = catFamily(p.category); (m[f] ||= new Set()).add(p.company); }
    return Object.entries(m).filter(([, s]) => s.size >= 2).map(([f, s]) => ({ family: f, companies: s.size, products: products.filter(p => p.company !== 'common' && catFamily(p.category) === f).length })).sort((a, b) => b.products - a.products || a.family.localeCompare(b.family, 'ko'));
  };
  // 보장 키워드 표: 상품 태그를 모아 상품마다 있는지 표시 (공통 → 많이 겹치는 순)
  const compareKeywords = (products, max = 24) => {
    const keys = new Map();
    products.forEach((p, i) => (p.tags || []).forEach(t => { const k = norm(t); if (!k) return; if (!keys.has(k)) keys.set(k, { tag: t, has: products.map(() => false) }); keys.get(k).has[i] = true; }));
    return [...keys.values()].map(x => ({ ...x, n: x.has.filter(Boolean).length })).sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag, 'ko')).slice(0, max);
  };

  const Core = { RECENT_DAYS, RESULTS, esc, catFamily, pickCompare, compareFamilies, compareKeywords, norm, terms, parseDay, todayStr, daysAgo, isRecent, companyRank, productText, caseText, matches, snippet, highlight, snapshot, diffSnapshot, flags, sortProducts, sortCases, groupBy, mergeLocal, resultStats, bumpVersion, slug, parseRows, rowsText, validate };
  if (typeof module === 'object' && module.exports) module.exports = Core; else root.Core = Core;
})(typeof self !== 'undefined' ? self : this);
