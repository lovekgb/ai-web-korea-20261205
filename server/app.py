"""에너지신산업개론 강의 운영 서버.

실행:  python server/app.py            (기본 http://127.0.0.1:8000)
관리자: python server/app.py create-admin

- 인증: 비밀번호 해시(PBKDF2) + HttpOnly 세션 쿠키
- 권한: 모든 요청을 서버에서 확인(관리자 / 승인된 수강생 / 공개)
- 실시간: Server-Sent Events(/api/events/<과목>) — 투표 결과·게시판·공지 변경 알림
- 파일: server/data/uploads 아래 저장, 본인·관리자만 내려받기
- AI: Claude API(키는 서버 환경변수에만), 논문 검색: OpenAlex
"""
import hashlib
import hmac
import json
import mimetypes
import os
import queue
import re
import secrets
import sys
import threading
import time
import urllib.parse
import uuid
from datetime import datetime, timedelta
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def load_env():
    """server/.env 를 읽어 환경변수로 등록(이미 있는 값은 유지)."""
    path = os.path.join(HERE, ".env")
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env()
sys.path.insert(0, HERE)
import ai  # noqa: E402
import db  # noqa: E402
import papers  # noqa: E402
import schedule  # noqa: E402
import xlsx  # noqa: E402

schedule.set_clock(os.environ.get("SITE_CLOCK_NOW"))

SESSION_DAYS = 14
COOKIE = "eni_session"
MAX_JSON = 1_000_000
MAX_FILE = 50 * 1024 * 1024
MAX_SLOTS = 4  # 교수자 홈에 올릴 수 있는 교과목 수
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,29}$")
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


class HTTPError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def iso(dt):
    return dt.isoformat(timespec="seconds")


def now_iso():
    return iso(schedule.now())


# ================================================================ 인증
def hash_pw(pw):
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, 200_000)
    return f"pbkdf2$200000${salt.hex()}${dk.hex()}"


def check_pw(pw, stored):
    try:
        _, it, salt, dk = stored.split("$")
        test = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), int(it))
        return hmac.compare_digest(test.hex(), dk)
    except (ValueError, AttributeError):
        return False


def tok_hash(t):
    return hashlib.sha256(t.encode()).hexdigest()


def new_session(uid):
    token = secrets.token_urlsafe(32)
    exp = datetime.utcnow() + timedelta(days=SESSION_DAYS)
    db.execute("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?,?,?)", (tok_hash(token), uid, exp.isoformat()))
    return token


def user_by_token(token):
    if not token:
        return None
    row = db.one("SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?", (tok_hash(token),))
    if not row or row["expires_at"] < datetime.utcnow().isoformat():
        return None
    if row.get("status", "approved") != "approved":  # 승인 전(또는 승인 취소된) 회원은 로그인 상태로 보지 않음
        return None
    return row


def public_user(u):
    if not u:
        return None
    return {"id": u["id"], "name": u["name"], "email": u["email"], "studentNo": u["student_no"], "role": u["role"],
            "university": u.get("university") or "", "dept": u.get("dept") or "", "phone": u.get("phone") or "",
            "status": u.get("status") or "approved"}


_fails = {}


def rate_limit(key, limit=8, window=600, message="로그인 시도가 너무 많습니다. 10분 뒤 다시 시도하세요."):
    t = time.time()
    arr = [x for x in _fails.get(key, []) if t - x < window]
    _fails[key] = arr
    if len(arr) >= limit:
        raise HTTPError(429, message)


def note_fail(key):
    _fails.setdefault(key, []).append(time.time())


# ================================================================ 실시간(SSE)
class Broker:
    def __init__(self):
        self.subs = {}
        self.lock = threading.Lock()

    def subscribe(self, ch):
        q = queue.Queue(maxsize=200)
        with self.lock:
            self.subs.setdefault(ch, set()).add(q)
        return q

    def unsubscribe(self, ch, q):
        with self.lock:
            self.subs.get(ch, set()).discard(q)

    def publish(self, ch, event):
        with self.lock:
            targets = list(self.subs.get(ch, ()))
        for q in targets:
            try:
                q.put_nowait(event)
            except queue.Full:
                pass


broker = Broker()


def ping(cid, kind, admin=True, **extra):
    """민감한 내용 없이 '바뀌었다'는 신호만 보냅니다. 내용은 권한 확인을 거친 API로 다시 받습니다."""
    ev = {"type": kind, "course": cid, **extra}
    broker.publish(f"course:{cid}", ev)
    if admin:
        broker.publish("admin", ev)


# ================================================================ 과목·권한
def site_content():
    row = db.one("SELECT content FROM site WHERE id = 1")
    return db.loads(row["content"], None) if row else None


def course_row(cid):
    row = db.one("SELECT * FROM courses WHERE id = ?", (cid,))
    if not row:
        raise HTTPError(404, "과목을 찾을 수 없습니다.")
    row["cfg"] = db.loads(row["config"], {})
    row["cfg"]["id"] = row["id"]
    return row


def published_course(cid):
    row = course_row(cid)
    if row["status"] != "published":
        raise HTTPError(404, "공개되지 않은 과목입니다.")
    return row["cfg"]


def enrollment(cid, uid):
    return db.one("SELECT * FROM enrollments WHERE course_id = ? AND user_id = ?", (cid, uid))


def require_member(user, cid):
    """관리자이거나 이 과목에 '승인된' 수강생이어야 합니다."""
    if not user:
        raise HTTPError(401, "로그인이 필요합니다.")
    cfg = course_row(cid)["cfg"]
    if user["role"] == "admin":
        return cfg
    e = enrollment(cid, user["id"])
    if not e or e["status"] != "approved":
        raise HTTPError(403, "이 과목의 강의실 권한이 없습니다.")
    if course_row(cid)["status"] != "published":
        raise HTTPError(403, "공개되지 않은 과목입니다.")
    return cfg


def ai_cfg(cfg):
    a = cfg.get("ai") or {}
    return {
        "enabled": bool(a.get("enabled")),
        "boardTopics": [t for t in (a.get("boardTopics") or []) if t] or ["질문", "의견", "자료 공유", "기타"],
        "rubric": a.get("rubric") or [],
        "feedbackRelease": a.get("feedbackRelease") or "after_review",
    }


def require_ai(cfg):
    if not ai_cfg(cfg)["enabled"]:
        raise HTTPError(403, "이 과목은 AI 학습 지원이 꺼져 있습니다.")


def ai_record(cid, kind, scope, output, target_type=None, target_id=None, user_id=None, status="draft"):
    return db.execute(
        "INSERT INTO ai_results(course_id, kind, target_type, target_id, user_id, scope, model, output, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        (cid, kind, target_type, str(target_id) if target_id is not None else None, user_id, db.dumps(scope),
         ai.model_label(), db.dumps(output), status, now_iso()))


def ai_view(r, admin=False):
    out = {
        "id": r["id"], "kind": r["kind"], "status": r["status"], "model": r["model"],
        "scope": db.loads(r["scope"], {}), "createdAt": r["created_at"], "reviewedAt": r["reviewed_at"],
        "reviewed": r["reviewer_id"] is not None,
        "output": db.loads(r["reviewed_output"] or r["output"], {}),
        "targetId": r["target_id"], "userId": r["user_id"],
    }
    if admin:
        out["original"] = db.loads(r["output"], {})
    return out


# ================================================================ 신청서 검증
DEFAULT_FIELDS = [
    {"name": "name", "label": "이름", "required": True},
    {"name": "studentId", "label": "학번", "required": True, "pattern": r"^\d{10}$", "message": "학번은 숫자 10자리로 입력하세요."},
    {"name": "email", "label": "이메일", "type": "email", "required": True},
]


def validate_form(form):
    fields = ((site_content() or {}).get("enrollment") or {}).get("fields")
    errors = {}
    clean = {}
    if not fields:
        # 사이트 설정이 아직 서버에 없으면 기본 항목만 검사하고, 나머지 항목도 버리지 않고 보관
        fields = DEFAULT_FIELDS
        for k, v in list(form.items())[:30]:
            if isinstance(k, str) and re.match(r"^[A-Za-z][A-Za-z0-9_]{0,30}$", k) and k not in ("password", "password2"):
                clean[k] = v if isinstance(v, bool) else str(v or "").strip()[:2000]
    for f in fields:
        name = f.get("name")
        if not name or f.get("type") == "password":
            continue
        v = form.get(name)
        if f.get("type") == "checkbox":
            v = bool(v)
            if f.get("required") and not v:
                errors[name] = f.get("message") or f"{f.get('label')} 항목에 동의해야 합니다."
            clean[name] = v
            continue
        v = str(v or "").strip()
        if f.get("required") and not v:
            errors[name] = f"{f.get('label')}을(를) 입력하세요."
        elif v:
            if f.get("type") == "email" and not EMAIL_RE.match(v):
                errors[name] = "이메일 형식이 올바르지 않습니다."
            elif f.get("pattern") and not re.search(f["pattern"], v):
                errors[name] = f.get("message") or f"{f.get('label')} 형식이 올바르지 않습니다."
            elif f.get("minLength") and len(v) < int(f["minLength"]):
                errors[name] = f"{f.get('label')}은(는) {f['minLength']}자 이상이어야 합니다."
            elif f.get("maxLength") and len(v) > int(f["maxLength"]):
                errors[name] = f"{f.get('label')}은(는) {f['maxLength']}자 이하여야 합니다."
            elif f.get("type") == "select" and f.get("options") and v not in f["options"]:
                errors[name] = f"{f.get('label')} 값이 올바르지 않습니다."
        clean[name] = v[:2000]
    return clean, errors


def validate_course(cfg, cid):
    """공개 전에 필요한 항목을 확인합니다."""
    probs = []
    if not str(cfg.get("name") or "").strip():
        probs.append("과목명")
    if not schedule.parse_date(cfg.get("startDate")):
        probs.append("시작일")
    try:
        if not (1 <= int(cfg.get("weeks") or 0) <= 30):
            probs.append("주차 수(1~30)")
    except (TypeError, ValueError):
        probs.append("주차 수(1~30)")
    if not cfg.get("classDays"):
        probs.append("수업 요일")
    t = cfg.get("time") or {}
    if not re.match(r"^\d{1,2}:\d{2}$", str(t.get("start", ""))) or not re.match(r"^\d{1,2}:\d{2}$", str(t.get("end", ""))):
        probs.append("수업 시간")
    return probs


# ================================================================ 학생 묶음 데이터
def student_bundle(cid, user):
    e = enrollment(cid, user["id"])
    out = {"enrollment": {"status": e["status"], "createdAt": e["created_at"]} if e else None}
    if not e or e["status"] != "approved":
        return out
    cfg = course_row(cid)["cfg"]
    uid = user["id"]
    reads = {r["notice_id"] for r in db.query("SELECT nr.notice_id FROM notice_reads nr JOIN notices n ON n.id = nr.notice_id WHERE n.course_id = ? AND nr.user_id = ?", (cid, uid))}
    out["notices"] = [{"id": n["id"], "title": n["title"], "body": n["body"], "pinned": bool(n["pinned"]), "date": n["date"], "read": n["id"] in reads}
                      for n in db.query("SELECT * FROM notices WHERE course_id = ? ORDER BY pinned DESC, date DESC, id DESC", (cid,))]
    out["attendance"] = {a["session_key"]: {"status": a["status"], "at": a["at"], "byAdmin": bool(a["by_admin"])}
                         for a in db.query("SELECT * FROM attendance WHERE course_id = ? AND user_id = ?", (cid, uid))}
    subs = db.query("SELECT * FROM submissions WHERE course_id = ? AND user_id = ?", (cid, uid))
    release = ai_cfg(cfg)["feedbackRelease"]
    out["submissions"] = {}
    for s in subs:
        item = {"id": s["id"], "kind": s["kind"], "fileName": s["file_name"], "size": s["size"], "text": s["text_body"],
                "checks": db.loads(s["checks"], []), "late": bool(s["late"]), "count": s["count"], "submittedAt": s["submitted_at"]}
        fb = db.one("SELECT * FROM ai_results WHERE course_id = ? AND kind = 'writing_feedback' AND target_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1",
                    (cid, str(s["id"]), uid))
        if fb and (fb["status"] == "published" or (release == "immediate" and fb["status"] == "draft")):
            item["feedback"] = ai_view(fb)
        elif fb:
            item["feedbackPending"] = True
        out["submissions"][s["assignment_id"]] = item
    ev = db.one("SELECT * FROM ai_results WHERE course_id = ? AND kind = 'board_eval' AND user_id = ? AND status = 'published' ORDER BY id DESC LIMIT 1", (cid, uid))
    out["evaluation"] = ai_view(ev) if ev else None
    out["votes"] = {v["poll_id"]: v["option"] for v in db.query("SELECT poll_id, option FROM votes WHERE course_id = ? AND user_id = ?", (cid, uid))}
    out["ai"] = {"enabled": ai_cfg(cfg)["enabled"], "mode": ai.mode(), "model": ai.model_label(), "feedbackRelease": release}
    return out


def tallies(cid, cfg):
    out = {}
    for p in cfg.get("polls") or []:
        n = len(p.get("options") or [])
        counts = [0] * n
        rows = db.query("SELECT option, COUNT(*) c FROM votes WHERE course_id = ? AND poll_id = ? GROUP BY option", (cid, p.get("id")))
        for r in rows:
            if 0 <= r["option"] < n:
                counts[r["option"]] = r["c"]
        out[p.get("id")] = {"counts": counts, "total": sum(counts)}
    return out


# ================================================================ AI 백그라운드 작업
def bg(fn, *args):
    t = threading.Thread(target=fn, args=args, daemon=True)
    t.start()
    return t


def job_classify(cid, post_id):
    try:
        cfg = course_row(cid)["cfg"]
        post = db.one("SELECT * FROM posts WHERE id = ? AND course_id = ?", (post_id, cid))
        if not post:
            return
        res = ai.classify(ai_cfg(cfg)["boardTopics"], post["title"] or "", post["body"])
        db.execute("UPDATE posts SET topic = ? WHERE id = ?", (res.get("topic"), post_id))
        ai_record(cid, "classify", {"source": "토론 게시판", "items": [f"게시글 #{post_id}"], "fields": "제목·본문", "count": 1},
                  res, "post", post_id, post["user_id"], status="published")
        ping(cid, "board")
    except Exception as e:  # noqa: BLE001
        print("[ai] classify failed:", e)


def job_writing_feedback(cid, sub_id):
    try:
        cfg = course_row(cid)["cfg"]
        s = db.one("SELECT * FROM submissions WHERE id = ? AND course_id = ?", (sub_id, cid))
        a = schedule.find_assignment(cfg, s["assignment_id"])
        res = ai.writing_feedback(a, s["text_body"] or "")
        scope = {"source": "제출한 글", "items": [f"{a['week']}주차 과제 「{a['title']}」"], "count": 1,
                 "chars": len(s["text_body"] or ""), "submittedAt": s["submitted_at"],
                 "criteria": [r.get("criterion") for r in (a.get("rubric") or [])] or ["논지의 명확성", "근거와 자료", "구성과 표현"]}
        ai_record(cid, "writing_feedback", scope, res, "submission", sub_id, s["user_id"])
        ping(cid, "ai")
    except Exception as e:  # noqa: BLE001
        print("[ai] writing feedback failed:", e)


# ================================================================ 요청 처리
ROUTES = []


def route(method, pattern, auth="public"):
    rx = re.compile("^" + pattern + "$")

    def deco(fn):
        ROUTES.append((method, rx, fn, auth))
        return fn
    return deco


STATIC_DIRS = ("css/", "js/", "assets/")
STATIC_FILES = {"index.html", "course.html", "admin.html", "config.js"}


class Handler(BaseHTTPRequestHandler):
    server_version = "ENI/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        if os.environ.get("ENI_QUIET") != "1":
            sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    # ---------- 공통
    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def do_PUT(self):
        self.dispatch("PUT")

    def do_DELETE(self):
        self.dispatch("DELETE")

    def security_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
                         "font-src https://fonts.gstatic.com; img-src 'self' data: blob: https://img.youtube.com; "
                         "connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")

    def send_json(self, status, data, extra_headers=None):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.security_headers()
        for k, v in (extra_headers or []):
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def send_bytes(self, data, ctype, filename=None, inline=False):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if filename:
            q = urllib.parse.quote(filename)
            self.send_header("Content-Disposition", f"{'inline' if inline else 'attachment'}; filename=\"download\"; filename*=UTF-8''{q}")
        self.security_headers()
        self.end_headers()
        self.wfile.write(data)

    def cookie_token(self):
        c = cookies.SimpleCookie(self.headers.get("Cookie") or "")
        return c[COOKIE].value if COOKIE in c else None

    def secure_cookie(self):
        return os.environ.get("COOKIE_SECURE") == "1" or self.headers.get("X-Forwarded-Proto") == "https"

    def set_cookie_header(self, token, clear=False):
        parts = [f"{COOKIE}={'' if clear else token}", "Path=/", "HttpOnly", "SameSite=Lax",
                 f"Max-Age={0 if clear else SESSION_DAYS * 86400}"]
        if self.secure_cookie():
            parts.append("Secure")
        return ("Set-Cookie", "; ".join(parts))

    def body_bytes(self, limit):
        n = int(self.headers.get("Content-Length") or 0)
        if n > limit:
            raise HTTPError(413, f"요청이 너무 큽니다(최대 {limit // 1048576 or 1}MB).")
        self._body_read = True
        return self.rfile.read(n) if n else b""

    def drain_body(self):
        """처리하지 않은 요청 본문이 남으면 같은 연결의 다음 요청이 깨지므로 비우거나 연결을 닫습니다."""
        if getattr(self, "_body_read", False):
            return
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0:
            return
        if n > 1_000_000:
            self.close_connection = True
            return
        try:
            self.rfile.read(n)
        except OSError:
            self.close_connection = True

    def json_body(self):
        raw = self.body_bytes(MAX_JSON)
        try:
            return json.loads(raw.decode("utf-8")) if raw else {}
        except ValueError:
            raise HTTPError(400, "JSON 형식이 올바르지 않습니다.")

    def client_ip(self):
        return (self.headers.get("X-Forwarded-For") or self.client_address[0]).split(",")[0].strip()

    # ---------- 분배
    def dispatch(self, method):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        self.query = urllib.parse.parse_qs(parsed.query)
        self._body_read = False
        try:
            self._dispatch(method, path)
        finally:
            self.drain_body()

    def _dispatch(self, method, path):
        try:
            if path.startswith("/api/"):
                if method != "GET" and self.headers.get("X-ENI") != "1":
                    raise HTTPError(403, "잘못된 요청입니다.")  # 다른 사이트에서 보낸 요청(CSRF) 차단
                self.user = user_by_token(self.cookie_token())
                for m, rx, fn, auth in ROUTES:
                    if m != method:
                        continue
                    mt = rx.match(path)
                    if not mt:
                        continue
                    if auth == "user" and not self.user:
                        raise HTTPError(401, "로그인이 필요합니다.")
                    if auth == "admin" and (not self.user or self.user["role"] != "admin"):
                        raise HTTPError(403 if self.user else 401, "관리자만 사용할 수 있습니다.")
                    result = fn(self, *mt.groups())
                    if result is not None:
                        self.send_json(200, result)
                    return
                raise HTTPError(404, "API를 찾을 수 없습니다.")
            if method != "GET":
                raise HTTPError(405, "허용되지 않은 요청입니다.")
            self.serve_static(path)
        except HTTPError as e:
            self.send_json(e.status, {"error": e.message})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # noqa: BLE001
            import traceback
            traceback.print_exc()
            try:
                self.send_json(500, {"error": f"서버 오류: {type(e).__name__}"})
            except Exception:  # noqa: BLE001
                pass

    def serve_static(self, path):
        rel = urllib.parse.unquote(path).lstrip("/") or "index.html"
        if rel in ("admin", "course"):
            rel += ".html"
        allowed = rel in STATIC_FILES or (rel.startswith(STATIC_DIRS) and ".." not in rel)
        full = os.path.realpath(os.path.join(ROOT, rel))
        if not allowed or not full.startswith(os.path.realpath(ROOT) + os.sep) or not os.path.isfile(full):
            raise HTTPError(404, "페이지를 찾을 수 없습니다.")
        with open(full, "rb") as f:
            data = f.read()
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "image/svg+xml"):
            ctype += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.security_headers()
        self.end_headers()
        self.wfile.write(data)


# ================================================================ 공개 API
@route("GET", r"/api/health")
def h_health(req):
    return {"ok": True, "now": now_iso(), "ai": {"mode": ai.mode(), "model": ai.model_label()}}


@route("GET", r"/api/public/site")
def h_public_site(req):
    rows = db.query("SELECT * FROM courses WHERE status = 'published' ORDER BY slot")
    courses = []
    for r in rows:
        cfg = db.loads(r["config"], {})
        cfg["id"] = r["id"]
        cfg["_slot"] = r["slot"]
        cfg["_enrolled"] = db.one("SELECT COUNT(*) n FROM enrollments WHERE course_id = ? AND status IN ('pending','approved')", (r["id"],))["n"]
        cfg["ai"] = {"enabled": ai_cfg(cfg)["enabled"]}  # 평가 기준 등 세부 설정은 공개하지 않음
        courses.append(cfg)
    return {"site": site_content(), "courses": courses}


@route("GET", r"/api/public/polls/([a-z0-9-]+)")
def h_public_polls(req, cid):
    return {"tallies": tallies(cid, published_course(cid))}


@route("GET", r"/api/events/([a-z0-9-]+)")
def h_events(req, cid):
    if cid == "admin":
        if not req.user or req.user["role"] != "admin":
            raise HTTPError(403, "관리자만 사용할 수 있습니다.")
        ch = "admin"
    else:
        published_course(cid)
        ch = f"course:{cid}"
    req.send_response(200)
    req.send_header("Content-Type", "text/event-stream; charset=utf-8")
    req.send_header("Cache-Control", "no-store")
    req.send_header("X-Accel-Buffering", "no")
    req.send_header("Connection", "keep-alive")
    req.end_headers()
    q = broker.subscribe(ch)
    req.close_connection = True
    try:
        req.wfile.write(b"retry: 3000\n\n")
        req.wfile.flush()
        while True:
            try:
                ev = q.get(timeout=15)
                req.wfile.write(f"data: {json.dumps(ev, ensure_ascii=False)}\n\n".encode())
            except queue.Empty:
                req.wfile.write(b": keep-alive\n\n")
            req.wfile.flush()
    except (BrokenPipeError, ConnectionResetError, OSError):
        pass
    finally:
        broker.unsubscribe(ch, q)
    return None


# ================================================================ 인증 API
@route("POST", r"/api/auth/login")
def h_login(req):
    b = req.json_body()
    email = str(b.get("email") or "").strip().lower()
    key = f"{req.client_ip()}|{email}"
    rate_limit(key)
    u = db.one("SELECT * FROM users WHERE email = ?", (email,))
    if not u or not check_pw(str(b.get("password") or ""), u["password_hash"]):
        note_fail(key)
        raise HTTPError(401, "이메일 또는 비밀번호가 올바르지 않습니다.")
    if u["role"] == "admin":
        raise HTTPError(403, "관리자는 관리자 화면(/admin.html)에서 로그인하세요.")
    if u.get("status") != "approved":
        raise HTTPError(403, "관리자 승인 후 로그인할 수 있습니다. 승인되면 다시 시도하세요.")
    token = new_session(u["id"])
    req.send_json(200, {"user": public_user(u)}, [req.set_cookie_header(token)])


PHONE_RE = re.compile(r"^01[016789]\d{7,8}$")
STUDENT_NO_RE = re.compile(r"^[A-Za-z0-9-]{4,20}$")
MEMBER_FIELDS = (("name", "성명", 40), ("university", "대학", 60), ("dept", "학과", 60),
                 ("studentNo", "학번", 20), ("phone", "휴대폰번호", 20), ("email", "이메일", 120))


def clean_member(b, uid=None):
    """회원 정보(가입·관리자 수정 공통)를 검사해 (값, 오류) 를 돌려줍니다."""
    v, errors = {}, {}
    for key, label, mx in MEMBER_FIELDS:
        s = str(b.get(key) or "").strip()
        if not s:
            errors[key] = f"{label}을(를) 입력하세요."
        elif len(s) > mx:
            errors[key] = f"{label}은(는) {mx}자 이하로 입력하세요."
        v[key] = s
    if v["email"] and "email" not in errors:
        v["email"] = v["email"].lower()
        if not EMAIL_RE.match(v["email"]):
            errors["email"] = "이메일 형식이 올바르지 않습니다."
        else:
            dup = db.one("SELECT id FROM users WHERE email = ?", (v["email"],))
            if dup and dup["id"] != uid:
                errors["email"] = "이미 가입된 이메일입니다."
    if v["phone"] and "phone" not in errors:
        digits = re.sub(r"[\s-]", "", v["phone"])
        if not PHONE_RE.match(digits):
            errors["phone"] = "휴대폰번호 형식이 올바르지 않습니다(예: 010-1234-5678)."
        else:
            v["phone"] = f"{digits[:3]}-{digits[3:-4]}-{digits[-4:]}"
    if v["studentNo"] and "studentNo" not in errors and not STUDENT_NO_RE.match(v["studentNo"]):
        errors["studentNo"] = "학번은 영문·숫자 4~20자로 입력하세요."
    return v, errors


@route("POST", r"/api/auth/signup")
def h_signup(req):
    b = req.json_body()
    rate_limit(f"signup|{req.client_ip()}", limit=10, window=3600, message="가입 요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.")
    v, errors = clean_member(b)
    pw = str(b.get("password") or "")
    if len(pw) < 8:
        errors["password"] = "비밀번호는 8자 이상이어야 합니다."
    elif len(pw) > 200:
        errors["password"] = "비밀번호가 너무 깁니다."
    if not b.get("agree"):
        errors["agree"] = "개인정보 수집·이용에 동의해야 가입할 수 있습니다."
    if errors:
        req.send_json(400, {"error": "가입 정보를 다시 확인하세요.", "fields": errors})
        return None
    note_fail(f"signup|{req.client_ip()}")
    try:
        db.execute("INSERT INTO users(email, name, student_no, password_hash, role, created_at, university, dept, phone, status) "
                   "VALUES (?,?,?,?, 'student', ?, ?, ?, ?, 'pending')",
                   (v["email"], v["name"], v["studentNo"], hash_pw(pw), now_iso(), v["university"], v["dept"], v["phone"]))
    except Exception:  # 동시에 같은 이메일로 가입한 경우
        req.send_json(400, {"error": "가입 정보를 다시 확인하세요.", "fields": {"email": "이미 가입된 이메일입니다."}})
        return None
    broker.publish("admin", {"type": "member"})
    return {"ok": True, "status": "pending", "message": "가입 신청이 접수되었습니다. 관리자 승인 후 로그인할 수 있습니다."}


@route("POST", r"/api/auth/admin-login")
def h_admin_login(req):
    """관리자 모드: 비밀번호만으로 로그인(비밀번호는 서버 환경변수 ADMIN_PASSWORD 로만 설정)."""
    key = f"{req.client_ip()}|admin"
    rate_limit(key)
    pw = str(req.json_body().get("password") or "")
    admin = next((a for a in db.query("SELECT * FROM users WHERE role = 'admin' ORDER BY id")
                  if pw and check_pw(pw, a["password_hash"])), None)
    if not admin:
        note_fail(key)
        raise HTTPError(401, "관리자 비밀번호가 올바르지 않습니다.")
    token = new_session(admin["id"])
    req.send_json(200, {"user": public_user(admin)}, [req.set_cookie_header(token)])


@route("POST", r"/api/auth/logout")
def h_logout(req):
    t = req.cookie_token()
    if t:
        db.execute("DELETE FROM sessions WHERE token_hash = ?", (tok_hash(t),))
    req.send_json(200, {"ok": True}, [req.set_cookie_header("", clear=True)])


@route("GET", r"/api/auth/me")
def h_me(req):
    u = req.user
    if not u:
        return {"user": None, "enrollments": []}
    ens = db.query("SELECT course_id, status, created_at FROM enrollments WHERE user_id = ?", (u["id"],))
    return {"user": public_user(u), "enrollments": [{"courseId": e["course_id"], "status": e["status"], "createdAt": e["created_at"]} for e in ens]}


@route("POST", r"/api/auth/password", auth="user")
def h_password(req):
    b = req.json_body()
    if not check_pw(str(b.get("current") or ""), req.user["password_hash"]):
        raise HTTPError(400, "현재 비밀번호가 올바르지 않습니다.")
    new = str(b.get("new") or "")
    if len(new) < 8:
        raise HTTPError(400, "새 비밀번호는 8자 이상이어야 합니다.")
    db.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_pw(new), req.user["id"]))
    return {"ok": True}


# ================================================================ 수강 신청
@route("POST", r"/api/enroll", auth="user")
def h_enroll(req):
    """수강 신청: 회원가입 후 관리자 승인을 받은(로그인한) 회원만 신청할 수 있습니다."""
    b = req.json_body()
    cid = str(b.get("courseId") or "")
    cfg = published_course(cid)
    if cfg.get("enrollOpen") is False:
        raise HTTPError(400, "이 과목은 신청 기간이 아닙니다.")
    user = req.user
    if user["role"] == "admin":
        raise HTTPError(400, "관리자 계정으로는 수강 신청을 할 수 없습니다.")
    raw = dict(b.get("form") or {})
    # 회원 정보로 채울 수 있는 항목은 계정 정보를 사용(이메일은 항상 계정 이메일)
    raw["email"] = user["email"]
    for k, val in (("name", user["name"]), ("studentId", user["student_no"]), ("dept", user.get("dept")), ("phone", user.get("phone"))):
        if not str(raw.get(k) or "").strip() and val:
            raw[k] = val
    form, errors = validate_form(raw)
    if errors:
        req.send_json(400, {"error": "신청서를 다시 확인하세요.", "fields": errors})
        return None
    cap = cfg.get("capacity")
    if cap and db.one("SELECT COUNT(*) n FROM enrollments WHERE course_id = ? AND status IN ('pending','approved')", (cid,))["n"] >= int(cap):
        raise HTTPError(400, "정원이 마감되었습니다.")
    if enrollment(cid, user["id"]):
        raise HTTPError(400, "이미 이 과목에 신청했습니다.")
    status = "approved" if cfg.get("autoApprove") else "pending"
    db.execute("INSERT INTO enrollments(course_id, user_id, form, status, created_at, decided_at) VALUES (?,?,?,?,?,?)",
               (cid, user["id"], db.dumps(form), status, now_iso(), now_iso() if status == "approved" else None))
    ping(cid, "enroll")
    return {"user": public_user(user), "enrollment": {"courseId": cid, "status": status}}


# ================================================================ 내 강의실(수강생)
@route("GET", r"/api/course/([a-z0-9-]+)/me", auth="user")
def h_bundle(req, cid):
    course_row(cid)
    return student_bundle(cid, req.user)


@route("POST", r"/api/course/([a-z0-9-]+)/notices/(\d+)/read", auth="user")
def h_notice_read(req, cid, nid):
    require_member(req.user, cid)
    if not db.one("SELECT id FROM notices WHERE id = ? AND course_id = ?", (nid, cid)):
        raise HTTPError(404, "공지를 찾을 수 없습니다.")
    db.execute("INSERT OR IGNORE INTO notice_reads(notice_id, user_id) VALUES (?,?)", (nid, req.user["id"]))
    return {"ok": True}


@route("POST", r"/api/course/([a-z0-9-]+)/attendance", auth="user")
def h_checkin(req, cid):
    cfg = require_member(req.user, cid)
    key = str(req.json_body().get("sessionKey") or "")
    s = schedule.find_session(cfg, key)
    if not s:
        raise HTTPError(404, "수업을 찾을 수 없습니다.")
    open_at, close_at = schedule.attendance_window(cfg, s)
    n = schedule.now()
    if not (open_at <= n <= close_at):
        raise HTTPError(400, f"출석 가능 시간이 아닙니다({open_at:%H:%M}~{close_at:%H:%M}).")
    if db.one("SELECT 1 FROM attendance WHERE course_id = ? AND user_id = ? AND session_key = ?", (cid, req.user["id"], key)):
        raise HTTPError(400, "이미 출석했습니다.")
    db.execute("INSERT INTO attendance(course_id, user_id, session_key, status, at) VALUES (?,?,?, 'present', ?)", (cid, req.user["id"], key, now_iso()))
    ping(cid, "attendance", admin=True)
    return {"ok": True, "at": now_iso()}


def check_submission(req, cid, aid, kind):
    cfg = require_member(req.user, cid)
    if req.user["role"] == "admin":
        raise HTTPError(400, "관리자는 과제를 제출하지 않습니다.")
    a = schedule.find_assignment(cfg, aid)
    if not a:
        raise HTTPError(404, "이 과목에 그런 과제가 없습니다.")
    if (a["type"] == "writing") != (kind == "writing"):
        raise HTTPError(400, "과제 형식이 맞지 않습니다.")
    late = schedule.now() > a["due"]
    if late and not cfg.get("allowLate"):
        raise HTTPError(400, "마감된 과제입니다.")
    return cfg, a, late


def checks_ok(a, checks):
    checks = [c for c in checks if isinstance(c, str)]
    missing = [c["text"] for c in a["checklist"] if c["required"] and c["id"] not in checks]
    if missing:
        raise HTTPError(400, "필수 자가 점검 항목을 모두 확인하세요: " + " / ".join(missing))
    return checks


def save_submission(cid, aid, uid, kind, late, checks, file_path=None, file_name=None, size=None, text=None):
    prev = db.one("SELECT * FROM submissions WHERE course_id = ? AND assignment_id = ? AND user_id = ?", (cid, aid, uid))
    if prev:
        if prev["file_path"] and prev["file_path"] != file_path:
            try:
                os.remove(os.path.join(db.UPLOAD_DIR, prev["file_path"]))
            except OSError:
                pass
        db.execute("UPDATE submissions SET kind=?, file_path=?, file_name=?, size=?, text_body=?, checks=?, late=?, count=count+1, submitted_at=? WHERE id=?",
                   (kind, file_path, file_name, size, text, db.dumps(checks), int(late), now_iso(), prev["id"]))
        return prev["id"]
    return db.execute("INSERT INTO submissions(course_id, assignment_id, user_id, kind, file_path, file_name, size, text_body, checks, late, submitted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                      (cid, aid, uid, kind, file_path, file_name, size, text, db.dumps(checks), int(late), now_iso()))


@route("POST", r"/api/course/([a-z0-9-]+)/assignments/([A-Za-z0-9_-]+)/file", auth="user")
def h_submit_file(req, cid, aid):
    cfg, a, late = check_submission(req, cid, aid, "file")
    name = urllib.parse.unquote(req.headers.get("X-Filename") or "").replace("\\", "/").rsplit("/", 1)[-1][:200]
    if not name:
        raise HTTPError(400, "파일 이름이 없습니다.")
    try:
        checks = checks_ok(a, json.loads(urllib.parse.unquote(req.headers.get("X-Checks") or "[]")))
    except ValueError:
        raise HTTPError(400, "자가 점검 정보가 올바르지 않습니다.")
    if a["accept"]:
        exts = [x.strip().lower() for x in a["accept"].split(",") if x.strip()]
        if not any(name.lower().endswith(x) for x in exts):
            raise HTTPError(400, f"제출 형식이 아닙니다({a['accept']}).")
    limit = int(min(a["maxSizeMB"] * 1048576, MAX_FILE))
    data = req.body_bytes(limit)
    if not data:
        raise HTTPError(400, "빈 파일은 제출할 수 없습니다.")
    folder = os.path.join(db.UPLOAD_DIR, cid)
    os.makedirs(folder, exist_ok=True)
    stored = f"{cid}/{uuid.uuid4().hex}"
    with open(os.path.join(db.UPLOAD_DIR, stored), "wb") as f:
        f.write(data)
    sid = save_submission(cid, aid, req.user["id"], "file", late, checks, stored, name, len(data))
    ping(cid, "submission", admin=True)
    return {"ok": True, "id": sid, "late": late}


@route("POST", r"/api/course/([a-z0-9-]+)/assignments/([A-Za-z0-9_-]+)/text", auth="user")
def h_submit_text(req, cid, aid):
    cfg, a, late = check_submission(req, cid, aid, "writing")
    b = req.json_body()
    text = str(b.get("text") or "").strip()
    checks = checks_ok(a, b.get("checks") or [])
    if a["minChars"] and len(text) < a["minChars"]:
        raise HTTPError(400, f"{a['minChars']}자 이상 써야 제출할 수 있습니다(현재 {len(text)}자).")
    if a["maxChars"] and len(text) > a["maxChars"]:
        raise HTTPError(400, f"{a['maxChars']}자 이하로 써 주세요(현재 {len(text)}자).")
    if not text:
        raise HTTPError(400, "내용을 입력하세요.")
    sid = save_submission(cid, aid, req.user["id"], "writing", late, checks, text=text)
    ping(cid, "submission", admin=True)
    ai_on = ai_cfg(cfg)["enabled"]
    if ai_on:
        bg(job_writing_feedback, cid, sid)
    return {"ok": True, "id": sid, "late": late, "aiFeedback": ai_on}


@route("GET", r"/api/files/(\d+)", auth="user")
def h_file(req, sid):
    s = db.one("SELECT * FROM submissions WHERE id = ?", (sid,))
    if not s or not s["file_path"]:
        raise HTTPError(404, "파일을 찾을 수 없습니다.")
    if req.user["role"] != "admin" and s["user_id"] != req.user["id"]:
        raise HTTPError(403, "본인이 제출한 파일만 내려받을 수 있습니다.")
    path = os.path.join(db.UPLOAD_DIR, s["file_path"])
    if not os.path.isfile(path):
        raise HTTPError(404, "파일이 서버에 없습니다.")
    with open(path, "rb") as f:
        data = f.read()
    req.send_bytes(data, "application/octet-stream", s["file_name"])


@route("POST", r"/api/course/([a-z0-9-]+)/polls/([A-Za-z0-9_-]+)/vote", auth="user")
def h_vote(req, cid, pid):
    cfg = require_member(req.user, cid)
    poll = next((p for p in cfg.get("polls") or [] if p.get("id") == pid), None)
    if not poll:
        raise HTTPError(404, "투표를 찾을 수 없습니다.")
    if poll.get("open") is False:
        raise HTTPError(400, "종료된 투표입니다.")
    opt = req.json_body().get("option")
    if not isinstance(opt, int) or not (0 <= opt < len(poll.get("options") or [])):
        raise HTTPError(400, "선택지가 올바르지 않습니다.")
    db.execute("INSERT INTO votes(course_id, poll_id, user_id, option) VALUES (?,?,?,?) ON CONFLICT(course_id, poll_id, user_id) DO UPDATE SET option = excluded.option",
               (cid, pid, req.user["id"], opt))
    t = tallies(cid, cfg)
    ping(cid, "votes", admin=False, pollId=pid, tally=t.get(pid))
    return {"ok": True, "tallies": t}


# ---------- 토론 게시판
def board_posts(cid, uid):
    rows = db.query("SELECT p.*, u.name author FROM posts p JOIN users u ON u.id = p.user_id WHERE p.course_id = ? ORDER BY p.id", (cid,))
    return [{"id": r["id"], "title": r["title"], "body": r["body"], "topic": r["topic"], "parentId": r["parent_id"],
             "author": r["author"], "mine": r["user_id"] == uid, "createdAt": r["created_at"]} for r in rows]


@route("GET", r"/api/course/([a-z0-9-]+)/board", auth="user")
def h_board(req, cid):
    cfg = require_member(req.user, cid)
    ac = ai_cfg(cfg)
    summ = db.one("SELECT * FROM ai_results WHERE course_id = ? AND kind = 'board_summary' AND status != 'hidden' ORDER BY id DESC LIMIT 1", (cid,))
    return {"posts": board_posts(cid, req.user["id"]), "topics": ac["boardTopics"], "ai": {"enabled": ac["enabled"], "mode": ai.mode()},
            "summary": ai_view(summ) if summ else None}


@route("POST", r"/api/course/([a-z0-9-]+)/board", auth="user")
def h_board_post(req, cid):
    cfg = require_member(req.user, cid)
    b = req.json_body()
    body = str(b.get("body") or "").strip()
    title = str(b.get("title") or "").strip()[:120]
    parent = b.get("parentId")
    if len(body) < 2:
        raise HTTPError(400, "내용을 입력하세요.")
    if len(body) > 5000:
        raise HTTPError(400, "5000자 이하로 써 주세요.")
    if parent is not None:
        if not db.one("SELECT id FROM posts WHERE id = ? AND course_id = ? AND parent_id IS NULL", (parent, cid)):
            raise HTTPError(404, "원글을 찾을 수 없습니다.")
        title = ""
    elif not title:
        raise HTTPError(400, "제목을 입력하세요.")
    topic = str(b.get("topic") or "").strip() or None
    pid = db.execute("INSERT INTO posts(course_id, user_id, parent_id, title, body, topic, created_at) VALUES (?,?,?,?,?,?,?)",
                     (cid, req.user["id"], parent, title, body, topic, now_iso()))
    if parent is None and not topic and ai_cfg(cfg)["enabled"]:
        bg(job_classify, cid, pid)
    ping(cid, "board")
    return {"ok": True, "id": pid}


@route("POST", r"/api/course/([a-z0-9-]+)/board/summary", auth="user")
def h_board_summary(req, cid):
    cfg = require_member(req.user, cid)
    require_ai(cfg)
    posts = db.query("SELECT * FROM posts WHERE course_id = ? ORDER BY id DESC LIMIT 200", (cid,))
    if len(posts) < 2:
        raise HTTPError(400, "요약하려면 게시글이 2개 이상 있어야 합니다.")
    last = max(p["id"] for p in posts)
    prev = db.one("SELECT * FROM ai_results WHERE course_id = ? AND kind = 'board_summary' AND status != 'hidden' ORDER BY id DESC LIMIT 1", (cid,))
    if prev and db.loads(prev["scope"], {}).get("lastPostId") == last:
        return {"summary": ai_view(prev), "reused": True}
    posts.reverse()
    try:
        res = ai.summarize_issues(posts)
    except ai.AIError as e:
        raise HTTPError(502, str(e))
    tops = [p for p in posts if p["parent_id"] is None]
    scope = {"source": "토론 게시판", "count": len(posts), "topLevel": len(tops), "replies": len(posts) - len(tops),
             "from": posts[0]["created_at"][:10], "to": posts[-1]["created_at"][:10], "fields": "제목·본문·댓글",
             "items": [f"#{p['id']} {p['title'] or '(댓글)'}" for p in posts], "lastPostId": last, "limit": "최근 200개까지"}
    rid = ai_record(cid, "board_summary", scope, res, "board", cid, req.user["id"])
    ping(cid, "board")
    return {"summary": ai_view(db.one("SELECT * FROM ai_results WHERE id = ?", (rid,)))}


# ---------- 논문 검색
@route("GET", r"/api/course/([a-z0-9-]+)/papers", auth="user")
def h_papers(req, cid):
    cfg = require_member(req.user, cid)
    require_ai(cfg)
    q = (req.query.get("q") or [""])[0]
    try:
        return papers.search(q)
    except papers.PaperError as e:
        raise HTTPError(502, str(e))


@route("POST", r"/api/course/([a-z0-9-]+)/papers/insight", auth="user")
def h_paper_insight(req, cid):
    cfg = require_member(req.user, cid)
    require_ai(cfg)
    b = req.json_body()
    q = str(b.get("q") or "")
    try:
        found = papers.search(q)
    except papers.PaperError as e:
        raise HTTPError(502, str(e))
    ids = set(b.get("ids") or [])
    chosen = [p for p in found["results"] if not ids or p["id"] in ids][:8]
    if not chosen:
        raise HTTPError(400, "분석할 논문을 고르세요.")
    try:
        res = ai.paper_insight(q, chosen)
    except ai.AIError as e:
        raise HTTPError(502, str(e))
    with_abs = sum(1 for p in chosen if p["abstract"])
    scope = {"source": f"OpenAlex 검색 결과 (검색어: {q})", "count": len(chosen), "withAbstract": with_abs,
             "metadataOnly": len(chosen) - with_abs, "items": [f"{p['title']} ({p.get('year') or '연도 미상'})" for p in chosen],
             "fields": "제목·서지사항·초록(있는 경우)", "searchedAt": now_iso()}
    rid = ai_record(cid, "paper_insight", scope, res, "papers", q, req.user["id"], status="published")
    return {"insight": ai_view(db.one("SELECT * FROM ai_results WHERE id = ?", (rid,)))}


# ================================================================ 관리자 API
def course_summary(r):
    cfg = db.loads(r["config"], {})
    cfg["id"] = r["id"]
    counts = {s: db.one("SELECT COUNT(*) n FROM enrollments WHERE course_id = ? AND status = ?", (r["id"], s))["n"] for s in ("pending", "approved", "rejected")}
    return {"id": r["id"], "slot": r["slot"], "status": r["status"], "progress": r["progress"], "config": cfg,
            "updatedAt": r["updated_at"], "counts": counts, "problems": validate_course(cfg, r["id"])}


def clean_course_cfg(cfg, cid):
    if not isinstance(cfg, dict):
        raise HTTPError(400, "과목 설정 형식이 올바르지 않습니다.")
    cfg = dict(cfg)
    cfg["id"] = cid
    cfg.pop("notices", None)  # 공지는 별도 표에서 관리
    for k in ("_slot", "_enrolled"):
        cfg.pop(k, None)
    if len(db.dumps(cfg)) > 400_000:
        raise HTTPError(400, "과목 설정이 너무 큽니다.")
    return cfg


@route("GET", r"/api/admin/courses", auth="admin")
def h_admin_courses(req):
    return {"courses": [course_summary(r) for r in db.query("SELECT * FROM courses ORDER BY slot")], "maxSlots": MAX_SLOTS,
            "ai": {"mode": ai.mode(), "model": ai.model_label()}, "now": now_iso()}


@route("POST", r"/api/admin/courses", auth="admin")
def h_admin_course_create(req):
    b = req.json_body()
    slot = b.get("slot")
    cfg = b.get("config") or {}
    cid = str(cfg.get("id") or "").strip().lower()
    if slot not in range(1, MAX_SLOTS + 1):
        raise HTTPError(400, f"교과목은 {MAX_SLOTS}개까지 등록할 수 있습니다.")
    taken = {r["slot"] for r in db.query("SELECT slot FROM courses")}
    if slot in taken:
        raise HTTPError(400, f"{slot}번 칸에는 이미 과목이 있습니다.")
    missing = [s for s in range(1, slot) if s not in taken]
    if missing:
        raise HTTPError(400, f"{missing[0]}번 과목부터 순서대로 등록하세요.")
    if not ID_RE.match(cid):
        raise HTTPError(400, "과목 ID는 영문 소문자·숫자·하이픈 2~30자로 정하세요(예: eni101).")
    if db.one("SELECT id FROM courses WHERE id = ?", (cid,)):
        raise HTTPError(400, "이미 쓰는 과목 ID입니다.")
    if not str(cfg.get("name") or "").strip():
        raise HTTPError(400, "과목명을 입력하세요.")
    cfg = clean_course_cfg(cfg, cid)
    progress = max(1, min(4, int(b.get("progress") or 1)))
    db.execute("INSERT INTO courses(id, slot, status, progress, config, updated_at) VALUES (?,?, 'draft', ?, ?, ?)",
               (cid, slot, progress, db.dumps(cfg), now_iso()))
    for n in b.get("notices") or []:
        db.execute("INSERT INTO notices(course_id, title, body, pinned, date, created_at) VALUES (?,?,?,?,?,?)",
                   (cid, str(n.get("title") or "")[:200], str(n.get("body") or ""), int(bool(n.get("pinned"))), str(n.get("date") or now_iso()[:10]), now_iso()))
    return course_summary(db.one("SELECT * FROM courses WHERE id = ?", (cid,)))


@route("PUT", r"/api/admin/courses/([a-z0-9-]+)", auth="admin")
def h_admin_course_update(req, cid):
    row = course_row(cid)
    b = req.json_body()
    cfg = clean_course_cfg(b.get("config") or row["cfg"], cid)
    progress = max(row["progress"], min(4, int(b.get("progress") or 0)))
    if row["status"] == "published" and validate_course(cfg, cid):
        raise HTTPError(400, "공개 중인 과목은 필수 항목을 비울 수 없습니다: " + ", ".join(validate_course(cfg, cid)))
    db.execute("UPDATE courses SET config = ?, progress = ?, updated_at = ? WHERE id = ?", (db.dumps(cfg), progress, now_iso(), cid))
    if row["status"] == "published":
        ping(cid, "course")
    return course_summary(db.one("SELECT * FROM courses WHERE id = ?", (cid,)))


@route("POST", r"/api/admin/courses/([a-z0-9-]+)/publish", auth="admin")
def h_admin_publish(req, cid):
    row = course_row(cid)
    publish = bool(req.json_body().get("publish"))
    if publish:
        if row["progress"] < 4:
            raise HTTPError(400, "등록 단계를 순서대로 모두 마친 뒤 공개할 수 있습니다.")
        probs = validate_course(row["cfg"], cid)
        if probs:
            raise HTTPError(400, "필수 항목을 채우세요: " + ", ".join(probs))
    db.execute("UPDATE courses SET status = ?, updated_at = ? WHERE id = ?", ("published" if publish else "draft", now_iso(), cid))
    ping(cid, "course")
    return course_summary(db.one("SELECT * FROM courses WHERE id = ?", (cid,)))


@route("GET", r"/api/admin/courses/([a-z0-9-]+)/enrollments", auth="admin")
def h_admin_enrollments(req, cid):
    course_row(cid)
    rows = db.query("SELECT e.*, u.name, u.email, u.student_no FROM enrollments e JOIN users u ON u.id = e.user_id WHERE e.course_id = ? ORDER BY e.id", (cid,))
    return {"enrollments": [{"id": r["id"], "userId": r["user_id"], "name": r["name"], "email": r["email"], "studentNo": r["student_no"],
                             "status": r["status"], "form": db.loads(r["form"], {}), "createdAt": r["created_at"], "decidedAt": r["decided_at"]} for r in rows]}


@route("POST", r"/api/admin/enrollments/(\d+)", auth="admin")
def h_admin_decide(req, eid):
    status = req.json_body().get("status")
    if status not in ("pending", "approved", "rejected"):
        raise HTTPError(400, "상태 값이 올바르지 않습니다.")
    e = db.one("SELECT * FROM enrollments WHERE id = ?", (eid,))
    if not e:
        raise HTTPError(404, "신청 내역을 찾을 수 없습니다.")
    db.execute("UPDATE enrollments SET status = ?, decided_at = ? WHERE id = ?", (status, now_iso(), eid))
    ping(e["course_id"], "enroll")
    return {"ok": True}


@route("GET", r"/api/admin/courses/([a-z0-9-]+)/notices", auth="admin")
def h_admin_notices(req, cid):
    course_row(cid)
    return {"notices": [{"id": n["id"], "title": n["title"], "body": n["body"], "pinned": bool(n["pinned"]), "date": n["date"]}
                        for n in db.query("SELECT * FROM notices WHERE course_id = ? ORDER BY pinned DESC, date DESC, id DESC", (cid,))]}


def notice_fields(b):
    title = str(b.get("title") or "").strip()[:200]
    body = str(b.get("body") or "").strip()
    if not title or not body:
        raise HTTPError(400, "공지 제목과 내용을 입력하세요.")
    date = str(b.get("date") or now_iso()[:10])[:10]
    if not schedule.parse_date(date):
        raise HTTPError(400, "날짜 형식은 YYYY-MM-DD 입니다.")
    return title, body, int(bool(b.get("pinned"))), date


@route("POST", r"/api/admin/courses/([a-z0-9-]+)/notices", auth="admin")
def h_admin_notice_create(req, cid):
    course_row(cid)
    title, body, pinned, date = notice_fields(req.json_body())
    nid = db.execute("INSERT INTO notices(course_id, title, body, pinned, date, created_at) VALUES (?,?,?,?,?,?)", (cid, title, body, pinned, date, now_iso()))
    ping(cid, "notice")
    return {"ok": True, "id": nid}


@route("PUT", r"/api/admin/notices/(\d+)", auth="admin")
def h_admin_notice_update(req, nid):
    n = db.one("SELECT * FROM notices WHERE id = ?", (nid,))
    if not n:
        raise HTTPError(404, "공지를 찾을 수 없습니다.")
    title, body, pinned, date = notice_fields(req.json_body())
    db.execute("UPDATE notices SET title=?, body=?, pinned=?, date=? WHERE id=?", (title, body, pinned, date, nid))
    ping(n["course_id"], "notice")
    return {"ok": True}


@route("DELETE", r"/api/admin/notices/(\d+)", auth="admin")
def h_admin_notice_delete(req, nid):
    n = db.one("SELECT * FROM notices WHERE id = ?", (nid,))
    if not n:
        raise HTTPError(404, "공지를 찾을 수 없습니다.")
    db.execute("DELETE FROM notices WHERE id = ?", (nid,))
    ping(n["course_id"], "notice")
    return {"ok": True}


def roster(cid):
    return db.query("SELECT u.id, u.name, u.email, u.student_no FROM enrollments e JOIN users u ON u.id = e.user_id WHERE e.course_id = ? AND e.status = 'approved' ORDER BY u.student_no, u.name", (cid,))


@route("GET", r"/api/admin/courses/([a-z0-9-]+)/attendance", auth="admin")
def h_admin_attendance(req, cid):
    cfg = course_row(cid)["cfg"]
    sch = schedule.schedule(cfg)
    rec = {}
    for a in db.query("SELECT * FROM attendance WHERE course_id = ?", (cid,)):
        rec.setdefault(str(a["user_id"]), {})[a["session_key"]] = {"status": a["status"], "at": a["at"], "byAdmin": bool(a["by_admin"])}
    return {"sessions": [{"key": s["key"], "week": s["week"], "start": iso(s["start"])} for s in sch["sessions"]],
            "students": [{"userId": s["id"], "name": s["name"], "studentNo": s["student_no"]} for s in roster(cid)],
            "records": rec, "now": now_iso()}


@route("POST", r"/api/admin/courses/([a-z0-9-]+)/attendance", auth="admin")
def h_admin_attendance_set(req, cid):
    cfg = course_row(cid)["cfg"]
    b = req.json_body()
    uid, key, status = b.get("userId"), str(b.get("sessionKey") or ""), b.get("status")
    if not schedule.find_session(cfg, key):
        raise HTTPError(404, "이 과목의 수업이 아닙니다.")
    e = enrollment(cid, uid)
    if not e or e["status"] != "approved":
        raise HTTPError(400, "이 과목의 수강생이 아닙니다.")
    if status in (None, ""):
        db.execute("DELETE FROM attendance WHERE course_id = ? AND user_id = ? AND session_key = ?", (cid, uid, key))
    elif status in ("present", "late", "absent", "excused"):
        db.execute("INSERT INTO attendance(course_id, user_id, session_key, status, at, by_admin) VALUES (?,?,?,?,?,1) "
                   "ON CONFLICT(course_id, user_id, session_key) DO UPDATE SET status = excluded.status, by_admin = 1",
                   (cid, uid, key, status, now_iso()))
    else:
        raise HTTPError(400, "출석 상태 값이 올바르지 않습니다.")
    ping(cid, "attendance")
    return {"ok": True}


@route("GET", r"/api/admin/courses/([a-z0-9-]+)/submissions", auth="admin")
def h_admin_submissions(req, cid):
    cfg = course_row(cid)["cfg"]
    titles = {a["id"]: a for a in schedule.schedule(cfg)["assignments"]}
    rows = db.query("SELECT s.*, u.name, u.student_no FROM submissions s JOIN users u ON u.id = s.user_id WHERE s.course_id = ? ORDER BY s.assignment_id, u.student_no", (cid,))
    out = []
    for r in rows:
        fb = db.one("SELECT id, status FROM ai_results WHERE course_id = ? AND kind = 'writing_feedback' AND target_id = ? ORDER BY id DESC LIMIT 1", (cid, str(r["id"])))
        a = titles.get(r["assignment_id"]) or {}
        out.append({"id": r["id"], "assignmentId": r["assignment_id"], "assignment": a.get("title") or r["assignment_id"], "week": a.get("week"),
                    "userId": r["user_id"], "name": r["name"], "studentNo": r["student_no"], "kind": r["kind"], "fileName": r["file_name"],
                    "size": r["size"], "text": r["text_body"], "late": bool(r["late"]), "count": r["count"], "submittedAt": r["submitted_at"],
                    "checks": db.loads(r["checks"], []), "feedback": {"id": fb["id"], "status": fb["status"]} if fb else None})
    return {"submissions": out, "assignments": [{"id": a["id"], "title": a["title"], "week": a["week"], "due": iso(a["due"]), "type": a["type"]} for a in titles.values()]}


@route("GET", r"/api/admin/courses/([a-z0-9-]+)/ai", auth="admin")
def h_admin_ai(req, cid):
    course_row(cid)
    kind = (req.query.get("kind") or [""])[0]
    sql = "SELECT a.*, u.name FROM ai_results a LEFT JOIN users u ON u.id = a.user_id WHERE a.course_id = ?"
    args = [cid]
    if kind:
        sql += " AND a.kind = ?"
        args.append(kind)
    rows = db.query(sql + " ORDER BY a.id DESC LIMIT 300", args)
    return {"results": [dict(ai_view(r, admin=True), userName=r["name"]) for r in rows], "ai": {"mode": ai.mode(), "model": ai.model_label()}}


@route("PUT", r"/api/admin/ai/(\d+)", auth="admin")
def h_admin_ai_review(req, rid):
    r = db.one("SELECT * FROM ai_results WHERE id = ?", (rid,))
    if not r:
        raise HTTPError(404, "AI 결과를 찾을 수 없습니다.")
    b = req.json_body()
    status = b.get("status") or r["status"]
    if status not in ("draft", "published", "hidden"):
        raise HTTPError(400, "상태 값이 올바르지 않습니다.")
    reviewed = db.dumps(b["output"]) if isinstance(b.get("output"), dict) else r["reviewed_output"]
    db.execute("UPDATE ai_results SET reviewed_output = ?, status = ?, reviewer_id = ?, reviewed_at = ? WHERE id = ?",
               (reviewed, status, req.user["id"], now_iso(), rid))
    if r["kind"] == "classify" and isinstance(b.get("output"), dict) and b["output"].get("topic"):
        db.execute("UPDATE posts SET topic = ? WHERE id = ? AND course_id = ?", (b["output"]["topic"], r["target_id"], r["course_id"]))
    ping(r["course_id"], "ai")
    return {"ok": True}


@route("POST", r"/api/admin/courses/([a-z0-9-]+)/ai/evaluate", auth="admin")
def h_admin_evaluate(req, cid):
    cfg = course_row(cid)["cfg"]
    require_ai(cfg)
    rubric = ai_cfg(cfg)["rubric"]
    made = 0
    for s in roster(cid)[:80]:
        posts = db.query("SELECT * FROM posts WHERE course_id = ? AND user_id = ? ORDER BY id", (cid, s["id"]))
        try:
            res = ai.evaluate_participation(rubric, s["name"], posts)
        except ai.AIError as e:
            raise HTTPError(502, f"{s['name']} 학생 분석 중 오류: {e}")
        scope = {"source": "토론 게시판", "student": s["name"], "count": len(posts),
                 "items": [f"#{p['id']}" for p in posts], "fields": "본인이 쓴 게시글·댓글",
                 "from": posts[0]["created_at"][:10] if posts else "", "to": posts[-1]["created_at"][:10] if posts else "",
                 "criteria": [r.get("criterion") for r in rubric] or ["참여도"]}
        ai_record(cid, "board_eval", scope, res, "student", s["id"], s["id"])
        made += 1
    ping(cid, "ai")
    return {"ok": True, "count": made}


@route("PUT", r"/api/admin/posts/(\d+)", auth="admin")
def h_admin_post_topic(req, pid):
    p = db.one("SELECT * FROM posts WHERE id = ?", (pid,))
    if not p:
        raise HTTPError(404, "게시글을 찾을 수 없습니다.")
    db.execute("UPDATE posts SET topic = ? WHERE id = ?", (str(req.json_body().get("topic") or "")[:60] or None, pid))
    ping(p["course_id"], "board")
    return {"ok": True}


@route("DELETE", r"/api/admin/posts/(\d+)", auth="admin")
def h_admin_post_delete(req, pid):
    p = db.one("SELECT * FROM posts WHERE id = ?", (pid,))
    if not p:
        raise HTTPError(404, "게시글을 찾을 수 없습니다.")
    db.execute("DELETE FROM posts WHERE parent_id = ?", (pid,))
    db.execute("DELETE FROM posts WHERE id = ?", (pid,))
    ping(p["course_id"], "board")
    return {"ok": True}


@route("GET", r"/api/admin/courses/([a-z0-9-]+)/export\.xlsx", auth="admin")
def h_admin_export(req, cid):
    row = course_row(cid)
    cfg = row["cfg"]
    sch = schedule.schedule(cfg)
    fields = ((site_content() or {}).get("enrollment") or {}).get("fields") or DEFAULT_FIELDS
    fnames = [f for f in fields if f.get("type") not in ("password",)]
    STATUS = {"pending": "승인 대기", "approved": "승인", "rejected": "반려"}
    ens = db.query("SELECT e.*, u.name, u.email, u.student_no FROM enrollments e JOIN users u ON u.id = e.user_id WHERE e.course_id = ? ORDER BY e.id", (cid,))
    apply_rows = [["신청일시", "상태", "계정 이름", "계정 이메일"] + [f.get("label", f["name"])[:30] for f in fnames]]
    for e in ens:
        form = db.loads(e["form"], {})
        apply_rows.append([e["created_at"], STATUS.get(e["status"], e["status"]), e["name"], e["email"]] +
                          [("동의" if form.get(f["name"]) else "미동의") if f.get("type") == "checkbox" else form.get(f["name"], "") for f in fnames])
    ro = roster(cid)
    roster_rows = [["번호", "이름", "학번", "이메일", "학과", "학년"]]
    forms = {e["user_id"]: db.loads(e["form"], {}) for e in ens}
    for i, s in enumerate(ro, start=1):
        f = forms.get(s["id"], {})
        roster_rows.append([i, s["name"], s["student_no"], s["email"], f.get("dept", ""), f.get("grade", "")])
    att = {}
    for a in db.query("SELECT * FROM attendance WHERE course_id = ?", (cid,)):
        att.setdefault(a["user_id"], {})[a["session_key"]] = a["status"]
    AST = {"present": "출석", "late": "지각", "absent": "결석", "excused": "공결"}
    n = schedule.now()
    past = [s for s in sch["sessions"] if s["start"] <= n]
    att_rows = [["이름", "학번"] + [f"{s['week']}주 {s['start']:%m/%d}" for s in sch["sessions"]] + ["출석", "결석", "출석률(지난 수업)"]]
    for s in ro:
        rec = att.get(s["id"], {})
        cells = [AST.get(rec.get(x["key"]), "" if x["start"] > n else "결석") for x in sch["sessions"]]
        pres = sum(1 for x in past if rec.get(x["key"]) in ("present", "late", "excused"))
        att_rows.append([s["name"], s["student_no"]] + cells + [pres, len(past) - pres, f"{round(pres / len(past) * 100) if past else 0}%"])
    subs = {}
    for r in db.query("SELECT * FROM submissions WHERE course_id = ?", (cid,)):
        subs[(r["assignment_id"], r["user_id"])] = r
    task_rows = [["이름", "학번"] + [f"{a['week']}주 {a['title']}" for a in sch["assignments"]]]
    for s in ro:
        cells = []
        for a in sch["assignments"]:
            r = subs.get((a["id"], s["id"]))
            cells.append(f"제출{'(지각)' if r['late'] else ''} {r['submitted_at'][:16].replace('T', ' ')}" if r else ("미제출" if a["due"] <= n else ""))
        task_rows.append([s["name"], s["student_no"]] + cells)
    notice_rows = [["날짜", "고정", "제목", "내용"]] + [[x["date"], "고정" if x["pinned"] else "", x["title"], x["body"]]
                                                   for x in db.query("SELECT * FROM notices WHERE course_id = ? ORDER BY date", (cid,))]
    data = xlsx.build([("수강생 명단", roster_rows), ("신청 내역", apply_rows), ("출석", att_rows), ("과제 제출", task_rows), ("공지", notice_rows)])
    name = f"{cfg.get('code') or cid}_{cfg.get('name', '')}_운영자료_{n:%Y%m%d}.xlsx"
    req.send_bytes(data, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", name)


@route("PUT", r"/api/admin/site", auth="admin")
def h_admin_site(req):
    site = req.json_body().get("site")
    if not isinstance(site, dict):
        raise HTTPError(400, "사이트 콘텐츠 형식이 올바르지 않습니다.")
    site = {k: v for k, v in site.items() if k not in ("courses", "clock")}
    db.execute("INSERT INTO site(id, content, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at",
               (db.dumps(site), now_iso()))
    return {"ok": True}


@route("GET", r"/api/admin/site/export", auth="admin")
def h_admin_site_export(req):
    courses = []
    for r in db.query("SELECT * FROM courses ORDER BY slot"):
        cfg = db.loads(r["config"], {})
        notices = [{"title": n["title"], "body": n["body"], "pinned": bool(n["pinned"]), "date": n["date"]}
                   for n in db.query("SELECT * FROM notices WHERE course_id = ? ORDER BY date", (r["id"],))]
        courses.append({"id": r["id"], "slot": r["slot"], "status": r["status"], "progress": r["progress"], "config": cfg, "notices": notices})
    data = {"format": "eni-public-content", "version": 1, "exportedAt": now_iso(),
            "note": "공개 콘텐츠 설정(사이트 문구·과목 설정·공지)만 들어 있으며 수강생 개인정보·제출물은 포함하지 않습니다.",
            "site": site_content(), "courses": courses}
    body = json.dumps(data, ensure_ascii=False, indent=2).encode()
    req.send_bytes(body, "application/json; charset=utf-8", f"eni-public-content-{schedule.now():%Y%m%d}.json")


@route("POST", r"/api/admin/site/import", auth="admin")
def h_admin_site_import(req):
    data = req.json_body()
    if data.get("format") != "eni-public-content":
        raise HTTPError(400, "이 사이트에서 내보낸 공개 콘텐츠 설정 파일이 아닙니다.")
    courses = data.get("courses") or []
    if len(courses) > MAX_SLOTS:
        raise HTTPError(400, f"교과목은 {MAX_SLOTS}개까지만 불러올 수 있습니다.")
    for c in courses:
        if not ID_RE.match(str(c.get("id") or "")) or c.get("slot") not in range(1, MAX_SLOTS + 1):
            raise HTTPError(400, "과목 ID 또는 칸 번호가 올바르지 않습니다.")
        other = db.one("SELECT id FROM courses WHERE slot = ? AND id != ?", (c["slot"], c["id"]))
        if other:
            raise HTTPError(400, f"{c['slot']}번 칸은 이미 다른 과목({other['id']})이 쓰고 있습니다.")
    slots = sorted([c["slot"] for c in courses] + [r["slot"] for r in db.query("SELECT slot FROM courses") if r["slot"] not in [c["slot"] for c in courses]])
    if slots != list(range(1, len(slots) + 1)):
        raise HTTPError(400, "과목 칸은 1번부터 빈칸 없이 이어져야 합니다.")
    if isinstance(data.get("site"), dict):
        db.execute("INSERT INTO site(id, content, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at",
                   (db.dumps(data["site"]), now_iso()))
    for c in courses:
        cfg = clean_course_cfg(c.get("config") or {}, c["id"])
        existing = db.one("SELECT status FROM courses WHERE id = ?", (c["id"],))
        wanted = c.get("status") or (existing["status"] if existing else "draft")  # 파일에 상태가 없으면 지금 상태 유지
        status = "published" if wanted == "published" and not validate_course(cfg, c["id"]) else "draft"
        progress = max(0, min(4, int(c.get("progress") or 4)))
        if existing:
            db.execute("UPDATE courses SET slot=?, status=?, progress=?, config=?, updated_at=? WHERE id=?", (c["slot"], status, progress, db.dumps(cfg), now_iso(), c["id"]))
        else:
            db.execute("INSERT INTO courses(id, slot, status, progress, config, updated_at) VALUES (?,?,?,?,?,?)", (c["id"], c["slot"], status, progress, db.dumps(cfg), now_iso()))
        if isinstance(c.get("notices"), list):
            db.execute("DELETE FROM notices WHERE course_id = ?", (c["id"],))
            for n in c["notices"]:
                db.execute("INSERT INTO notices(course_id, title, body, pinned, date, created_at) VALUES (?,?,?,?,?,?)",
                           (c["id"], str(n.get("title") or "")[:200], str(n.get("body") or ""), int(bool(n.get("pinned"))), str(n.get("date") or now_iso()[:10])[:10], now_iso()))
        ping(c["id"], "course")
    return {"ok": True, "courses": len(courses)}


# ================================================================ 회원 관리(관리자)
def member_view(u):
    n = db.one("SELECT COUNT(*) n FROM enrollments WHERE user_id = ?", (u["id"],))["n"]
    return {"id": u["id"], "createdAt": u["created_at"], "name": u["name"], "university": u.get("university") or "",
            "dept": u.get("dept") or "", "studentNo": u["student_no"] or "", "phone": u.get("phone") or "",
            "email": u["email"], "status": u.get("status") or "approved", "approvedAt": u.get("approved_at"), "enrollments": n}


def member_row(uid):
    u = db.one("SELECT * FROM users WHERE id = ? AND role = 'student'", (int(uid),))
    if not u:
        raise HTTPError(404, "회원을 찾을 수 없습니다.")
    return u


@route("GET", r"/api/admin/members", auth="admin")
def h_admin_members(req):
    rows = db.query("SELECT * FROM users WHERE role = 'student' ORDER BY created_at DESC, id DESC")
    return {"members": [member_view(u) for u in rows]}


@route("POST", r"/api/admin/members/(\d+)/approve", auth="admin")
def h_admin_member_approve(req, uid):
    u = member_row(uid)
    approve = req.json_body().get("approved", True) is not False
    if approve:
        db.execute("UPDATE users SET status = 'approved', approved_at = ? WHERE id = ?", (now_iso(), u["id"]))
    else:  # 승인 취소: 다시 대기 상태로 돌리고 로그인 세션을 끊음
        db.transaction([("UPDATE users SET status = 'pending', approved_at = NULL WHERE id = ?", (u["id"],)),
                        ("DELETE FROM sessions WHERE user_id = ?", (u["id"],))])
    broker.publish("admin", {"type": "member"})
    return {"member": member_view(member_row(uid))}


@route("PUT", r"/api/admin/members/(\d+)", auth="admin")
def h_admin_member_update(req, uid):
    u = member_row(uid)
    b = req.json_body()
    v, errors = clean_member(b, uid=u["id"])
    pw = str(b.get("password") or "")
    if pw and len(pw) < 8:
        errors["password"] = "새 비밀번호는 8자 이상이어야 합니다."
    if errors:
        req.send_json(400, {"error": "회원 정보를 다시 확인하세요.", "fields": errors})
        return None
    stmts = [("UPDATE users SET name=?, university=?, dept=?, student_no=?, phone=?, email=? WHERE id=?",
              (v["name"], v["university"], v["dept"], v["studentNo"], v["phone"], v["email"], u["id"]))]
    if pw:  # 비밀번호 재설정 시 기존 로그인은 모두 끊음
        stmts += [("UPDATE users SET password_hash=? WHERE id=?", (hash_pw(pw), u["id"])),
                  ("DELETE FROM sessions WHERE user_id = ?", (u["id"],))]
    try:
        db.transaction(stmts)
    except Exception:
        req.send_json(400, {"error": "회원 정보를 다시 확인하세요.", "fields": {"email": "이미 가입된 이메일입니다."}})
        return None
    broker.publish("admin", {"type": "member"})
    return {"member": member_view(member_row(uid))}


@route("DELETE", r"/api/admin/members/(\d+)", auth="admin")
def h_admin_member_delete(req, uid):
    u = member_row(uid)  # 관리자 계정은 member_row 에서 걸러져 삭제할 수 없음
    i = u["id"]
    files = [r["file_path"] for r in db.query("SELECT file_path FROM submissions WHERE user_id = ? AND file_path IS NOT NULL", (i,))]
    courses = [r["course_id"] for r in db.query("SELECT DISTINCT course_id FROM enrollments WHERE user_id = ?", (i,))]
    mine = "SELECT id FROM posts WHERE user_id = ?"
    db.transaction([
        ("DELETE FROM sessions WHERE user_id = ?", (i,)),
        ("DELETE FROM notice_reads WHERE user_id = ?", (i,)),
        ("DELETE FROM attendance WHERE user_id = ?", (i,)),
        ("DELETE FROM votes WHERE user_id = ?", (i,)),
        ("DELETE FROM ai_results WHERE user_id = ?", (i,)),
        ("DELETE FROM ai_results WHERE target_type = 'submission' AND target_id IN (SELECT CAST(id AS TEXT) FROM submissions WHERE user_id = ?)", (i,)),
        ("DELETE FROM submissions WHERE user_id = ?", (i,)),
        ("DELETE FROM posts WHERE parent_id IN (" + mine + ")", (i,)),  # 이 회원 글에 달린 답글
        ("DELETE FROM posts WHERE user_id = ?", (i,)),
        ("DELETE FROM enrollments WHERE user_id = ?", (i,)),
        ("DELETE FROM users WHERE id = ?", (i,)),
    ])
    for p in files:
        full = os.path.realpath(os.path.join(db.UPLOAD_DIR, p)) if not os.path.isabs(p) else os.path.realpath(p)
        if full.startswith(os.path.realpath(db.UPLOAD_DIR) + os.sep) and os.path.isfile(full):
            try:
                os.remove(full)
            except OSError:
                pass
    for cid in courses:
        ping(cid, "member")
    broker.publish("admin", {"type": "member"})
    return {"ok": True}


# ================================================================ 실행
def ensure_admin():
    """환경변수 ADMIN_PASSWORD 로 관리자 계정을 만들거나 비밀번호를 맞춥니다(비밀번호는 브라우저 코드에 두지 않음)."""
    email = (os.environ.get("ADMIN_EMAIL") or "admin@eni.local").strip().lower()
    pw = os.environ.get("ADMIN_PASSWORD") or ""
    if not pw:
        if not db.one("SELECT id FROM users WHERE role = 'admin'"):
            print("[경고] ADMIN_PASSWORD 가 없어 관리자 모드에 들어갈 수 없습니다. server/.env 에 설정하세요.")
        return
    if len(pw) < 8:
        print("[경고] ADMIN_PASSWORD 는 8자 이상이어야 합니다. 관리자 계정을 만들지 않았습니다.")
        return
    if len(pw) < 12 or pw.isalnum():
        print("[주의] 관리자 비밀번호가 짧거나 단순합니다. 실제 운영 전에는 12자 이상, 기호를 섞은 값으로 바꾸세요.")
    u = db.one("SELECT * FROM users WHERE email = ?", (email,))
    if not u:
        db.execute("INSERT INTO users(email, name, student_no, password_hash, role, created_at, status, approved_at) VALUES (?, '관리자', '', ?, 'admin', ?, 'approved', ?)",
                   (email, hash_pw(pw), now_iso(), now_iso()))
        print(f"[알림] 관리자 계정을 만들었습니다: {email}")
    elif u["role"] != "admin" or not check_pw(pw, u["password_hash"]):
        # .env 의 비밀번호를 바꾸면 다음 실행 때 반영되고, 기존 관리자 로그인은 끊음
        db.transaction([("UPDATE users SET password_hash = ?, role = 'admin', status = 'approved' WHERE id = ?", (hash_pw(pw), u["id"])),
                        ("DELETE FROM sessions WHERE user_id = ?", (u["id"],))])
        print(f"[알림] 관리자 비밀번호를 환경변수 값으로 맞췄습니다: {email}")


def create_admin_cli():
    import getpass
    db.init()
    email = input("관리자 이메일: ").strip().lower()
    pw = getpass.getpass("비밀번호(8자 이상): ")
    if len(pw) < 8 or pw != getpass.getpass("비밀번호 확인: "):
        print("비밀번호가 짧거나 서로 다릅니다.")
        return
    if db.one("SELECT id FROM users WHERE email = ?", (email,)):
        db.execute("UPDATE users SET password_hash = ?, role = 'admin' WHERE email = ?", (hash_pw(pw), email))
        print("기존 계정을 관리자로 바꾸고 비밀번호를 재설정했습니다.")
    else:
        db.execute("INSERT INTO users(email, name, student_no, password_hash, role, created_at) VALUES (?, '관리자', '', ?, 'admin', ?)", (email, hash_pw(pw), now_iso()))
        print("관리자 계정을 만들었습니다.")


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "create-admin":
        return create_admin_cli()
    db.init()
    ensure_admin()
    host = os.environ.get("HOST") or ("0.0.0.0" if os.environ.get("PORT") else "127.0.0.1")
    port = int(os.environ.get("PORT") or 8000)
    srv = ThreadingHTTPServer((host, port), Handler)
    srv.daemon_threads = True
    print(f"에너지신산업개론 서버 실행 중: http://{host}:{port}  (AI: {ai.model_label()}, 지금: {now_iso()})")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
