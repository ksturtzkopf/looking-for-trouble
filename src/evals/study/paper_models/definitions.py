from __future__ import annotations

import json
from dataclasses import dataclass

import numpy as np
import pandas as pd
from statsmodels.stats.multitest import multipletests

SOURCE_COMMIT = "ff3305b3805e25da83ada35299699a52ed919af4"
OBSERVED_WEIGHTS = {"real": 1 / 3, "kling": 1 / 3, "pika": 1 / 3}
BALANCED_WEIGHTS = {"real": 0.5, "kling": 0.25, "pika": 0.25}
AI_WEIGHTS = {"kling": 0.5, "pika": 0.5}
COHORTS = {
    "human": (
        "annotations_v2",
        ("legacy_annotations_v2", "focused_3mode_60_v1", "focused_3mode_60_v2"),
    ),
    "model_v2": ("model_v2", ("focused_3mode_60_v2", "focused_3mode_60_v3")),
    "model_v3": ("model_v3", ("focused_3mode_60_v4",)),
}


@dataclass(frozen=True)
class Condition:
    cohort: str
    presentation: str


CONDITIONS = (
    Condition("human", "always_visible"),
    Condition("model_v2", "always_visible"),
    Condition("model_v3", "always_visible"),
    Condition("human", "timed_reveal_6s"),
    Condition("human", "timed_reveal_10s"),
    Condition("model_v3", "timed_reveal_10s"),
)


def build_cohort(rows: pd.DataFrame, condition: Condition) -> pd.DataFrame:
    mode, eras = COHORTS[condition.cohort]
    base = rows.loc[
        rows["protocol_era"].isin(eras)
        & rows["hint_presentation"].eq(condition.presentation)
        & rows["feedback_count"].gt(0)
    ]
    aided = base.loc[base["presentation_mode"].eq(mode)]
    unaided = base.loc[base["presentation_mode"].eq("unaided")]
    qualified = np.intersect1d(
        aided["participant_id"].unique(), unaided["participant_id"].unique()
    )
    output = pd.concat([aided, unaided], ignore_index=True)
    output = output.loc[output["participant_id"].isin(qualified.tolist())].copy()
    output["cell"] = np.where(
        output["presentation_mode"].eq("unaided"), "unaided", condition.cohort
    )
    output["source"] = output["video_condition"]
    return output


def paired_cell(rows: pd.DataFrame, condition: Condition) -> pd.DataFrame:
    source, eras = COHORTS[condition.cohort]
    base = rows.loc[
        rows["protocol_era"].isin(eras)
        & rows["feedback_count"].gt(0)
        & rows["hint_presentation"].eq(condition.presentation)
        & rows["presentation_mode"].isin((source, "unaided"))
    ].copy()
    paired = base.groupby("participant_id")["presentation_mode"].nunique()
    base = base.loc[base["participant_id"].isin(paired[paired.eq(2)].index)].copy()
    base["source"] = base["video_condition"]
    base["cell"] = np.where(
        base["presentation_mode"].eq("unaided"), "unaided", condition.cohort
    )
    return base


def lift_contrast(cohort: str) -> pd.DataFrame:
    return pd.DataFrame.from_records(
        [
            {"contrast": "lift", "cell": cohort, "weight": 1.0, "side": "both"},
            {"contrast": "lift", "cell": "unaided", "weight": -1.0, "side": "both"},
        ]
    )


def source_cases() -> pd.DataFrame:
    named = {
        "observed": OBSERVED_WEIGHTS,
        "balanced": BALANCED_WEIGHTS,
        "real": {"real": 1.0},
        "ai": AI_WEIGHTS,
        "kling": {"kling": 1.0},
        "pika": {"pika": 1.0},
    }
    return pd.DataFrame.from_records(
        {"case": case, "source": source, "weight": weight}
        for case, weights in named.items()
        for source, weight in weights.items()
    )


def raw_summary(
    rows: pd.DataFrame,
    cohort: str,
    stratum: str,
    weights: dict[str, float] | None = None,
) -> dict[str, str | int | float]:
    result: dict[str, str | int | float] = {
        "cohort": cohort,
        "stratum": stratum,
        "judgments": len(rows),
        "participants": len(rows["participant_id"].unique()),
        "videos": len(rows["video_id"].unique()),
        "aided_judgments": int(rows["aided"].eq(1).to_numpy(dtype=bool).sum()),
        "unaided_judgments": int(rows["aided"].eq(0).to_numpy(dtype=bool).sum()),
    }
    for aided, label in ((0, "unaided"), (1, "aided")):
        arm = rows.loc[rows["aided"].eq(aided)]
        if arm.empty:
            raise ValueError(f"No {label} observations for {cohort}/{stratum}")
        if weights is None:
            accuracy = arm["correct"].to_numpy(dtype=np.float64).mean()
        else:
            by_source = arm.groupby("video_condition")["correct"].mean()
            accuracy = sum(
                weight * by_source[source] for source, weight in weights.items()
            )
        result[f"{label}_accuracy"] = 100 * float(accuracy)
    result["lift_pp"] = float(result["aided_accuracy"]) - float(
        result["unaided_accuracy"]
    )
    result["weighting"] = (
        "pooled judgements within stratum"
        if weights is None
        else json.dumps(weights, sort_keys=True)
    )
    return result


def accuracy_lifts(effects: pd.DataFrame, condition: Condition) -> pd.DataFrame:
    indexed = effects.set_index("case")
    classes = indexed.loc[["ai", "real"]].reset_index()
    classes["stratum"] = ["AI-generated", "Real"]
    classes["adjusted_p_value"] = multipletests(
        classes["raw_p_value"].to_numpy(), method="holm"
    )[1]
    classes["correction_family"] = "class strata (Holm, m=2)"
    overall_cases = (
        ["observed", "balanced"] if condition == CONDITIONS[0] else ["observed"]
    )
    overall = indexed.loc[overall_cases].reset_index()
    overall["stratum"] = overall["case"].map(
        {"observed": "Overall (observed mix)", "balanced": "Overall (balanced)"}
    )
    overall["adjusted_p_value"] = overall["raw_p_value"]
    overall["correction_family"] = overall["case"].map(
        {
            "observed": "overall deployed mix (single contrast)",
            "balanced": "overall balanced mix (single contrast)",
        }
    )
    return pd.concat([classes, overall], ignore_index=True).assign(
        cohort=condition.cohort, presentation=condition.presentation
    )


def sdt_frame(cohort: pd.DataFrame) -> pd.DataFrame:
    output = cohort.copy()
    output["said_ai"] = np.where(
        output["source"].eq("real"), 1 - output["correct"], output["correct"]
    )
    return output


def sdt_deltas(
    effects: pd.DataFrame, condition: Condition, alpha: float
) -> pd.DataFrame:
    indexed = effects.set_index("term")
    interaction = indexed.loc["truth:aid"]
    aid = indexed.loc["aid"]
    table = pd.DataFrame.from_records(
        [
            {
                "measure": "sensitivity_d_prime",
                "delta": interaction["estimate"],
                "ci_low": interaction["ci_low"],
                "ci_high": interaction["ci_high"],
                "test_statistic": interaction["test_statistic"],
                "raw_p_value": interaction["raw_p_value"],
            },
            {
                "measure": "bias_c",
                "delta": -aid["estimate"],
                "ci_low": -aid["ci_high"],
                "ci_high": -aid["ci_low"],
                "test_statistic": -aid["test_statistic"],
                "raw_p_value": aid["raw_p_value"],
            },
        ]
    )
    table["adjusted_p_value"] = multipletests(
        table["raw_p_value"].to_numpy(), method="holm"
    )[1]
    return table.assign(
        cohort=condition.cohort,
        presentation=condition.presentation,
        correction_family="SDT assistance terms (Holm, m=2)",
        alpha=alpha,
    )
