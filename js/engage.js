/* =========================================================
 * 참여 기능 — 실시간 주제 투표, 개강 안내 팝업, 첫 방문 환영 효과
 * ========================================================= */
(function (ENI) {
  "use strict";
  var esc = ENI.esc, $ = ENI.$, list = ENI.list;
  var root;

  /* =================== 투표 =================== */
  function pollCard(p) {
    var t = ENI.store.tally(p.id, p.options.length);
    var max = Math.max.apply(null, t.counts.concat([0]));
    var closed = p.open === false;
    return '<article class="card poll" data-poll="' + esc(p.id) + '">' +
      '<div class="poll-head"><h3>' + esc(p.question) + "</h3>" +
        (closed ? '<span class="status closed">투표 종료</span>' : '<span class="live"><i></i>실시간</span>') + "</div>" +
      '<div class="poll-options" role="' + (closed ? "list" : "radiogroup") + '" aria-label="' + esc(p.question) + '">' +
      p.options.map(function (o, i) {
        var n = t.counts[i], pct = t.total ? Math.round(n / t.total * 100) : 0;
        var mine = t.mine === i, lead = n > 0 && n === max;
        return '<button type="button" class="poll-opt' + (mine ? " mine" : "") + (lead ? " lead" : "") + '"' +
          (closed ? " disabled" : ' role="radio" aria-checked="' + mine + '"') + ' data-vote="' + i + '">' +
          '<span class="poll-bar" style="width:' + pct + '%"></span>' +
          '<span class="poll-label">' + (mine ? '<span class="tick" aria-hidden="true">✓</span>' : "") + esc(o) + "</span>" +
          '<span class="poll-num"><strong>' + pct + "%</strong> " + n + "표</span>" +
        "</button>";
      }).join("") + "</div>" +
      '<p class="poll-foot"><span>총 <strong>' + t.total + "</strong>명 참여</span>" +
        "<span>" + (closed ? "" : t.mine != null ? "다른 항목을 누르면 투표를 바꿀 수 있어요" : "항목을 눌러 투표하세요") + "</span></p>" +
      "</article>";
  }
  function renderPolls() {
    if (!root) return;
    var c = ENI.course(), polls = list(c && c.polls);
    $(".poll-body", root).innerHTML = polls.length
      ? '<div class="poll-grid">' + polls.map(pollCard).join("") + "</div>"
      : '<p class="empty-msg">이 과목에는 진행 중인 투표가 없어요.</p>';
  }
  function initPolls() {
    root = document.getElementById("participate");
    if (!root) return;
    root.innerHTML = '<div class="container">' + ENI.head(ENI.C.participateTitle) + ENI.courseSwitch() + '<div class="poll-body"></div>' +
      (ENI.isServer()
        ? '<p class="demo-note server center">📡 투표 결과는 모든 참여자 화면에 실시간으로 반영돼요. 투표는 이 과목 수강이 승인된 학생만 할 수 있어요(1인 1표, 다시 누르면 변경).</p></div>'
        : '<p class="demo-note center">ℹ 데모 모드: 투표는 이 브라우저에 저장되고, 같은 브라우저의 다른 탭에는 바로 반영돼요. 여러 사람이 함께 쓰려면 서버 연결이 필요해요.</p></div>');
    root.addEventListener("click", function (e) {
      var b = e.target.closest("[data-vote]");
      if (!b || b.disabled) return;
      var pollId = b.closest("[data-poll]").getAttribute("data-poll");
      var idx = Number(b.getAttribute("data-vote"));
      ENI.store.vote(pollId, idx).then(function () {
        var nb = $('[data-poll="' + pollId + '"] [data-vote="' + idx + '"]', root); if (nb) nb.focus({ preventScroll: true });
      }).catch(function (err) { ENI.toast(err.message); });
    });
    ENI.on("course", renderPolls);
    ENI.on("auth", renderPolls);
    ENI.on("data", function (k) { if (k === "votes") renderPolls(); });
    renderPolls();
  }

  /* =================== 개강 안내 팝업 =================== */
  var shownThisVisit = {}, lastFocus = null;
  function todayKey() { var d = new Date(); return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); } // 실제 날짜 기준
  function maybePopup(c) {
    var p = c && c.popup;
    if (!p || !p.enabled || shownThisVisit[c.id]) return;
    if (ENI.store.flag("popupHide:" + c.id) === todayKey()) return;
    shownThisVisit[c.id] = true;
    openPopup(c);
  }
  function openPopup(c) {
    closePopup(true);
    var p = c.popup;
    lastFocus = document.activeElement;
    var el = document.createElement("div");
    el.className = "modal-backdrop";
    el.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="popup-title">' +
      '<button type="button" class="modal-x" data-popup-close aria-label="닫기">×</button>' +
      '<p class="modal-course">' + esc(c.name) + "</p>" +
      '<h2 id="popup-title">' + esc(p.title || "개강 안내") + "</h2>" +
      (p.body ? '<p class="modal-text">' + esc(p.body) + "</p>" : "") +
      (list(p.items).length ? '<ul class="modal-list">' + list(p.items).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
      (p.cta ? '<button type="button" class="btn btn-primary btn-block" data-popup-cta="' + esc(p.cta.target || "") + '">' + esc(p.cta.label) + "</button>" : "") +
      '<div class="modal-foot"><button type="button" class="link-btn" data-popup-today="' + esc(c.id) + '">오늘 하루 보지 않기</button>' +
      '<button type="button" class="link-btn" data-popup-close>닫기</button></div></div>';
    document.body.appendChild(el);
    requestAnimationFrame(function () { el.classList.add("show"); });
    var first = el.querySelector(".modal-x"); if (first) first.focus();
    el.addEventListener("click", function (e) {
      if (e.target === el || e.target.closest("[data-popup-close]")) closePopup();
      var today = e.target.closest("[data-popup-today]");
      if (today) { ENI.store.setFlag("popupHide:" + today.getAttribute("data-popup-today"), todayKey()); closePopup(); ENI.toast("오늘 하루 이 안내를 보지 않아요"); }
      var cta = e.target.closest("[data-popup-cta]");
      if (cta) { closePopup(); if (cta.getAttribute("data-popup-cta")) ENI.scrollToId(cta.getAttribute("data-popup-cta")); }
    });
    el.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closePopup();
      if (e.key === "Tab") { // 포커스를 팝업 안에 가둠
        var f = el.querySelectorAll("button"), a = f[0], z = f[f.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
        else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
      }
    });
  }
  function closePopup(instant) {
    var el = $(".modal-backdrop");
    if (!el) return;
    if (instant) { el.remove(); return; }
    el.classList.remove("show");
    setTimeout(function () { el.remove(); }, 250);
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  /* =================== 첫 방문 환영 효과 =================== */
  function maybeWelcome(c) {
    var w = c && c.welcome;
    if (!w || !w.enabled || ENI.store.flag("welcomed:" + c.id)) return false;
    ENI.store.setFlag("welcomed:" + c.id, ENI.now().toISOString());
    var banner = document.createElement("div");
    banner.className = "welcome-banner";
    banner.setAttribute("role", "status");
    banner.innerHTML = '<span aria-hidden="true">🌸</span> ' + esc(w.message || c.name + "에 오신 것을 환영합니다!");
    document.body.appendChild(banner);
    requestAnimationFrame(function () { banner.classList.add("show"); });
    setTimeout(function () { banner.classList.remove("show"); setTimeout(function () { banner.remove(); }, 500); }, 3800);
    if (!ENI.reduceMotion) burst();
    return true;
  }
  function burst() {
    var cv = document.createElement("canvas");
    cv.className = "welcome-canvas";
    cv.setAttribute("aria-hidden", "true");
    document.body.appendChild(cv);
    var ctx = cv.getContext("2d"), W, H, dpr = window.devicePixelRatio || 1;
    function size() { W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
    size();
    var colors = ["#f7a8c4", "#e5679a", "#b9a3e3", "#fde4ee", "#ffffff"];
    var ps = [];
    for (var i = 0; i < 90; i++) {
      var ang = Math.random() * Math.PI * 2, sp = 4 + Math.random() * 7;
      ps.push({ x: W / 2, y: H * 0.42, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 3, r: 5 + Math.random() * 6,
        rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, c: colors[i % colors.length] });
    }
    var start = performance.now();
    (function frame(t) {
      var el = t - start;
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = Math.max(0, 1 - el / 3200);
      ps.forEach(function (p) {
        p.vx *= 0.985; p.vy = p.vy * 0.985 + 0.12; p.x += p.vx + Math.sin((el + p.r * 90) / 300) * 0.6; p.y += p.vy; p.rot += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c;
        ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * 0.62, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      });
      if (el < 3200) requestAnimationFrame(frame); else cv.remove();
    })(start);
  }

  function greet(c) {
    var welcomed = maybeWelcome(c);
    setTimeout(function () { maybePopup(c); }, welcomed ? 1600 : 500);
  }

  function init() {
    initPolls();
    greet(ENI.course());
    ENI.on("course", greet);
  }

  ENI.engage = { init: init, openPopup: openPopup };
})(window.ENI);
