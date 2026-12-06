/* =========================================================
 * 수강 신청서 — 과목별 신청, 필수 항목 검증
 * ========================================================= */
(function (ENI) {
  "use strict";
  var esc = ENI.esc, $ = ENI.$, $all = ENI.$all, list = ENI.list;
  var root, lastDone = null;

  function cfg() { return ENI.C.enrollment || { fields: [] }; }
  /* 서버 모드에서는 회원가입·관리자 승인 후 로그인한 회원만 신청합니다(계정은 헤더의 회원가입에서 만듦). */
  function fields() { return list(cfg().fields).slice(); }

  function fieldHtml(f) {
    var id = "f-" + f.name;
    var req = f.required ? ' <span class="req" aria-hidden="true">*</span>' : ' <span class="opt">(선택)</span>';
    var common = ' id="' + id + '" name="' + esc(f.name) + '"' + (f.required ? ' aria-required="true"' : "") +
      ' aria-describedby="' + id + '-msg"' + (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : "") +
      (f.maxLength ? ' maxlength="' + f.maxLength + '"' : "");
    var input;
    if (f.type === "checkbox") {
      return '<div class="field field-check" data-field="' + esc(f.name) + '">' +
        '<label class="check-label"><input type="checkbox" id="' + id + '" name="' + esc(f.name) + '" aria-describedby="' + id + '-msg"' + (f.required ? ' aria-required="true"' : "") + " />" +
        "<span>" + esc(f.label) + (f.required ? ' <span class="req">*</span>' : "") + "</span></label>" +
        '<p class="field-msg" id="' + id + '-msg"></p></div>';
    }
    if (f.type === "select") {
      input = "<select" + common + '><option value="">선택하세요</option>' +
        list(f.options).map(function (o) { return '<option value="' + esc(o) + '">' + esc(o) + "</option>"; }).join("") + "</select>";
    } else if (f.type === "textarea") {
      input = "<textarea rows=\"4\"" + common + "></textarea>";
    } else if (f.type === "password") {
      input = '<input type="password" autocomplete="new-password"' + common + " />";
    } else {
      input = '<input type="' + esc(f.type === "email" || f.type === "tel" ? f.type : "text") + '"' + common +
        (f.name === "studentId" ? ' inputmode="numeric" autocomplete="off"' : f.type === "email" ? ' autocomplete="email"' : f.name === "name" ? ' autocomplete="name"' : "") + " />";
    }
    return '<div class="field' + (f.type === "textarea" ? " field-wide" : "") + '" data-field="' + esc(f.name) + '">' +
      '<label for="' + id + '">' + esc(f.label) + req + "</label>" + input +
      '<p class="field-msg" id="' + id + '-msg">' + (f.hint ? '<span class="hint">' + esc(f.hint) + "</span>" : "") + "</p></div>";
  }

  function validate(f, el) {
    var v = f.type === "checkbox" ? el.checked : String(el.value || "").trim();
    if (f.required && (f.type === "checkbox" ? !v : !v.length)) return f.message && f.type === "checkbox" ? f.message : f.label + (f.type === "select" ? "을(를) 선택하세요." : "을(를) 입력하세요.");
    if (f.type === "checkbox" || !v) return "";
    if (f.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "이메일 형식이 올바르지 않아요.";
    if (f.pattern && !new RegExp(f.pattern).test(v)) return f.message || f.label + " 형식이 올바르지 않아요.";
    if (f.minLength && v.length < f.minLength) return f.label + "은(는) " + f.minLength + "자 이상 입력하세요. (현재 " + v.length + "자)";
    if (f.maxLength && v.length > f.maxLength) return f.label + "은(는) " + f.maxLength + "자 이하로 입력하세요.";
    if (f.name === "password2") { var p = $("#f-password", root); if (p && p.value !== el.value) return "비밀번호가 서로 달라요."; }
    return "";
  }
  function showError(f, msg) {
    var wrap = $('[data-field="' + f.name + '"]', root);
    var el = $("#f-" + f.name, root), m = $("#f-" + f.name + "-msg", root);
    wrap.classList.toggle("invalid", !!msg);
    wrap.classList.toggle("valid", !msg && (f.type === "checkbox" ? el.checked : !!String(el.value).trim()));
    el.setAttribute("aria-invalid", msg ? "true" : "false");
    m.innerHTML = msg ? '<span class="err">⚠ ' + esc(msg) + "</span>" : (f.hint ? '<span class="hint">' + esc(f.hint) + "</span>" : "");
  }

  function infoCard(c) {
    var sch = ENI.schedule(c), count = ENI.store.countEnrollments(c.id);
    var full = c.capacity && count >= c.capacity, open = c.enrollOpen !== false && !full;
    var pct = c.capacity ? Math.min(100, Math.round(count / c.capacity * 100)) : 0;
    return '<div class="card apply-info">' +
      '<span class="status-pill ' + (open ? "open" : "closed") + '">' + (open ? "신청 가능" : full ? "정원 마감" : "신청 마감") + "</span>" +
      "<h3>" + esc(c.name) + "</h3>" +
      '<p class="muted">' + esc(c.semester || "") + (c.code ? " · " + esc(c.code) : "") + "</p>" +
      '<ul class="apply-facts">' +
        "<li><span>기간</span>" + ENI.fmtShort(sch.first) + " ~ " + ENI.fmtShort(sch.last) + " (" + sch.weeks.length + "주)</li>" +
        "<li><span>시간</span>매주 " + esc(ENI.daysLabel(c)) + " " + esc(c.time ? c.time.start + "~" + c.time.end : "") + "</li>" +
        "<li><span>장소</span>" + esc(c.location || "추후 공지") + "</li>" +
      "</ul>" +
      (c.capacity ? '<div class="capacity"><div class="capacity-top"><span>신청 현황</span><strong>' + count + " / " + c.capacity + '명</strong></div><div class="bar"><i style="width:' + pct + '%"></i></div></div>' : "") +
      (ENI.isServer()
        ? '<p class="demo-note server">🔒 신청 내역은 서버에 안전하게 저장되고, ' + (c.autoApprove ? "신청 즉시 강의실이 열립니다." : "교수자가 승인하면 강의실이 열립니다.") + "</p>"
        : '<p class="demo-note">ℹ 데모 모드: 신청 내역은 이 브라우저에만 저장됩니다.</p>') +
      "</div>";
  }

  function render() {
    var c = ENI.course();
    if (!root || !c) return;
    var count = ENI.store.countEnrollments(c.id);
    var open = c.enrollOpen !== false && !(c.capacity && count >= c.capacity);
    var right;
    var me = ENI.store.currentUser(), mine = ENI.isServer() && me ? ENI.store.enrollmentOf(c.id) : null;
    var STATUS = { pending: "승인 대기 중", approved: "승인 완료", rejected: "반려됨" };
    if (lastDone && lastDone.courseId === c.id) {
      right = '<div class="card apply-done" role="status">' +
        '<div class="done-icon" aria-hidden="true">🌸</div>' +
        "<h3>신청이 완료되었어요!</h3>" +
        "<p><strong>" + esc(lastDone.name) + "</strong>님, 「" + esc(c.name) + "」 수강 신청이 접수되었습니다.</p>" +
        (ENI.isServer()
          ? '<p class="muted">' + (lastDone.status === "approved" ? "바로 내 강의실을 이용할 수 있어요." : "교수자가 승인하면 내 강의실이 열려요. 로그인 이메일: <strong>" + esc(lastDone.email) + "</strong>") + "</p>"
          : '<p class="muted">내 강의실 로그인: 학번 <strong>' + esc(lastDone.studentId) + "</strong> + 신청한 이메일</p>") +
        '<div class="done-actions"><button type="button" class="btn btn-primary" data-enter-classroom>내 강의실로 이동</button>' +
        '<button type="button" class="btn btn-outline" data-apply-again>다른 신청서 작성</button></div></div>';
    } else if (ENI.isServer() && !me) {
      right = '<div class="card apply-closed apply-login"><div class="done-icon" aria-hidden="true">🔑</div><h3>로그인 후 신청할 수 있어요</h3>' +
        '<p class="muted">수강 신청은 회원가입 → 관리자 승인 → 로그인 순서로 진행됩니다. 이미 승인된 회원이라면 로그인하세요.</p>' +
        '<div class="done-actions"><button type="button" class="btn btn-primary" data-auth="login">로그인</button>' +
        '<button type="button" class="btn btn-outline" data-auth="signup">회원가입</button></div></div>';
    } else if (me && me.role === "admin") {
      right = '<div class="card apply-closed"><h3>관리자 계정으로 로그인되어 있어요</h3><p class="muted">수강 신청은 학생 계정으로 해 주세요. 신청 내역은 <a href="admin.html">관리자 화면</a>에서 확인합니다.</p></div>';
    } else if (mine) {
      right = '<div class="card apply-done"><div class="done-icon" aria-hidden="true">📋</div><h3>이미 신청한 과목이에요</h3>' +
        '<p>상태: <span class="status-pill ' + (mine.status === "approved" ? "open" : "closed") + '">' + (STATUS[mine.status] || mine.status) + "</span></p>" +
        '<div class="done-actions"><button type="button" class="btn btn-primary" data-enter-classroom>내 강의실로 이동</button></div></div>';
    } else if (!open) {
      right = '<div class="card apply-closed"><h3>지금은 신청할 수 없어요</h3><p class="muted">' +
        (c.enrollOpen === false ? "이 과목은 신청 기간이 아닙니다." : "정원이 모두 찼습니다.") + "</p></div>";
    } else {
      right = '<form class="card apply-form" novalidate>' +
        '<div class="field field-wide"><label for="f-course">신청 과목 <span class="req">*</span></label>' +
        '<select id="f-course" name="courseId">' + ENI.courses().map(function (x) {
          return '<option value="' + esc(x.id) + '"' + (x.id === c.id ? " selected" : "") + ">" + esc(x.name) + (x.code ? " (" + esc(x.code) + ")" : "") + "</option>";
        }).join("") + "</select></div>" +
        '<div class="form-grid">' + fields().map(fieldHtml).join("") + "</div>" +
        '<p class="form-error" role="alert" hidden></p>' +
        '<button type="submit" class="btn btn-primary btn-block">신청서 제출</button>' +
        '<p class="form-foot"><span class="req">*</span> 표시는 필수 항목입니다.</p>' +
      "</form>";
    }
    // 과목을 바꿔도 입력하던 내용은 유지
    var saved = {}, oldForm = $(".apply-form", root);
    if (oldForm) fields().forEach(function (f) {
      var el = $("#f-" + f.name, oldForm);
      if (el) saved[f.name] = f.type === "checkbox" ? el.checked : el.value;
    });
    $(".apply-body", root).innerHTML = infoCard(c) + right;
    var newForm = $(".apply-form", root);
    if (newForm) Object.keys(saved).forEach(function (k) {
      var el = $("#f-" + k, newForm);
      if (el) { if (el.type === "checkbox") el.checked = saved[k]; else el.value = saved[k]; }
    });
    if (newForm && ENI.isServer() && me) { // 로그인한 계정 정보로 채움(이메일은 계정 이메일로 고정)
      var pre = { name: me.name, studentId: me.studentId, email: me.email, dept: me.dept, phone: me.phone };
      Object.keys(pre).forEach(function (k) { var el = $("#f-" + k, newForm); if (el && !el.value && pre[k]) el.value = pre[k]; });
      var em = $("#f-email", newForm); if (em) { em.value = me.email; em.readOnly = true; }
      var note = document.createElement("p"); note.className = "muted form-foot";
      note.textContent = "로그인한 계정(" + me.email + ")으로 신청합니다.";
      newForm.insertBefore(note, $(".form-error", newForm));
    }
    bindForm();
  }

  function bindForm() {
    var form = $(".apply-form", root);
    if (!form) return;
    var fs = fields();
    $("#f-course", form).addEventListener("change", function () { ENI.setCourse(this.value); });
    fs.forEach(function (f) {
      var el = $("#f-" + f.name, form);
      if (!el) return;
      el.addEventListener("blur", function () { showError(f, validate(f, el)); });
      el.addEventListener(f.type === "checkbox" || f.type === "select" ? "change" : "input", function () {
        var wrap = $('[data-field="' + f.name + '"]', form);
        if (wrap.classList.contains("invalid") || f.type === "checkbox" || f.type === "select") showError(f, validate(f, el));
      });
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var firstBad = null, data = { courseId: $("#f-course", form).value };
      fs.forEach(function (f) {
        var el = $("#f-" + f.name, form);
        var msg = validate(f, el);
        showError(f, msg);
        if (msg && !firstBad) firstBad = el;
        data[f.name] = f.type === "checkbox" ? el.checked : String(el.value).trim();
      });
      var errBox = $(".form-error", form);
      if (firstBad) {
        var n = $all(".field.invalid", form).length;
        errBox.textContent = "입력하지 않았거나 형식이 맞지 않는 항목이 " + n + "개 있어요.";
        errBox.hidden = false;
        firstBad.focus();
        return;
      }
      errBox.hidden = true;
      if (data.phone) data.phone = data.phone.replace(/[^\d]/g, "").replace(/^(\d{3})(\d{3,4})(\d{4})$/, "$1-$2-$3");
      ENI.store.addEnrollment(data).then(function (rec) {
        lastDone = rec;
        ENI.toast("수강 신청이 완료되었어요 🌸", "ok");
        render();
        var done = $(".apply-done", root); if (done) done.scrollIntoView({ behavior: "smooth", block: "center" });
      }).catch(function (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
        if (err.code === "DUP") { showError({ name: "studentId", label: "학번" }, err.message); $("#f-studentId", form).focus(); }
        if (err.fields) { // 서버가 다시 검사한 결과
          var first = null;
          Object.keys(err.fields).forEach(function (k) {
            var f = fs.filter(function (x) { return x.name === k; })[0];
            if (f && $("#f-" + k, form)) { showError(f, err.fields[k]); first = first || $("#f-" + k, form); }
          });
          if (first) first.focus();
        }
      });
    });
  }

  function init() {
    root = document.getElementById("apply");
    if (!root) return;
    root.innerHTML = '<div class="container">' + ENI.head(cfg()) + '<div class="apply-body"></div></div>';
    root.addEventListener("click", function (e) {
      if (e.target.closest("[data-apply-again]")) { lastDone = null; render(); }
      if (e.target.closest("[data-enter-classroom]")) {
        if (ENI.isServer()) ENI.scrollToId("classroom"); // 서버 모드: 이미 로그인한 상태에서 신청함
        else if (lastDone) ENI.store.login(lastDone.studentId, lastDone.email).then(function () { ENI.scrollToId("classroom"); });
      }
    });
    ENI.on("course", render);
    ENI.on("auth", function () { if (!lastDone) render(); });
    ENI.on("data", function (k) { if (k === "enroll" && !$(".apply-form", root)) render(); else if (k === "enroll") { var info = $(".apply-info", root); if (info) info.outerHTML = infoCard(ENI.course()); } });
    render();
  }

  ENI.enroll = { init: init };
})(window.ENI);
