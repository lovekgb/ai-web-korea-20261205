"""AI 처리 — Claude API(공식 anthropic SDK) 호출.

- API 키는 서버 환경변수 ANTHROPIC_API_KEY 에서만 읽습니다(브라우저로 보내지 않음).
- 키가 없거나 AI_MODE=mock 이면 '모의 AI'로 동작합니다. 모의 결과에는 항상 _mock: true 가 붙고
  화면에 "모의 AI(테스트용)"로 표시됩니다. 실제 분석이 아니므로 운영 전 반드시 키를 설정하세요.
"""
import json
import os
import re
from collections import Counter

MODEL = os.environ.get("AI_MODEL") or "claude-opus-5-5"


class AIError(Exception):
    pass


def mode():
    if os.environ.get("AI_MODE", "").lower() == "mock":
        return "mock"
    if not os.environ.get("ANTHROPIC_API_KEY"):
        return "mock"
    try:
        import anthropic  # noqa: F401
    except ImportError:
        return "mock"
    return "claude"


def model_label():
    return MODEL if mode() == "claude" else "모의 AI(테스트용)"


_client = None


def _call_json(system, user, schema, effort="medium"):
    """Claude 에 JSON 스키마로 고정된 답을 요청합니다."""
    global _client
    import anthropic
    if _client is None:
        _client = anthropic.Anthropic()  # ANTHROPIC_API_KEY 를 환경변수에서 읽음
    try:
        resp = _client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",  # 안전 분류기가 거절하면 서버가 대체 모델로 다시 시도
            system=system,
            messages=[{"role": "user", "content": user}],
            output_config={"effort": effort, "format": {"type": "json_schema", "schema": schema}},
        )
    except anthropic.BadRequestError as e:
        raise AIError(f"AI 요청 형식 오류: {e.message}")
    except anthropic.AuthenticationError:
        raise AIError("AI API 키가 올바르지 않습니다. 서버 설정을 확인하세요.")
    except anthropic.PermissionDeniedError:
        raise AIError("AI API 키에 권한이 없습니다.")
    except anthropic.RateLimitError:
        raise AIError("AI 요청이 많아 잠시 후 다시 시도해 주세요.")
    except anthropic.APIStatusError as e:
        raise AIError(f"AI 서버 오류({e.status_code}). 잠시 후 다시 시도해 주세요.")
    except anthropic.APIConnectionError:
        raise AIError("AI 서버에 연결하지 못했습니다.")
    if resp.stop_reason == "refusal":
        raise AIError("AI가 이 요청을 처리하지 않았습니다(안전 정책).")
    if resp.stop_reason == "max_tokens":
        raise AIError("AI 응답이 너무 길어 중간에 끊겼습니다.")
    text = next((b.text for b in resp.content if getattr(b, "type", "") == "text"), "")
    try:
        return json.loads(text)
    except ValueError:
        raise AIError("AI 응답을 해석하지 못했습니다.")


def _obj(props, required=None):
    return {"type": "object", "properties": props, "required": required or list(props), "additionalProperties": False}


S = {"type": "string"}
SA = {"type": "array", "items": {"type": "string"}}
I = {"type": "integer"}

SYSTEM = (
    "당신은 고려대학교 에너지신산업 혁신융합대학 강의의 학습 지원 도우미입니다. "
    "주어진 자료 안에서만 판단하고, 자료에 없는 사실은 지어내지 마세요. "
    "학생 글을 평가할 때는 근거가 된 문장이나 게시글 번호를 밝히고, 한국어로 간결하게 답하세요. "
    "당신의 결과는 교수자가 검토·수정한 뒤 학생에게 공개됩니다."
)


# ---------------------------------------------------------------- 주제 분류
def classify(topics, title, body):
    topics = [t for t in topics if t] or ["기타"]
    if mode() == "mock":
        text = f"{title} {body}"
        best = max(topics, key=lambda t: sum(text.count(w) for w in re.split(r"[\s·/]+", t) if len(w) >= 2))
        hit = any(w in text for w in re.split(r"[\s·/]+", best) if len(w) >= 2)
        return {"topic": best if hit else topics[-1], "reason": "제목·본문의 키워드 일치(모의)", "_mock": True}
    schema = _obj({"topic": {"type": "string", "enum": topics}, "reason": S})
    user = f"토론 주제 목록: {', '.join(topics)}\n\n게시글 제목: {title}\n게시글 본문:\n{body}\n\n가장 알맞은 주제 하나를 고르고 이유를 한 문장으로 적으세요."
    return _call_json(SYSTEM, user, schema, effort="low")


# ---------------------------------------------------------------- 쟁점 요약
def summarize_issues(posts):
    if mode() == "mock":
        by_topic = Counter(p.get("topic") or "미분류" for p in posts)
        issues = []
        for topic, n in by_topic.most_common(4):
            ids = [p["id"] for p in posts if (p.get("topic") or "미분류") == topic]
            issues.append({"title": topic, "summary": f"'{topic}' 관련 글 {n}개가 올라왔습니다(모의 요약).",
                           "positions": [], "post_ids": ids[:10]})
        return {"overall": f"게시글 {len(posts)}개를 주제별로 묶은 모의 요약입니다.", "issues": issues, "_mock": True}
    schema = _obj({"overall": S, "issues": {"type": "array", "items": _obj({
        "title": S, "summary": S, "positions": SA, "post_ids": {"type": "array", "items": I}})}})
    listing = "\n\n".join(f"[#{p['id']}] ({p.get('topic') or '미분류'}) {p.get('title') or '(댓글)'}\n{p['body']}" for p in posts)
    user = ("아래 토론 게시글에서 핵심 쟁점을 3~5개로 정리하세요. 각 쟁점에는 대립하거나 서로 다른 입장(positions)과 "
            "근거가 된 게시글 번호(post_ids)를 넣으세요.\n\n" + listing)
    return _call_json(SYSTEM, user, schema)


# ---------------------------------------------------------------- 평가 기준에 따른 참여 분석
def evaluate_participation(rubric, student_name, posts):
    rubric = rubric or [{"criterion": "참여도", "description": "토론에 꾸준히 참여했는가", "weight": 1}]
    if mode() == "mock":
        n = len(posts)
        chars = sum(len(p["body"]) for p in posts)
        score = min(5, n + chars // 400)
        return {
            "scores": [{"criterion": r["criterion"], "score": score, "rationale": f"글 {n}개, {chars}자 기준 모의 점수"} for r in rubric],
            "overall_comment": f"{student_name} 학생은 게시글 {n}개를 작성했습니다(모의 분석).",
            "_mock": True,
        }
    schema = _obj({"scores": {"type": "array", "items": _obj({"criterion": S, "score": I, "rationale": S})}, "overall_comment": S})
    crit = "\n".join(f"- {r['criterion']} (가중치 {r.get('weight', 1)}): {r.get('description', '')}" for r in rubric)
    listing = "\n\n".join(f"[#{p['id']}] {p.get('title') or '(댓글)'}\n{p['body']}" for p in posts) or "(작성한 글 없음)"
    user = (f"평가 기준(각 0~5점):\n{crit}\n\n학생: {student_name}\n이 학생이 쓴 토론 글:\n{listing}\n\n"
            "기준마다 점수와 근거(게시글 번호 포함)를 적고, 전체 의견을 2~3문장으로 쓰세요.")
    return _call_json(SYSTEM, user, schema)


# ---------------------------------------------------------------- 글쓰기 피드백
def writing_feedback(assignment, text):
    rubric = assignment.get("rubric") or [
        {"criterion": "논지의 명확성", "description": "주장이 분명한가"},
        {"criterion": "근거와 자료", "description": "근거와 출처가 충분한가"},
        {"criterion": "구성과 표현", "description": "흐름이 자연스럽고 문장이 정확한가"},
    ]
    if mode() == "mock":
        paras = [p for p in text.split("\n") if p.strip()]
        return {
            "summary": f"{len(text)}자, 문단 {len(paras)}개 분량의 글입니다(모의 피드백).",
            "strengths": ["과제 주제에 맞춰 글을 완성했습니다."],
            "improvements": ["주장마다 근거 자료의 출처를 밝혀 보세요."],
            "rubric_scores": [{"criterion": r["criterion"], "score": 3, "comment": "모의 점수"} for r in rubric],
            "_mock": True,
        }
    schema = _obj({"summary": S, "strengths": SA, "improvements": SA,
                   "rubric_scores": {"type": "array", "items": _obj({"criterion": S, "score": I, "comment": S})}})
    crit = "\n".join(f"- {r['criterion']}: {r.get('description', '')}" for r in rubric)
    user = (f"과제: {assignment.get('title')}\n과제 설명: {assignment.get('desc')}\n평가 기준(각 0~5점):\n{crit}\n\n"
            f"학생 글:\n{text}\n\n잘한 점, 고칠 점(구체적인 문장을 짚어서), 기준별 점수와 의견을 쓰세요.")
    return _call_json(SYSTEM, user, schema)


# ---------------------------------------------------------------- 논문 인사이트
def paper_insight(query, papers):
    if mode() == "mock":
        years = [p["year"] for p in papers if p.get("year")]
        return {
            "insights": [{"point": f"검색된 {len(papers)}편 중 초록이 있는 논문은 {sum(1 for p in papers if p.get('abstract'))}편입니다(모의).",
                          "paper_ids": [p["id"] for p in papers[:2]]}],
            "gaps": ["모의 AI는 내용을 분석하지 않습니다. API 키를 설정하면 실제 분석이 나옵니다."],
            "keywords": [query],
            "period": f"{min(years)}–{max(years)}" if years else "",
            "_mock": True,
        }
    schema = _obj({"insights": {"type": "array", "items": _obj({"point": S, "paper_ids": SA})},
                   "gaps": SA, "keywords": SA, "period": S})
    listing = "\n\n".join(
        f"[{p['id']}] {p['title']} ({p.get('year') or '연도 미상'}, {p.get('venue') or '게재처 미상'})\n"
        f"{'초록: ' + p['abstract'] if p.get('abstract') else '초록 없음 — 메타데이터만 있음'}" for p in papers)
    user = (f"검색어: {query}\n아래 논문들만 근거로, 이 주제의 연구 흐름에 대한 인사이트 3~5개(각각 근거 논문 id 포함), "
            f"아직 덜 다뤄진 부분(gaps), 더 찾아볼 검색어(keywords), 다룬 기간(period)을 정리하세요. "
            f"초록이 없는 논문은 제목·게재처로만 판단했다고 밝히세요.\n\n{listing}")
    return _call_json(SYSTEM, user, schema)
