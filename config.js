/* =========================================================================
   auction.wishwifi.com 운영 설정
   이 파일 하나만 고치면 사이트 전체 동작이 바뀝니다.
   ========================================================================= */
window.AUCTION_CONFIG = {
  siteName: "경매온 - 법원경매·공매 통합 포털",
  siteUrl: "https://auction.wishwifi.com",

  /* --- 애드센스 ---------------------------------------------------------
     ca-pub-8530756154544319 는 wishwifi.com 에서 승인된 계정입니다.
     adSlots 값은 애드센스 > 광고 > 광고 단위에서 만든 슬롯 ID로 바꿔 주세요.
     (지금 값은 허브 사이트에서 쓰는 반응형 슬롯을 그대로 둔 것입니다.) */
  adsense: {
    client: "ca-pub-8530756154544319",
    adSlots: {
      top: "7372049826",
      infeed: "7372049826",
      detail: "7372049826",
      calc: "7372049826"
    },
    enabled: true
  },

  /* --- Supabase ---------------------------------------------------------
     비워 두면 열람 기록을 이 기기(localStorage)에만 저장하는 로컬 모드로 동작합니다.
     supabase/schema.sql 을 실행한 뒤 아래 두 값을 채우면
     카카오 로그인 + profiles / stay_rewards / view_logs 가 실제로 동작합니다. */
  supabase: {
    url: "",          // 예: https://abcdefghijk.supabase.co
    anonKey: ""       // 예: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9....
  },

  /* --- 열람 게이트 ------------------------------------------------------
     비로그인 하루 3건 / 카카오 로그인 기본 6건,
     체류 60·180·300초마다 +3건 → 하루 최대 15건에서 멈춥니다.
     (체류시간을 더 늘려도 15건을 넘지 않습니다. 서버 schema.sql 도 동일하게 막습니다.) */
  gate: {
    guestDailyViews: 3,
    memberDailyViews: 6,
    maxDailyViews: 15,
    milestones: [60, 180, 300],
    rewardPerMilestone: 3,
    /* 체류시간은 화면이 보이는 동안만 셉니다. */
    countOnlyWhenVisible: true,
    /* 카카오 로그인 없이 로컬에서 바로 회원 상태로 전환할지 (로컬 모드 전용) */
    demoAutoMember: true
  },

  /* --- 관리자(무제한 열람) ------------------------------------------------
     adminEmails 는 "누가 관리자인지"를 사람이 알아보기 위한 기록용 목록입니다.
     실제 권한 판정은 오직 DB `profiles.role = 'admin'` (서버 RPC 검증) 으로만 합니다.
     즉, 이 목록에 이메일을 적었다고 해서 관리자가 되지 않습니다.
     (클라이언트 값은 얼마든지 위조될 수 있으므로 서버 검증이 유일한 기준입니다.) */
  adminEmails: ["official.needpress@gmail.com", "youarevoters@gmail.com"],

  admin: {
    /* 화면에는 관리자 전환 버튼을 두지 않습니다.
       개발 중 로컬에서만 관리자 화면을 볼 때 true 로 바꿔 사용합니다(기본 꺼짐). */
    demoAdmin: false,
    /* 관리자 배지 문구 */
    label: "관리자 · 무제한 열람"
  },

  /* --- 데이터 -----------------------------------------------------------
     수집된 실제 물건만 씁니다. 물건이 없으면 임시·예시 물건을 채우지 않고
     “아직 수집된 물건이 없습니다” 안내를 보입니다.

     데이터는 세 가지로 나뉘어 있습니다(scripts/build_web_data.py 가 생성).
       data/index.json     첫 화면용 요약(집계) — 작음
       data/items-<n>.json 목록·검색·캘린더용 물건 묶음(청크)
       data/item/<id>.json 물건 상세 1건
     실제 청크 목록은 index.json 의 build.chunks 가 알려 줍니다. */
  data: {
    index: "data/index.json",
    itemDir: "data/item/",
    /* 첫 화면용 인덱스를 못 받았을 때 쓰는 기본 청크 목록.
       scripts/build_web_data.py 의 CHUNK_COUNT 와 같아야 한다(test/run_all.py 가 검사). */
    chunks: ["data/items-1.json", "data/items-2.json", "data/items-3.json", "data/items-4.json"]
  },

  /* --- 카카오 -----------------------------------------------------------
     실제 OAuth 는 Supabase Kakao Provider 설정으로 처리합니다.
     여기 값은 SETUP.md 안내용(콘솔 확인용)으로만 쓰입니다. */
  kakao: {
    restApiKeyConfigured: false
  }
};
