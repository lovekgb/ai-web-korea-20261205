/* =========================================================
 * 서버 모드 저장소 — js/store.js와 같은 함수 이름을 서버 API로 구현합니다.
 *
 * - 로그인: 이메일 + 비밀번호, 세션은 HttpOnly 쿠키(스크립트에서 읽을 수 없음)
 * - 권한 확인은 모두 서버가 합니다. 여기의 검사는 화면 안내용일 뿐입니다.
 * - 실시간: /api/events/<과목> (Server-Sent Events)로 '바뀌었다' 신호를 받고
 *   권한 확인을 거친 API로 내용을 다시 받아 옵니다.
 * ========================================================= */
(function (ENI) {
  "use strict";
  var list = ENI.list;

  function api(method, path, body, opts) {
    opts = opts || {};
    var headers = { "X-ENI": "1" };
    var payload;
    if (opts.raw) { payload = body; Object.assign(headers, opts.headers || {}); }
    else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    return fetch(path.replace(/^\//, ""), { method: method, headers: headers, body: payload, credentials: "same-origin", cache: "no-store" })
      .then(function (r) {
        if (opts.blob && r.ok) return r.blob();
        return r.text().then(function (t) {
          var data = null;
          try { data = t ? JSON.parse(t) : {}; } catch (e) { data = { error: "서버 응답을 읽지 못했습니다." }; }
          if (!r.ok) {
            var err = new Error((data && data.error) || "요청에 실패했습니다(" + r.status + ").");
            err.status = r.status; err.fields = data && data.fields; err.code = r.status === 401 ? "AUTH" : "HTTP";
            throw err;
          }
          return data;
        });
      }, function () { var e = new Error("서버에 연결하지 못했습니다. 인터넷 연결을 확인하세요."); e.code = "NET"; throw e; });
  }

  var cache = { me: null, enrollments: [], bundles: {}, tallies: {} };

  function courseOfPoll(pollId) {
    var cs = ENI.courses();
    for (var i = 0; i < cs.length; i++) if (list(cs[i].polls).some(function (p) { return p.id === pollId; })) return cs[i].id;
    return null;
  }
  function bundle(cid) { return cache.bundles[cid] || null; }
  function isMember(cid) { var b = bundle(cid); return !!(b && b.enrollment && b.enrollment.status === "approved"); }

  function loadBundle(cid) {
    if (!cache.me) { delete cache.bundles[cid]; return Promise.resolve(null); }
    return api("GET", "/api/course/" + cid + "/me").then(function (b) { cache.bundles[cid] = b; return b; })
      .catch(function () { delete cache.bundles[cid]; return null; });
  }
  function loadTallies(cid) {
    return api("GET", "/api/public/polls/" + cid).then(function (d) { cache.tallies[cid] = d.tallies || {}; }).catch(function () {});
  }
  function refreshMe() {
    return api("GET", "/api/auth/me").then(function (d) {
      cache.me = d.user; cache.enrollments = list(d.enrollments);
      if (!d.user || d.user.role === "admin") { cache.bundles = {}; return; }
      // 다 받은 뒤 한 번에 바꿔서, 받는 동안 화면이 빈 데이터를 보지 않게 함
      var next = {};
      return Promise.all(cache.enrollments.map(function (e) {
        return api("GET", "/api/course/" + e.courseId + "/me").then(function (b) { next[e.courseId] = b; }).catch(function () {});
      })).then(function () { cache.bundles = next; ENI.emit("data", "votes"); });
    });
  }
  function refreshCounts() {
    return api("GET", "/api/public/site").then(function (d) {
      list(d.courses).forEach(function (nc) { var c = ENI.getCourse(nc.id); if (c && c.id === nc.id) c._enrolled = nc._enrolled; });
    }).catch(function () {});
  }

  /* ---------- 실시간 ---------- */
  var es = null, esCourse = null;
  function listen(cid) {
    if (!window.EventSource || esCourse === cid) return;
    if (es) es.close();
    esCourse = cid;
    if (!cid) return;
    es = new EventSource("api/events/" + encodeURIComponent(cid));
    es.onmessage = function (m) {
      var ev; try { ev = JSON.parse(m.data); } catch (e) { return; }
      var c = ev.course;
      if (ev.type === "votes") {
        cache.tallies[c] = cache.tallies[c] || {};
        if (ev.tally) cache.tallies[c][ev.pollId] = ev.tally;
        ENI.emit("data", "votes");
      } else if (ev.type === "enroll") {
        Promise.all([refreshCounts(), cache.me ? refreshMe() : null]).then(function () { ENI.emit("data", "enroll"); });
      } else if (ev.type === "board" || ev.type === "ai") {
        ENI.emit("live", ev);
        if (ev.type === "ai" && isMember(c)) loadBundle(c).then(function () { ENI.emit("data", "sub"); });
      } else if (ev.type === "course") {
        ENI.toast("교수자가 과목 정보를 바꿨어요. 새로고침하면 반영돼요.");
      } else if (isMember(c)) {
        var key = { notice: "read", attendance: "att", submission: "sub" }[ev.type] || ev.type;
        loadBundle(c).then(function () { ENI.emit("data", key); });
      }
    };
  }
  ENI.on("course", function (c) { listen(c && c.id); });

  function userView() {
    var u = cache.me;
    return u ? { id: u.id, studentId: u.studentNo || "", name: u.name, email: u.email, role: u.role,
      university: u.university || "", dept: u.dept || "", phone: u.phone || "" } : null;
  }
  function after(key, cid) {
    return function (res) { return loadBundle(cid).then(function () { ENI.emit("data", key); return res; }); };
  }

  var store = {
    mode: "server",
    api: api,
    init: function () {
      var cs = ENI.courses();
      return Promise.all([refreshMe().catch(function () {})].concat(cs.map(function (c) { return loadTallies(c.id); })))
        .then(function () { listen(ENI.course() && ENI.course().id); });
    },

    /* ===== 수강 신청 ===== */
    countEnrollments: function (cid) { var c = ENI.getCourse(cid); return (c && c._enrolled) || 0; },
    addEnrollment: function (rec) {
      var form = Object.assign({}, rec);
      delete form.password; delete form.password2; delete form.courseId;
      return api("POST", "/api/enroll", { courseId: rec.courseId, form: form }).then(function (d) {
        return Promise.all([refreshMe(), refreshCounts()]).then(function () {
          ENI.emit("auth", userView()); ENI.emit("data", "enroll");
          return { courseId: rec.courseId, name: d.user.name, email: d.user.email, studentId: d.user.studentNo, status: d.enrollment.status };
        });
      });
    },
    myCourseIds: function () { return cache.enrollments.filter(function (e) { return e.status === "approved"; }).map(function (e) { return e.courseId; }); },
    enrollmentOf: function (cid) { return cache.enrollments.filter(function (e) { return e.courseId === cid; })[0] || null; },

    /* ===== 회원가입(관리자 승인 후 로그인) ===== */
    signup: function (data) { return api("POST", "/api/auth/signup", data); },

    /* ===== 로그인 ===== */
    login: function (email, password) {
      return api("POST", "/api/auth/login", { email: email, password: password }).then(refreshMe).then(function () {
        var u = userView(); ENI.emit("auth", u); return u;
      });
    },
    logout: function () {
      return api("POST", "/api/auth/logout", {}).catch(function () {}).then(function () {
        cache.me = null; cache.enrollments = []; cache.bundles = {};
        ENI.emit("auth", null); return true;
      });
    },
    currentUser: userView,

    /* ===== 공지 ===== */
    notices: function (c) { var b = bundle(c.id); return list(b && b.notices); },
    readNotices: function (_, cid) {
      var out = {}; list((bundle(cid) || {}).notices).forEach(function (n) { if (n.read) out[n.id] = true; }); return out;
    },
    markNoticeRead: function (_, cid, nid) {
      var b = bundle(cid);
      list(b && b.notices).forEach(function (n) { if (String(n.id) === String(nid)) n.read = true; });
      ENI.emit("data", "read");
      return api("POST", "/api/course/" + cid + "/notices/" + nid + "/read", {}).catch(function () {});
    },

    /* ===== 출석 ===== */
    attendanceOf: function (cid) {
      var out = {}, rec = (bundle(cid) || {}).attendance || {};
      Object.keys(rec).forEach(function (k) { if (rec[k].status !== "absent") out[k] = rec[k].at; });
      return out;
    },
    attendanceDetail: function (cid) { return (bundle(cid) || {}).attendance || {}; },
    checkIn: function (cid, _, key) { return api("POST", "/api/course/" + cid + "/attendance", { sessionKey: key }).then(after("att", cid)); },

    /* ===== 과제 ===== */
    submissionOf: function (aid) {
      var a = ENI.findAssignment(aid); if (!a) return null;
      var s = ((bundle(a.courseId) || {}).submissions || {})[aid];
      if (!s) return null;
      return Object.assign({}, s, { fileKey: s.kind === "file" ? s.id : null });
    },
    submit: function (aid, _, file, checks) {
      var a = ENI.findAssignment(aid);
      return api("POST", "/api/course/" + a.courseId + "/assignments/" + encodeURIComponent(aid) + "/file", file, {
        raw: true, headers: { "Content-Type": "application/octet-stream", "X-Filename": encodeURIComponent(file.name), "X-Checks": encodeURIComponent(JSON.stringify(checks || [])) }
      }).then(after("sub", a.courseId));
    },
    submitText: function (aid, text, checks) {
      var a = ENI.findAssignment(aid);
      return api("POST", "/api/course/" + a.courseId + "/assignments/" + encodeURIComponent(aid) + "/text", { text: text, checks: checks || [] })
        .then(after("sub", a.courseId));
    },
    getFile: function (id) { return api("GET", "/api/files/" + id, undefined, { blob: true }).catch(function () { return null; }); },
    evaluation: function (cid) { return (bundle(cid) || {}).evaluation || null; },
    aiInfo: function (cid) { return (bundle(cid) || {}).ai || null; },
    isMember: isMember,
    reload: function (cid) { return loadBundle(cid); },

    /* ===== 투표 ===== */
    tally: function (pollId, n) {
      var cid = courseOfPoll(pollId), t = ((cache.tallies[cid] || {})[pollId]) || { counts: [], total: 0 };
      var counts = []; for (var i = 0; i < n; i++) counts.push(t.counts[i] || 0);
      var votes = (bundle(cid) || {}).votes || {};
      return { counts: counts, total: t.total || 0, mine: votes[pollId] };
    },
    vote: function (pollId, option) {
      var cid = courseOfPoll(pollId);
      if (!cache.me) return Promise.reject(new Error("투표하려면 먼저 로그인하세요."));
      if (!isMember(cid)) return Promise.reject(new Error("이 과목 수강이 승인된 학생만 투표할 수 있어요."));
      return api("POST", "/api/course/" + cid + "/polls/" + encodeURIComponent(pollId) + "/vote", { option: option }).then(function (d) {
        cache.tallies[cid] = d.tallies || cache.tallies[cid];
        var b = bundle(cid); if (b) { b.votes = b.votes || {}; b.votes[pollId] = option; }
        ENI.emit("data", "votes");
      });
    },

    /* ===== 팝업·환영 효과 기록(이 브라우저) ===== */
    flag: function (k) { try { return JSON.parse(localStorage.getItem("eni:v1:flag:" + k)); } catch (e) { return null; } },
    setFlag: function (k, v) { try { localStorage.setItem("eni:v1:flag:" + k, JSON.stringify(v)); } catch (e) {} }
  };

  ENI.serverStore = store;
  ENI.api = api;
})(window.ENI);
