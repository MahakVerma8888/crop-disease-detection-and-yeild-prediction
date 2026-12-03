"""Send the one-time codes by email (standard library SMTP).

Set these environment variables to send real email:
  SEEDILY_SMTP_HOST, SEEDILY_SMTP_PORT (587 default), SEEDILY_SMTP_USER,
  SEEDILY_SMTP_PASS, SEEDILY_MAIL_FROM (defaults to the user)
Port 465 uses SSL; any other port uses STARTTLS.

With no SMTP host set (local development only) the message is printed to the
server log, and kept in OUTBOX so tests can read it.
"""
import logging
import os
import smtplib
import ssl
from email.message import EmailMessage

log = logging.getLogger("seedily.mail")
OUTBOX = []


def configured():
    return bool(os.environ.get("SEEDILY_SMTP_HOST"))


def send(to, subject, text):
    host = os.environ.get("SEEDILY_SMTP_HOST")
    if not host:
        OUTBOX.append({"to": to, "subject": subject, "text": text})
        del OUTBOX[:-50]
        log.warning("SMTP not configured. Email to %s:\n%s\n%s", to, subject, text)
        return
    user, pw = os.environ.get("SEEDILY_SMTP_USER"), os.environ.get("SEEDILY_SMTP_PASS")
    port = int(os.environ.get("SEEDILY_SMTP_PORT") or 587)
    msg = EmailMessage()
    msg["From"] = os.environ.get("SEEDILY_MAIL_FROM") or user
    msg["To"], msg["Subject"] = to, subject
    msg.set_content(text)
    ctx = ssl.create_default_context()
    if port == 465:
        with smtplib.SMTP_SSL(host, port, context=ctx, timeout=15) as s:
            if user:
                s.login(user, pw or "")
            s.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=15) as s:
            s.starttls(context=ctx)
            if user:
                s.login(user, pw or "")
            s.send_message(msg)
