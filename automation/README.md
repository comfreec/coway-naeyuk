# 코웨이 월간 이벤트 AI 에이전트

매일 오전 9시에 실행되지만, 현재 월의 AI 이벤트가 이미 적용되어 있으면 즉시 종료합니다.
월이 바뀌면 코웨이 공식 이벤트 API를 탐색하고 공식 행사 이미지를 Gemini로 분석합니다.

## 안전장치

- `C:\Users\dev\youtube-auto\config.toml`의 Gemini 키를 실행 중에만 읽습니다.
- API 키를 프로젝트 파일, 로그, 브라우저에 저장하지 않습니다.
- 유튜브 오토와 동일하게 여러 키와 무료 모델을 순차 시도합니다.
- 코웨이 공식 API에서 대상 월과 기간이 겹치는 행사만 사용합니다.
- 같은 달의 여러 공식 이벤트, 코웨이 홈페이지, 제품군 페이지를 교차 확인합니다.
- 제품별 월 렌탈료·적용 개월·종료 후 가격과 첫만남/타사보상/패키지 혜택을 분리해 저장합니다.
- 공식 행사별 판독 결과와 최종 데이터를 출처, 혜택 유형, 모델, 제품명, 금액, 할인율, 적용 기간, 약정별로 비교합니다.
- 판매점의 고객감사 행사 목록·상세·FAQ를 교차 검증해 별도 비데 행사의 대상 제품, 주문기간, 약정, 월 렌탈료와 적용 개월을 함께 반영합니다.
- 배포용 데이터에 누락이 있으면 검증 오류를 전달해 최대 세 번 초안을 작성합니다.
- 공식 URL, 대상 품목, 금액, 유의사항, 신뢰도 0.85 이상을 모두 확인합니다.
- 검증 실패 시 기존 사이트를 유지하고 배포하지 않습니다.
- 검증을 통과한 데이터의 Firebase 배포가 실패하면 다음 예약 실행에서 같은 데이터를 다시 배포합니다.
- 이전 달 데이터는 `events/archive/`에 보관합니다.

## 수동 실행

초안만 생성:

```powershell
node automation/monthly_event_agent.mjs
```

분석, 적용 및 배포:

```powershell
powershell -ExecutionPolicy Bypass -File automation/run_monthly_event_agent.ps1 -Force
```

예약 작업 재등록:

```powershell
powershell -ExecutionPolicy Bypass -File automation/register_monthly_event_task.ps1
```
