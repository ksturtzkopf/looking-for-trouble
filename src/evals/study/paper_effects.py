from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
from matplotlib.axes import Axes

from configs import StudyConfig
from data.study import StudyData
from evals.figures import profile
from evals.study.data import build_study_judgments
from evals.study.paper_models import fit_accuracy, fit_sdt
from evals.study.paper_models.definitions import (
    AI_WEIGHTS,
    BALANCED_WEIGHTS,
    CONDITIONS,
    OBSERVED_WEIGHTS,
    accuracy_lifts,
    build_cohort,
    raw_summary,
    sdt_deltas,
    sdt_frame,
)
from evals.study.reporting import create_report_paths, write_bundle_files


def _forest(axis: Axes, table: pd.DataFrame, labels: list[str], xlabel: str) -> None:
    values = table[["estimate", "ci_low", "ci_high"]].to_numpy(dtype=np.float64)
    for position, (estimate, lower, upper) in enumerate(values):
        axis.errorbar(
            estimate,
            position,
            xerr=np.asarray([[estimate - lower], [upper - estimate]]),
            fmt="o",
            color=profile.COLOURS["focal"],
            capsize=2.5,
        )
    axis.axvline(0, color=profile.COLOURS["reference"], linestyle="--", linewidth=0.8)
    axis.set_yticks(range(len(labels)), labels)
    axis.set_ylim(len(labels) - 0.4, -0.6)
    axis.set_xlabel(xlabel)
    axis.grid(axis="x")


def _primary_figure(lifts: pd.DataFrame, sdt: pd.DataFrame, path: Path) -> None:
    accuracy = lifts.loc[
        lifts["cohort"].eq("human") & lifts["presentation"].eq("always_visible")
    ].rename(
        columns={
            "estimate_pp": "estimate",
            "ci_low_pp": "ci_low",
            "ci_high_pp": "ci_high",
        }
    )
    detection = sdt.loc[
        sdt["cohort"].eq("human") & sdt["presentation"].eq("always_visible")
    ].rename(columns={"delta": "estimate"})
    profile.activate()
    figure, axes = profile.subplots("full", aspect="wide", ncols=2)
    _forest(
        axes[0],
        accuracy,
        ["AI-generated", "Real", "Deployed mix", "Class-balanced mix"],
        "A. Accuracy change (pp)",
    )
    _forest(
        axes[1],
        detection,
        ["Sensitivity, Δd′", "Criterion, Δc"],
        "B. Signal-detection change",
    )
    profile.save(figure, path)


def generate_report(frames: StudyData, config: StudyConfig) -> Path:
    rows = build_study_judgments(frames)
    counts = []
    lift_tables = []
    sdt_tables = []
    diagnostics = []
    with create_report_paths(config.output_dir, "paper_effects") as paths:
        for condition in CONDITIONS:
            selected = build_cohort(rows, condition)
            accuracy = fit_accuracy(selected, condition.cohort, config.alpha)
            detection = fit_sdt(sdt_frame(selected), config.alpha)
            lift_tables.append(accuracy_lifts(accuracy.effects, condition))
            sdt_tables.append(sdt_deltas(detection.effects, condition, config.alpha))
            for name, fitted in (("accuracy", accuracy), ("sdt", detection)):
                diagnostics.append(
                    fitted.diagnostics.assign(
                        cohort=condition.cohort,
                        presentation=condition.presentation,
                        analysis=name,
                    )
                )
            aided = int(selected["cell"].ne("unaided").to_numpy(dtype=bool).sum())
            counts.append(
                {
                    "cohort": condition.cohort,
                    "presentation": condition.presentation,
                    "participants": len(selected["participant_id"].unique()),
                    "judgments": len(selected),
                    "aided_judgments": aided,
                    "unaided_judgments": len(selected) - aided,
                    "videos": len(selected["video_id"].unique()),
                }
            )
        lifts = pd.concat(lift_tables, ignore_index=True)
        detection = pd.concat(sdt_tables, ignore_index=True)
        primary = build_cohort(rows, CONDITIONS[0])
        raw = pd.DataFrame.from_records(
            raw_summary(
                primary.loc[primary["video_condition"].isin(weights)],
                "human",
                stratum,
                weights,
            )
            for stratum, weights in (
                ("AI-generated", AI_WEIGHTS),
                ("Real", {"real": 1.0}),
                ("Overall (observed mix)", OBSERVED_WEIGHTS),
                ("Overall (balanced)", BALANCED_WEIGHTS),
            )
        )
        _primary_figure(lifts, detection, paths.figures_dir / "primary_effects.pdf")
        write_bundle_files(
            paths,
            {
                "condition_counts.csv": pd.DataFrame.from_records(counts),
                "accuracy_effects.csv": lifts,
                "raw_accuracy.csv": raw,
                "sdt_effects.csv": detection,
                "fit_diagnostics.csv": pd.concat(diagnostics, ignore_index=True),
            },
            float_format="%.12g",
        )
    return paths.published_dir
