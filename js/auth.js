/* =========================================================
 * 회원가입·로그인 (서버 모드 전용)
 * - 헤더 메뉴 끝에 [로그인] [회원가입] 또는 [OOO님] [로그아웃] 표시
 * - 회원가입하면 '승인 대기' 상태가 되고, 관리자가 승인한 뒤에만 로그인됩니다.
 * - 어디서든 data-auth="login" / data-auth="signup" 버튼을 누르면 창이 열립니다.
 * - 입력 검사는 안내용이며, 실제 검사·승인 확인은 모두 서버가 합니다.
 * ========================================================= */
(function (ENI) {
  "use strict";
  var esc = ENI.esc, $ = ENI.$, $all = ENI.$all;
  var inited = false, lastFocus = null;

  var SIGNUP_FIELDS = [
    { name: "name", label: "성명", type: "text", required: true, maxLength: 40, autocomplete: "name", placeholder: "홍길동" },
    { name: "university", label: "대학", type: "text", required: true, maxLength: 60, placeholder: "고려대학교" },
    { name: "dept", label: "학과", type: "text", required: true, maxLength: 60, placeholder: "에너지환경대학원" },
    { name: "studentNo", label: "학번", type: "text", required: true, maxLength: 20, pattern: "^[A-Za-z0-9-]{4,20}$", message: "학번은 영문·숫자 4~20자로 입력하세요.", placeholder: "2026123456", inputmode: "numeric" },
    { name: "phone", label: "휴대폰번호", type: "tel", required: true, pattern: "^01[016789]-?\\d{3,4}-?\\d{4}$", message: "010-1234-5678 형식으로 입력하세요.", placeholder: "010-1234-5678", autocomplete: "tel" },
    { name: "email", label: "이메일", type: "email", required: true, maxLength: 120, placeholder: "you@korea.ac.kr", autocomplete: "email", hint: "로그인 아이디로 사용됩니다" },
    { name: "password", label: "비밀번호", type: "password", required: true, minLength: 8, autocomplete: "new-password", hint: "8자 이상" },
    { name: "password2", label: "비밀번호 확인", type: "password", required: true, autocomplete: "new-password" }
  ];

  /* ---------- 헤더 메뉴 ---------- */
  function renderNav() {
    var ul = $("[data-nav]");
    if (!ul) return;
    $all(".nav-auth", ul).forEach(function (li) { li.remove(); });
    if (!ENI.isServer()) return;
    var u = ENI.store.currentUser && ENI.store.currentUser();
    var html;
    if (u && u.role === "admin") {
      html = '<li class="nav-auth"><a href="admin.html" class="nav-user">⚙ 관리자</a></li>' +
        '<li class="nav-auth"><button type="button" class="nav-btn" data-auth="logout">로그아웃</button></li>';
    } else if (u) {
      html = '<li class="nav-auth"><span class="nav-user" title="' + esc(u.email) + '">👤 ' + esc(u.name) + "님</span></li>" +
        '<li class="nav-auth"><button type="button" class="nav-btn" data-auth="logout">로그아웃</button></li>';
    } else {
      html = '<li class="nav-auth"><button type="button" class="nav-btn" data-auth="login">로그인</button></li>' +
        '<li class="nav-auth"><button type="button" class="nav-btn nav-btn-strong" data-auth="signup">회원가입</button></li>';
    }
    ul.insertAdjacentHTML("beforeend", html);
  }

  /* ---------- 창(모달) ---------- */
  function close() {
    var bd = $(".auth-backdrop");
    if (!bd) return;
    bd.classList.remove("show");
    document.body.style.overflow = "";
    setTimeout(function () { bd.remove(); }, 200);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function open(html, label) {
    close();
    var old = $(".auth-backdrop"); if (old) old.remove();
    lastFocus = document.activeElement;
    var bd = document.createElement("div");
    bd.className = "modal-backdrop auth-backdrop";
    bd.innerHTML = '<div class="modal auth-modal" role="dialog" aria-modal="true" aria-label="' + esc(label) + '">' +
      '<button type="button" class="modal-x" data-auth-close aria-label="닫기">×</button>' + html + "</div>";
    document.body.appendChild(bd);
    document.body.style.overflow = "hidden";
    requestAnimationFrame(function () { bd.classList.add("show"); });
    bd.addEventListener("click", function (e) { if (e.target === bd || e.target.closest("[data-auth-close]")) close(); });
    var first = $("input", bd); if (first) setTimeout(function () { first.focus(); }, 50);
    return bd;
  }
  function fieldHtml(f) {
    var id = "su-" + f.name;
    return '<div class="field" data-field="' + f.name + '"><label for="' + id + '">' + esc(f.label) + (f.required ? ' <span class="req">*</span>' : "") + "</label>" +
      '<input id="' + id + '" name="' + f.name + '" type="' + f.type + '"' +
      (f.maxLength ? ' maxlength="' + f.maxLength + '"' : "") + (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : "") +
      (f.autocomplete ? ' autocomplete="' + f.autocomplete + '"' : "") + (f.inputmode ? ' inputmode="' + f.inputmode + '"' : "") +
      ' aria-describedby="' + id + '-msg" />' +
      '<p class="field-msg" id="' + id + '-msg">' + (f.hint ? '<span class="hint">' + esc(f.hint) + "</span>" : "") + "</p></div>";
  }
  function setErr(form, name, msg) {
    var wrap = $('[data-field="' + name + '"]', form), m = $("#su-" + name + "-msg", form), el = $("#su-" + name, form);
    if (!wrap) return;
    var f = SIGNUP_FIELDS.filter(function (x) { return x.name === name; })[0] || {};
    wrap.classList.toggle("invalid", !!msg);
    if (el) el.setAttribute("aria-invalid", msg ? "true" : "false");
    m.innerHTML = msg ? '<span class="err">⚠ ' + esc(msg) + "</span>" : (f.hint ? '<span class="hint">' + esc(f.hint) + "</span>" : "");
  }
  function check(f, v, form) {
    if (f.required && !v) return f.label + "을(를) 입력하세요.";
    if (!v) return "";
    if (f.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "이메일 형식이 올바르지 않아요.";
    if (f.pattern && !new RegExp(f.pattern).test(v)) return f.message;
    if (f.minLength && v.length < f.minLength) return f.label + "은(는) " + f.minLength + "자 이상이어야 해요.";
    if (f.name === "password2" && v !== $("#su-password", form).value) return "비밀번호가 서로 달라요.";
    return "";
  }

  function openLogin(msg) {
    var bd = open(
      '<p class="modal-course">회원 로그인</p><h2>로그인</h2>' +
      '<p class="modal-text">회원가입 후 <strong>관리자 승인</strong>을 받은 계정으로 로그인할 수 있어요.</p>' +
      '<form class="auth-form" novalidate>' +
        '<div class="field"><label for="al-email">이메일</label><input id="al-email" type="email" autocomplete="username" placeholder="you@korea.ac.kr" required /></div>' +
        '<div class="field"><label for="al-pw">비밀번호</label><input id="al-pw" type="password" autocomplete="current-password" required /></div>' +
        '<p class="form-error" role="alert"' + (msg ? "" : " hidden") + ">" + esc(msg || "") + "</p>" +
        '<button type="submit" class="btn btn-primary btn-block">로그인</button>' +
        '<p class="auth-switch">아직 회원이 아니신가요? <button type="button" class="link-btn" data-auth="signup">회원가입</button></p>' +
        '<p class="muted small">비밀번호를 잊었다면 관리자에게 재설정을 요청하세요.</p>' +
      "</form>", "로그인");
    var form = $(".auth-form", bd);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var em = $("#al-email", form).value.trim(), pw = $("#al-pw", form).value, err = $(".form-error", form);
      if (!em || !pw) { err.textContent = "이메일과 비밀번호를 모두 입력하세요."; err.hidden = false; return; }
      var btn = $("button[type=submit]", form); btn.disabled = true;
      ENI.store.login(em, pw).then(function (u) {
        close();
        ENI.toast((u && u.name ? u.name + "님, " : "") + "로그인되었어요 🌸", "ok");
      }).catch(function (x) {
        btn.disabled = false;
        err.textContent = x.message; err.hidden = false;
        $("#al-pw", form).value = ""; $("#al-pw", form).focus();
      });
    });
  }

  function openSignup() {
    var bd = open(
      '<p class="modal-course">회원가입</p><h2>회원가입 신청</h2>' +
      '<p class="modal-text">가입 신청 후 <strong>관리자가 승인하면</strong> 로그인할 수 있어요.</p>' +
      '<form class="auth-form signup-form" novalidate><div class="auth-grid">' + SIGNUP_FIELDS.map(fieldHtml).join("") + "</div>" +
        '<div class="field field-check" data-field="agree"><label class="check-label"><input type="checkbox" id="su-agree" aria-describedby="su-agree-msg" />' +
          "<span>개인정보(성명·대학·학과·학번·휴대폰번호·이메일) 수집·이용에 동의합니다. 수집한 정보는 회원 확인과 수업 운영에만 사용합니다. <span class=\"req\">*</span></span></label>" +
          '<p class="field-msg" id="su-agree-msg"></p></div>' +
        '<p class="form-error" role="alert" hidden></p>' +
        '<button type="submit" class="btn btn-primary btn-block">가입 신청</button>' +
        '<p class="auth-switch">이미 승인된 회원인가요? <button type="button" class="link-btn" data-auth="login">로그인</button></p>' +
      "</form>", "회원가입");
    var form = $(".auth-form", bd);
    SIGNUP_FIELDS.forEach(function (f) {
      var el = $("#su-" + f.name, form);
      el.addEventListener("blur", function () { setErr(form, f.name, check(f, el.value.trim(), form)); });
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var data = {}, first = null, err = $(".form-error", form);
      SIGNUP_FIELDS.forEach(function (f) {
        var el = $("#su-" + f.name, form), v = f.type === "password" ? el.value : el.value.trim();
        var msg = check(f, v, form);
        setErr(form, f.name, msg);
        if (msg && !first) first = el;
        data[f.name] = v;
      });
      var agree = $("#su-agree", form).checked;
      $('[data-field="agree"]', form).classList.toggle("invalid", !agree);
      $("#su-agree-msg", form).innerHTML = agree ? "" : '<span class="err">⚠ 개인정보 수집·이용에 동의해야 가입할 수 있어요.</span>';
      if (!agree && !first) first = $("#su-agree", form);
      if (first) { err.textContent = "입력하지 않았거나 형식이 맞지 않는 항목이 있어요."; err.hidden = false; first.focus(); return; }
      err.hidden = true;
      data.agree = true;
      delete data.password2;
      var btn = $("button[type=submit]", form); btn.disabled = true;
      ENI.store.signup(data).then(function () {
        $(".auth-modal", bd).innerHTML = '<button type="button" class="modal-x" data-auth-close aria-label="닫기">×</button>' +
          '<div class="auth-done" role="status"><div class="done-icon" aria-hidden="true">📨</div><h2>가입 신청이 접수되었어요</h2>' +
          "<p><strong>" + esc(data.name) + "</strong>님, 관리자가 승인하면 <strong>" + esc(data.email) + "</strong> 계정으로 로그인할 수 있어요.</p>" +
          '<p class="muted small">승인 전에는 로그인되지 않습니다. 승인 여부는 담당 교수자·조교에게 문의하세요.</p>' +
          '<button type="button" class="btn btn-primary btn-block" data-auth-close>확인</button></div>';
      }).catch(function (x) {
        btn.disabled = false;
        err.textContent = x.message; err.hidden = false;
        var f1 = null;
        Object.keys(x.fields || {}).forEach(function (k) {
          if (k === "agree") { $("#su-agree-msg", form).innerHTML = '<span class="err">⚠ ' + esc(x.fields[k]) + "</span>"; return; }
          setErr(form, k, x.fields[k]); f1 = f1 || $("#su-" + k, form);
        });
        if (f1) f1.focus();
      });
    });
  }

  function init() {
    renderNav();
    if (inited) return;
    inited = true;
    ENI.on("auth", renderNav);
    document.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-auth]");
      if (!b) return;
      var k = b.getAttribute("data-auth");
      if (!ENI.isServer()) { ENI.toast("데모 모드에서는 회원가입·로그인을 쓸 수 없어요. 서버로 실행하세요."); return; }
      e.preventDefault();
      if (k === "login") openLogin();
      else if (k === "signup") openSignup();
      else if (k === "logout") ENI.store.logout().then(function () { ENI.toast("로그아웃되었어요."); });
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && $(".auth-backdrop")) close(); });
  }

  ENI.auth = { init: init, openLogin: openLogin, openSignup: openSignup };
})(window.ENI);
