from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from configs import StudyConfig
from data.study import StudyData
from evals.study.data import build_study_judgments
from evals.study.reporting import create_report_paths, write_bundle_files


def condition_table(rows: pd.DataFrame) -> pd.DataFrame:
    sources = {
        "annotations_v2": "human",
        "model_v2": "model_v2",
        "model_v3": "model_v3",
    }
    selected = rows.loc[
        rows["feedback_count"].gt(0) & rows["presentation_mode"].isin(sources)
    ].copy()
    selected["source"] = selected["presentation_mode"].map(sources)
    return (
        selected.groupby(["source", "hint_presentation"], observed=True)
        .agg(
            participants=("participant_id", "nunique"),
            aided_judgements=("participant_id", "size"),
        )
        .reset_index()
    )


def engagement_table(rows: pd.DataFrame) -> pd.DataFrame:
    aided = rows.loc[
        rows["aided"].eq(1) & rows["hint_presentation"].eq("always_visible")
    ].copy()
    aided["opened"] = aided["aoi_open_counts"].map(sum).gt(0)
    shares = aided.groupby("participant_id", observed=True)["opened"].mean()
    levels = {
        "None": shares.eq(0),
        "Selective": shares.gt(0) & shares.lt(1 / 3),
        "High": shares.ge(1 / 3),
    }
    return pd.DataFrame(
        [
            {
                "engagement_level": level,
                "participants": int(mask.sum()),
                "percent": float(100 * mask.mean()),
            }
            for level, mask in levels.items()
        ]
    )


def model_unaided_assignments_table(
    frames: StudyData, rows: pd.DataFrame
) -> pd.DataFrame:
    model_ids = rows.loc[
        rows["presentation_mode"].isin(["model_v2", "model_v3"]), "participant_id"
    ].unique()
    assignments = frames.loc[
        frames["has_assignment"] & frames["participant_id"].isin(model_ids)
    ].copy()
    assignments["unaided"] = ~assignments["assigned_aided"]
    return (
        assignments.groupby("participant_id", observed=True)["unaided"]
        .sum()
        .value_counts()
        .sort_index()
        .rename_axis("assigned_unaided_count")
        .reset_index(name="participants")
    )


def participant_flow_table(frames: StudyData, rows: pd.DataFrame) -> pd.DataFrame:
    accounts = len(frames.loc[~frames["is_test"], ["participant_id"]].drop_duplicates())
    respondents = len(rows["participant_id"].unique())
    by_participant = rows.groupby("participant_id", observed=True).agg(
        judgments=("judgment_id", "size"), aid_conditions=("aided", "nunique")
    )
    return pd.DataFrame.from_records(
        [
            {
                "accounts": accounts,
                "respondents": respondents,
                "judgments": len(rows),
                "videos": len(rows["video_id"].unique()),
                "zero_response_accounts": accounts - respondents,
                "both_condition_participants": int(
                    np.count_nonzero(np.asarray(by_participant["aid_conditions"]) == 2)
                ),
                "completed_60": int(
                    np.count_nonzero(np.asarray(by_participant["judgments"]) == 60)
                ),
            }
        ]
    )


def generate_report(frames: StudyData, config: StudyConfig) -> Path:
    rows = build_study_judgments(frames)
    tables = {
        "participant_flow.csv": participant_flow_table(frames, rows),
        "table_1_conditions.csv": condition_table(rows),
        "table_2_engagement.csv": engagement_table(rows),
        "model_unaided_assignments.csv": model_unaided_assignments_table(frames, rows),
    }
    with create_report_paths(config.output_dir, "paper_descriptives") as paths:
        write_bundle_files(paths, tables)
    return paths.published_dir
