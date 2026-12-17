from __future__ import annotations

from collections.abc import Callable
from functools import partial
from pathlib import Path

from configs import StudyConfig
from data.study import load_study_data
from evals.study.paper_annotations import generate_report as generate_paper_annotations
from evals.study.paper_behavior import generate_report as generate_paper_behavior
from evals.study.paper_decomposition import (
    generate_report as generate_paper_decomposition,
)
from evals.study.paper_descriptives import (
    generate_report as generate_paper_descriptives,
)
from evals.study.paper_difficulty import generate_report as generate_paper_difficulty
from evals.study.paper_effects import generate_report as generate_paper_effects
from evals.study.paper_engagement import generate_report as generate_paper_engagement
from evals.study.paper_figures import generate_report as generate_paper_figures
from evals.study.paper_models import check_r_environment
from utils import seed_everything


def main() -> None:
    check_r_environment()
    config = StudyConfig()
    frames = load_study_data()
    reports: tuple[tuple[str, Callable[[], Path]], ...] = (
        (
            "Paper annotation inventory",
            partial(generate_paper_annotations, config=config),
        ),
        (
            "Paper descriptives",
            partial(generate_paper_descriptives, frames, config=config),
        ),
        (
            "Paper effects",
            partial(generate_paper_effects, frames, config=config),
        ),
        (
            "Paper behavior",
            partial(generate_paper_behavior, frames, config=config),
        ),
        (
            "Paper engagement",
            partial(generate_paper_engagement, frames, config=config),
        ),
        (
            "Paper sensitivity and bias decomposition",
            partial(generate_paper_decomposition, frames, config=config),
        ),
        (
            "Paper per-video difficulty",
            partial(generate_paper_difficulty, frames, config=config),
        ),
        (
            "Paper figures",
            partial(generate_paper_figures, frames, config=config),
        ),
    )
    for label, generate in reports:
        seed_everything(config.random_seed)
        print(f"{label}: {generate()}", flush=True)


if __name__ == "__main__":
    main()
