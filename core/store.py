"""Tiny SQLite layer for accounts and the journal (standard library only)."""
import json
import os
import sqlite3
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  pw_hash TEXT,
  is_guest INTEGER NOT NULL DEFAULT 0,
  prefs TEXT NOT NULL DEFAULT '{}',
  created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('leaf','yield')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS email_codes (
  email TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('signup','reset')),
  code_hash TEXT NOT NULL,
  name TEXT,
  pw_hash TEXT,
  guest_uid INTEGER,
  expires REAL NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at REAL NOT NULL,
  PRIMARY KEY (email, purpose)
);
CREATE INDEX IF NOT EXISTS journal_user ON journal(user_id, created_at DESC);
"""


def db_path():
    return os.environ.get("SEEDILY_DB") or os.path.join(ROOT, "data", "seedily.db")


def connect():
    path = db_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    con = sqlite3.connect(path, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


def init():
    con = connect()
    with con:
        con.executescript(SCHEMA)
    con.close()


def user_dict(row):
    if row is None:
        return None
    return {"id": row["id"], "name": row["name"], "email": row["email"], "guest": bool(row["is_guest"]),
            "prefs": json.loads(row["prefs"] or "{}"), "created_at": row["created_at"]}


def entry_dict(row):
    return {"id": row["id"], "kind": row["kind"], "title": row["title"], "summary": json.loads(row["summary"]),
            "note": row["note"], "created_at": row["created_at"]}


def now():
    return time.time()
