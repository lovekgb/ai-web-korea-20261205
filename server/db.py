"""SQLite 저장소 — 스키마와 연결 도우미.

모든 표에 course_id 를 두어 과목 간 데이터를 분리하고,
조회는 항상 course_id(와 필요하면 user_id)로 걸러서 합니다.
"""
import json
import os
import sqlite3
import threading

DATA_DIR = os.environ.get("ENI_DATA_DIR") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
DB_PATH = os.path.join(DATA_DIR, "eni.sqlite3")
UPLOAD_DIR = os.path.join(DATA_DIR, "uploads")

_write_lock = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  student_no TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student',      -- 'admin' | 'student'
  created_at TEXT NOT NULL,
  university TEXT,
  dept TEXT,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'approved',   -- 'pending'(가입 승인 대기) | 'approved'
  approved_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS site (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  content TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY,
  slot INTEGER NOT NULL UNIQUE,              -- 1..4, 순서대로만 등록
  status TEXT NOT NULL DEFAULT 'draft',      -- 'draft' | 'published'
  progress INTEGER NOT NULL DEFAULT 0,       -- 등록 마법사에서 완료한 단계 수
  config TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS enrollments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id TEXT NOT NULL REFERENCES courses(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  form TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',    -- 'pending' | 'approved' | 'rejected'
  created_at TEXT NOT NULL,
  decided_at TEXT,
  UNIQUE (course_id, user_id)
);
CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id TEXT NOT NULL REFERENCES courses(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notice_reads (
  notice_id INTEGER NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (notice_id, user_id)
);
CREATE TABLE IF NOT EXISTS attendance (
  course_id TEXT NOT NULL REFERENCES courses(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  session_key TEXT NOT NULL,
  status TEXT NOT NULL,                      -- 'present' | 'late' | 'absent' | 'excused'
  at TEXT NOT NULL,
  by_admin INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (course_id, user_id, session_key)
);
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id TEXT NOT NULL REFERENCES courses(id),
  assignment_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,                        -- 'file' | 'writing'
  file_path TEXT,
  file_name TEXT,
  size INTEGER,
  text_body TEXT,
  checks TEXT NOT NULL,
  late INTEGER NOT NULL DEFAULT 0,
  count INTEGER NOT NULL DEFAULT 1,
  submitted_at TEXT NOT NULL,
  UNIQUE (course_id, assignment_id, user_id)
);
CREATE TABLE IF NOT EXISTS votes (
  course_id TEXT NOT NULL REFERENCES courses(id),
  poll_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  option INTEGER NOT NULL,
  PRIMARY KEY (course_id, poll_id, user_id)
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id TEXT NOT NULL REFERENCES courses(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  parent_id INTEGER REFERENCES posts(id),
  title TEXT,
  body TEXT NOT NULL,
  topic TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id TEXT NOT NULL REFERENCES courses(id),
  kind TEXT NOT NULL,                        -- classify | board_summary | board_eval | writing_feedback | paper_insight
  target_type TEXT,
  target_id TEXT,
  user_id INTEGER,                           -- 이 결과의 대상 학생(평가·피드백) 또는 요청자(논문 인사이트)
  scope TEXT NOT NULL,                       -- 분석에 사용한 자료 범위(JSON)
  model TEXT NOT NULL,
  output TEXT NOT NULL,                      -- AI 원본 출력(JSON)
  reviewed_output TEXT,                      -- 교수자가 수정한 출력(JSON)
  status TEXT NOT NULL DEFAULT 'draft',      -- draft(검토 전) | published(학생 공개) | hidden
  reviewer_id INTEGER,
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_enroll_course ON enrollments(course_id);
CREATE INDEX IF NOT EXISTS idx_posts_course ON posts(course_id);
CREATE INDEX IF NOT EXISTS idx_ai_course ON ai_results(course_id, kind);
"""


def connect():
    os.makedirs(DATA_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init():
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    conn = connect()
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.executescript(SCHEMA)
        # 이전 버전 DB 이전: 회원 정보 열 추가(기존 계정은 이미 쓰던 계정이므로 '승인'으로 둠)
        have = {r[1] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        for col, decl in (("university", "TEXT"), ("dept", "TEXT"), ("phone", "TEXT"),
                          ("status", "TEXT NOT NULL DEFAULT 'approved'"), ("approved_at", "TEXT")):
            if col not in have:
                conn.execute(f"ALTER TABLE users ADD COLUMN {col} {decl}")
        conn.commit()
    finally:
        conn.close()


def query(sql, args=()):
    conn = connect()
    try:
        return [dict(r) for r in conn.execute(sql, args).fetchall()]
    finally:
        conn.close()


def one(sql, args=()):
    rows = query(sql, args)
    return rows[0] if rows else None


def execute(sql, args=()):
    with _write_lock:
        conn = connect()
        try:
            with conn:
                cur = conn.execute(sql, args)
                return cur.lastrowid
        finally:
            conn.close()


def transaction(statements):
    """여러 문장을 한 번에(모두 성공 또는 모두 취소) 실행합니다."""
    with _write_lock:
        conn = connect()
        try:
            with conn:
                for sql, args in statements:
                    conn.execute(sql, args)
        finally:
            conn.close()


def loads(s, default=None):
    try:
        return json.loads(s) if s else default
    except (TypeError, ValueError):
        return default


def dumps(v):
    return json.dumps(v, ensure_ascii=False)
