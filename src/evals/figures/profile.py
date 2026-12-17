from pathlib import Path

import matplotlib.pyplot as plt
import seaborn as sns
from matplotlib.colors import LinearSegmentedColormap
from matplotlib.figure import Figure

WIDTHS_MM = {"compact": 48.0, "half": 70.0, "full": 143.0}
ASPECTS = {
    "default": 4 / 3,
    "wide": 3 / 2,
    "extra_wide": 16 / 9,
    "panoramic": 3.0,
    "square": 1.0,
}
COLOURS = {
    "focal": "#0072B2",
    "comparator": "#D55E00",
    "alternative": "#009E73",
    "highlight": "#CC79A7",
    "accent": "#E69F00",
    "annotation": "#8CE8D7",
    "baseline": "#8A8A8A",
    "reference": "#252525",
    "grid": "#D9D9D9",
}
_LINE_SPECS = (
    ("focal", "-", 1.25, "o"),
    ("comparator", "--", 1.0, "s"),
    ("alternative", "-.", 1.0, "^"),
    ("highlight", ":", 1.0, "D"),
    ("accent", "--", 1.0, "P"),
    ("baseline", "--", 1.0, "o"),
)
LINES = {
    role: {
        "color": COLOURS[role],
        "linestyle": style,
        "linewidth": width,
        "marker": marker,
    }
    for role, style, width, marker in _LINE_SPECS
}
LINES["reference"] = {
    "color": COLOURS["reference"],
    "linestyle": "--",
    "linewidth": 0.8,
}
SEQUENTIAL_CMAP = "magma"
DIVERGING_CMAP = LinearSegmentedColormap.from_list(
    "thesis_blue_vermillion", [COLOURS["focal"], "#F7F5F0", COLOURS["comparator"]]
)
_RC = {
    "font.family": ["STIXGeneral"],
    "font.size": 8.0,
    "mathtext.fontset": "stix",
    "text.color": COLOURS["reference"],
    "axes.labelcolor": COLOURS["reference"],
    "axes.edgecolor": COLOURS["reference"],
    "axes.spines.top": False,
    "axes.spines.right": False,
    "axes.axisbelow": True,
    "legend.fontsize": 8.0,
    "image.cmap": SEQUENTIAL_CMAP,
    "pdf.fonttype": 42,
}


def activate() -> None:
    sns.set_theme(
        context="paper",
        style="ticks",
        palette=[
            COLOURS[role]
            for role in ("focal", "comparator", "alternative", "highlight", "accent")
        ],
        font="STIXGeneral",
        rc=_RC,
    )


def subplots(size="half", aspect="default", **kwargs):
    width_mm = WIDTHS_MM[size]
    height_mm = width_mm / ASPECTS[aspect]
    kwargs["figsize"] = (width_mm / 25.4, height_mm / 25.4)
    kwargs.setdefault("layout", "constrained")
    return plt.subplots(**kwargs)


def save(fig: Figure, name: Path) -> Path:
    name.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(name, format="pdf", dpi=300, facecolor="white", bbox_inches=None)
    plt.close(fig)
    return name
