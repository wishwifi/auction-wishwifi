# 경매온 (auction.wishwifi.com)

법원경매·온비드 공매 물건을 한곳에서 보는 **정적 웹앱**입니다.
애드센스 수익 + 체류시간 보상형 열람 게이트 + 공공데이터 수집 파이프라인이 한 저장소에 들어 있습니다.

- 라이브(예정): https://auction.wishwifi.com
- 애드센스: `ca-pub-8530756154544319` (wishwifi.com 승인 계정의 서브도메인)
- 프레임워크 없음: HTML + CSS + Vanilla JS (빌드 단계 0)

---

## 무엇이 들어 있나

### 1) SEO 공개 영역 (열람 제한 없음)
| 페이지 | 내용 |
|---|---|
| `index.html` | 오늘의 현황, 매각기일 미니 캘린더, 임박 물건, 많이 보는 물건, 신건, 지역·법원 요약 |
| `calendar.html` | 월간 매각기일 캘린더 + 날짜별 물건, 최저가 하락 규칙 표 |
| `courts.html` | 법원별 진행 건수·평균 최저가율·유찰 비중·다음 기일 |
| `regions.html` | 시·도별/시·군·구별 현황, 최저가율 비교 |
| `guide.html` | 경매 절차 6단계, 준비서류·비용 표, 입찰 당일, 낙찰 후, 공매 비교, FAQ(JSON-LD) |
| `glossary.html` | 권리분석 용어 26개(말소기준권리·대항력·인수주의·유치권·법정지상권 등) + 검색 |
| `calculators.html` | 입찰가·총투자원가 / 배당 / 대출 수익률(Cap Rate·DSCR) 3종 |

### 2) 열람 게이트 (체류시간 보상)
| 사용자 | 하루 열람 |
|---|---|
| 비로그인 | **3건** |
| 카카오 로그인 | **기본 6건** |
| + 체류 60초 / 180초 / 300초 | 각 **+3건** |
| **하루 최대** | **15건 (하드 캡)** |
| 관리자 (`profiles.role = 'admin'`) | **무제한** (한도·차감 없음) |

- 게이지: 상단 얇은 진행바 + 하단 고정 바 (`12건 남음`, `15/15 최대치 달성` 표시)
- 같은 물건을 다시 열면 차감되지 않음(하루 단위 중복 방지)
- 체류시간은 **화면이 보이는 동안만** 누적되며, 탭을 옮겨도 이어집니다
- Supabase 연결 시 서버가 시간을 재고(위조 방지) 15건 상한을 DB에서 다시 막습니다
- 관리자: 하단 바·물건 상세에 `관리자 · 무제한 열람` 배지. 판정은 오직 DB `profiles.role`(서버 RPC)이며,
  `config.js` 의 `adminEmails` 는 기록용입니다. 화면에는 관리자 전환 버튼이 없습니다(SETUP §3-6)
- 미연결 시: 열람 기록을 브라우저(localStorage)에만 저장하는 로컬 모드 — 헤더에 별도 표기 없음

### 3) 데이터 파이프라인
| 스크립트 | 역할 |
|---|---|
| `scripts/collect_onbid.py` | 공공데이터포털 온비드 부동산 물건목록 API → `data/auctions.json` 병합 |
| `scripts/collect_courtauction.py` | 법원경매정보 저부하(2.5초+) 수집 / 직접 만든 목록 가져오기, 이름 비식별화 |
| `scripts/build_web_data.py` | JSON → `data/index.json`(요약) · `data/items-N.json`(목록 청크) · `data/item/<id>.json`(물건 1건) |
| `.github/workflows/update-auctions.yml` | 매일 05:30 KST 자동 수집·커밋 |

화면은 요약 인덱스(`data/index.json`, 약 30KB)로 먼저 그리고, 목록·검색은 청크를 비동기로
받습니다. 물건 상세는 그 물건 파일(약 1.8KB) 하나만 받습니다. 버전(`?v=`)이 같으면 다시
받지 않습니다.

예시·더미 물건은 두지 않습니다. 수집된 실제 물건만 보여 주고, 데이터가 비어 있으면 화면에
“아직 수집된 물건이 없습니다” 안내만 표시합니다(임시 물건을 대신 채우지 않음).

### 4) 수익화·배포 자산
`ads.txt`, `robots.txt`, `sitemap.xml`, `privacy.html`, `manifest.webmanifest`, `sw.js`, PWA 아이콘, `_headers`(보안 헤더·캐시).

---

## 빠르게 실행

```bash
python3 -m http.server 8099            # http://localhost:8099
python3 test/run_all.py                # 정적 검증 + 로직 테스트
python3 scripts/build_web_data.py      # JS 사본 재생성
```

## 설정

`config.js` 한 파일에서 애드센스 슬롯, Supabase URL/Key, 게이트 수치를 바꿉니다.

```js
gate: {
  guestDailyViews: 3,
  memberDailyViews: 6,
  maxDailyViews: 15,        // ← 15 초과 불가(서버 schema.sql 도 동일)
  milestones: [60, 180, 300],
  rewardPerMilestone: 3
}
```

자세한 절차는 **[SETUP.md](SETUP.md)** 를 보세요(Supabase·카카오·공공데이터·Netlify·TWA).

## 테스트

`python3 test/run_all.py` → **133개 검사 통과** (경고 1: Google 이 쓰는 `adsbygoogle` 클래스는 CSS에 없음).

1. 정적 서버 기동 + 11개 페이지 HTTP 200
2. HTML 구조(태그 균형·중복 id·필수 메타·내부 링크/스크립트 경로)
3. JS 문법 — 실제 JS 엔진(quickjs)으로 컴파일
4. core.js 로직 — 금액 포맷·필터·통계·캘린더·입찰가/배당/대출 계산기·게이트 상한
5. gate.js — 비로그인 3건 / 로그인 6건 / 60·180·300초 각 +3 / **15건 하드 캡**(16번째 거부)
6. 관리자 — 관리자 세션에서 20건 연속 열람 허용·무차감, 일반 사용자 15건 상한 유지, 화면에 데모·관리자 전환 UI 없음
7. 페이지 초기화 시뮬레이션 — DOM 흉내로 각 페이지를 실제로 부팅해 없는 id 참조·런타임 예외·빈 렌더 확인
8. 반응형 구조(뷰포트 메타·표 스크롤 래퍼·980/720/420 브레이크포인트)
9. SQL 문법(pglast, PL/pgSQL 본문 포함) · 데이터 정합성 · sitemap/robots/manifest/ads.txt

> 실제 브라우저 렌더링(픽셀) 검증은 이 작업 환경에 렌더링 엔진이 없어 하지 못했습니다.
> 배포 후 390px 폭에서 한 번 눈으로 확인하는 것을 권합니다.

## 라이선스·면책

사이트의 물건 정보·권리분석·계산 결과는 참고 정보이며 투자 권유나 법률 자문이 아닙니다.
입찰 전 법원경매정보·온비드 원문과 등기부등본 등을 직접 확인하세요.
