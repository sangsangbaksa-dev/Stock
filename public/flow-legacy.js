import {stages as pipelineStages} from './teams.js';
import {competition} from './competition.js';

// Isolated historical graph, mounted only for an explicit US result.
export function mountLegacyFlow(graph, details, badge) {
  const stages = [
    {id:'market',label:'시장 데이터',subtitle:'Alpaca IEX',color:'#e2e6d4'},
    ...pipelineStages.map(stage=>({...stage,subtitle:stage.name}))
  ];
  const feeds = stages.slice(1).flatMap(stage=>
    (stage.dependencies.length ? stage.dependencies : ['market']).map(from=>[from,stage.id])
  );
  const trunk = new Set(['market:quality','market:research','market:audit','quality:triage',
    'market:news','news:triage','triage:debate','debate:jury','triage:risk','triage:strategy','triage:sentiment','strategy:judge','sentiment:judge','jury:judge','risk:judge','judge:report']);
  const payloads = {
    market:'시세 입력',sentiment:'시장 심리 관측과 반례',news:'뉴스 근거',triage:'후보 선별 · 일반 토론 최대 5개',strategy:'전략 검토 및 모의 복기',quality:'시세 점검',research:'시장 가설 및 근거',audit:'독립 감사',
    debate:'찬반 논거 및 반론',jury:'독립 투표 3표',risk:'위험 재검토 결과',judge:'모의 판정',report:'최종 보고'
  };
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS,'svg');
  svg.setAttribute('aria-hidden','true');
  svg.classList.add('flow-wires');
  graph.append(svg);
  const strengths = new Map();
  let selected = 'market';
  let snapshot;

  function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  for (const stage of stages) {
    const button = element('button',null,'flow-node');
    button.type = 'button';
    button.dataset.stage = stage.id;
    button.style.setProperty('--node-tone',stage.color);
    button.setAttribute('aria-controls','flow-details');
    button.append(
      element('span',stage.subtitle,'flow-node-label'),
      element('strong',stage.label),
      element('span',stage.roles ? stage.roles.length+'개 역할' : '공통 입력','flow-node-meta')
    );
    button.onclick = ()=>{
      selected = stage.id;
      renderDetails();
      drawEdges();
    };
    graph.append(button);
    strengths.set(stage.id,button);
  }

  function point(id, side, box) {
    const rect = strengths.get(id).getBoundingClientRect();
    const x = rect.left-box.left, y = rect.top-box.top;
    return {
      left:[x,y+rect.height/2], right:[x+rect.width,y+rect.height/2],
      top:[x+rect.width/2,y], bottom:[x+rect.width/2,y+rect.height]
    }[side];
  }

  function drawEdges() {
    const box = graph.getBoundingClientRect();
    if (!box.width) return;
    const compact = getComputedStyle(graph).getPropertyValue('--flow-compact').trim()==='1';
    svg.setAttribute('viewBox',`0 0 ${box.width} ${box.height}`);
    svg.replaceChildren();
    const defs = document.createElementNS(svgNS,'defs');
    const arrow = document.createElementNS(svgNS,'marker');
    Object.entries({id:'flow-arrow',viewBox:'0 0 8 8',refX:'7',refY:'4',markerWidth:'7',markerHeight:'7',orient:'auto'})
      .forEach(([key,value])=>arrow.setAttribute(key,value));
    const arrowTip = document.createElementNS(svgNS,'path');
    arrowTip.setAttribute('d','M 0 0 L 8 4 L 0 8 Z');
    arrowTip.setAttribute('fill','context-stroke');
    arrow.append(arrowTip);
    defs.append(arrow);
    svg.append(defs);
    const visible = feeds.filter(([from,to])=>trunk.has(from+':'+to) || from===selected);
    for (const [from,to] of visible) {
      const bypass = !trunk.has(from+':'+to);
      let shape;
      if (bypass && compact) {
        const [x1,y1] = point(from,'right',box);
        const [x2,y2] = point(to,'right',box);
        const rail = box.width - 7 - 4*pipelineStages.findIndex(stage=>stage.id===from)%16;
        shape = `M ${x1},${y1} H ${rail} V ${y2} H ${x2}`;
      } else if (bypass) {
        const [x1,y1] = point(from,'top',box);
        const [x2,y2] = point(to,'top',box);
        const rail = 8 + 4*pipelineStages.findIndex(stage=>stage.id===from);
        shape = `M ${x1},${y1} V ${rail} H ${x2} V ${y2}`;
      } else if (compact) {
        const [x1,y1] = point(from,'bottom',box);
        const [x2,y2] = point(to,'top',box);
        const middle = (y1+y2)/2;
        shape = `M ${x1},${y1} C ${x1},${middle} ${x2},${middle} ${x2},${y2}`;
      } else {
        const [x1,y1] = point(from,'right',box);
        const [x2,y2] = point(to,'left',box);
        const middle = (x1+x2)/2;
        shape = `M ${x1},${y1} C ${middle},${y1} ${middle},${y2} ${x2},${y2}`;
      }
      const path = document.createElementNS(svgNS,'path');
      path.setAttribute('d',shape);
      path.setAttribute('marker-end','url(#flow-arrow)');
      if (bypass) path.classList.add('bypass');
      if (from===selected || to===selected) path.classList.add('selected');
      svg.append(path);
    }
  }

  function renderDetails() {
    const stage = stages.find(item=>item.id===selected);
    for (const [id,button] of strengths) button.setAttribute('aria-pressed',String(id===selected));
    details.replaceChildren();
    details.style.setProperty('--node-tone',stage.color);
    const title = element('h3',stage.label);
    const report = snapshot?.scans?.find(group=>group.id===stage.id);
    const state = ({ok:'응답 완료',budget:'예산 한도',error:'응답 오류',skipped:'생략'})[report?.status];
    if (state) title.append(element('span',state,'flow-result'));
    const overview = element('div',null,'flow-overview');
    overview.append(title);
    if (selected==='triage') overview.append(element('p','시세·가설·독립 감사·뉴스 점검이 끝나면 일반 토론을 최대 5종목까지 선별합니다.'));
    if (selected==='judge') overview.append(element('p','일반 종목은 같은 방향의 독립 배심 2표와 위험 의견이 필요합니다. 긴급 종목은 출처를 인용한 위험 의견을 확인합니다.'));
    if (snapshot?.panel && ['triage','jury','judge'].includes(selected)) {
      const {debate,urgent,skip} = snapshot.panel;
      overview.append(element('p',`토론 ${debate}/5 · 긴급 ${urgent} · 생략 ${skip}`,'flow-votes'));
    }
    const names = id=>stages.find(item=>item.id===id).label;
    const inbound = feeds.filter(route=>route[1]===selected).map(([from])=>names(from)+' · '+payloads[from]);
    const outbound = feeds.filter(route=>route[0]===selected).map(([,to])=>names(to)+' · '+payloads[selected]);
    if (stage.roles) {
      const sharedInput = selected==='news' ? '시장 데이터 · 최근 24시간 기사 제목과 출처' :
        selected==='strategy' ? '시장 데이터 · 완료 일봉·주봉 및 대회 공개 전략' : '시장 데이터 · 공통 30분봉';
      const inputIndex = inbound.indexOf('시장 데이터 · 시세 입력');
      if (inputIndex>=0) inbound[inputIndex]=sharedInput;
      else inbound.unshift(sharedInput);
    }
    if (!stage.roles) outbound.push('전략 분석·복기 · 완료 일봉 및 주봉');
    if (!outbound.length) outbound.push('대시보드 · 최종 보고');
    if (selected==='judge') outbound.push('대시보드 · 종목별 모의 매수·매도·유지');
    for (const [label,items] of [['받는 정보',inbound],['보내는 정보',outbound]]) {
      if (!items.length) continue;
      const group = element('div',null,'flow-transfer');
      group.append(element('h4',label));
      const list = element('ul');
      for (const item of items) list.append(element('li',item));
      group.append(list);
      overview.append(group);
    }
    details.append(overview);
    const roles = element('ul',null,'flow-roles');
    for (const [index,[name,task]] of (stage.roles || [['시장 데이터','확인된 종목의 30분봉, 일봉과 뉴스 출처를 각 분석 단계에 전달합니다.']]).entries()) {
      const item = element('li');
      item.append(element('strong',name),element('span',report?.rows?.[index]?.note || task));
      roles.append(item);
    }
    const content = element('div',null,'flow-role-section');
    content.append(roles);
    if (selected==='strategy') content.append(renderCompetition());
    details.append(content);
  }

  function renderCompetition() {
    const section = element('section',null,'contest');
    section.append(element('h4','공개 전략 참고 사례'));
    const methods = element('ul',null,'contest-methods');
    for (const method of competition.methods) {
      const item = element('li');
      const source = element('a',method.trader+' · '+method.result);
      source.href = method.source;
      item.append(element('strong',method.name),element('p',method.rule),source);
      methods.append(item);
    }
    section.append(methods);
    const ranking = element('details',null,'contest-ranking');
    ranking.append(element('summary',competition.name+' 최종 1~10위'));
    ranking.append(element('p',competition.division+' · 참가자 수익률 순위'));
    const list = element('ol');
    for (const [trader,percent] of competition.standings) {
      const row = element('li');
      const label = element('span',trader);
      row.append(label,element('strong','+'+percent+'%'));
      list.append(row);
    }
    ranking.append(list);
    const source = element('a','대회 주최 측 공식 결과');
    source.href = competition.source;
    ranking.append(source);
    section.append(ranking);
    return section;
  }

  function update(mode, nextSnapshot) {
    strengths.get('market').querySelector('.flow-node-label').textContent='Alpaca IEX';
    snapshot = nextSnapshot;
    badge.textContent = mode==='setup'?'연결 대기 · 전달 구조':nextSnapshot?.scans?'최근 분석 · 전달 구조':'분석 기록 대기';
    renderDetails();
    drawEdges();
  }

  const observer = new ResizeObserver(drawEdges);
  observer.observe(graph);
  renderDetails();

  return {update, destroy(){ observer.disconnect(); graph.replaceChildren(); }};

}
