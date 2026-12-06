/* =========================================================
 * AI 학습 지원 (과목별로 켜고 끔 · 서버 모드 전용)
 *  - 토론 게시판: 주제 자동 분류, 쟁점 요약, 평가 기준에 따른 내 참여 분석
 *  - 논문 검색: 서지사항·초록(또는 개요)·원문 링크 + AI 인사이트
 *  - 모든 AI 결과에 '분석에 사용한 자료 범위'와 교수자 검토 상태를 표시
 * AI 호출은 서버에서만 합니다(API 키는 브라우저에 오지 않음).
 * ========================================================= */
(function (ENI) {
  "use strict";
  var esc = ENI.esc, list = ENI.list;

  var KIND = { classify: "주제 분류", board_summary: "쟁점 요약", board_eval: "참여 분석", writing_feedback: "글쓰기 피드백", paper_insight: "논문 인사이트" };

  function fmtWhen(iso) { var d = iso ? new Date(iso) : null; return d && !isNaN(d) ? ENI.fmtShort(d) + " " + ENI.fmtTime(d) : ""; }

  /* ---------- 공통 표시: 자료 범위·검토 상태 ---------- */
  function scopeHtml(v) {
    var s = v.scope || {}, rows = [];
    if (s.source) rows.push(["출처", s.source]);
    if (s.student) rows.push(["대상 학생", s.student]);
    if (s.count != null) {
      var extra = s.topLevel != null ? " (원글 " + s.topLevel + " · 댓글 " + s.replies + ")" : s.withAbstract != null ? " (초록 있음 " + s.withAbstract + " · 메타데이터만 " + s.metadataOnly + ")" : "";
      rows.push(["자료 수", s.count + "건" + extra]);
    }
    if (s.chars != null) rows.push(["분량", s.chars + "자"]);
    if (s.from || s.to) rows.push(["기간", (s.from || "?") + " ~ " + (s.to || "?")]);
    if (s.fields) rows.push(["사용한 항목", s.fields]);
    if (list(s.criteria).length) rows.push(["평가 기준", list(s.criteria).join(", ")]);
    if (s.limit) rows.push(["범위 제한", s.limit]);
    var items = list(s.items);
    var itemsHtml = items.length ? '<details class="scope-items"><summary>대상 자료 ' + items.length + "건 보기</summary><ul>" +
      items.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></details>" : "";
    return '<div class="ai-scope"><p class="scope-k">📚 분석에 사용한 자료 범위</p><dl>' +
      rows.map(function (r) { return "<div><dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("") + "</dl>" + itemsHtml +
      '<p class="scope-model">AI 모델: ' + esc(v.model) + " · 생성 " + esc(fmtWhen(v.createdAt)) + "</p></div>";
  }
  function statusHtml(v) {
    var mock = v.output && v.output._mock ? '<span class="ai-tag mock">모의 AI(테스트용) · 실제 분석 아님</span>' : "";
    var st = v.status === "published" && v.reviewedAt
      ? '<span class="ai-tag ok">교수자 검토 완료 · ' + esc(fmtWhen(v.reviewedAt)) + "</span>"
      : v.status === "published"
        ? '<span class="ai-tag draft">AI 자동 생성 · 교수자 검토 전(교수자가 검토·수정할 수 있음)</span>'
        : '<span class="ai-tag draft">교수자 검토 전 AI 초안</span>';
    return '<div class="ai-tags">' + st + mock + "</div>";
  }
  function feedbackHtml(v) {
    var o = v.output || {};
    return '<div class="ai-box"><p class="ai-k">🤖 AI 글쓰기 피드백</p>' + statusHtml(v) +
      (o.summary ? '<p class="ai-summary">' + esc(o.summary) + "</p>" : "") +
      (list(o.strengths).length ? "<h5>잘한 점</h5><ul>" + list(o.strengths).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
      (list(o.improvements).length ? "<h5>고쳐 볼 점</h5><ul>" + list(o.improvements).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
      (list(o.rubric_scores).length ? '<h5>평가 기준별</h5><table class="ai-table"><thead><tr><th>기준</th><th>점수(5)</th><th>의견</th></tr></thead><tbody>' +
        list(o.rubric_scores).map(function (r) { return "<tr><td>" + esc(r.criterion) + "</td><td>" + esc(r.score) + "</td><td>" + esc(r.comment) + "</td></tr>"; }).join("") + "</tbody></table>" : "") +
      scopeHtml(v) + "</div>";
  }
  function evalHtml(v) {
    var o = v.output || {};
    return '<div class="ai-box"><p class="ai-k">📊 평가 기준에 따른 내 토론 참여 분석</p>' + statusHtml(v) +
      (list(o.scores).length ? '<table class="ai-table"><thead><tr><th>기준</th><th>점수(5)</th><th>근거</th></tr></thead><tbody>' +
        list(o.scores).map(function (r) { return "<tr><td>" + esc(r.criterion) + "</td><td>" + esc(r.score) + "</td><td>" + esc(r.rationale) + "</td></tr>"; }).join("") + "</tbody></table>" : "") +
      (o.overall_comment ? '<p class="ai-summary">' + esc(o.overall_comment) + "</p>" : "") + scopeHtml(v) + "</div>";
  }

  /* ---------- 상태 ---------- */
  var st = { cid: null, board: null, loading: false, filter: "all", title: "", body: "", topic: "", reply: {}, replyOpen: null, summarizing: false,
             q: "", papers: null, searching: false, picked: {}, insight: null, insighting: false, perr: "" };
  var mountEl = null, mountTab = null;

  function resetFor(cid) {
    if (st.cid === cid) return;
    st.cid = cid; st.board = null; st.filter = "all"; st.reply = {}; st.replyOpen = null;
    st.papers = null; st.picked = {}; st.insight = null; st.perr = "";
  }
  function loadBoard() {
    var cid = st.cid;
    st.loading = true;
    return ENI.api("GET", "/api/course/" + cid + "/board").then(function (d) {
      if (st.cid !== cid) return;
      st.board = d; st.loading = false; draw();
    }).catch(function (e) { st.loading = false; st.board = { error: e.message }; draw(); });
  }

  /* ---------- 토론 게시판 ---------- */
  function postHtml(p, replies, topics) {
    var open = st.replyOpen === p.id;
    return '<li class="post"><div class="post-head">' +
      (p.topic ? '<span class="topic-tag">' + esc(p.topic) + "</span>" : '<span class="topic-tag none">분류 중</span>') +
      '<h5>' + esc(p.title) + "</h5></div>" +
      '<p class="post-body">' + esc(p.body) + "</p>" +
      '<p class="post-meta">#' + p.id + " · " + esc(p.author) + (p.mine ? " (나)" : "") + " · " + esc(fmtWhen(p.createdAt)) + "</p>" +
      (replies.length ? '<ul class="replies">' + replies.map(function (r) {
        return '<li><p class="post-body">' + esc(r.body) + '</p><p class="post-meta">#' + r.id + " · " + esc(r.author) + (r.mine ? " (나)" : "") + " · " + esc(fmtWhen(r.createdAt)) + "</p></li>";
      }).join("") + "</ul>" : "") +
      (open ? '<div class="reply-form"><textarea rows="3" data-reply-text="' + p.id + '" placeholder="댓글을 쓰세요">' + esc(st.reply[p.id] || "") + "</textarea>" +
        '<div class="row-end"><button type="button" class="btn btn-outline btn-sm" data-reply-cancel>취소</button><button type="button" class="btn btn-primary btn-sm" data-reply-send="' + p.id + '">댓글 등록</button></div></div>'
        : '<button type="button" class="link-btn" data-reply-open="' + p.id + '">💬 댓글 ' + (replies.length ? replies.length + "개 · " : "") + "쓰기</button>") +
      "</li>";
  }
  function boardHtml(c) {
    var b = st.board;
    if (!b || st.loading && !b.posts) return '<p class="muted">게시판을 불러오는 중…</p>';
    if (b.error) return '<p class="form-error">' + esc(b.error) + "</p>";
    var posts = list(b.posts), topics = list(b.topics);
    var tops = posts.filter(function (p) { return p.parentId == null; }).reverse();
    var counts = {}; tops.forEach(function (p) { var k = p.topic || "미분류"; counts[k] = (counts[k] || 0) + 1; });
    var shown = tops.filter(function (p) { return st.filter === "all" || (p.topic || "미분류") === st.filter; });
    var chips = [["all", "전체 " + tops.length]].concat(topics.map(function (t) { return [t, t + " " + (counts[t] || 0)]; }));
    if (counts["미분류"]) chips.push(["미분류", "미분류 " + counts["미분류"]]);
    var summary = b.summary;
    var ev = ENI.store.evaluation(c.id);
    return '<div class="board">' +
      '<div class="board-side">' +
        '<div class="ai-box"><p class="ai-k">🧭 AI 쟁점 요약</p>' +
          (summary ? statusHtml(summary) + '<p class="ai-summary">' + esc(summary.output.overall) + "</p>" +
            '<ol class="issues">' + list(summary.output.issues).map(function (i) {
              return "<li><strong>" + esc(i.title) + "</strong><p>" + esc(i.summary) + "</p>" +
                (list(i.positions).length ? '<ul class="positions">' + list(i.positions).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
                (list(i.post_ids).length ? '<p class="post-meta">근거 글: ' + list(i.post_ids).map(function (n) { return "#" + esc(n); }).join(" ") + "</p>" : "") + "</li>";
            }).join("") + "</ol>" + scopeHtml(summary)
            : '<p class="muted">아직 요약이 없어요. 글이 2개 이상이면 AI로 핵심 쟁점을 정리할 수 있어요.</p>') +
          '<button type="button" class="btn btn-outline btn-sm btn-block" data-summarize' + (st.summarizing ? " disabled" : "") + ">" + (st.summarizing ? "요약하는 중…" : summary ? "최신 글까지 다시 요약" : "AI로 쟁점 요약하기") + "</button>" +
          '<p class="muted small">요약은 교수자가 검토·수정할 수 있어요.</p></div>' +
        (ev ? evalHtml(ev) : '<div class="ai-box"><p class="ai-k">📊 내 참여 분석</p><p class="muted">교수자가 평가 기준에 따라 AI 분석을 실행하고 검토를 마치면 여기에 표시돼요.</p></div>') +
      "</div>" +
      '<div class="board-main">' +
        '<form class="post-form card-lite" data-post-form><h4>새 글 쓰기</h4>' +
          '<input type="text" data-post-title maxlength="120" placeholder="제목" value="' + esc(st.title) + '" />' +
          '<textarea rows="4" data-post-body placeholder="의견·질문·자료를 공유하세요">' + esc(st.body) + "</textarea>" +
          '<div class="row-end"><select data-post-topic aria-label="주제"><option value="">🤖 주제는 AI가 자동 분류</option>' +
            topics.map(function (t) { return '<option value="' + esc(t) + '"' + (st.topic === t ? " selected" : "") + ">" + esc(t) + "</option>"; }).join("") + "</select>" +
          '<button type="submit" class="btn btn-primary btn-sm">등록</button></div></form>' +
        '<div class="chips" role="tablist" aria-label="주제별 보기">' + chips.map(function (ch) {
          return '<button type="button" class="chip' + (st.filter === ch[0] ? " active" : "") + '" data-topic-filter="' + esc(ch[0]) + '">' + esc(ch[1]) + "</button>";
        }).join("") + "</div>" +
        (shown.length ? '<ul class="post-list">' + shown.map(function (p) {
          return postHtml(p, posts.filter(function (r) { return r.parentId === p.id; }), topics);
        }).join("") + "</ul>" : '<p class="empty-msg">아직 글이 없어요. 첫 글을 남겨 보세요!</p>') +
      "</div></div>";
  }

  /* ---------- 논문 검색 ---------- */
  function paperHtml(p) {
    var on = !!st.picked[p.id];
    var authors = list(p.authors).join(", ") + (p.authorCount > list(p.authors).length ? " 외 " + (p.authorCount - list(p.authors).length) + "명" : "");
    return '<li class="paper"><label class="paper-pick"><input type="checkbox" data-pick="' + esc(p.id) + '"' + (on ? " checked" : "") + ' /> 분석에 포함</label>' +
      '<h5><a href="' + esc(p.link) + '" target="_blank" rel="noopener noreferrer">' + esc(p.title) + " ↗</a></h5>" +
      '<p class="biblio">' + esc(authors || "저자 정보 없음") + " (" + esc(p.year || "연도 미상") + "). " + (p.venue ? "<em>" + esc(p.venue) + "</em>. " : "") +
        (p.doi ? 'DOI: <a href="https://doi.org/' + esc(p.doi) + '" target="_blank" rel="noopener noreferrer">' + esc(p.doi) + "</a>" : "") +
        ' · 피인용 ' + esc(p.citedBy) + "회</p>" +
      (p.abstract ? '<details class="abstract"><summary>초록</summary><p>' + esc(p.abstract) + "</p></details>"
                  : '<p class="overview"><span class="ai-tag">초록 미제공 · 개요</span> ' + esc(p.overview) + "</p>") +
      '<p class="links"><a href="' + esc(p.link) + '" target="_blank" rel="noopener noreferrer">원문 보기</a>' +
        (p.oaUrl && p.oaUrl !== p.link ? ' · <a href="' + esc(p.oaUrl) + '" target="_blank" rel="noopener noreferrer">무료 전문(오픈 액세스)</a>' : "") + "</p></li>";
  }
  function studyHtml() {
    var res = st.papers, picked = Object.keys(st.picked).filter(function (k) { return st.picked[k]; });
    var titleOf = {}; if (res) list(res.results).forEach(function (p) { titleOf[p.id] = p.title; });
    var ins = st.insight;
    return '<div class="study">' +
      '<form class="paper-search" data-paper-form><label for="pq" class="sr-only">논문 검색어</label>' +
        '<input id="pq" type="search" data-paper-q placeholder="예: 그린수소 수전해 효율, ESS 화재 안전" value="' + esc(st.q) + '" />' +
        '<button type="submit" class="btn btn-primary btn-sm"' + (st.searching ? " disabled" : "") + ">" + (st.searching ? "검색 중…" : "논문 검색") + "</button></form>" +
      '<p class="muted small">검색: OpenAlex 공개 학술 데이터베이스 · 영어 검색어가 결과가 더 많아요.</p>' +
      (st.perr ? '<p class="form-error">' + esc(st.perr) + "</p>" : "") +
      (res ? '<div class="paper-head"><p><strong>' + esc(res.query) + "</strong> 검색 결과 " + esc(res.total) + "건 중 상위 " + list(res.results).length + "건</p>" +
        '<button type="button" class="btn btn-outline btn-sm" data-insight' + (st.insighting || !list(res.results).length ? " disabled" : "") + ">" +
        (st.insighting ? "분석 중…" : "🤖 " + (picked.length ? "선택한 " + picked.length + "편" : "상위 결과") + "로 AI 인사이트") + "</button></div>" : "") +
      (ins ? '<div class="ai-box"><p class="ai-k">💡 AI 인사이트</p>' + statusHtml(ins) +
        '<ol class="issues">' + list(ins.output.insights).map(function (i) {
          return "<li><p>" + esc(i.point) + '</p><p class="post-meta">근거: ' + list(i.paper_ids).map(function (id) { return esc(titleOf[id] || id); }).join(" / ") + "</p></li>";
        }).join("") + "</ol>" +
        (list(ins.output.gaps).length ? "<h5>더 연구가 필요한 부분</h5><ul>" + list(ins.output.gaps).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
        (list(ins.output.keywords).length ? '<p class="post-meta">더 찾아볼 검색어: ' + list(ins.output.keywords).map(esc).join(", ") + "</p>" : "") +
        scopeHtml(ins) + "</div>" : "") +
      (res ? (list(res.results).length ? '<ul class="paper-list">' + list(res.results).map(paperHtml).join("") + "</ul>" : '<p class="empty-msg">검색 결과가 없어요. 다른 검색어를 써 보세요.</p>') : "") +
      "</div>";
  }

  /* ---------- 그리기·이벤트 ---------- */
  function draw() {
    if (!mountEl || !document.body.contains(mountEl)) return;
    var c = ENI.getCourse(st.cid);
    // 다시 그려도 입력 중인 칸의 포커스·커서를 유지
    var a = document.activeElement, keep = null;
    if (a && mountEl.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName)) {
      var attr = ["data-post-title", "data-post-body", "data-reply-text", "data-paper-q"].filter(function (k) { return a.hasAttribute(k); })[0];
      if (attr) keep = { sel: "[" + attr + (a.getAttribute(attr) ? '="' + a.getAttribute(attr) + '"' : "") + "]", s: a.selectionStart, e: a.selectionEnd };
    }
    mountEl.innerHTML = mountTab === "board" ? boardHtml(c) : studyHtml();
    if (keep) { var n = mountEl.querySelector(keep.sel); if (n) { n.focus(); try { n.setSelectionRange(keep.s, keep.e); } catch (err) {} } }
  }
  function mount(el, c, tab) {
    resetFor(c.id);
    mountEl = el; mountTab = tab;
    if (!el.__bound) bind(el);
    draw();
    if (tab === "board" && !st.board && !st.loading) loadBoard();
  }
  function bind(el) {
    el.__bound = true;
    el.addEventListener("input", function (e) {
      var t = e.target;
      if (t.hasAttribute("data-post-title")) st.title = t.value;
      else if (t.hasAttribute("data-post-body")) st.body = t.value;
      else if (t.hasAttribute("data-reply-text")) st.reply[t.getAttribute("data-reply-text")] = t.value;
      else if (t.hasAttribute("data-paper-q")) st.q = t.value;
    });
    el.addEventListener("change", function (e) {
      var t = e.target;
      if (t.hasAttribute("data-post-topic")) st.topic = t.value;
      if (t.hasAttribute("data-pick")) { st.picked[t.getAttribute("data-pick")] = t.checked; draw(); }
    });
    el.addEventListener("submit", function (e) {
      e.preventDefault();
      var cid = st.cid;
      if (e.target.hasAttribute("data-post-form")) {
        if (!st.title.trim() || st.body.trim().length < 2) { ENI.toast("제목과 내용을 입력하세요."); return; }
        var chosen = st.topic;
        ENI.api("POST", "/api/course/" + cid + "/board", { title: st.title, body: st.body, topic: st.topic }).then(function () {
          st.title = ""; st.body = ""; st.topic = "";
          ENI.toast(chosen ? "글을 올렸어요" : "글을 올렸어요. 주제는 AI가 곧 분류해요 🤖", "ok");
          loadBoard();
        }).catch(function (err) { ENI.toast(err.message); });
      } else if (e.target.hasAttribute("data-paper-form")) {
        if (st.q.trim().length < 2) { ENI.toast("검색어를 2자 이상 입력하세요."); return; }
        st.searching = true; st.perr = ""; st.insight = null; st.picked = {}; draw();
        ENI.api("GET", "/api/course/" + cid + "/papers?q=" + encodeURIComponent(st.q.trim())).then(function (d) {
          st.papers = d; st.searching = false; draw();
        }).catch(function (err) { st.searching = false; st.perr = err.message; draw(); });
      }
    });
    el.addEventListener("click", function (e) {
      var t = e.target.closest("button"); if (!t) return;
      var cid = st.cid;
      if (t.hasAttribute("data-topic-filter")) { st.filter = t.getAttribute("data-topic-filter"); draw(); }
      else if (t.hasAttribute("data-reply-open")) { st.replyOpen = Number(t.getAttribute("data-reply-open")); draw(); var ta = el.querySelector("[data-reply-text]"); if (ta) ta.focus(); }
      else if (t.hasAttribute("data-reply-cancel")) { st.replyOpen = null; draw(); }
      else if (t.hasAttribute("data-reply-send")) {
        var pid = Number(t.getAttribute("data-reply-send")), body = (st.reply[pid] || "").trim();
        if (body.length < 2) { ENI.toast("댓글 내용을 입력하세요."); return; }
        ENI.api("POST", "/api/course/" + cid + "/board", { body: body, parentId: pid }).then(function () {
          st.reply[pid] = ""; st.replyOpen = null; loadBoard();
        }).catch(function (err) { ENI.toast(err.message); });
      } else if (t.hasAttribute("data-summarize")) {
        st.summarizing = true; draw();
        ENI.api("POST", "/api/course/" + cid + "/board/summary", {}).then(function (d) {
          st.summarizing = false;
          if (d.reused) ENI.toast("새 글이 없어 기존 요약을 보여 줘요");
          if (st.board) st.board.summary = d.summary;
          draw();
        }).catch(function (err) { st.summarizing = false; draw(); ENI.toast(err.message); });
      } else if (t.hasAttribute("data-insight")) {
        var ids = Object.keys(st.picked).filter(function (k) { return st.picked[k]; });
        st.insighting = true; draw();
        ENI.api("POST", "/api/course/" + cid + "/papers/insight", { q: st.papers.query, ids: ids }).then(function (d) {
          st.insighting = false; st.insight = d.insight; draw();
        }).catch(function (err) { st.insighting = false; draw(); ENI.toast(err.message); });
      }
    });
  }

  // 실시간: 다른 학생의 글·AI 분류 결과가 오면 게시판을 다시 받음(입력 중인 내용은 유지)
  ENI.on("live", function (ev) {
    if (ev.course === st.cid && mountTab === "board" && mountEl && document.body.contains(mountEl)) loadBoard();
    else if (ev.course === st.cid) st.board = null;
  });
  ENI.on("auth", function () { st.cid = null; st.board = null; });

  ENI.aiui = { mount: mount, feedbackHtml: feedbackHtml, evalHtml: evalHtml, scopeHtml: scopeHtml, statusHtml: statusHtml, KIND: KIND };
})(window.ENI);
