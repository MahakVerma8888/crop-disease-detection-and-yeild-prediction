"use strict";
const $ = (id) => document.getElementById(id);

/* sticky nav border */
const nav = $("nav");
addEventListener("scroll", () => nav.classList.toggle("stuck", scrollY > 8), { passive: true });

/* the crop rows at the bottom of the hero */
(function field() {
  const NS = "http://www.w3.org/2000/svg";
  [["row3", 1440, 26, 62, 44, 96], ["row2", 1440, 34, 82, 58, 70], ["row1", 1440, 44, 108, 76, 40]].forEach(([id, w, gap, size, h, y], k) => {
    const g = $(id);
    for (let x = -20 + (k * 11) % gap; x < w + 40; x += gap) {
      const u = document.createElementNS(NS, "use");
      u.setAttribute("href", "#sprout");
      u.setAttribute("x", x); u.setAttribute("y", 220 - y - h);
      u.setAttribute("width", size * 0.6); u.setAttribute("height", h);
      g.appendChild(u);
    }
  });
})();

/* sample diagnosis loop: scan, then reveal a result. It is an illustration, not a live result. */
(function demo() {
  const shot = $("shot"), verdict = $("verdict");
  const samples = [
    { state: "blight", crop: "Potato", name: "Late blight", chip: "Water-mould disease", ok: false, conf: 91, tip: "Remove infected plants and avoid wetting the leaves." },
    { state: "rust", crop: "Maize", name: "Common rust", chip: "Fungal disease", ok: false, conf: 88, tip: "Plant resistant hybrids and scout early next season." },
    { state: "healthy", crop: "Tomato", name: "Healthy", chip: "Healthy", ok: true, conf: 96, tip: "No symptoms. Keep checking every few days." },
  ];
  shot.style.setProperty("--h", shot.getBoundingClientRect().height + "px");
  const show = (s) => {
    $("v-crop").textContent = s.crop; $("v-name").textContent = s.name; $("v-chip").textContent = s.chip;
    $("v-chip").classList.toggle("ok", s.ok); $("v-conf").textContent = s.conf + "%"; $("v-tip").textContent = s.tip;
    verdict.classList.add("show"); $("v-bar").style.width = s.conf + "%";
  };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { show(samples[0]); return; }
  let i = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  (async function loop() {
    for (;;) {
      const s = samples[i++ % samples.length];
      verdict.classList.remove("show"); $("v-bar").style.width = "0";
      shot.dataset.state = "none"; await wait(500);
      shot.dataset.state = s.state; shot.style.setProperty("--h", shot.getBoundingClientRect().height + "px");
      shot.classList.add("scanning"); await wait(2300);
      shot.classList.remove("scanning"); show(s); await wait(4200);
    }
  })();
})();

/* bars animate when they come into view */
(function bars() {
  const b = document.querySelector(".bars");
  if (!b || !("IntersectionObserver" in window)) return b && b.classList.add("in");
  new IntersectionObserver((es, o) => es.forEach((e) => { if (e.isIntersecting) { b.classList.add("in"); o.disconnect(); } }), { threshold: .3 }).observe(b);
})();

/* try without an account */
const guest = $("guest");
if (guest) guest.addEventListener("click", async () => {
  guest.disabled = true;
  try {
    const r = await fetch("/api/auth/guest", { method: "POST", headers: { "X-Requested-With": "seedily" } });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "Could not start a guest session.");
    location.href = j.redirect;
  } catch (e) { const m = $("guest-err"); m.textContent = e.message; m.hidden = false; guest.disabled = false; }
});
