from __future__ import annotations

from pathlib import Path

import pandas as pd

from configs import StudyConfig
from data.paper_annotations import (
    DEFAULT_INPUT_PATH,
    REFERENCE_TYPE_CODE,
    AnnotationInventory,
    load_annotation_inventory,
)
from evals.study.reporting import create_report_paths, write_bundle_files


def annotation_tables(
    inventory: AnnotationInventory,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    rows = inventory.rows
    references = rows["anomaly_type_code"].eq(REFERENCE_TYPE_CODE)
    anomalies = rows.loc[~references]
    summary = pd.DataFrame(
        [
            {
                "total_annotations": len(rows),
                "non_anomaly_references": int(references.to_numpy().sum()),
                "generated_anomalies": len(anomalies),
                "anomaly_bearing_generated_clips": int(anomalies["clip_id"].nunique()),
            }
        ]
    )
    generated = rows.loc[rows["condition"].ne("real")].assign(
        non_anomaly_reference=lambda frame: frame["anomaly_type_code"].eq(
            REFERENCE_TYPE_CODE
        )
    )
    by_generator = pd.DataFrame(
        generated.groupby("condition", as_index=False, sort=True).agg(
            total_annotations=("anomaly_id", "size"),
            non_anomaly_references=("non_anomaly_reference", "sum"),
        )
    )
    by_generator["generated_anomalies"] = (
        by_generator["total_annotations"] - by_generator["non_anomaly_references"]
    )
    clip_counts = anomalies.groupby("condition")["clip_id"].nunique()
    by_generator["anomaly_bearing_clips"] = (
        by_generator["condition"].map(clip_counts).fillna(0).astype("int64")
    )
    return summary, by_generator


def generate_report(
    config: StudyConfig,
    *,
    input_path: Path = DEFAULT_INPUT_PATH,
) -> Path:
    inventory = load_annotation_inventory(input_path)
    summary, by_generator = annotation_tables(inventory)
    with create_report_paths(config.output_dir, "paper_annotations") as paths:
        write_bundle_files(
            paths,
            {
                "paper_annotation_inventory.csv": summary,
                "paper_annotation_inventory_by_generator.csv": by_generator,
            },
        )
    return paths.published_dir
