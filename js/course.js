/* =========================================================
 * 커리큘럼(주차별 펼침) + 월간 달력 — 과목별
 * ========================================================= */
(function (ENI) {
  "use strict";
  var esc = ENI.esc, $ = ENI.$, $all = ENI.$all, list = ENI.list;
  var root, view = "weeks", month = null, selectedDay = null, openWeek = null;
  var TYPE_LABEL = { exam: "시험", project: "프로젝트" };

  function ytId(url) {
    var m = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([\w-]{11})/.exec(url || "");
    return m ? m[1] : null;
  }

  function submissionBadge(a) {
    var u = ENI.store.currentUser();
    if (!u) return "";
    var s = ENI.store.submissionOf(a.id, u.studentId);
    return s ? '<span class="status ok">제출 완료' + (s.late ? " (지각)" : "") + "</span>" : '<span class="status no">미제출</span>';
  }

  /* ---------- 상단: 과목 요약 ---------- */
  function summary(c, sch) {
    return '<div class="course-summary">' +
      '<span>📅 ' + ENI.fmtShort(sch.first) + " ~ " + ENI.fmtShort(sch.last) + " · " + sch.weeks.length + "주</span>" +
      '<span>⏰ 매주 ' + esc(ENI.daysLabel(c)) + " " + esc(c.time ? c.time.start + "~" + c.time.end : "") + "</span>" +
      (c.location ? '<span>📍 ' + esc(c.location) + "</span>" : "") +
      (c.code ? '<span>🔖 ' + esc(c.code) + "</span>" : "") +
      "</div>";
  }

  /* ---------- 주차별 펼침 ---------- */
  function weekRow(c, w) {
    var now = ENI.now();
    var isOpen = openWeek === w.week;
    var thisWeek = now >= w.weekStart && now < w.weekEnd;
    var dates = w.sessions.map(function (s) { return ENI.fmtShort(s.start); }).join(", ");
    var tags = "";
    if (thisWeek) tags += '<span class="week-tag now">이번 주</span>';
    if (TYPE_LABEL[w.type]) tags += '<span class="week-tag ' + w.type + '">' + TYPE_LABEL[w.type] + "</span>";
    if (w.assignment) {
      var closed = w.assignment.due <= now;
      tags += '<span class="week-tag task' + (closed ? " closed" : "") + '">과제 ' + (closed ? "마감" : ENI.dday(w.assignment.due)) + "</span>";
    }

    var body = "";
    if (isOpen) {
      var sessionsHtml = w.sessions.map(function (s) {
        return "<li>" + ENI.fmtDate(s.start) + " " + ENI.fmtTime(s.start) + " ~ " + ENI.fmtTime(s.end) + "</li>";
      }).join("") || "<li>수업 일정 없음</li>";
      var videos = w.videos.map(function (v) {
        var id = ytId(v.url);
        return '<a class="video-card" href="' + esc(v.url) + '" target="_blank" rel="noopener">' +
          (id ? '<img src="https://img.youtube.com/vi/' + id + '/mqdefault.jpg" alt="" loading="lazy" />' : '<span class="video-icon" aria-hidden="true">▶</span>') +
          "<span>" + esc(v.title || "참고 영상") + "</span></a>";
      }).join("");
      var a = w.assignment, task = "";
      if (a) {
        var r = ENI.remaining(a.due);
        task = '<div class="task-box">' +
          '<p class="task-label">📝 과제</p>' +
          "<h4>" + esc(a.title) + "</h4>" +
          '<p class="task-desc">' + esc(a.desc) + "</p>" +
          '<dl class="task-meta">' +
            "<div><dt>마감</dt><dd>" + ENI.fmtDateTime(a.due) + "</dd></div>" +
            '<div><dt>남은 시간</dt><dd><span class="countdown" data-due="' + a.due.getTime() + '" data-state="' + r.state + '">' + r.text + "</span></dd></div>" +
            (a.accept ? "<div><dt>제출 형식</dt><dd>" + esc(a.accept) + " · 최대 " + a.maxSizeMB + "MB</dd></div>" : "") +
          "</dl>" +
          '<div class="task-actions">' + submissionBadge(a) +
            '<button type="button" class="btn btn-primary btn-sm" data-goto-assignment="' + esc(a.id) + '">' + (r.state === "closed" && !c.allowLate ? "제출 내역 보기" : "과제 제출하기") + "</button>" +
          "</div></div>";
      }
      body = '<div class="week-body" id="week-body-' + w.week + '">' +
        '<div class="week-info">' +
          '<div class="info-row"><span class="info-k">🗓 수업 일시</span><ul class="info-v">' + sessionsHtml + "</ul></div>" +
          '<div class="info-row"><span class="info-k">📍 장소</span><span class="info-v">' + esc(w.location || "추후 공지") + "</span></div>" +
          '<div class="info-row"><span class="info-k">📚 학습 내용</span><ul class="info-v topics">' +
            (w.topics.length ? w.topics.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") : "<li>추후 공지</li>") + "</ul></div>" +
          (w.tools.length ? '<div class="info-row"><span class="info-k">🤖 활용 도구</span><div class="chips">' + w.tools.map(function (t) { return '<span class="chip">' + esc(t) + "</span>"; }).join("") + "</div></div>" : "") +
          (videos ? '<div class="info-row"><span class="info-k">🎬 참고 영상</span><div class="videos">' + videos + "</div></div>" : "") +
        "</div>" +
        (task || '<div class="task-box empty"><p>이번 주차에는 과제가 없어요.</p></div>') +
      "</div>";
    }

    return '<div class="week-item ' + esc(w.type) + (isOpen ? " open" : "") + (thisWeek ? " current" : "") + '" id="week-' + c.id + "-" + w.week + '">' +
      '<button type="button" class="week-toggle" data-week="' + w.week + '" aria-expanded="' + isOpen + '" aria-controls="week-body-' + w.week + '">' +
        '<span class="week-no">' + w.week + "주차</span>" +
        '<span class="week-main"><span class="week-title">' + esc(w.title) + '</span><span class="week-date">' + esc(dates) + "</span></span>" +
        '<span class="week-tags">' + tags + "</span>" +
        '<span class="week-chevron" aria-hidden="true">⌄</span>' +
      "</button>" + body + "</div>";
  }

  /* ---------- 월간 달력 ---------- */
  function eventsByDay(c, sch) {
    var map = {};
    function add(d, ev) { var k = ENI.dateKey(d); (map[k] = map[k] || []).push(ev); }
    sch.sessions.forEach(function (s) { add(s.start, { kind: s.type === "exam" ? "exam" : "class", session: s }); });
    sch.assignments.forEach(function (a) { add(a.due, { kind: "due", assignment: a }); });
    return map;
  }
  function initialMonth(sch) {
    var n = ENI.now();
    var lastDue = sch.assignments.reduce(function (m, a) { return a.due > m ? a.due : m; }, sch.last);
    var ref = n < sch.first ? sch.first : n > lastDue ? sch.first : n;
    return new Date(ref.getFullYear(), ref.getMonth(), 1);
  }
  function eventLabel(ev) {
    if (ev.kind === "due") return "마감 " + ev.assignment.title;
    return ev.session.week + "주차 " + (ev.kind === "exam" ? ev.session.title : "수업");
  }
  function calendar(c, sch) {
    if (!month) month = initialMonth(sch);
    var map = eventsByDay(c, sch);
    var y = month.getFullYear(), m = month.getMonth();
    var first = new Date(y, m, 1), startPad = first.getDay();
    var daysIn = new Date(y, m + 1, 0).getDate();
    var todayK = ENI.dateKey(ENI.now());
    var cells = "";
    for (var i = 0; i < startPad; i++) cells += '<div class="cal-cell empty" aria-hidden="true"></div>';
    for (var d = 1; d <= daysIn; d++) {
      var date = new Date(y, m, d), k = ENI.dateKey(date), evs = map[k] || [];
      var cls = "cal-cell" + (k === todayK ? " today" : "") + (k === selectedDay ? " selected" : "") + (evs.length ? " has" : "") +
        (date.getDay() === 0 ? " sun" : date.getDay() === 6 ? " sat" : "");
      var aria = (m + 1) + "월 " + d + "일" + (evs.length ? ", 일정 " + evs.length + "개" : "");
      cells += '<button type="button" class="' + cls + '" data-day="' + k + '" aria-label="' + aria + '"' + (k === selectedDay ? ' aria-pressed="true"' : "") + ">" +
        '<span class="cal-num">' + d + "</span>" +
        '<span class="cal-events">' + evs.map(function (ev) {
          return '<span class="cal-ev ' + ev.kind + '">' + esc(eventLabel(ev)) + "</span>";
        }).join("") + "</span>" +
        '<span class="cal-dots" aria-hidden="true">' + evs.map(function (ev) { return '<i class="' + ev.kind + '"></i>'; }).join("") + "</span>" +
      "</button>";
    }
    var detail = '<p class="cal-hint">날짜를 누르면 그날의 수업과 과제 마감을 볼 수 있어요.</p>';
    if (selectedDay) {
      var evs2 = map[selectedDay] || [];
      var sd = ENI.parseDate(selectedDay);
      detail = "<h4>" + ENI.fmtDate(sd) + "</h4>" + (evs2.length ? '<ul class="cal-detail-list">' + evs2.map(function (ev) {
        if (ev.kind === "due") {
          var a = ev.assignment, r = ENI.remaining(a.due);
          return '<li class="due"><span class="dot"></span><div><strong>과제 마감 · ' + esc(a.title) + "</strong>" +
            "<p>" + a.week + "주차 과제 · " + ENI.fmtTime(a.due) + ' 마감 · <span class="countdown" data-due="' + a.due.getTime() + '" data-state="' + r.state + '">' + r.text + "</span></p>" +
            '<div class="cal-links"><button type="button" class="link-btn" data-open-week="' + a.week + '">주차 상세 보기</button>' +
            '<button type="button" class="link-btn" data-goto-assignment="' + esc(a.id) + '">제출하러 가기</button></div></div></li>';
        }
        var s = ev.session;
        var wk = sch.weeks[s.week - 1];
        return '<li class="' + ev.kind + '"><span class="dot"></span><div><strong>' + s.week + "주차 · " + esc(s.title) + "</strong>" +
          "<p>" + ENI.fmtTime(s.start) + " ~ " + ENI.fmtTime(s.end) + " · " + esc(s.location || "장소 추후 공지") + "</p>" +
          (wk && wk.topics.length ? '<p class="muted">' + esc(wk.topics.join(" · ")) + "</p>" : "") +
          '<div class="cal-links"><button type="button" class="link-btn" data-open-week="' + s.week + '">주차 상세 보기</button></div></div></li>';
      }).join("") + "</ul>" : '<p class="cal-hint">이 날은 일정이 없어요.</p>');
    }
    return '<div class="calendar">' +
      '<div class="cal-head">' +
        '<button type="button" class="cal-nav" data-cal="-1" aria-label="이전 달">‹</button>' +
        '<h3 class="cal-title" aria-live="polite">' + y + "년 " + (m + 1) + "월</h3>" +
        '<button type="button" class="cal-nav" data-cal="1" aria-label="다음 달">›</button>' +
        '<button type="button" class="cal-today" data-cal="today">오늘</button>' +
      "</div>" +
      '<div class="cal-legend"><span><i class="class"></i>수업</span><span><i class="exam"></i>시험</span><span><i class="due"></i>과제 마감</span></div>' +
      '<div class="cal-body">' +
        '<div class="cal-grid-wrap"><div class="cal-week">' + ENI.DAY_KO.map(function (d, i) { return '<span class="' + (i === 0 ? "sun" : i === 6 ? "sat" : "") + '">' + d + "</span>"; }).join("") + "</div>" +
        '<div class="cal-grid">' + cells + "</div></div>" +
        '<aside class="cal-detail" aria-live="polite">' + detail + "</aside>" +
      "</div></div>";
  }

  /* ---------- 렌더 ---------- */
  function render() {
    var c = ENI.course();
    if (!root || !c) return;
    var sch = ENI.schedule(c);
    var panel = $(".course-panel", root);
    panel.innerHTML =
      summary(c, sch) +
      '<div class="view-tabs" role="tablist" aria-label="보기 방식">' +
        '<button type="button" role="tab" class="view-tab' + (view === "weeks" ? " active" : "") + '" data-view="weeks" aria-selected="' + (view === "weeks") + '">📋 주차별 보기</button>' +
        '<button type="button" role="tab" class="view-tab' + (view === "calendar" ? " active" : "") + '" data-view="calendar" aria-selected="' + (view === "calendar") + '">📅 월간 달력</button>' +
      "</div>" +
      (view === "weeks"
        ? '<div class="week-list">' + sch.weeks.map(function (w) { return weekRow(c, w); }).join("") + "</div>"
        : calendar(c, sch));
  }

  /* 지금 진행 중인 주차(학기 중일 때만) */
  function currentWeek() {
    var n = ENI.now(), weeks = ENI.schedule(ENI.course()).weeks;
    for (var i = 0; i < weeks.length; i++) if (n >= weeks[i].weekStart && n < weeks[i].weekEnd) return weeks[i].week;
    return null;
  }

  function openWeekById(week) {
    view = "weeks"; openWeek = week; render();
    var el = document.getElementById("week-" + ENI.course().id + "-" + week);
    if (el) el.scrollIntoView({ behavior: ENI.reduceMotion ? "auto" : "smooth", block: "start" });
  }

  function init() {
    root = document.getElementById("curriculum");
    if (!root) return;
    root.innerHTML = '<div class="container">' + ENI.head(ENI.C.curriculumTitle) + ENI.courseSwitch() + '<div class="course-panel"></div></div>';

    root.addEventListener("click", function (e) {
      var t = e.target.closest("button");
      if (!t || !root.contains(t)) return;
      var c = ENI.course(), sch = ENI.schedule(c);
      if (t.hasAttribute("data-week")) {
        var w = Number(t.getAttribute("data-week"));
        openWeek = openWeek === w ? null : w;
        render();
        var btn = $('[data-week="' + w + '"]', root); if (btn) btn.focus({ preventScroll: true });
      } else if (t.hasAttribute("data-view")) {
        view = t.getAttribute("data-view"); render();
        var vb = $('[data-view="' + view + '"]', root); if (vb) vb.focus({ preventScroll: true });
      } else if (t.hasAttribute("data-cal")) {
        var v = t.getAttribute("data-cal");
        if (v === "today") { var n = ENI.now(); month = new Date(n.getFullYear(), n.getMonth(), 1); selectedDay = ENI.dateKey(n); }
        else month = new Date(month.getFullYear(), month.getMonth() + Number(v), 1);
        render();
      } else if (t.hasAttribute("data-day")) {
        selectedDay = t.getAttribute("data-day"); render();
        var db = $('[data-day="' + selectedDay + '"]', root); if (db) db.focus({ preventScroll: true });
        if (window.innerWidth <= 900) { var det = $(".cal-detail", root); if (det) det.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
      } else if (t.hasAttribute("data-open-week")) {
        openWeekById(Number(t.getAttribute("data-open-week")));
      }
    });

    // 처음에는 '이번 주'를 펼쳐 둠
    openWeek = currentWeek();

    ENI.on("course", function () { month = null; selectedDay = null; openWeek = currentWeek(); render(); });
    ENI.on("auth", render);
    ENI.on("data", function (k) { if (k === "sub") render(); });
    render();
  }

  // 어디서든 "과제 제출하기" 버튼 → 내 강의실
  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target.closest("[data-goto-assignment]");
    if (t) ENI.emit("goto-assignment", t.getAttribute("data-goto-assignment"));
  });

  ENI.courseView = { init: init, render: render };
})(window.ENI);
