"""Accounts, sessions, journal and dashboard endpoints (Flask blueprint)."""
import json
import os
import re
import secrets
import time
from functools import wraps

from flask import Blueprint, g, jsonify, redirect, request, session
from werkzeug.security import check_password_hash, generate_password_hash

from . import mailer, store

bp = Blueprint("accounts", __name__)

EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,255}\.[^@\s]{2,}$")
PREF_CHOICES = {"theme": {"system", "light", "dark"}, "area_unit": {"ha", "acre"}}
PREF_DEFAULTS = {"theme": "dark", "area_unit": "ha", "default_state": "", "autosave": True}
MAX_SUMMARY_BYTES = 8000
_attempts = {}  # ip -> [timestamps]; small in-memory brake on password guessing


# ------------------------------------------------------------------ helpers
def db():
    if "db" not in g:
        g.db = store.connect()
    return g.db


@bp.teardown_app_request
def _close(_exc):
    con = g.pop("db", None)
    if con is not None:
        con.close()


def current_user():
    if "user" not in g:
        uid = session.get("uid")
        row = db().execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone() if uid else None
        g.user = store.user_dict(row)
        if uid and row is None:
            session.clear()
    return g.user


def login_required(fn):
    @wraps(fn)
    def wrapper(*a, **k):
        if current_user() is None:
            if request.path.startswith("/api/"):
                return jsonify(error="Please sign in to continue."), 401
            return redirect("/login")
        return fn(*a, **k)
    return wrapper


@bp.before_app_request
def _csrf_guard():
    """State-changing API calls must carry a header a cross-site form cannot set."""
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.path.startswith("/api/"):
        if request.headers.get("X-Requested-With") != "seedily":
            return jsonify(error="Request was not accepted."), 403


def _throttle():
    ip = request.headers.get("X-Forwarded-For", request.remote_addr or "?").split(",")[0].strip()
    now = time.time()
    hits = [t for t in _attempts.get(ip, []) if now - t < 300]
    if len(hits) >= 12:
        _attempts[ip] = hits
        return True
    hits.append(now)
    _attempts[ip] = hits
    return False


def _start(uid):
    session.clear()
    session["uid"] = uid
    session.permanent = True


def _clean_name(v):
    v = " ".join(str(v or "").split())
    if not 1 <= len(v) <= 60:
        raise ValueError("Enter your name (up to 60 characters).")
    return v


def _clean_email(v):
    v = str(v or "").strip().lower()
    if not EMAIL_RE.match(v):
        raise ValueError("Enter a valid email address.")
    return v


def _clean_password(v):
    v = str(v or "")
    if len(v) < 8:
        raise ValueError("Use a password of at least 8 characters.")
    if len(v) > 200:
        raise ValueError("That password is too long.")
    return v


def _prefs(user):
    return {**PREF_DEFAULTS, **(user["prefs"] if user else {})}


def public_user(u):
    return {"id": u["id"], "name": u["name"], "email": u["email"], "guest": u["guest"], "prefs": _prefs(u)}


# ------------------------------------------------------------------ email codes
CODE_TTL = 600        # a code works for 10 minutes
CODE_TRIES = 5        # wrong guesses allowed per code
RESEND_WAIT = 30      # seconds between emails to one address


def _hash_code(email, code):
    import hashlib
    return hashlib.sha256(f"{current_app_key()}|{email}|{code}".encode()).hexdigest()


def current_app_key():
    from flask import current_app
    return str(current_app.config["SECRET_KEY"])


def _issue_code(con, email, purpose, name=None, pw_hash=None, guest_uid=None):
    """Store a fresh 6-digit code (hashed) and email it. Returns an error response or None."""
    row = con.execute("SELECT sent_at FROM email_codes WHERE email=? AND purpose=?", (email, purpose)).fetchone()
    if row and time.time() - row["sent_at"] < RESEND_WAIT:
        wait = int(RESEND_WAIT - (time.time() - row["sent_at"])) + 1
        return jsonify(error=f"Wait {wait} seconds before asking for another code."), 429
    code = f"{secrets.randbelow(10**6):06d}"
    with con:
        con.execute("INSERT OR REPLACE INTO email_codes(email,purpose,code_hash,name,pw_hash,guest_uid,expires,attempts,sent_at) "
                    "VALUES(?,?,?,?,?,?,?,0,?)",
                    (email, purpose, _hash_code(email, code), name, pw_hash, guest_uid, time.time() + CODE_TTL, time.time()))
    what = "finish creating your Seedily account" if purpose == "signup" else "reset your Seedily password"
    try:
        mailer.send(email, f"Your Seedily code: {code}",
                    f"Use this code to {what}:\n\n    {code}\n\nIt works for 10 minutes. "
                    "If you did not ask for it, ignore this email and nothing will change.\n\nSeedily")
    except Exception:
        mailer.log.exception("could not send email")
        with con:
            con.execute("DELETE FROM email_codes WHERE email=? AND purpose=?", (email, purpose))
        return jsonify(error="We could not send the email right now. Check the address and try again."), 502
    return None


def _check_code(con, email, purpose, code):
    """Return (row, None) when the code is right, else (None, error response)."""
    row = con.execute("SELECT * FROM email_codes WHERE email=? AND purpose=?", (email, purpose)).fetchone()
    code = re.sub(r"\D", "", str(code or ""))
    if not row or row["expires"] < time.time():
        return None, (jsonify(error="That code has expired. Ask for a new one."), 400)
    if row["attempts"] >= CODE_TRIES:
        return None, (jsonify(error="Too many wrong codes. Ask for a new one."), 429)
    if not secrets.compare_digest(row["code_hash"], _hash_code(email, code)):
        with con:
            con.execute("UPDATE email_codes SET attempts=attempts+1 WHERE email=? AND purpose=?", (email, purpose))
        return None, (jsonify(error="That code is not right. Check the email and try again."), 400)
    return row, None


# ------------------------------------------------------------------ auth
@bp.post("/api/auth/signup")
def signup():
    if _throttle():
        return jsonify(error="Too many attempts. Wait a few minutes and try again."), 429
    d = request.get_json(silent=True) or {}
    try:
        name, email, pw = _clean_name(d.get("name")), _clean_email(d.get("email")), _clean_password(d.get("password"))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    con = db()
    if con.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
        return jsonify(error="An account with this email already exists. Sign in instead."), 409
    bad = _issue_code(con, email, "signup", name=name, pw_hash=generate_password_hash(pw))
    return bad or (jsonify(ok=True, verify=True, email=email), 202)


@bp.post("/api/auth/verify")
def verify():
    """Step two of sign-up: the emailed code creates the account (or upgrades a guest)."""
    if _throttle():
        return jsonify(error="Too many attempts. Wait a few minutes and try again."), 429
    d = request.get_json(silent=True) or {}
    try:
        email = _clean_email(d.get("email"))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    con = db()
    row, bad = _check_code(con, email, "signup", d.get("code"))
    if bad:
        return bad
    if con.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
        return jsonify(error="An account with this email already exists. Sign in instead."), 409
    guest = None
    if row["guest_uid"] and session.get("uid") == row["guest_uid"]:
        guest = con.execute("SELECT id FROM users WHERE id=? AND is_guest=1", (row["guest_uid"],)).fetchone()
    with con:
        if guest:
            uid = guest["id"]
            con.execute("UPDATE users SET name=?, email=?, pw_hash=?, is_guest=0 WHERE id=?", (row["name"], email, row["pw_hash"], uid))
        else:
            uid = con.execute("INSERT INTO users(name,email,pw_hash,is_guest,created_at) VALUES(?,?,?,0,?)",
                              (row["name"], email, row["pw_hash"], store.now())).lastrowid
        con.execute("DELETE FROM email_codes WHERE email=? AND purpose='signup'", (email,))
    _start(uid)
    return jsonify(ok=True, redirect="/app", user=public_user(store.user_dict(con.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()))), 201


@bp.post("/api/auth/resend")
def resend():
    if _throttle():
        return jsonify(error="Too many attempts. Wait a few minutes and try again."), 429
    d = request.get_json(silent=True) or {}
    try:
        email = _clean_email(d.get("email"))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    con = db()
    purpose = "reset" if d.get("purpose") == "reset" else "signup"
    row = con.execute("SELECT * FROM email_codes WHERE email=? AND purpose=?", (email, purpose)).fetchone()
    if not row:
        return jsonify(ok=True)  # nothing pending; do not reveal anything
    bad = _issue_code(con, email, purpose, row["name"], row["pw_hash"], row["guest_uid"])
    return bad or jsonify(ok=True)


@bp.post("/api/auth/forgot")
def forgot():
    """Email a reset code. The reply is the same whether or not the address has an account."""
    if _throttle():
        return jsonify(error="Too many attempts. Wait a few minutes and try again."), 429
    d = request.get_json(silent=True) or {}
    try:
        email = _clean_email(d.get("email"))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    con = db()
    if con.execute("SELECT 1 FROM users WHERE email=? AND is_guest=0", (email,)).fetchone():
        bad = _issue_code(con, email, "reset")
        if bad and bad[1] != 429:
            return bad
    return jsonify(ok=True, email=email)


@bp.post("/api/auth/reset")
def reset():
    if _throttle():
        return jsonify(error="Too many attempts. Wait a few minutes and try again."), 429
    d = request.get_json(silent=True) or {}
    try:
        email, pw = _clean_email(d.get("email")), _clean_password(d.get("password"))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    con = db()
    row, bad = _check_code(con, email, "reset", d.get("code"))
    if bad:
        return bad
    with con:
        con.execute("UPDATE users SET pw_hash=? WHERE email=? AND is_guest=0", (generate_password_hash(pw), email))
        con.execute("DELETE FROM email_codes WHERE email=? AND purpose='reset'", (email,))
    return jsonify(ok=True)


@bp.post("/api/auth/login")
def login():
    if _throttle():
        return jsonify(error="Too many attempts. Wait a few minutes and try again."), 429
    d = request.get_json(silent=True) or {}
    email = str(d.get("email") or "").strip().lower()
    row = db().execute("SELECT * FROM users WHERE email=? AND is_guest=0", (email,)).fetchone()
    if row is None or not check_password_hash(row["pw_hash"] or "", str(d.get("password") or "")):
        return jsonify(error="Email or password is not right."), 401
    _start(row["id"])
    return jsonify(ok=True, redirect="/app")


@bp.post("/api/auth/guest")
def guest():
    if _throttle():
        return jsonify(error="Too many attempts. Wait a few minutes and try again."), 429
    con = db()
    with con:
        cur = con.execute("INSERT INTO users(name,email,pw_hash,is_guest,created_at) VALUES('Guest',NULL,NULL,1,?)", (store.now(),))
    _start(cur.lastrowid)
    return jsonify(ok=True, redirect="/app"), 201


@bp.post("/api/auth/logout")
def logout():
    session.clear()
    return jsonify(ok=True, redirect="/")


@bp.post("/api/auth/upgrade")
@login_required
def upgrade():
    """Turn the current guest session into a real account, keeping its journal."""
    u = current_user()
    if not u["guest"]:
        return jsonify(error="This is already a full account."), 400
    d = request.get_json(silent=True) or {}
    try:
        name, email, pw = _clean_name(d.get("name")), _clean_email(d.get("email")), _clean_password(d.get("password"))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    con = db()
    if con.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
        return jsonify(error="An account with this email already exists. Sign in instead."), 409
    bad = _issue_code(con, email, "signup", name=name, pw_hash=generate_password_hash(pw), guest_uid=u["id"])
    return bad or (jsonify(ok=True, verify=True, email=email), 202)


# ------------------------------------------------------------------ profile
@bp.get("/api/me")
@login_required
def me():
    return jsonify(user=public_user(current_user()))


@bp.patch("/api/me")
@login_required
def update_me():
    u, d = current_user(), request.get_json(silent=True) or {}
    con = db()
    try:
        name = _clean_name(d["name"]) if "name" in d else u["name"]
        prefs = dict(_prefs(u))
        for k, v in (d.get("prefs") or {}).items():
            if k in PREF_CHOICES:
                if v not in PREF_CHOICES[k]:
                    raise ValueError("That setting is not available.")
                prefs[k] = v
            elif k == "autosave":
                prefs[k] = bool(v)
            elif k == "default_state":
                prefs[k] = str(v or "")[:60]
    except ValueError as e:
        return jsonify(error=str(e)), 400
    with con:
        con.execute("UPDATE users SET name=?, prefs=? WHERE id=?", (name, json.dumps(prefs), u["id"]))
    g.pop("user", None)
    return jsonify(user=public_user(current_user()))


@bp.post("/api/me/password")
@login_required
def change_password():
    u, d = current_user(), request.get_json(silent=True) or {}
    row = db().execute("SELECT pw_hash FROM users WHERE id=?", (u["id"],)).fetchone()
    if u["guest"] or not check_password_hash(row["pw_hash"] or "", str(d.get("current") or "")):
        return jsonify(error="Your current password is not right."), 400
    try:
        new = _clean_password(d.get("new"))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    with db():
        db().execute("UPDATE users SET pw_hash=? WHERE id=?", (generate_password_hash(new), u["id"]))
    return jsonify(ok=True)


@bp.delete("/api/me")
@login_required
def delete_me():
    u, d = current_user(), request.get_json(silent=True) or {}
    if not u["guest"]:
        row = db().execute("SELECT pw_hash FROM users WHERE id=?", (u["id"],)).fetchone()
        if not check_password_hash(row["pw_hash"] or "", str(d.get("password") or "")):
            return jsonify(error="Enter your password to delete the account."), 400
    with db():
        db().execute("DELETE FROM users WHERE id=?", (u["id"],))
    session.clear()
    return jsonify(ok=True, redirect="/")


@bp.get("/api/me/export")
@login_required
def export_me():
    u = current_user()
    rows = db().execute("SELECT * FROM journal WHERE user_id=? ORDER BY created_at", (u["id"],)).fetchall()
    out = jsonify(user=public_user(u), journal=[store.entry_dict(r) for r in rows])
    out.headers["Content-Disposition"] = "attachment; filename=seedily-export.json"
    return out


# ------------------------------------------------------------------ journal
def _summary(v):
    if not isinstance(v, dict):
        raise ValueError("Nothing to save.")
    raw = json.dumps(v, separators=(",", ":"))
    if len(raw.encode()) > MAX_SUMMARY_BYTES:
        raise ValueError("That entry is too large to save.")
    return raw


@bp.get("/api/journal")
@login_required
def journal_list():
    kind, q = request.args.get("kind", ""), request.args.get("q", "").strip().lower()
    sql, args = "SELECT * FROM journal WHERE user_id=?", [current_user()["id"]]
    if kind in ("leaf", "yield"):
        sql += " AND kind=?"
        args.append(kind)
    rows = db().execute(sql + " ORDER BY created_at DESC LIMIT 500", args).fetchall()
    items = [store.entry_dict(r) for r in rows]
    if q:
        items = [i for i in items if q in (i["title"] + " " + i["note"] + " " + json.dumps(i["summary"])).lower()]
    return jsonify(items=items)


@bp.post("/api/journal")
@login_required
def journal_add():
    d = request.get_json(silent=True) or {}
    kind = d.get("kind")
    title = " ".join(str(d.get("title") or "").split())[:120]
    if kind not in ("leaf", "yield") or not title:
        return jsonify(error="Nothing to save."), 400
    try:
        raw = _summary(d.get("summary"))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    con = db()
    n = con.execute("SELECT COUNT(*) FROM journal WHERE user_id=?", (current_user()["id"],)).fetchone()[0]
    if n >= 500:
        return jsonify(error="The journal is full (500 entries). Delete some entries first."), 400
    with con:
        cur = con.execute("INSERT INTO journal(user_id,kind,title,summary,note,created_at) VALUES(?,?,?,?,?,?)",
                          (current_user()["id"], kind, title, raw, str(d.get("note") or "")[:1000], store.now()))
    row = con.execute("SELECT * FROM journal WHERE id=?", (cur.lastrowid,)).fetchone()
    return jsonify(item=store.entry_dict(row)), 201


@bp.patch("/api/journal/<int:eid>")
@login_required
def journal_note(eid):
    d = request.get_json(silent=True) or {}
    con = db()
    with con:
        cur = con.execute("UPDATE journal SET note=? WHERE id=? AND user_id=?",
                          (str(d.get("note") or "")[:1000], eid, current_user()["id"]))
    if cur.rowcount == 0:
        return jsonify(error="Entry not found."), 404
    return jsonify(ok=True)


@bp.delete("/api/journal/<int:eid>")
@login_required
def journal_delete(eid):
    con = db()
    with con:
        cur = con.execute("DELETE FROM journal WHERE id=? AND user_id=?", (eid, current_user()["id"]))
    if cur.rowcount == 0:
        return jsonify(error="Entry not found."), 404
    return jsonify(ok=True)


@bp.get("/api/journal/export.csv")
@login_required
def journal_csv():
    import csv
    import io
    rows = db().execute("SELECT * FROM journal WHERE user_id=? ORDER BY created_at DESC", (current_user()["id"],)).fetchall()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["date", "type", "title", "details", "note"])
    for r in rows:
        e = store.entry_dict(r)

        def safe(x):  # keep spreadsheet apps from running a cell as a formula
            x = str(x)
            return "'" + x if x[:1] in "=+-@" else x
        w.writerow([time.strftime("%Y-%m-%d %H:%M", time.localtime(e["created_at"])), e["kind"], safe(e["title"]),
                    safe(json.dumps(e["summary"], ensure_ascii=False)), safe(e["note"])])
    out = buf.getvalue()
    return out, 200, {"Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=seedily-journal.csv"}


# ------------------------------------------------------------------ dashboard
@bp.get("/api/dashboard")
@login_required
def dashboard():
    uid, con = current_user()["id"], db()
    counts = {k: n for k, n in con.execute("SELECT kind, COUNT(*) FROM journal WHERE user_id=? GROUP BY kind", (uid,))}
    recent = [store.entry_dict(r) for r in con.execute(
        "SELECT * FROM journal WHERE user_id=? ORDER BY created_at DESC LIMIT 6", (uid,))]
    sick = 0
    for r in con.execute("SELECT summary FROM journal WHERE user_id=? AND kind='leaf'", (uid,)):
        s = json.loads(r["summary"])
        sick += 0 if s.get("healthy") or not s.get("confident", True) else 1
    return jsonify(counts={"leaf": counts.get("leaf", 0), "yield": counts.get("yield", 0)}, diseased_leaves=sick, recent=recent)
