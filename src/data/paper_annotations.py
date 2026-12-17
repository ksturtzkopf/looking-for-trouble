from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path

import pandas as pd

DEFAULT_INPUT_PATH = Path("data/annotations/inventory.csv")
COLUMNS = ("clip_id", "anomaly_id", "condition", "anomaly_type_code")
REFERENCE_TYPE_CODE = 18


@dataclass(frozen=True)
class AnnotationInventory:
    rows: pd.DataFrame


def load_annotation_inventory(path: Path = DEFAULT_INPUT_PATH) -> AnnotationInventory:
    payload = path.read_bytes()
    descriptor = json.loads(path.with_suffix(".manifest.json").read_text("utf-8"))
    expected_fields = {
        "schema_version",
        "artifact_sha256",
        "scope",
        "excluded_anomaly_type_codes",
        "taxonomy",
        "condition_kinds",
        "source_hashes",
    }
    if not isinstance(descriptor, dict) or set(descriptor) != expected_fields:
        raise ValueError("Annotation inventory provenance has an invalid schema.")
    if descriptor["schema_version"] != "paper_annotation_inventory_v1":
        raise ValueError("Annotation inventory provenance has an unknown version.")
    if descriptor["artifact_sha256"] != hashlib.sha256(payload).hexdigest():
        raise ValueError(
            "Annotation inventory CSV does not match its provenance SHA-256."
        )
    if descriptor["scope"] != "full_annotation_inventory" or descriptor[
        "excluded_anomaly_type_codes"
    ] != [REFERENCE_TYPE_CODE]:
        raise ValueError(
            "Annotation inventory must cover the full corpus, excluding only type 18."
        )
    taxonomy = descriptor["taxonomy"]
    if not isinstance(taxonomy, dict) or taxonomy.get("18") != "Non-anomaly reference":
        raise ValueError(
            "Annotation taxonomy must identify type 18 as a non-anomaly reference."
        )
    if not all(
        isinstance(code, str)
        and re.fullmatch(r"[1-9][0-9]*", code)
        and isinstance(label, str)
        and label.strip() == label
        and label
        for code, label in taxonomy.items()
    ):
        raise ValueError(
            "Annotation taxonomy requires positive type codes and nonempty labels."
        )
    condition_kinds = descriptor["condition_kinds"]
    if (
        not isinstance(condition_kinds, dict)
        or condition_kinds.get("real") != "real"
        or not all(
            isinstance(condition, str)
            and re.fullmatch(r"[a-z0-9]+(?:_[a-z0-9]+)*", condition)
            and kind == ("real" if condition == "real" else "generated")
            for condition, kind in condition_kinds.items()
        )
    ):
        raise ValueError(
            "Annotation condition mapping must distinguish generated and real videos."
        )
    hashes = descriptor["source_hashes"]
    if (
        not isinstance(hashes, dict)
        or set(hashes) != {"anomalies.csv", "annotation_frames.csv", "videos.csv"}
        or not all(
            isinstance(digest, str) and re.fullmatch(r"[0-9a-f]{64}", digest)
            for digest in hashes.values()
        )
    ):
        raise ValueError(
            "Annotation provenance requires the original annotation, "
            "frame and video hashes."
        )
    try:
        rows = pd.read_csv(BytesIO(payload), dtype="string", keep_default_na=False)
    except (pd.errors.ParserError, pd.errors.EmptyDataError, UnicodeError):
        raise ValueError("Annotation inventory must be a valid UTF-8 CSV.") from None
    if (
        tuple(rows.columns) != COLUMNS
        or not isinstance(rows.index, pd.RangeIndex)
        or rows.empty
    ):
        raise ValueError(
            f"Annotation inventory must have nonempty rows and exactly {COLUMNS}."
        )
    if rows.isna().to_numpy().any() or rows.eq("").to_numpy().any():
        raise ValueError("Annotation inventory fields must be nonnull and nonempty.")
    if (
        not rows["anomaly_id"]
        .str.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
        .to_numpy()
        .all()
        or rows["anomaly_id"].duplicated().to_numpy().any()
    ):
        raise ValueError("Annotation IDs must be unique canonical UUIDs.")
    if not rows["condition"].isin(condition_kinds).to_numpy().all():
        raise ValueError("Annotation inventory contains an unknown video condition.")
    if (
        not (
            rows["clip_id"].str.fullmatch(
                r"(?:[a-z0-9_]+__[0-9]{4}|(?:real|veo3_1)__set[12]-[0-9]{2})"
            )
            & rows["clip_id"].str.split("__").str[0].eq(rows["condition"])
        )
        .to_numpy()
        .all()
    ):
        raise ValueError("Annotation clip IDs must agree with their video condition.")
    if not rows["anomaly_type_code"].isin(taxonomy).to_numpy().all():
        raise ValueError("Annotation inventory contains an unknown anomaly type code.")
    rows["anomaly_type_code"] = pd.Series(rows["anomaly_type_code"]).astype("int64")
    if (
        (
            rows["condition"].eq("real")
            & rows["anomaly_type_code"].ne(REFERENCE_TYPE_CODE)
        )
        .to_numpy()
        .any()
    ):
        raise ValueError(
            "Real-video annotation records must be non-anomaly references."
        )
    return AnnotationInventory(rows=rows)
