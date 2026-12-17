from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from configs import StudyConfig
from data.study import StudyData
from evals.study.data import build_study_judgments
from evals.study.paper_models.definitions import Condition, paired_cell
from evals.study.reporting import create_report_paths, write_bundle_files

PRESENTATIONS = (
    "always_visible",
    "timed_reveal_6s",
    "timed_reveal_10s",
    "hint_reveal",
)


def _summary_seconds(values: pd.Series) -> dict[str, int | float]:
    numeric = pd.Series(pd.to_numeric(values, errors="coerce")).to_numpy(
        dtype=np.float64, na_value=np.nan
    )
    valid = numeric[np.isfinite(numeric) & (numeric >= 0)] / 1000
    return {
        "timing_observations": len(valid),
        "missing_or_invalid_timing": len(values) - len(valid),
        "median_seconds": float(np.median(valid)) if len(valid) else np.nan,
        "q1_seconds": float(np.quantile(valid, 0.25)) if len(valid) else np.nan,
        "q3_seconds": float(np.quantile(valid, 0.75)) if len(valid) else np.nan,
    }


def generate_report(frames: StudyData, config: StudyConfig) -> Path:
    rows = build_study_judgments(frames)
    summaries = []
    timings = []
    events_available = bool(rows["hint_revealed"].notna().to_numpy(dtype=bool).all())
    for presentation in PRESENTATIONS:
        cell = paired_cell(rows, Condition("human", presentation))
        aided = cell.loc[cell["aided"].eq(1)].copy()
        aided["offered"] = aided["aois_shown"].map(len).gt(0)
        aided["inspected"] = aided["aoi_open_counts"].map(sum).gt(0)
        aided["suggestion_dwell_ms"] = aided["aoi_dwell_ms"].map(sum)
        if not np.array_equal(
            aided["aoi_open_counts"].map(sum).to_numpy(),
            aided["aoi_opens"].to_numpy(),
        ):
            raise ValueError("Aggregate and per-suggestion open counts disagree.")
        eligible = aided.loc[aided["offered"]]
        opened = eligible["inspected"].astype(bool)
        revealed = eligible["hint_revealed"].fillna(False).astype(bool)
        if (
            events_available
            and presentation != "always_visible"
            and (opened & ~revealed).to_numpy(dtype=bool).any()
        ):
            raise ValueError("A suggestion opens without a panel reveal event.")
        summaries.append(
            {
                "presentation": presentation,
                "participants": len(eligible["participant_id"].unique()),
                "aided_judgments": len(aided),
                "eligible_aided_judgments": len(eligible),
                "aided_without_offered_suggestions": int(
                    (~aided["offered"]).to_numpy(dtype=bool).sum()
                ),
                "inspected_judgments": int(opened.to_numpy(dtype=bool).sum()),
                "inspection_percent_of_eligible": 100
                * opened.to_numpy(dtype=bool).mean(),
                "offered_suggestions": int(
                    eligible["aois_shown"].map(len).to_numpy(dtype=np.int64).sum()
                ),
                "opened_suggestions": int(
                    eligible["aoi_open_counts"]
                    .map(lambda values: sum(value > 0 for value in values))
                    .to_numpy(dtype=np.int64)
                    .sum()
                ),
                "reveal_events_available": bool(events_available),
                "reveal_event_judgments": int(revealed.to_numpy(dtype=bool).sum())
                if events_available
                else np.nan,
                "reveal_percent_of_aided": 100
                * revealed.to_numpy(dtype=bool).sum()
                / len(aided)
                if events_available
                else np.nan,
            }
        )
        for aided_flag, scope in ((0, "unaided"), (1, "aided")):
            arm = cell.loc[cell["aided"].eq(aided_flag)]
            timings.append(
                {
                    "presentation": presentation,
                    "scope": scope,
                    "measure": "elapsed_time_to_judgement",
                    "judgments": len(arm),
                    "participants": len(arm["participant_id"].unique()),
                    **_summary_seconds(arm["response_time_ms"]),
                }
            )
        inspected = eligible.loc[opened]
        timings.append(
            {
                "presentation": presentation,
                "scope": "aided_with_a_suggestion_opened",
                "measure": "total_logged_suggestion_open_time",
                "judgments": len(inspected),
                "participants": len(inspected["participant_id"].unique()),
                **_summary_seconds(inspected["suggestion_dwell_ms"]),
            }
        )
    with create_report_paths(config.output_dir, "paper_behavior") as paths:
        write_bundle_files(
            paths,
            {
                "suggestion_use.csv": pd.DataFrame.from_records(summaries),
                "judgment_times.csv": pd.DataFrame.from_records(timings),
            },
            float_format="%.12g",
        )
    return paths.published_dir
