"""과목 일정 계산 — js/core.js 의 schedule() 과 같은 규칙.

서버가 출석 가능 시간과 과제 마감을 직접 판단하기 위해 사용합니다.
시간대는 한국 표준시(KST, UTC+9)로 고정합니다.
"""
import os
import re
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]  # Python weekday() 순서

_offset = timedelta(0)


def set_clock(value):
    """SITE_CLOCK_NOW 로 서버의 '지금'을 옮깁니다(점검용). 시간은 계속 흐릅니다."""
    global _offset
    if value:
        fixed = parse_datetime(value)
        if fixed:
            _offset = fixed - datetime.now(KST)
    else:
        _offset = timedelta(0)


def now():
    return datetime.now(KST) + _offset


def parse_date(s):
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})", str(s or ""))
    return datetime(int(m[1]), int(m[2]), int(m[3]), tzinfo=KST) if m else None


def parse_datetime(s):
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?", str(s or ""))
    if not m:
        return None
    return datetime(int(m[1]), int(m[2]), int(m[3]), int(m[4] or 0), int(m[5] or 0), int(m[6] or 0), tzinfo=KST)


def with_time(day, hhmm):
    parts = str(hhmm or "00:00").split(":")
    h = int(parts[0]) if parts[0].isdigit() else 0
    mi = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 0
    return day.replace(hour=h, minute=mi, second=0, microsecond=0)


def schedule(course):
    start = parse_date(course.get("startDate")) or now().replace(hour=0, minute=0, second=0, microsecond=0)
    monday = start - timedelta(days=start.weekday())
    idx = sorted({DAY_KEYS.index(str(k).lower()) for k in course.get("classDays") or [] if str(k).lower() in DAY_KEYS})
    if not idx:
        idx = [start.weekday()]
    defs = {int(w.get("week")): w for w in course.get("curriculum") or [] if str(w.get("week", "")).isdigit()}
    n = max(1, int(course.get("weeks") or 15))
    cid = course["id"]
    weeks, sessions, assignments = [], [], []
    for w in range(1, n + 1):
        d = defs.get(w) or {"week": w, "title": f"{w}주차 수업"}
        t = d.get("time") or course.get("time") or {"start": "09:00", "end": "10:00"}
        loc = d.get("location") or course.get("location") or ""
        ws = []
        for di in idx:
            day = monday + timedelta(days=(w - 1) * 7 + di)
            if day < start:
                continue
            ws.append({
                "key": f"{cid}-w{w}-{day:%Y-%m-%d}",
                "week": w,
                "start": with_time(day, t.get("start")),
                "end": with_time(day, t.get("end")),
                "location": loc,
                "type": d.get("type") or "lecture",
            })
        a = d.get("assignment")
        if a:
            due = parse_datetime(a["due"]) if a.get("due") else None
            if not due:
                base = ws[0]["start"] if ws else monday + timedelta(days=(w - 1) * 7)
                after = 7 if a.get("dueAfterDays") in (None, "") else int(a.get("dueAfterDays"))
                due = with_time(base + timedelta(days=after), a.get("dueTime") or "23:59")
            assignments.append({
                "id": a.get("id") or f"{cid}-a{w}",
                "week": w,
                "title": a.get("title") or f"{w}주차 과제",
                "type": a.get("type") or "file",
                "due": due,
                "accept": a.get("accept") or "",
                "maxSizeMB": float(a.get("maxSizeMB") or 20),
                "minChars": int(a.get("minChars") or 0),
                "maxChars": int(a.get("maxChars") or 0),
                "desc": a.get("desc") or "",
                "rubric": a.get("rubric") or [],
                "checklist": [{"id": f"c{i}", "text": c.get("text", ""), "required": bool(c.get("required"))}
                              for i, c in enumerate(a.get("checklist") or [])],
            })
        weeks.append({"week": w, "title": d.get("title"), "sessions": ws})
        sessions.extend(ws)
    return {"weeks": weeks, "sessions": sessions, "assignments": assignments}


def find_session(course, key):
    for s in schedule(course)["sessions"]:
        if s["key"] == key:
            return s
    return None


def find_assignment(course, aid):
    for a in schedule(course)["assignments"]:
        if a["id"] == aid:
            return a
    return None


def attendance_window(course, session):
    cfg = course.get("attendance") or {}
    before = int(cfg.get("openBeforeMin", 10) if cfg.get("openBeforeMin") is not None else 10)
    after = int(cfg.get("closeAfterMin", 20) if cfg.get("closeAfterMin") is not None else 20)
    return session["start"] - timedelta(minutes=before), session["start"] + timedelta(minutes=after)


if os.environ.get("SITE_CLOCK_NOW"):
    set_clock(os.environ["SITE_CLOCK_NOW"])
