from __future__ import annotations

import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd
from scipy.special import ndtr
from scipy.stats import norm

from configs import StudyConfig
from data.study import StudyData
from evals.figures import profile
from evals.study.data import build_study_judgments
from evals.study.paper_models.definitions import CONDITIONS, build_cohort, sdt_frame
from evals.study.reporting import create_report_paths, write_bundle_files

STRATA = ("generated", "real", "observed", "balanced")
COMPONENTS = ("sensitivity", "bias", "total")


def _components(parameters: np.ndarray, design: np.ndarray) -> np.ndarray:
    real_unaided, real_aided, ai_unaided, ai_aided = design @ parameters
    d0, d1 = ai_unaided - real_unaided, ai_aided - real_aided
    c0, c1 = -(ai_unaided + real_unaided) / 2, -(ai_aided + real_aided) / 2
    output = []
    for generated_weight in (1.0, 0.0, 2 / 3, 0.5):

        def accuracy(d: float, c: float, weight: float = generated_weight) -> float:
            return weight * ndtr(d / 2 - c) + (1 - weight) * ndtr(d / 2 + c)

        p00, p10 = accuracy(d0, c0), accuracy(d1, c0)
        p01, p11 = accuracy(d0, c1), accuracy(d1, c1)
        output.extend(
            ((p10 - p00 + p11 - p01) / 2, (p01 - p00 + p11 - p10) / 2, p11 - p00)
        )
    return 100 * np.asarray(output)


def _decompose(
    parameters: np.ndarray, covariance: np.ndarray, design: np.ndarray, alpha: float
) -> pd.DataFrame:
    estimate = _components(parameters, design)
    gradient = np.empty((len(estimate), len(parameters)))
    for index in range(len(parameters)):
        step = np.zeros_like(parameters)
        step[index] = 1e-5
        gradient[:, index] = (
            _components(parameters + step, design)
            - _components(parameters - step, design)
        ) / (2 * step[index])
    variances = np.einsum("ij,jk,ik->i", gradient, covariance, gradient)
    if not np.isfinite(variances).all() or (variances < -1e-10).any():
        raise ValueError("Invalid joint-covariance decomposition variance.")
    standard_error = np.sqrt(np.maximum(variances, 0))
    margin = norm.ppf(1 - alpha / 2) * standard_error
    if not np.allclose(
        estimate.reshape(-1, 3)[:, :2].sum(axis=1),
        estimate.reshape(-1, 3)[:, 2],
        atol=1e-10,
    ):
        raise ValueError(
            "Sensitivity and criterion contributions do not sum to the SDT effect."
        )
    return pd.DataFrame(
        {
            "stratum": np.repeat(STRATA, 3),
            "component": list(COMPONENTS) * 4,
            "estimate_pp": estimate,
            "standard_error_pp": standard_error,
            "ci_low_pp": estimate - margin,
            "ci_high_pp": estimate + margin,
        }
    )


def _figure(table: pd.DataFrame, path: Path) -> None:
    profile.activate()
    figure, axis = profile.subplots("full", aspect="wide")
    colours = {
        "sensitivity": profile.COLOURS["focal"],
        "bias": "#b45f3c",
        "total": profile.COLOURS["reference"],
    }
    offsets = {"sensitivity": -0.22, "bias": 0.0, "total": 0.22}
    for component in COMPONENTS:
        selected = table.loc[table["component"].eq(component)]
        estimate = selected["estimate_pp"].to_numpy(dtype=float)
        axis.errorbar(
            estimate,
            np.arange(4) + offsets[component],
            xerr=np.vstack(
                (estimate - selected["ci_low_pp"], selected["ci_high_pp"] - estimate)
            ),
            fmt="o",
            color=colours[component],
            capsize=2,
            label=component.title(),
        )
    axis.axvline(0, color="0.5", linestyle="--", linewidth=0.8)
    axis.set_yticks(
        range(4), ["AI-generated", "Real", "Deployed mix", "Class-balanced mix"]
    )
    axis.invert_yaxis()
    axis.set_xlabel("SDT-predicted accuracy change (pp)")
    axis.legend(loc="best", frameon=False)
    profile.save(figure, path)


def generate_report(frames: StudyData, config: StudyConfig) -> Path:
    selected = sdt_frame(build_cohort(build_study_judgments(frames), CONDITIONS[0]))
    with TemporaryDirectory() as temporary:
        root = Path(temporary)
        selected[
            ["said_ai", "cell", "source", "participant_id", "video_id", "protocol_era"]
        ].to_csv(root / "trials.csv", index=False)
        subprocess.run(
            [
                "Rscript",
                str(Path(__file__).parent / "paper_models/decomposition.R"),
                str(root / "trials.csv"),
                str(root),
            ],
            check=True,
        )
        parameters = pd.read_csv(root / "parameters.csv")
        terms = parameters["term"].tolist()
        covariance = (
            pd.read_csv(root / "covariance.csv", index_col=0)
            .loc[terms, terms]
            .to_numpy(dtype=float)
        )
        design = (
            pd.read_csv(root / "design.csv")
            .sort_values(["truth", "aid"])[terms]
            .to_numpy(dtype=float)
        )
        table = _decompose(
            parameters["estimate"].to_numpy(dtype=float),
            covariance,
            design,
            config.alpha,
        )
        diagnostics = pd.read_csv(root / "diagnostics.csv")
        diagnostics["selected"] = diagnostics.index == diagnostics.index[-1]
    with create_report_paths(config.output_dir, "paper_decomposition") as paths:
        _figure(table, paths.figures_dir / "decomposition.pdf")
        write_bundle_files(
            paths,
            {
                "decomposition.csv": table,
                "fit_diagnostics.csv": diagnostics,
            },
            float_format="%.12g",
        )
    return paths.published_dir
