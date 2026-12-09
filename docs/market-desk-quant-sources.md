# 일곱 퀀트 저장소와 국내 현물 비교 기준

각 행은 열람한 고정 커밋이다. 외부 코드, 패키지, 원시 데이터, 주문 연결은 가져오지 않았다. 공개 코드의 라이선스와 시세 이용·재배포 권리는 별개다.

| 자료 | 확인한 범위 및 라이선스 | 우리 쪽 반영 |
|---|---|---|
| [TradingAgents](https://github.com/TauricResearch/TradingAgents/blob/647ae8b7dde9571767a466cae08fe4290ef58f22/README.md#L99-L119) | Apache-2.0. 분석 역할을 가진 연구 프레임워크. 별도 글꼴 라이선스. | 뉴스·전략·위험 검증 역할 분리. 주문 엔진은 도입하지 않음. |
| [RD-Agent](https://github.com/microsoft/RD-Agent/blob/484776c211e4fbbeef03e0ec00d6bbee7362a4f4/docs/installation_and_configuration.rst#L307-L312) | MIT. 학습·검증·시험 기간 지정 가능. 특정 논문 비교는 한국 시장의 미래 수익률이 아니다. | 평가 구간을 후보 선별에서 분리하고 미래 가격·업종 수정 회귀검사. |
| [GS Quant](https://github.com/goldmansachs/gs-quant/blob/b0705d5d6af2bddf11df5ee7ee8244c982f0bd8b/README.md#L5-L10) | Apache-2.0 및 NOTICE. Marquee의 API 인증과 데이터 권한은 별도. | 결과에 기준선·가정을 명시. 자격증명과 공급사 데이터는 도입 안 함. |
| [Ising/Rigetti 예제](https://github.com/maddykws/quantum-portfolio-ising-claude/blob/b57364c2082c9ead6c5bbe04676e49ccbf493da4/README.md) | MIT. 373배는 20큐비트 GPU 대 CPU 시뮬레이션. 저자 보고는 단순 동일비중 대비 +3.1%, 최적화한 고전 기준선 대비 −4.8%. 108큐비트 칩에서 전체 108큐비트를 사용한 실적이 아니라 10/24큐비트 회로 실험이다. [공개 대시보드](https://github.com/maddykws/quantum-portfolio-ising-claude/blob/b57364c2082c9ead6c5bbe04676e49ccbf493da4/app.py#L146-L215)는 결과를 난수로 생성한다. | 자체 CPU 비교로 검증. 홍보 수치·예제 점수·양자 서비스 미도입. |
| [CUDA-Q Academic](https://github.com/NVIDIA/cuda-q-academic/blob/94f9ef4569ea73ca2b47aa48f9ea059dc9833656/LICENSE) | CC BY-NC 4.0. [Q-CHOP 논문](https://arxiv.org/abs/2403.05653)은 최적화 제약 연구이지 주가 예측 자료가 아니다. | 허용 가능한 바스켓만 평가한다는 아이디어. 강의·노트북·그래픽 복제 안 함. |
| [D-Wave 예제](https://github.com/dwave-examples/portfolio-optimization/blob/5f7a62f4a4dcf459c76a8bbc3d9e1bda84162331/README.md#L188-L218) | Apache-2.0. 공분산, 예산 및 주식 수 제약이 다른 문제를 예시한다. | 같은 업종 한도와 현금 조건으로 공분산을 비교. 하이브리드 솔버는 쓰지 않음. |
| [Qiskit Finance](https://github.com/qiskit-community/qiskit-finance/blob/45dc4e39eab14af5270a1de7028e4b16417676f9/README.md#L4-L8) | Apache-2.0. IBM 공식 지원은 2023년 11월 종료. 종목 수 제약은 원화 예산과 다르다. | 현금 비중과 선택 종목 수를 구분. 옵션 가격·Qiskit 런타임은 제외. |

## 재현

`npm run kr:quant-benchmark -- 일별연구.json 종목코드,종목코드,... 10` (3~18개 종목, 선택 수 3~10). 기존 전략 연구 JSON과 동일한 거래일·원본 유효성 검사를 사용한다. 비교할 유니버스는 검증 전에 지정해야 하며, 전체 국내 주식 선별 시험이 아니다.

두 기준선 모두 현금 20%, 동일 비중 종목, 업종 합계 30% 이하를 적용한다. 63 사전 거래일에서 같은 위험 벌점(5)을 사용해 개별 점수순과 공분산을 반영한 정확 탐색을 비교한다. 평가 구간은 선별에 사용하지 않는다. 검증된 시세가 없으면 이전 가격으로 채우지 않는다. 평가 구간의 조정 신호용 종가에 따른 평가 변화와 최대 낙폭만 보이며, 비용·배당·거래량/체결을 반영한 운용 실적이 아니다. 비용·체결을 포함한 모의 성과는 별도의 전략 연구 본 실험에서 확인한다. 새 입력에서 반복 조정한 결과를 독립 표본으로 취급하지 않는다.
