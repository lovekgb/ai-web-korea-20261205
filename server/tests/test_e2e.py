"""서버 종단 점검: 교과목 등록 → 공개 → 수강 신청 → 승인 → 출석 → 과제 제출 → AI → 내보내기,
그리고 과목 간 데이터 분리·권한을 확인합니다.

실행:  python server/tests/test_e2e.py
- 임시 폴더에 새 DB를 만들어 별도 포트(8099)로 서버를 띄웁니다. 실제 데이터는 건드리지 않습니다.
- AI는 모의 모드(AI_MODE=mock), 시계는 2026-04-07 14:05(6주차 화요일 수업 중)로 고정합니다.
"""
import http.cookiejar
import io
import json
import os
import secrets
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.dirname(HERE)
ROOT = os.path.dirname(SERVER)
PORT = 8099
BASE = f"http://127.0.0.1:{PORT}"
ADMIN_EMAIL = "admin@test.local"
ADMIN_PW = "T-" + secrets.token_urlsafe(12)  # 이번 점검에서만 쓰는 임시 비밀번호
FAKE_KEY_MARK = "sk-ant-"  # 브라우저 파일에 API 키 형태 문자열이 없는지 확인

results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("  ✔ " if cond else "  ✘ ") + name + (f"  — {detail}" if detail and not cond else ""))
    return cond


class Client:
    def __init__(self):
        self.jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def req(self, method, path, body=None, raw=None, headers=None, csrf=True):
        h = dict(headers or {})
        data = None
        if raw is not None:
            data = raw
        elif body is not None:
            data = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        if csrf and method != "GET":
            h["X-ENI"] = "1"
        r = urllib.request.Request(BASE + path, data=data, method=method, headers=h)
        try:
            with self.op.open(r, timeout=20) as resp:
                b = resp.read()
                return resp.status, b, resp.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers

    def json(self, method, path, body=None, **kw):
        s, b, _ = self.req(method, path, body, **kw)
        try:
            return s, json.loads(b.decode() or "{}")
        except ValueError:
            return s, {"_raw": b[:200]}


def course_cfg(cid, name, days, start, ai_on, auto=False):
    return {
        "id": cid, "code": cid.upper(), "name": name, "semester": "2026-1", "startDate": start, "weeks": 15,
        "classDays": days, "time": {"start": "14:00", "end": "16:45"}, "location": "테스트관 101호",
        "capacity": 30, "enrollOpen": True, "autoApprove": auto, "allowLate": False,
        "attendance": {"openBeforeMin": 10, "closeAfterMin": 20},
        "polls": [{"id": f"{cid}-p1", "question": "좋아하는 에너지원?", "options": ["태양광", "수소", "풍력"]}],
        "ai": {"enabled": ai_on, "boardTopics": ["수소", "태양광", "정책", "기타"],
               "rubric": [{"criterion": "참여도", "description": "꾸준히 참여"}], "feedbackRelease": "after_review"},
        "curriculum": [
            {"week": 2, "title": "에너지 개요", "assignment": {"title": "개요 보고서", "accept": ".pdf"}},
            {"week": 6, "title": "수소 경제", "assignment": {"title": "수소 보고서", "accept": ".pdf,.txt",
                                                          "checklist": [{"text": "학번 기재", "required": True}, {"text": "참고문헌", "required": False}]}},
            {"week": 7, "title": "에세이", "assignment": {"title": "에너지 전환 에세이", "type": "writing", "minChars": 50, "maxChars": 2000,
                                                       "rubric": [{"criterion": "논지", "description": "주장이 분명한가"}]}},
        ],
    }


def form(name, sno, email):
    return {"name": name, "studentId": sno, "dept": "에너지공학과", "grade": "2학년", "email": email,
            "motive": "에너지 신산업 분야를 깊이 공부하고 싶어서 신청합니다.", "agree": True}


def profile(name, sno, email, phone="010-1234-5678"):
    return {"name": name, "university": "고려대학교", "dept": "에너지공학과", "studentNo": sno, "phone": phone,
            "email": email, "password": "pw-" + sno, "agree": True}


def join(cl, admin, name, sno, email, phone="01012345678"):
    """회원가입 → 관리자 승인 → 로그인 (승인 전 로그인 거부도 확인)."""
    s, d = cl.json("POST", "/api/auth/signup", profile(name, sno, email, phone))
    assert s == 200 and d["status"] == "pending", d
    s, d = cl.json("POST", "/api/auth/login", {"email": email, "password": "pw-" + sno})
    assert s == 403, (s, d)
    mid = [m for m in admin.json("GET", "/api/admin/members")[1]["members"] if m["email"] == email][0]["id"]
    s, _ = admin.json("POST", f"/api/admin/members/{mid}/approve", {})
    assert s == 200
    s, d = cl.json("POST", "/api/auth/login", {"email": email, "password": "pw-" + sno})
    assert s == 200, d
    return mid


def sse_listen(path, out, stop):
    try:
        with urllib.request.urlopen(BASE + path, timeout=10) as r:
            while not stop.is_set():
                line = r.readline().decode()
                if line.startswith("data:"):
                    out.append(json.loads(line[5:]))
                    return
    except Exception as e:  # noqa: BLE001
        out.append({"error": str(e)})


def main():
    tmp = tempfile.mkdtemp(prefix="eni-test-")
    env = dict(os.environ, ENI_DATA_DIR=tmp, PORT=str(PORT), HOST="127.0.0.1", ADMIN_EMAIL=ADMIN_EMAIL, ADMIN_PASSWORD=ADMIN_PW,
               AI_MODE="mock", SITE_CLOCK_NOW="2026-04-07T14:05:00", ENI_QUIET="1", ANTHROPIC_API_KEY="", PYTHONIOENCODING="utf-8")
    proc = subprocess.Popen([sys.executable, os.path.join(SERVER, "app.py")], env=env, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(BASE + "/api/health", timeout=1)
                break
            except Exception:  # noqa: BLE001
                time.sleep(0.2)
        run()
    finally:
        proc.terminate()
        try:
            out = proc.communicate(timeout=5)[0].decode("utf-8", "replace")
        except Exception:  # noqa: BLE001
            out = ""
        if "Traceback" in out:
            print("\n[서버 오류 로그]\n" + out[-3000:])
    ok = sum(1 for r in results if r[1])
    print(f"\n결과: {ok}/{len(results)} 통과")
    sys.exit(0 if ok == len(results) else 1)


def run():
    anon, admin, A, B = Client(), Client(), Client(), Client()

    print("\n[1] 공개 파일·보안 기본")
    s, h = anon.json("GET", "/api/health")
    check("서버 상태 확인", s == 200 and h.get("ok"), h)
    check("서버 시계 고정(점검용)", h.get("now", "").startswith("2026-04-07T14:0"), h.get("now"))
    for p in ["/server/app.py", "/server/.env", "/server/.env.example", "/server/data/eni.sqlite3", "/.gitignore", "/js/../server/app.py", "/README.md"]:
        s, _, _ = anon.req("GET", p)
        check(f"비공개 파일 차단 {p}", s == 404, s)
    s, b, hd = anon.req("GET", "/admin.html")
    check("관리자 화면 파일 제공", s == 200)
    s1, b1, _ = anon.req("GET", "/")
    s2, b2, _ = anon.req("GET", "/course.html?id=eni101")
    check("교수자 홈·과목 상세 페이지 제공", s1 == 200 and b'data-page="home"' in b1 and s2 == 200 and b'data-page="course"' in b2, (s1, s2))
    check("보안 헤더(CSP) 적용", "default-src 'self'" in (hd.get("Content-Security-Policy") or ""))
    leaks = []
    for d, _, files in os.walk(ROOT):
        if os.sep + "server" in d or os.sep + ".claude" in d:
            continue
        for f in files:
            if f.endswith((".js", ".html", ".css")):
                t = open(os.path.join(d, f), encoding="utf-8", errors="ignore").read()
                if ADMIN_PW in t or FAKE_KEY_MARK in t or "ANTHROPIC_API_KEY=" in t:
                    leaks.append(f)
    check("브라우저 파일에 관리자 비밀번호·API 키 없음", not leaks, leaks)

    print("\n[2] 관리자 인증(관리자 모드: 비밀번호만)")
    s, _ = admin.json("POST", "/api/auth/admin-login", {"password": ADMIN_PW}, csrf=False)
    check("CSRF 헤더 없는 요청 거부", s == 403, s)
    s, _ = admin.json("POST", "/api/auth/admin-login", {"password": "wrong-password"})
    check("틀린 관리자 비밀번호 거부", s == 401, s)
    s, _ = admin.json("POST", "/api/auth/login", {"email": ADMIN_EMAIL, "password": ADMIN_PW})
    check("관리자는 학생 로그인 창으로 로그인 불가", s == 403, s)
    s, d = admin.json("POST", "/api/auth/admin-login", {"password": ADMIN_PW})
    check("관리자 비밀번호로 관리자 모드 로그인", s == 200 and d["user"]["role"] == "admin", d)
    cookie = [c for c in admin.jar if c.name == "eni_session"]
    check("세션 쿠키 HttpOnly", cookie and cookie[0].has_nonstandard_attr("HttpOnly"))
    s, _ = anon.json("GET", "/api/admin/courses")
    check("비로그인 관리자 API 거부", s == 401, s)
    import http.client
    conn = http.client.HTTPConnection("127.0.0.1", PORT, timeout=10)
    conn.request("POST", "/api/auth/logout", body="{}", headers={"X-ENI": "1", "Content-Type": "application/json"})
    conn.getresponse().read()
    conn.request("POST", "/api/auth/login", body=json.dumps({"email": "nobody@test.local", "password": "x"}), headers={"X-ENI": "1", "Content-Type": "application/json"})
    r2 = conn.getresponse()
    r2.read()
    conn.close()
    check("같은 연결로 이어진 요청도 정상 처리(keep-alive)", r2.status == 401, r2.status)

    print("\n[3] 교과목 순차 등록·공개")
    s, d = admin.json("POST", "/api/admin/courses", {"slot": 2, "config": course_cfg("eda201", "데이터분석", ["mon", "wed"], "2026-03-02", False, True)})
    check("2번 칸 먼저 등록 불가(순서 강제)", s == 400, d)
    s, d = admin.json("POST", "/api/admin/courses", {"slot": 1, "config": course_cfg("eni101", "에너지신산업개론", ["tue"], "2026-03-03", True)})
    check("1번 과목 등록", s == 200 and d["status"] == "draft", d)
    s, d = admin.json("POST", "/api/admin/courses/eni101/publish", {"publish": True})
    check("단계를 마치기 전 공개 불가", s == 400, d)
    for step in (2, 3, 4):
        s, d = admin.json("PUT", "/api/admin/courses/eni101", {"config": d.get("config") or course_cfg("eni101", "에너지신산업개론", ["tue"], "2026-03-03", True), "progress": step})
    check("2~4단계 저장", s == 200 and d["progress"] == 4, d.get("progress"))
    s, d = admin.json("POST", "/api/admin/courses/eni101/publish", {"publish": True})
    check("1번 과목 공개", s == 200 and d["status"] == "published", d)
    s, d = admin.json("POST", "/api/admin/courses", {"slot": 2, "config": course_cfg("eda201", "데이터분석", ["mon", "wed"], "2026-03-02", False, True), "progress": 4})
    check("2번 과목 등록", s == 200, d)
    s, d = anon.json("GET", "/api/public/site")
    check("비공개(초안) 과목은 사이트에 안 보임", [c["id"] for c in d["courses"]] == ["eni101"], [c["id"] for c in d["courses"]])
    check("공개 정보에 AI 평가 기준 비노출", "rubric" not in json.dumps(d["courses"][0].get("ai")), d["courses"][0].get("ai"))
    s, d = admin.json("POST", "/api/admin/courses/eda201/publish", {"publish": True})
    check("2번 과목 공개", s == 200, d)
    s, d = admin.json("POST", "/api/admin/courses/eni101/notices", {"title": "개강 안내", "body": "교재를 준비하세요.", "pinned": True})
    check("공지 등록", s == 200, d)
    admin.json("POST", "/api/admin/courses/eda201/notices", {"title": "데이터분석 전용 공지", "body": "B만 봐야 함"})

    print("\n[4] 회원가입·관리자 승인")
    s, d = A.json("POST", "/api/enroll", {"courseId": "eni101", "form": form("김학생", "2026000001", "a@test.local")})
    check("비회원(로그인 전) 수강 신청 거부", s == 401, d)
    bad = dict(profile("김학생", "2026000001", "a@test.local"), phone="12345", university="", agree=False)
    s, d = A.json("POST", "/api/auth/signup", bad)
    f = d.get("fields") or {}
    check("가입 정보 서버 검증(휴대폰·대학·동의)", s == 400 and {"phone", "university", "agree"} <= set(f), f)
    s, d = A.json("POST", "/api/auth/signup", profile("김학생", "2026000001", "a@test.local", "01012345678"))
    check("회원가입 → 승인 대기", s == 200 and d["status"] == "pending", d)
    s, d = A.json("POST", "/api/auth/signup", profile("김복제", "2026000099", "A@test.local"))
    check("같은 이메일 중복 가입 거부", s == 400 and "email" in (d.get("fields") or {}), d)
    s, d = A.json("POST", "/api/auth/login", {"email": "a@test.local", "password": "pw-2026000001"})
    check("승인 전 로그인 거부(안내 문구)", s == 403 and "승인" in d.get("error", ""), d)
    s, d = anon.json("GET", "/api/admin/members")
    check("비로그인 회원 목록 거부", s == 401, s)
    s, d = admin.json("GET", "/api/admin/members")
    ma = [m for m in d.get("members", []) if m["email"] == "a@test.local"]
    check("회원관리 표 항목(일시·성명·대학·학과·학번·휴대폰·이메일)", ma and all(ma[0].get(k) for k in ("createdAt", "name", "university", "dept", "studentNo", "phone", "email"))
          and ma[0]["phone"] == "010-1234-5678" and ma[0]["status"] == "pending", ma)
    s, _ = A.json("POST", f"/api/admin/members/{ma[0]['id']}/approve", {})
    check("비회원이 스스로 승인 불가", s == 401, s)
    s, d = admin.json("POST", f"/api/admin/members/{ma[0]['id']}/approve", {})
    check("관리자 가입 승인", s == 200 and d["member"]["status"] == "approved", d)
    s, d = A.json("POST", "/api/auth/login", {"email": "a@test.local", "password": "pw-2026000001"})
    check("승인 후 로그인", s == 200 and d["user"]["university"] == "고려대학교", d)
    s, d = A.json("GET", "/api/admin/members")
    check("학생은 회원 목록 볼 수 없음", s == 403, s)

    print("\n[4-2] 수강 신청·승인")
    s, d = A.json("POST", "/api/enroll", {"courseId": "eni101", "form": dict(form("김학생", "20260001", "a@test.local"), studentId="123")})
    check("서버 측 신청서 검증(학번 형식)", s == 400 and "studentId" in (d.get("fields") or {}), d)
    s, d = A.json("POST", "/api/enroll", {"courseId": "eni101", "form": form("김학생", "2026000001", "a@test.local")})
    check("학생 A 신청(로그인한 승인 회원)", s == 200 and d["enrollment"]["status"] == "pending", d)
    s, d = A.json("GET", "/api/course/eni101/me")
    check("승인 전에는 강의실 내용 없음", s == 200 and "notices" not in d, list(d))
    s, d = A.json("POST", "/api/course/eni101/attendance", {"sessionKey": "eni101-w6-2026-04-07"})
    check("승인 전 출석 거부", s == 403, d)
    s, d = admin.json("GET", "/api/admin/courses/eni101/enrollments")
    eid = d["enrollments"][0]["id"]
    check("신청서의 추가 항목(학과·동기) 보관", d["enrollments"][0]["form"].get("dept") == "에너지공학과", d["enrollments"][0]["form"])
    s, _ = A.json("POST", f"/api/admin/enrollments/{eid}", {"status": "approved"})
    check("학생이 스스로 승인 불가", s == 403, s)
    s, _ = admin.json("POST", f"/api/admin/enrollments/{eid}", {"status": "approved"})
    check("관리자 승인", s == 200)
    join(B, admin, "이학생", "2026000002", "b@test.local", "010-2222-3333")
    s, d = B.json("POST", "/api/enroll", {"courseId": "eda201", "form": form("이학생", "2026000002", "b@test.local")})
    check("학생 B 다른 과목 신청(자동 승인)", s == 200 and d["enrollment"]["status"] == "approved", d)
    s, d = A.json("POST", "/api/enroll", {"courseId": "eni101", "form": form("김학생", "2026000001", "a@test.local")})
    check("중복 신청 거부", s == 400, d)
    site = {"enrollment": {"fields": [
        {"name": "name", "label": "이름", "required": True},
        {"name": "studentId", "label": "학번", "required": True, "pattern": r"^\d{10}$"},
        {"name": "email", "label": "이메일", "type": "email", "required": True},
        {"name": "motive", "label": "신청 동기", "type": "textarea", "required": True, "minLength": 20}]}}
    s, _ = admin.json("PUT", "/api/admin/site", {"site": site})
    C = Client()
    join(C, admin, "정짧음", "2026000003", "c@test.local")
    s, d = C.json("POST", "/api/enroll", {"courseId": "eda201", "form": dict(form("정짧음", "2026000003", "c@test.local"), motive="짧아요")})
    check("사이트 설정의 신청서 규칙을 서버가 적용(동기 20자)", s == 400 and "motive" in (d.get("fields") or {}), d)

    print("\n[5] 내 강의실·출석 (과목 분리)")
    s, d = A.json("GET", "/api/course/eni101/me")
    titles = [n["title"] for n in d.get("notices", [])]
    check("A: 본인 과목 공지만 보임", titles == ["개강 안내"], titles)
    s, d = A.json("GET", "/api/course/eda201/me")
    check("A: 신청 안 한 과목 내용 없음", "notices" not in d, list(d))
    s, d = A.json("POST", "/api/course/eni101/attendance", {"sessionKey": "eni101-w6-2026-04-07"})
    check("A: 출석 체크(수업 시간 안)", s == 200, d)
    s, d = A.json("POST", "/api/course/eni101/attendance", {"sessionKey": "eni101-w6-2026-04-07"})
    check("A: 중복 출석 거부", s == 400, d)
    s, d = A.json("POST", "/api/course/eni101/attendance", {"sessionKey": "eni101-w7-2026-04-14"})
    check("A: 출석 시간 밖 거부(서버 시계 기준)", s == 400, d)
    s, d = B.json("POST", "/api/course/eni101/attendance", {"sessionKey": "eni101-w6-2026-04-07"})
    check("B: 다른 과목 출석 거부", s == 403, d)
    s, d = B.json("POST", "/api/course/eda201/attendance", {"sessionKey": "eni101-w6-2026-04-07"})
    check("B: 다른 과목 수업 키로 출석 거부", s == 404, d)

    print("\n[6] 과제 제출·파일 권한")
    pdf = b"%PDF-1.4 test report by A"
    def up(cl, cid, aid, name, data, checks):
        return cl.req("POST", f"/api/course/{cid}/assignments/{aid}/file", raw=data,
                      headers={"Content-Type": "application/octet-stream", "X-Filename": urllib.request.quote(name), "X-Checks": urllib.request.quote(json.dumps(checks))})
    s, b, _ = up(A, "eni101", "eni101-a6", "보고서.pdf", pdf, [])
    check("필수 자가 점검 미확인 시 거부", s == 400, b.decode())
    s, b, _ = up(A, "eni101", "eni101-a6", "보고서.exe", pdf, ["c0"])
    check("허용되지 않은 형식 거부", s == 400, b.decode())
    s, b, _ = up(A, "eni101", "eni101-a2", "개요.pdf", pdf, [])
    check("마감 지난 과제 거부(지각 불허)", s == 400, b.decode())
    s, b, _ = up(A, "eni101", "eda201-a6", "보고서.pdf", pdf, ["c0"])
    check("다른 과목 과제 ID 거부", s == 404, b.decode())
    s, b, _ = up(A, "eni101", "eni101-a6", "보고서.pdf", pdf, ["c0"])
    sub_id = json.loads(b).get("id")
    check("A: 파일 제출", s == 200 and sub_id, b.decode())
    s, b, _ = up(B, "eni101", "eni101-a6", "b.pdf", pdf, ["c0"])
    check("B: 다른 과목에 제출 거부", s == 403, b.decode())
    s, b, _ = A.req("GET", f"/api/files/{sub_id}")
    check("A: 본인 파일 내려받기", s == 200 and b == pdf, s)
    s, _, _ = B.req("GET", f"/api/files/{sub_id}")
    check("B: 남의 파일 내려받기 거부", s == 403, s)
    s, _, _ = anon.req("GET", f"/api/files/{sub_id}")
    check("비로그인 파일 접근 거부", s == 401, s)
    s, b, _ = admin.req("GET", f"/api/files/{sub_id}")
    check("관리자 파일 확인", s == 200 and b == pdf)

    print("\n[7] 글쓰기·AI 피드백·교수자 검토")
    s, d = A.json("POST", "/api/course/eni101/assignments/eni101-a7/text", {"text": "너무 짧음", "checks": []})
    check("글자 수 부족 거부", s == 400, d)
    essay = "에너지 전환은 단순히 발전원을 바꾸는 일이 아니라 산업 구조와 생활 방식을 함께 바꾸는 일이다. " * 2
    s, d = A.json("POST", "/api/course/eni101/assignments/eni101-a7/text", {"text": essay, "checks": []})
    check("A: 글 제출(AI 피드백 요청)", s == 200 and d.get("aiFeedback"), d)
    time.sleep(1.2)
    s, d = A.json("GET", "/api/course/eni101/me")
    sub = d["submissions"].get("eni101-a7", {})
    check("검토 전에는 학생에게 AI 피드백 비공개", sub.get("feedbackPending") and "feedback" not in sub, sub.keys())
    s, d = admin.json("GET", "/api/admin/courses/eni101/ai?kind=writing_feedback")
    fb = d["results"][0] if d.get("results") else {}
    check("AI 결과에 자료 범위 기록", fb.get("scope", {}).get("source") == "제출한 글" and fb.get("scope", {}).get("chars"), fb.get("scope"))
    edited = dict(fb.get("output", {}), summary="교수자가 고친 요약입니다.")
    s, _ = A.json("PUT", f"/api/admin/ai/{fb.get('id')}", {"status": "published", "output": edited})
    check("학생은 AI 결과 수정 불가", s == 403, s)
    s, _ = admin.json("PUT", f"/api/admin/ai/{fb.get('id')}", {"status": "published", "output": edited})
    check("교수자 검토·수정 후 공개", s == 200)
    s, d = A.json("GET", "/api/course/eni101/me")
    f2 = d["submissions"]["eni101-a7"].get("feedback", {})
    check("학생에게 교수자 수정본 공개", f2.get("output", {}).get("summary") == "교수자가 고친 요약입니다." and f2.get("status") == "published", f2.get("output"))

    print("\n[8] 토론 게시판 AI·투표 실시간")
    s, d = A.json("POST", "/api/course/eni101/board", {"title": "수소 저장 문제", "body": "수소는 저장과 운송 비용이 높아서 수소 경제의 걸림돌입니다."})
    check("A: 토론 글 등록", s == 200, d)
    A.json("POST", "/api/course/eni101/board", {"title": "태양광 보급", "body": "태양광은 간헐성 때문에 ESS가 함께 필요합니다."})
    time.sleep(1.0)
    s, d = A.json("GET", "/api/course/eni101/board")
    check("주제 자동 분류", d["posts"][0]["topic"] == "수소", [p["topic"] for p in d["posts"]])
    s, d = A.json("POST", "/api/course/eni101/board/summary", {})
    sc = d.get("summary", {}).get("scope", {})
    check("쟁점 요약 + 자료 범위(글 수·기간)", s == 200 and sc.get("count") == 2 and sc.get("from"), sc)
    s, d = B.json("GET", "/api/course/eni101/board")
    check("B: 다른 과목 게시판 거부", s == 403, s)
    s, d = B.json("GET", "/api/course/eda201/papers?q=hydrogen")
    check("B: AI 꺼진 과목에서 논문·AI 거부", s == 403, d)
    s, d = admin.json("POST", "/api/admin/courses/eni101/ai/evaluate", {})
    check("평가 기준에 따른 참여 분석(초안)", s == 200 and d.get("count") == 1, d)
    s, d = A.json("GET", "/api/course/eni101/me")
    check("참여 분석은 검토 전 비공개", d.get("evaluation") is None)
    out, stop = [], threading.Event()
    th = threading.Thread(target=sse_listen, args=("/api/events/eni101", out, stop), daemon=True)
    th.start()
    time.sleep(0.5)
    s, d = A.json("POST", "/api/course/eni101/polls/eni101-p1/vote", {"option": 1})
    th.join(5)
    check("투표 + 실시간 알림(SSE) 수신", s == 200 and out and out[0].get("type") == "votes" and out[0]["tally"]["counts"][1] == 1, out)
    s, d = B.json("POST", "/api/course/eni101/polls/eni101-p1/vote", {"option": 0})
    check("B: 다른 과목 투표 거부", s == 403, s)

    print("\n[9] 논문 검색(OpenAlex 외부 서비스)")
    s, d = A.json("GET", "/api/course/eni101/papers?q=green%20hydrogen%20electrolysis")
    if s == 200 and d.get("results"):
        p = d["results"][0]
        check("논문 결과에 서지사항·초록/개요·원문 링크", p.get("title") and p.get("link") and (p.get("abstract") or p.get("overview")), p.keys())
        s, d2 = A.json("POST", "/api/course/eni101/papers/insight", {"q": "green hydrogen electrolysis", "ids": [p["id"]]})
        check("논문 인사이트 + 분석 자료 범위", s == 200 and d2["insight"]["scope"]["count"] == 1, d2.get("insight", {}).get("scope"))
    else:
        print(f"  · 외부 네트워크 사용 불가로 건너뜀 (응답 {s}: {d.get('error')})")

    print("\n[10] 내보내기·설정 파일")
    s, _, _ = A.req("GET", "/api/admin/courses/eni101/export.xlsx")
    check("학생은 엑셀 내보내기 불가", s == 403, s)
    s, b, hd = admin.req("GET", "/api/admin/courses/eni101/export.xlsx")
    z = zipfile.ZipFile(io.BytesIO(b))
    allxml = "".join(z.read(n).decode() for n in z.namelist() if n.startswith("xl/worksheets/"))
    check("엑셀 파일 생성(시트 5개)", s == 200 and len([n for n in z.namelist() if n.startswith("xl/worksheets/")]) == 5)
    check("엑셀에 해당 과목 학생만(A 있음, B 없음)", "김학생" in allxml and "이학생" not in allxml)
    check("엑셀에 다른 과목 공지 없음", "데이터분석 전용 공지" not in allxml)
    s, b, _ = admin.req("GET", "/api/admin/site/export")
    exp = json.loads(b)
    check("공개 콘텐츠 설정 저장(개인정보 제외)", s == 200 and "a@test.local" not in b.decode() and len(exp["courses"]) == 2)
    exp["courses"][0]["config"]["name"] = "에너지신산업개론(수정)"
    s, d = admin.json("POST", "/api/admin/site/import", exp)
    s2, d2 = anon.json("GET", "/api/public/site")
    check("설정 파일 불러오기 반영", s == 200 and d2["courses"][0]["name"] == "에너지신산업개론(수정)", d)
    s, d = A.json("GET", "/api/course/eni101/me")
    check("불러오기 후에도 제출 기록 유지", "eni101-a6" in d.get("submissions", {}))

    print("\n[11] 회원 수정·승인 취소·삭제")
    D = Client()
    did = join(D, admin, "최회원", "2026000004", "d@test.local")
    s, d = D.json("POST", "/api/enroll", {"courseId": "eni101", "form": form("최회원", "2026000004", "d@test.local")})
    check("D 수강 신청", s == 200, d)
    base = {k: v for k, v in profile("최회원", "2026000004", "d@test.local").items() if k not in ("password", "agree")}
    s, d = admin.json("PUT", f"/api/admin/members/{did}", dict(base, email="a@test.local"))
    check("수정: 다른 회원 이메일로 바꾸기 거부", s == 400 and "email" in (d.get("fields") or {}), d)
    s, d = admin.json("PUT", f"/api/admin/members/{did}", dict(base, dept="전기전자공학부", phone="010 9999 8888"))
    check("수정: 학과·휴대폰 변경(형식 정리)", s == 200 and d["member"]["dept"] == "전기전자공학부" and d["member"]["phone"] == "010-9999-8888", d)
    s, d = D.json("PUT", f"/api/admin/members/{did}", base)
    check("학생은 회원 정보 수정 API 사용 불가", s == 403, s)
    s, d = admin.json("PUT", f"/api/admin/members/{did}", dict(base, password="new-pass-1234"))
    s2, d2 = D.json("GET", "/api/auth/me")
    check("비밀번호 재설정 시 기존 로그인 끊김", s == 200 and d2.get("user") is None, d2)
    s, d = D.json("POST", "/api/auth/login", {"email": "d@test.local", "password": "new-pass-1234"})
    check("새 비밀번호로 로그인", s == 200, d)
    s, d = admin.json("POST", f"/api/admin/members/{did}/approve", {"approved": False})
    s2, d2 = D.json("GET", "/api/course/eni101/me")
    s3, _ = D.json("POST", "/api/auth/login", {"email": "d@test.local", "password": "new-pass-1234"})
    check("승인 취소 → 세션 끊김·로그인 거부", s == 200 and s2 == 401 and s3 == 403, (s, s2, s3))
    s, d = admin.json("DELETE", f"/api/admin/members/{did}")
    s2, d2 = admin.json("GET", "/api/admin/courses/eni101/enrollments")
    s3, _ = D.json("POST", "/api/auth/login", {"email": "d@test.local", "password": "new-pass-1234"})
    check("회원 삭제(신청 기록 포함)·이후 로그인 불가", s == 200 and all(e["email"] != "d@test.local" for e in d2["enrollments"]) and s3 == 401, (s, s3))
    s, me = admin.json("GET", "/api/auth/me")
    s, _ = admin.json("DELETE", f"/api/admin/members/{me['user']['id']}")
    check("관리자 계정은 회원 삭제로 지울 수 없음", s == 404, s)
    s, _ = admin.json("DELETE", "/api/admin/members/999999")
    check("없는 회원 삭제 404", s == 404, s)

    print("\n[12] 교과목 4개 순차 등록")
    s3, _ = admin.json("POST", "/api/admin/courses", {"slot": 3, "config": course_cfg("c3", "세번째", ["thu"], "2026-03-05", False)})
    s4, d4 = admin.json("POST", "/api/admin/courses", {"slot": 4, "config": course_cfg("c4", "네번째", ["fri"], "2026-03-06", False)})
    s5, d5 = admin.json("POST", "/api/admin/courses", {"slot": 5, "config": course_cfg("c5", "다섯번째", ["fri"], "2026-03-06", False)})
    s, d = admin.json("GET", "/api/admin/courses")
    check("3·4번 칸 등록, 5번 칸 거부(최대 4개)", s3 == 200 and s4 == 200 and s5 == 400 and d["maxSlots"] == 4, (s3, s4, s5, d5))
    s, d = anon.json("GET", "/api/public/site")
    check("공개 설정을 켠 과목만 홈에 표시", [c["id"] for c in d["courses"]] == ["eni101", "eda201"], [c["id"] for c in d["courses"]])

    print("\n[13] 로그인 시도 제한")
    c = Client()
    codes = [c.json("POST", "/api/auth/login", {"email": "x@test.local", "password": "bad"})[0] for _ in range(9)]
    check("반복 실패 시 잠시 차단(429)", codes[-1] == 429, codes)


if __name__ == "__main__":
    main()
