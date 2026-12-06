/* =========================================================
 * 데이터 저장소 (데모 모드: 이 브라우저의 localStorage + IndexedDB)
 *
 * ⚠ 지금은 데이터가 "이 브라우저 안에만" 저장됩니다.
 *   - 다른 사람·다른 기기와 공유되지 않습니다(투표 실시간 반영도 같은 브라우저의 탭끼리만).
 *   - 실제 운영 시에는 아래 함수들의 내부만 Firebase·Supabase 같은 서버 호출로 바꾸면
 *     화면 코드는 그대로 쓸 수 있도록 모든 함수를 Promise로 만들어 두었습니다.
 * ========================================================= */
(function (ENI) {
  "use strict";

  var PREFIX = "eni:v1:";
  var memory = {};

  function read(key, def) {
    try {
      var raw = localStorage.getItem(PREFIX + key);
      return raw == null ? def : JSON.parse(raw);
    } catch (e) { return memory[key] !== undefined ? memory[key] : def; }
  }
  function write(key, val) {
    memory[key] = val;
    try { localStorage.setItem(PREFIX + key, JSON.stringify(val)); } catch (e) {}
    ENI.emit("data", key);
  }
  function ok(v) { return Promise.resolve(v); }
  function fail(code, message) { var e = new Error(message); e.code = code; return Promise.reject(e); }

  /* ---------- 파일 보관 (IndexedDB) ---------- */
  var dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      if (!window.indexedDB) return reject(new Error("no-idb"));
      var req = indexedDB.open("eni-files", 1);
      req.onupgradeneeded = function () { req.result.createObjectStore("files"); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return dbp;
  }
  function putFile(key, blob) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        var tx = d.transaction("files", "readwrite");
        tx.objectStore("files").put(blob, key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    }).catch(function () { return false; });
  }
  function getFile(key) {
    return db().then(function (d) {
      return new Promise(function (resolve) {
        var req = d.transaction("files").objectStore("files").get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
    }).catch(function () { return null; });
  }

  /* ---------- 다른 탭에서 바뀐 내용 감지 (실시간 투표 등) ---------- */
  window.addEventListener("storage", function (e) {
    if (e.key && e.key.indexOf(PREFIX) === 0) {
      var key = e.key.slice(PREFIX.length);
      try { memory[key] = JSON.parse(e.newValue); } catch (err) {}
      ENI.emit("data", key);
      if (key === "session") ENI.emit("auth", read("session", null));
    }
  });

  function norm(s) { return String(s || "").trim().toLowerCase(); }

  var store = {
    mode: "static",
    /* ===== 수강 신청 ===== */
    listEnrollments: function (courseId) {
      return ok(read("enroll", []).filter(function (r) { return r.courseId === courseId; }));
    },
    countEnrollments: function (courseId) {
      return read("enroll", []).filter(function (r) { return r.courseId === courseId; }).length;
    },
    addEnrollment: function (rec) {
      var all = read("enroll", []);
      var dup = all.some(function (r) { return r.courseId === rec.courseId && r.studentId === rec.studentId; });
      if (dup) return fail("DUP", "이미 이 과목에 신청한 학번입니다.");
      var course = ENI.getCourse(rec.courseId);
      if (course && course.capacity && store.countEnrollments(rec.courseId) >= course.capacity) return fail("FULL", "정원이 마감되었습니다.");
      rec.createdAt = ENI.now().toISOString();
      rec.status = "approved"; // 데모: 신청 즉시 승인
      all.push(rec);
      write("enroll", all);
      return ok(rec);
    },
    myCourseIds: function (studentId) {
      return read("enroll", []).filter(function (r) { return r.studentId === studentId; }).map(function (r) { return r.courseId; });
    },
    enrollmentOf: function (courseId, studentId) {
      return read("enroll", []).filter(function (r) { return r.courseId === courseId && r.studentId === studentId; })[0] || null;
    },

    /* ===== 로그인 (데모: 학번 + 신청 때 쓴 이메일) ===== */
    login: function (studentId, email) {
      var rec = read("enroll", []).filter(function (r) { return r.studentId === String(studentId).trim() && norm(r.email) === norm(email); })[0];
      if (!rec) return fail("NOUSER", "학번 또는 이메일이 수강 신청 내역과 일치하지 않습니다.");
      var session = { studentId: rec.studentId, name: rec.name, email: rec.email };
      write("session", session);
      ENI.emit("auth", session);
      return ok(session);
    },
    logout: function () { write("session", null); ENI.emit("auth", null); return ok(true); },
    currentUser: function () { return read("session", null); },

    /* ===== 공지 (데모: config.js의 과목별 notices) ===== */
    notices: function (c) { return ENI.list(c && c.notices); },
    /* ===== 공지 읽음 ===== */
    readNotices: function (studentId, courseId) { return (read("read", {})[studentId + "|" + courseId]) || {}; },
    markNoticeRead: function (studentId, courseId, noticeId) {
      var all = read("read", {}); var k = studentId + "|" + courseId;
      all[k] = all[k] || {}; all[k][noticeId] = true;
      write("read", all);
      return ok(true);
    },

    /* ===== 출석 ===== */
    attendanceOf: function (courseId, studentId) { return (read("att", {})[courseId + "|" + studentId]) || {}; },
    checkIn: function (courseId, studentId, sessionKey) {
      var all = read("att", {}); var k = courseId + "|" + studentId;
      all[k] = all[k] || {};
      if (all[k][sessionKey]) return fail("DONE", "이미 출석했습니다.");
      all[k][sessionKey] = ENI.now().toISOString();
      write("att", all);
      return ok(all[k][sessionKey]);
    },

    /* ===== 과제 제출 ===== */
    submissionOf: function (assignmentId, studentId) { return (read("sub", {})[assignmentId + "|" + studentId]) || null; },
    submit: function (assignmentId, studentId, file, checks, late) {
      var fileKey = assignmentId + "|" + studentId + "|" + Date.now();
      return putFile(fileKey, file).then(function (saved) {
        var all = read("sub", {});
        var prev = all[assignmentId + "|" + studentId];
        var rec = {
          fileName: file.name, size: file.size, type: file.type,
          submittedAt: ENI.now().toISOString(), late: !!late, checks: checks,
          fileKey: saved ? fileKey : null, count: prev ? (prev.count || 1) + 1 : 1
        };
        all[assignmentId + "|" + studentId] = rec;
        write("sub", all);
        return rec;
      });
    },
    getFile: getFile,

    /* ===== 투표 ===== */
    voterId: function () {
      var u = store.currentUser();
      if (u) return "s:" + u.studentId;
      var id = read("anon", null);
      if (!id) { id = "a:" + Math.random().toString(36).slice(2, 10); write("anon", id); }
      return id;
    },
    tally: function (pollId, optionCount) {
      var votes = (read("votes", {})[pollId]) || {};
      var counts = []; for (var i = 0; i < optionCount; i++) counts.push(0);
      Object.keys(votes).forEach(function (v) { var o = votes[v]; if (o >= 0 && o < optionCount) counts[o]++; });
      return { counts: counts, total: Object.keys(votes).length, mine: votes[store.voterId()] };
    },
    vote: function (pollId, option) {
      var all = read("votes", {});
      all[pollId] = all[pollId] || {};
      all[pollId][store.voterId()] = option;
      write("votes", all);
      return ok(true);
    },

    /* ===== 팝업·환영 효과 기록 ===== */
    flag: function (k) { return read("flag:" + k, null); },
    setFlag: function (k, v) { write("flag:" + k, v); }
  };

  ENI.store = store;
})(window.ENI);
