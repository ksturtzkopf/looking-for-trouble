from __future__ import annotations

import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from statsmodels.stats.multitest import multipletests

from configs import StudyConfig
from data.study import StudyData
from evals.study.data import build_study_judgments
from evals.study.paper_difficulty import difficulty_bins
from evals.study.paper_models import fit_accuracy, fit_sdt
from evals.study.paper_models.definitions import CONDITIONS, paired_cell, sdt_frame
from evals.study.reporting import create_report_paths, write_bundle_files

LEVELS = ("none", "selective", "high")
BOOTSTRAP_REPEATS = 10_000


def _engagement(aided: pd.DataFrame) -> pd.DataFrame:
    opened = aided["aoi_open_counts"].map(sum).gt(0)
    trials = pd.DataFrame(
        aided.assign(opened=opened)
        .groupby("participant_id", sort=True)
        .agg(aided_trials=("opened", "size"), opened_trials=("opened", "sum"))
    )
    trials["engagement"] = np.select(
        [
            trials["opened_trials"].eq(0),
            (3 * trials["opened_trials"]).lt(trials["aided_trials"]),
        ],
        ["none", "selective"],
        default="high",
    )
    return trials


def _attach_engagement(rows: pd.DataFrame, levels: pd.DataFrame) -> pd.DataFrame:
    return rows.merge(
        levels[["engagement"]],
        how="inner",
        left_on="participant_id",
        right_index=True,
        validate="many_to_one",
        sort=False,
    )


def _population_counts(
    rows: pd.DataFrame, population: str, global_levels: pd.DataFrame
) -> pd.DataFrame:
    levels = _engagement(rows.loc[rows["aided"].eq(1)]).drop(columns="engagement")
    levels = levels.join(global_levels[["engagement"]], validate="one_to_one")
    counts = levels.groupby("engagement", sort=False).agg(
        participants=("aided_trials", "size"),
        aided_trials=("aided_trials", "sum"),
        opened_trials=("opened_trials", "sum"),
    )
    counts = counts.reindex(LEVELS).fillna(0).astype(np.int64).reset_index()
    counts["participant_percent"] = 100 * counts["participants"] / len(levels)
    return counts.assign(population=population)


def _effect_rows(
    rows: pd.DataFrame, level: str, alpha: float
) -> tuple[pd.DataFrame, pd.DataFrame]:
    accuracy = fit_accuracy(rows, "aided", alpha)
    signal = fit_sdt(sdt_frame(rows), alpha)
    records = []
    for case, label in (
        ("ai", "AI-generated"),
        ("real", "Real"),
        ("observed", "Overall (observed mix)"),
    ):
        estimate = accuracy.effects.loc[accuracy.effects["case"].eq(case)].iloc[0]
        records.append(
            {
                "analysis": "accuracy",
                "stratum": label,
                "estimate": estimate["estimate_pp"],
                "ci_low": estimate["ci_low_pp"],
                "ci_high": estimate["ci_high_pp"],
                "test_statistic": estimate["test_statistic"],
                "raw_p_value": estimate["raw_p_value"],
                "units": "percentage points",
            }
        )
    for term, label, sign in (
        ("truth:aid", "sensitivity_d_prime", 1),
        ("aid", "bias_c", -1),
    ):
        estimate = signal.effects.loc[signal.effects["term"].eq(term)].iloc[0]
        low = sign * estimate["ci_low"]
        high = sign * estimate["ci_high"]
        records.append(
            {
                "analysis": "sdt",
                "stratum": label,
                "estimate": sign * estimate["estimate"],
                "ci_low": min(low, high),
                "ci_high": max(low, high),
                "test_statistic": sign * estimate["test_statistic"],
                "raw_p_value": estimate["raw_p_value"],
                "units": "SDT units",
            }
        )
    effects = pd.DataFrame.from_records(records)
    effects["adjusted_p_value"] = effects["raw_p_value"]
    for indices in ([0, 1], [3, 4]):
        effects.loc[indices, "adjusted_p_value"] = multipletests(
            effects.loc[indices, "raw_p_value"].to_numpy(dtype=float), method="holm"
        )[1]
    effects = effects.assign(
        engagement=level,
        participants=rows["participant_id"].nunique(),
        judgments=len(rows),
    )
    diagnostics = pd.concat(
        [
            accuracy.diagnostics.assign(analysis="accuracy"),
            signal.diagnostics.assign(analysis="sdt"),
        ],
        ignore_index=True,
    ).assign(engagement=level)
    return effects, diagnostics


def _interaction_tests(rows: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    with TemporaryDirectory() as directory:
        root = Path(directory)
        sdt_frame(rows)[
            [
                "correct",
                "said_ai",
                "cell",
                "source",
                "participant_id",
                "video_id",
                "protocol_era",
                "engagement",
            ]
        ].to_csv(root / "trials.csv", index=False)
        subprocess.run(
            [
                "Rscript",
                str(Path(__file__).with_name("paper_models") / "engagement.R"),
                str(root / "trials.csv"),
                str(root),
            ],
            check=True,
        )
        tests = pd.read_csv(root / "interaction_tests.csv")
        diagnostics = pd.read_csv(root / "diagnostics.csv")
        diagnostics["selected"] = ~diagnostics["model"].duplicated(keep="last")
    return tests, diagnostics.assign(engagement="pooled")


def _pooled_unaided_accuracy(unaided: pd.DataFrame) -> pd.DataFrame:
    """Rank videos by accuracy over every submitted unaided judgement."""
    videos = (
        unaided.groupby("video_id", sort=True)
        .agg(
            unaided_ranking_accuracy=("correct", "mean"),
            video_condition=("video_condition", "first"),
        )
        .reset_index()
        .sort_values("unaided_ranking_accuracy", kind="stable")
    )
    videos["video_class"] = np.where(
        videos["video_condition"].eq("real"), "real", "generated"
    )
    videos.insert(0, "video_rank", np.arange(1, len(videos) + 1))
    return videos


def _video_replay_rates(aided: pd.DataFrame) -> pd.DataFrame:
    videos = (
        aided.assign(opened=aided["aoi_open_counts"].map(sum).gt(0))
        .groupby("video_id", sort=True)
        .agg(trials=("opened", "size"), opened=("opened", "sum"))
        .reset_index()
    )
    videos["replay_rate"] = videos["opened"] / videos["trials"]
    return videos


def _replay_by_difficulty(
    aided: pd.DataFrame, shared: pd.DataFrame, random_seed: int, alpha: float
) -> pd.DataFrame:
    bins = difficulty_bins(
        shared, {"generated": (12, 10, 13, 18, 17, 10), "real": (21, 19)}
    )
    data = bins.merge(
        _video_replay_rates(aided), on="video_id", how="inner", validate="one_to_one"
    )
    generator = np.random.default_rng(random_seed)
    records = []
    for _, group in data.groupby(
        ["video_class", "difficulty_bin"], sort=True, observed=True
    ):
        video_class = group["video_class"].iloc[0]
        bin_index = group["difficulty_bin"].iloc[0]
        trials = group["trials"].to_numpy(dtype=np.int64)
        opened = group["opened"].to_numpy(dtype=np.int64)
        video_rates = 100 * group["replay_rate"].to_numpy(dtype=np.float64)
        samples = generator.integers(
            0, len(group), size=(BOOTSTRAP_REPEATS, len(group))
        )
        low, high = np.quantile(
            video_rates[samples].mean(axis=1), [alpha / 2, 1 - alpha / 2]
        )
        records.append(
            {
                "video_class": video_class,
                "difficulty_bin": bin_index,
                "unaided_accuracy_min_percent": 100
                * group["unaided_ranking_accuracy"].min(),
                "unaided_accuracy_max_percent": 100
                * group["unaided_ranking_accuracy"].max(),
                "videos": len(group),
                "participants": aided.loc[
                    aided["video_id"].isin(group["video_id"]), "participant_id"
                ].nunique(),
                "trials": trials.sum(),
                "opened_trials": opened.sum(),
                "replay_percent": video_rates.mean(),
                "ci_low_percent": low,
                "ci_high_percent": high,
            }
        )
    return pd.DataFrame.from_records(records)


def _replay_difficulty_summary(
    aided: pd.DataFrame, shared: pd.DataFrame
) -> pd.DataFrame:
    sources = {
        "human": "annotations_v2",
        "model_v2": "model_v2",
        "model_v3": "model_v3",
        "pooled": None,
    }
    records = []
    for name, source in sources.items():
        rows = (
            aided
            if source is None
            else aided.loc[aided["presentation_mode"].eq(source)]
        )
        videos = shared.merge(
            _video_replay_rates(rows), on="video_id", validate="one_to_one"
        )
        videos = videos.loc[videos["video_class"].eq("generated")].sort_values(
            "video_rank", kind="stable"
        )
        correlation = np.asarray(
            spearmanr(videos["unaided_ranking_accuracy"], videos["replay_rate"]),
            dtype=np.float64,
        )
        thirds = np.array_split(np.arange(len(videos)), 3)
        record = {
            "cohort": name,
            "generated_videos": len(videos),
            "participants": rows["participant_id"].nunique(),
            "trials": len(rows),
            "spearman_rho": float(correlation[0]),
            "spearman_p_value": float(correlation[1]),
        }
        for label, indices in (("hardest", thirds[0]), ("easiest", thirds[2])):
            subset = videos.iloc[indices]
            record[f"{label}_third_videos"] = len(subset)
            record[f"{label}_third_trials"] = int(subset["trials"].sum())
            record[f"{label}_third_replay_percent"] = 100 * subset["replay_rate"].mean()
        records.append(record)
    return pd.DataFrame.from_records(records)


def generate_report(frames: StudyData, config: StudyConfig) -> Path:
    rows = build_study_judgments(frames)
    always = rows.loc[rows["hint_presentation"].eq("always_visible")]
    levels = _engagement(always.loc[always["aided"].eq(1)])
    supported = always.loc[
        always["feedback_count"].gt(0)
        & always["presentation_mode"].isin(
            ("unaided", "annotations_v2", "model_v2", "model_v3")
        )
    ]
    table_5 = supported.loc[supported["protocol_era"].ne("focused_3mode_60_v1")]
    aided_table_5 = table_5.loc[table_5["aided"].eq(1)]
    paired = pd.concat(
        [paired_cell(rows, condition) for condition in CONDITIONS[:3]],
        ignore_index=True,
    ).drop_duplicates("judgment_id", keep="first")
    paired = _attach_engagement(paired, levels)
    paired["cell"] = np.where(paired["aided"].eq(1), "aided", "unaided")
    effects = []
    diagnostics = []
    for level in LEVELS:
        subset = paired.loc[paired["engagement"].eq(level)]
        table, checks = _effect_rows(subset, level, config.alpha)
        effects.append(table)
        diagnostics.append(checks)
    interactions, checks = _interaction_tests(paired)
    diagnostics.append(checks)
    shared = _pooled_unaided_accuracy(rows.loc[rows["presentation_mode"].eq("unaided")])
    rates = _replay_by_difficulty(
        aided_table_5,
        shared,
        config.random_seed,
        config.alpha,
    )
    replay_summary = _replay_difficulty_summary(aided_table_5, shared)
    counts = pd.concat(
        [
            _population_counts(always, "all_always_visible_responders", levels),
            _population_counts(table_5, "final_three_source_responders", levels),
            _population_counts(paired, "paired_three_source_model_sample", levels),
        ],
        ignore_index=True,
    )
    with create_report_paths(config.output_dir, "paper_engagement") as paths:
        write_bundle_files(
            paths,
            {
                "counts.csv": counts,
                "effects.csv": pd.concat(effects, ignore_index=True),
                "interaction_tests.csv": interactions,
                "replay_by_difficulty.csv": rates,
                "replay_difficulty_summary.csv": replay_summary,
                "fit_diagnostics.csv": pd.concat(diagnostics, ignore_index=True),
            },
            float_format="%.12g",
        )
    return paths.published_dir
