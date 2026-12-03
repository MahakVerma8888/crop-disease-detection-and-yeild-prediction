# Seedily: crop disease detection and yield planning

Seedily is a small web platform for growers. You open a landing page, create an account (or try it as a guest) and work inside a workspace with these modules:

- **Leaf Doctor.** Upload a leaf photo and get the crop, the disease (or "healthy"), a confidence score and general crop-protection steps. If the model is unsure it says so instead of guessing.
- **Yield Planner.** Enter crop, state, season, year, rainfall, fertiliser and pesticide per hectare and the field size. It returns yield per hectare, total production and how that compares with historical records. A diagnosis from Leaf Doctor can be carried in as a disease scenario.
- **Journal.** Every diagnosis and estimate can be saved, searched, annotated and exported as CSV.
- **Crop Library.** Browse all 38 conditions the model recognises, with what they look like and what growers usually do.
- **Model report.** Measured accuracy, confidence trade-offs, confusion matrix and known limits.
- **Settings.** Profile, theme, area unit (hectares or acres), default state, auto-save, password change, data export and account deletion.

Everything runs without a CDN or external API (fonts are bundled), so it works offline.

## Run it

```bash
pip install flask scikit-learn scikit-image pandas numpy pillow joblib matplotlib
python app/app.py          # open http://127.0.0.1:5000
```

Trained models are already in `models/`. To retrain:

```bash
python scripts/train_yield.py                 # uses data/crop_yield.csv
python scripts/train_disease.py data/images   # folder of class sub-folders (PlantVillage layout)
python scripts/train_gate.py                  # photo-check thresholds
python -m pytest tests                        # 28 tests
```

## Project layout

| Path | What it is |
|---|---|
| `app/app.py` | Flask server, pages (`/`, `/login`, `/signup`, `/app`) and the model API (`/api/disease`, `/api/yield`, `/api/meta`, `/api/library`, `/api/report`, `/health`) |
| `core/accounts.py`, `core/store.py` | Accounts, sessions, journal and settings on SQLite (`data/seedily.db`) |
| `app/templates`, `app/static` | Landing page, sign-in pages and the workspace (plain HTML, CSS, JS, no build step) |
| `core/features.py` | Leaf-image feature extraction (colour, texture, edges), shared by training and the app |
| `core/advice.py` | General crop-protection guidance per disease |
| `core/gate.py` | Photo check: rejects blank, noisy or plant-free images before classification |
| `core/impact.py` | The link between the two tools: crop mapping and the disease-to-yield scenario |
| `scripts/train_disease.py` | Feature extraction, model comparison, evaluation, confusion matrix |
| `scripts/train_yield.py` | Yield model, baselines, temporal hold-out, feature importance |
| `scripts/train_gate.py` | Learns the photo-check thresholds from the training features |
| `scripts/yield_rf_check.py` | Random forest vs gradient boosting on the temporal hold-out |
| `scripts/fetch_images.py`, `fetch_all.sh` | Helper used to pull the PlantVillage subset from GitHub |
| `models/` | Saved models and yield-form metadata |
| `reports/` | Metrics (JSON) and the confusion matrix image |
| `data/crop_yield.csv` | Yield dataset |
| `tests/test_app.py` | Automated checks for the API, including the leaf-to-yield link |

## Accounts and deployment

- Passwords are hashed (werkzeug). Sessions are signed cookies. State-changing API calls need an `X-Requested-With` header, and the app sends a strict Content-Security-Policy.
- Environment variables: `SEEDILY_SECRET` (cookie signing key; set it on any hosted deployment) and `SEEDILY_DB` (path of the SQLite file). Without them the app creates `data/.secret_key` and `data/seedily.db`, both git-ignored.
- On Render's free tier the disk is ephemeral, so accounts and journals are wiped on redeploy or after the service sleeps. For permanent data use a persistent disk (point `SEEDILY_DB` at it) or move the store to Postgres.
- There is no password-reset email flow yet.

## Data

| Purpose | Dataset | Notes |
|---|---|---|
| Leaf disease | **PlantVillage** (Hughes and Salathé, 2015; Mohanty et al., 2016). 54,305 images, 14 crops, 38 classes. Copy: github.com/spMohanty/PlantVillage-Dataset | This project trains on up to 300 images per class (11,227 images) to keep training fast. |
| Yield | **Indian crop yield by state, 1997–2020**: crop, season, state, area, production, rainfall, fertiliser, pesticide, yield (19,689 rows, 55 crops, 30 states). Mendeley Data DOI 10.17632/ncw2vbcgnk (CC BY 4.0); also on Kaggle. | Fertiliser and pesticide are state totals, so they are converted to per-hectare rates. |

## Method in brief

- **Disease model.** Each photo is resized to 128×128 and described by 399 numbers: colour histograms and statistics, brown/yellow/dark/green pixel fractions, local binary patterns, GLCM texture statistics and HOG edge features. Three classifiers (ExtraTrees, RBF-SVM, gradient boosting) are compared on a validation split, and the winner is scored once on a held-out test split.
- **Photo check.** Before classifying, the app rejects images with too little or too much edge detail or almost no plant colour (HTTP 422). It catches 15 of 19 non-leaf test inputs; colourful photos can still pass.
- **Yield model.** Gradient boosting on log(yield) with crop, state and season as native categories. Compared with ridge regression and random forest (the forest scores higher on raw-yield R² but is 67.5 MB vs 2.4 MB; typical error is about the same), and checked on a temporal hold-out (train to 2014, test 2015–2020).
- **Area is not a model input.** In the dataset, area is a state-wide total, so using it would make the model fail for a single farm. The app multiplies yield per hectare by your area.

## How the two tools are connected

The leaf model and the yield model are trained separately, but the app uses one to inform the other:

1. **Leaf check to yield.** After a confident diagnosis, the result offers a button that opens the yield tab with the crop already selected and a "disease found" panel. The panel has two numbers: the share of the field affected and the yield lost on affected plants.
2. **Scenario on the estimate.** `/api/yield` accepts an optional `disease` object and returns `disease_impact`: production if the field were healthy, production with the disease, and the amount at risk. `production_with_disease = healthy × (1 − affected share × loss on affected plants)`.
3. **Yield back to leaf check.** The yield result has a button that sends the user to the leaf check for the same crop.

Where it applies: only crops present in both datasets are linked (potato, maize and soybean, via `core/impact.py`). Other crops, such as tomato or apple, have no yield records, so the app says so instead of guessing. A diagnosis below the 50% confidence threshold is not carried across.

The loss rate for affected plants (by disease type) is an assumed planning figure and is not learned from either dataset. It is editable in the form, and the app labels the result a scenario, not a forecast.

See `reports/` and the in-app results tab for numbers.

## Limits

- Leaf photos in PlantVillage are lab-style. Field photos will be less accurate; the app asks for a retake when confidence is below 50%.
- Images of the same physical leaf can land in both train and test, so the accuracy figure is an upper bound.
- The disease model is classical machine learning, not a deep network. The deep-learning environment (PyTorch/TensorFlow) could not be installed in the build sandbox. Swapping in a MobileNet is the natural upgrade.
- The yield model captures typical outcomes for a crop, state and season. It does not see soil, variety, irrigation or in-season weather.
- The leaf-to-yield link covers only potato, maize and soybean, and its loss rate is an assumption you can change, not a measured value.
- Disease advice is general guidance. Confirm with a local agriculture office before spraying.

## Training images (not in this repo)

The 11,227 PlantVillage training images (198 MB) are not stored here. To retrain the disease model, download PlantVillage (github.com/spMohanty/PlantVillage-Dataset, colour images), use `scripts/fetch_images.py` / `scripts/fetch_all.sh` to place up to 300 images per class under `data/images/<class>/`, then run `python scripts/train_disease.py data/images`. The trained models in `models/` already work without them.

## Email verification (OTP)

Sign-up, guest upgrade and password reset use a 6-digit code sent by email (valid 10 minutes, 5 tries, 30 s between resends). Codes are stored hashed. To send real email set these before starting the app:

```
SEEDILY_SMTP_HOST=smtp.gmail.com
SEEDILY_SMTP_PORT=587          # 465 uses SSL, anything else STARTTLS
SEEDILY_SMTP_USER=you@gmail.com
SEEDILY_SMTP_PASS=<app password>
SEEDILY_MAIL_FROM="Seedily <you@gmail.com>"   # optional
```

With no `SEEDILY_SMTP_HOST` (local development) the email is printed in the server log instead.
