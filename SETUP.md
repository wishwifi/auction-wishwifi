# SETUP — auction.wishwifi.com 운영 매뉴얼

이 문서만 따라 하면 **빈 Supabase → 카카오 로그인 → 광고 → 배포**까지 끝납니다.
모든 단계는 독립적이라, 로그인 없이도 사이트는 바로 동작합니다(열람 기록은 브라우저에만 저장되는 로컬 모드).

---

## 0. 지금 상태

| 항목 | 상태 |
|---|---|
| 정적 사이트 | ✅ 완성 (`work/auction-wishwifi/`) |
| 온비드 실데이터 2,732건 | ✅ 수집 완료(`data/auctions.json`, 예시·더미 물건 없음) |
| 열람 게이트(비로그인 3 / 로그인 6 + 체류 보상 / 최대 15) | ✅ 로컬 모드로 동작 |
| 관리자 무제한 열람(`profiles.role = 'admin'`) | ✅ 서버 검증 (화면에 관리자 전환 버튼 없음) |
| Supabase 연동 | ⬜ `config.js` 에 URL·Key 입력 + `schema.sql` 실행 필요 |
| 카카오 로그인 | ⬜ Supabase Kakao Provider 설정 필요 |
| 온비드 수집기 | ✅ API 키 발급 완료(2026-12-14, 개발계정 1,000회/일, 승인). 키는 vault의 named secret `DATA_GO_KR_API_KEY`에 저장됨 — `DATA_GO_KR_API_KEY="$DATA_GO_KR_API_KEY" python3 scripts/collect_onbid.py --probe` 로 동작 확인 |
| 애드센스 슬롯 | ⬜ 광고 단위 ID 교체 권장 (`config.js`·HTML의 `data-ad-slot`) |

---

## 1. 폴더 구조

```
work/auction-wishwifi/
├─ index.html            홈 (검색·통계·캘린더·임박 물건·지역/법원·자료실)
├─ search.html           물건 검색 (필터·정렬·지역 분포)
├─ item.html             물건 상세 + 권리분석 게이트 (noindex)
├─ calendar.html         매각기일 캘린더
├─ courts.html           법원별 현황
├─ regions.html          지역별 현황
├─ guide.html            경매 절차 6단계 + FAQ (구조화 데이터 포함)
├─ glossary.html         권리분석 용어사전 26개
├─ calculators.html      입찰가 / 배당 / 대출 수익률 계산기
├─ privacy.html          개인정보처리방침 (애드센스·카카오·Supabase 고지)
├─ 404.html
├─ config.js             ★ 운영 설정(애드센스·Supabase·게이트)
├─ data/auctions.json    ★ 데이터 원본
├─ data/index.json       요약 인덱스(첫 화면용, 자동 생성)
├─ data/items-1~4.json   목록 청크(검색·캘린더용, 자동 생성)
├─ data/item/<id>.json   물건 상세 1건(자동 생성)
├─ assets/
│  ├─ style.css          디자인 (390px~1280px 반응형)
│  ├─ core.js            순수 로직(필터·통계·캘린더·계산기·렌더러) — 테스트 대상
│  ├─ gate.js            열람 게이트 / 카카오 로그인 / 체류 타이머 / 관리자 무제한
│  ├─ app.js             페이지별 화면 조립
│  ├─ ads.js             애드센스 슬롯 초기화
│  └─ icons/             PWA 아이콘 192·512·maskable
├─ supabase/schema.sql   ★ 테이블·RLS·RPC (하루 15건 상한 포함)
├─ scripts/
│  ├─ build_web_data.py       JSON → 요약 인덱스·목록 청크·물건 상세 파일
│  ├─ make_icons.py           아이콘 생성
│  ├─ common.py               공용(비식별화·병합)
│  ├─ collect_onbid.py        온비드 공공데이터 수집기
│  └─ collect_courtauction.py 법원경매 저부하 수집기
├─ test/                 로컬 검증(정적 서버·JS 파싱·게이트 로직 테스트)
├─ .github/workflows/update-auctions.yml
├─ ads.txt · robots.txt · sitemap.xml · manifest.webmanifest · sw.js · _headers
```

---

## 2. 로컬에서 보기

```bash
cd work/auction-wishwifi
python3 -m http.server 8099
# 브라우저: http://localhost:8099/
```

화면은 `data/index.json`(요약)을 먼저 받고, 목록·검색은 `data/items-N.json` 청크를, 물건 상세는
`data/item/<id>.json` 한 건만 받습니다. 예전처럼 4.8MB `assets/auctions-data.js` 를 먼저 받지
않습니다. 로컬은 반드시 `http://localhost` 로 열어 주세요(`file://` 에서는 fetch 가 막혀
목록이 비어 보입니다).

검증 스크립트:

```bash
python3 test/run_all.py       # 정적 서버 + HTML/JS 검사 + 게이트·계산기 로직 테스트
```

---

## 3. Supabase 연결 (카카오 로그인)

### 3-1. 프로젝트 만들기
1. https://supabase.com → New project
2. Region: `Northeast Asia (Seoul)` 권장
3. Project URL 과 `anon public` 키를 복사

### 3-2. 스키마 실행
1. Supabase → **SQL Editor** → New query
2. `supabase/schema.sql` 전체를 붙여 넣고 **Run**
3. 확인:
   ```sql
   select * from public.gate_config;      -- guest 3 / member 6 / max 15
   select public.gate_status('test-device-0001');
   ```

만들어지는 것: `profiles`, `view_logs`, `stay_rewards`, `gate_sessions`,
RPC `gate_status` / `gate_view` / `gate_start` / `gate_claim`, 통계 뷰.

### 3-3. 카카오 앱 만들기
1. https://developers.kakao.com → 내 애플리케이션 → 애플리케이션 추가
2. **플랫폼 → Web** 에 `https://auction.wishwifi.com` 등록
3. **카카오 로그인** 활성화 → Redirect URI 에
   `https://<프로젝트ID>.supabase.co/auth/v1/callback` 등록
4. **동의항목**: 닉네임(필수), 프로필 사진(선택)
5. **보안 → Client Secret** 발급 후 활성화
6. REST API 키 / Client Secret 복사

### 3-4. Supabase Kakao Provider
1. Supabase → **Authentication → Providers → Kakao** → Enable
2. REST API Key → *Client ID*, Client Secret → *Client Secret*
3. **Authentication → URL Configuration**
   - Site URL: `https://auction.wishwifi.com`
   - Redirect URLs: `https://auction.wishwifi.com/**`, `http://localhost:8099/**`

### 3-5. config.js 입력

```js
supabase: {
  url: "https://xxxxxxxx.supabase.co",
  anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...."
},
```

저장 후 새로고침하면 카카오 로그인이 실제로 동작합니다.

> **anon key 는 공개되어도 되는 키**입니다. 쓰기 권한은 RLS·RPC 로 제한되어 있고,
> `service_role` 키는 절대 `config.js` 에 넣지 마세요.

### 3-6. 관리자(무제한 열람) 지정

관리자로 지정된 계정은 **하루 15건 상한과 열람 횟수 차감 없이** 모든 물건의
권리분석을 볼 수 있습니다. 하단 고정 바와 물건 상세에 `관리자 · 무제한 열람` 배지가 표시됩니다.

1. 사이트에서 **본인 카카오 계정으로 한 번 로그인**합니다.
   (로그인 시 `profiles` 행이 자동으로 생깁니다. 먼저 로그인해야 지정할 대상이 있습니다.)
2. Supabase → **SQL Editor** → New query 에서 아래 **한 줄**을 실행합니다.

   ```sql
   update public.profiles set role = 'admin'
    where id = (select id from auth.users where email = 'official.needpress@gmail.com');
   ```

   카카오 로그인은 이메일 동의항목을 켜지 않으면 `email` 이 비어 있을 수 있습니다.
   그때는 먼저 목록을 보고 닉네임으로 지정하세요.

   ```sql
   select id, nickname, role from public.profiles;   -- 대상 확인
   update public.profiles set role = 'admin' where nickname = '<카카오 닉네임>';
   ```

3. 확인: `select id, nickname, role from public.profiles;` → `role = admin`
4. 사이트를 새로고침합니다. 헤더에 `관리자 · 무제한 열람` 칩, 하단 바에 `무제한` 게이지가 뜨면 완료입니다.
5. 해제: `update public.profiles set role = 'user' where id = '<uuid>';`

**권한 판정은 서버에서만 합니다.**

- `config.js` 의 `adminEmails: ["official.needpress@gmail.com", "youarevoters@gmail.com"]` 는
  *누가 관리자인지 사람이 알아보기 위한 기록용 목록*입니다. 여기에 이메일을 적어도
  실서비스에서 관리자가 되지 않습니다.
- 실제 판정은 `profiles.role = 'admin'` 이고, `gate_status` / `gate_view` RPC(security definer)가
  `is_admin: true, unlimited: true, limit: null` 을 돌려줍니다. 브라우저에서 값을 조작해도
  서버가 관리자가 아니라고 답하면 잠금 화면이 그대로 나옵니다.
- 관리자 열람은 `view_logs` 에 기록하지도, 횟수를 깎지도 않습니다.

**화면에는 관리자 전환 버튼이 없습니다** — 관리자는 위 SQL로 지정한 `profiles.role = 'admin'` 계정뿐입니다.
개발 중 로컬에서만 시험하려면 `config.js` 의 `admin.demoAdmin` 을 `true` 로 바꾸고
브라우저 개발자도구에서 `localStorage.setItem('auction.admin.local.v1','1')` 을 넣은 뒤 새로고침하세요.
기본값은 `false` 라 실서비스 화면에서는 어떤 방법으로도 관리자로 바뀌지 않습니다.

---

## 4. 공공데이터포털 (온비드) API 키 — ✅ 완료 (2026-12-14)

1. ~~https://www.data.go.kr → 회원가입~~ (기존 회원: 오석우 / oliverwithpearl@gmail.com, 카카오 간편로그인으로 접속)
2. 검색: **온비드 부동산 물건목록 조회서비스** (한국자산관리공사)
3. **활용신청** (자동승인, 개발계정 1,000회/일) → 승인됨 (활용기간 2026-12-14 ~ 2028-12-14)
4. 인증키는 vault의 named secret `DATA_GO_KR_API_KEY`에 저장되어 있습니다. 값은 채팅·파일에 적지 않습니다.

```bash
cd work/auction-wishwifi
DATA_GO_KR_API_KEY="$DATA_GO_KR_API_KEY" python3 scripts/collect_onbid.py --probe     # 응답 필드 확인
DATA_GO_KR_API_KEY="$DATA_GO_KR_API_KEY" python3 scripts/collect_onbid.py --limit 50  # 소량 테스트
DATA_GO_KR_API_KEY="$DATA_GO_KR_API_KEY" python3 scripts/collect_onbid.py             # 전체 수집 후 data/auctions.json 병합
```

- Endpoint: `https://apis.data.go.kr/B010003/OnbidRlstListSrvc2/getRlstCltrList2`
  (가이드 본문의 `getRlstCltrList` 는 400 오류 — 접미사 `2` 필수)
- 필수 파라미터: `prptDivCd`(재산유형), `pvctTrgtYn`(수의계약 Y/N)
- 수집기가 자동으로 순회: 재산유형 3종 × 수의계약 2종.

GitHub Actions 에서 돌리려면 저장소 → Settings → Secrets → Actions →
`DATA_GO_KR_API_KEY` 추가. 워크플로는 매일 05:30 KST 에 실행됩니다.

---

## 5. 법원경매 데이터

법원경매정보(courtauction.go.kr)는 **공식 API가 없고 대량 수집을 허용하지 않습니다.**
그래서 두 가지 길만 열어 두었습니다.

1. **저부하 파싱** — 검색결과 URL을 지정하고 2.5초 이상 간격으로 1~2페이지만.
   ```bash
   export COURT_LIST_URL="https://www.courtauction.go.kr/...."
   python3 scripts/collect_courtauction.py --max-pages 1 --delay 3
   ```
   사이트 구조가 바뀌면 0건이 나옵니다. 그때는 2번을 쓰세요.

2. **직접 만든 목록 가져오기(권장)** — `data/court-import.json`
   ```json
   [{"court":"서울중앙지방법원","caseNo":"2025타경12345","address":"서울 서초구 반포동 20-1",
     "appraisal":"1420000000","minPrice":"994000000","failedCount":1,
     "auctionDate":"2026-12-18","usage":"아파트","owner":"김철수"}]
   ```
   ```bash
   python3 scripts/collect_courtauction.py --input data/court-import.json
   ```
   → 소유자·임차인 이름은 저장 전에 `김○○` 로 자동 마스킹되고,
   주민등록번호·전화번호 패턴도 제거됩니다.

### 2026-12-15 상태 — 예시 물건 제거, 온비드 실데이터 2,732건

| 소스 | 확인한 사실 |
|---|---|
| 공공데이터포털(온비드) | 키 없는 호출은 `SERVICE_KEY_IS_NULL`(HTTP 401). `DATA_GO_KR_API_KEY` 없이는 수집 불가 |
| 온비드 웹(onbid.co.kr) | 목록이 JS 로 그려지고 접속 시 로그인·대기 페이지로 리다이렉트 — HTML 만으로는 파싱 불가 |
| 법원경매정보(courtauction.go.kr) | WebSquare SPA(`/pgj/index.on`)라 서버가 목록 HTML 을 주지 않음. robots.txt 도 제공되지 않고, 수집기로 요청하면 HTTP 500 |

예시·더미 물건 생성기(`make_sample_data.py`)와 화면의 예시 고지는 삭제했습니다.
`data/auctions.json` 이 비어 있으면 “아직 수집된 물건이 없습니다” 안내만 표시하고
임시 물건을 대신 채우지 않습니다. 현재는 온비드 공매 2,732건이 들어 있습니다.
온비드 목록 API 는 등기 권리관계를 주지 않으므로, 검색의 권리·특수조건 필터는
미확인 물건을 “권리 미확인” 배지로 함께 보여 주고 `권리정보 미확인 물건 포함` 체크로 벗길 수 있습니다.

---

## 6. 애드센스

- `ca-pub-8530756154544319` 는 `wishwifi.com` 에서 승인된 계정입니다. 서브도메인은 같은 계정으로 수익이 잡힙니다.
- `ads.txt` 는 이미 게시 위치에 포함되어 있습니다: `google.com, pub-8530756154544319, DIRECT, f08c47fec0942fa0`
- 광고 단위를 새로 만들었다면 아래 값을 실제 슬롯 ID로 바꾸세요.
  - `config.js` → `adsense.adSlots`
  - 각 HTML 의 `data-ad-slot="7372049826"` (index·search·calendar·courts·regions·item·calculators)
- 배치 원칙(정책 준수):
  - 콘텐츠 상단 1개, 목록 중간 1개(인피드/인아티클), 계산기 하단 1개, 상세 페이지 1개
  - **열람 게이트 내부(잠금 화면)에는 광고를 넣지 않았습니다.**
  - 게이트로 잠긴 콘텐츠에 광고를 붙이면 "가려진 콘텐츠" 정책 위반 위험이 있어,
    광고는 누구나 보는 영역에만 배치했습니다.
- 애드센스 → 사이트 → `auction.wishwifi.com` 추가 후 소유 확인(메타 태그가 아니라 애드센스 스크립트로 확인됩니다).

---

## 7. Netlify 배포 + 도메인

```bash
# Netlify CLI 설치되어 있다면
cd work/auction-wishwifi
netlify deploy --prod --dir .
```

1. Netlify 사이트 이름 예: `wishwifi-auction` → `https://wishwifi-auction.netlify.app`
2. 호스팅케이알(`app.hosting.kr`) DNS:
   - 레코드 추가: `auction` / CNAME / `wishwifi-auction.netlify.app` / TTL 180
3. Netlify → Domain management → `auction.wishwifi.com` 추가 → Let's Encrypt 자동 발급
4. 배포 후 확인:
   ```bash
   curl -I https://auction.wishwifi.com/
   curl https://auction.wishwifi.com/ads.txt
   curl https://auction.wishwifi.com/sitemap.xml | head
   ```

> Netlify 팀 계정에 `Account credit usage exceeded`(403) 상태가 남아 있으면 배포가 막힙니다.
> 배포 전에 Netlify 대시보드에서 팀 상태를 먼저 확인하세요. (기존 사이트는 계속 서빙됩니다.)

배포 후 할 일:
- Google Search Console 에 `https://auction.wishwifi.com/sitemap.xml` 제출
- 네이버 서치어드바이저에 사이트 등록 + 사이트맵 제출
- 애드센스 사이트 목록에 도메인 추가

---

## 8. 안드로이드 앱 (TWA → Play 스토어)

`manifest.webmanifest` 와 아이콘(192/512/maskable)이 준비되어 있어 Bubblewrap 으로 바로 감쌀 수 있습니다.

```bash
npm i -g @bubblewrap/cli
bubblewrap init --manifest https://auction.wishwifi.com/manifest.webmanifest
bubblewrap build           # → app-release-signed.apk / .aab
```

Play 스토어 등록 전 필요한 것:
1. **Digital Asset Links** — `https://auction.wishwifi.com/.well-known/assetlinks.json`
   ```json
   [{"relation":["delegate_permission/common.handle_all_urls"],
     "target":{"namespace":"android_app",
               "package_name":"com.wishwifi.auction",
               "sha256_cert_fingerprints":["<서명키 SHA-256>"]}}]
   ```
   이 파일이 없으면 앱 주소창이 사라지지 않습니다(일반 브라우저로 열림).
2. 개인정보처리방침 URL: `https://auction.wishwifi.com/privacy.html`
3. 데이터 보안 신고: "앱이 수집하는 데이터 — 선택적 카카오 로그인(닉네임/프로필), 열람 기록"
4. 콘텐츠 등급 설문: 금융 정보 → "투자 자문 아님" 고지 필수

---

## 9. 운영 체크리스트

- [ ] `config.js` Supabase URL/Key 입력
- [ ] `schema.sql` 실행 + `gate_status` 확인
- [ ] 카카오 앱 Redirect URI 등록
- [ ] 관리자 지정: 로그인 후 `update public.profiles set role = 'admin' where ...` (§3-6)
- [ ] `DATA_GO_KR_API_KEY` 등록 후 수집 1회 실행
- [ ] 애드센스 광고 단위 ID 교체
- [ ] Netlify 배포 + CNAME + HTTPS
- [ ] Search Console·네이버 사이트맵 제출
- [ ] `data/auctions.json` 백업(수집 전 자동 백업은 없음 → git 이력 사용)

## 10. 자주 막히는 곳

| 증상 | 원인 / 해결 |
|---|---|
| 열람 기록이 브라우저에만 남음 | `config.js` 의 url/anonKey 가 비어 있어 로컬 모드로 동작 중 (오류 아님) |
| 카카오 로그인 후 흰 화면 | Supabase Redirect URLs 에 도메인 미등록 |
| 열람 한도가 계속 3건 | Supabase 미연결(로컬 모드에서는 기기 localStorage 에만 기록) |
| 관리자 배지가 안 보임 | `profiles.role` 이 `admin` 인지 확인 (§3-6). Supabase 연결 전에는 관리자 판정 자체가 없습니다 |
| 온비드 수집 0건 | 인증키 미승인 또는 `prvtDivCd`/`pvctTrgtYn` 누락 |
| 법원경매 파싱 0건 | 사이트 개편 → `--input` 방식 사용 |
| 광고가 안 보임 | 애드센스 심사 전·광고 차단기·슬롯 ID 불일치 |
