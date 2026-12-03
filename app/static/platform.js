"use strict";
const $ = (id) => document.getElementById(id);
const ACRE = 0.404686; // hectares per acre

/* ---------- small helpers ---------- */
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "on") for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
    else if (k === "value") n.value = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(k));
  return n;
}
const pct = (p) => (p * 100).toFixed(p < 0.1 ? 1 : 0) + "%";
const fmt = (n) => Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const when = (t) => new Date(t * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

async function api(method, url, body, raw) {
  const opt = { method, headers: { "X-Requested-With": "seedily" } };
  if (body instanceof FormData) opt.body = body;
  else if (body !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
  const r = await fetch(url, opt);
  if (r.status === 401) { location.href = "/login"; throw new Error("Please sign in."); }
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error(j.error || "Something went wrong. Try again.");
  return j;
}
let toastT;
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2600);
}
function msgBox(kind) { return el("p", { class: "msg " + kind, role: kind === "err" ? "alert" : "status", hidden: true }); }
function say(box, text) { box.textContent = text; box.hidden = !text; }
const field = (label, input) => el("label", { class: "f" }, label, input);

/* ---------- session state ---------- */
let ME = null, META = null, DIAG = null, LEAFCTX = null, LIB = null;
const prefs = () => ME.prefs;
function applyTheme() {
  const t = prefs().theme;
  if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
  else document.documentElement.removeAttribute("data-theme");
  try { localStorage.setItem("seedily-theme", t); } catch (e) {}
}
function paintWho() {
  $("who-name").textContent = ME.name;
  $("who-sub").textContent = ME.guest ? "Guest session" : ME.email;
  $("avatar").textContent = ME.name.trim().charAt(0).toUpperCase() || "?";
}
const unitLabel = () => (prefs().area_unit === "acre" ? "acres" : "hectares");
const toHa = (v) => (prefs().area_unit === "acre" ? v * ACRE : v);
const fromHa = (v) => (prefs().area_unit === "acre" ? v / ACRE : v);

/* ---------- router ---------- */
const VIEWS = { dashboard, leaf, yield: yieldView, journal, library, report, settings };
const view = $("view");
async function route() {
  const name = (location.hash.replace(/^#\//, "") || "dashboard").split("?")[0];
  const fn = VIEWS[name] || dashboard;
  document.querySelectorAll("#nav a").forEach((a) => a.toggleAttribute("aria-current", a.dataset.v === name) || (a.dataset.v === name ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  document.querySelectorAll("#nav a").forEach((a) => (a.dataset.v === name ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  document.title = (name === "dashboard" ? "Home" : name.charAt(0).toUpperCase() + name.slice(1)) + " | Seedily";
  closeMenu();
  view.replaceChildren(el("div", { class: "skel", style: "width:40%" }), el("div", { class: "skel" }), el("div", { class: "skel", style: "width:70%" }));
  try { await fn(); } catch (e) { view.replaceChildren(el("p", { class: "msg err" }, e.message)); }
  window.scrollTo(0, 0);
}
function go(name) { location.hash = "#/" + name; }
const header = (title, text) => el("div", { class: "vh" }, el("h1", {}, title), text && el("p", {}, text));

/* mobile menu */
function closeMenu() { $("side").classList.remove("open"); $("scrim").classList.remove("on"); $("menu").setAttribute("aria-expanded", "false"); }
$("menu").addEventListener("click", () => { const o = $("side").classList.toggle("open"); $("scrim").classList.toggle("on", o); $("menu").setAttribute("aria-expanded", o); });
$("scrim").addEventListener("click", closeMenu);
$("signout").addEventListener("click", async () => { try { const j = await api("POST", "/api/auth/logout"); location.href = j.redirect; } catch (e) { toast(e.message); } });

/* ---------- saving to the journal ---------- */
async function save(kind, title, summary) {
  const j = await api("POST", "/api/journal", { kind, title, summary });
  return j.item;
}
function saveRow(saver) {
  const btn = el("button", { class: "btn ghost small", type: "button" }, "Save to journal");
  const state = { done: false };
  const run = async () => {
    if (state.done) return;
    btn.disabled = true;
    try { await saver(); state.done = true; btn.textContent = "Saved to journal"; toast("Saved to your journal"); }
    catch (e) { btn.disabled = false; toast(e.message); }
  };
  btn.addEventListener("click", run);
  return { btn, run };
}

/* ======================================================= HOME */
async function dashboard() {
  const d = await api("GET", "/api/dashboard");
  const h = new Date().getHours();
  const hello = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const out = [el("div", { class: "vh" }, el("h1", { class: "hi" }, `${hello}, ${ME.name.split(" ")[0]}`), el("p", {}, "Check a leaf, or work out what a field should give this season."))];
  if (ME.guest) out.push(el("div", { class: "banner" }, el("span", {}, "You are using a guest session. Create an account to keep your journal safe and open it on other devices."),
    el("a", { class: "btn small", href: "#/settings" }, "Create account")));
  out.push(el("div", { class: "actions" },
    el("a", { class: "act a1", href: "#/leaf" }, el("h3", {}, "Check a leaf"), el("p", {}, "Upload a photo and get a diagnosis with steps to take.")),
    el("a", { class: "act a2", href: "#/yield" }, el("h3", {}, "Plan a harvest"), el("p", {}, "Estimate production for a field and test what disease would cost."))));
  out.push(el("div", { class: "facts" },
    el("div", {}, el("b", {}, d.counts.leaf), el("span", {}, "leaf checks saved")),
    el("div", {}, el("b", {}, d.counts.yield), el("span", {}, "harvest estimates saved")),
    el("div", {}, el("b", {}, d.diseased_leaves), el("span", {}, "with a disease found"))));
  out.push(el("h2", { class: "s" }, "Recent in your journal"));
  if (!d.recent.length) out.push(el("p", { class: "empty" }, "Nothing saved yet. Your diagnoses and estimates will show up here."));
  else out.push(el("ul", { class: "list" }, ...d.recent.map((e) => el("li", {}, el("i", { class: "dot " + dotClass(e) }), el("span", { class: "ti" }, e.title), el("time", {}, when(e.created_at)), el("span", { class: "su" }, subtitle(e))))),
    el("p", { class: "row" }, el("a", { class: "btn ghost small", href: "#/journal" }, "Open the journal")));
  view.replaceChildren(...out);
}
const dotClass = (e) => (e.kind === "yield" ? "y" : e.summary.healthy || e.summary.confident === false ? "" : "s");
function subtitle(e) {
  const s = e.summary;
  if (e.kind === "leaf") return s.confident === false ? `Not sure (${pct(s.confidence)} confidence)` : `${s.kind_label}, ${pct(s.confidence)} confidence`;
  let t = `${fmt(s.production)} ${s.production_unit} from ${fmt(fromHaUnit(s.area_ha))} ${unitShort()}, ${s.state}, ${s.season} ${s.year}`;
  if (s.disease) t += `. With ${s.disease.condition}: ${fmt(s.disease.production)} ${s.production_unit}`;
  return t;
}
const fromHaUnit = (ha) => fromHa(ha);
const unitShort = () => (prefs().area_unit === "acre" ? "acres" : "ha");

/* ======================================================= LEAF DOCTOR */
async function leaf() {
  let chosen = null, lastSaved = null;
  const err = msgBox("err");
  const preview = el("img", { alt: "Selected leaf preview", hidden: true });
  const dropText = el("div", {}, el("strong", {}, "Drop a photo here"), "or choose a file. JPG or PNG, up to 6 MB.");
  const file = el("input", { type: "file", accept: "image/png,image/jpeg", "aria-label": "Leaf photo" });
  const drop = el("label", { class: "drop" }, file, preview, dropText);
  const go_ = el("button", { class: "btn", type: "button", disabled: true }, "Check leaf");
  const clear = el("button", { class: "btn ghost", type: "button", hidden: true }, "Remove photo");
  const out = el("div", {}, el("p", { class: "empty" }, "Your diagnosis will appear here."));

  function setFile(f) {
    say(err, "");
    if (!f) return;
    if (!/^image\/(jpeg|png)$/.test(f.type)) return say(err, "Use a JPG or PNG photo.");
    if (f.size > 6 * 1024 * 1024) return say(err, "That image is larger than 6 MB. Use a smaller photo.");
    chosen = f; preview.src = URL.createObjectURL(f); preview.hidden = false; dropText.hidden = true; go_.disabled = false; clear.hidden = false;
  }
  file.addEventListener("change", () => setFile(file.files[0]));
  ["dragenter", "dragover"].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => setFile(e.dataTransfer.files[0]));
  clear.addEventListener("click", () => { chosen = null; file.value = ""; preview.hidden = true; dropText.hidden = false; go_.disabled = true; clear.hidden = true; say(err, ""); out.replaceChildren(el("p", { class: "empty" }, "Your diagnosis will appear here.")); });
  go_.addEventListener("click", async () => {
    if (!chosen) return;
    go_.disabled = true; go_.textContent = "Checking…"; say(err, "");
    try {
      const fd = new FormData(); fd.append("image", chosen);
      render(await api("POST", "/api/disease", fd));
    } catch (e) { say(err, e.message); }
    finally { go_.disabled = false; go_.textContent = "Check leaf"; }
  });

  function render(j) {
    const p = j.prediction, ok = j.confident;
    const chip = !ok ? ["warn", "Not sure"] : [p.healthy ? "healthy" : "sick", p.kind_label];
    const body = el("div", { class: "body" });
    body.append(el("h3", {}, `Confidence: ${pct(p.confidence)}`), ruler(p.confidence, j.threshold));
    if (!ok) body.append(el("p", { class: "note" }, "The model is not confident enough to call this one. Retake the photo: one leaf, plain background, even daylight, leaf filling the frame."));
    else {
      if (p.summary) body.append(el("h3", {}, "What it looks like"), el("p", {}, p.summary));
      if (p.actions.length) body.append(el("h3", {}, p.healthy ? "Keep it that way" : "What to do"), el("ul", {}, ...p.actions.map((a) => el("li", {}, a))));
    }
    const summary = { crop: p.crop, condition: p.condition, kind_label: p.kind_label, healthy: p.healthy, confidence: p.confidence, confident: ok, label: p.label };
    const sv = saveRow(async () => { await save("leaf", `${p.crop}: ${p.condition}`, summary); });
    const actions = el("div", { class: "row" }, sv.btn);
    if (ok && j.yield_link && j.yield_link.available) {
      const lk = j.yield_link;
      body.append(el("div", { class: "linkcard" }, el("h3", {}, "Next: the harvest"),
        el("p", {}, p.healthy ? `No disease found on this ${p.crop} leaf. Estimate the harvest for this crop.` : `Carry this diagnosis into the yield planner for ${lk.yield_crop} to see how much production it could cost.`),
        el("button", { class: "btn small", type: "button", on: { click: () => { DIAG = { crop: p.crop, condition: p.condition, yieldCrop: lk.yield_crop, loss: lk.loss_in_affected_default, share: lk.affected_share_default }; go("yield"); } } },
          p.healthy ? "Use this crop in a yield estimate" : "See what this means for yield")));
    } else if (ok && j.yield_link) body.append(el("p", { class: "fine", style: "margin-top:14px" }, j.yield_link.reason));
    body.append(actions);
    body.append(el("h3", {}, "Other possibilities"), el("ul", { class: "alts" }, ...j.top3.map((t) => el("li", {},
      el("span", {}, `${t.crop}: ${t.condition}`), el("b", {}, pct(t.probability)), el("div", { class: "bar" }, el("i", { style: `width:${(t.probability * 100).toFixed(1)}%` }))))));
    body.append(el("p", { class: "fine", style: "margin-top:16px" }, "General guidance only. Confirm with your local agriculture office (for example a Krishi Vigyan Kendra) before spraying. The model was trained on lab-style photos, so field photos may be less accurate."));
    out.replaceChildren(el("article", { class: "res" },
      el("div", { class: "head" }, el("div", { class: "k" }, ok ? p.crop : "Best guess: " + p.crop), el("div", { class: "t" }, p.condition), el("span", { class: "chip " + chip[0] }, chip[1])), body));
    if (prefs().autosave) sv.run();
  }
  const ctx = LEAFCTX ? el("p", { class: "note", style: "margin:0 0 14px" }, `You are checking ${LEAFCTX} leaves. A confident result can be carried back into your yield estimate.`) : null;
  LEAFCTX = null;
  view.replaceChildren(header("Leaf Doctor", "Photograph one leaf on a plain background, in even light, filling most of the frame."),
    el("div", { class: "cols" }, el("div", { class: "pane" }, ctx, drop, el("div", { class: "row" }, go_, clear), err), el("div", {}, out)));
}
function ruler(conf, thr) {
  return el("div", {}, el("div", { class: "track" }, el("div", { class: "fill" + (conf < thr ? " low" : ""), style: `width:${(conf * 100).toFixed(1)}%` }),
    el("div", { class: "tick", style: `left:${thr * 100}%`, title: "Minimum confidence to give a diagnosis" })),
    el("div", { class: "ends" }, el("span", {}, "0%"), el("span", {}, "100%")),
    el("p", { class: "fine" }, `The black line marks ${Math.round(thr * 100)}%, the minimum confidence for a diagnosis.`));
}

/* ======================================================= YIELD PLANNER */
async function loadMeta() { if (!META) META = await api("GET", "/api/meta"); return META; }
async function yieldView() {
  await loadMeta();
  const err = msgBox("err");
  const sel = (id, items, v) => el("select", { id }, ...items.map((x) => el("option", { value: x, selected: x === v }, x)));
  const dq = DIAG; DIAG = null;
  const f = {
    crop: sel("y-crop", META.crops, dq ? dq.yieldCrop : "Rice"),
    state: sel("y-state", META.states, META.states.includes(prefs().default_state) ? prefs().default_state : "Uttar Pradesh"),
    season: sel("y-season", META.seasons, "Kharif"),
    year: el("input", { id: "y-year", type: "number", min: 1990, max: 2050, required: true, value: new Date().getFullYear() }),
    area: el("input", { id: "y-area", type: "number", min: 0.01, step: "any", required: true, value: 1 }),
    rain: el("input", { id: "y-rain", type: "number", min: 50, max: 7000, step: "any", required: true }),
    fert: el("input", { id: "y-fert", type: "number", min: 0, max: 2000, step: "any", required: true }),
    pest: el("input", { id: "y-pest", type: "number", min: 0, max: 50, step: "any", required: true }),
    share: el("input", { id: "y-share", type: "number", min: 0, max: 100, step: "any" }),
    loss: el("input", { id: "y-loss", type: "number", min: 0, max: 100, step: "any" }),
  };
  const defaults = () => {
    const d = META.defaults.find((x) => x.Crop === f.crop.value); if (!d) return;
    f.fert.value = Math.round(d.fert * 10) / 10; f.pest.value = Math.round(d.pest * 100) / 100;
    f.rain.value = Math.round(META.state_rain[f.state.value] || d.rain);
  };
  defaults();
  const ctxBox = el("fieldset", { class: "ctx", hidden: !dq });
  const paintCtx = () => {
    ctxBox.hidden = !DIAGLIVE;
    if (!DIAGLIVE) return;
  };
  let DIAGLIVE = dq;
  if (dq) { f.share.value = Math.round(dq.share * 100); f.loss.value = Math.round(dq.loss * 100); }
  ctxBox.append(el("legend", {}, "Disease found on the leaf check"),
    el("p", { class: "line" }, dq ? `${dq.crop}: ${dq.condition}. The estimate will be lowered by this disease.` : ""),
    el("div", { class: "grid2" }, field("Share of the field affected (%)", f.share), field("Yield lost on affected plants (%)", f.loss)),
    el("p", { class: "fine", style: "margin-top:8px" }, "The loss rate is an assumed planning figure, not learned from the data. Change it to match advice from your local agriculture office."),
    el("div", { class: "row" }, el("button", { class: "btn ghost small", type: "button", on: { click: () => { DIAGLIVE = null; paintCtx(); } } }, "Ignore the disease")));
  f.crop.addEventListener("change", () => { defaults(); if (DIAGLIVE && f.crop.value !== DIAGLIVE.yieldCrop) { DIAGLIVE = null; paintCtx(); } });
  f.state.addEventListener("change", () => { const r = META.state_rain[f.state.value]; if (r) f.rain.value = Math.round(r); });

  const out = el("div", {}, el("p", { class: "empty" }, "Fill in the field details and press Estimate harvest."));
  const go_ = el("button", { class: "btn", type: "submit" }, "Estimate harvest");
  const form = el("form", { novalidate: true },
    ctxBox,
    el("div", { class: "grid2" }, field("Crop", f.crop), field("State", f.state), field("Season", f.season), field("Year", f.year),
      field(`Field size (${unitLabel()})`, f.area), field("Annual rainfall (mm)", f.rain), field("Fertiliser (kg per hectare)", f.fert), field("Pesticide (kg per hectare)", f.pest)),
    el("div", { class: "row" }, go_), err);
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); say(err, "");
    const area_ha = toHa(parseFloat(f.area.value));
    const body = { Crop: f.crop.value, State: f.state.value, Season: f.season.value, Crop_Year: f.year.value, Area: area_ha, Annual_Rainfall: f.rain.value, Fert_per_ha: f.fert.value, Pest_per_ha: f.pest.value };
    if (DIAGLIVE && f.crop.value === DIAGLIVE.yieldCrop) body.disease = { crop: DIAGLIVE.crop, condition: DIAGLIVE.condition, affected_share: f.share.value, loss_in_affected: f.loss.value };
    go_.disabled = true; go_.textContent = "Estimating…";
    try { render(await api("POST", "/api/yield", body), body, area_ha); }
    catch (x) { say(err, x.message); }
    finally { go_.disabled = false; go_.textContent = "Estimate harvest"; }
  });
  function render(j, body, area_ha) {
    const b = el("div", { class: "body" }), di = j.disease_impact;
    b.append(el("h3", {}, di ? "Expected harvest if the field is healthy" : "Expected harvest"),
      el("p", {}, el("b", {}, `${fmt(j.production)} ${j.production_unit}`), ` from ${fmt(fromHa(area_ha))} ${fromHa(area_ha)===1?unitLabel().replace(/s$/,''):unitLabel()}`));
    if (j.typical_low != null) {
      const lo = j.typical_low, hi = j.typical_high, v = j.yield_per_ha, max = Math.max(hi, v) * 1.1, x = (n) => Math.min(100, (n / max) * 100);
      b.append(el("h3", {}, `Compared with other ${body.Crop} records`),
        el("div", { class: "range" }, el("div", { class: "rail" }), el("div", { class: "band", style: `left:${x(lo).toFixed(1)}%;width:${(x(hi) - x(lo)).toFixed(1)}%` }), el("div", { class: "pin", style: `left:${x(v).toFixed(1)}%`, title: "This estimate" })),
        el("p", { class: "fine" }, `Green band: the middle 80% of historical ${body.Crop} yields (${fmt(lo)} to ${fmt(hi)} ${j.unit}); median ${fmt(j.typical_median)}. Black pin: this estimate.`));
    }
    if (di) {
      const keep = Math.max(0, Math.min(100, (di.production / (di.baseline_production || 1)) * 100)).toFixed(1);
      b.append(el("h3", {}, `With ${di.disease} on ${di.crop}`), el("div", { class: "scn" }, el("div", { class: "b2" }, el("i", { style: `width:${keep}%` })),
        el("p", {}, el("b", {}, `${fmt(di.production)} ${j.production_unit}`), ` instead of ${fmt(di.baseline_production)} ${j.production_unit} if the field were healthy`),
        el("p", { class: "note" }, `About ${fmt(di.production_lost)} ${j.production_unit} at risk (${(di.loss_fraction * 100).toFixed(1)}% of the healthy estimate): ${fmt(di.affected_share * 100)}% of the field affected, ${fmt(di.loss_in_affected * 100)}% lost on affected plants.`)),
        el("p", { class: "fine" }, di.note));
    }
    j.notes.forEach((n) => b.append(el("p", { class: "note" }, n)));
    const summary = { crop: body.Crop, state: body.State, season: body.Season, year: Number(body.Crop_Year), area_ha, yield_per_ha: j.yield_per_ha, production: j.production, unit: j.unit, production_unit: j.production_unit };
    if (di) summary.disease = { condition: di.disease, production: di.production, production_lost: di.production_lost };
    const sv = saveRow(async () => { await save("yield", `${body.Crop} in ${body.State}, ${body.Season} ${body.Crop_Year}`, summary); });
    b.append(el("div", { class: "row" }, sv.btn, el("button", { class: "btn ghost small", type: "button", on: { click: () => { LEAFCTX = body.Crop; go("leaf"); } } }, `Check a ${body.Crop} leaf for disease`)));
    b.append(el("p", { class: "fine", style: "margin-top:14px" }, "This is a statistical estimate from past state-level records, not a guarantee. Weather in the season, pests and soil can move the real result. On held-out future years the typical error was about 16%."));
    out.replaceChildren(el("article", { class: "res" }, el("div", { class: "head" },
      el("div", { class: "k" }, `${body.Crop}, ${body.State}, ${body.Season} ${body.Crop_Year}`), el("div", { class: "t" }, fmt(j.yield_per_ha), el("small", {}, j.unit))), b));
    if (prefs().autosave) sv.run();
  }
  view.replaceChildren(header("Yield Planner", "Fertiliser and pesticide are amounts per hectare. Choosing a crop fills typical values you can change."),
    el("div", { class: "cols" }, el("div", { class: "pane" }, form), out));
}

/* ======================================================= JOURNAL */
async function journal() {
  let kind = "", q = "";
  const list = el("div", {});
  const search = el("input", { class: "search", type: "search", placeholder: "Search your entries", "aria-label": "Search your entries" });
  const seg = el("div", { class: "seg", role: "group", "aria-label": "Filter" });
  [["", "All"], ["leaf", "Leaf checks"], ["yield", "Estimates"]].forEach(([k, label]) => {
    const b = el("button", { type: "button", "aria-pressed": k === kind, on: { click: () => { kind = k; seg.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === b)); load(); } } }, label);
    seg.append(b);
  });
  let t; search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { q = search.value; load(); }, 200); });
  async function load() {
    const j = await api("GET", `/api/journal?kind=${kind}&q=${encodeURIComponent(q)}`);
    if (!j.items.length) return list.replaceChildren(el("p", { class: "empty" }, q || kind ? "No entries match." : "Nothing saved yet. Results from Leaf Doctor and Yield Planner are saved here."));
    list.replaceChildren(...j.items.map(entryEl));
  }
  function entryEl(e) {
    const note = el("textarea", { maxlength: 1000, "aria-label": "Your note", placeholder: "Add a note: where, which field, what you did next" }, e.note);
    const d = el("details", { class: "entry" }, el("summary", {}, el("i", { class: "dot " + dotClass(e) }), el("span", { class: "ti" }, e.title), el("time", { class: "fine" }, when(e.created_at)), el("span", { class: "su fine", style: "grid-column:2/4" }, subtitle(e))),
      el("div", { class: "more" }, note, el("div", { class: "row", style: "margin:0" },
        el("button", { class: "btn small", type: "button", on: { click: async () => { try { await api("PATCH", `/api/journal/${e.id}`, { note: note.value }); toast("Note saved"); } catch (x) { toast(x.message); } } } }, "Save note"),
        el("button", { class: "btn danger small", type: "button", on: { click: async () => { if (!confirm("Delete this entry?")) return; try { await api("DELETE", `/api/journal/${e.id}`); d.remove(); toast("Entry deleted"); } catch (x) { toast(x.message); } } } }, "Delete"))));
    return d;
  }
  view.replaceChildren(header("Journal", "Every diagnosis and estimate you save, with your own notes."),
    el("div", { class: "tools" }, seg, search, el("a", { class: "btn ghost small", href: "/api/journal/export.csv", download: "seedily-journal.csv" }, "Export CSV")), list);
  await load();
}

/* ======================================================= LIBRARY */
async function library() {
  if (!LIB) LIB = (await api("GET", "/api/library")).items;
  let sel = LIB[0], q = "", crop = "", type = "";
  const left = el("div", { class: "libl" }), right = el("div", { class: "pane" });
  const crops = [...new Set(LIB.map((x) => x.crop))].sort();
  const search = el("input", { class: "search", type: "search", placeholder: "Search conditions", "aria-label": "Search conditions", on: { input: () => { q = search.value.toLowerCase(); paintList(); } } });
  const cropSel = el("select", { "aria-label": "Crop", on: { change: () => { crop = cropSel.value; paintList(); } } }, el("option", { value: "" }, "All crops"), ...crops.map((c) => el("option", { value: c }, c)));
  const typeSel = el("select", { "aria-label": "Type", on: { change: () => { type = typeSel.value; paintList(); } } }, el("option", { value: "" }, "All types"),
    ...[["healthy", "Healthy"], ["fungal", "Fungal"], ["bacterial", "Bacterial"], ["viral", "Viral"], ["oomycete", "Water mould"], ["pest", "Pest"]].map(([v, l]) => el("option", { value: v }, l)));
  function paintList() {
    const items = LIB.filter((x) => (!crop || x.crop === crop) && (!type || x.kind === type) && (!q || (x.crop + " " + x.condition).toLowerCase().includes(q)));
    const out = []; let last = "";
    items.forEach((x) => {
      if (x.crop !== last) { out.push(el("h4", {}, x.crop)); last = x.crop; }
      out.push(el("button", { type: "button", "aria-current": x === sel, on: { click: () => { sel = x; paintList(); paintDetail(); } } },
        el("span", {}, x.condition), el("i", { class: "dot " + (x.healthy ? "" : x.kind === "pest" ? "y" : "s") })));
    });
    left.replaceChildren(...(out.length ? out : [el("p", { class: "empty" }, "No conditions match.")]));
  }
  function paintDetail() {
    const x = sel, cls = x.healthy ? "healthy" : "sick";
    right.replaceChildren(el("div", { class: "k fine" }, x.crop), el("h2", { style: "font-size:1.7rem;margin:2px 0 8px" }, x.condition), el("span", { class: "chip " + cls }, x.kind_label),
      x.summary && el("p", { style: "margin-top:14px" }, x.summary),
      x.actions.length ? el("h3", { style: "margin-top:18px;font-size:1.05rem" }, x.healthy ? "Keep it that way" : "What growers usually do") : null,
      x.actions.length ? el("ul", { class: "lim" }, ...x.actions.map((a) => el("li", {}, a))) : null,
      x.yield_crop && el("div", { class: "row" }, el("button", { class: "btn small", type: "button", on: { click: () => { DIAG = { crop: x.crop, condition: x.condition, yieldCrop: x.yield_crop, loss: 0.2, share: 0 }; DIAG = null; go("yield"); } } }, `Plan a ${x.yield_crop} harvest`)),
      el("p", { class: "fine", style: "margin-top:16px" }, "General guidance only. Confirm with your local agriculture office before spraying."));
  }
  view.replaceChildren(header("Crop Library", "Every condition Leaf Doctor can recognise, with what it looks like and what growers usually do."),
    el("div", { class: "filters" }, search, cropSel, typeSel), el("div", { class: "lib" }, left, right));
  paintList(); paintDetail();
}

/* ======================================================= MODEL REPORT */
async function report() {
  const j = await api("GET", "/api/report"), d = j.disease, y = j.yield_, out = [header("Model report", "What was measured, on which data, and what to keep in mind when reading the numbers.")];
  const stat = (v, l) => el("div", {}, el("b", {}, v), el("span", {}, l));
  const tw = (t) => el("div", { class: "tw" }, t);
  if (d) {
    out.push(el("h2", { class: "s" }, "Leaf disease model"),
      el("div", { class: "stats" }, stat(pct(d.test_accuracy), "accuracy on unseen test images"), stat(pct(d.test_macro_f1), "macro F1 (all classes equal)"), stat(String(d.n_classes), "crop and disease classes"), stat(fmt(d.n_images), "images used")),
      el("p", { class: "fine" }, `Split: ${fmt(d.split.train)} train, ${fmt(d.split.val)} validation, ${fmt(d.split.test)} test. The test set was used once, after choosing the model on validation.`),
      tw(el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "Candidate"), el("th", { class: "n" }, "Validation accuracy"))),
        el("tbody", {}, ...Object.entries(d.validation_accuracy).map(([k, v]) => el("tr", { class: k === d.chosen_model ? "pick" : "" }, el("td", {}, k + (k === d.chosen_model ? " (chosen)" : "")), el("td", { class: "n" }, pct(v))))))),
      el("h2", { class: "s" }, "Confidence versus accuracy"),
      tw(el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "Only answer when confidence is"), el("th", { class: "n" }, "Photos answered"), el("th", { class: "n" }, "Accuracy of those"))),
        el("tbody", {}, ...Object.entries(d.confidence_threshold_tradeoff).map(([k, v]) => el("tr", {}, el("td", {}, `${Math.round(k * 100)}% or higher`), el("td", { class: "n" }, pct(v.coverage)), el("td", { class: "n" }, v.accuracy_when_answered == null ? "–" : pct(v.accuracy_when_answered))))))),
      el("details", { class: "cm" }, el("summary", {}, "Confusion matrix"), el("img", { src: "/reports/disease_confusion_matrix.png", alt: "Confusion matrix on the test set" })));
  }
  if (y) {
    const rows = y.random_split.map((m) => el("tr", { class: m.model.includes("chosen") ? "pick" : "" }, el("td", {}, m.model), el("td", { class: "n" }, m.R2_log.toFixed(3)), el("td", { class: "n" }, m.R2_yield.toFixed(3)), el("td", { class: "n" }, m.median_abs_pct_error + "%")));
    const t = y.temporal_split[0];
    rows.push(el("tr", {}, el("td", {}, "Chosen model, trained to 2014, tested on 2015–2020"), el("td", { class: "n" }, t.R2_log.toFixed(3)), el("td", { class: "n" }, t.R2_yield.toFixed(3)), el("td", { class: "n" }, t.median_abs_pct_error + "%")));
    out.push(el("h2", { class: "s" }, "Yield model"), el("p", { class: "fine" }, `${fmt(y.dataset.rows_used)} records, ${y.dataset.crops} crops, ${y.dataset.states} states, ${y.dataset.years[0]}–${y.dataset.years[1]}.`),
      tw(el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "Model and test"), el("th", { class: "n" }, "R² (log yield)"), el("th", { class: "n" }, "R² (yield)"), el("th", { class: "n" }, "Typical error"))), el("tbody", {}, ...rows))),
      el("p", { class: "fine" }, "What drives the estimate most: " + y.permutation_importance.slice(0, 4).map((p) => p[0].replace("_per_ha", " per ha").replace("Annual_", "").replace("Crop_Year", "Year")).join(", ") + "."));
  }
  out.push(el("h2", { class: "s" }, "Limits to know about"), el("ul", { class: "lim" },
    el("li", {}, "Leaf photos in the training data are lab-style (one leaf, plain background). Field photos with soil, hands or several leaves will be less accurate. The app says “Not sure” when confidence is low."),
    el("li", {}, "The same physical leaf can appear in more than one image in this dataset. Random splits can therefore flatter the accuracy; treat the number as an upper bound."),
    el("li", {}, "The disease model uses hand-crafted colour, texture and edge features with a scikit-learn classifier. A deep network such as MobileNet is the natural next step."),
    el("li", {}, "The yield model learns from state-level averages, so it describes typical outcomes for a crop, state and season rather than one particular farm."),
    el("li", {}, "A photo check refuses blank, flat-colour, noisy or plant-free images. It is a sanity check, not a leaf detector: a colourful photo of something else can still pass."),
    el("li", {}, "The two tools are linked only where both datasets cover the crop (potato, maize and soybean). The loss rate used for a disease scenario is an assumed planning figure, not learned from the data.")));
  view.replaceChildren(...out);
}

/* ======================================================= SETTINGS */
/* Guest upgrade, step two: the emailed 6-digit code finishes the account. */
function codeStep(form, e, email) {
  const c = el("input", { inputmode: "numeric", maxlength: 6, autocomplete: "one-time-code", required: true });
  const f2 = el("form", { novalidate: true }, el("p", { class: "d" }, `We sent a 6-digit code to ${email}. It works for 10 minutes.`), field("Code", c), e, el("div", { class: "row", style: "margin:0" }, el("button", { class: "btn", type: "submit" }, "Verify and create account")));
  f2.addEventListener("submit", async (ev) => { ev.preventDefault(); say(e, ""); try { const j = await api("POST", "/api/auth/verify", { email, code: c.value }); ME = j.user; paintWho(); toast("Account created"); settings(); } catch (x) { say(e, x.message); } });
  form.replaceWith(f2); c.focus();
}

async function settings() {
  const sections = [header("Settings")];
  if (ME.guest) {
    const e = msgBox("err"), n = el("input", { required: true, maxlength: 60, autocomplete: "name" }), m = el("input", { type: "email", required: true, autocomplete: "email" }), p = el("input", { type: "password", minlength: 8, required: true, autocomplete: "new-password" });
    const form = el("form", { novalidate: true }, field("Your name", n), field("Email", m), field("Password (at least 8 characters)", p), e, el("div", { class: "row", style: "margin:0" }, el("button", { class: "btn", type: "submit" }, "Create account")));
    form.addEventListener("submit", async (ev) => { ev.preventDefault(); say(e, ""); try { const j = await api("POST", "/api/auth/upgrade", { name: n.value, email: m.value, password: p.value }); codeStep(form, e, j.email); } catch (x) { say(e, x.message); } });
    sections.push(el("section", {}, el("h2", {}, "Create your account"), el("p", { class: "d" }, "You are a guest. Create an account to keep your journal and open it on other devices. What you saved so far stays."), form));
  } else {
    const e = msgBox("err"), n = el("input", { value: ME.name, required: true, maxlength: 60 });
    const form = el("form", { novalidate: true }, field("Name", n), field("Email", el("input", { value: ME.email, disabled: true })), e,
      el("div", { class: "row", style: "margin:0" }, el("button", { class: "btn", type: "submit" }, "Save profile")));
    form.addEventListener("submit", async (ev) => { ev.preventDefault(); say(e, ""); try { ME = (await api("PATCH", "/api/me", { name: n.value })).user; paintWho(); toast("Profile saved"); } catch (x) { say(e, x.message); } });
    sections.push(el("section", {}, el("h2", {}, "Profile"), form));
  }
  await loadMeta();
  const e2 = msgBox("err");
  const pref = async (patch, note) => { try { ME = (await api("PATCH", "/api/me", { prefs: patch })).user; applyTheme(); toast(note || "Saved"); } catch (x) { say(e2, x.message); } };
  const theme = el("select", { on: { change: () => pref({ theme: theme.value }) } }, ...[["dark", "Dark steel"], ["light", "Light steel"]].map(([v, l]) => el("option", { value: v, selected: v === prefs().theme }, l)));
  const unit = el("select", { on: { change: () => pref({ area_unit: unit.value }) } }, el("option", { value: "ha", selected: prefs().area_unit === "ha" }, "Hectares"), el("option", { value: "acre", selected: prefs().area_unit === "acre" }, "Acres"));
  const st = el("select", { on: { change: () => pref({ default_state: st.value }) } }, el("option", { value: "" }, "No default"), ...META.states.map((s) => el("option", { value: s, selected: s === prefs().default_state }, s)));
  const auto = el("input", { type: "checkbox", checked: prefs().autosave, on: { change: () => pref({ autosave: auto.checked }) } });
  sections.push(el("section", {}, el("h2", {}, "Appearance and units"), el("p", { class: "d" }, "These apply on every device you sign in on."),
    el("div", { class: "grid2" }, field("Theme", theme), field("Field size unit", unit), field("Default state for yield estimates", st)),
    el("label", { class: "switch" }, el("span", {}, el("b", {}, "Save results automatically"), el("br"), el("span", { class: "fine" }, "Add every diagnosis and estimate to your journal as soon as it appears.")), auto), e2));
  if (!ME.guest) {
    const e = msgBox("err"), ok = msgBox("ok"), a = el("input", { type: "password", autocomplete: "current-password", required: true }), b = el("input", { type: "password", autocomplete: "new-password", minlength: 8, required: true });
    const form = el("form", { novalidate: true }, field("Current password", a), field("New password (at least 8 characters)", b), e, ok, el("div", { class: "row", style: "margin:0" }, el("button", { class: "btn", type: "submit" }, "Change password")));
    form.addEventListener("submit", async (ev) => { ev.preventDefault(); say(e, ""); say(ok, ""); try { await api("POST", "/api/me/password", { current: a.value, new: b.value }); a.value = b.value = ""; say(ok, "Password changed."); } catch (x) { say(e, x.message); } });
    sections.push(el("section", {}, el("h2", {}, "Password"), form));
  }
  sections.push(el("section", {}, el("h2", {}, "Your data"), el("p", { class: "d" }, "Download everything stored for this account: your profile and every journal entry."),
    el("a", { class: "btn ghost", href: "/api/me/export", download: "seedily-export.json" }, "Download my data")));
  const e3 = msgBox("err"), pw = el("input", { type: "password", autocomplete: "current-password" });
  const del = el("form", { novalidate: true }, ME.guest ? null : field("Your password", pw), e3, el("div", { class: "row", style: "margin:0" }, el("button", { class: "btn danger", type: "submit" }, "Delete account and journal")));
  del.addEventListener("submit", async (ev) => { ev.preventDefault(); say(e3, ""); if (!confirm("Delete your account and everything in your journal? This cannot be undone.")) return; try { const j = await api("DELETE", "/api/me", { password: pw.value }); location.href = j.redirect; } catch (x) { say(e3, x.message); } });
  sections.push(el("section", {}, el("h2", {}, "Delete account"), el("p", { class: "d" }, "This removes your account and all saved entries for good."), del));
  view.replaceChildren(el("div", { class: "set" }, ...sections));
}

/* ---------- start ---------- */
(async function start() {
  try { ME = (await api("GET", "/api/me")).user; } catch (e) { return; }
  applyTheme(); paintWho();
  addEventListener("hashchange", route);
  route();
})();
