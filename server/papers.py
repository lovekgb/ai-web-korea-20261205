"""논문 검색 — OpenAlex 공개 API(키 불필요).

결과마다 서지사항(저자·연도·제목·게재처·DOI), 초록 또는 개요, 원문 링크를 돌려줍니다.
초록이 없으면 지어내지 않고, 메타데이터(주제·피인용 수)로 만든 '개요'임을 표시합니다.
"""
import json
import time
import urllib.parse
import urllib.request

API = "https://api.openalex.org/works"
UA = "ENI-Course-Platform/1.0"
_cache = {}


class PaperError(Exception):
    pass


def _abstract(inv):
    if not inv:
        return ""
    pos = []
    for word, idxs in inv.items():
        for i in idxs:
            pos.append((i, word))
    return " ".join(w for _, w in sorted(pos))


def search(q, limit=8):
    q = (q or "").strip()
    if len(q) < 2:
        raise PaperError("검색어를 2자 이상 입력하세요.")
    key = (q.lower(), limit)
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < 600:
        return hit[1]
    params = {
        "search": q,
        "per-page": str(limit),
        "select": "id,doi,display_name,publication_year,authorships,primary_location,abstract_inverted_index,open_access,cited_by_count,topics",
    }
    url = API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            data = json.loads(r.read().decode("utf-8"))
    except Exception as e:  # 네트워크 차단·시간 초과 등
        raise PaperError(f"논문 검색 서비스(OpenAlex)에 연결하지 못했습니다: {type(e).__name__}")
    out = []
    for w in data.get("results", []):
        loc = w.get("primary_location") or {}
        src = (loc.get("source") or {}).get("display_name") or ""
        doi = w.get("doi") or ""
        authors = [((a.get("author") or {}).get("display_name") or "") for a in (w.get("authorships") or [])]
        abstract = _abstract(w.get("abstract_inverted_index"))
        topics = [t.get("display_name") for t in (w.get("topics") or [])[:3] if t.get("display_name")]
        overview = ""
        if not abstract:
            parts = []
            if topics:
                parts.append("주제: " + ", ".join(topics))
            if src:
                parts.append("게재처: " + src)
            parts.append(f"피인용 {w.get('cited_by_count') or 0}회")
            overview = " · ".join(parts)
        link = doi or loc.get("landing_page_url") or (w.get("open_access") or {}).get("oa_url") or w.get("id")
        out.append({
            "id": (w.get("id") or "").rsplit("/", 1)[-1],
            "title": w.get("display_name") or "(제목 없음)",
            "authors": [a for a in authors if a][:6],
            "authorCount": len(authors),
            "year": w.get("publication_year"),
            "venue": src,
            "doi": doi.replace("https://doi.org/", "") if doi else "",
            "abstract": abstract[:2500],
            "overview": overview,
            "link": link,
            "oaUrl": (w.get("open_access") or {}).get("oa_url") or "",
            "citedBy": w.get("cited_by_count") or 0,
        })
    result = {"query": q, "source": "OpenAlex", "total": (data.get("meta") or {}).get("count", len(out)), "results": out}
    _cache[key] = (time.time(), result)
    return result
