from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

import pandas as pd

from data.study_schema import validate_study_view

type StudyData = pd.DataFrame


def load_study_data(path: Path | str | None = None) -> StudyData:
    source = Path(path or os.environ.get("STUDY_JUDGMENTS_PATH", "data/judgments.csv"))
    if source.is_dir() or source.suffix != ".csv":
        raise ValueError(
            "Analysis requires a study dataset file with a .csv extension."
        )
    try:
        frame = pd.read_csv(source, dtype=object, keep_default_na=False, na_values=[""])
    except (pd.errors.ParserError, UnicodeError):
        raise ValueError("The study dataset is not a valid UTF-8 CSV file.") from None
    return validate_study_view(frame)


@dataclass(frozen=True)
class StudyDataPipeline:
    path: Path | str | None = None

    def load(self) -> StudyData:
        return load_study_data(self.path)
