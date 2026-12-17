from __future__ import annotations

import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd

from evals.study.paper_models.definitions import lift_contrast, source_cases

REFERENCE_SESSION = Path(__file__).with_name("reference-R-session.txt")
R_SNAPSHOT = "https://packagemanager.posit.co/cran/2026-10-01"


def check_r_environment() -> None:
    """Stop unless R and its packages match the recorded reference session."""
    text = REFERENCE_SESSION.read_text()
    expected = {"R": re.search(r"R version (\S+)", text).group(1)}  # type: ignore[union-attr]
    expected |= dict(re.findall(r"([A-Za-z][\w.]*)_(\d[\d.-]*)", text))
    script = (
        "cat('R', paste(R.version$major, R.version$minor, sep='.'), '\\n'); "
        f"for (p in c({', '.join(repr(name) for name in expected if name != 'R')})) "
        "cat(p, tryCatch(as.character(packageVersion(p)), "
        "error=function(e) 'missing'), '\\n')"
    )
    output = subprocess.run(
        ["Rscript", "-e", script], check=True, capture_output=True, text=True
    ).stdout
    found = dict(line.split() for line in output.splitlines() if line.strip())
    mismatched = {
        name: (version, found.get(name, "missing"))
        for name, version in expected.items()
        if found.get(name, "missing").replace("-", ".") != version.replace("-", ".")
    }
    if mismatched:
        details = ", ".join(
            f"{name} {have} (expected {want})"
            for name, (want, have) in mismatched.items()
        )
        raise RuntimeError(
            f"R environment differs from {REFERENCE_SESSION.name}: {details}. "
            f"Use R {expected['R']} and install packages from {R_SNAPSHOT} "
            "(see README)."
        )


@dataclass(frozen=True)
class ModelFit:
    effects: pd.DataFrame
    diagnostics: pd.DataFrame


def fit_accuracy(rows: pd.DataFrame, cohort: str, alpha: float) -> ModelFit:
    with TemporaryDirectory() as directory:
        root = Path(directory)
        rows.loc[
            :,
            ["correct", "cell", "source", "participant_id", "video_id", "protocol_era"],
        ].to_csv(root / "trials.csv", index=False)
        lift_contrast(cohort).to_csv(root / "contrasts.csv", index=False)
        source_cases().to_csv(root / "cases.csv", index=False)
        subprocess.run(
            [
                "Rscript",
                str(Path(__file__).with_name("accuracy.R")),
                str(root / "trials.csv"),
                str(root / "contrasts.csv"),
                str(root / "cases.csv"),
                str(root),
                str(alpha),
            ],
            check=True,
        )
        return _read_fit(root, "effects", ["estimate_pp", "ci_low_pp", "ci_high_pp"])


def fit_sdt(rows: pd.DataFrame, alpha: float) -> ModelFit:
    with TemporaryDirectory() as directory:
        root = Path(directory)
        rows.loc[
            :,
            ["said_ai", "cell", "source", "participant_id", "video_id", "protocol_era"],
        ].to_csv(root / "trials.csv", index=False)
        subprocess.run(
            [
                "Rscript",
                str(Path(__file__).with_name("sdt.R")),
                str(root / "trials.csv"),
                str(root),
                str(alpha),
            ],
            check=True,
        )
        return _read_fit(root, "sdt_effects", ["estimate", "ci_low", "ci_high"])


def _read_fit(root: Path, filename: str, estimates: list[str]) -> ModelFit:
    effects = pd.read_csv(root / f"{filename}.csv")
    if not np.isfinite(effects[estimates + ["raw_p_value"]].to_numpy()).all():
        raise ValueError("A required paper contrast is nonfinite.")
    diagnostics = pd.read_csv(root / "diagnostics.csv")
    diagnostics["selected"] = diagnostics.index == diagnostics.index[-1]
    return ModelFit(effects=effects, diagnostics=diagnostics)
