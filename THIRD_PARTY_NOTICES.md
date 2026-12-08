# Third-party notices

Market Desk에 다른 프로젝트의 코드나 아이디어를 가져올 때 출처와 라이선스를 여기에 적는다.
코드를 직접 옮긴 경우와 화면·기능 아이디어만 참고한 경우를 구분한다.

## 아이디어만 참고 (코드 미포함)

| 대상 | 원본 | 라이선스 | 참고한 부분 |
| --- | --- | --- | --- |
| 비용 문턱 원장 (`public/krx-hurdle.js`, 최근 판단 화면) | [Eleven-Trading/TradeNote](https://github.com/Eleven-Trading/TradeNote) | GPL-3.0 | 거래 일지에서 거래마다 수수료를 뺀 순이익을 한 줄씩 나란히 보여 주는 방식. 코드는 가져오지 않았고 계산·마크업은 이 레포의 `tradeCase` 규칙에 맞춰 새로 작성했다. |
| 비용 문턱 원장 줄 배치 | [ErTasselli/OpenTerminal](https://github.com/ErTasselli/OpenTerminal) | MIT | 숫자를 고정폭 글꼴로 한 줄에 몰아 두는 터미널식 행 배치. 코드는 가져오지 않았다. |

## 직접 만든 에셋

- `public/assets/hurdle-scale.webp`: 이 레포에서 Blender(bpy 5.x, Cycles CPU)로 렌더한 저울 이미지. 외부 모델·텍스처 없음.
