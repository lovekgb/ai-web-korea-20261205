/* =========================================================
 * 김기봉 교수 강의 운영 플랫폼 — 사이트 설정 파일 (모든 콘텐츠는 여기서만 수정)
 * - index.html  : 교수자 홈(프로필 + 공개된 교과목 목록)
 * - course.html?id=과목ID : 교과목 상세(소개·커리큘럼·수강 신청·내 강의실·참여)
 * - 문구·숫자·목록을 바꾸면 화면에 그대로 반영됩니다.
 * - 배열 항목을 추가/삭제하면 카드·슬라이드·주차 수가 자동으로 바뀝니다.
 * - "TODO" 주석이 달린 값은 실제 정보로 교체하세요.
 * ========================================================= */
window.SITE_CONFIG = {
  meta: {
    title: "김기봉 교수 | 고려대학교 에너지신산업 혁신융합대학",
    description: "고려대학교 에너지신산업 김기봉 교수의 프로필과 개설 교과목 — 수강 신청부터 출석·과제·토론까지"
  },

  /* ---------------------------------------------------------
   * 시계 설정
   * now에 날짜를 넣으면 사이트가 그 시각을 "지금"으로 보고 동작합니다(시간은 계속 흐름).
   * 학기 밖에서 출석·과제 마감·달력을 미리 확인할 때 쓰세요.
   * 실제 운영할 때는 반드시 null로 바꾸세요.
   * --------------------------------------------------------- */
  clock: {
    now: "2026-04-07T14:05:00" // TODO: 운영 시 null
  },

  brand: {
    short: "김기봉 교수",
    org: "고려대학교 에너지신산업 혁신융합대학"
  },

  /* ---------------------------------------------------------
   * 교수자 홈(index.html)
   * 교과목 카드는 관리자 화면에서 "공개"로 설정한 과목만 표시됩니다.
   * plannedCourses: 등록 예정 교과목 수 — 아직 공개되지 않은 칸은 "준비 중" 카드로 보입니다(0이면 표시 안 함).
   * --------------------------------------------------------- */
  homeNav: [
    { label: "교수 소개", target: "profile" },
    { label: "개설 교과목", target: "courses", cta: true }
  ],
  home: {
    hero: {
      badge: "고려대학교 에너지신산업 혁신융합대학",
      title: "김기봉 교수",
      subtitle: "에너지신산업 교과목 소개 · 수강 운영 플랫폼",
      description: "개설 교과목을 살펴보고, 회원가입 후 관리자 승인을 받으면 수강 신청·출석·과제·토론을 한곳에서 이용할 수 있습니다.",
      buttons: { courses: "개설 교과목 보기", profile: "교수 소개" }
    },
    coursesTitle: { eyebrow: "COURSES", title: "개설 교과목", lead: "교과목을 누르면 상세 페이지에서 커리큘럼 확인과 수강 신청을 할 수 있어요." },
    plannedCourses: 4,
    stats: [
      { value: "auto:courses", suffix: "개", label: "개설 교과목" },
      { value: "auto:totalWeeks", suffix: "주", label: "전체 강의 주차" },
      { value: "auto:aiTools", suffix: "개", label: "활용 AI 도구" }
    ],
    steps: [
      { icon: "📝", title: "회원가입", desc: "성명·대학·학과·학번·연락처를 입력해 가입을 신청합니다." },
      { icon: "✅", title: "관리자 승인", desc: "관리자가 가입을 승인하면 로그인할 수 있습니다." },
      { icon: "📚", title: "수강 신청", desc: "교과목 상세 페이지에서 수강을 신청합니다." },
      { icon: "🎓", title: "내 강의실", desc: "수강이 승인되면 출석·과제·토론에 참여합니다." }
    ]
  },

  // 교과목 상세 페이지(course.html) 메뉴. href 를 넣으면 다른 페이지로 이동, cta: true 면 강조 버튼.
  nav: [
    { label: "← 교수자 홈", href: "index.html" },
    { label: "소개", target: "about" },
    { label: "커리큘럼", target: "curriculum" },
    { label: "수강 안내", target: "guide" },
    { label: "FAQ", target: "faq" },
    { label: "참여", target: "participate" },
    { label: "내 강의실", target: "classroom", cta: true }
  ],

  /* 교과목 상세 페이지 첫 화면: 과목마다 badge·name·subtitle·summary(과목 설정)를 사용하고, 없으면 아래 값을 씁니다. */
  hero: {
    applyUrl: "#apply", // 사이트 안의 수강 신청서로 이동. 외부 링크(https://...)를 넣으면 새 탭으로 열립니다.
    buttons: { apply: "수강 신청", curriculum: "커리큘럼 보기" }
  },

  // 강의 개요 카드(일정·시간·수업 방식·대상)는 과목 설정(startDate·weeks·classDays·time·method·target)으로 자동 생성됩니다.
  about: {
    eyebrow: "ABOUT",
    title: "강의 개요",
    lead: "교과목의 일정과 수업 방식을 확인하세요."
  },

  // 상세 페이지 통계. auto:weeks(주차 수) · auto:assignments(과제 수) · auto:aiTools(AI 도구 수) · auto:capacity(정원) 자동 계산
  stats: [
    { value: "auto:weeks", suffix: "주", label: "강의 기간" },
    { value: "auto:assignments", suffix: "개", label: "과제" },
    { value: "auto:aiTools", suffix: "개", label: "활용 AI 도구" },
    { value: "auto:capacity", suffix: "명", label: "정원" }
  ],

  strengthsTitle: { eyebrow: "WHY THIS COURSE", title: "이 강의가 특별한 이유" },
  strengths: [
    { icon: "⚡", title: "에너지신산업 전 분야 한 번에", desc: "신재생·전력망·ESS·수소·탄소중립까지 산업 지도를 한 학기에 그립니다." },
    { icon: "🤖", title: "매주 AI 실습", desc: "강의 주제마다 생성형 AI와 분석 도구로 직접 결과물을 만들어 봅니다." },
    { icon: "📊", title: "실제 에너지 데이터", desc: "공공 전력·기상·탄소 배출 데이터를 받아 정제하고 시각화합니다." },
    { icon: "🧭", title: "비전공자도 OK", desc: "코딩 경험이 없어도 프롬프트와 노코드 도구로 따라올 수 있게 구성했습니다." },
    { icon: "🏆", title: "팀 프로젝트 포트폴리오", desc: "학기 말 데이터 기반 정책·사업 제안서를 완성해 포트폴리오로 남깁니다." }
  ],

  curriculumTitle: { eyebrow: "CURRICULUM", title: "과목별 커리큘럼 · 달력", lead: "과목을 고르고 주차를 펼치면 수업 일시·장소·과제를 볼 수 있어요." },

  guideTitle: { eyebrow: "GUIDE", title: "수강 안내", lead: "수업에서 사용하는 AI 도구와 준비물을 확인하세요." },
  aiTools: [
    { name: "ChatGPT", purpose: "개념 정리·아이디어 발산", url: "https://chatgpt.com" },
    { name: "Claude", purpose: "보고서 작성·데이터 해석", url: "https://claude.ai" },
    { name: "Perplexity", purpose: "출처 기반 자료 조사", url: "https://www.perplexity.ai" },
    { name: "NotebookLM", purpose: "문헌·정책 자료 요약", url: "https://notebooklm.google.com" },
    { name: "Google Colab", purpose: "데이터 분석·시각화", url: "https://colab.research.google.com" },
    { name: "Gamma", purpose: "발표 자료 제작", url: "https://gamma.app" }
  ],
  materials: [
    "노트북 (Wi-Fi 연결 가능, 충전기 지참)",
    "Google 계정 (Colab·NotebookLM 사용)",
    "AI 도구 무료 계정 (첫 주 전까지 가입)",
    "고려대학교 포털 계정 (LMS 접속)",
    "필기 도구 또는 메모 앱"
  ],

  /* ---------------------------------------------------------
   * 수강 신청서 (모든 과목 공통)
   * - required: 필수 여부, pattern: 정규식 검사, minLength/maxLength: 글자 수
   * - studentId(학번)와 email(이메일)은 내 강의실 로그인에 쓰이므로 지우지 마세요.
   * --------------------------------------------------------- */
  enrollment: {
    eyebrow: "APPLY",
    title: "수강 신청",
    lead: "회원가입 후 관리자 승인을 받은 계정으로 로그인하면 신청할 수 있어요. 수강이 승인되면 내 강의실이 열립니다.",
    fields: [
      { name: "name", label: "이름", type: "text", required: true, maxLength: 20, placeholder: "홍길동" },
      { name: "studentId", label: "학번", type: "text", required: true, pattern: "^\\d{10}$", placeholder: "2026123456", hint: "숫자 10자리", message: "학번은 숫자 10자리로 입력하세요." },
      { name: "dept", label: "학과(전공)", type: "text", required: true, placeholder: "에너지환경대학원" },
      { name: "grade", label: "학년", type: "select", required: true, options: ["1학년", "2학년", "3학년", "4학년", "대학원"] },
      { name: "email", label: "이메일", type: "email", required: true, placeholder: "you@korea.ac.kr", hint: "서버 모드에서는 로그인한 계정 이메일로 고정됩니다" },
      { name: "phone", label: "연락처", type: "tel", required: false, pattern: "^01[016789]-?\\d{3,4}-?\\d{4}$", placeholder: "010-1234-5678", message: "010-1234-5678 형식으로 입력하세요." },
      { name: "motive", label: "수강 동기", type: "textarea", required: true, minLength: 20, placeholder: "이 강의에서 배우고 싶은 점을 20자 이상 적어 주세요." },
      { name: "agree", label: "개인정보(이름·학번·학과·이메일·연락처) 수집·이용에 동의합니다. 수집한 정보는 수업 운영에만 사용합니다.", type: "checkbox", required: true, message: "개인정보 수집·이용에 동의해야 신청할 수 있어요." }
    ]
  },

  participateTitle: { eyebrow: "LIVE", title: "실시간 주제 투표", lead: "다음 수업에서 깊게 다룰 주제를 함께 골라요. 결과는 바로 반영됩니다." },
  classroomTitle: { eyebrow: "MY CLASSROOM", title: "내 강의실", lead: "공지 확인, 출석 체크, 과제 제출을 한곳에서." },

  /* ---------------------------------------------------------
   * 과목 목록 — 과목마다 커리큘럼·달력·신청·강의실·투표·팝업이 따로 운영됩니다.
   *
   * startDate   : 1주차가 시작되는 날 (YYYY-MM-DD)
   * weeks       : 주차 수 (기본 15)
   * classDays   : 수업 요일 — "mon","tue","wed","thu","fri","sat","sun" 중 여러 개 가능
   * time        : 수업 시작·종료 시각
   * curriculum  : 주차별 내용. 비어 있는 주차는 "○주차 수업"으로 자동 생성됩니다.
   *   - type: "lecture"(일반) | "exam"(시험) | "project"(프로젝트)
   *   - location / time 을 넣으면 그 주차만 장소·시간이 바뀝니다.
   *   - videos: [{ title, url }] 참고 영상 (유튜브 영상 주소면 미리보기 이미지가 붙습니다)
   *   - assignment: 과제
   *       dueAfterDays: 그 주 첫 수업일로부터 며칠 뒤 마감인지 (기본 7) / dueTime: 마감 시각
   *       또는 due: "2026-04-14T23:59" 처럼 마감 일시를 직접 지정
   *       checklist: 자가 점검 기준 — required: true 인 항목을 모두 체크해야 제출됩니다.
   *       accept: 받을 파일 형식, maxSizeMB: 최대 용량
   * attendance  : 출석 가능 시간 — 수업 시작 openBeforeMin분 전부터 시작 후 closeAfterMin분까지
   * allowLate   : true면 마감 뒤에도 제출 가능(지각 제출로 표시)
   * popup       : 개강 안내 팝업 (enabled로 켜고 끔, '오늘 하루 보지 않기' 지원)
   * welcome     : 첫 방문 환영 효과 (enabled로 켜고 끔)
   * [3단계·서버 모드 전용]
   * autoApprove : true면 신청 즉시 승인, false면 관리자가 승인해야 강의실이 열림
   * ai          : AI 학습 지원 { enabled, boardTopics(토론 주제), rubric(참여 평가 기준), feedbackRelease("after_review"|"immediate") }
   * assignment.type: "writing" 이면 화면에서 글을 쓰고 제출(minChars·maxChars·rubric) → AI 피드백
   * ※ 서버로 운영할 때는 관리자 화면에서 과목을 등록·편집하며, 이 파일은 '기본값 불러오기'에만 쓰입니다.
   * --------------------------------------------------------- */
  courses: [
    {
      id: "eni101",
      name: "에너지신산업개론",
      code: "ENI101",                 // TODO: 학수번호
      semester: "2026학년도 1학기",
      badge: "2026 상반기 집중 프로그램",
      subtitle: "AI 기반 데이터 활용능력 배양",
      summary: "신재생에너지, 스마트그리드, 배터리·수소, 탄소중립까지 에너지신산업의 큰 그림을 이해하고, " +
               "생성형 AI와 데이터 분석 도구로 실제 에너지 데이터를 다루는 힘을 기릅니다.",
      method: "대면 강의 + AI 실습",   // TODO
      target: "에너지·공학·데이터에 관심 있는 학부생", // TODO
      startDate: "2026-03-03",        // TODO
      weeks: 15,
      classDays: ["tue"],
      time: { start: "14:00", end: "16:45" },
      location: "○○관 101호",         // TODO: 강의실
      capacity: 40,
      enrollOpen: true,
      allowLate: false,
      attendance: { openBeforeMin: 10, closeAfterMin: 20 },

      popup: {
        enabled: true,
        title: "🌸 2026 상반기 개강 안내",
        body: "에너지신산업개론에 오신 것을 환영합니다. 첫 수업 전에 아래 내용을 꼭 확인해 주세요.",
        items: [
          "첫 수업: 3월 3일(화) 14:00, ○○관 101호",
          "노트북과 Google 계정을 준비해 주세요",
          "AI 도구 무료 계정은 첫 주 전까지 가입해 주세요"
        ],
        cta: { label: "수강 신청하기", target: "apply" }
      },
      welcome: { enabled: true, message: "에너지신산업개론에 오신 것을 환영합니다!" },
      autoApprove: false,
      ai: {
        enabled: true,
        boardTopics: ["재생에너지", "수소·배터리", "전력망·ESS", "정책·시장", "AI·데이터", "기타"],
        rubric: [
          { criterion: "참여도", description: "토론에 꾸준히 의견을 냈는가" },
          { criterion: "근거", description: "자료·데이터로 주장을 뒷받침했는가" },
          { criterion: "상호작용", description: "다른 의견에 응답하고 논의를 발전시켰는가" }
        ],
        feedbackRelease: "after_review"
      },

      notices: [
        { id: "n1", date: "2026-03-02", pinned: true, title: "개강 안내 및 수업 준비물", body: "첫 수업은 3월 3일(화) 14:00에 시작합니다. 노트북을 꼭 지참하고, Google 계정으로 Colab에 미리 접속해 보세요." },
        { id: "n2", date: "2026-03-16", title: "2주차 과제 제출 방법 안내", body: "과제는 내 강의실 > 과제 제출에서 자가 점검 항목을 확인한 뒤 PDF로 올려 주세요. 마감 이후에는 제출할 수 없습니다." },
        { id: "n3", date: "2026-04-06", title: "6주차 실습 데이터 공유", body: "배터리 수명 데이터 실습 파일을 LMS 자료실에 올렸습니다. 수업 전에 내려받아 주세요." }
      ],

      polls: [
        { id: "eni101-p1", question: "다음 심화 실습에서 가장 다뤄 보고 싶은 주제는?", options: ["태양광 발전량 예측", "전기차 충전 수요 분석", "탄소 배출량 대시보드", "배터리 수명 예측"], open: true },
        { id: "eni101-p2", question: "팀 프로젝트 발표 형식으로 선호하는 것은?", options: ["10분 발표 + 질의응답", "포스터 세션", "영상 발표"], open: true }
      ],

      curriculum: [
        { week: 1, title: "오리엔테이션: 에너지 전환과 신산업", topics: ["강의 소개", "에너지 전환의 흐름"], tools: ["ChatGPT"],
          videos: [{ title: "에너지 전환 개념 영상 찾아보기", url: "https://www.youtube.com/results?search_query=%EC%97%90%EB%84%88%EC%A7%80+%EC%A0%84%ED%99%98" }] }, // TODO: 실제 영상 링크
        { week: 2, title: "AI·데이터 활용 기초", topics: ["프롬프트 작성법", "데이터 읽는 법"], tools: ["ChatGPT", "Claude"],
          assignment: {
            title: "AI로 에너지 뉴스 요약하기",
            desc: "최근 에너지신산업 뉴스 3건을 골라 AI로 요약하고, 요약이 정확한지 원문과 비교한 결과를 1쪽 분량 PDF로 제출하세요.",
            dueAfterDays: 7, dueTime: "23:59", accept: ".pdf", maxSizeMB: 10,
            checklist: [
              { text: "뉴스 3건의 출처(언론사·날짜·링크)를 적었다", required: true },
              { text: "AI 요약과 원문을 비교한 의견을 적었다", required: true },
              { text: "사용한 프롬프트를 첨부했다", required: false }
            ]
          } },
        { week: 3, title: "태양광 에너지", topics: ["발전 원리와 시장", "발전량 데이터 분석"], tools: ["Google Colab"] },
        { week: 4, title: "풍력·해상풍력", topics: ["입지와 기술", "풍속 데이터 시각화"], tools: ["Google Colab"],
          assignment: {
            title: "풍속 데이터 시각화",
            desc: "제공된 풍속 데이터를 Colab으로 불러와 월별 평균 풍속 그래프를 그리고, 해석을 3문장 이상 적어 제출하세요.",
            dueAfterDays: 7, dueTime: "23:59", accept: ".pdf,.ipynb", maxSizeMB: 20,
            checklist: [
              { text: "그래프에 제목·축 이름·단위가 있다", required: true },
              { text: "그래프 해석을 3문장 이상 적었다", required: true }
            ]
          } },
        { week: 5, title: "전력망과 스마트그리드", topics: ["계통 구조", "수요반응(DR)"], tools: ["Perplexity"] },
        { week: 6, title: "ESS와 배터리 산업", topics: ["이차전지 밸류체인", "배터리 수명 데이터"], tools: ["Claude", "Google Colab"],
          videos: [{ title: "배터리 ESS 원리 영상 찾아보기", url: "https://www.youtube.com/results?search_query=ESS+%EB%B0%B0%ED%84%B0%EB%A6%AC+%EC%9B%90%EB%A6%AC" }], // TODO: 실제 영상 링크
          assignment: {
            title: "배터리 밸류체인 분석 보고서",
            desc: "이차전지 밸류체인(소재–셀–팩–재활용) 중 한 단계를 골라 국내외 주요 기업과 이슈를 AI로 조사하고, 출처를 검증해 2쪽 보고서로 제출하세요.",
            dueAfterDays: 7, dueTime: "23:59", accept: ".pdf", maxSizeMB: 10,
            checklist: [
              { text: "분석할 밸류체인 단계를 명확히 밝혔다", required: true },
              { text: "모든 수치·주장에 출처를 달았다", required: true },
              { text: "AI가 틀린 정보를 준 사례가 있으면 적었다", required: false }
            ]
          } },
        { week: 7, title: "수소 경제", topics: ["생산·저장·활용", "수소 정책 비교"], tools: ["NotebookLM"] },
        { week: 8, title: "중간고사", topics: ["1~7주 내용 평가"], tools: [], type: "exam" },
        { week: 9, title: "탄소중립과 탄소시장", topics: ["배출권 거래제", "배출량 데이터 분석"], tools: ["Google Colab"],
          assignment: {
            title: "우리 지역 탄소 배출량 분석",
            desc: "공공데이터에서 지역별 온실가스 배출량을 내려받아 연도별 추이 그래프와 요약을 제출하세요.",
            dueAfterDays: 7, dueTime: "23:59", accept: ".pdf,.ipynb", maxSizeMB: 20,
            checklist: [
              { text: "데이터 출처와 내려받은 날짜를 적었다", required: true },
              { text: "연도별 추이 그래프를 넣었다", required: true }
            ]
          } },
        { week: 10, title: "전기차와 모빌리티", topics: ["충전 인프라", "충전 수요 예측"], tools: ["Claude"] },
        { week: 11, title: "에너지 데이터 분석 실습", topics: ["공공데이터 수집·정제", "대시보드 만들기"], tools: ["Google Colab", "Gamma"] },
        { week: 12, title: "AI 기반 수요 예측", topics: ["시계열 예측 개념", "노코드 예측 실습"], tools: ["ChatGPT", "Google Colab"],
          assignment: {
            title: "전력 수요 예측 미니 프로젝트",
            desc: "시간별 전력 수요 데이터로 다음 날 수요를 예측하고, 예측과 실제를 비교한 그래프와 오차 분석을 제출하세요.",
            dueAfterDays: 7, dueTime: "23:59", accept: ".pdf,.ipynb", maxSizeMB: 20,
            checklist: [
              { text: "예측값과 실제값 비교 그래프가 있다", required: true },
              { text: "오차 지표(MAE 등)를 계산했다", required: true },
              { text: "개선 아이디어를 적었다", required: false }
            ]
          } },
        { week: 13, title: "에너지 정책과 비즈니스 모델", topics: ["국내외 정책", "신사업 사례"], tools: ["Perplexity", "NotebookLM"] },
        { week: 14, title: "팀 프로젝트 발표", topics: ["데이터 기반 제안서 발표", "상호 피드백"], tools: ["Gamma"], type: "project",
          assignment: {
            title: "팀 프로젝트 최종 제안서",
            desc: "데이터 분석 결과를 바탕으로 한 에너지 정책·사업 제안서와 발표 자료를 하나의 PDF로 제출하세요(팀 대표 1명 제출).",
            dueAfterDays: 0, dueTime: "13:00", accept: ".pdf", maxSizeMB: 30,
            checklist: [
              { text: "팀원 이름과 역할 분담을 적었다", required: true },
              { text: "분석 데이터의 출처를 모두 밝혔다", required: true },
              { text: "제안의 기대 효과를 수치로 제시했다", required: true }
            ]
          } },
        { week: 15, title: "기말고사", topics: ["8~14주 내용 평가"], tools: [], type: "exam" }
      ]
    },

    /* ↓ 예시 과목: 주차 수(8주)·수업 요일(월·수)을 바꾼 경우의 예. 필요 없으면 이 { ... } 블록을 통째로 지우세요. */
    {
      id: "eda201",
      name: "에너지 데이터 AI 실습",
      code: "EDA201",                 // TODO
      semester: "2026학년도 1학기",
      subtitle: "Colab으로 배우는 에너지 데이터 분석",
      summary: "전력·기상 데이터를 직접 불러와 정제하고 시각화하는 8주 실습 과목입니다.",
      method: "컴퓨터실 실습",
      target: "에너지신산업개론 수강생 또는 데이터 분석 입문자",
      startDate: "2026-03-02",
      weeks: 8,
      classDays: ["mon", "wed"],
      time: { start: "10:30", end: "11:45" },
      location: "○○관 컴퓨터실 B",
      capacity: 25,
      enrollOpen: true,
      allowLate: true,
      attendance: { openBeforeMin: 10, closeAfterMin: 15 },
      popup: { enabled: false, title: "실습 과목 안내", body: "매 수업 노트북을 지참하세요.", items: [] },
      welcome: { enabled: false, message: "에너지 데이터 AI 실습에 오신 것을 환영합니다!" },
      notices: [
        { id: "n1", date: "2026-03-01", pinned: true, title: "실습 환경 준비", body: "Google Colab에 접속해 본인 계정으로 노트북을 하나 만들어 오세요." }
      ],
      polls: [
        { id: "eda201-p1", question: "가장 익숙한 데이터 도구는?", options: ["엑셀", "Python", "R", "처음이에요"], open: true }
      ],
      curriculum: [
        { week: 1, title: "Colab과 데이터 불러오기", topics: ["Colab 기본", "CSV 읽기"], tools: ["Google Colab"] },
        { week: 2, title: "데이터 정제", topics: ["결측치 처리", "단위 맞추기"], tools: ["Google Colab", "ChatGPT"],
          assignment: {
            title: "전력 사용량 데이터 정제",
            desc: "제공된 전력 사용량 CSV의 결측치를 처리하고 정제 과정을 설명한 노트북을 제출하세요.",
            dueAfterDays: 5, dueTime: "23:59", accept: ".ipynb,.pdf", maxSizeMB: 20,
            checklist: [
              { text: "결측치 처리 방법과 이유를 적었다", required: true },
              { text: "정제 전후 행 수를 비교했다", required: false }
            ]
          } },
        { week: 3, title: "시각화", topics: ["시계열 그래프", "히트맵"], tools: ["Google Colab"] },
        { week: 8, title: "최종 발표", topics: ["개인 분석 발표"], tools: ["Gamma"], type: "project" }
      ]
    }
  ],

  faqTitle: { eyebrow: "FAQ", title: "자주 묻는 질문" },
  faq: [
    { q: "코딩을 전혀 몰라도 수강할 수 있나요?", a: "네. 실습은 프롬프트 작성과 노코드 도구 중심이며, 코드가 필요한 부분은 AI가 만들어 준 코드를 실행·해석하는 수준으로 진행합니다." },
    { q: "유료 AI 도구를 결제해야 하나요?", a: "아니요. 모든 실습은 무료 요금제로 진행할 수 있게 설계했습니다." },
    { q: "성적은 어떻게 평가하나요?", a: "중간고사 30%, 기말고사 30%, 팀 프로젝트 25%, 출석 및 참여 15%입니다." }, // TODO
    { q: "회원가입 후 바로 로그인할 수 있나요?", a: "아니요. 회원가입을 하면 관리자가 확인한 뒤 승인합니다. 승인된 뒤 가입한 이메일·비밀번호로 로그인할 수 있어요." },
    { q: "내 강의실에는 어떻게 들어가나요?", a: "로그인한 뒤 교과목 상세 페이지에서 수강을 신청하고, 교수자가 수강을 승인하면 공지 확인, 출석 체크, 과제 제출, 토론·AI 학습 기능을 쓸 수 있어요." },
    { q: "출석 체크는 언제 할 수 있나요?", a: "수업 시작 10분 전부터 시작 후 20분까지 내 강의실 > 출석에서 버튼을 누르면 됩니다." },
    { q: "결석하면 수업 자료는 어디서 보나요?", a: "강의 자료와 실습 파일은 매주 LMS에 업로드됩니다." }
  ],

  instructor: {
    // 서버로 운영할 때는 관리자 화면 > 교수 프로필에서 수정합니다.
    eyebrow: "PROFESSOR",
    title: "교수 소개",
    name: "김기봉",
    position: "고려대학교 에너지신산업 혁신융합대학 교수", // TODO: 정확한 소속·직위
    photo: "assets/professor.jpg",          // 파일이 없으면 이니셜 원형으로 표시됩니다
    bio: "소개 문구를 입력하세요. (관리자 화면 > 교수 프로필)", // TODO
    research: [],                           // TODO: 연구 분야 (예: "에너지 데이터 분석")
    education: [],                          // TODO: 학력
    career: [],                             // TODO: 주요 경력
    books: [],                              // TODO: 저서·논문
    contact: {
      email: "",                            // TODO: 공개용 이메일
      office: "",                           // TODO: 연구실 위치
      hours: ""                             // TODO: 면담 시간
    }
  },

  footer: {
    org: "고려대학교 에너지신산업 혁신융합대학",
    copyright: "© 2026 김기봉 교수 강의 운영 플랫폼. All rights reserved."
  }
};
