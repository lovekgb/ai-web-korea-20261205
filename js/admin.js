/* =========================================================
 * 관리자 화면
 *  - 교과목 4개를 1→2→3→4 순서대로 등록(5단계 마법사)·편집·공개 — 공개한 과목만 교수자 홈에 표시
 *  - 회원 관리: 가입 신청 승인·정보 수정·삭제
 *  - 교수 프로필·홈 문구 편집
 *  - 과목별 신청 내역·수강생 명단·공지·출석·과제·AI 검토 관리
 *  - 과목별 엑셀 내보내기, 공개 콘텐츠 설정 파일 저장·불러오기
 * 모든 권한 확인은 서버가 합니다(관리자 세션 쿠키). 비밀번호·API 키는 이 파일에 없습니다.
 * ========================================================= */
(function (ENI) {
  "use strict";
  var esc = ENI.esc, list = ENI.list, $ = ENI.$, $all = ENI.$all;
  var api = ENI.api;
  var root = document.getElementById("admin");
  var userBox = $("[data-admin-user]");

  var S = { me: null, courses: [], maxSlots: 4, members: [], memberFilter: "pending", memberQuery: "", editMember: null, ai: null, view: "dash", cid: null, step: 1, tab: "enroll", draft: null, slot: null, data: {}, aiFilter: "" };
  var STEPS = ["기본 정보", "일정·장소", "주차·과제", "운영 설정", "검토·공개"];
  var DAYS = [["mon", "월"], ["tue", "화"], ["wed", "수"], ["thu", "목"], ["fri", "금"], ["sat", "토"], ["sun", "일"]];
  var EST = { pending: "승인 대기", approved: "승인", rejected: "반려" };
  var AST = { present: "출석", late: "지각", absent: "결석", excused: "공결" };

  function toast(m, k) { ENI.toast(m, k); }
  function fail(e) { toast(e.message || String(e)); }
  function lines(s) { return String(s || "").split("\n").map(function (x) { return x.trim(); }).filter(Boolean); }
  function clone(o) { return JSON.parse(JSON.stringify(o || {})); }
  function course(cid) { return S.courses.filter(function (c) { return c.id === cid; })[0] || null; }
  function when(iso) { var d = iso ? new Date(iso) : null; return d && !isNaN(d) ? ENI.fmtShort(d) + " " + ENI.fmtTime(d) : ""; }

  /* ---------- 폼 도우미 ---------- */
  function field(label, html, hint, wide) {
    return '<div class="field' + (wide ? " field-wide" : "") + '"><label>' + esc(label) + "</label>" + html + (hint ? '<p class="field-msg"><span class="hint">' + esc(hint) + "</span></p>" : "") + "</div>";
  }
  function inp(name, value, type, extra) {
    return '<input name="' + name + '" type="' + (type || "text") + '" value="' + esc(value == null ? "" : value) + '"' + (extra || "") + " />";
  }
  function area(name, value, rows, ph) { return '<textarea name="' + name + '" rows="' + (rows || 3) + '"' + (ph ? ' placeholder="' + esc(ph) + '"' : "") + ">" + esc(value || "") + "</textarea>"; }
  function chk(name, on, label) { return '<label class="check-label"><input type="checkbox" name="' + name + '"' + (on ? " checked" : "") + " /><span>" + esc(label) + "</span></label>"; }
  function sel(name, value, opts) {
    return '<select name="' + name + '">' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(value) ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("") + "</select>";
  }
  function val(form, name) { var el = form.elements[name]; return el ? (el.type === "checkbox" ? el.checked : String(el.value).trim()) : undefined; }
  function num(form, name, def) { var v = Number(val(form, name)); return isNaN(v) || val(form, name) === "" ? def : v; }

  /* ---------- 시작·로그인 ---------- */
  function boot() {
    return api("GET", "/api/auth/me").then(function (d) {
      S.me = d.user;
      if (!S.me) return renderLogin();
      if (S.me.role !== "admin") return renderLogin("관리자 계정이 아닙니다. 관리자 계정으로 로그인하세요.");
      return seedSite().then(loadCourses).then(function () { listen(); render(); if (S.view !== "members") loadMembers(); });
    }).catch(function (e) { root.innerHTML = '<div class="card admin-card"><h2>서버에 연결하지 못했어요</h2><p class="muted">관리자 화면은 서버(python server/app.py)로 연 사이트에서만 사용할 수 있습니다.</p><p class="form-error">' + esc(e.message) + "</p></div>"; });
  }
  /* 관리자 모드: 비밀번호만 입력. 비밀번호는 서버 환경변수(ADMIN_PASSWORD)로만 정하며 이 파일에는 없습니다. */
  function renderLogin(msg) {
    userBox.innerHTML = "";
    root.innerHTML = '<form class="card admin-card admin-login" novalidate><h2>🔐 관리자 모드</h2>' +
      '<p class="muted">관리자 비밀번호를 입력하세요.</p>' +
      '<input type="text" name="username" value="admin" autocomplete="username" hidden />' +
      field("관리자 비밀번호", inp("password", "", "password", ' autocomplete="current-password" required autofocus')) +
      '<p class="form-error" role="alert"' + (msg ? "" : " hidden") + ">" + esc(msg || "") + "</p>" +
      '<button class="btn btn-primary btn-block" type="submit">관리자 모드로 들어가기</button>' +
      '<p class="muted small">비밀번호는 서버의 <code>server/.env</code> 파일(ADMIN_PASSWORD)에서 바꿉니다.</p></form>';
    var f = $("form", root);
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var pw = f.elements.password.value;
      if (!pw) { var b0 = $(".form-error", f); b0.textContent = "비밀번호를 입력하세요."; b0.hidden = false; return; }
      api("POST", "/api/auth/admin-login", { password: pw }).then(boot).catch(function (err) {
        var b = $(".form-error", f); b.textContent = err.message; b.hidden = false; f.elements.password.value = ""; f.elements.password.focus();
      });
    });
  }
  /* 서버에 사이트 문구가 아직 없으면 config.js의 공개 문구(소개·FAQ·신청서 항목 등)를 처음 한 번 올립니다. */
  function seedSite() {
    return api("GET", "/api/public/site").then(function (d) {
      if (d.site || !window.SITE_CONFIG) return;
      var site = clone(window.SITE_CONFIG); delete site.courses; delete site.clock;
      return api("PUT", "/api/admin/site", { site: site }).then(function () { toast("config.js의 사이트 문구를 서버에 저장했어요", "ok"); });
    }).catch(function () {});
  }
  function loadCourses() {
    return api("GET", "/api/admin/courses").then(function (d) { S.courses = d.courses; S.maxSlots = d.maxSlots || 4; S.ai = d.ai; S.now = d.now; });
  }
  var es = null;
  function listen() {
    if (es || !window.EventSource) return;
    es = new EventSource("api/events/admin");
    var t = null;
    es.onmessage = function (m) {
      var ev; try { ev = JSON.parse(m.data); } catch (e) { return; }
      if (ev.type === "member") { if (S.view === "members" && !S.editMember) loadMembers(); else if (S.view !== "members") memberBadge(); return; }
      if (S.view !== "manage" || ev.course !== S.cid) return;
      clearTimeout(t);
      t = setTimeout(function () { if (!$(".admin-main :focus")) loadTab(); }, 600); // 입력 중이면 새로고침하지 않음
    };
  }

  function headerBar() {
    userBox.innerHTML = '<span class="ai-tag ' + (S.ai && S.ai.mode === "claude" ? "ok" : "mock") + '" title="AI 처리 방식">AI: ' + esc(S.ai ? S.ai.model : "") + "</span>" +
      '<span class="muted small">관리자 모드</span>' +
      '<a class="btn btn-outline btn-sm" href="./" target="_blank" rel="noopener">사이트 보기</a>' +
      '<button type="button" class="btn btn-outline btn-sm" data-logout>로그아웃</button>';
  }

  /* ---------- 대시보드: 교과목 3칸 ---------- */
  function dash() {
    var bySlot = {}; S.courses.forEach(function (c) { bySlot[c.slot] = c; });
    var slots = []; for (var i = 1; i <= S.maxSlots; i++) slots.push(i);
    var cards = slots.map(function (slot) {
      var c = bySlot[slot];
      if (!c) {
        var ready = slot === 1 || bySlot[slot - 1];
        return '<div class="card slot empty' + (ready ? "" : " locked") + '"><p class="slot-no">' + slot + '번 과목</p><h3>빈 칸</h3>' +
          (ready ? '<p class="muted">새 교과목을 등록하세요.</p><button type="button" class="btn btn-primary" data-new="' + slot + '">＋ 교과목 등록 시작</button>'
                 : '<p class="muted">🔒 ' + (slot - 1) + "번 과목을 먼저 등록하세요(순서대로 등록).</p>") + "</div>";
      }
      var cfg = c.config, pct = Math.round(Math.min(c.progress, 4) / 4 * 100);
      return '<div class="card slot"><p class="slot-no">' + slot + "번 과목 · <code>" + esc(c.id) + "</code></p>" +
        '<div class="slot-title"><h3>' + esc(cfg.name || "(이름 없음)") + "</h3>" +
        '<span class="status-pill ' + (c.status === "published" ? "open" : "closed") + '">' + (c.status === "published" ? "공개 중" : "비공개(초안)") + "</span></div>" +
        '<p class="muted">' + esc([cfg.code, cfg.semester].filter(Boolean).join(" · ")) + "</p>" +
        '<div class="capacity"><div class="capacity-top"><span>등록 단계</span><strong>' + Math.min(c.progress, 4) + " / 4 완료</strong></div><div class=\"bar\"><i style=\"width:" + pct + '%"></i></div></div>' +
        '<p class="slot-counts">신청 대기 <strong>' + c.counts.pending + "</strong> · 승인 <strong>" + c.counts.approved + "</strong> · 반려 " + c.counts.rejected + "</p>" +
        (c.problems.length ? '<p class="form-error small">공개 전 확인: ' + esc(c.problems.join(", ")) + "</p>" : "") +
        '<div class="slot-actions"><button type="button" class="btn btn-outline btn-sm" data-edit="' + esc(c.id) + '">편집</button>' +
        '<button type="button" class="btn btn-primary btn-sm" data-manage="' + esc(c.id) + '">운영 관리</button>' +
        '<a class="btn btn-outline btn-sm" href="api/admin/courses/' + esc(c.id) + '/export.xlsx">엑셀</a></div></div>';
    }).join("");
    return '<div class="admin-head"><h1>교과목 관리</h1><p class="muted">교과목은 최대 ' + S.maxSlots + '개, 1번부터 순서대로 등록합니다. <strong>공개</strong>로 바꾼 과목만 교수자 홈에 카드로 표시되고, 카드를 누르면 과목 상세 페이지로 이동합니다. 각 과목은 5단계(기본 정보 → 일정·장소 → 주차·과제 → 운영 설정 → 검토·공개)를 차례로 마쳐야 공개할 수 있어요.</p></div>' +
      '<div class="slot-grid">' + cards + "</div>" +
      '<div class="card admin-card"><h2>공개 콘텐츠 설정 파일</h2>' +
      '<p class="muted">사이트 문구(교수 프로필·홈·FAQ 등)·과목 설정·공지를 JSON 파일로 저장하거나 불러옵니다. 수강생 개인정보·제출물은 들어가지 않습니다.</p>' +
      '<div class="slot-actions"><a class="btn btn-outline btn-sm" href="api/admin/site/export">⬇ 설정 파일 저장</a>' +
      '<label class="btn btn-outline btn-sm file-btn">⬆ 설정 파일 불러오기<input type="file" accept=".json,application/json" data-import hidden /></label>' +
      '<button type="button" class="btn btn-outline btn-sm" data-import-config>config.js 기본값 불러오기</button></div>' +
      '<p class="muted small">불러오기는 같은 ID의 과목 설정과 공지를 덮어씁니다. 신청·출석·제출 기록은 그대로 유지됩니다.</p></div>';
  }

  /* config.js(SITE_CONFIG)를 서버용 공개 콘텐츠 형식으로 바꿉니다. */
  function fromConfigJs() {
    var C = clone(window.SITE_CONFIG || {});
    var courses = list(C.courses).slice(0, 4).map(function (c, i) {
      var notices = list(c.notices).map(function (n) { return { title: n.title, body: n.body, pinned: !!n.pinned, date: n.date }; });
      delete c.notices;
      return { id: c.id, slot: i + 1, progress: 4, config: c, notices: notices }; // 상태는 서버가 유지(새 과목은 초안)
    });
    delete C.courses; delete C.clock;
    return { format: "eni-public-content", version: 1, site: C, courses: courses };
  }
  function importData(data, label) {
    if (!confirm(label + "\n같은 ID의 과목 설정·공지가 덮어써집니다. 계속할까요?")) return;
    api("POST", "/api/admin/site/import", data).then(function (d) { toast("불러왔어요: 과목 " + d.courses + "개 (공개 전 상태는 각 과목에서 확인하세요)", "ok"); return loadCourses(); })
      .then(render).catch(fail);
  }

  /* ---------- 등록·편집 마법사 ---------- */
  function newCfg() {
    return { id: "", code: "", name: "", semester: "2026학년도 1학기", startDate: "", weeks: 15, classDays: ["tue"], time: { start: "14:00", end: "16:45" },
      location: "", capacity: 40, enrollOpen: true, autoApprove: false, allowLate: false, attendance: { openBeforeMin: 10, closeAfterMin: 20 },
      curriculum: [], polls: [], popup: { enabled: false }, welcome: { enabled: false },
      ai: { enabled: false, boardTopics: ["질문", "의견", "자료 공유", "기타"], rubric: [], feedbackRelease: "after_review" } };
  }
  function stepper() {
    var c = course(S.cid), done = c ? Math.min(c.progress, 4) : 0;
    return '<ol class="stepper">' + STEPS.map(function (t, i) {
      var n = i + 1, can = n <= done + 1;
      return '<li class="' + (n === S.step ? "now" : n <= done ? "done" : "") + '"><button type="button"' + (can ? ' data-step="' + n + '"' : " disabled") + ">" +
        '<span class="step-n">' + (n <= done && n !== S.step ? "✓" : n) + "</span>" + esc(t) + "</button></li>";
    }).join("") + "</ol>";
  }
  function step1(d, isNew) {
    return '<div class="form-grid">' +
      field("과목 ID (영문 소문자·숫자·하이픈)", inp("id", d.id, "text", isNew ? ' required pattern="[a-z0-9][a-z0-9-]{1,29}" placeholder="eni101"' : " disabled"), isNew ? "주소·데이터 구분에 쓰이며 등록 후 바꿀 수 없어요." : "등록 후에는 바꿀 수 없어요.") +
      field("과목 코드", inp("code", d.code, "text", ' placeholder="ENI101"')) +
      field("과목명 *", inp("name", d.name, "text", " required"), "", true) +
      field("학기", inp("semester", d.semester)) +
      field("정원(명, 0이면 제한 없음)", inp("capacity", d.capacity || 0, "number", ' min="0"')) +
      field("부제(한 줄 소개)", inp("subtitle", d.subtitle, "text", ' placeholder="AI 기반 데이터 활용능력 배양"'), "교수자 홈 카드와 상세 페이지 첫 화면에 보여요.", true) +
      field("과목 소개", area("summary", d.summary, 3), "", true) +
      field("배지 문구(선택)", inp("badge", d.badge, "text", ' placeholder="2026 상반기 집중 프로그램"')) +
      field("수업 방식", inp("method", d.method, "text", ' placeholder="대면 강의 + AI 실습"')) +
      field("수강 대상", inp("target", d.target, "text", ' placeholder="에너지·데이터에 관심 있는 학부생"'), "", true) +
      '<div class="field field-wide">' + chk("enrollOpen", d.enrollOpen !== false, "수강 신청 받기") + chk("autoApprove", !!d.autoApprove, "신청 즉시 자동 승인(끄면 관리자가 승인)") + "</div></div>";
  }
  function step2(d) {
    var t = d.time || {}, a = d.attendance || {};
    return '<div class="form-grid">' +
      field("개강일(1주차 첫날) *", inp("startDate", d.startDate, "date", " required")) +
      field("주차 수 *", inp("weeks", d.weeks || 15, "number", ' min="1" max="30" required'), "기본 15주") +
      '<div class="field field-wide"><label>수업 요일 *</label><div class="day-picks">' + DAYS.map(function (x) {
        return chk("day-" + x[0], list(d.classDays).indexOf(x[0]) >= 0, x[1]);
      }).join("") + "</div></div>" +
      field("수업 시작 *", inp("tStart", t.start || "14:00", "time", " required")) +
      field("수업 종료 *", inp("tEnd", t.end || "16:45", "time", " required")) +
      field("강의실", inp("location", d.location, "text", ' placeholder="○○관 101호"'), "", true) +
      field("출석 시작(수업 몇 분 전)", inp("attBefore", a.openBeforeMin == null ? 10 : a.openBeforeMin, "number", ' min="0" max="120"')) +
      field("출석 마감(시작 후 몇 분)", inp("attAfter", a.closeAfterMin == null ? 20 : a.closeAfterMin, "number", ' min="0" max="240"')) +
      '<div class="field field-wide">' + chk("allowLate", !!d.allowLate, "마감 후 지각 제출 허용") + "</div></div>";
  }
  function weekEditor(d, w) {
    var def = list(d.curriculum).filter(function (x) { return Number(x.week) === w; })[0] || { week: w };
    var a = def.assignment || null, p = "w" + w + ".";
    return '<details class="week-edit"' + (w === 1 ? " open" : "") + "><summary><strong>" + w + "주차</strong> " + esc(def.title || "") + (a ? ' <span class="ai-tag">과제</span>' : "") + "</summary>" +
      '<div class="form-grid">' +
      field("주제(제목)", inp(p + "title", def.title, "text", ' placeholder="' + w + '주차 수업"'), "", true) +
      field("학습 내용(한 줄에 하나)", area(p + "topics", list(def.topics).join("\n"), 3), "", true) +
      field("수업 유형", sel(p + "type", def.type || "lecture", [["lecture", "강의"], ["project", "프로젝트"], ["exam", "시험"]])) +
      '<div class="field">' + chk(p + "hasA", !!a, "이 주차에 과제 있음") + "</div>" +
      "</div>" +
      '<div class="asg-edit" data-asg="' + w + '"' + (a ? "" : " hidden") + '><div class="form-grid">' +
      field("과제 제목", inp(p + "aTitle", a && a.title), "", true) +
      field("제출 방식", sel(p + "aType", (a && a.type) || "file", [["file", "파일 제출"], ["writing", "글쓰기(화면에서 작성·AI 피드백)"]])) +
      field("마감(첫 수업일로부터 며칠 뒤)", inp(p + "aAfter", a && a.dueAfterDays != null ? a.dueAfterDays : 7, "number", ' min="0" max="60"')) +
      field("마감 시각", inp(p + "aTime", (a && a.dueTime) || "23:59", "time")) +
      field("과제 설명", area(p + "aDesc", a && a.desc, 3), "", true) +
      field("허용 파일 형식(파일 제출)", inp(p + "aAccept", a && a.accept, "text", ' placeholder=".pdf,.hwp,.docx"')) +
      field("최대 용량(MB)", inp(p + "aMax", (a && a.maxSizeMB) || 20, "number", ' min="1" max="50"')) +
      field("최소 글자 수(글쓰기)", inp(p + "aMin", (a && a.minChars) || 0, "number", ' min="0"')) +
      field("최대 글자 수(글쓰기, 0=제한 없음)", inp(p + "aMaxC", (a && a.maxChars) || 0, "number", ' min="0"')) +
      field("자가 점검 항목(한 줄에 하나, 필수는 앞에 *)", area(p + "aCheck", list(a && a.checklist).map(function (c) { return (c.required ? "*" : "") + c.text; }).join("\n"), 3, "*표지에 학번·이름을 적었다\n참고문헌을 달았다"), "", true) +
      field("평가 기준(AI 피드백용, '기준 | 설명' 한 줄씩)", area(p + "aRubric", list(a && a.rubric).map(function (r) { return r.criterion + (r.description ? " | " + r.description : ""); }).join("\n"), 3, "논지의 명확성 | 주장이 분명한가"), "", true) +
      "</div></div></details>";
  }
  function step3(d) {
    var n = Math.max(1, Number(d.weeks) || 15), out = [];
    for (var w = 1; w <= n; w++) out.push(weekEditor(d, w));
    return '<p class="muted">주차를 눌러 펼치세요. 비워 둔 주차는 "N주차 수업"으로 표시됩니다.</p>' + out.join("");
  }
  function step4(d) {
    var p = d.popup || {}, wl = d.welcome || {}, ai = d.ai || {};
    return '<h3 class="sub-h">개강 안내 팝업</h3><div class="form-grid">' +
      '<div class="field field-wide">' + chk("popOn", !!p.enabled, "이 과목 페이지에서 팝업 보이기('오늘 하루 보지 않기' 포함)") + "</div>" +
      field("팝업 제목", inp("popTitle", p.title)) + field("팝업 본문", area("popBody", p.body, 2)) +
      field("팝업 항목(한 줄에 하나)", area("popItems", list(p.items).join("\n"), 3), "", true) + "</div>" +
      '<h3 class="sub-h">첫 방문 환영 효과</h3><div class="form-grid">' +
      '<div class="field">' + chk("welOn", !!wl.enabled, "첫 방문 때 벚꽃 환영 효과") + "</div>" + field("환영 문구", inp("welMsg", wl.message)) + "</div>" +
      '<h3 class="sub-h">실시간 주제 투표</h3>' +
      '<p class="muted small">한 투표에 한 줄: <code>질문 | 선택지1, 선택지2, …</code></p>' +
      area("polls", list(d.polls).map(function (x) { return x.question + " | " + list(x.options).join(", "); }).join("\n"), 3, "다음 특강 주제는? | 수소, 태양광, ESS") +
      '<h3 class="sub-h">AI 학습 지원</h3><div class="form-grid">' +
      '<div class="field field-wide">' + chk("aiOn", !!ai.enabled, "이 과목에서 AI 학습 지원 사용(토론 주제 분류·쟁점 요약·참여 분석·글쓰기 피드백·논문 검색)") + "</div>" +
      field("토론 주제(한 줄에 하나)", area("aiTopics", list(ai.boardTopics).join("\n"), 4)) +
      field("토론 참여 평가 기준('기준 | 설명' 한 줄씩)", area("aiRubric", list(ai.rubric).map(function (r) { return r.criterion + (r.description ? " | " + r.description : ""); }).join("\n"), 4, "참여도 | 꾸준히 의견을 냈는가\n근거 | 자료와 근거를 제시했는가")) +
      field("AI 피드백 공개 방식", sel("aiRelease", ai.feedbackRelease || "after_review", [["after_review", "교수자 검토 후 공개(권장)"], ["immediate", "즉시 공개(교수자는 나중에 수정 가능)"]]), "", true) +
      "</div>";
  }
  function step5(d) {
    ENI.resetSchedule(); // 방금 고친 설정으로 일정을 다시 계산
    var c = course(S.cid), sch = ENI.schedule(Object.assign({}, d, { id: S.cid }));
    return '<div class="review">' +
      "<dl class=\"task-meta\"><div><dt>과목</dt><dd>" + esc(d.name) + " (" + esc(d.code || "-") + ")</dd></div>" +
      "<div><dt>기간</dt><dd>" + ENI.fmtShort(sch.first) + " ~ " + ENI.fmtShort(sch.last) + " · " + sch.weeks.length + "주 · 수업 " + sch.sessions.length + "회</dd></div>" +
      "<div><dt>시간·장소</dt><dd>매주 " + esc(ENI.daysLabel(d)) + " " + esc((d.time || {}).start + "~" + (d.time || {}).end) + " · " + esc(d.location || "미정") + "</dd></div>" +
      "<div><dt>과제</dt><dd>" + sch.assignments.length + "개 (" + sch.assignments.map(function (a) { return a.week + "주 " + (a.type === "writing" ? "글쓰기" : "파일"); }).join(", ") + ")</dd></div>" +
      "<div><dt>정원·승인</dt><dd>" + (d.capacity ? d.capacity + "명" : "제한 없음") + " · " + (d.autoApprove ? "자동 승인" : "관리자 승인") + "</dd></div>" +
      "<div><dt>AI 학습 지원</dt><dd>" + (d.ai && d.ai.enabled ? "사용 (" + (d.ai.feedbackRelease === "immediate" ? "즉시 공개" : "검토 후 공개") + ")" : "사용 안 함") + "</dd></div></dl>" +
      (c && c.problems.length ? '<p class="form-error">공개 전에 채워야 할 항목: ' + esc(c.problems.join(", ")) + "</p>" : "") +
      '<div class="slot-actions">' + (c && c.status === "published"
        ? '<span class="status-pill open">공개 중</span><button type="button" class="btn btn-outline" data-publish="0">비공개로 전환</button>'
        : '<button type="button" class="btn btn-primary" data-publish="1"' + (c && c.progress >= 4 && !c.problems.length ? "" : " disabled") + ">🌸 사이트에 공개하기</button>") +
      '<button type="button" class="btn btn-outline" data-manage="' + esc(S.cid) + '">운영 관리로</button></div></div>';
  }
  function wizard() {
    var d = S.draft, isNew = !S.cid;
    var body = S.step === 1 ? step1(d, isNew) : S.step === 2 ? step2(d) : S.step === 3 ? step3(d) : S.step === 4 ? step4(d) : step5(d);
    return '<div class="admin-head"><button type="button" class="link-btn" data-go="dash">← 교과목 목록</button>' +
      "<h1>" + (isNew ? S.slot + "번 교과목 등록" : esc(d.name) + " 편집") + "</h1></div>" + stepper() +
      '<form class="card admin-card wizard" novalidate><h2>' + S.step + ". " + STEPS[S.step - 1] + "</h2>" + body +
      '<p class="form-error" role="alert" hidden></p>' +
      (S.step < 5 ? '<div class="slot-actions wizard-nav">' + (S.step > 1 ? '<button type="button" class="btn btn-outline" data-step="' + (S.step - 1) + '">이전</button>' : "") +
        '<button type="submit" class="btn btn-primary">저장하고 다음 단계 →</button></div>' : "") + "</form>";
  }
  function collect(form) {
    var d = clone(S.draft);
    if (S.step === 1) {
      if (!S.cid) d.id = val(form, "id").toLowerCase();
      d.code = val(form, "code"); d.name = val(form, "name"); d.semester = val(form, "semester");
      d.capacity = num(form, "capacity", 0); d.summary = val(form, "summary");
      d.subtitle = val(form, "subtitle"); d.badge = val(form, "badge"); d.method = val(form, "method"); d.target = val(form, "target");
      d.enrollOpen = val(form, "enrollOpen"); d.autoApprove = val(form, "autoApprove");
      if (!d.name) throw new Error("과목명을 입력하세요.");
      if (!S.cid && !/^[a-z0-9][a-z0-9-]{1,29}$/.test(d.id)) throw new Error("과목 ID는 영문 소문자·숫자·하이픈 2~30자로 정하세요(예: eni101).");
    } else if (S.step === 2) {
      d.startDate = val(form, "startDate"); d.weeks = num(form, "weeks", 15);
      d.classDays = DAYS.filter(function (x) { return val(form, "day-" + x[0]); }).map(function (x) { return x[0]; });
      d.time = { start: val(form, "tStart"), end: val(form, "tEnd") }; d.location = val(form, "location");
      d.attendance = { openBeforeMin: num(form, "attBefore", 10), closeAfterMin: num(form, "attAfter", 20) };
      d.allowLate = val(form, "allowLate");
      if (!d.startDate) throw new Error("개강일을 입력하세요.");
      if (!(d.weeks >= 1 && d.weeks <= 30)) throw new Error("주차 수는 1~30 사이여야 해요.");
      if (!d.classDays.length) throw new Error("수업 요일을 하나 이상 고르세요.");
      if (!d.time.start || !d.time.end) throw new Error("수업 시간을 입력하세요.");
    } else if (S.step === 3) {
      var n = Math.max(1, Number(d.weeks) || 15), old = {}, cur = [];
      list(d.curriculum).forEach(function (x) { old[x.week] = x; });
      for (var w = 1; w <= n; w++) {
        var p = "w" + w + ".", def = clone(old[w] || {}); def.week = w;
        def.title = val(form, p + "title") || ""; def.topics = lines(val(form, p + "topics")); def.type = val(form, p + "type");
        if (val(form, p + "hasA")) {
          var a = def.assignment || {};
          a.title = val(form, p + "aTitle") || w + "주차 과제"; a.type = val(form, p + "aType"); a.desc = val(form, p + "aDesc");
          a.dueAfterDays = num(form, p + "aAfter", 7); a.dueTime = val(form, p + "aTime") || "23:59"; delete a.due;
          a.accept = val(form, p + "aAccept"); a.maxSizeMB = num(form, p + "aMax", 20);
          a.minChars = num(form, p + "aMin", 0); a.maxChars = num(form, p + "aMaxC", 0);
          a.checklist = lines(val(form, p + "aCheck")).map(function (t) { return { text: t.replace(/^\*\s*/, ""), required: t.charAt(0) === "*" }; });
          a.rubric = lines(val(form, p + "aRubric")).map(function (t) { var s = t.split("|"); return { criterion: s[0].trim(), description: (s[1] || "").trim() }; });
          def.assignment = a;
        } else delete def.assignment;
        if (def.title || def.topics.length || def.assignment || old[w]) cur.push(def);
      }
      d.curriculum = cur;
    } else if (S.step === 4) {
      d.popup = Object.assign({}, d.popup, { enabled: val(form, "popOn"), title: val(form, "popTitle"), body: val(form, "popBody"), items: lines(val(form, "popItems")) });
      d.welcome = Object.assign({}, d.welcome, { enabled: val(form, "welOn"), message: val(form, "welMsg") });
      var prev = list(d.polls), cid = S.cid;
      d.polls = lines(val(form, "polls")).map(function (t, i) {
        var s = t.split("|"), q = s[0].trim(), opts = (s[1] || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
        if (opts.length < 2) throw new Error("투표 '" + q + "'에 선택지를 2개 이상 쉼표로 적으세요.");
        var same = prev.filter(function (x) { return x.question === q; })[0];
        return { id: same ? same.id : cid + "-p" + (i + 1) + "-" + Date.now().toString(36).slice(-4), question: q, options: opts, open: same ? same.open : true };
      });
      d.ai = { enabled: val(form, "aiOn"), boardTopics: lines(val(form, "aiTopics")), feedbackRelease: val(form, "aiRelease"),
        rubric: lines(val(form, "aiRubric")).map(function (t) { var s = t.split("|"); return { criterion: s[0].trim(), description: (s[1] || "").trim(), weight: 1 }; }) };
    }
    return d;
  }
  function saveStep(form) {
    var d, err = $(".form-error", form);
    try { d = collect(form); } catch (e) { err.textContent = e.message; err.hidden = false; return; }
    var req = !S.cid
      ? api("POST", "/api/admin/courses", { slot: S.slot, config: d, progress: 1 })
      : api("PUT", "/api/admin/courses/" + S.cid, { config: d, progress: S.step });
    req.then(function (c) {
      S.cid = c.id; S.draft = clone(c.config);
      return loadCourses().then(function () { S.step = Math.min(5, S.step + 1); toast("저장했어요", "ok"); render(); window.scrollTo(0, 0); });
    }).catch(function (e) { err.textContent = e.message; err.hidden = false; });
  }

  /* ---------- 운영 관리 ---------- */
  var TABS = [["enroll", "신청 내역"], ["roster", "수강생 명단"], ["notice", "공지"], ["attend", "출석"], ["task", "과제"], ["ai", "AI 검토"], ["export", "내보내기"]];
  function manage() {
    var c = course(S.cid);
    return '<div class="admin-head"><button type="button" class="link-btn" data-go="dash">← 교과목 목록</button>' +
      "<h1>" + esc(c.config.name) + ' <span class="status-pill ' + (c.status === "published" ? "open" : "closed") + '">' + (c.status === "published" ? "공개 중" : "비공개") + "</span></h1>" +
      '<div class="course-switch compact">' + S.courses.map(function (x) {
        return '<button type="button" class="course-pill' + (x.id === S.cid ? " active" : "") + '" data-manage="' + esc(x.id) + '">' + x.slot + ". " + esc(x.config.name) + "</button>";
      }).join("") + "</div></div>" +
      '<div class="cr-tabs admin-tabs" role="tablist">' + TABS.map(function (t) {
        return '<button type="button" role="tab" class="cr-tab' + (S.tab === t[0] ? " active" : "") + '" data-tab="' + t[0] + '" aria-selected="' + (S.tab === t[0]) + '">' + t[1] + "</button>";
      }).join("") + '</div><div class="card admin-card" data-panel><p class="muted">불러오는 중…</p></div>';
  }
  function loadTab() {
    var cid = S.cid, tab = S.tab, base = "/api/admin/courses/" + cid;
    var p = tab === "enroll" || tab === "roster" ? api("GET", base + "/enrollments")
      : tab === "notice" ? api("GET", base + "/notices")
      : tab === "attend" ? api("GET", base + "/attendance")
      : tab === "task" ? api("GET", base + "/submissions")
      : tab === "ai" ? api("GET", base + "/ai" + (S.aiFilter ? "?kind=" + S.aiFilter : ""))
      : Promise.resolve({});
    return p.then(function (d) {
      if (S.cid !== cid || S.tab !== tab) return;
      S.data = d; drawPanel();
    }).catch(function (e) { var el = $("[data-panel]", root); if (el) el.innerHTML = '<p class="form-error">' + esc(e.message) + "</p>"; });
  }
  function drawPanel() {
    var el = $("[data-panel]", root); if (!el) return;
    var t = S.tab, d = S.data;
    el.innerHTML = t === "enroll" ? enrollPanel(d) : t === "roster" ? rosterPanel(d) : t === "notice" ? noticePanel(d) : t === "attend" ? attendPanel(d)
      : t === "task" ? taskPanel(d) : t === "ai" ? aiPanel(d) : exportPanel();
  }
  function table(head, rows) {
    return '<div class="table-wrap"><table class="admin-table"><thead><tr>' + head.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      (rows.length ? rows.join("") : '<tr><td colspan="' + head.length + '" class="muted center">자료가 없어요.</td></tr>') + "</tbody></table></div>";
  }
  function enrollPanel(d) {
    var es = list(d.enrollments), fields = list(((window.SITE_CONFIG || {}).enrollment || {}).fields);
    return "<h2>신청 내역 <small class=\"muted\">" + es.length + "건</small></h2>" +
      table(["신청일시", "이름", "학번", "이메일", "학과·학년", "상태", "처리"], es.map(function (e) {
        var f = e.form || {};
        return "<tr><td>" + esc(when(e.createdAt)) + "</td><td>" + esc(e.name) + "</td><td>" + esc(e.studentNo) + "</td><td>" + esc(e.email) + "</td>" +
          "<td>" + esc([f.dept, f.grade].filter(Boolean).join(" · ")) + (f.motive ? '<details><summary class="small">신청 동기</summary><p class="small">' + esc(f.motive) + "</p></details>" : "") + "</td>" +
          '<td><span class="att ' + (e.status === "approved" ? "present" : e.status === "rejected" ? "absent" : "upcoming") + '">' + EST[e.status] + "</span></td>" +
          '<td class="nowrap">' + (e.status !== "approved" ? '<button type="button" class="btn btn-primary btn-sm" data-decide="' + e.id + '" data-status="approved">승인</button> ' : "") +
          (e.status !== "rejected" ? '<button type="button" class="btn btn-outline btn-sm" data-decide="' + e.id + '" data-status="rejected">반려</button>' : "") + "</td></tr>";
      })) + (fields.length ? "" : "");
  }
  function rosterPanel(d) {
    var es = list(d.enrollments).filter(function (e) { return e.status === "approved"; });
    return "<h2>수강생 명단 <small class=\"muted\">" + es.length + "명</small></h2><p class=\"muted small\">승인된 학생만 강의실·제출 기능을 쓸 수 있습니다. 명단에서 빼려면 ‘신청 내역’에서 반려하세요.</p>" +
      table(["번호", "이름", "학번", "이메일", "학과", "학년", "연락처"], es.map(function (e, i) {
        var f = e.form || {};
        return "<tr><td>" + (i + 1) + "</td><td>" + esc(e.name) + "</td><td>" + esc(e.studentNo) + "</td><td>" + esc(e.email) + "</td><td>" + esc(f.dept || "") + "</td><td>" + esc(f.grade || "") + "</td><td>" + esc(f.phone || "") + "</td></tr>";
      }));
  }
  function noticePanel(d) {
    var ns = list(d.notices), today = S.now ? S.now.slice(0, 10) : "";
    return '<h2>공지</h2><form class="notice-form" data-notice-form><input type="hidden" name="nid" value="" /><div class="form-grid">' +
      field("제목", inp("title", "", "text", " required"), "", true) + field("내용", area("body", "", 4), "", true) +
      field("날짜", inp("date", today, "date")) + '<div class="field">' + chk("pinned", false, "상단 고정") + "</div></div>" +
      '<div class="slot-actions"><button type="submit" class="btn btn-primary btn-sm">공지 등록</button><button type="reset" class="btn btn-outline btn-sm" data-notice-reset>새로 쓰기</button></div></form>' +
      table(["날짜", "제목", "고정", ""], ns.map(function (n) {
        return "<tr><td>" + esc(n.date) + "</td><td><strong>" + esc(n.title) + '</strong><p class="small muted">' + esc(n.body) + "</p></td><td>" + (n.pinned ? "📌" : "") + '</td><td class="nowrap">' +
          '<button type="button" class="btn btn-outline btn-sm" data-notice-edit="' + n.id + '">수정</button> <button type="button" class="btn btn-outline btn-sm" data-notice-del="' + n.id + '">삭제</button></td></tr>';
      }));
  }
  function attendPanel(d) {
    var ss = list(d.sessions), now = new Date(d.now);
    return '<h2>출석</h2><p class="muted small">학생이 출석 시간에 직접 체크하면 ‘출석’으로 기록됩니다. 칸을 바꾸면 바로 저장돼요(지각·공결·결석 처리). 지난 수업의 빈칸은 결석으로 계산됩니다.</p>' +
      '<div class="table-wrap att-matrix"><table class="admin-table"><thead><tr><th class="sticky">학생</th>' + ss.map(function (s) {
        var st = new Date(s.start); return '<th title="' + esc(s.key) + '">' + s.week + "주<br><small>" + (st.getMonth() + 1) + "/" + st.getDate() + "</small></th>";
      }).join("") + "</tr></thead><tbody>" +
      (list(d.students).length ? list(d.students).map(function (u) {
        var rec = (d.records || {})[u.userId] || {};
        return '<tr><th class="sticky">' + esc(u.name) + '<br><small class="muted">' + esc(u.studentNo) + "</small></th>" + ss.map(function (s) {
          var r = rec[s.key], past = new Date(s.start) <= now;
          return '<td><select class="att-sel ' + (r ? r.status : past ? "missing" : "") + '" data-att-user="' + u.userId + '" data-att-key="' + esc(s.key) + '" aria-label="' + esc(u.name + " " + s.week + "주") + '">' +
            [["", past ? "결석(미체크)" : "-"], ["present", "출석"], ["late", "지각"], ["excused", "공결"], ["absent", "결석"]].map(function (o) {
              return '<option value="' + o[0] + '"' + ((r ? r.status : "") === o[0] ? " selected" : "") + ">" + o[1] + "</option>";
            }).join("") + "</select>" + (r && !r.byAdmin ? '<small class="muted">' + esc(when(r.at).split(" ").pop()) + "</small>" : "") + "</td>";
        }).join("") + "</tr>";
      }).join("") : '<tr><td colspan="' + (ss.length + 1) + '" class="muted center">승인된 수강생이 없어요.</td></tr>') + "</tbody></table></div>";
  }
  function taskPanel(d) {
    var subs = list(d.submissions), as = list(d.assignments), count = {};
    subs.forEach(function (s) { count[s.assignmentId] = (count[s.assignmentId] || 0) + 1; });
    return "<h2>과제 제출</h2>" +
      '<div class="chips">' + as.map(function (a) { return '<span class="chip">' + a.week + "주 " + esc(a.title) + " · " + (count[a.id] || 0) + "건</span>"; }).join("") + "</div>" +
      table(["과제", "학생", "제출", "제출 시각", "AI 피드백"], subs.map(function (s) {
        return "<tr><td>" + esc(s.week) + "주 " + esc(s.assignment) + "</td><td>" + esc(s.name) + '<br><small class="muted">' + esc(s.studentNo) + "</small></td>" +
          "<td>" + (s.kind === "file" ? '<a href="api/files/' + s.id + '">⬇ ' + esc(s.fileName) + "</a>" : '<details><summary>글 ' + (s.text || "").length + "자 보기</summary><div class=\"pre\">" + esc(s.text) + "</div></details>") +
          (s.count > 1 ? ' <small class="muted">(' + s.count + "회)</small>" : "") + "</td>" +
          "<td>" + esc(when(s.submittedAt)) + (s.late ? ' <span class="att late">지각</span>' : "") + "</td>" +
          "<td>" + (s.feedback ? '<button type="button" class="link-btn" data-ai-goto="writing_feedback">' + (s.feedback.status === "published" ? "공개됨" : s.feedback.status === "hidden" ? "숨김" : "검토 대기") + "</button>" : '<span class="muted">-</span>') + "</td></tr>";
      }));
  }

  /* AI 결과 검토·수정: 출력의 모양을 그대로 편집 칸으로 바꿔 보여 줍니다. */
  function editor(o, path) {
    return Object.keys(o || {}).filter(function (k) { return k.charAt(0) !== "_"; }).map(function (k) {
      var v = o[k], name = path + k;
      if (typeof v === "string") return field(k, area(name, v, v.length > 120 ? 4 : 2), "", true);
      if (typeof v === "number") return field(k, inp(name, v, "number"));
      if (Array.isArray(v) && v.every(function (x) { return typeof x !== "object"; })) return field(k + " (한 줄에 하나)", area(name, v.join("\n"), Math.min(6, v.length + 1)), "", true);
      if (Array.isArray(v)) {
        var keys = Object.keys(v[0] || {});
        return '<div class="field field-wide"><label>' + esc(k) + '</label><div class="table-wrap"><table class="admin-table edit-table"><thead><tr>' + keys.map(function (x) { return "<th>" + esc(x) + "</th>"; }).join("") + "</tr></thead><tbody>" +
          v.map(function (row, i) {
            return "<tr>" + keys.map(function (x) {
              var cell = row[x], nm = name + "." + i + "." + x;
              return "<td>" + (typeof cell === "number" ? inp(nm, cell, "number") : Array.isArray(cell) ? area(nm, cell.join(", "), 2) : area(nm, cell, 2)) + "</td>";
            }).join("") + "</tr>";
          }).join("") + "</tbody></table></div></div>";
      }
      return "";
    }).join("");
  }
  function readEditor(form, o, path) {
    var out = clone(o);
    Object.keys(out).forEach(function (k) {
      if (k.charAt(0) === "_") return;
      var v = out[k], name = path + k;
      if (typeof v === "string") out[k] = form.elements[name].value;
      else if (typeof v === "number") out[k] = Number(form.elements[name].value) || 0;
      else if (Array.isArray(v) && v.every(function (x) { return typeof x !== "object"; })) {
        var ls = lines(form.elements[name].value);
        out[k] = v.length && typeof v[0] === "number" ? ls.map(Number) : ls;
      } else if (Array.isArray(v)) {
        out[k] = v.map(function (row, i) {
          var r = clone(row);
          Object.keys(r).forEach(function (x) {
            var el = form.elements[name + "." + i + "." + x]; if (!el) return;
            if (typeof r[x] === "number") r[x] = Number(el.value) || 0;
            else if (Array.isArray(r[x])) {
              var parts = el.value.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
              r[x] = r[x].length && typeof r[x][0] === "number" ? parts.map(Number) : parts;
            } else r[x] = el.value;
          });
          return r;
        });
      }
    });
    return out;
  }
  function aiPanel(d) {
    var rs = list(d.results), c = course(S.cid), aiOn = c.config.ai && c.config.ai.enabled;
    var KIND = ENI.aiui.KIND;
    return '<h2>AI 결과 검토</h2>' +
      (aiOn ? "" : '<p class="form-error">이 과목은 AI 학습 지원이 꺼져 있어요(편집 → 4단계 운영 설정에서 켤 수 있음).</p>') +
      '<p class="muted small">AI 결과는 기본적으로 ‘검토 전 초안’입니다. 내용을 고친 뒤 <strong>검토 완료·공개</strong>를 누르면 학생에게 보입니다. 원본 AI 출력은 함께 보관됩니다.' +
      (S.ai && S.ai.mode !== "claude" ? " 현재 <strong>모의 AI(테스트용)</strong>로 동작 중이며 실제 분석이 아닙니다." : "") + "</p>" +
      '<div class="slot-actions"><select data-ai-filter><option value="">전체 종류</option>' + Object.keys(KIND).map(function (k) { return '<option value="' + k + '"' + (S.aiFilter === k ? " selected" : "") + ">" + KIND[k] + "</option>"; }).join("") + "</select>" +
      (aiOn ? '<button type="button" class="btn btn-primary btn-sm" data-evaluate>📊 평가 기준으로 토론 참여 분석 실행(승인된 전체 학생)</button>' : "") + "</div>" +
      (rs.length ? rs.map(function (r) {
        return '<form class="ai-review" data-ai-id="' + r.id + '"><div class="ai-review-head"><strong>' + esc(KIND[r.kind] || r.kind) + "</strong> #" + r.id +
          (r.userName ? " · " + esc(r.userName) : "") + " · " + esc(when(r.createdAt)) + ENI.aiui.statusHtml(r) +
          (r.status === "hidden" ? '<span class="ai-tag">숨김</span>' : "") + "</div>" +
          "<details" + (r.status === "draft" && r.kind !== "classify" ? " open" : "") + '><summary>내용 보기·수정</summary><div class="form-grid">' + editor(r.output, "o.") + "</div>" +
          ENI.aiui.scopeHtml(r) +
          (r.reviewed ? '<details class="small"><summary>AI 원본 출력 보기</summary><div class="pre">' + esc(JSON.stringify(r.original, null, 2)) + "</div></details>" : "") +
          '<div class="slot-actions"><button type="submit" class="btn btn-primary btn-sm" data-ai-status="published">검토 완료·공개</button>' +
          '<button type="submit" class="btn btn-outline btn-sm" data-ai-status="draft">수정만 저장(비공개)</button>' +
          '<button type="submit" class="btn btn-outline btn-sm" data-ai-status="hidden">숨기기</button></div></details></form>';
      }).join("") : '<p class="empty-msg">아직 AI 결과가 없어요.</p>');
  }
  function exportPanel() {
    var c = course(S.cid);
    return "<h2>엑셀용 내보내기</h2><p class=\"muted\">이 과목의 자료만 담긴 엑셀 파일(.xlsx)을 내려받습니다. 시트: 수강생 명단 · 신청 내역 · 출석 · 과제 제출 · 공지</p>" +
      '<a class="btn btn-primary" href="api/admin/courses/' + esc(c.id) + '/export.xlsx">⬇ 「' + esc(c.config.name) + "」 엑셀 내려받기</a>" +
      '<p class="muted small">개인정보가 들어 있으니 내려받은 파일은 안전하게 보관하세요.</p>';
  }

  /* ---------- 회원 관리 ---------- */
  var MST = { pending: "승인 대기", approved: "승인 완료" };
  var MCOLS = [["name", "성명"], ["university", "대학"], ["dept", "학과"], ["studentNo", "학번"], ["phone", "휴대폰번호"], ["email", "이메일"]];
  function loadMembers() {
    return api("GET", "/api/admin/members").then(function (d) {
      S.members = list(d.members);
      if (S.view === "members") drawMembers();
      memberBadge();
    }).catch(fail);
  }
  function memberBadge() {
    var n = S.members.filter(function (m) { return m.status === "pending"; }).length;
    var b = $("[data-member-badge]"); if (b) { b.textContent = n; b.hidden = !n; }
  }
  function members() {
    return '<div class="admin-head"><h1>회원 관리</h1><p class="muted">회원가입한 사람은 <strong>승인</strong>해야 로그인할 수 있어요. 승인을 취소하면 다시 로그인할 수 없게 됩니다. 삭제하면 그 회원의 신청·출석·제출 기록도 함께 지워집니다.</p></div>' +
      '<div class="card admin-card"><div class="member-tools">' +
        '<div class="course-switch compact" role="tablist">' + [["pending", "승인 대기"], ["approved", "승인 완료"], ["", "전체"]].map(function (f) {
          return '<button type="button" class="course-pill' + (S.memberFilter === f[0] ? " active" : "") + '" data-mfilter="' + f[0] + '">' + f[1] + ' <span data-mcount="' + f[0] + '"></span></button>';
        }).join("") + "</div>" +
        '<input type="search" class="member-search" data-msearch placeholder="성명·대학·학과·학번·이메일 검색" value="' + esc(S.memberQuery) + '" aria-label="회원 검색" />' +
      '</div><div data-members><p class="muted">불러오는 중…</p></div></div>';
  }
  function drawMembers() {
    var box = $("[data-members]", root); if (!box) return;
    var q = S.memberQuery.toLowerCase();
    ["pending", "approved", ""].forEach(function (k) {
      var el = $('[data-mcount="' + k + '"]', root);
      if (el) el.textContent = "(" + S.members.filter(function (m) { return !k || m.status === k; }).length + ")";
    });
    var rows = S.members.filter(function (m) {
      if (S.memberFilter && m.status !== S.memberFilter) return false;
      return !q || MCOLS.some(function (c) { return String(m[c[0]] || "").toLowerCase().indexOf(q) >= 0; });
    });
    box.innerHTML = '<div class="table-wrap"><table class="admin-table member-table"><thead><tr>' +
      ["일시", "성명", "대학", "학과", "학번", "휴대폰번호", "이메일", "승인", "수정", "삭제"].map(function (h) { return '<th scope="col">' + h + "</th>"; }).join("") +
      "</tr></thead><tbody>" +
      (rows.length ? rows.map(memberRow).join("") : '<tr><td colspan="10" class="muted center">' + (S.members.length ? "조건에 맞는 회원이 없어요." : "아직 가입한 회원이 없어요.") + "</td></tr>") +
      "</tbody></table></div>";
  }
  function memberRow(m) {
    if (S.editMember === m.id) {
      return '<tr class="editing" data-mrow="' + m.id + '"><td class="nowrap">' + esc(when(m.createdAt)) + "</td>" +
        MCOLS.map(function (c) {
          return '<td><input class="cell-input" name="' + c[0] + '" value="' + esc(m[c[0]]) + '" aria-label="' + c[1] + '"' + (c[0] === "email" ? ' type="email"' : "") + " /></td>";
        }).join("") +
        '<td><span class="att ' + (m.status === "approved" ? "present" : "upcoming") + '">' + MST[m.status] + "</span></td>" +
        '<td class="nowrap" colspan="2"><input class="cell-input" name="password" type="password" autocomplete="new-password" placeholder="새 비밀번호(선택)" aria-label="새 비밀번호" />' +
          '<div class="cell-actions"><button type="button" class="btn btn-primary btn-sm" data-msave="' + m.id + '">저장</button> ' +
          '<button type="button" class="btn btn-outline btn-sm" data-mcancel>취소</button></div><p class="form-error small" data-merr hidden></p></td></tr>';
    }
    return '<tr data-mrow="' + m.id + '"><td class="nowrap">' + esc(when(m.createdAt)) + "</td>" +
      MCOLS.map(function (c) { return "<td" + (c[0] === "email" || c[0] === "phone" ? ' class="nowrap"' : "") + ">" + esc(m[c[0]]) + "</td>"; }).join("") +
      '<td class="nowrap">' + (m.status === "approved"
        ? '<span class="att present">승인 완료</span> <button type="button" class="link-btn small" data-munapprove="' + m.id + '">취소</button>'
        : '<button type="button" class="btn btn-primary btn-sm" data-mapprove="' + m.id + '">승인</button>') + "</td>" +
      '<td><button type="button" class="btn btn-outline btn-sm" data-medit="' + m.id + '">수정</button></td>' +
      '<td><button type="button" class="btn btn-outline btn-sm danger" data-mdel="' + m.id + '">삭제</button></td></tr>';
  }
  function member(id) { return S.members.filter(function (m) { return String(m.id) === String(id); })[0]; }

  /* ---------- 교수 프로필·홈 문구 ---------- */
  var siteCache = null;
  function loadSite() {
    return api("GET", "/api/public/site").then(function (d) {
      siteCache = d.site || clone(window.SITE_CONFIG || {});
      delete siteCache.courses; delete siteCache.clock;
      return siteCache;
    });
  }
  function profile() {
    var s = siteCache || {}, p = s.instructor || {}, ct = p.contact || {}, h = (s.home || {}).hero || {}, b = s.brand || {};
    return '<div class="admin-head"><h1>교수 프로필</h1><p class="muted">교수자 홈(첫 화면)에 보이는 프로필과 소개 문구입니다. 저장하면 사이트에 바로 반영돼요.</p></div>' +
      '<form class="card admin-card" data-profile-form novalidate><h2>프로필</h2><div class="form-grid">' +
        field("성명", inp("p.name", p.name)) +
        field("소속·직위", inp("p.position", p.position)) +
        field("사진 주소", inp("p.photo", p.photo, "text", ' placeholder="assets/professor.jpg"'), "assets 폴더에 사진 파일을 넣고 경로를 적으세요. 비우면 이니셜로 표시됩니다.", true) +
        field("소개", area("p.bio", p.bio, 4), "", true) +
        field("연구 분야(한 줄에 하나)", area("p.research", list(p.research).join("\n"), 3)) +
        field("학력(한 줄에 하나)", area("p.education", list(p.education).join("\n"), 3)) +
        field("주요 경력(한 줄에 하나)", area("p.career", list(p.career).join("\n"), 4)) +
        field("저서·논문(한 줄에 하나)", area("p.books", list(p.books).join("\n"), 4)) +
        field("공개 이메일", inp("p.email", ct.email, "email")) +
        field("연구실", inp("p.office", ct.office)) +
        field("면담 시간", inp("p.hours", ct.hours), "", true) +
      '</div><h2 class="sub-h">교수자 홈 첫 화면</h2><div class="form-grid">' +
        field("사이트 이름(헤더 로고)", inp("b.short", b.short)) +
        field("배지 문구", inp("h.badge", h.badge)) +
        field("큰 제목", inp("h.title", h.title)) +
        field("부제", inp("h.subtitle", h.subtitle)) +
        field("설명", area("h.description", h.description, 3), "", true) +
        field("등록 예정 교과목 수(준비 중 카드)", inp("h.planned", (s.home || {}).plannedCourses == null ? 4 : s.home.plannedCourses, "number", ' min="0" max="4"'), "아직 공개되지 않은 칸을 '교과목 준비 중'으로 보여 줍니다. 0이면 숨김.") +
      '</div><p class="form-error" role="alert" hidden></p><div class="slot-actions"><button type="submit" class="btn btn-primary">저장</button>' +
      '<a class="btn btn-outline" href="./" target="_blank" rel="noopener">교수자 홈 보기</a></div></form>';
  }
  function saveProfile(f) {
    var s = clone(siteCache || {});
    s.instructor = Object.assign({}, s.instructor, {
      name: val(f, "p.name"), position: val(f, "p.position"), photo: val(f, "p.photo"), bio: val(f, "p.bio"),
      research: lines(val(f, "p.research")), education: lines(val(f, "p.education")), career: lines(val(f, "p.career")), books: lines(val(f, "p.books")),
      contact: { email: val(f, "p.email"), office: val(f, "p.office"), hours: val(f, "p.hours") }
    });
    s.brand = Object.assign({}, s.brand, { short: val(f, "b.short") });
    s.home = Object.assign({}, s.home);
    s.home.hero = Object.assign({}, s.home.hero, { badge: val(f, "h.badge"), title: val(f, "h.title"), subtitle: val(f, "h.subtitle"), description: val(f, "h.description") });
    s.home.plannedCourses = Math.max(0, Math.min(4, num(f, "h.planned", 4)));
    if (!s.instructor.name) { var e0 = $(".form-error", f); e0.textContent = "성명을 입력하세요."; e0.hidden = false; return; }
    api("PUT", "/api/admin/site", { site: s }).then(function () { siteCache = s; toast("교수 프로필을 저장했어요 (교수자 홈에 반영)", "ok"); })
      .catch(function (e) { var b = $(".form-error", f); b.textContent = e.message; b.hidden = false; });
  }

  /* ---------- 그리기 ---------- */
  function adminNav() {
    var cur = S.view === "members" ? "members" : S.view === "profile" ? "profile" : "dash";
    return '<nav class="admin-nav" aria-label="관리 메뉴">' + [["dash", "📚 교과목 관리"], ["members", "👥 회원 관리"], ["profile", "👤 교수 프로필"]].map(function (n) {
      return '<button type="button" class="admin-nav-btn' + (cur === n[0] ? " active" : "") + '" data-go="' + n[0] + '"' + (cur === n[0] ? ' aria-current="page"' : "") + ">" + n[1] +
        (n[0] === "members" ? ' <span class="nav-badge" data-member-badge hidden></span>' : "") + "</button>";
    }).join("") + "</nav>";
  }
  function render() {
    headerBar();
    if (S.view === "wizard") root.innerHTML = adminNav() + wizard();
    else if (S.view === "manage" && course(S.cid)) { root.innerHTML = adminNav() + manage(); loadTab(); }
    else if (S.view === "members") { root.innerHTML = adminNav() + members(); drawMembers(); loadMembers(); }
    else if (S.view === "profile") { root.innerHTML = adminNav() + '<p class="muted">불러오는 중…</p>'; loadSite().then(function () { if (S.view === "profile") { root.innerHTML = adminNav() + profile(); memberBadge(); } }).catch(fail); }
    else { S.view = "dash"; root.innerHTML = adminNav() + dash(); }
    memberBadge();
    var wz = $(".wizard", root);
    if (wz) {
      wz.addEventListener("submit", function (e) { e.preventDefault(); saveStep(wz); });
      wz.addEventListener("change", function (e) {
        var m = /^w(\d+)\.hasA$/.exec(e.target.name || "");
        if (m) { var box = $('[data-asg="' + m[1] + '"]', wz); if (box) box.hidden = !e.target.checked; }
      });
    }
  }

  /* ---------- 이벤트 ---------- */
  document.addEventListener("click", function (e) {
    var t = e.target.closest("button, a"); if (!t) return;
    if (t.hasAttribute("data-logout")) { api("POST", "/api/auth/logout", {}).then(function () { location.reload(); }); }
    else if (t.hasAttribute("data-go")) { S.view = t.getAttribute("data-go"); S.editMember = null; loadCourses().then(render); }
    else if (t.hasAttribute("data-new")) { S.view = "wizard"; S.cid = null; S.slot = Number(t.getAttribute("data-new")); S.step = 1; S.draft = newCfg(); render(); }
    else if (t.hasAttribute("data-edit")) { var c = course(t.getAttribute("data-edit")); S.view = "wizard"; S.cid = c.id; S.step = Math.min(5, c.progress + 1); S.draft = clone(c.config); render(); }
    else if (t.hasAttribute("data-step") && S.view === "wizard") {
      if (!S.cid && Number(t.getAttribute("data-step")) > 1) return;
      S.step = Number(t.getAttribute("data-step")); render();
    }
    else if (t.hasAttribute("data-manage")) { S.view = "manage"; S.cid = t.getAttribute("data-manage"); S.data = {}; render(); }
    else if (t.hasAttribute("data-tab")) { S.tab = t.getAttribute("data-tab"); $all("[data-tab]", root).forEach(function (b) { b.classList.toggle("active", b === t); }); loadTab(); }
    else if (t.hasAttribute("data-publish")) {
      var on = t.getAttribute("data-publish") === "1";
      if (!on && !confirm("비공개로 바꾸면 사이트에서 이 과목이 사라지고 학생은 강의실에 들어갈 수 없어요. 계속할까요?")) return;
      api("POST", "/api/admin/courses/" + S.cid + "/publish", { publish: on }).then(function () { toast(on ? "사이트에 공개했어요 🌸" : "비공개로 바꿨어요", "ok"); return loadCourses(); }).then(render).catch(fail);
    }
    else if (t.hasAttribute("data-import-config")) importData(fromConfigJs(), "config.js에 적힌 사이트 문구와 과목(최대 4개)을 불러옵니다.");
    else if (t.hasAttribute("data-decide")) {
      api("POST", "/api/admin/enrollments/" + t.getAttribute("data-decide"), { status: t.getAttribute("data-status") }).then(function () { toast("처리했어요", "ok"); loadCourses(); loadTab(); }).catch(fail);
    }
    else if (t.hasAttribute("data-notice-edit")) {
      var n = list(S.data.notices).filter(function (x) { return String(x.id) === t.getAttribute("data-notice-edit"); })[0], f = $("[data-notice-form]", root);
      f.elements.nid.value = n.id; f.elements.title.value = n.title; f.elements.body.value = n.body; f.elements.date.value = n.date; f.elements.pinned.checked = n.pinned;
      $("button[type=submit]", f).textContent = "공지 수정 저장"; f.scrollIntoView({ behavior: "smooth" });
    }
    else if (t.hasAttribute("data-notice-del")) {
      if (!confirm("이 공지를 삭제할까요? 되돌릴 수 없어요.")) return;
      api("DELETE", "/api/admin/notices/" + t.getAttribute("data-notice-del")).then(function () { toast("삭제했어요"); loadTab(); }).catch(fail);
    }
    else if (t.hasAttribute("data-notice-reset")) { setTimeout(function () { var f = $("[data-notice-form]", root); f.elements.nid.value = ""; $("button[type=submit]", f).textContent = "공지 등록"; }, 0); }
    else if (t.hasAttribute("data-ai-goto")) { S.tab = "ai"; S.aiFilter = t.getAttribute("data-ai-goto"); render(); }
    else if (t.hasAttribute("data-mfilter")) { S.memberFilter = t.getAttribute("data-mfilter"); $all("[data-mfilter]", root).forEach(function (b) { b.classList.toggle("active", b === t); }); drawMembers(); }
    else if (t.hasAttribute("data-mapprove") || t.hasAttribute("data-munapprove")) {
      var ok = t.hasAttribute("data-mapprove"), mid = t.getAttribute(ok ? "data-mapprove" : "data-munapprove"), mm = member(mid);
      if (!ok && !confirm((mm ? mm.name + " 님의 " : "") + "승인을 취소할까요? 이 회원은 다시 승인될 때까지 로그인할 수 없어요.")) return;
      t.disabled = true;
      api("POST", "/api/admin/members/" + mid + "/approve", { approved: ok }).then(function () { toast(ok ? "승인했어요 — 이제 로그인할 수 있어요" : "승인을 취소했어요", "ok"); loadMembers(); }).catch(function (err) { t.disabled = false; fail(err); });
    }
    else if (t.hasAttribute("data-medit")) { S.editMember = Number(t.getAttribute("data-medit")); drawMembers(); var fi = $("tr.editing input", root); if (fi) fi.focus(); }
    else if (t.hasAttribute("data-mcancel")) { S.editMember = null; drawMembers(); }
    else if (t.hasAttribute("data-msave")) {
      var row = t.closest("tr"), body = {}, errBox = $("[data-merr]", row);
      $all("input", row).forEach(function (i) { body[i.name] = i.name === "password" ? i.value : i.value.trim(); });
      if (!body.password) delete body.password;
      api("PUT", "/api/admin/members/" + t.getAttribute("data-msave"), body).then(function () {
        S.editMember = null; toast("회원 정보를 고쳤어요" + (body.password ? " (비밀번호 재설정 — 기존 로그인은 끊겼어요)" : ""), "ok"); loadMembers();
      }).catch(function (err) {
        var msgs = err.fields ? Object.keys(err.fields).map(function (k) { return err.fields[k]; }) : [err.message];
        errBox.textContent = msgs.join(" "); errBox.hidden = false;
        $all("input", row).forEach(function (i) { i.classList.toggle("invalid", !!(err.fields && err.fields[i.name])); });
      });
    }
    else if (t.hasAttribute("data-mdel")) {
      var dm = member(t.getAttribute("data-mdel"));
      if (!dm || !confirm("「" + dm.name + " (" + dm.email + ")」 회원을 삭제할까요?\n이 회원의 수강 신청·출석·과제 제출·게시글 기록도 함께 삭제되며 되돌릴 수 없어요.")) return;
      api("DELETE", "/api/admin/members/" + dm.id).then(function () { toast("회원을 삭제했어요"); loadMembers(); loadCourses(); }).catch(fail);
    }
    else if (t.hasAttribute("data-evaluate")) {
      t.disabled = true; t.textContent = "분석 중… (학생 수에 따라 시간이 걸려요)";
      api("POST", "/api/admin/courses/" + S.cid + "/ai/evaluate", {}).then(function (d) { toast(d.count + "명의 참여 분석 초안을 만들었어요. 검토 후 공개하세요.", "ok"); S.aiFilter = "board_eval"; loadTab(); })
        .catch(function (err) { fail(err); loadTab(); });
    }
  });
  document.addEventListener("submit", function (e) {
    var f = e.target;
    if (f.hasAttribute("data-profile-form")) { e.preventDefault(); saveProfile(f); return; }
    if (f.hasAttribute("data-notice-form")) {
      e.preventDefault();
      var body = { title: val(f, "title"), body: val(f, "body"), date: val(f, "date"), pinned: val(f, "pinned") }, nid = val(f, "nid");
      (nid ? api("PUT", "/api/admin/notices/" + nid, body) : api("POST", "/api/admin/courses/" + S.cid + "/notices", body))
        .then(function () { toast(nid ? "공지를 고쳤어요" : "공지를 올렸어요 (수강생 화면에 바로 반영)", "ok"); loadTab(); }).catch(fail);
    } else if (f.hasAttribute("data-ai-id")) {
      e.preventDefault();
      var id = f.getAttribute("data-ai-id"), r = list(S.data.results).filter(function (x) { return String(x.id) === id; })[0];
      var status = (e.submitter && e.submitter.getAttribute("data-ai-status")) || "published";
      api("PUT", "/api/admin/ai/" + id, { status: status, output: readEditor(f, r.output, "o.") })
        .then(function () { toast(status === "published" ? "검토 완료 — 학생에게 공개했어요" : status === "hidden" ? "숨겼어요" : "수정 내용을 저장했어요", "ok"); loadTab(); }).catch(fail);
    }
  });
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.hasAttribute("data-att-user")) {
      api("POST", "/api/admin/courses/" + S.cid + "/attendance", { userId: Number(t.getAttribute("data-att-user")), sessionKey: t.getAttribute("data-att-key"), status: t.value || null })
        .then(function () { t.className = "att-sel " + (t.value || "missing"); toast("출석을 저장했어요", "ok"); }).catch(fail);
    } else if (t.hasAttribute("data-ai-filter")) { S.aiFilter = t.value; loadTab(); }
    else if (t.hasAttribute("data-import") && t.files && t.files[0]) {
      var file = t.files[0], rd = new FileReader();
      rd.onload = function () {
        var data; try { data = JSON.parse(rd.result); } catch (err) { toast("JSON 파일을 읽지 못했어요."); return; }
        importData(data, "「" + file.name + "」의 공개 콘텐츠 설정을 불러옵니다.");
      };
      rd.readAsText(file, "utf-8");
      t.value = "";
    }
  });

  document.addEventListener("input", function (e) {
    if (e.target.hasAttribute && e.target.hasAttribute("data-msearch")) { S.memberQuery = e.target.value.trim(); drawMembers(); }
  });
  document.addEventListener("keydown", function (e) {
    var row = e.target.closest && e.target.closest("tr.editing");
    if (!row) return;
    if (e.key === "Enter") { e.preventDefault(); var b = $("[data-msave]", row); if (b) b.click(); }
    else if (e.key === "Escape") { S.editMember = null; drawMembers(); }
  });

  boot();
})(window.ENI);
