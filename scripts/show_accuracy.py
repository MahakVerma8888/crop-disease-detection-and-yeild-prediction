"""Print the accuracy figures shown on the slides, straight from the saved reports.

  python scripts/show_accuracy.py                 # read reports/*.json (instant)
  python scripts/show_accuracy.py data/images     # also re-test the saved disease
                                                  # model live on a folder of
                                                  # <class>/<photo> sub-folders
Note: the live check only measures real held-out accuracy if the folder holds photos the
model was not trained on; on the training photos it will read higher than 92.3%.
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)


def load(name):
    return json.load(open(os.path.join(ROOT, "reports", name)))


d, y = load("disease_metrics.json"), load("yield_metrics.json")
print("LEAF DOCTOR (disease model)")
print(f"  model            {d['chosen_model']}   classes {d['n_classes']}   images {d['n_images']}")
print(f"  split            train {d['split']['train']} / val {d['split']['val']} / test {d['split']['test']}")
print(f"  test accuracy    {d['test_accuracy']:.1%}   macro-F1 {d['test_macro_f1']:.3f}")
print("  answering only when confident:")
for thr, v in d["confidence_threshold_tradeoff"].items():
    print(f"    confidence >= {thr}: answers {v['coverage']:.1%} of photos, {v['accuracy_when_answered']:.1%} correct")
t = y["temporal_split"][0]
print("\nYIELD PLANNER (yield model)")
print(f"  trained on earlier years ({t['train_rows']} rows), tested on later years ({t['test_rows']} rows)")
print(f"  median error     {t['median_abs_pct_error']}%    R2 {t['R2_yield']}")

if len(sys.argv) > 1:
    import numpy as np
    import joblib
    from core.features import extract, load_rgb
    folder, bundle = sys.argv[1], joblib.load(os.path.join(ROOT, "models", "disease_model.joblib"))
    X, true = [], []
    for c in sorted(os.listdir(folder)):
        for f in os.listdir(os.path.join(folder, c)):
            try:
                X.append(extract(load_rgb(os.path.join(folder, c, f)))); true.append(c)
            except Exception:
                pass
    pred = bundle["model"].predict(np.stack(X))
    ok = np.mean(np.array(pred) == np.array(true))
    print(f"\nLIVE CHECK on {len(true)} photos in {folder}: {ok:.1%} correct")
