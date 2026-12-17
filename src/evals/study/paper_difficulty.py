from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.backends.backend_pdf import PdfPages
from numpy.typing import NDArray
from scipy.special import logit
from scipy.stats import spearmanr
from statsmodels.nonparametric.smoothers_lowess import lowess

from configs import StudyConfig
from data.study import StudyData
from evals.figures import profile
from evals.study.data import build_study_judgments
from evals.study.reporting import create_report_paths, write_bundle_files

SPLIT_REPEATS = 200
BOOTSTRAP_REPEATS = 2000
TREND_BOOTSTRAP_REPEATS = 500
LOWESS_FRACTION = 2 / 3
MINIMUM_BIN_VIDEOS = 10
PUBLISHED_BIN_COUNTS = {"generated": (11, 10, 13, 20, 16, 10), "real": (23, 17)}


@dataclass(frozen=True)
class Condition:
    source: str
    presentation_mode: str
    presentation: str
    expected_participants: int


CONDITIONS = (
    Condition("human", "annotations_v2", "always_visible", 188),
    Condition("human", "annotations_v2", "timed_reveal_6s", 52),
    Condition("human", "annotations_v2", "timed_reveal_10s", 157),
    Condition("model_v2", "model_v2", "always_visible", 61),
    Condition("model_v3", "model_v3", "always_visible", 83),
    Condition("model_v3", "model_v3", "timed_reveal_10s", 76),
)


def _split_indices(
    count: int, generator: np.random.Generator
) -> tuple[NDArray[np.int64], NDArray[np.int64]]:
    indices = generator.permutation(count)
    boundary = count // 2
    return indices[:boundary], indices[boundary:]


def _shared_estimates(unaided: pd.DataFrame, random_seed: int) -> pd.DataFrame:
    generator = np.random.default_rng(random_seed)
    records = []
    for video_id, video in unaided.groupby("video_id", sort=False, observed=True):
        outcomes = video["correct"].to_numpy(dtype=np.float64)
        if outcomes.size < 2:
            raise ValueError(
                "Split-half difficulty needs two unaided judgments per video."
            )
        accuracy = np.empty((SPLIT_REPEATS, 2), dtype=np.float64)
        for repeat in range(SPLIT_REPEATS):
            ranking, comparison = _split_indices(outcomes.size, generator)
            accuracy[repeat] = outcomes[ranking].mean(), outcomes[comparison].mean()
        video_condition = video["video_condition"].iloc[0]
        ranking_count = outcomes.size // 2
        records.append(
            {
                "video_id": video_id,
                "video_condition": video_condition,
                "video_class": "real" if video_condition == "real" else "generated",
                "unaided_judgments": outcomes.size,
                "ranking_half_judgments_per_split": ranking_count,
                "comparison_half_judgments_per_split": outcomes.size - ranking_count,
                "unaided_ranking_accuracy": accuracy[:, 0].mean(),
                "unaided_comparison_accuracy": accuracy[:, 1].mean(),
            }
        )
    estimates = pd.DataFrame.from_records(records).sort_values(
        "unaided_ranking_accuracy", kind="stable"
    )
    estimates.insert(0, "video_rank", np.arange(1, len(estimates) + 1))
    return estimates.reset_index(drop=True)


def _condition_estimates(
    aided: pd.DataFrame, shared: pd.DataFrame, condition: Condition
) -> pd.DataFrame:
    if not aided["video_id"].isin(shared["video_id"]).to_numpy(dtype=bool).all():
        raise ValueError("Aided videos require a shared unaided reference estimate.")
    accuracy = pd.DataFrame(
        aided.groupby("video_id", sort=False, observed=True).agg(
            aided_judgments=("correct", "size"),
            aided_correct=("correct", "sum"),
        )
    )
    accuracy["aided_accuracy"] = accuracy["aided_correct"] / accuracy["aided_judgments"]
    table = shared.merge(accuracy, how="left", on="video_id", sort=False)
    counts = ["aided_judgments", "aided_correct"]
    table[counts] = table[counts].fillna(0).astype(np.int64)
    table["aided_data_available"] = table["aided_judgments"].gt(0)
    table["accuracy_lift_pp"] = 100 * (
        table["aided_accuracy"] - table["unaided_comparison_accuracy"]
    )
    table.insert(0, "presentation", condition.presentation)
    table.insert(0, "source", condition.source)
    return table


def difficulty_bins(
    shared: pd.DataFrame,
    bin_counts: dict[str, tuple[int, ...]] | None = None,
) -> pd.DataFrame:
    counts_by_class = PUBLISHED_BIN_COUNTS if bin_counts is None else bin_counts
    assignments = []
    for video_class, counts in counts_by_class.items():
        selected = (
            shared.loc[shared["video_class"].eq(video_class)]
            .sort_values("unaided_ranking_accuracy", kind="stable")
            .copy()
        )
        if sum(counts) != len(selected) or min(counts) < MINIMUM_BIN_VIDEOS:
            raise ValueError(
                "Published bins must cover every video with at least ten per bin."
            )
        selected["difficulty_bin"] = np.repeat(np.arange(1, len(counts) + 1), counts)
        grouped = selected.groupby("difficulty_bin")["unaided_ranking_accuracy"]
        selected["bin_lower_accuracy"] = grouped.transform("min")
        selected["bin_upper_accuracy"] = grouped.transform("max")
        assignments.append(
            selected[
                [
                    "video_id",
                    "video_class",
                    "difficulty_bin",
                    "bin_lower_accuracy",
                    "bin_upper_accuracy",
                    "unaided_ranking_accuracy",
                ]
            ]
        )
    return pd.concat(assignments, ignore_index=True)


def _bin_summary(
    ranked: pd.DataFrame, shared: pd.DataFrame, random_seed: int, alpha: float
) -> pd.DataFrame:
    assigned = ranked.merge(
        difficulty_bins(shared).drop(
            columns=["video_class", "unaided_ranking_accuracy"]
        ),
        on="video_id",
        validate="many_to_one",
    )
    generator = np.random.default_rng(random_seed)
    records = []
    for _, selected in assigned.groupby(
        ["source", "presentation", "video_class", "difficulty_bin"],
        sort=False,
        observed=True,
    ):
        first = selected.iloc[0]
        source, presentation = first["source"], first["presentation"]
        video_class, bin_id = first["video_class"], first["difficulty_bin"]
        available = selected.loc[selected["aided_data_available"]]
        values = available["accuracy_lift_pp"].to_numpy(dtype=float)
        if not len(values):
            continue
        samples = generator.choice(
            values, size=(BOOTSTRAP_REPEATS, len(values)), replace=True
        ).mean(axis=1)
        lower, upper = np.quantile(samples, [alpha / 2, 1 - alpha / 2])
        records.append(
            {
                "source": source,
                "presentation": presentation,
                "video_class": video_class,
                "difficulty_bin": bin_id,
                "bin_lower_accuracy": selected["bin_lower_accuracy"].iloc[0],
                "bin_upper_accuracy": selected["bin_upper_accuracy"].iloc[0],
                "videos": len(selected),
                "videos_with_aided_data": len(available),
                "unaided_min_percent": 100 * selected["unaided_ranking_accuracy"].min(),
                "unaided_max_percent": 100 * selected["unaided_ranking_accuracy"].max(),
                "mean_unaided_percent": 100
                * available["unaided_ranking_accuracy"].mean(),
                "aided_judgments": int(available["aided_judgments"].sum()),
                "estimate_pp": values.mean(),
                "ci_low_pp": lower,
                "ci_high_pp": upper,
            }
        )
    return pd.DataFrame.from_records(records)


def _trend(
    selected: pd.DataFrame, generator: np.random.Generator, alpha: float
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    x = 100 * selected["unaided_ranking_accuracy"].to_numpy(dtype=float)
    y = selected["accuracy_lift_pp"].to_numpy(dtype=float)
    grid = np.linspace(x.min(), x.max(), 100)
    fitted = lowess(y, x, frac=LOWESS_FRACTION, it=0, xvals=grid)
    resampled = np.empty((TREND_BOOTSTRAP_REPEATS, len(grid)))
    for index in range(TREND_BOOTSTRAP_REPEATS):
        sampled = generator.integers(0, len(x), size=len(x))
        draw_x, draw_y = x[sampled], y[sampled]
        resampled[index] = lowess(
            draw_y, draw_x, frac=LOWESS_FRACTION, it=0, xvals=grid
        )
        resampled[index, (grid < draw_x.min()) | (grid > draw_x.max())] = np.nan

    lower, upper = np.nanquantile(resampled, [alpha / 2, 1 - alpha / 2], axis=0)
    return grid, fitted, lower, upper


def _figures(
    ranked: pd.DataFrame, bins: pd.DataFrame, path: Path, random_seed: int, alpha: float
) -> None:
    profile.activate()
    generator = np.random.default_rng(random_seed)
    with PdfPages(path) as document:
        for condition in CONDITIONS:
            selected = ranked.loc[
                ranked["source"].eq(condition.source)
                & ranked["presentation"].eq(condition.presentation)
                & ranked["aided_data_available"]
            ]
            summary = bins.loc[
                bins["source"].eq(condition.source)
                & bins["presentation"].eq(condition.presentation)
            ]
            figure, axes = profile.subplots("full", aspect="wide", ncols=2)
            for video_class, colour in (
                ("generated", profile.COLOURS["focal"]),
                ("real", profile.COLOURS["comparator"]),
            ):
                videos = selected.loc[selected["video_class"].eq(video_class)]
                group = summary.loc[summary["video_class"].eq(video_class)]
                x = group["mean_unaided_percent"].to_numpy(dtype=float)
                y = group["estimate_pp"].to_numpy(dtype=float)
                axes[0].errorbar(
                    x,
                    y,
                    xerr=np.vstack(
                        (
                            x - group["unaided_min_percent"],
                            group["unaided_max_percent"] - x,
                        )
                    ),
                    yerr=np.vstack((y - group["ci_low_pp"], group["ci_high_pp"] - y)),
                    fmt="o",
                    color=colour,
                    capsize=2,
                    label=video_class.title(),
                )
                for xx, yy, count in zip(
                    x, y, group["videos_with_aided_data"], strict=True
                ):
                    axes[0].annotate(
                        str(count),
                        (xx, yy),
                        xytext=(0, 5),
                        textcoords="offset points",
                        ha="center",
                        fontsize=6,
                    )
                grid, fitted, lower, upper = _trend(videos, generator, alpha)
                axes[0].plot(grid, fitted, color=colour, linewidth=0.8)
                axes[0].fill_between(
                    grid, lower, upper, color=colour, alpha=0.12, linewidth=0
                )
                ranks = videos["video_rank"].to_numpy(dtype=float)
                baseline = 100 * videos["unaided_comparison_accuracy"].to_numpy(
                    dtype=float
                )
                aided = 100 * videos["aided_accuracy"].to_numpy(dtype=float)
                axes[1].vlines(
                    ranks, baseline, aided, color=colour, alpha=0.6, linewidth=0.8
                )
                axes[1].scatter(
                    ranks,
                    baseline,
                    facecolors="white",
                    edgecolors=colour,
                    s=7,
                    linewidth=0.6,
                )
                axes[1].scatter(ranks, aided, color=colour, s=7, linewidth=0)
            axes[0].axhline(0, color="0.5", linestyle="--", linewidth=0.7)
            axes[0].set(xlabel="Unaided accuracy (%)", ylabel="Accuracy change (pp)")
            axes[0].legend(frameon=False, loc="best")
            axes[1].set(
                xlabel="Video rank, hardest to easiest",
                ylabel="Judgment accuracy (%)",
                ylim=(-2, 102),
            )
            figure.suptitle(
                f"{condition.source}, {condition.presentation.replace('_', ' ')}"
            )
            document.savefig(figure, facecolor="white")

            plt.close(figure)


def _video_summary(ranked: pd.DataFrame) -> pd.DataFrame:
    """Per-condition per-video statistics quoted in the manuscript text."""
    records = []
    real_harder, _ = PUBLISHED_BIN_COUNTS["real"]
    for (source, presentation), table in ranked.loc[
        ranked["aided_data_available"]
    ].groupby(["source", "presentation"], sort=False):
        generated = table.loc[table["video_class"].eq("generated")].sort_values(
            "video_rank"
        )
        real = table.loc[table["video_class"].eq("real")].sort_values("video_rank")
        hardest = generated.head(21)["accuracy_lift_pp"]
        harder = real.head(real_harder)["accuracy_lift_pp"]
        easier = real.iloc[real_harder:]["accuracy_lift_pp"]
        records.append(
            {
                "source": source,
                "presentation": presentation,
                "videos": len(table),
                "median_aided_judgments_per_video": table["aided_judgments"].median(),
                "generated_mean_lift_pp": generated["accuracy_lift_pp"].mean(),
                "real_mean_lift_pp": real["accuracy_lift_pp"].mean(),
                "hardest_21_min_lift_pp": hardest.min(),
                "hardest_21_max_lift_pp": hardest.max(),
                "hardest_21_improved": int(hardest.gt(0).sum()),
                "harder_real_videos": len(harder),
                "harder_real_improved": int(harder.gt(0).sum()),
                "harder_real_declined": int(harder.lt(0).sum()),
                "easier_real_videos": len(easier),
                "easier_real_declined": int(easier.lt(0).sum()),
            }
        )
    return pd.DataFrame.from_records(records)


def _difficulty_statistics(ranked: pd.DataFrame) -> list[dict[str, object]]:
    primary = ranked.loc[
        ranked["source"].eq("human")
        & ranked["presentation"].eq("always_visible")
        & ranked["video_class"].eq("generated")
        & ranked["aided_data_available"]
    ].copy()
    comparison_n = primary["comparison_half_judgments_per_split"].to_numpy(dtype=float)
    aided_n = primary["aided_judgments"].to_numpy(dtype=float)
    comparison = primary["unaided_comparison_accuracy"].to_numpy(dtype=float)
    aided = primary["aided_accuracy"].to_numpy(dtype=float)
    primary["log_odds_lift"] = logit((aided * aided_n + 0.5) / (aided_n + 1)) - logit(
        (comparison * comparison_n + 0.5) / (comparison_n + 1)
    )
    records = []
    for scope, selected, effect in (
        (
            "generated_below_95_percent",
            primary.loc[primary["unaided_ranking_accuracy"].lt(0.95)],
            "log_odds_lift",
        ),
        (
            "hardest_21_generated",
            primary.nsmallest(21, "unaided_ranking_accuracy"),
            "accuracy_lift_pp",
        ),
    ):
        correlation = spearmanr(
            selected["unaided_ranking_accuracy"].to_numpy(dtype=float),
            selected[effect].to_numpy(dtype=float),
        )
        records.append(
            {
                "scope": scope,
                "videos": len(selected),
                "effect": effect,
                "rho": float(np.asarray(correlation, dtype=float)[0]),
                "p_value": float(np.asarray(correlation, dtype=float)[1]),
                "positive_lift_videos": int(selected["accuracy_lift_pp"].gt(0).sum()),
            }
        )
    return records


def generate_report(frames: StudyData, config: StudyConfig) -> Path:
    rows = build_study_judgments(frames)
    trained = rows.loc[rows["feedback_count"].gt(0)]
    unaided = trained.loc[trained["presentation_mode"].eq("unaided")]
    video_counts = unaided.groupby("video_id", sort=False, observed=True).size()
    pool = {
        "participants": int(unaided["participant_id"].nunique()),
        "unaided_judgments": len(unaided),
        "videos": len(video_counts),
        "median_judgments_per_video": float(video_counts.median()),
        "minimum_judgments_per_video": int(video_counts.min()),
        "maximum_judgments_per_video": int(video_counts.max()),
    }
    reference_pool = {
        "participants": 563,
        "unaided_judgments": 8962,
        "videos": 120,
        "median_judgments_per_video": 70,
    }
    if any(pool[key] != value for key, value in reference_pool.items()):
        raise ValueError(
            "Shared unaided pool does not match the published reference counts."
        )
    selected_conditions = []
    for condition in CONDITIONS:
        aided = trained.loc[
            trained["presentation_mode"].eq(condition.presentation_mode)
            & trained["hint_presentation"].eq(condition.presentation)
        ]
        if aided["participant_id"].nunique() != condition.expected_participants:
            raise ValueError(
                f"{condition.source}/{condition.presentation}: all-responder count "
                "does not match the published condition."
            )
        selected_conditions.append((condition, aided))
    shared = _shared_estimates(unaided, config.random_seed)
    estimates = []
    counts = []
    for condition, aided in selected_conditions:
        table = _condition_estimates(aided, shared, condition)
        available = table["aided_data_available"].to_numpy(dtype=bool)
        estimates.append(table)
        counts.append(
            {
                "source": condition.source,
                "presentation": condition.presentation,
                "participants": int(aided["participant_id"].nunique()),
                "aided_judgments": len(aided),
                "videos_with_aided_judgments": int(available.sum()),
                "shared_pool_videos": len(shared),
                "missing_aided_videos": int((~available).sum()),
            }
        )
    ranked = pd.concat(estimates, ignore_index=True)
    bins = _bin_summary(ranked, shared, config.random_seed, config.alpha)
    with create_report_paths(config.output_dir, "paper_difficulty") as paths:
        _figures(
            ranked,
            bins,
            paths.figures_dir / "difficulty.pdf",
            config.random_seed,
            config.alpha,
        )
        write_bundle_files(
            paths,
            {
                "ranked_per_video.csv": ranked,
                "difficulty_bins.csv": bins,
                "video_summary.csv": _video_summary(ranked),
                "difficulty_statistics.csv": pd.DataFrame(
                    _difficulty_statistics(ranked)
                ),
                "shared_pool.csv": pd.DataFrame([pool]),
                "conditions.csv": pd.DataFrame(counts),
            },
        )
    return paths.published_dir
