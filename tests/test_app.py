"""API tests. Run from the project root:  python -m unittest discover -s tests -v"""
import io
import os
import sys
import unittest

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "app"))
from app import app  # noqa: E402
from core import accounts, mailer  # noqa: E402

GOOD = {"Crop": "Rice", "State": "Punjab", "Season": "Kharif", "Crop_Year": 2019,
        "Area": 2, "Annual_Rainfall": 800, "Fert_per_ha": 150, "Pest_per_ha": 0.4}


def authed():
    c = app.test_client()
    c.environ_base["HTTP_X_REQUESTED_WITH"] = "seedily"
    accounts._attempts.clear()
    assert c.post("/api/auth/guest").status_code == 201
    return c


def png_bytes(color=(40, 140, 60), size=(200, 160)):
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, "PNG")
    buf.seek(0)
    return buf


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.c = authed()

    # ---- basics
    def test_health_and_page(self):
        r = self.c.get("/health")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json["disease_model"] and r.json["yield_model"])
        page = self.c.get("/")
        self.assertEqual(page.status_code, 200)
        self.assertIn(b"Seedily", page.data)

    def test_meta(self):
        j = self.c.get("/api/meta").json
        self.assertEqual(len(j["crops"]), 55)
        self.assertIn("Kharif", j["seasons"])
        self.assertIn("Rice", j["combos"])

    # ---- yield
    def test_yield_ok_and_scales_with_area(self):
        a = self.c.post("/api/yield", json=GOOD).json
        b = self.c.post("/api/yield", json={**GOOD, "Area": 20}).json
        self.assertGreater(a["yield_per_ha"], 0)
        self.assertAlmostEqual(a["yield_per_ha"], b["yield_per_ha"], places=6)  # area must not change per-ha yield
        self.assertAlmostEqual(b["production"], a["production"] * 10, delta=0.5)
        self.assertEqual(a["unit"], "tonnes per hectare")

    def test_yield_sane_for_known_crops(self):
        wheat = self.c.post("/api/yield", json={**GOOD, "Crop": "Wheat", "Season": "Rabi"}).json["yield_per_ha"]
        self.assertTrue(2.5 < wheat < 6.5, wheat)          # Punjab wheat is ~4-5 t/ha
        rice = self.c.post("/api/yield", json=GOOD).json["yield_per_ha"]
        self.assertTrue(2.0 < rice < 6.5, rice)            # Punjab rice is ~3-4 t/ha

    def test_yield_coconut_unit(self):
        j = self.c.post("/api/yield", json={**GOOD, "Crop": "Coconut", "State": "Kerala", "Season": "Whole Year"}).json
        self.assertEqual(j["unit"], "nuts per hectare")

    def test_yield_warns_on_unseen_combo_and_future_year(self):
        j = self.c.post("/api/yield", json={**GOOD, "State": "Goa", "Crop_Year": 2030}).json
        self.assertTrue(j["notes"])

    def test_yield_rejects_bad_input(self):
        for bad in ({"Crop": "Unobtainium"}, {"State": "Atlantis"}, {"Area": -1}, {"Area": "abc"},
                    {"Annual_Rainfall": 1e6}, {"Crop_Year": 1800}):
            r = self.c.post("/api/yield", json={**GOOD, **bad})
            self.assertEqual(r.status_code, 400, bad)
            self.assertIn("error", r.json)
        self.assertEqual(self.c.post("/api/yield", data="not json").status_code, 400)

    # ---- disease
    def test_disease_rejects_missing_wrong_and_corrupt(self):
        self.assertEqual(self.c.post("/api/disease").status_code, 400)
        r = self.c.post("/api/disease", data={"image": (io.BytesIO(b"hello"), "x.txt")}, content_type="multipart/form-data")
        self.assertEqual(r.status_code, 400)
        r = self.c.post("/api/disease", data={"image": (io.BytesIO(b"not an image"), "x.jpg")}, content_type="multipart/form-data")
        self.assertEqual(r.status_code, 400)

    def test_disease_rejects_oversize(self):
        big = io.BytesIO(b"0" * (7 * 1024 * 1024))
        r = self.c.post("/api/disease", data={"image": (big, "big.jpg")}, content_type="multipart/form-data")
        self.assertEqual(r.status_code, 413)

    def test_photo_gate_rejects_non_leaf_inputs(self):
        """Blank, flat-colour, noisy and plant-free images must not get a diagnosis."""
        rng = np.random.default_rng(0)
        cases = {
            "flat green": np.full((160, 200, 3), (40, 150, 60), np.uint8),
            "white page": np.full((160, 200, 3), 255, np.uint8),
            "black": np.zeros((160, 200, 3), np.uint8),
            "noise": rng.integers(0, 255, (160, 200, 3), dtype=np.uint8),
        }
        for name, arr in cases.items():
            buf = io.BytesIO()
            Image.fromarray(arr).save(buf, "PNG")
            buf.seek(0)
            r = self.c.post("/api/disease", data={"image": (buf, "x.png")}, content_type="multipart/form-data")
            self.assertEqual(r.status_code, 422, name)
            self.assertIn("usable leaf photo", r.json["error"])

    def _sample_leaf(self):
        d = os.path.join(ROOT, "tests", "samples")
        if not os.path.isdir(d):
            self.skipTest("no tests/samples folder")
        cls = sorted(os.listdir(d))[0]
        fn = sorted(os.listdir(os.path.join(d, cls)))[0]
        return open(os.path.join(d, cls, fn), "rb"), fn

    def test_disease_returns_structured_answer(self):
        fh, fn = self._sample_leaf()
        r = self.c.post("/api/disease", data={"image": (fh, fn)}, content_type="multipart/form-data")
        fh.close()
        self.assertEqual(r.status_code, 200)
        j = r.json
        self.assertEqual(len(j["top3"]), 3)
        probs = [t["probability"] for t in j["top3"]]
        self.assertEqual(probs, sorted(probs, reverse=True))
        self.assertTrue(0 <= j["prediction"]["confidence"] <= 1)
        self.assertIn("confident", j)

    def test_disease_on_real_sample_images(self):
        """If sample PlantVillage images exist locally, check the app labels most of them correctly."""
        d = os.path.join(ROOT, "tests", "samples")
        if not os.path.isdir(d):
            self.skipTest("no tests/samples folder")
        ok = n = 0
        for cls in sorted(os.listdir(d)):
            for fn in sorted(os.listdir(os.path.join(d, cls)))[:5]:
                with open(os.path.join(d, cls, fn), "rb") as fh:
                    r = self.c.post("/api/disease", data={"image": (fh, fn)}, content_type="multipart/form-data")
                n += 1
                ok += r.json["prediction"]["label"] == cls
        self.assertGreater(ok / n, 0.8, f"{ok}/{n}")


class LinkTests(unittest.TestCase):
    """The leaf result and the yield estimate are connected for crops both datasets cover."""

    def setUp(self):
        self.c = authed()

    # ---- core.impact
    def test_crop_map_targets_exist_in_yield_data(self):
        from core import impact
        crops = self.c.get("/api/meta").json["crops"]
        for yield_crop in impact.CROP_MAP.values():
            self.assertIn(yield_crop, crops)

    def test_yield_link_only_for_shared_crops(self):
        from core import impact
        self.assertTrue(impact.yield_link("Potato", "oomycete")["available"])
        self.assertEqual(impact.yield_link("Maize (corn)", "fungal")["yield_crop"], "Maize")
        no = impact.yield_link("Tomato", "fungal")
        self.assertFalse(no["available"])
        self.assertIn("Tomato", no["reason"])

    def test_disease_impact_math(self):
        from core import impact
        r = impact.disease_impact(10.0, 2.0, 0.5, 0.4)  # 20% of the healthy estimate
        self.assertAlmostEqual(r["loss_fraction"], 0.2)
        self.assertAlmostEqual(r["yield_per_ha"], 8.0)
        self.assertAlmostEqual(r["production"], 16.0)
        self.assertAlmostEqual(r["production_lost"], 4.0)

    # ---- /api/yield with a disease scenario
    def _potato(self, **extra):
        body = {**GOOD, "Crop": "Potato", "State": "Uttar Pradesh", "Season": "Rabi", "Area": 4}
        return self.c.post("/api/yield", json={**body, **extra})

    def test_no_scenario_without_disease(self):
        self.assertIsNone(self._potato().json["disease_impact"])

    def test_scenario_lowers_production_not_baseline(self):
        base = self._potato().json
        r = self._potato(disease={"crop": "Potato", "condition": "Late blight",
                                  "affected_share": 50, "loss_in_affected": 40}).json
        di = r["disease_impact"]
        self.assertEqual(r["yield_per_ha"], base["yield_per_ha"])  # headline stays the healthy estimate
        self.assertAlmostEqual(di["baseline_production"], base["production"], delta=0.2)
        self.assertAlmostEqual(di["production"], base["production"] * 0.8, delta=0.3)
        self.assertGreater(di["production_lost"], 0)

    def test_zero_affected_means_no_loss(self):
        di = self._potato(disease={"crop": "Potato", "condition": "Healthy",
                                   "affected_share": 0, "loss_in_affected": 40}).json["disease_impact"]
        self.assertAlmostEqual(di["production"], di["baseline_production"], delta=0.2)

    def test_scenario_rejects_wrong_crop_and_bad_numbers(self):
        for dis in ({"crop": "Tomato", "affected_share": 10, "loss_in_affected": 10},
                    {"crop": "Potato", "affected_share": 120, "loss_in_affected": 10},
                    {"crop": "Potato", "affected_share": 10, "loss_in_affected": -5},
                    {"crop": "Potato", "affected_share": "x", "loss_in_affected": 10},
                    "late blight"):
            r = self._potato(disease=dis)
            self.assertEqual(r.status_code, 400, dis)
            self.assertIn("error", r.json)

    # ---- /api/disease hands the diagnosis to the yield module
    def _fake_leaf(self, label, p):
        import app as appmod

        class Fake:
            def predict_proba(self, X):
                rest = (1 - p) / 2
                return np.array([[p, rest, rest]])
        classes = [label, "Apple___healthy", "Tomato___Late_blight"]
        old = (appmod.DISEASE, appmod.GATE)
        appmod.DISEASE, appmod.GATE = {"model": Fake(), "classes": classes}, None  # skip photo check for the fake
        try:
            buf = io.BytesIO()
            Image.fromarray(np.random.default_rng(1).integers(0, 255, (96, 96, 3), dtype=np.uint8)).save(buf, "PNG")
            buf.seek(0)
            return self.c.post("/api/disease", data={"image": (buf, "x.png")}, content_type="multipart/form-data").json
        finally:
            appmod.DISEASE, appmod.GATE = old

    def test_confident_potato_diagnosis_links_to_yield(self):
        j = self._fake_leaf("Potato___Late_blight", 0.9)
        self.assertTrue(j["confident"])
        self.assertTrue(j["yield_link"]["available"])
        self.assertEqual(j["yield_link"]["yield_crop"], "Potato")
        self.assertGreater(j["yield_link"]["loss_in_affected_default"], 0)

    def test_unlinked_crop_and_unsure_result_are_not_carried(self):
        j = self._fake_leaf("Tomato___Late_blight", 0.9)
        self.assertFalse(j["yield_link"]["available"])
        j = self._fake_leaf("Potato___Late_blight", 0.4)  # below the 50% threshold
        self.assertFalse(j["confident"])
        self.assertFalse(j["yield_link"]["available"])

    def test_healthy_leaf_links_with_no_default_loss(self):
        j = self._fake_leaf("Potato___healthy", 0.95)
        self.assertEqual(j["yield_link"]["loss_in_affected_default"], 0.0)
        self.assertEqual(j["yield_link"]["affected_share_default"], 0.0)


if __name__ == "__main__":
    unittest.main()


def last_code(email):
    """The 6-digit code in the newest email sent to this address."""
    import re
    mail = [m for m in mailer.OUTBOX if m["to"] == email][-1]
    return re.search(r"\b(\d{6})\b", mail["text"]).group(1)


def fresh():
    accounts._attempts.clear()
    c = app.test_client()
    c.environ_base["HTTP_X_REQUESTED_WITH"] = "seedily"
    return c


class AccountTests(unittest.TestCase):
    def test_protected_routes_need_login(self):
        c = fresh()
        for url in ("/api/meta", "/api/journal", "/api/dashboard", "/api/me", "/api/library"):
            self.assertEqual(c.get(url).status_code, 401, url)
        self.assertEqual(c.post("/api/yield", json=GOOD).status_code, 401)
        self.assertEqual(c.get("/app").status_code, 302)
        self.assertEqual(c.get("/").status_code, 200)

    def test_csrf_header_required(self):
        c = app.test_client()
        accounts._attempts.clear()
        self.assertEqual(c.post("/api/auth/guest").status_code, 403)

    def test_signup_login_logout(self):
        c = fresh()
        email = f"t{os.urandom(4).hex()}@example.com"
        self.assertEqual(c.post("/api/auth/signup", json={"name": "Test User", "email": email, "password": "short"}).status_code, 400)
        r = c.post("/api/auth/signup", json={"name": "Test User", "email": email, "password": "longenough1"})
        self.assertEqual((r.status_code, r.json["verify"]), (202, True))
        self.assertEqual(c.get("/api/me").status_code, 401)  # no account until the code is entered
        good = last_code(email)
        wrong = "000000" if good != "000000" else "111111"
        self.assertEqual(c.post("/api/auth/verify", json={"email": email, "code": wrong}).status_code, 400)
        self.assertEqual(c.post("/api/auth/verify", json={"email": email, "code": good}).status_code, 201)
        self.assertEqual(c.get("/api/me").json["user"]["email"], email)
        self.assertEqual(c.post("/api/auth/signup", json={"name": "Dup", "email": email, "password": "longenough1"}).status_code, 409)
        c.post("/api/auth/logout")
        self.assertEqual(c.get("/api/me").status_code, 401)
        self.assertEqual(c.post("/api/auth/login", json={"email": email, "password": "wrong-pass"}).status_code, 401)
        self.assertEqual(c.post("/api/auth/login", json={"email": email, "password": "longenough1"}).status_code, 200)
        self.assertEqual(c.delete("/api/me", json={"password": "longenough1"}).status_code, 200)
        self.assertEqual(c.get("/api/me").status_code, 401)

    def test_journal_crud_and_isolation(self):
        a, b = authed(), authed()
        r = a.post("/api/journal", json={"kind": "leaf", "title": "Potato: Late blight", "summary": {"confidence": 0.9}})
        self.assertEqual(r.status_code, 201)
        i = r.json["item"]["id"]
        self.assertEqual(a.patch(f"/api/journal/{i}", json={"note": "north plot"}).status_code, 200)
        self.assertEqual(a.get("/api/journal").json["items"][0]["note"], "north plot")
        self.assertEqual(len(b.get("/api/journal").json["items"]), 0)
        self.assertEqual(b.delete(f"/api/journal/{i}").status_code, 404)
        self.assertEqual(a.post("/api/journal", json={"kind": "bogus", "title": "x", "summary": {}}).status_code, 400)
        self.assertIn("text/csv", a.get("/api/journal/export.csv").content_type)
        self.assertEqual(a.delete(f"/api/journal/{i}").status_code, 200)
        self.assertEqual(a.get("/api/dashboard").json["counts"]["leaf"], 0)

    def test_code_limits_and_password_reset(self):
        c = fresh()
        email = f"r{os.urandom(4).hex()}@example.com"
        c.post("/api/auth/signup", json={"name": "Reset Me", "email": email, "password": "longenough1"})
        self.assertEqual(c.post("/api/auth/resend", json={"email": email}).status_code, 429)  # too soon
        code = last_code(email)
        wrong = "000000" if code != "000000" else "111111"
        for _ in range(accounts.CODE_TRIES):
            accounts._attempts.clear()
            c.post("/api/auth/verify", json={"email": email, "code": wrong})
        accounts._attempts.clear()
        self.assertEqual(c.post("/api/auth/verify", json={"email": email, "code": code}).status_code, 429)  # locked out
        # a new code starts over; forgot-password then sets a new password
        import sqlite3
        from core import store
        con = sqlite3.connect(store.db_path()); con.execute("UPDATE email_codes SET sent_at=0, attempts=0 WHERE email=?", (email,)); con.commit(); con.close()
        c.post("/api/auth/resend", json={"email": email})
        self.assertEqual(c.post("/api/auth/verify", json={"email": email, "code": last_code(email)}).status_code, 201)
        c.post("/api/auth/logout")
        self.assertEqual(c.post("/api/auth/forgot", json={"email": "nobody@example.com"}).json["ok"], True)  # same reply, no account
        self.assertFalse([m for m in mailer.OUTBOX if m["to"] == "nobody@example.com"])
        self.assertEqual(c.post("/api/auth/forgot", json={"email": email}).status_code, 200)
        self.assertEqual(c.post("/api/auth/reset", json={"email": email, "code": last_code(email), "password": "brandnew-pass1"}).status_code, 200)
        self.assertEqual(c.post("/api/auth/login", json={"email": email, "password": "longenough1"}).status_code, 401)
        self.assertEqual(c.post("/api/auth/login", json={"email": email, "password": "brandnew-pass1"}).status_code, 200)

    def test_prefs_validation_and_guest_upgrade(self):
        c = authed()
        self.assertEqual(c.patch("/api/me", json={"prefs": {"theme": "neon"}}).status_code, 400)
        self.assertEqual(c.patch("/api/me", json={"prefs": {"theme": "dark", "area_unit": "acre"}}).status_code, 200)
        self.assertEqual(c.get("/api/me").json["user"]["prefs"]["area_unit"], "acre")
        c.post("/api/journal", json={"kind": "yield", "title": "t", "summary": {}})
        email = f"u{os.urandom(4).hex()}@example.com"
        self.assertEqual(c.post("/api/auth/upgrade", json={"name": "Up Grade", "email": email, "password": "longenough1"}).status_code, 202)
        self.assertTrue(c.get("/api/me").json["user"]["guest"])
        self.assertEqual(c.post("/api/auth/verify", json={"email": email, "code": last_code(email)}).status_code, 201)
        self.assertFalse(c.get("/api/me").json["user"]["guest"])
        self.assertEqual(len(c.get("/api/journal").json["items"]), 1)

    def test_security_headers_and_library(self):
        c = authed()
        r = c.get("/api/library")
        self.assertGreater(len(r.json["items"]), 30)
        self.assertIn("script-src 'self'", c.get("/").headers["Content-Security-Policy"])
