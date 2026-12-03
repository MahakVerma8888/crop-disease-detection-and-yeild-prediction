"use strict";
const $ = (id) => document.getElementById(id);
const signup = document.body.dataset.mode === "signup";
let pending = { email: "", purpose: "signup" };
async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "seedily" }, body: JSON.stringify(body || {}) });
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error(j.error || "Something went wrong. Try again.");
  return j;
}
function fail(msg) { const e = $("err"); e.textContent = msg; e.hidden = false; }
function vfail(msg) { $("vok").hidden = true; const e = $("verr"); e.textContent = msg; e.hidden = false; }
function vok(msg) { $("verr").hidden = true; const e = $("vok"); e.textContent = msg; e.hidden = false; }

/* Show the code step. purpose is "signup" or "reset". */
function showCode(email, purpose) {
  pending = { email, purpose };
  $("form").hidden = true; $("guestbox").hidden = true; $("vform").hidden = false;
  document.querySelectorAll(".box > h1, .box > .sub, .box > .alt").forEach((n) => { if (!n.closest("#vform")) n.hidden = true; });
  $("vmail").textContent = email;
  $("vtitle").textContent = purpose === "reset" ? "Reset your password" : "Check your email";
  $("newpw").hidden = purpose !== "reset";
  $("vgo").textContent = purpose === "reset" ? "Set new password" : "Verify and continue";
  $("verr").hidden = true; $("vok").hidden = true; $("code").value = ""; $("code").focus();
}

$("form").addEventListener("submit", async (ev) => {
  ev.preventDefault(); $("err").hidden = true;
  const body = { email: $("email").value, password: $("password").value };
  if (signup) body.name = $("name").value;
  if (signup && !body.name.trim()) return fail("Enter your name.");
  if (!body.email.trim()) return fail("Enter your email address.");
  if (!body.password) return fail("Enter your password.");
  const go = $("go"); go.disabled = true;
  try {
    const j = await post(signup ? "/api/auth/signup" : "/api/auth/login", body);
    if (j.verify) showCode(j.email, "signup"); else location.href = j.redirect;
  } catch (e) { fail(e.message); }
  go.disabled = false;
});

const forgot = $("forgot");
if (forgot) forgot.addEventListener("click", async (ev) => {
  ev.preventDefault(); $("err").hidden = true;
  const email = $("email").value.trim();
  if (!email) return fail("Type your email address above, then choose Forgot your password.");
  try { const j = await post("/api/auth/forgot", { email }); showCode(j.email, "reset"); vok("If that address has an account, a code is on its way."); }
  catch (e) { fail(e.message); }
});

$("vform").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const code = $("code").value.replace(/\D/g, "");
  if (code.length !== 6) return vfail("Enter the 6-digit code from the email.");
  const go = $("vgo"); go.disabled = true;
  try {
    if (pending.purpose === "reset") {
      const pw = $("npassword").value;
      if (pw.length < 8) throw new Error("Use a password of at least 8 characters.");
      await post("/api/auth/reset", { email: pending.email, code, password: pw });
      const j = await post("/api/auth/login", { email: pending.email, password: pw });
      location.href = j.redirect;
    } else {
      location.href = (await post("/api/auth/verify", { email: pending.email, code })).redirect;
    }
  } catch (e) { vfail(e.message); }
  go.disabled = false;
});
$("resend").addEventListener("click", async () => {
  try { await post(pending.purpose === "reset" ? "/api/auth/forgot" : "/api/auth/resend", { email: pending.email, purpose: pending.purpose }); vok("A new code is on its way."); }
  catch (e) { vfail(e.message); }
});
$("back").addEventListener("click", () => location.reload());

$("guest").addEventListener("click", async () => {
  $("err").hidden = true; $("guest").disabled = true;
  try { location.href = (await post("/api/auth/guest")).redirect; }
  catch (e) { fail(e.message); $("guest").disabled = false; }
});
