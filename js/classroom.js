/* =========================================================
 * 내 강의실 — 로그인, 공지, 출석 체크, 과제 제출(자가 점검)
 * ========================================================= */
(function (ENI) {
  "use strict";
  var esc = ENI.esc, $ = ENI.$, list = ENI.list;
  var root, tab = "notice", selected = null, openNotice = null;
  var checks = {}, files = {}, drafts = {}, loginError = "";
  var DEMO = { studentId: "2026000000", name: "데모 수강생", email: "demo@example.com", dept: "데모학과", grade: "1학년", motive: "데모 계정으로 내 강의실 기능을 체험합니다.", agree: true };

  function fmtSize(b) { return b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + "KB" : (b / 1048576).toFixed(1) + "MB"; }

  /* ---------- 로그인 화면 ---------- */
  function loginView() {
    if (ENI.isServer()) {
      return '<div class="classroom-login card">' +
        '<div class="login-side"><div class="login-icon" aria-hidden="true">🔐</div><h3>내 강의실 로그인</h3>' +
        '<p class="muted">회원가입 때 만든 이메일과 비밀번호로 로그인하세요. 관리자가 가입을 승인해야 로그인할 수 있어요.</p>' +
        '<p class="demo-note server">🔒 강의실·제출물은 수강이 승인된 본인만 볼 수 있어요.</p></div>' +
        '<form class="login-form" novalidate>' +
          '<div class="field"><label for="l-email">이메일</label><input id="l-email" type="email" autocomplete="username" placeholder="you@korea.ac.kr" required /></div>' +
          '<div class="field"><label for="l-pw">비밀번호</label><input id="l-pw" type="password" autocomplete="current-password" required /></div>' +
          '<p class="form-error" role="alert"' + (loginError ? "" : " hidden") + ">" + esc(loginError) + "</p>" +
          '<button type="submit" class="btn btn-primary btn-block">로그인</button>' +
          '<div class="login-alt"><button type="button" class="link-btn" data-auth="signup">아직 계정이 없다면 → 회원가입</button>' +
          '<span class="muted small">비밀번호를 잊었다면 교수자에게 재설정을 요청하세요.</span></div>' +
        "</form></div>";
    }
    return '<div class="classroom-login card">' +
      '<div class="login-side"><div class="login-icon" aria-hidden="true">🔐</div><h3>내 강의실 로그인</h3>' +
      '<p class="muted">수강 신청 때 입력한 학번과 이메일로 로그인하세요.</p>' +
      '<p class="demo-note">ℹ 데모 모드: 비밀번호 없이 신청 내역으로 확인하며, 기록은 이 브라우저에만 저장됩니다.</p></div>' +
      '<form class="login-form" novalidate>' +
        '<div class="field"><label for="l-id">학번</label><input id="l-id" inputmode="numeric" autocomplete="username" placeholder="2026123456" required /></div>' +
        '<div class="field"><label for="l-email">이메일</label><input id="l-email" type="email" autocomplete="email" placeholder="you@korea.ac.kr" required /></div>' +
        '<p class="form-error" role="alert"' + (loginError ? "" : " hidden") + ">" + esc(loginError) + "</p>" +
        '<button type="submit" class="btn btn-primary btn-block">로그인</button>' +
        '<div class="login-alt"><button type="button" class="link-btn" data-demo-login>데모 계정으로 체험하기</button>' +
        '<a class="link-btn" href="#apply">아직 신청 전이라면 → 수강 신청</a></div>' +
      "</form></div>";
  }

  /* ---------- 공지 ---------- */
  function noticesOf(c) {
    return ENI.store.notices(c).slice().sort(function (a, b) {
      if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
      return String(b.date).localeCompare(String(a.date));
    });
  }
  function unreadCount(c, u) {
    var read = ENI.store.readNotices(u.studentId, c.id);
    return ENI.store.notices(c).filter(function (n) { return !read[n.id]; }).length;
  }
  function noticeView(c, u) {
    var read = ENI.store.readNotices(u.studentId, c.id);
    var ns = noticesOf(c);
    if (!ns.length) return '<p class="empty-msg">등록된 공지가 없어요.</p>';
    return '<ul class="notice-list">' + ns.map(function (n) {
      var isOpen = String(openNotice) === String(n.id), unread = !read[n.id];
      var d = ENI.parseDate(n.date);
      return '<li class="notice' + (isOpen ? " open" : "") + (unread ? " unread" : "") + '">' +
        '<button type="button" class="notice-head" data-notice="' + esc(n.id) + '" aria-expanded="' + isOpen + '">' +
          (n.pinned ? '<span class="pin">📌 고정</span>' : "") +
          '<span class="notice-title">' + esc(n.title) + "</span>" +
          (unread ? '<span class="new">NEW</span>' : "") +
          '<span class="notice-date">' + (d ? ENI.fmtShort(d) : "") + "</span>" +
        "</button>" +
        (isOpen ? '<div class="notice-body"><p>' + esc(n.body) + "</p></div>" : "") +
        "</li>";
    }).join("") + "</ul>";
  }

  /* ---------- 출석 ---------- */
  function attendState(c, u) {
    var sch = ENI.schedule(c), now = ENI.now();
    var cfg = c.attendance || {}, before = (cfg.openBeforeMin == null ? 10 : cfg.openBeforeMin) * 60000, after = (cfg.closeAfterMin == null ? 20 : cfg.closeAfterMin) * 60000;
    var rec = ENI.store.attendanceOf(c.id, u.studentId);
    var det = ENI.store.attendanceDetail ? ENI.store.attendanceDetail(c.id) : {}; // 교수자가 고친 출석(지각·공결·결석)
    var enr = ENI.store.enrollmentOf(c.id, u.studentId);
    var since = enr ? new Date(enr.createdAt) : null;
    var rows = sch.sessions.map(function (s) {
      var openAt = new Date(s.start - before), closeAt = new Date(s.start.getTime() + after);
      var status;
      if (det[s.key] && det[s.key].byAdmin) status = det[s.key].status;
      else if (rec[s.key]) status = "present";
      else if (since && s.end < since) status = "before";
      else if (now >= openAt && now <= closeAt) status = "open";
      else if (now < openAt) status = "upcoming";
      else status = "absent";
      return { s: s, status: status, at: rec[s.key] ? new Date(rec[s.key]) : null, openAt: openAt, closeAt: closeAt };
    });
    return rows;
  }
  function attendView(c, u) {
    var rows = attendState(c, u), now = ENI.now();
    var current = rows.filter(function (r) { return r.status === "open"; })[0];
    var todayRow = current || rows.filter(function (r) { return ENI.sameDay(r.s.start, now); })[0];
    var next = rows.filter(function (r) { return r.status === "upcoming"; })[0];
    var hero;
    if (current) {
      hero = '<div class="attend-hero live"><p class="attend-k">지금 출석할 수 있어요</p>' +
        "<h4>" + current.s.week + "주차 · " + ENI.fmtDate(current.s.start) + " " + ENI.fmtTime(current.s.start) + "</h4>" +
        '<p class="muted">' + ENI.fmtTime(current.closeAt) + "까지 출석 가능 · " + esc(current.s.location) + "</p>" +
        '<button type="button" class="btn btn-primary attend-btn" data-checkin="' + esc(current.s.key) + '">✋ 출석 체크</button></div>';
    } else if (todayRow && todayRow.status === "present") {
      hero = '<div class="attend-hero done"><p class="attend-k">오늘 출석 완료</p><h4>' + todayRow.s.week + "주차 · " + ENI.fmtTime(todayRow.at) + ' 출석</h4><p class="muted">수고했어요! 🌸</p></div>';
    } else if (todayRow && todayRow.status === "upcoming") {
      hero = '<div class="attend-hero"><p class="attend-k">오늘 수업</p><h4>' + ENI.fmtTime(todayRow.s.start) + " 시작</h4><p class=\"muted\">" + ENI.fmtTime(todayRow.openAt) + "부터 출석할 수 있어요.</p></div>";
    } else if (next) {
      hero = '<div class="attend-hero"><p class="attend-k">다음 수업</p><h4>' + next.s.week + "주차 · " + ENI.fmtDate(next.s.start) + " " + ENI.fmtTime(next.s.start) + '</h4><p class="muted">수업 시작 ' + ((c.attendance && c.attendance.openBeforeMin) || 10) + "분 전부터 출석 버튼이 열려요.</p></div>";
    } else {
      hero = '<div class="attend-hero"><p class="attend-k">출석</p><h4>남은 수업이 없어요</h4></div>';
    }
    var ATT = { present: 1, late: 1, excused: 1 };
    var counted = rows.filter(function (r) { return ATT[r.status] || r.status === "absent"; });
    var present = rows.filter(function (r) { return ATT[r.status]; }).length;
    var rate = counted.length ? Math.round(present / counted.length * 100) : 0;
    var LABEL = { present: "출석", late: "지각", excused: "공결", absent: "결석", upcoming: "예정", open: "출석 가능", before: "신청 전" };
    return '<div class="attend-top">' + hero +
      '<div class="attend-stats"><div><strong>' + present + "</strong><span>출석</span></div>" +
      "<div><strong>" + (counted.length - present) + "</strong><span>결석</span></div>" +
      '<div><strong>' + rate + "%</strong><span>출석률</span></div></div></div>" +
      '<div class="table-wrap"><table class="attend-table"><thead><tr><th scope="col">주차</th><th scope="col">수업일</th><th scope="col">상태</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return "<tr" + (ENI.sameDay(r.s.start, now) ? ' class="today"' : "") + "><td>" + r.s.week + "주차</td><td>" + ENI.fmtShort(r.s.start) + " " + ENI.fmtTime(r.s.start) + "</td>" +
          '<td><span class="att ' + r.status + '">' + LABEL[r.status] + (r.at ? " " + ENI.fmtTime(r.at) : "") + "</span></td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  /* ---------- 과제 ---------- */
  function openTaskCount(c, u) {
    var now = ENI.now();
    return ENI.schedule(c).assignments.filter(function (a) { return a.due > now && !ENI.store.submissionOf(a.id, u.studentId); }).length;
  }
  function taskList(c, u) {
    var as = ENI.schedule(c).assignments;
    return '<ul class="task-list">' + as.map(function (a) {
      var sub = ENI.store.submissionOf(a.id, u.studentId), r = ENI.remaining(a.due);
      var st = sub ? '<span class="status ok">제출 완료' + (sub.late ? "(지각)" : "") + "</span>" : r.state === "closed" ? '<span class="status closed">마감</span>' : '<span class="status no">미제출</span>';
      return '<li><button type="button" class="task-item' + (selected === a.id ? " active" : "") + '" data-task="' + esc(a.id) + '" aria-pressed="' + (selected === a.id) + '">' +
        '<span class="task-week">' + a.week + "주차</span>" +
        '<span class="task-name">' + esc(a.title) + "</span>" +
        '<span class="task-due">' + ENI.fmtShort(a.due) + " " + ENI.fmtTime(a.due) + ' · <span class="countdown" data-due="' + a.due.getTime() + '" data-state="' + r.state + '">' + r.text + "</span></span>" +
        st + "</button></li>";
    }).join("") + "</ul>";
  }
  function canSubmit(c, a) { return a.due > ENI.now() || !!c.allowLate; }
  function taskDetail(c, u) {
    var a = ENI.findAssignment(selected);
    if (!a || a.courseId !== c.id) return '<div class="task-detail empty"><p>왼쪽에서 과제를 고르세요.</p></div>';
    var sub = ENI.store.submissionOf(a.id, u.studentId), r = ENI.remaining(a.due);
    var ck = checks[a.id] || (checks[a.id] = (sub && sub.checks) ? sub.checks.slice() : []);
    if (a.type === "writing") return writingDetail(c, a, sub, ck, r);
    var file = files[a.id];
    var open = canSubmit(c, a), late = a.due <= ENI.now();
    var reqLeft = a.checklist.filter(function (x) { return x.required && ck.indexOf(x.id) < 0; }).length;
    var fileErr = file ? fileProblem(a, file) : "";
    var ready = open && !reqLeft && file && !fileErr;

    var receipt = sub ? '<div class="receipt"><p class="receipt-k">✅ 제출 완료' + (sub.count > 1 ? " (" + sub.count + "회 제출)" : "") + "</p>" +
      '<p><strong>' + esc(sub.fileName) + "</strong> · " + fmtSize(sub.size) + "</p>" +
      '<p class="muted">' + ENI.fmtDateTime(new Date(sub.submittedAt)) + " 제출" + (sub.late ? " · 지각 제출" : "") + "</p>" +
      (sub.fileKey ? '<button type="button" class="link-btn" data-download="' + esc(sub.fileKey) + '" data-name="' + esc(sub.fileName) + '">⬇ 제출한 파일 받기</button>' : "") + "</div>" : "";

    var form = !open ? '<div class="closed-msg">⏰ 마감된 과제예요. 더 이상 제출할 수 없어요.</div>' :
      '<div class="selfcheck"><p class="sc-title">자가 점검 <span class="muted">— 필수 항목을 모두 확인해야 제출할 수 있어요</span></p>' +
        (a.checklist.length ? '<ul class="sc-list">' + a.checklist.map(function (x) {
          var on = ck.indexOf(x.id) >= 0;
          return '<li><label class="sc-item' + (on ? " on" : "") + '"><input type="checkbox" data-check="' + x.id + '"' + (on ? " checked" : "") + " />" +
            '<span class="sc-box" aria-hidden="true"></span><span class="sc-text">' + esc(x.text) + "</span>" +
            '<span class="sc-tag ' + (x.required ? "req" : "") + '">' + (x.required ? "필수" : "선택") + "</span></label></li>";
        }).join("") + "</ul>" : '<p class="muted">점검 항목이 없어요.</p>') +
      "</div>" +
      '<label class="dropzone' + (file ? " has" : "") + (fileErr ? " bad" : "") + '" data-drop>' +
        '<input type="file" class="sr-only" data-file' + (a.accept ? ' accept="' + esc(a.accept) + '"' : "") + " />" +
        (file ? '<span class="dz-icon" aria-hidden="true">📄</span><span><strong>' + esc(file.name) + "</strong> · " + fmtSize(file.size) + "</span><span class=\"dz-sub\">다른 파일을 고르려면 누르세요</span>"
              : '<span class="dz-icon" aria-hidden="true">📤</span><span><strong>파일을 끌어다 놓거나 눌러서 선택</strong></span><span class="dz-sub">' + esc(a.accept || "모든 형식") + " · 최대 " + a.maxSizeMB + "MB</span>") +
      "</label>" +
      (fileErr ? '<p class="form-error">' + esc(fileErr) + "</p>" : "") +
      '<button type="button" class="btn btn-primary btn-block" data-submit="' + esc(a.id) + '"' + (ready ? "" : " disabled") + ">" +
        (sub ? "다시 제출하기" : late ? "지각 제출하기" : "과제 제출하기") + "</button>" +
      '<p class="submit-hint">' + (ready ? "제출할 준비가 되었어요." : !file ? "파일을 선택하세요." + (reqLeft ? " 필수 점검 항목 " + reqLeft + "개가 남았어요." : "") : reqLeft ? "필수 점검 항목 " + reqLeft + "개를 확인하세요." : fileErr ? "파일을 다시 확인하세요." : "") + "</p>";

    return '<div class="task-detail">' +
      '<p class="task-label">' + a.week + "주차 과제</p><h4>" + esc(a.title) + "</h4>" +
      '<p class="task-desc">' + esc(a.desc) + "</p>" +
      '<dl class="task-meta"><div><dt>마감</dt><dd>' + ENI.fmtDateTime(a.due) + "</dd></div>" +
      '<div><dt>남은 시간</dt><dd><span class="countdown" data-due="' + a.due.getTime() + '" data-state="' + r.state + '">' + r.text + "</span></dd></div></dl>" +
      receipt + form + "</div>";
  }
  /* ---------- 글쓰기 과제: 화면에서 쓰고 제출 → AI 피드백(교수자 검토 후 공개) ---------- */
  function checklistHtml(a, ck) {
    return '<div class="selfcheck"><p class="sc-title">자가 점검 <span class="muted">— 필수 항목을 모두 확인해야 제출할 수 있어요</span></p>' +
      (a.checklist.length ? '<ul class="sc-list">' + a.checklist.map(function (x) {
        var on = ck.indexOf(x.id) >= 0;
        return '<li><label class="sc-item' + (on ? " on" : "") + '"><input type="checkbox" data-check="' + x.id + '"' + (on ? " checked" : "") + " />" +
          '<span class="sc-box" aria-hidden="true"></span><span class="sc-text">' + esc(x.text) + "</span>" +
          '<span class="sc-tag ' + (x.required ? "req" : "") + '">' + (x.required ? "필수" : "선택") + "</span></label></li>";
      }).join("") + "</ul>" : '<p class="muted">점검 항목이 없어요.</p>') + "</div>";
  }
  function charRule(a) {
    return a.minChars && a.maxChars ? a.minChars + "~" + a.maxChars + "자" : a.minChars ? a.minChars + "자 이상" : a.maxChars ? a.maxChars + "자 이하" : "분량 제한 없음";
  }
  function writingState(a, text, ck) {
    var n = text.trim().length;
    var reqLeft = a.checklist.filter(function (x) { return x.required && ck.indexOf(x.id) < 0; }).length;
    var lenErr = !n ? "내용을 입력하세요." : a.minChars && n < a.minChars ? (a.minChars - n) + "자 더 써야 해요." : a.maxChars && n > a.maxChars ? (n - a.maxChars) + "자 줄여야 해요." : "";
    return { n: n, reqLeft: reqLeft, lenErr: lenErr, ready: !lenErr && !reqLeft };
  }
  function writingDetail(c, a, sub, ck, r) {
    var head = '<p class="task-label">' + a.week + "주차 글쓰기 과제</p><h4>" + esc(a.title) + "</h4>" +
      '<p class="task-desc">' + esc(a.desc) + "</p>" +
      '<dl class="task-meta"><div><dt>마감</dt><dd>' + ENI.fmtDateTime(a.due) + "</dd></div>" +
      '<div><dt>남은 시간</dt><dd><span class="countdown" data-due="' + a.due.getTime() + '" data-state="' + r.state + '">' + r.text + "</span></dd></div>" +
      "<div><dt>분량</dt><dd>" + charRule(a) + "</dd></div></dl>";
    if (!ENI.isServer()) return '<div class="task-detail">' + head + '<div class="closed-msg">✍ 글쓰기 제출과 AI 피드백은 서버에 연결된 사이트에서 사용할 수 있어요.</div></div>';
    var receipt = "";
    if (sub) {
      receipt = '<div class="receipt"><p class="receipt-k">✅ 제출 완료' + (sub.count > 1 ? " (" + sub.count + "회 제출)" : "") + "</p>" +
        '<p class="muted">' + ENI.fmtDateTime(new Date(sub.submittedAt)) + " 제출 · " + (sub.text || "").length + "자" + (sub.late ? " · 지각 제출" : "") + "</p>" +
        '<details class="my-text"><summary>제출한 글 보기</summary><div class="pre">' + esc(sub.text || "") + "</div></details></div>" +
        (sub.feedback && ENI.aiui ? ENI.aiui.feedbackHtml(sub.feedback)
          : sub.feedbackPending ? '<div class="ai-box pending"><p class="ai-k">🤖 AI 피드백</p><p class="muted">AI 피드백이 만들어졌고, 교수자가 검토한 뒤 공개돼요.</p></div>'
          : (c.ai && c.ai.enabled) ? '<div class="ai-box pending"><p class="ai-k">🤖 AI 피드백</p><p class="muted">피드백을 만드는 중이에요… 잠시 뒤 자동으로 나타나요.</p></div>' : "");
    }
    var open = canSubmit(c, a), late = a.due <= ENI.now();
    if (!open) return '<div class="task-detail">' + head + receipt + '<div class="closed-msg">⏰ 마감된 과제예요. 더 이상 제출할 수 없어요.</div></div>';
    if (drafts[a.id] == null) drafts[a.id] = sub ? sub.text || "" : "";
    var st = writingState(a, drafts[a.id], ck);
    return '<div class="task-detail">' + head + receipt + checklistHtml(a, ck) +
      '<div class="writer"><label for="w-' + esc(a.id) + '" class="writer-label">글쓰기</label>' +
      '<textarea id="w-' + esc(a.id) + '" class="writer-text" data-writer="' + esc(a.id) + '" rows="12" placeholder="여기에 글을 쓰세요. 임시 저장은 이 화면을 떠나기 전까지 유지돼요.">' + esc(drafts[a.id]) + "</textarea>" +
      '<p class="writer-count" data-count-for="' + esc(a.id) + '"><span>' + st.n + "</span>자 · " + charRule(a) + (st.lenErr ? ' · <em>' + esc(st.lenErr) + "</em>" : "") + "</p></div>" +
      '<button type="button" class="btn btn-primary btn-block" data-submit-text="' + esc(a.id) + '"' + (st.ready ? "" : " disabled") + ">" +
        (sub ? "고쳐서 다시 제출" : late ? "지각 제출하기" : "글 제출하기") + "</button>" +
      '<p class="submit-hint" data-hint-for="' + esc(a.id) + '">' + (st.ready ? "제출하면 " + ((c.ai && c.ai.enabled) ? "AI 피드백이 만들어지고 교수자 검토 후 공개돼요." : "교수자에게 전달돼요.") : st.reqLeft ? "필수 점검 항목 " + st.reqLeft + "개를 확인하세요." : esc(st.lenErr)) + "</p></div>";
  }
  function updateWriter(a) {
    var st = writingState(a, drafts[a.id] || "", checks[a.id] || []);
    var cnt = root.querySelector('[data-count-for="' + a.id + '"]');
    if (cnt) cnt.innerHTML = "<span>" + st.n + "</span>자 · " + charRule(a) + (st.lenErr ? " · <em>" + esc(st.lenErr) + "</em>" : "");
    var btn = root.querySelector('[data-submit-text="' + a.id + '"]'); if (btn) btn.disabled = !st.ready;
    var hint = root.querySelector('[data-hint-for="' + a.id + '"]');
    if (hint) hint.textContent = st.ready ? "제출할 준비가 되었어요." : st.reqLeft ? "필수 점검 항목 " + st.reqLeft + "개를 확인하세요." : st.lenErr;
  }

  function fileProblem(a, file) {
    if (file.size > a.maxSizeMB * 1048576) return "파일이 너무 커요. 최대 " + a.maxSizeMB + "MB까지 올릴 수 있어요.";
    if (a.accept) {
      var exts = a.accept.split(",").map(function (s) { return s.trim().toLowerCase(); });
      var name = file.name.toLowerCase();
      if (!exts.some(function (x) { return name.slice(-x.length) === x; })) return "제출 형식이 아니에요. (" + a.accept + ")";
    }
    return "";
  }

  /* ---------- 전체 렌더 ---------- */
  function render() {
    if (!root) return;
    var body = $(".classroom-body", root);
    var u = ENI.store.currentUser(), c = ENI.course();
    if (!u) { body.innerHTML = loginView(); return; }
    var mine = ENI.store.myCourseIds(u.studentId);
    var top = '<div class="cr-top card"><div class="cr-user"><span class="avatar" aria-hidden="true">' + esc((u.name || "?").charAt(0)) + "</span>" +
      "<div><strong>" + esc(u.name) + '님</strong><span class="muted">' + esc(u.role === "admin" ? "관리자" : u.studentId) + "</span></div></div>" +
      ENI.courseSwitch("compact") +
      '<button type="button" class="btn btn-outline btn-sm" data-logout>로그아웃</button></div>';
    if (u.role === "admin") {
      body.innerHTML = top + '<div class="card cr-empty"><h3>관리자 계정으로 로그인했어요</h3><p class="muted">수강생 명단·공지·출석·과제·AI 검토는 관리자 화면에서 관리합니다.</p>' +
        '<div class="done-actions"><a class="btn btn-primary" href="admin.html">관리자 화면 열기</a></div></div>';
      return;
    }
    var enr = ENI.isServer() ? ENI.store.enrollmentOf(c.id) : null;
    if (enr && enr.status !== "approved" && mine.indexOf(c.id) < 0) {
      body.innerHTML = top + '<div class="card cr-empty"><h3>' + (enr.status === "pending" ? "⏳ 수강 승인을 기다리고 있어요" : "수강 신청이 반려되었어요") + "</h3>" +
        '<p class="muted">「' + esc(c.name) + "」 " + (enr.status === "pending" ? "신청이 접수되었습니다. 교수자가 승인하면 이 강의실이 자동으로 열려요." : "자세한 내용은 교수자에게 문의하세요.") + "</p></div>";
      return;
    }
    if (mine.indexOf(c.id) < 0) {
      body.innerHTML = top + '<div class="card cr-empty"><h3>「' + esc(c.name) + "」은(는) 아직 신청하지 않은 과목이에요</h3>" +
        '<p class="muted">수강 신청을 하면 이 과목의 강의실이 열려요.</p>' +
        '<div class="done-actions"><a class="btn btn-primary" href="#apply">이 과목 수강 신청</a></div>' +
        (mine.length ? '<p class="muted">신청한 과목: ' + mine.map(function (id) { var x = ENI.getCourse(id); return '<button type="button" class="link-btn course-pill" data-course="' + esc(id) + '">' + esc(x ? x.name : id) + "</button>"; }).join(" ") + "</p>" : "") +
        "</div>";
      return;
    }
    var asg = ENI.schedule(c).assignments;
    if (!asg.some(function (a) { return a.id === selected; })) {
      var firstOpen = asg.filter(function (a) { return a.due > ENI.now(); })[0];
      selected = (firstOpen || asg[0] || {}).id || null;
    }
    var unread = unreadCount(c, u), openTasks = openTaskCount(c, u);
    var live = attendState(c, u).some(function (r) { return r.status === "open"; });
    var tabs = [
      { id: "notice", label: "📢 공지", badge: unread ? unread : "" },
      { id: "attend", label: "✋ 출석", badge: live ? "지금" : "" },
      { id: "task", label: "📝 과제 제출", badge: openTasks ? openTasks : "" }
    ];
    var aiOn = ENI.isServer() && c.ai && c.ai.enabled && ENI.aiui;
    if (aiOn) {
      tabs.push({ id: "board", label: "💬 토론", badge: "" });
      tabs.push({ id: "study", label: "🔎 논문·AI", badge: "" });
    } else if (tab === "board" || tab === "study") tab = "notice";
    var panel = tab === "notice" ? noticeView(c, u) : tab === "attend" ? attendView(c, u)
      : tab === "board" || tab === "study" ? '<div class="ai-mount" data-ai-tab="' + tab + '"></div>'
      : '<div class="task-layout">' + taskList(c, u) + taskDetail(c, u) + "</div>";
    body.innerHTML = top +
      '<div class="card cr-main"><div class="cr-tabs" role="tablist">' + tabs.map(function (t) {
        return '<button type="button" role="tab" class="cr-tab' + (tab === t.id ? " active" : "") + '" data-tab="' + t.id + '" aria-selected="' + (tab === t.id) + '">' + t.label +
          (t.badge !== "" ? '<span class="badge">' + t.badge + "</span>" : "") + "</button>";
      }).join("") + '</div><div class="cr-panel" role="tabpanel">' + panel + "</div></div>";
    var mount = $(".ai-mount", body);
    if (mount) ENI.aiui.mount(mount, c, tab);
  }

  function demoLogin() {
    var c = ENI.course();
    var rec = Object.assign({ courseId: c.id }, DEMO);
    var p = ENI.store.enrollmentOf(c.id, DEMO.studentId) ? Promise.resolve() : ENI.store.addEnrollment(rec);
    p.catch(function () {}).then(function () {
      return ENI.store.login(DEMO.studentId, DEMO.email);
    }).then(function () { ENI.toast("데모 수강생으로 로그인했어요", "ok"); })
      .catch(function (e) { loginError = e.message; render(); });
  }

  function init() {
    root = document.getElementById("classroom");
    if (!root) return;
    root.innerHTML = '<div class="container">' + ENI.head(ENI.C.classroomTitle) + '<div class="classroom-body"></div></div>';

    root.addEventListener("submit", function (e) {
      if (!e.target.classList.contains("login-form")) return;
      e.preventDefault();
      if (ENI.isServer()) {
        var em = $("#l-email", root).value.trim(), pw = $("#l-pw", root).value;
        if (!em || !pw) { loginError = "이메일과 비밀번호를 모두 입력하세요."; render(); $("#l-email", root).value = em; return; }
        ENI.store.login(em, pw).then(function (u) {
          loginError = "";
          var mine = ENI.store.myCourseIds();
          if (mine.length && mine.indexOf(ENI.course().id) < 0) ENI.setCourse(mine[0]);
          render();
          ENI.toast(u.name + "님, 환영해요!", "ok");
        }).catch(function (err) { loginError = err.message; render(); var f = $("#l-email", root); if (f) f.value = em; });
        return;
      }
      var id = $("#l-id", root).value.trim(), email = $("#l-email", root).value.trim();
      if (!id || !email) { loginError = "학번과 이메일을 모두 입력하세요."; render(); return; }
      ENI.store.login(id, email).then(function (u) {
        loginError = "";
        var mine = ENI.store.myCourseIds(u.studentId);
        if (mine.length && mine.indexOf(ENI.course().id) < 0) ENI.setCourse(mine[0]);
        ENI.toast(u.name + "님, 환영해요!", "ok");
      }).catch(function (err) { loginError = err.message; render(); var f = $("#l-id", root); if (f) f.value = id; var g = $("#l-email", root); if (g) g.value = email; });
    });

    root.addEventListener("click", function (e) {
      var t = e.target.closest("button, [data-drop]");
      if (!t || !root.contains(t)) return;
      var u = ENI.store.currentUser(), c = ENI.course();
      if (t.hasAttribute("data-demo-login")) demoLogin();
      else if (t.hasAttribute("data-logout")) { ENI.store.logout(); ENI.toast("로그아웃했어요"); }
      else if (t.hasAttribute("data-tab")) { tab = t.getAttribute("data-tab"); render(); }
      else if (t.hasAttribute("data-notice")) {
        var id = t.getAttribute("data-notice");
        openNotice = openNotice === id ? null : id;
        if (openNotice) ENI.store.markNoticeRead(u.studentId, c.id, id); else render();
      } else if (t.hasAttribute("data-checkin")) {
        ENI.store.checkIn(c.id, u.studentId, t.getAttribute("data-checkin"))
          .then(function () { ENI.toast("출석 완료! ✋", "ok"); })
          .catch(function (err) { ENI.toast(err.message); });
      } else if (t.hasAttribute("data-task")) { selected = t.getAttribute("data-task"); render(); }
      else if (t.hasAttribute("data-submit")) {
        var a = ENI.findAssignment(t.getAttribute("data-submit")), f = files[a.id];
        if (!f || !canSubmit(c, a)) return;
        t.disabled = true; t.textContent = "제출 중…";
        ENI.store.submit(a.id, u.studentId, f, (checks[a.id] || []).slice(), a.due <= ENI.now()).then(function () {
          delete files[a.id];
          ENI.toast("과제가 제출되었어요 📮", "ok");
          render();
        }).catch(function (err) { ENI.toast(err.message); render(); });
      } else if (t.hasAttribute("data-submit-text")) {
        var wa = ENI.findAssignment(t.getAttribute("data-submit-text"));
        t.disabled = true; t.textContent = "제출 중…";
        ENI.store.submitText(wa.id, drafts[wa.id] || "", (checks[wa.id] || []).slice()).then(function (res) {
          ENI.toast(res && res.aiFeedback ? "제출했어요. AI 피드백은 교수자 검토 후 공개돼요 📮" : "글을 제출했어요 📮", "ok");
          render();
        }).catch(function (err) { ENI.toast(err.message); render(); });
      } else if (t.hasAttribute("data-download")) {
        var name = t.getAttribute("data-name");
        ENI.store.getFile(t.getAttribute("data-download")).then(function (blob) {
          if (!blob) { ENI.toast("이 브라우저에 파일이 남아 있지 않아요."); return; }
          var url = URL.createObjectURL(blob), link = document.createElement("a");
          link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        });
      }
    });

    root.addEventListener("input", function (e) {
      var w = e.target.getAttribute && e.target.getAttribute("data-writer");
      if (!w) return;
      drafts[w] = e.target.value;
      var a = ENI.findAssignment(w); if (a) updateWriter(a);
    });
    root.addEventListener("change", function (e) {
      var t = e.target;
      if (t.hasAttribute("data-check")) {
        var arr = checks[selected] || (checks[selected] = []), id = t.getAttribute("data-check");
        var i = arr.indexOf(id);
        if (t.checked && i < 0) arr.push(id); else if (!t.checked && i >= 0) arr.splice(i, 1);
        render();
        var again = $('[data-check="' + id + '"]', root); if (again) again.focus();
      } else if (t.hasAttribute("data-file") && t.files && t.files[0]) {
        files[selected] = t.files[0]; render();
      }
    });
    ["dragover", "dragleave", "drop"].forEach(function (type) {
      root.addEventListener(type, function (e) {
        var dz = e.target.closest && e.target.closest("[data-drop]");
        if (!dz) return;
        e.preventDefault();
        dz.classList.toggle("drag", type === "dragover");
        if (type === "drop" && e.dataTransfer.files[0]) { files[selected] = e.dataTransfer.files[0]; render(); }
      });
    });

    ENI.on("goto-assignment", function (id) {
      var a = ENI.findAssignment(id);
      if (!a) return;
      ENI.setCourse(a.courseId);
      tab = "task"; selected = id;
      render();
      ENI.scrollToId("classroom");
      if (!ENI.store.currentUser()) ENI.toast("로그인하면 과제를 제출할 수 있어요");
    });
    ENI.on("course", function () { selected = null; openNotice = null; render(); });
    ENI.on("auth", function () { render(); });
    ENI.on("data", function (k) { if (k === "att" || k === "sub" || k === "read" || k === "enroll") render(); });
    // 출석 가능 시간 진입·종료 반영 (30초마다)
    setInterval(function () { if (tab === "attend" && ENI.store.currentUser()) render(); }, 30000);
    render();
  }

  ENI.classroom = { init: init };
})(window.ENI);
