from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class StudyConfig:
    output_dir: Path = Path("outputs/report/study")
    alpha: float = 0.05
    random_seed: int = 42
