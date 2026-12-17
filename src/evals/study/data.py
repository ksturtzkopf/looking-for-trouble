from __future__ import annotations

import numpy as np
import pandas as pd

from data.study import StudyData
from data.study_schema import validate_study_view


def build_study_judgments(data: StudyData) -> pd.DataFrame:
    """Select submitted study trials from the canonical privacy-clean view."""
    data = validate_study_view(data)
    rows = data.loc[
        data["has_judgment"].fillna(False) & ~data["is_test"].fillna(True)
    ].copy()
    rows["correct"] = rows["correct"].to_numpy(dtype=np.int64)
    rows["aided"] = rows["presentation_mode"].ne("unaided").to_numpy(dtype=np.int64)
    rows["aid_condition"] = np.where(rows["aided"].to_numpy() == 1, "Aided", "Unaided")
    positions = rows["position"].to_numpy(dtype=np.float64)
    rows["position_centered"] = (
        positions - positions.mean() if positions.size else positions
    )
    return rows.sort_values(
        ["participant_id", "position", "judgment_id"], kind="stable"
    ).reset_index(drop=True)
