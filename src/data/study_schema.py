from __future__ import annotations

import json
import math
from typing import Any, Literal, overload

import numpy as np
import pandas as pd

SCHEMA_VERSION = 2


SOURCES = (
    "annotations_v1",
    "annotations_v2",
    "model_v1",
    "model_v2",
    "model_v3",
    "model_v3_gaze_fusion",
)


PROTOCOLS = tuple(f"focused_3mode_60_v{version}" for version in range(1, 6))


PRESENTATIONS = ("always_visible", "hint_reveal", "timed_reveal_6s", "timed_reveal_10s")


ALLOCATION_METHODS = ("pre_flag", "configured", "fallback")


VIDEO_VARIANTS = ("real", "pika", "kling", "veo-3.1", "firefly", "runway", "sora2")


ID_COLUMNS = (
    "participant_id",
    "assignment_id",
    "judgment_id",
    "serve_id",
    "video_id",
    "family_id",
)


BOOL_COLUMNS = (
    "is_test",
    "has_started",
    "has_assignment",
    "has_judgment",
    "assigned_aided",
    "is_mobile",
    "hint_revealed",
    "video_is_fake",
)


INT_COLUMNS = (
    "study_setting",
    "feedback_count",
    "position",
    "correct",
    "response_time_ms",
    "watch_time_ms",
    "replays",
    "aoi_opens",
    "evidence_loops",
    "focus_count",
    "focused_time_ms",
)


ARRAY_COLUMNS = ("aois_shown", "aoi_open_counts", "aoi_dwell_ms", "aoi_loop_counts")


CATEGORIES = {
    "study_cohort": ("trained", "untrained"),
    "hint_presentation": PRESENTATIONS,
    "hint_allocation_method": ALLOCATION_METHODS,
    "study_allocation_method": ALLOCATION_METHODS,
    "protocol_key": PROTOCOLS,
    "protocol_era": (
        *PROTOCOLS,
        "initial",
        *(f"legacy_{source}" for source in SOURCES),
    ),
    "feedback_cohort": ("trained", "untrained"),
    "video_condition": ("real", "pika", "kling"),
    "assigned_presentation_mode": ("unaided", *SOURCES),
    "assignment_source": SOURCES,
    "assignment_status": ("pending", "served", "judged", "skipped"),
    "verdict": ("real", "fake"),
    "served_source": SOURCES,
    "presentation_mode": ("unaided", *SOURCES),
    "video_variant": VIDEO_VARIANTS,
}


VIEW_COLUMNS = (
    *ID_COLUMNS,
    "is_test",
    "has_started",
    "has_assignment",
    "has_judgment",
    "study_setting",
    "study_cohort",
    "feedback_count",
    "hint_presentation",
    "hint_allocation_method",
    "study_allocation_method",
    "protocol_key",
    "protocol_era",
    "feedback_cohort",
    "position",
    "video_condition",
    "assigned_aided",
    "assigned_presentation_mode",
    "assignment_source",
    "assignment_status",
    "correct",
    "verdict",
    "response_time_ms",
    "watch_time_ms",
    "replays",
    "aoi_opens",
    "evidence_loops",
    "focus_count",
    "focused_time_ms",
    "is_mobile",
    *ARRAY_COLUMNS,
    "hint_revealed",
    "served_source",
    "presentation_mode",
    "video_variant",
    "video_is_fake",
)


def _null(value: Any) -> bool:
    return (
        value is None
        or value is pd.NA
        or value is pd.NaT
        or (isinstance(value, float | np.floating) and math.isnan(value))
    )


def _boolean(value: Any, *, nullable: bool = False) -> bool | None:
    if _null(value) and nullable:
        return None
    if isinstance(value, bool | np.bool_):
        return bool(value)
    if isinstance(value, str) and value.lower() in ("t", "f", "true", "false"):
        return value.lower() in ("t", "true")
    raise ValueError("Expected a boolean study field.")


@overload
def _integer(
    value: Any, *, nullable: Literal[False] = False, minimum: int = 0
) -> int: ...


@overload
def _integer(
    value: Any, *, nullable: Literal[True], minimum: int = 0
) -> int | None: ...


def _integer(value: Any, *, nullable: bool = False, minimum: int = 0) -> int | None:
    if _null(value) and nullable:
        return None
    if isinstance(value, bool | np.bool_):
        raise ValueError("Boolean values cannot be used as study counts.")
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError("Expected a numeric study count.") from None
    if (
        not math.isfinite(number)
        or not number.is_integer()
        or not minimum <= number <= 2**31 - 1
    ):
        raise ValueError("A study count is outside the supported integer range.")
    return int(number)


def _category(
    value: Any, choices: tuple[str, ...], *, nullable: bool = False
) -> str | None:
    if _null(value) and nullable:
        return None
    if not isinstance(value, str) or value not in choices:
        raise ValueError("Unexpected study category in the analysis dataset.")
    return value


def _list(value: Any) -> list:
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            raise ValueError("Malformed study array JSON.") from None
    if isinstance(value, np.ndarray):
        value = value.tolist()
    if not isinstance(value, list):
        raise ValueError("Expected a study array.")
    return value


def _aois(value: Any) -> list[dict]:
    result = []
    for index, region in enumerate(_list(value)):
        if not isinstance(region, dict):
            raise ValueError("An evidence region is not an object.")
        clean: dict[str, str | float | int] = {"label": f"Exhibit {index + 1}"}
        for field in ("x", "y", "w", "h"):
            if field not in region or _null(region[field]):
                if field in ("x", "y"):
                    raise ValueError("An evidence region is missing its position.")
                continue
            number = region[field]
            if isinstance(number, bool | np.bool_) or not isinstance(
                number, int | float | np.number
            ):
                raise ValueError("Evidence geometry must be numeric.")
            number = float(number)
            if (
                not math.isfinite(number)
                or not 0 <= number <= 100
                or (field in ("w", "h") and number == 0)
            ):
                raise ValueError("Evidence geometry must use frame percentages.")
            clean[field] = number
        if ("w" in clean) != ("h" in clean):
            raise ValueError("Evidence region dimensions must be supplied together.")
        timing: dict[str, int] = {}
        for field in ("t0_ms", "t1_ms"):
            if field in region and not _null(region[field]):
                timing[field] = _integer(region[field])
        if ("t0_ms" in timing) != ("t1_ms" in timing) or (
            "t0_ms" in timing and timing["t0_ms"] > timing["t1_ms"]
        ):
            raise ValueError("Evidence time bounds must be paired and ordered.")
        clean.update(timing)
        original = {name: val for name, val in region.items() if not _null(val)}
        if original != clean:
            raise ValueError(
                "The cleaned artifact contains noncanonical evidence metadata."
            )
        result.append(clean)
    return result


def _metrics(value: Any, length: int) -> list[int]:
    values = _list(value)
    if len(values) != length:
        raise ValueError("Evidence metric arrays must align with shown regions.")
    return [_integer(item) for item in values]


def validate_study_view(frame: pd.DataFrame) -> pd.DataFrame:
    """Validate the artifact boundary and return normalized nullable dtypes."""
    import re

    if (
        not isinstance(frame, pd.DataFrame)
        or set(frame.columns) != set(VIEW_COLUMNS)
        or frame.columns.duplicated().any()
    ):
        raise ValueError(
            "Expected the closed cleaned study-view schema, "
            "with no extra or missing columns."
        )
    result = frame.loc[:, list(VIEW_COLUMNS)].copy()
    result.attrs = {}
    for column in ID_COLUMNS:
        domain = column.removesuffix("_id")
        pattern = re.compile(rf"{domain}_[0-9]{{6,}}")
        for value in result[column]:
            if not _null(value) and (
                not isinstance(value, str) or pattern.fullmatch(value) is None
            ):
                raise ValueError(
                    "Analysis requires ordered anonymous identifiers. "
                    "Run uv run download_data to refresh the dataset."
                )
        result[column] = result[column].astype("string")
    for column in BOOL_COLUMNS:
        result[column] = (
            result[column]
            .map(lambda value: _boolean(value, nullable=True))
            .astype("boolean")
        )
    for column in INT_COLUMNS:
        result[column] = (
            result[column]
            .map(lambda value: _integer(value, nullable=True))
            .astype("Int64")
        )
    for column, choices in CATEGORIES.items():
        result[column] = (
            result[column]
            .map(
                lambda value, choices=choices: _category(value, choices, nullable=True)
            )
            .astype("string")
        )
    if (
        result["participant_id"].isna().any()
        or result[
            [
                "is_test",
                "has_started",
                "has_assignment",
                "has_judgment",
                "hint_revealed",
            ]
        ]
        .isna()
        .any()
        .any()
    ):
        raise ValueError(
            "The cleaned study view is missing required participant or row flags."
        )
    participant_fields = [
        "is_test",
        "has_started",
        "study_setting",
        "study_cohort",
        "feedback_count",
        "hint_presentation",
        "hint_allocation_method",
        "study_allocation_method",
        "protocol_key",
        "feedback_cohort",
    ]
    required_participant_fields = [
        "study_cohort",
        "feedback_count",
        "hint_presentation",
        "hint_allocation_method",
        "study_allocation_method",
        "protocol_era",
    ]
    if (
        result[required_participant_fields].isna().any().any()
        or (
            result.groupby("participant_id", observed=True)[participant_fields].nunique(
                dropna=False
            )
            > 1
        )
        .any()
        .any()
    ):
        raise ValueError(
            "Participant metadata is missing or inconsistent across assignments."
        )
    if (
        not result["study_setting"].dropna().isin((1, 2)).all()
        or not result["correct"].dropna().isin((0, 1)).all()
        or not result["feedback_count"].isin((0, 9, 12)).all()
    ):
        raise ValueError("Invalid setting or response code in the cleaned view.")
    expected_cohort = (
        result["feedback_count"]
        .map(lambda count: "trained" if count > 0 else "untrained")
        .astype("string")
    )
    known_feedback = result["feedback_cohort"].notna()
    if not result["study_cohort"].equals(expected_cohort) or not result.loc[
        known_feedback, "feedback_cohort"
    ].equals(result.loc[known_feedback, "study_cohort"]):
        raise ValueError("Feedback allocation and participant cohort disagree.")
    normalized = result["protocol_key"].notna()
    if not result.loc[normalized, "protocol_era"].equals(
        result.loc[normalized, "protocol_key"]
    ):
        raise ValueError("Protocol identity and analysis era disagree.")
    if not result["has_assignment"].equals(
        result["assignment_id"].notna().astype("boolean")
    ) or not result["has_judgment"].equals(
        result["judgment_id"].notna().astype("boolean")
    ):
        raise ValueError("The cleaned study-view flags disagree with row identities.")
    assigned = result.loc[result["has_assignment"]]
    assignment_fields = [
        "video_id",
        "family_id",
        "position",
        "video_condition",
        "assigned_aided",
        "assigned_presentation_mode",
        "assignment_status",
        "video_variant",
        "video_is_fake",
    ]
    if (
        assigned[assignment_fields].isna().any().any()
        or (assigned["position"] < 1).any()
    ):
        raise ValueError(
            "An assignment is missing its stimulus, position or planned condition."
        )
    if (
        not assigned["assigned_aided"].equals(
            assigned["assigned_presentation_mode"].ne("unaided").astype("boolean")
        )
        or not assigned["video_variant"].equals(assigned["video_condition"])
        or not assigned["video_is_fake"].equals(
            assigned["video_condition"].ne("real").astype("boolean")
        )
    ):
        raise ValueError(
            "Assigned stimulus truth or presentation metadata is inconsistent."
        )
    legacy = assigned.loc[assigned["protocol_key"].isna()]
    if legacy["assignment_source"].isna().any() or not legacy["protocol_era"].equals(
        "legacy_" + legacy["assignment_source"]
    ):
        raise ValueError("Legacy assignments require a source-specific analysis era.")
    if (
        assigned["assignment_id"].duplicated().any()
        or assigned.duplicated(["participant_id", "position"]).any()
        or assigned.duplicated(["participant_id", "family_id"]).any()
    ):
        raise ValueError(
            "The cleaned study view repeats an assignment, position or family."
        )
    placeholders = result.loc[~result["has_assignment"]]
    if (
        placeholders["participant_id"].duplicated().any()
        or placeholders["participant_id"].isin(assigned["participant_id"]).any()
    ):
        raise ValueError("Unassigned-participant placeholders are not unique.")
    if placeholders[[*ID_COLUMNS[1:], *assignment_fields]].notna().any().any():
        raise ValueError("An unassigned-participant placeholder contains trial data.")
    submitted = result.loc[result["has_judgment"]]
    if (
        submitted["judgment_id"].duplicated().any()
        or not submitted["has_assignment"].all()
        or submitted["response_time_ms"].isna().any()
        or submitted[["correct", "verdict", "presentation_mode"]].isna().any().any()
        or (submitted["response_time_ms"] <= 0).any()
    ):
        raise ValueError(
            "The cleaned study view has invalid submitted-response identities or times."
        )
    if submitted.loc[submitted["protocol_key"].notna(), "serve_id"].isna().any():
        raise ValueError(
            "Normalized submitted trials require served-payload provenance."
        )
    if (
        not submitted["correct"]
        .eq(
            submitted["verdict"]
            .eq("fake")
            .eq(submitted["video_is_fake"])
            .astype("Int64")
        )
        .all()
    ):
        raise ValueError(
            "Submitted correctness disagrees with verdict and stimulus truth."
        )
    if not assigned["has_judgment"].equals(
        assigned["assignment_status"].eq("judged").astype("boolean")
    ):
        raise ValueError("Assignment status and submitted-response presence disagree.")
    for index, row in result.iterrows():
        aois = _aois(row["aois_shown"])
        result.at[index, "aois_shown"] = aois
        for column in ARRAY_COLUMNS[1:]:
            result.at[index, column] = _metrics(row[column], len(aois))
        if row["has_judgment"]:
            if row["assigned_aided"]:
                if (
                    _null(row["served_source"])
                    or row["presentation_mode"] != row["served_source"]
                ):
                    raise ValueError(
                        "Aided observations require "
                        "their actual served evidence source."
                    )
            elif row["presentation_mode"] != "unaided" or aois:
                raise ValueError(
                    "An unaided observation contains an aided presentation."
                )
            for count_column, values_column in (
                ("aoi_opens", "aoi_open_counts"),
                ("evidence_loops", "aoi_loop_counts"),
            ):
                if not _null(row[count_column]) and row[count_column] != sum(
                    result.at[index, values_column]
                ):
                    raise ValueError(
                        "Evidence totals disagree with their per-region metric arrays."
                    )
        if not row["has_judgment"] and (
            not _null(row["presentation_mode"])
            or not _null(row["served_source"])
            or row["hint_revealed"]
            or aois
            or any(
                not _null(row[column])
                for column in (
                    "correct",
                    "verdict",
                    "response_time_ms",
                    "watch_time_ms",
                    "replays",
                    "aoi_opens",
                    "evidence_loops",
                    "focus_count",
                    "focused_time_ms",
                    "is_mobile",
                    "serve_id",
                )
            )
        ):
            raise ValueError(
                "An unsubmitted assignment must not imply observed evidence exposure."
            )
    return result.reset_index(drop=True)
