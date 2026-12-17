import shutil
import tempfile
import warnings
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def staged_directory(destination: Path) -> Iterator[Path]:
    destination.parent.mkdir(parents=True, exist_ok=True)
    workspace = Path(
        tempfile.mkdtemp(prefix=f".{destination.name}-", dir=destination.parent)
    )
    staging = workspace / "report"
    backup = workspace / "previous"
    staging.mkdir()
    try:
        yield staging
        if destination.exists():
            destination.rename(backup)
        try:
            staging.rename(destination)
        except OSError:
            if backup.exists():
                backup.rename(destination)
            raise
        if backup.exists():
            try:
                shutil.rmtree(backup)
            except OSError:
                warnings.warn(
                    f"Report published; previous output retained at {backup}",
                    RuntimeWarning,
                    stacklevel=2,
                )
    finally:
        if not backup.exists():
            shutil.rmtree(workspace, ignore_errors=True)
