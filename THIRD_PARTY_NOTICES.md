# Third-party notices

Market Desk에 다른 프로젝트의 코드나 아이디어를 가져올 때 출처와 라이선스를 여기에 적는다.
코드를 직접 옮긴 경우와 화면·기능 아이디어만 참고한 경우를 구분한다.

## 아이디어만 참고 (코드 미포함)

| 대상 | 원본 | 라이선스 | 참고한 부분 |
| --- | --- | --- | --- |
| 비용 문턱 원장 (`public/krx-hurdle.js`, 최근 판단 화면) | [Eleven-Trading/TradeNote](https://github.com/Eleven-Trading/TradeNote) | GPL-3.0 | 거래 일지에서 거래마다 수수료를 뺀 순이익을 한 줄씩 나란히 보여 주는 방식. 코드는 가져오지 않았고 계산·마크업은 이 레포의 `tradeCase` 규칙에 맞춰 새로 작성했다. |
| 비용 문턱 원장 줄 배치 | [ErTasselli/OpenTerminal](https://github.com/ErTasselli/OpenTerminal) | MIT | 숫자를 고정폭 글꼴로 한 줄에 몰아 두는 터미널식 행 배치. 코드는 가져오지 않았다. |
| 한도 여유 (`public/krx-headroom.js`, 최근 판단 화면) | [simonlin1212/vibe-astock](https://github.com/simonlin1212/vibe-astock) | Apache-2.0 | 저장소 설명의 題材輪動(테마 순환) 보드처럼 종목을 업종 단위로 묶어 한 줄씩 비교하는 방식. 코드는 가져오지 않았고 업종 묶음은 이 레포의 `groupKrxSectors`, 한도는 CLAUDE.md의 30%·20%·10종목 규칙을 그대로 썼다. |
| 한도 여유 화면 방향 | [dragon1086/prism-insight](https://github.com/dragon1086/prism-insight) | AGPL-3.0 | 한국 주식 AI 분석에서 포트폴리오 집중을 따로 보여 주자는 방향만 참고. 코드는 보지도 가져오지도 않았다. |
| 고점 대비 띠 (`public/krx-underwater.js`, 자산 추이 아래) | [ranaroussi/quantstats](https://github.com/ranaroussi/quantstats) | Apache-2.0 | tear sheet의 underwater plot처럼 평가액을 '직전 최고점 대비 몇 % 아래인가'로 바꿔 차트 아래에 붙이는 방식. 코드는 가져오지 않았고 계산·캔버스 그리기는 이 레포의 평가 기록 형식(`{t,value}`)에 맞춰 새로 썼다. |
| 고점 대비 띠 문구 | [portfolio-performance/portfolio](https://github.com/portfolio-performance/portfolio) | EPL-1.0 | 최대 낙폭과 함께 회복 여부·기간을 같이 보여 주는 방향만 참고. 코드는 가져오지 않았다. |
| 일별 손익 달력 (`public/krx-day-grid.js`, 자산 추이 아래) | [ranaroussi/quantstats](https://github.com/ranaroussi/quantstats) | Apache-2.0 | 수익률을 기간 칸으로 나눠 진하기로 보여 주는 monthly returns heatmap 방식을 하루 단위로 줄여 씀. 코드는 가져오지 않았고 한국시간 날짜 묶음·평일 5칸 배치·빨강 상승/파랑 하락 색은 이 레포 기준으로 새로 작성했다. |
| 일별 손익 달력 칸 구성 | [Eleven-Trading/TradeNote](https://github.com/Eleven-Trading/TradeNote) | GPL-3.0 | 거래 일지에서 날짜 칸마다 그날 손익을 적어 두는 달력식 화면 방향만 참고. 이번 회차에는 원본 페이지를 다시 열지 못해 세부 화면은 보지 않았고, 코드도 가져오지 않았다. |

## 직접 만든 에셋

- `public/assets/hurdle-scale.webp`: 이 레포에서 Blender(bpy 5.x, Cycles CPU)로 렌더한 저울 이미지. 외부 모델·텍스처 없음.
- `public/assets/headroom-level.webp`: 이 레포에서 Blender(bpy 5.3.1, Cycles CPU)로 렌더한 수평계 이미지. 외부 모델·텍스처 없음.
- `public/assets/underwater-tank.webp`: 이 레포에서 Blender(bpy 5.3.1, Cycles CPU)로 렌더한 수조 그림. 스크립트는 `tools/blender/render_underwater.py`. 외부 모델·텍스처 없음.
- `public/assets/daygrid-tiles.webp`: 이 레포에서 Blender(bpy 5.3.1, Cycles CPU)로 렌더한 타일판 그림. 스크립트는 `tools/blender/render_daygrid.py`. 외부 모델·텍스처 없음.
