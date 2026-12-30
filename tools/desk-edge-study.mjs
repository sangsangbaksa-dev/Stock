// 로컬 일봉의 비용 후 비교만 출력한다. 앱 실행·웹 요청·파일 저장 없음.
import {readFile} from 'node:fs/promises';
import {studyEdge} from '../desk-app/lib/edge-study.js';

const help = [
  'node tools/desk-edge-study.mjs --demo [--monthly] [--sensitivity] [--json] [--audit]',
  'node tools/desk-edge-study.mjs <일봉.json> <시작일 포함> <종료일 제외> [--monthly] [--sensitivity] [--json] [--audit]',
  '날짜는 YYYY-MM-DD입니다. 시작 전 61거래일이 필요합니다.',
  '--json은 결과 JSON, --audit은 날짜별 평가액·가상 체결·종목별 손익 분해를 포함한 JSON을 출력합니다.',
  '--monthly는 사후 탐색용 월말 200일선 전략을 추가합니다.',
  '--sensitivity는 변동성 충격 검사를 고정하고 추세 문턱만 비교한 사후 민감도 표를 추가합니다.',
  '입력 형식과 한계는 docs/desk-edge-study.md에 있습니다.'
].join('\n');

// 12개 가상 종목이 같은 장세를 공유한다. 날짜는 평일만 구성했으며 실제 거래소 달력이 아니다.
function demo() {
  let state = 107;
  const noise = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296 - .5;
  };
  const sessions = [], series = {};
  const symbols = Array.from({length: 12}, (_, j) => String(900001 + j));
  for (const symbol of symbols) series[symbol] = [];
  for (let t = Date.UTC(2021, 0, 4); sessions.length < 850; t += 86400000) {
    const day = new Date(t);
    if ([0, 6].includes(day.getUTCDay())) continue;
    const date = day.toISOString().slice(0, 10), i = sessions.length;
    sessions.push(date);
    const phase = i % 250;
    const drift = phase < 90 ? .0016 : phase < 165 ? -.0012 : .0002;
    const common = drift + noise() * (phase >= 95 && phase < 110 ? .13 : .022);
    symbols.forEach((symbol, j) => {
      const bars = series[symbol], last = bars.at(-1)?.close ?? 20000 + 2500 * j;
      const open = Math.round(last * (1 + .3 * common + .009 * noise()));
      const close = Math.round(open * (1 + .7 * common + .027 * noise()));
      const openVolume = j === 3 && i % 67 === 0 ? 0 : 50000 + Math.floor(30000 * noise());
      bars.push({date, open: openVolume ? open : null, close, openVolume, volume: 300000,
        sector: '업종' + Math.floor(j / 2), eligible: true});
    });
  }
  const before = new Date(Date.parse(sessions.at(-1)) + 86400000).toISOString().slice(0, 10);
  return {series, options: {synthetic: true, start: sessions[100], before, sessions}};
}

async function fromFile(file, start, before, read) {
  if (!file || !/\.json$/i.test(file) || /^(?:[a-z]+:\/{2}|[\\/]{2})/i.test(file))
    throw Error('로컬 일봉 JSON 파일만 지정하세요.');
  let raw;
  try {
    raw = JSON.parse((await read(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    throw Error('로컬 일봉 JSON 파일을 읽을 수 없습니다. 경로와 UTF-8 형식을 확인하세요.');
  }
  if (raw?.series !== undefined) {
    return {series: raw.series, options: {start, before, sessions: raw.sessions, synthetic: raw.synthetic}};
  }
  return {series: raw, options: {start, before}};
}

const names = {cash: '현금', passive: '초기 보유', trend: '기본 추세', guarded: '60bp 강제',
  patient: '보유 연장', monthly: '월말 200일선', prior: '충격 제외'};
const states = {synthetic: '합성 검증', insufficient: '판단 자료 부족', 'not-supported': '우위 미확인',
  'paper-only': '추가 모의관찰 대상', exploratory: '사후 탐색'};
const percent = n => n === null ? '미산출' : (n / 100).toFixed(n && Math.abs(n) < .5 ? 5 : 2) + '%';
const pp = n => percent(n) + 'p';
const dailyBp = n => n.toFixed(n && Math.abs(n) < .005 ? 4 : 2);

function table(rows) {
  const width = value => value.replace(/[가-힣]/g, 'xx').length;
  const widths = rows[0].map((_, i) => Math.max(...rows.map(row => width(row[i]))));
  return rows.map(row => row.map((v, i) => {
    const pad = ' '.repeat(widths[i] - width(v));
    return i ? pad + v : v + pad;
  }).join('  ')).join('\n');
}

function notes(list) {
  const grouped = new Map();
  for (const text of list) {
    const key = text.split(' ')[0], name = names[key];
    const reason = name ? text.slice(key.length + 1) : text;
    if (!grouped.has(reason)) grouped.set(reason, []);
    if (name) grouped.get(reason).push(name);
  }
  return [...grouped].map(([reason, keys]) => (keys.length ? keys.join('·') + ' ' : '') + reason).join(' / ');
}

function performanceTable(strategies) {
  const rows = [['전략', '순수익률', '비용 전', '비용 2배', '최대낙폭', '하위 5%', '주식 비중', '진입일', '추정 비용(원)']];
  for (const [key, r] of Object.entries(strategies)) {
    rows.push([names[key], percent(r.base.netBps), percent(r.grossBps), percent(r.stress.netBps), percent(r.base.maxDrawdownBps),
      percent(r.base.tail5Bps), percent(r.meanExposureBps), String(r.entryDays), r.costKrw.toLocaleString('ko-KR')]);
  }
  return table(rows);
}

function describe(test, strategies) {
  const interval = test.meanInterval95Bps?.map(dailyBp).join(' ~ ') ?? '미산출';
  const bothLoss = [test.candidate, test.benchmark].every(k => strategies[k].base.netBps < 0);
  const costs = test.savedCostBps < 0 ? '비용 증가 ' + pp(-test.savedCostBps) : '비용 절감 ' + pp(test.savedCostBps);
  return names[test.benchmark] + ' 대비 누적 차이 ' + pp(test.netGapBps) + ' (비용 전 ' + pp(test.grossGapBps) +
    ', ' + costs + ')' + (bothLoss ? ' · 두 규칙 모두 누적 손실' : '') +
    '\n일수익률 차이 평균 ' + dailyBp(test.dailyMeanGapBps) + 'bp/일 · 95% 블록 재표집 구간(bp/일) ' + interval +
    ' · 보정 p값 ' + (test.adjustedP?.toFixed(4) ?? '미산출');
}

function summary(report) {
  const {buyBps, sellBps, capitalKrw} = report.assumptions;
  const {entries, tradedKrw} = report.strategies.passive;
  const lines = [
    (report.inputKind === 'synthetic' ? '합성 예제' : '로컬 일봉') + ' · ' + report.symbols + '종목 · ' +
      report.first + ' ~ ' + report.last + ' · ' + report.sessions + '거래일',
    '직전 종가로 판단하고 다음 시가에 가상 체결합니다. 매수 ' + buyBps + 'bp, 매도 ' + sellBps + 'bp에 체결 차이를 포함합니다.',
    report.policy,
    '', performanceTable(report.strategies),
    '초기 보유 첫날 편입 ' + entries + '종목 · 비용 전 매수액 ' + tradedKrw.toLocaleString('ko-KR') +
      '원 · 원금의 ' + percent(tradedKrw * 10000 / capitalKrw),
    '비용 전과 비용 2배는 매매 날짜·수량·가격을 같게 두고 비용만 바꾼 결과입니다.',
    '하위 5%는 나빴던 날의 평균 수익률입니다. 주식 비중은 매일 종가로 계산한 평균입니다.'
  ];
  const all = Object.values(report.assessment);
  const common = all[0].gaps.filter(g => all.every(a => a.gaps.includes(g)));
  if (common.length) lines.push('', '공통 한계  ' + notes(common));
  for (const [key, a] of Object.entries(report.assessment)) {
    const benchmark = {guarded: 'trend', patient: 'guarded', monthly: 'passive'}[key];
    const test = report.comparisons.find(v => v.candidate === key && v.benchmark === benchmark);
    lines.push('', names[key] + ' · ' + states[a.status] + ' · ' + describe(test, report.strategies));
    const gaps = a.gaps.filter(g => !common.includes(g));
    if (gaps.length) lines.push('확인 필요  ' + notes(gaps));
    if (a.failed.length) lines.push('미충족  ' + notes(a.failed));
  }
  if (report.exploratory) lines.push('', report.exploratory.note);
  if (report.sensitivity) {
    const {note, prior, comparison} = report.sensitivity;
    const {trend, guarded} = report.strategies;
    lines.push('', note, performanceTable({trend, prior, guarded}),
      '기본 추세에서 충격만 제외한 누적 차이 ' + pp(prior.base.netBps - trend.base.netBps) + ' (단순 차이, 별도 검정 없음)',
      '60bp 강제 · ' + describe(comparison, {prior, guarded}));
  }
  lines.push('', report.caveat);
  return lines.join('\n');
}

export async function edgeStudyOutput(args, read = readFile) {
  if (args.length === 1 && args[0] === '--help') return help;
  const audit = args.includes('--audit'), json = audit || args.includes('--json');
  const monthly = args.includes('--monthly'), sensitivity = args.includes('--sensitivity');
  const positional = args.filter(arg => !['--audit', '--json', '--monthly', '--sensitivity'].includes(arg));
  const example = positional.length === 1 && positional[0] === '--demo';
  if (!example && (positional.length !== 3 || positional.some(arg => arg.startsWith('--'))))
    throw Error(help);
  const {series, options} = example ? demo() : await fromFile(...positional, read);
  const report = studyEdge(series, {...options, audit, monthly, sensitivity});
  return json ? JSON.stringify(report, null, 2) : summary(report);
}

if (import.meta.main) edgeStudyOutput(process.argv.slice(2)).then(output => console.log(output)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
