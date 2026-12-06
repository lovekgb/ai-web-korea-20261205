/* =========================================================
 * 페이지 렌더링 + 각 모듈 시작
 * - index.html  (body data-page="home")   : 교수자 홈 — 프로필 + 공개된 교과목 카드
 * - course.html (body data-page="course") : 교과목 상세 — ?id=과목ID 한 과목만 다룸
 * 헤더·슬라이드·FAQ·통계·맨 위로 동작도 여기서 연결합니다.
 * ========================================================= */
(function (ENI) {
  "use strict";

  if (!ENI || !window.SITE_CONFIG) {
    document.body.innerHTML = '<p style="padding:40px">config.js 또는 js/core.js를 불러오지 못했습니다. 파일 위치를 확인하세요.</p>';
    return;
  }
  var C = ENI.C, esc = ENI.esc, $ = ENI.$, $all = ENI.$all, list = ENI.list, head = ENI.head;
  var reduceMotion = ENI.reduceMotion;
  var PAGE = document.body.getAttribute("data-page") || "home";

  function fill(name, html) { var el = $('[data-section="' + name + '"]'); if (el) el.innerHTML = html; }
  function home() { return C.home || {}; }
  function courseUrl(c) { return "course.html?id=" + encodeURIComponent(c.id); }

  /* ---------- 메타·헤더 ---------- */
  function renderMeta(c) {
    var brandShort = (C.brand && C.brand.short) || "";
    if (PAGE === "course" && c) {
      document.title = c.name + " | " + brandShort;
      var d0 = $('meta[name="description"]');
      if (d0) d0.setAttribute("content", c.summary || c.subtitle || "");
    } else if (C.meta) {
      document.title = C.meta.title || document.title;
      var d = $('meta[name="description"]');
      if (d) d.setAttribute("content", C.meta.description || "");
    }
    var brand = $("[data-brand]");
    if (brand) {
      brand.setAttribute("href", PAGE === "home" ? "#top" : "index.html");
      brand.innerHTML = '<span class="logo-mark" aria-hidden="true">✿</span><span>' + esc(brandShort) + "</span>";
    }
    var nav = $("[data-nav]");
    if (nav) {
      var items = PAGE === "home" ? list(C.homeNav) : list(C.nav);
      nav.innerHTML = items.map(function (n) {
        var cls = n.cta ? "nav-cta" : n.href ? "nav-home" : "";
        if (n.href) return '<li><a href="' + esc(n.href) + '"' + (cls ? ' class="' + cls + '"' : "") + ">" + esc(n.label) + "</a></li>";
        return '<li><a href="#' + esc(n.target) + '" data-target="' + esc(n.target) + '"' + (cls ? ' class="' + cls + '"' : "") + ">" + esc(n.label) + "</a></li>";
      }).join("");
    }
  }

  /* ---------- 첫 화면(공통) ---------- */
  function petalsHtml() {
    var petals = "";
    if (!reduceMotion) {
      for (var i = 0; i < 14; i++) {
        var left = Math.round(Math.random() * 100);
        var dur = (9 + Math.random() * 9).toFixed(1);
        var delay = (-Math.random() * 18).toFixed(1);
        var scale = (0.6 + Math.random() * 0.8).toFixed(2);
        petals += '<span class="petal" style="left:' + left + "%;animation-duration:" + dur + "s;animation-delay:" + delay + "s;scale:" + scale + '"></span>';
      }
    }
    return '<div class="petals" aria-hidden="true">' + petals + "</div>";
  }
  function heroHtml(h, buttons, extraTop) {
    return petalsHtml() +
      '<div class="container hero-inner">' + (extraTop || "") +
        (h.badge ? '<span class="hero-badge">🌸 ' + esc(h.badge) + "</span>" : "") +
        '<h1 class="hero-title">' + esc(h.title) + "</h1>" +
        (h.subtitle ? '<p class="hero-subtitle">' + esc(h.subtitle) + "</p>" : "") +
        (h.description ? '<p class="hero-desc">' + esc(h.description) + "</p>" : "") +
        '<div class="hero-actions">' + buttons.map(function (b, i) {
          var external = /^https?:/i.test(b.href);
          return '<a class="btn ' + (i === 0 ? "btn-primary" : "btn-outline") + '" href="' + esc(b.href) + '"' +
            (external ? ' target="_blank" rel="noopener"' : "") + ">" + esc(b.label) + (i === 0 ? " →" : "") + "</a>";
        }).join("") + "</div>" +
      "</div>";
  }
  function renderCourseHero(c) {
    var h = C.hero || {}, b = h.buttons || {};
    fill("hero", heroHtml(
      { badge: c.badge || c.semester, title: c.name, subtitle: c.subtitle, description: c.summary },
      [{ href: h.applyUrl || "#apply", label: b.apply || "수강 신청" }, { href: "#curriculum", label: b.curriculum || "커리큘럼 보기" }],
      '<a class="back-home" href="index.html">← ' + esc((C.brand && C.brand.short) || "교수자 홈") + " 홈</a>"));
  }
  function renderHomeHero() {
    var h = home().hero || {}, b = h.buttons || {};
    fill("hero", heroHtml(h, [{ href: "#courses", label: b.courses || "개설 교과목 보기" }, { href: "#profile", label: b.profile || "교수 소개" }]));
  }

  /* ---------- 과목 개요(상세 페이지) ---------- */
  function renderAbout(c) {
    var sch = ENI.schedule(c);
    var items = [
      { icon: "📅", label: "일정", value: sch.first ? ENI.fmtShort(sch.first) + " ~ " + ENI.fmtShort(sch.last) + " (" + sch.weeks.length + "주)" : "추후 공지" },
      { icon: "⏰", label: "시간", value: c.time ? "매주 " + ENI.daysLabel(c) + " " + c.time.start + " ~ " + c.time.end : "추후 공지" },
      { icon: "💻", label: "수업 방식", value: c.method || "추후 공지" },
      { icon: "🎓", label: "대상", value: c.target || "제한 없음" }
    ];
    fill("about",
      '<div class="container">' + head(C.about) +
        '<div class="grid grid-4 overview-grid">' +
          items.map(function (o) {
            return '<div class="card overview-card reveal">' +
              '<div class="icon-bubble" aria-hidden="true">' + esc(o.icon) + "</div>" +
              '<p class="label">' + esc(o.label) + "</p>" +
              '<p class="value">' + esc(o.value) + "</p></div>";
          }).join("") +
        "</div>" +
        '<p class="course-meta-line muted">' + [c.semester, c.code, c.location ? "📍 " + c.location : ""].filter(Boolean).map(esc).join(" · ") + "</p>" +
      "</div>");
  }

  /* ---------- 통계 ---------- */
  function statValue(s, c) {
    if (typeof s.value !== "string" || s.value.indexOf("auto:") !== 0) return Number(s.value) || 0;
    var k = s.value.slice(5), cs = ENI.courses();
    if (k === "courses") return cs.length;
    if (k === "totalWeeks") return cs.reduce(function (n, x) { return n + ENI.schedule(x).weeks.length; }, 0);
    if (k === "weeks") return c ? ENI.schedule(c).weeks.length : 0;
    if (k === "assignments") return c ? list(c.curriculum).filter(function (w) { return w && w.assignment; }).length : 0;
    if (k === "capacity") return c ? Number(c.capacity) || 0 : 0;
    return list((c && c[k]) || C[k]).length;
  }
  function renderStats(stats, c) {
    var items = list(stats).map(function (s) { return { s: s, v: statValue(s, c) }; })
      .filter(function (x) { return !(x.s.value === "auto:capacity" && !x.v); });
    if (!items.length) { var el = $('[data-section="stats"]'); if (el) el.hidden = true; return; }
    fill("stats",
      '<div class="container"><div class="grid grid-' + Math.min(4, items.length) + ' stats-grid">' +
        items.map(function (x) {
          return '<div class="card stat-card reveal">' +
            '<p class="stat-num"><span data-count="' + x.v + '">' + (reduceMotion ? x.v : 0) + "</span><small>" + esc(x.s.suffix) + "</small></p>" +
            '<p class="stat-label">' + esc(x.s.label) + "</p></div>";
        }).join("") +
      "</div></div>");
  }
  function animateCount(el) {
    var target = Number(el.getAttribute("data-count")) || 0;
    if (reduceMotion || target === 0) { el.textContent = target; return; }
    var start = null, dur = 1400;
    function step(ts) {
      if (!start) start = ts;
      var p = Math.min((ts - start) / dur, 1);
      el.textContent = Math.round(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  /* ---------- 교수자 홈: 교과목 카드 ---------- */
  function courseCard(c) {
    var sch = ENI.schedule(c), count = ENI.store.countEnrollments(c.id);
    var full = c.capacity && count >= c.capacity, open = c.enrollOpen !== false && !full;
    return '<a class="card course-card reveal" href="' + courseUrl(c) + '">' +
      '<div class="cc-top"><span class="status-pill ' + (open ? "open" : "closed") + '">' + (open ? "신청 가능" : full ? "정원 마감" : "신청 마감") + "</span>" +
        (c.code ? '<span class="cc-code">' + esc(c.code) + "</span>" : "") + "</div>" +
      "<h3>" + esc(c.name) + "</h3>" +
      (c.subtitle ? '<p class="cc-sub">' + esc(c.subtitle) + "</p>" : "") +
      (c.summary ? '<p class="cc-sum">' + esc(c.summary) + "</p>" : "") +
      '<ul class="cc-facts">' +
        (c.semester ? "<li>🗓 " + esc(c.semester) + (sch.weeks.length ? " · " + sch.weeks.length + "주" : "") + "</li>" : "") +
        (c.time ? "<li>⏰ 매주 " + esc(ENI.daysLabel(c)) + " " + esc(c.time.start + "~" + c.time.end) + "</li>" : "") +
        "<li>📍 " + esc(c.location || "장소 추후 공지") + "</li>" +
        (c.capacity ? "<li>👥 " + count + " / " + esc(c.capacity) + "명</li>" : "") +
      "</ul>" +
      '<span class="go">상세 보기 · 수강 신청 →</span></a>';
  }
  function renderHomeCourses() {
    var el = document.getElementById("courses");
    if (!el) return;
    var cs = ENI.courses(), planned = Number(home().plannedCourses) || 0, holders = "";
    for (var i = cs.length; i < planned; i++) {
      holders += '<div class="card course-card placeholder reveal" aria-label="준비 중인 교과목">' +
        '<span class="cc-slot">' + ENI.pad(i + 1) + "</span><h3>교과목 준비 중</h3><p class=\"muted\">곧 공개될 예정입니다.</p></div>";
    }
    el.innerHTML = '<div class="container">' + head(home().coursesTitle) +
      (cs.length || holders
        ? '<div class="course-grid">' + cs.map(courseCard).join("") + holders + "</div>"
        : '<div class="card cr-empty"><h3>공개된 교과목이 아직 없어요</h3><p class="muted">관리자 화면에서 교과목을 등록하고 공개하면 여기에 표시됩니다.</p></div>') +
      "</div>";
  }
  function renderSteps() {
    var steps = list(home().steps);
    var el = $('[data-section="steps"]');
    if (!el) return;
    if (!steps.length) { el.hidden = true; return; }
    el.innerHTML = '<div class="container">' + head({ eyebrow: "HOW TO", title: "이용 방법" }) +
      '<ol class="steps-grid">' + steps.map(function (s, i) {
        return '<li class="card step-card reveal"><span class="step-no">' + (i + 1) + '</span><div class="icon-bubble" aria-hidden="true">' + esc(s.icon) + "</div>" +
          "<h3>" + esc(s.title) + "</h3><p>" + esc(s.desc) + "</p></li>";
      }).join("") + "</ol>" +
      (ENI.isServer() ? '<div class="steps-cta"><button type="button" class="btn btn-primary" data-auth="signup">회원가입</button>' +
        '<button type="button" class="btn btn-outline" data-auth="login">로그인</button></div>' : "") +
      "</div>";
  }

  /* ---------- 장점 슬라이드 ---------- */
  function renderStrengths(c) {
    var items = list((c && c.strengths) || C.strengths);
    var el = $('[data-section="strengths"]');
    if (!items.length) { if (el) el.hidden = true; return; }
    fill("strengths",
      '<div class="container">' + head(C.strengthsTitle) +
        '<div class="slider reveal" aria-roledescription="carousel">' +
          '<button class="slider-btn prev" type="button" aria-label="이전 슬라이드">‹</button>' +
          '<div class="slider-viewport"><div class="slider-track">' +
            items.map(function (s, i) {
              return '<div class="slide" role="group" aria-label="' + (i + 1) + " / " + items.length + '">' +
                '<div class="card"><div class="icon-bubble" aria-hidden="true">' + esc(s.icon) + "</div>" +
                "<h3>" + esc(s.title) + "</h3><p>" + esc(s.desc) + "</p></div></div>";
            }).join("") +
          "</div></div>" +
          '<button class="slider-btn next" type="button" aria-label="다음 슬라이드">›</button>' +
          '<div class="slider-dots"></div>' +
        "</div></div>");
  }
  function initSlider() {
    var slider = $(".slider");
    if (!slider) return;
    var track = $(".slider-track", slider);
    var slides = $all(".slide", slider);
    var dotsWrap = $(".slider-dots", slider);
    var index = 0, timer = null;

    function perView() { var w = window.innerWidth; return w <= 640 ? 1 : w <= 1024 ? 2 : 3; }
    function maxIndex() { return Math.max(0, slides.length - perView()); }
    function buildDots() {
      var n = maxIndex() + 1;
      dotsWrap.innerHTML = "";
      for (var i = 0; i < n; i++) {
        var d = document.createElement("button");
        d.type = "button";
        d.setAttribute("aria-label", (i + 1) + "번 슬라이드로 이동");
        d.addEventListener("click", (function (k) { return function () { go(k); restart(); }; })(i));
        dotsWrap.appendChild(d);
      }
      dotsWrap.style.display = n > 1 ? "" : "none";
    }
    function go(i) {
      var m = maxIndex();
      index = i > m ? 0 : i < 0 ? m : i;
      track.style.transform = "translateX(-" + (index * 100 / perView()) + "%)";
      $all("button", dotsWrap).forEach(function (d, k) {
        d.classList.toggle("active", k === index);
        d.setAttribute("aria-current", k === index ? "true" : "false");
      });
    }
    function start() { if (!reduceMotion && maxIndex() > 0 && !timer) timer = setInterval(function () { go(index + 1); }, 4500); }
    function stop() { clearInterval(timer); timer = null; }
    function restart() { stop(); start(); }

    $(".prev", slider).addEventListener("click", function () { go(index - 1); restart(); });
    $(".next", slider).addEventListener("click", function () { go(index + 1); restart(); });
    slider.addEventListener("mouseenter", stop);
    slider.addEventListener("mouseleave", start);
    slider.addEventListener("focusin", stop);
    slider.addEventListener("focusout", start);

    var sx = 0, sy = 0, dragging = false;
    track.addEventListener("touchstart", function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; dragging = true; stop(); }, { passive: true });
    track.addEventListener("touchend", function (e) {
      if (!dragging) return;
      dragging = false;
      var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) go(index + (dx < 0 ? 1 : -1));
      start();
    });

    var rt;
    window.addEventListener("resize", function () {
      clearTimeout(rt);
      rt = setTimeout(function () { buildDots(); go(Math.min(index, maxIndex())); }, 150);
    });

    buildDots();
    go(0);
    start();
  }

  /* ---------- 수강 안내 ---------- */
  function renderGuide(c) {
    var tools = list((c && c.aiTools) || C.aiTools), mats = list((c && c.materials) || C.materials);
    fill("guide",
      '<div class="container">' + head(C.guideTitle) +
        (tools.length ? '<div class="guide-block"><h3 class="sub-title">활용 AI 도구</h3>' +
          '<div class="grid grid-3">' +
            tools.map(function (t) {
              return '<a class="card tool-card reveal" href="' + esc(t.url) + '" target="_blank" rel="noopener">' +
                "<h4>" + esc(t.name) + "</h4><p>" + esc(t.purpose) + '</p><span class="go">바로가기 ↗</span></a>';
            }).join("") +
          "</div></div>" : "") +
        (mats.length ? '<div class="guide-block"><h3 class="sub-title">준비물</h3>' +
          '<ul class="checklist">' +
            mats.map(function (m) {
              return '<li class="reveal"><span class="check" aria-hidden="true">✓</span><span>' + esc(m) + "</span></li>";
            }).join("") +
          "</ul></div>" : "") +
      "</div>");
  }

  /* ---------- FAQ ---------- */
  function renderFaq(c) {
    var items = list((c && c.faq) || C.faq);
    fill("faq",
      '<div class="container">' + head(C.faqTitle) +
        '<div class="faq-list">' +
          items.map(function (f, i) {
            return '<div class="faq-item reveal">' +
              '<button class="faq-q" type="button" aria-expanded="false" aria-controls="faq-a-' + i + '" id="faq-q-' + i + '">' +
                '<span><span class="q-mark">Q.</span>' + esc(f.q) + '</span><span class="faq-icon" aria-hidden="true">+</span></button>' +
              '<div class="faq-a" id="faq-a-' + i + '" role="region" aria-labelledby="faq-q-' + i + '"><div><p>' + esc(f.a) + "</p></div></div>" +
              "</div>";
          }).join("") +
        "</div></div>");
  }
  function initFaq() {
    var items = $all(".faq-item");
    items.forEach(function (item) {
      $(".faq-q", item).addEventListener("click", function () {
        var willOpen = !item.classList.contains("open");
        items.forEach(function (o) { o.classList.remove("open"); $(".faq-q", o).setAttribute("aria-expanded", "false"); });
        if (willOpen) { item.classList.add("open"); this.setAttribute("aria-expanded", "true"); }
      });
    });
  }

  /* ---------- 교수자 프로필 ---------- */
  function renderInstructor() {
    var p = C.instructor || {};
    var c = p.contact || {};
    var initial = esc((p.name || "?").trim().charAt(0));
    var contacts = "";
    if (c.email) contacts += '<a class="contact-item" href="mailto:' + esc(c.email) + '">✉️ ' + esc(c.email) + "</a>";
    if (c.office) contacts += '<span class="contact-item">📍 ' + esc(c.office) + "</span>";
    if (c.hours) contacts += '<span class="contact-item">🕒 ' + esc(c.hours) + "</span>";
    function block(title, arr) {
      arr = list(arr).filter(function (x) { return String(x || "").trim(); });
      return arr.length ? "<div><h4>" + title + "</h4><ul>" + arr.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div>" : "";
    }
    fill("instructor",
      '<div class="container">' + head({ eyebrow: p.eyebrow, title: p.title }) +
        '<div class="card instructor-card reveal">' +
          '<div class="photo-wrap">' +
            (p.photo ? '<img class="photo" src="' + esc(p.photo) + '" alt="' + esc(p.name) + ' 교수 사진" />' : "") +
            '<div class="photo-fallback" aria-hidden="true"' + (p.photo ? " hidden" : "") + ">" + initial + "</div>" +
          "</div>" +
          "<div>" +
            '<h3 class="inst-name">' + esc(p.name) + (p.name ? ' <small>교수</small>' : "") + "</h3>" +
            '<p class="inst-pos">' + esc(p.position) + "</p>" +
            (p.bio ? '<p class="inst-bio">' + esc(p.bio) + "</p>" : "") +
            '<div class="inst-lists">' + block("연구 분야", p.research) + block("학력", p.education) + block("주요 경력", p.career) + block("저서·논문", p.books) + "</div>" +
            (contacts ? '<div class="contact">' + contacts + "</div>" : "") +
          "</div>" +
        "</div></div>");
    var img = $(".photo");
    if (img) {
      img.addEventListener("error", function () {
        img.remove();
        var fb = $(".photo-fallback");
        if (fb) fb.hidden = false;
      });
    }
  }

  /* ---------- 푸터 ---------- */
  function renderFooter() {
    var f = C.footer || {};
    fill("footer", '<div class="container"><strong>' + esc(f.org) + "</strong><span>" + esc(f.copyright) + "</span>" +
      '<a class="footer-admin" href="admin.html">관리자</a></div>');
  }

  /* ---------- 헤더·메뉴·스크롤 동작 ---------- */
  function initHeader() {
    var header = $(".site-header");
    var toTop = $(".to-top");
    var toggle = $(".menu-toggle");
    var nav = $("#site-nav");

    function onScroll() {
      var y = window.scrollY;
      header.classList.toggle("scrolled", y > 20);
      toTop.classList.toggle("show", y > 500);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    toTop.addEventListener("click", function () { window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" }); });

    function closeMenu() { nav.classList.remove("open"); toggle.setAttribute("aria-expanded", "false"); toggle.setAttribute("aria-label", "메뉴 열기"); }
    toggle.addEventListener("click", function () {
      var open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "메뉴 닫기" : "메뉴 열기");
    });
    nav.addEventListener("click", function (e) { if (e.target.closest("a, button")) closeMenu(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeMenu(); });
    document.addEventListener("click", function (e) { if (!header.contains(e.target)) closeMenu(); });

    // 현재 섹션 메뉴 강조 (메뉴 순서와 화면 순서가 달라도 동작)
    var links = $all("a[data-target]", nav);
    function setActive() {
      var line = window.innerHeight * 0.35, current = null, best = -Infinity;
      links.forEach(function (a) {
        var s = document.getElementById(a.getAttribute("data-target"));
        if (!s) return;
        var top = s.getBoundingClientRect().top;
        if (top <= line && top > best) { best = top; current = s.id; }
      });
      links.forEach(function (a) {
        var on = a.getAttribute("data-target") === current;
        a.classList.toggle("active", on);
        if (on) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
      });
    }
    window.addEventListener("scroll", setActive, { passive: true });
    setActive();
  }

  /* ---------- 스크롤 등장·카운트업 ---------- */
  function initReveal() {
    var els = $all(".reveal");
    var counters = $all("[data-count]");
    if (reduceMotion || !("IntersectionObserver" in window)) {
      els.forEach(function (el) { el.classList.add("visible"); });
      counters.forEach(function (el) { el.textContent = el.getAttribute("data-count"); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var t = en.target;
        t.classList.add("visible");
        setTimeout(function () { t.style.transitionDelay = ""; }, 1100); // hover 반응이 늦어지지 않게
        $all("[data-count]", t).forEach(animateCount);
        io.unobserve(t);
      });
    }, { threshold: 0.15, rootMargin: "0px 0px -40px 0px" });
    els.forEach(function (el, i) {
      el.style.transitionDelay = ((i % 4) * 0.08) + "s";
      io.observe(el);
    });
  }

  /* ---------- 과목 상세: 과목을 찾지 못했을 때 ---------- */
  function renderCourseMissing() {
    document.title = "교과목을 찾을 수 없습니다 | " + ((C.brand && C.brand.short) || "");
    var main = $("#main");
    if (main) main.innerHTML = '<section class="section"><div class="container"><div class="card cr-empty course-missing">' +
      '<h1 class="section-title">교과목을 찾을 수 없어요</h1>' +
      '<p class="muted">아직 공개되지 않았거나 주소가 잘못된 교과목입니다.</p>' +
      '<a class="btn btn-primary" href="index.html#courses">교수자 홈에서 교과목 보기 →</a></div></div></section>';
  }

  /* ---------- 실행 ---------- */
  var focused = null;
  function pickCourse() {
    if (PAGE !== "course") return;
    var id = null;
    try { id = new URLSearchParams(location.search).get("id"); } catch (e) {}
    focused = id ? ENI.focusCourse(id) : null;
  }

  function run(mode) {
    if (mode === "server" && ENI.serverStore) ENI.store = ENI.serverStore;
    document.documentElement.setAttribute("data-mode", mode);
    renderMeta(focused);
    renderFooter();
    if (ENI.auth) ENI.auth.init();

    if (PAGE === "home") {
      renderHomeHero();
      renderInstructor();
      renderStats(home().stats, null);
      renderHomeCourses();
      renderSteps();
      ENI.on("data", function (k) { if (k === "enroll") renderHomeCourses(), initRevealLater(); });
    } else if (!focused) {
      renderCourseMissing();
    } else {
      renderCourseHero(focused);
      renderAbout(focused);
      renderStats(C.stats, focused);
      renderStrengths(focused);
      renderGuide(focused);
      renderFaq(focused);
      // 과목 운영 모듈 (커리큘럼·신청·강의실·참여)
      if (ENI.courseView) ENI.courseView.init();
      if (ENI.enroll) ENI.enroll.init();
      if (ENI.classroom) ENI.classroom.init();
      if (ENI.engage) ENI.engage.init();
    }

    initHeader();
    initSlider();
    initFaq();
    initReveal();
  }
  function initRevealLater() { $all("#courses .reveal").forEach(function (el) { el.classList.add("visible"); }); }

  ENI.boot().then(function (mode) {
    pickCourse();
    if (mode === "server" && ENI.serverStore) return ENI.serverStore.init().then(function () { return mode; }, function () { return mode; });
    return mode;
  }).then(run);
})(window.ENI);
