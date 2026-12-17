from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import pandas as pd

from evals.study.publication import staged_directory


@dataclass(frozen=True)
class ReportPaths:
    output_dir: Path
    figures_dir: Path
    tables_dir: Path
    published_dir: Path


@contextmanager
def create_report_paths(output_root: Path, slug: str) -> Iterator[ReportPaths]:
    published_dir = output_root / slug
    with staged_directory(published_dir) as output_dir:
        figures_dir = output_dir / "figures"
        tables_dir = output_dir / "tables"
        figures_dir.mkdir(parents=True)
        tables_dir.mkdir()
        yield ReportPaths(
            output_dir=output_dir,
            figures_dir=figures_dir,
            tables_dir=tables_dir,
            published_dir=published_dir,
        )


def deidentify_participants(table: pd.DataFrame) -> pd.DataFrame:
    output = table.drop(columns="participant_id").reset_index(drop=True)
    output.insert(0, "participant_index", output.index + 1)
    return output


def write_bundle_files(
    paths: ReportPaths,
    tables: dict[str, pd.DataFrame],
    float_format: str | None = "%.10g",
    table_float_formats: dict[str, str | None] | None = None,
) -> None:
    table_float_formats = table_float_formats or {}
    for filename, table in tables.items():
        table.to_csv(
            paths.tables_dir / filename,
            index=False,
            float_format=table_float_formats.get(filename, float_format),
        )
