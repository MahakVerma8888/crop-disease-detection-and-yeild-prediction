"""Link between the two modules: a diagnosed leaf disease becomes a yield scenario.

The leaf model and the yield model are trained on different data and do not share
a label space, so the link is made in two explicit, inspectable steps:

1. CROP_MAP maps a PlantVillage crop to the matching crop in the yield records.
   Only crops that exist in both datasets are linked; others are not guessed.
2. disease_impact() turns a diagnosis plus two field numbers into a scenario:
       yield_with_disease = baseline * (1 - affected_share * loss_in_affected)

The loss-in-affected-plants figure is a planning assumption, NOT something learned
from either dataset. LOSS_IN_AFFECTED holds editable defaults per disease type; the
farmer can change them in the form. Replace them with figures from your local
agriculture office or extension service for a real decision.
"""

# PlantVillage crop name (as produced by core.advice.split_label) -> crop name in crop_yield.csv
CROP_MAP = {
    "Potato": "Potato",
    "Maize (corn)": "Maize",
    "Soybean": "Soyabean",
}

# Assumed share of yield lost on affected plants if the disease is left untreated.
LOSS_IN_AFFECTED = {
    "healthy": 0.0,
    "fungal": 0.20,
    "bacterial": 0.25,
    "viral": 0.30,
    "oomycete": 0.40,
    "pest": 0.15,
    "unknown": 0.20,
}
DEFAULT_AFFECTED_SHARE = 0.25  # starting value for "share of the field affected"

ASSUMPTION_NOTE = ("Scenario, not a forecast: the loss rate for affected plants is an assumed planning "
                   "figure you can change, not something learned from the leaf or yield data.")


def yield_link(crop: str, kind: str) -> dict:
    """What the leaf result tells the yield module about this crop."""
    target = CROP_MAP.get(crop)
    if target is None:
        return {"available": False, "yield_crop": None,
                "reason": f"The yield records have no entry for {crop}, so this diagnosis cannot be carried into a yield estimate."}
    return {"available": True, "yield_crop": target, "kind": kind,
            "loss_in_affected_default": LOSS_IN_AFFECTED.get(kind, LOSS_IN_AFFECTED["unknown"]),
            "affected_share_default": 0.0 if kind == "healthy" else DEFAULT_AFFECTED_SHARE}


def disease_impact(baseline_per_ha: float, area: float, share: float, loss: float) -> dict:
    """Scenario numbers. share and loss are fractions in [0, 1]."""
    cut = share * loss
    per_ha = baseline_per_ha * (1 - cut)
    return {"affected_share": share, "loss_in_affected": loss, "loss_fraction": cut,
            "baseline_yield_per_ha": round(baseline_per_ha, 3), "baseline_production": round(baseline_per_ha * area, 1),
            "yield_per_ha": round(per_ha, 3), "production": round(per_ha * area, 1),
            "production_lost": round((baseline_per_ha - per_ha) * area, 1)}
