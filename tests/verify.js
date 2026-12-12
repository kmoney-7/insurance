// 데이터·로직 검증: node tests/verify.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const C = require('../js/core.js');
const root = path.join(__dirname, '..');
const read = f => JSON.parse(fs.readFileSync(path.join(root, 'data', f), 'utf8'));
let pass = 0; const ok = (name, fn) => { fn(); pass++; console.log('  ✓', name); };

const { companies } = read('companies.json'), { products } = read('terms.json'), { cases } = read('cases.json');
const ids = companies.map(c => c.id);
const { rank, sorted } = C.companyRank(companies);
const TODAY = '2026-12-12';

console.log('데이터');
ok('보험사 순서: 현대해상이 맨 위', () => assert.strictEqual(sorted[0].name, '현대해상'));
ok('상품 데이터 형식 오류 없음', () => assert.deepStrictEqual(C.validate('products', products, ids), []));
ok('사례 데이터 형식 오류 없음', () => assert.deepStrictEqual(C.validate('cases', cases, ids), []));
ok('모든 보험사에 약관 1건 이상', () => ids.forEach(id => assert(products.some(p => p.company === id), id)));
ok('샘플 데이터 없음, 모든 항목에 출처 링크', () => [...products, ...cases].forEach(x => { assert.strictEqual(x.sample, false, x.id); assert(/^https?:\/\//.test(x.source || ''), x.id); }));
ok('판례 없는 보험사 없음 (공통 제외)', () => ids.filter(id => id !== 'common' && ['hyundai','samsungfire','db','kb','meritz','hanwhagen','lotte','heungkuk','samsunglife','hanwhalife','kyobo'].includes(id)).forEach(id => assert(cases.some(c => c.company === id), id)));
ok('보험사마다 자체 상품공시실 주소 (약관 보기)', () => { for (const c of companies.filter(c => c.id !== 'common')) assert(/^https:\/\//.test(c.pubCo || ''), c.id); });
ok('보상 사례·판례: 최근 30일·최근 1년 사례 존재', () => { const age = c => C.daysAgo(c.date, TODAY); const r = cases.filter(c => age(c) >= 0 && age(c) <= 30).length, y = cases.filter(c => age(c) >= 0 && age(c) <= 365).length; assert(r >= 3, '30일 ' + r); assert(y >= 30, '1년 ' + y); assert(cases.every(c => age(c) >= 0), '미래 날짜'); });
ok('게시 월만 아는 사례는 dateText 표시', () => { for (const c of cases.filter(c => c.dateLabel === '게시')) assert(/^\d{4}년 \d{1,2}월$/.test(c.dateText || ''), c.id); });
ok('최근 30일 신상품(NEW) 존재', () => { const n = products.filter(p => C.flags(p, TODAY).isNew).map(p => p.id); assert(n.length >= 3, n.join()); });
ok('판례마다 사건번호·선고일·결과 기재', () => cases.forEach(c => { assert(c.caseNo && c.date && ['지급', '일부지급', '부지급'].includes(c.result), c.id); }));
ok('상품의 적용 법령·표준약관 링크가 실제로 존재', () => products.forEach(p => (p.standards || []).forEach(s => assert(products.some(x => x.id === s && x.company === 'common'), `${p.id}→${s}`))));
ok('판례의 관련 상품·기준 id가 실제로 존재', () => cases.forEach(c => assert(!c.relatedProduct || products.some(p => p.id === c.relatedProduct), c.id)));
ok('개정 이력 첫 항목 = 현재 버전·개정일', () => products.forEach(p => { assert.strictEqual(p.history[0].version, p.version, p.id); assert.strictEqual(p.history[0].date, p.updatedAt, p.id); }));

console.log('정렬·검색');
ok('보험사순 정렬 시 첫 그룹이 현대해상', () => { const l = C.sortProducts(products, 'company', rank, TODAY); assert.strictEqual(C.groupBy(l)[0][0], 'hyundai'); assert.strictEqual(C.sortCases(cases, 'company', rank)[0].company, 'hyundai'); });
ok('최근 개정순 정렬', () => { const l = C.sortProducts(products, 'updated', rank, TODAY); for (let i = 1; i < l.length; i++) assert(l[i - 1].updatedAt >= l[i].updatedAt); });
ok('검색: 띄어쓰기 무시 + 여러 단어 AND', () => {
  const cmap = Object.fromEntries(companies.map(c => [c.id, c]));
  const r = products.filter(p => C.matches(C.productText(p, cmap), '도수 치료'));
  assert(r.some(p => p.id === 'std-silson'));
  assert.deepStrictEqual(products.filter(p => C.matches(C.productText(p, cmap), '도수치료')).map(p => p.id), ['std-silson']);
  const r2 = products.filter(p => C.matches(C.productText(p, cmap), '현대해상 치매'));
  assert.deepStrictEqual(r2.map(p => p.id), ['hd-caredouble']);
  const r3 = cases.filter(c => C.matches(C.caseText(c, cmap), '백내장'));
  assert.deepStrictEqual(r3.map(c => c.id).sort(), ['p-cm-2022da225729', 'p-cm-2023da205487', 'p-cm-cataract', 'p-cm-varicose']);
  assert.deepStrictEqual(cases.filter(c => C.matches(C.caseText(c, cmap), '2023다283913')).map(c => c.company), ['hyundai']);
  assert.strictEqual(products.filter(p => C.matches(C.productText(p, cmap), '존재하지않는검색어')).length, 0);
});
ok('하이라이트는 HTML을 이스케이프', () => {
  assert.strictEqual(C.highlight('<b>도수 치료</b>', '도수치료'), '&lt;b&gt;<mark>도수 치료</mark>&lt;/b&gt;');
  assert.strictEqual(C.highlight('a&b', ''), 'a&amp;b');
});

console.log('신규·변경 감지');
ok('출시 30일 이내 = NEW, 개정 30일 이내 = 변경', () => {
  const mk = (l, u) => ({ id: 'x', launchDate: l, updatedAt: u });
  assert(C.flags(mk('2026-12-01', '2026-12-01'), TODAY).isNew);
  const ch = C.flags(mk('2024-01-01', '2026-11-20'), TODAY); assert(ch.isChanged && !ch.isNew);
  const old = C.flags(mk('2024-01-01', '2025-01-01'), TODAY); assert(!old.isNew && !old.isChanged);
  const none = C.flags(mk('', ''), TODAY); assert(!none.isNew && !none.isChanged);
  assert(C.flags(products.find(p => p.id === 'sl-ltc'), '2026-10-25').isNew);
});
ok('지난 확인 이후 추가/변경 감지', () => {
  const prev = C.snapshot(products);
  const next = products.map(p => p.id === 'hd-naemom' ? { ...p, version: '1.0', updatedAt: '2026-12-12' } : p).concat([{ ...products[0], id: 'hd-new-x' }]);
  const d = C.diffSnapshot(prev, next);
  assert.deepStrictEqual(d, { added: ['hd-new-x'], changed: ['hd-naemom'] });
  assert(C.flags(next.find(p => p.id === 'hd-naemom'), TODAY, d).isChanged);
});
ok('기기 수정 병합: 수정·추가·삭제', () => {
  const base = [{ id: 'a', v: 1 }, { id: 'b', v: 1 }];
  const m = C.mergeLocal(base, { a: { id: 'a', v: 2 }, b: { _deleted: true }, c: { id: 'c', v: 1 } });
  assert.deepStrictEqual(m.map(x => [x.id, x.v, !!x._local]), [['a', 2, true], ['c', 1, true]]);
});
ok('버전 증가·편집 줄 변환', () => {
  assert.strictEqual(C.bumpVersion('4.9'), '4.10'); assert.strictEqual(C.bumpVersion(''), '1.0');
  assert.deepStrictEqual(C.parseRows('A | B | C | D\n\n X|Y', ['n', 't', 'a']), [{ n: 'A', t: 'B', a: 'C | D' }, { n: 'X', t: 'Y', a: '' }]);
});
ok('결과 통계', () => { const s = C.resultStats(cases, rank); assert.strictEqual(s[0].company, 'hyundai'); assert.strictEqual(s.reduce((a, x) => a + x.total, 0), cases.length); });

console.log('상품 비교');
ok('보험 종류: 괄호 속 세부 구분 제거', () => { assert.strictEqual(C.catFamily('건강보험(암·치매)'), '건강보험'); assert.strictEqual(C.catFamily('간편(유병자)보험'), '간편보험'); assert.strictEqual(C.catFamily(''), '기타'); });
ok('빠른 비교 종류: 2개사 이상, 공통(법령) 제외', () => { const f = C.compareFamilies(products); assert(f.length >= 5, f.length); assert(f.every(x => x.companies >= 2)); assert(f.some(x => x.family === '건강보험') && f.some(x => x.family === '종신보험')); });
ok('빠른 비교: 서로 다른 보험사 3개, 선택한 보험사 우선', () => {
  const ids = C.pickCompare(products, '건강보험', [], rank); const ps = ids.map(id => products.find(p => p.id === id));
  assert.strictEqual(ids.length, 3); assert.strictEqual(new Set(ps.map(p => p.company)).size, 3); assert(ps.every(p => C.catFamily(p.category) === '건강보험' && p.company !== 'common'));
  const hd = products.filter(p => p.company === 'hyundai' && C.catFamily(p.category) === '건강보험');
  if (hd.length) assert.strictEqual(products.find(p => p.id === C.pickCompare(products, '건강보험', ['hyundai'], rank)[0]).company, 'hyundai');
});
ok('보장 키워드 표: 공통 키워드가 위, 있음/없음 표시', () => {
  const a = { tags: ['암', '치매', 'CDR'] }, b = { tags: ['암', '간병'] }, c = { tags: ['암', '치매'] };
  const k = C.compareKeywords([a, b, c]);
  assert.deepStrictEqual(k[0], { tag: '암', has: [true, true, true], n: 3 }); assert.strictEqual(k[1].tag, '치매'); assert.deepStrictEqual(k[1].has, [true, false, true]);
  assert.strictEqual(k.length, 4);
});

console.log(`\n${pass}개 검증 통과 (상품 ${products.length}, 사례 ${cases.length}, 보험사 ${companies.length})`);
