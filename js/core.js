/* =========================================================
 * 공통 모듈 — 유틸, 시계, 날짜 계산, 과목 일정 계산, 상태·이벤트
 * 다른 모든 스크립트보다 먼저(config.js 다음) 불러옵니다.
 * ========================================================= */
window.ENI = (function () {
  "use strict";

  var C = window.SITE_CONFIG || {};
  var DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  var DAY_KO = ["일", "월", "화", "수", "목", "금", "토"];
  var DAY_MS = 86400000;

  /* ---------- DOM·문자열 ---------- */
  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function list(arr) { return Array.isArray(arr) ? arr : []; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function head(t) {
    if (!t) return "";
    return '<div class="section-head reveal">' +
      (t.eyebrow ? '<span class="eyebrow">' + esc(t.eyebrow) + "</span>" : "") +
      '<h2 class="section-title">' + esc(t.title) + "</h2>" +
      (t.lead ? '<p class="section-lead">' + esc(t.lead) + "</p>" : "") +
      "</div>";
  }
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- 시계 (config.clock.now로 '지금'을 옮길 수 있음) ---------- */
  var offset = 0;
  if (C.clock && C.clock.now) {
    var fixed = parseDateTime(C.clock.now);
    if (fixed) offset = fixed.getTime() - Date.now();
  }
  function now() { return new Date(Date.now() + offset); }

  /* ---------- 날짜 ---------- */
  function parseDate(s) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(s || ""));
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function parseDateTime(s) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(String(s || ""));
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) : null;
  }
  function withTime(date, hhmm) {
    var p = String(hhmm || "00:00").split(":");
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), +p[0] || 0, +p[1] || 0);
  }
  function addDays(date, n) { return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n, date.getHours(), date.getMinutes()); }
  function dateKey(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function sameDay(a, b) { return dateKey(a) === dateKey(b); }
  function fmtDate(d) { return (d.getMonth() + 1) + "월 " + d.getDate() + "일(" + DAY_KO[d.getDay()] + ")"; }
  function fmtShort(d) { return (d.getMonth() + 1) + "/" + d.getDate() + "(" + DAY_KO[d.getDay()] + ")"; }
  function fmtTime(d) { return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function fmtDateTime(d) { return fmtDate(d) + " " + fmtTime(d); }

  /* 마감까지 남은 시간 → { text, state: "closed" | "urgent" | "soon" | "open" } */
  function remaining(due) {
    var ms = due.getTime() - now().getTime();
    if (ms <= 0) return { text: "마감됨", state: "closed" };
    var s = Math.floor(ms / 1000);
    var d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    var text;
    if (d >= 1) text = d + "일 " + h + "시간 남음";
    else if (h >= 1) text = h + "시간 " + m + "분 남음";
    else text = m + "분 " + pad(sec) + "초 남음";
    return { text: text, state: ms < 3600000 ? "urgent" : ms < DAY_MS ? "soon" : "open" };
  }
  function dday(target) {
    var a = new Date(now().getFullYear(), now().getMonth(), now().getDate());
    var b = new Date(target.getFullYear(), target.getMonth(), target.getDate());
    var n = Math.round((b - a) / DAY_MS);
    return n === 0 ? "D-DAY" : n > 0 ? "D-" + n : "D+" + (-n);
  }

  /* ---------- 과목·일정 ---------- */
  // 데모 모드에서는 config.js 의 public: false 과목을 숨깁니다(서버 모드는 서버가 공개 과목만 보냄).
  function courses() { return list(C.courses).filter(function (c) { return c && c.public !== false; }); }
  /* 과목 상세 페이지: 이 페이지에서 다룰 과목 하나만 남깁니다(과목 전환 버튼이 자동으로 사라짐). */
  function focusCourse(id) {
    var c = courses().filter(function (x) { return x.id === id; })[0];
    if (!c) return null;
    C.courses = [c];
    scheduleCache = {};
    state.courseId = c.id;
    return c;
  }
  function getCourse(id) {
    var cs = courses();
    for (var i = 0; i < cs.length; i++) if (cs[i].id === id) return cs[i];
    return cs[0] || null;
  }

  var scheduleCache = {};
  function schedule(course) {
    if (!course) return { weeks: [], sessions: [], assignments: [] };
    if (scheduleCache[course.id]) return scheduleCache[course.id];

    var start = parseDate(course.startDate) || now();
    var monday = addDays(start, -((start.getDay() + 6) % 7)); // 1주차의 월요일
    var dayIdx = list(course.classDays).map(function (k) { return DAY_KEYS.indexOf(String(k).toLowerCase()); })
      .filter(function (i) { return i >= 0; });
    if (!dayIdx.length) dayIdx = [start.getDay()];
    dayIdx.sort(function (a, b) { return ((a + 6) % 7) - ((b + 6) % 7); });

    var defs = {};
    list(course.curriculum).forEach(function (w) { defs[w.week] = w; });
    var N = Math.max(1, Number(course.weeks) || 15);
    var weeks = [], sessions = [], assignments = [];

    for (var w = 1; w <= N; w++) {
      var def = defs[w] || { week: w, title: w + "주차 수업", topics: [], tools: [], placeholder: true };
      var time = def.time || course.time || { start: "09:00", end: "10:00" };
      var loc = def.location || course.location || "";
      var weekSessions = dayIdx.map(function (di) {
        var day = addDays(monday, (w - 1) * 7 + ((di + 6) % 7));
        return day;
      }).filter(function (day) { return day >= start; }).map(function (day, i) {
        return {
          key: course.id + "-w" + w + "-" + dateKey(day),
          week: w, index: i,
          start: withTime(day, time.start),
          end: withTime(day, time.end),
          location: loc,
          type: def.type || "lecture",
          title: def.title
        };
      });
      var week = {
        week: w, def: def, title: def.title, type: def.type || "lecture",
        weekStart: addDays(monday, (w - 1) * 7), weekEnd: addDays(monday, w * 7),
        topics: list(def.topics), tools: list(def.tools), videos: list(def.videos),
        location: loc, sessions: weekSessions, assignment: null, placeholder: !!def.placeholder
      };
      if (def.assignment) {
        var a = def.assignment, due = null;
        if (a.due) due = parseDateTime(a.due);
        if (!due) {
          var base = weekSessions[0] ? weekSessions[0].start : addDays(monday, (w - 1) * 7);
          due = withTime(addDays(base, a.dueAfterDays == null ? 7 : Number(a.dueAfterDays)), a.dueTime || "23:59");
        }
        week.assignment = {
          id: a.id || course.id + "-a" + w,
          week: w, courseId: course.id,
          title: a.title || w + "주차 과제",
          type: a.type || "file",
          desc: a.desc || "",
          due: due,
          accept: a.accept || "",
          maxSizeMB: Number(a.maxSizeMB) || 20,
          minChars: Number(a.minChars) || 0,
          maxChars: Number(a.maxChars) || 0,
          rubric: list(a.rubric),
          checklist: list(a.checklist).map(function (c, i) {
            return { id: "c" + i, text: c.text, required: !!c.required };
          })
        };
        assignments.push(week.assignment);
      }
      weeks.push(week);
      sessions = sessions.concat(weekSessions);
    }
    var result = {
      weeks: weeks, sessions: sessions, assignments: assignments,
      first: sessions[0] ? sessions[0].start : start,
      last: sessions.length ? sessions[sessions.length - 1].end : start
    };
    scheduleCache[course.id] = result;
    return result;
  }
  function findAssignment(id) {
    var cs = courses();
    for (var i = 0; i < cs.length; i++) {
      var as = schedule(cs[i]).assignments;
      for (var j = 0; j < as.length; j++) if (as[j].id === id) return as[j];
    }
    return null;
  }
  function daysLabel(course) {
    return list(course.classDays).map(function (k) { return DAY_KO[DAY_KEYS.indexOf(String(k).toLowerCase())] || ""; }).join("·");
  }

  /* ---------- 이벤트 ---------- */
  var handlers = {};
  function on(name, fn) { (handlers[name] = handlers[name] || []).push(fn); }
  function emit(name, data) { list(handlers[name]).forEach(function (fn) { try { fn(data); } catch (e) { console.error(e); } }); }

  /* ---------- 현재 과목 ---------- */
  var state = { courseId: null };
  function setCourse(id, silent) {
    var c = getCourse(id);
    if (!c) return;
    var changed = state.courseId !== c.id;
    state.courseId = c.id;
    try { localStorage.setItem("eni:v1:course", c.id); } catch (e) {}
    if (changed && !silent) emit("course", c);
  }
  function course() { return getCourse(state.courseId); }
  (function initCourse() {
    var saved = null;
    try { saved = localStorage.getItem("eni:v1:course"); } catch (e) {}
    var c = getCourse(saved);
    state.courseId = c ? c.id : null;
  })();

  /* 과목 선택 버튼 묶음 (여러 섹션에서 공통 사용) */
  function courseSwitch(extraClass) {
    var cs = courses();
    if (cs.length < 2) return "";
    return '<div class="course-switch ' + (extraClass || "") + '" role="tablist" aria-label="과목 선택">' +
      cs.map(function (c) {
        var on = c.id === state.courseId;
        return '<button type="button" role="tab" class="course-pill' + (on ? " active" : "") + '" data-course="' + esc(c.id) + '" aria-selected="' + on + '">' + esc(c.name) + "</button>";
      }).join("") + "</div>";
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-course]");
    if (b && b.classList.contains("course-pill")) setCourse(b.getAttribute("data-course"));
  });
  on("course", function () {
    $all(".course-pill").forEach(function (b) {
      var on = b.getAttribute("data-course") === state.courseId;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    });
  });

  /* ---------- 남은 시간 실시간 갱신: data-due="타임스탬프" 요소 ---------- */
  setInterval(function () {
    $all("[data-due]").forEach(function (el) {
      var r = remaining(new Date(Number(el.getAttribute("data-due"))));
      if (el.textContent !== r.text) el.textContent = r.text;
      el.setAttribute("data-state", r.state);
    });
  }, 1000);

  /* ---------- 토스트 ---------- */
  function toast(msg, kind) {
    var wrap = $(".toast-wrap");
    if (!wrap) { wrap = document.createElement("div"); wrap.className = "toast-wrap"; wrap.setAttribute("aria-live", "polite"); document.body.appendChild(wrap); }
    var t = document.createElement("div");
    t.className = "toast " + (kind || "");
    t.textContent = msg;
    wrap.appendChild(t);
    requestAnimationFrame(function () { t.classList.add("show"); });
    setTimeout(function () { t.classList.remove("show"); setTimeout(function () { t.remove(); }, 400); }, 3200);
  }

  function scrollToId(id) {
    var el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth" });
  }

  /* ---------- 시작: 서버가 있으면 서버 모드, 없으면 데모(정적) 모드 ----------
   * 서버 모드: 공개된 과목·사이트 문구를 서버에서 받아 config.js 내용을 덮어쓰고,
   *           시계도 서버 시간에 맞춥니다. 개인 데이터는 js/server.js가 다룹니다. */
  var api = { mode: "static", health: null };
  function boot() {
    if (!/^https?:$/.test(location.protocol)) return Promise.resolve("static");
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 4000);
    return fetch("api/health", { cache: "no-store", credentials: "same-origin", signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (h) {
        clearTimeout(timer);
        if (!h || !h.ok) return "static";
        api.health = h;
        var t = Date.parse(h.now);
        if (!isNaN(t)) offset = t - Date.now();
        return fetch("api/public/site", { cache: "no-store", credentials: "same-origin" }).then(function (r) { return r.json(); }).then(function (d) {
          if (d.site) Object.keys(d.site).forEach(function (k) { if (k !== "courses" && k !== "clock") C[k] = d.site[k]; });
          C.courses = list(d.courses);
          scheduleCache = {};
          var saved = null;
          try { saved = localStorage.getItem("eni:v1:course"); } catch (e) {}
          var c = getCourse(saved);
          state.courseId = c ? c.id : null;
          api.mode = "server";
          return "server";
        });
      })
      .catch(function () { clearTimeout(timer); return "static"; });
  }
  function isServer() { return api.mode === "server"; }

  return {
    boot: boot, isServer: isServer, health: function () { return api.health; },
    resetSchedule: function () { scheduleCache = {}; },
    C: C, esc: esc, $: $, $all: $all, list: list, pad: pad, head: head, reduceMotion: reduceMotion,
    now: now, parseDate: parseDate, parseDateTime: parseDateTime, addDays: addDays, withTime: withTime,
    dateKey: dateKey, sameDay: sameDay, fmtDate: fmtDate, fmtShort: fmtShort, fmtTime: fmtTime, fmtDateTime: fmtDateTime,
    remaining: remaining, dday: dday, DAY_KO: DAY_KO,
    courses: courses, focusCourse: focusCourse, getCourse: getCourse, schedule: schedule, findAssignment: findAssignment, daysLabel: daysLabel,
    on: on, emit: emit, setCourse: setCourse, course: course, courseSwitch: courseSwitch,
    toast: toast, scrollToId: scrollToId
  };
})();
