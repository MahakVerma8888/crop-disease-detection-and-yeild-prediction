"use strict";
const $ = (id) => document.getElementById(id);
const signup = document.body.dataset.mode === "signup";
async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "seedily" }, body: JSON.stringify(body || {}) });
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error(j.error || "Something went wrong. Try again.");
  return j;
}
function fail(msg) { const e = $("err"); e.textContent = msg; e.hidden = false; }
$("form").addEventListener("submit", async (ev) => {
  ev.preventDefault(); $("err").hidden = true;
  const body = { email: $("email").value, password: $("password").value };
  if (signup) body.name = $("name").value;
  if (signup && !body.name.trim()) return fail("Enter your name.");
  if (!body.email.trim()) return fail("Enter your email address.");
  if (!body.password) return fail("Enter your password.");
  const go = $("go"); go.disabled = true;
  try { location.href = (await post(signup ? "/api/auth/signup" : "/api/auth/login", body)).redirect; }
  catch (e) { fail(e.message); go.disabled = false; }
});
$("guest").addEventListener("click", async () => {
  $("err").hidden = true; $("guest").disabled = true;
  try { location.href = (await post("/api/auth/guest")).redirect; }
  catch (e) { fail(e.message); $("guest").disabled = false; }
});
