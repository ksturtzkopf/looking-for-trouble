"""Draw the manuscript's result figures from the paper report tables."""

from __future__ import annotations

from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.axes import Axes
from matplotlib.figure import Figure
from matplotlib.lines import Line2D
from matplotlib.patches import Patch

from configs import StudyConfig
from data.study import StudyData
from evals.study.paper_difficulty import CONDITIONS, Condition, _trend
from evals.study.reporting import create_report_paths

GENERATED = "#A5481E"
REAL = "#3FA6B0"
SENSITIVITY = "#1A9A8A"
BIAS = "#4B4F85"
INK = "#1D1D1B"
GRID = "#D9D9D9"
PDF_METADATA = {"CreationDate": None, "ModDate": None, "Creator": None}
ROLES = {
    ("human", "always_visible"): ("Manual annotations, always visible", "primary"),
    ("human", "timed_reveal_6s"): ("Manual annotations, 6-sec delay", "secondary"),
    ("human", "timed_reveal_10s"): ("Manual annotations, 10-sec delay", "primary"),
    ("model_v2", "always_visible"): ("Bounding Box model, always visible", "secondary"),
    ("model_v3", "always_visible"): (
        "Patch Decoder model, always visible",
        "secondary",
    ),
    ("model_v3", "timed_reveal_10s"): (
        "Patch Decoder model, 10-sec delay",
        "secondary",
    ),
}


def _style() -> None:
    plt.rcdefaults()
    plt.rcParams.update(
        {
            "font.family": "STIXGeneral",
            "mathtext.fontset": "stix",
            "font.size": 8,
            "axes.edgecolor": INK,
            "axes.labelcolor": INK,
            "text.color": INK,
            "xtick.color": INK,
            "ytick.color": INK,
            "axes.spines.top": False,
            "axes.spines.right": False,
            "axes.axisbelow": True,
            "pdf.fonttype": 42,
            "svg.hashsalt": "looking-for-trouble",
        }
    )


def _panel_label(axis: Axes, label: str) -> None:
    axis.text(
        -0.08,
        1.04,
        label,
        transform=axis.transAxes,
        fontweight="bold",
        fontsize=10,
        va="bottom",
    )


def _save(figure: Figure, path: Path) -> None:
    figure.savefig(path, metadata=PDF_METADATA, bbox_inches="tight", pad_inches=0.02)
    plt.close(figure)


def _primary(
    lifts: pd.DataFrame, sdt: pd.DataFrame, parts: pd.DataFrame, path: Path
) -> None:
    rows = (
        ("Generated", "ai", "generated"),
        ("Real", "real", "real"),
        ("Deployed mix", "observed", "observed"),
        ("Balanced mix", "balanced", "balanced"),
    )
    y = np.arange(len(rows))[::-1].astype(float)
    figure = plt.figure(figsize=(9.0, 3.3))
    grid = figure.add_gridspec(2, 3, width_ratios=(1, 0.8, 1.25), wspace=0.35)
    accuracy = figure.add_subplot(grid[:, 0])
    d_prime = figure.add_subplot(grid[0, 1])
    bias = figure.add_subplot(grid[1, 1])
    split = figure.add_subplot(grid[:, 2])

    selected = lifts.set_index("case")
    for row_y, (_, case, _) in zip(y, rows, strict=True):
        row = selected.loc[case]
        accuracy.errorbar(
            row.estimate_pp,
            row_y,
            xerr=[
                [row.estimate_pp - row.ci_low_pp],
                [row.ci_high_pp - row.estimate_pp],
            ],
            fmt="o",
            color=INK,
            ms=4,
            capsize=3,
            lw=1,
        )
    for value in (-10, -5, 5, 10):
        accuracy.axvline(value, color=INK, lw=0.6)
    accuracy.axvline(0, color=INK, lw=0.8, ls="--")
    accuracy.set(
        yticks=y,
        yticklabels=[label for label, _, _ in rows],
        xlim=(-11, 11),
        xlabel="Accuracy change (pp)\nAided $-$ unaided",
    )
    accuracy.spines["left"].set_visible(False)
    accuracy.tick_params(axis="y", length=0)
    _panel_label(accuracy, "A")

    measures = sdt.set_index("measure")
    for axis, measure, colour, label, xlabel, limits in (
        (
            d_prime,
            "sensitivity_d_prime",
            SENSITIVITY,
            "$\\Delta d'$",
            "Greater sensitivity $\\rightarrow$",
            (-0.29, 0.29),
        ),
        (
            bias,
            "bias_c",
            BIAS,
            "$\\Delta c$",
            "$\\leftarrow$ More AI-generated\nresponses",
            (-0.32, 0.29),
        ),
    ):
        row = measures.loc[measure]
        axis.errorbar(
            row.delta,
            0,
            xerr=[[row.delta - row.ci_low], [row.ci_high - row.delta]],
            fmt="o",
            color=colour,
            ms=4,
            capsize=3,
            lw=1,
        )
        axis.axvline(0, color=INK, lw=0.8, ls="--")
        axis.grid(axis="x", color=GRID, lw=0.6)
        axis.set(xlim=limits, yticks=[0], yticklabels=[label], xlabel=xlabel)
        axis.spines["left"].set_visible(False)
        axis.tick_params(axis="y", length=0, labelsize=10)
    _panel_label(d_prime, "B")

    components = parts.pivot(index="stratum", columns="component")
    for row_y, (_, _, stratum) in zip(y, rows, strict=True):
        shift = components.at[stratum, ("estimate_pp", "bias")]
        gain = components.at[stratum, ("estimate_pp", "sensitivity")]
        total = components.at[stratum, ("estimate_pp", "total")]
        low = components.at[stratum, ("ci_low_pp", "total")]
        high = components.at[stratum, ("ci_high_pp", "total")]
        split.barh(row_y, shift, height=0.4, color=BIAS)
        split.barh(row_y, gain, left=shift, height=0.4, color=SENSITIVITY)
        split.errorbar(
            total,
            row_y,
            xerr=[[total - low], [high - total]],
            fmt="o",
            color=INK,
            ms=4,
            capsize=3,
            lw=1,
        )
        split.text(
            high + 0.3 if total >= 0 else low - 0.3,
            row_y + 0.08,
            f"{total:+.1f}",
            fontsize=7,
            va="bottom",
            ha="left" if total >= 0 else "right",
        )
        for offset, start, end, colour in (
            (0.36, 0, shift, BIAS),
            (-0.36, shift, shift + gain, SENSITIVITY),
        ):
            split.annotate(
                "",
                xy=(end, row_y + offset),
                xytext=(start, row_y + offset),
                arrowprops={"arrowstyle": "->", "color": colour, "lw": 1.2},
            )
            split.text(
                (start + end) / 2,
                row_y + offset + (0.05 if offset > 0 else -0.05),
                f"{end - start:+.1f}",
                color=colour,
                fontsize=7,
                ha="center",
                va="bottom" if offset > 0 else "top",
            )
    split.axvline(0, color=INK, lw=0.8, ls="--")
    split.grid(axis="x", color=GRID, lw=0.6)
    split.set(
        ylim=(-0.75, 3.75),
        yticks=y,
        yticklabels=[label for label, _, _ in rows],
        xlim=(-11, 11),
        xlabel="Accuracy change (pp)\nAided $-$ unaided",
    )
    split.spines["left"].set_visible(False)
    split.tick_params(axis="y", length=0)
    _panel_label(split, "C")
    figure.legend(
        handles=[
            Patch(color=SENSITIVITY, label="Sensitivity change"),
            Patch(color=BIAS, label="Response-bias shift"),
        ],
        loc="lower left",
        ncol=2,
        frameon=False,
        bbox_to_anchor=(0.04, -0.2),
    )
    _save(figure, path)


def _difficulty_row(
    effect: Axes,
    ranked: Axes,
    videos: pd.DataFrame,
    bins: pd.DataFrame,
    generator: np.random.Generator,
    alpha: float,
    count_labels: bool,
) -> None:
    for video_class, colour in (("generated", GENERATED), ("real", REAL)):
        selected = videos.loc[videos["video_class"].eq(video_class)]
        grid, _, lower, upper = _trend(selected, generator, alpha)
        effect.fill_between(grid, lower, upper, color=colour, alpha=0.15, lw=0)
        summary = bins.loc[bins["video_class"].eq(video_class)]
        for row in summary.itertuples():
            effect.bar(
                row.unaided_min_percent,
                row.estimate_pp,
                width=row.unaided_max_percent - row.unaided_min_percent,
                align="edge",
                color=colour,
                alpha=0.45,
                lw=0,
            )
            effect.errorbar(
                row.mean_unaided_percent,
                row.estimate_pp,
                yerr=[
                    [row.estimate_pp - row.ci_low_pp],
                    [row.ci_high_pp - row.estimate_pp],
                ],
                color=INK,
                capsize=2.5,
                lw=0.9,
            )
            if count_labels:
                below = row.ci_low_pp < 0 and row.estimate_pp < 0.5
                effect.text(
                    row.mean_unaided_percent,
                    row.ci_low_pp - 1.5 if below else row.ci_high_pp + 1.5,
                    f"n = {row.videos_with_aided_data}",
                    fontsize=6.5,
                    color="#555555",
                    ha="center",
                    va="top" if below else "bottom",
                )
        ordered = selected.sort_values("video_rank")
        for row in ordered.itertuples():
            ranked.annotate(
                "",
                xy=(row.video_rank, 100 * row.aided_accuracy),
                xytext=(row.video_rank, 100 * row.unaided_comparison_accuracy),
                arrowprops={
                    "arrowstyle": "-|>,head_length=0.25,head_width=0.12",
                    "color": colour,
                    "lw": 0.8,
                    "shrinkA": 0,
                    "shrinkB": 0,
                },
            )
    line = videos.sort_values("video_rank")
    ranked.plot(
        line["video_rank"], 100 * line["unaided_ranking_accuracy"], color=INK, lw=0.9
    )
    effect.axhline(0, color=INK, lw=0.8, ls="--")
    effect.grid(axis="y", color=GRID, lw=0.6)
    ranked.grid(axis="y", color=GRID, lw=0.6)
    effect.set(xlim=(5, 101), ylabel="Aided $-$ unaided accuracy (pp)")
    ranked.set(xlim=(0, 122), ylim=(0, 104), ylabel="Accuracy (%)")
    ranked.set_xticks([1, 20, 40, 60, 80, 100, 120])


def _legend_handles(trend: bool = True) -> list[object]:
    handles: list[object] = [
        Patch(color=GENERATED, alpha=0.45, label="Generated (80): binned mean, 95% CI"),
        Patch(color=REAL, alpha=0.45, label="Real (40): binned mean, 95% CI"),
    ]
    if trend:
        handles.append(
            Patch(color=GENERATED, alpha=0.15, label="95% bootstrap band of the trend")
        )
    return handles + [
        Line2D([], [], color=INK, lw=0.9, label="Unaided accuracy"),
        Line2D([], [], color=GENERATED, marker=">", label="Generated: unaided → aided"),
        Line2D([], [], color=REAL, marker=">", label="Real: unaided → aided"),
    ]


def _condition_data(
    ranked: pd.DataFrame, bins: pd.DataFrame, condition: Condition
) -> tuple[pd.DataFrame, pd.DataFrame]:
    def select(table: pd.DataFrame) -> pd.DataFrame:
        return table.loc[
            table["source"].eq(condition.source)
            & table["presentation"].eq(condition.presentation)
        ]

    videos = select(ranked)
    return videos.loc[videos["aided_data_available"]], select(bins)


def _difficulty(
    ranked: pd.DataFrame,
    bins: pd.DataFrame,
    path: Path,
    random_seed: int,
    alpha: float,
) -> None:
    generator = np.random.default_rng(random_seed)
    figure, (effect, order) = plt.subplots(
        1, 2, figsize=(6.8, 2.6), gridspec_kw={"wspace": 0.3}
    )
    videos, summary = _condition_data(ranked, bins, CONDITIONS[0])
    _difficulty_row(effect, order, videos, summary, generator, alpha, True)
    effect.set(xlabel="Unaided accuracy (%)", ylim=(-24, 31))
    order.set(xlabel="Video rank by unaided accuracy (1 = hardest)")
    _panel_label(effect, "A")
    _panel_label(order, "B")
    effect.legend(
        handles=_legend_handles()[:3],
        loc="upper center",
        bbox_to_anchor=(0.5, -0.25),
        frameon=False,
    )
    order.legend(
        handles=_legend_handles()[3:],
        loc="upper center",
        bbox_to_anchor=(0.5, -0.25),
        frameon=False,
    )
    _save(figure, path)


def _supplementary(
    ranked: pd.DataFrame,
    bins: pd.DataFrame,
    conditions: tuple[Condition, ...],
    path: Path,
    random_seed: int,
    alpha: float,
) -> None:
    generator = np.random.default_rng(random_seed)
    figure, axes = plt.subplots(
        len(conditions),
        2,
        figsize=(7.0, 7.4),
        gridspec_kw={"hspace": 0.45, "wspace": 0.25},
    )
    letters = iter("ABCDEF")
    for (effect, order), condition in zip(axes, conditions, strict=True):
        videos, summary = _condition_data(ranked, bins, condition)
        _difficulty_row(effect, order, videos, summary, generator, alpha, False)
        title, role = ROLES[(condition.source, condition.presentation)]
        effect.set_title(
            f"{title}  ({role}, n = {condition.expected_participants})",
            loc="left",
            fontsize=8,
        )
        effect.set(ylim=(-41, 41), yticks=(-40, -20, 0, 20, 40))
        _panel_label(effect, next(letters))
        _panel_label(order, next(letters))
    axes[-1, 0].set_xlabel("Unaided accuracy (%)")
    axes[-1, 1].set_xlabel("Video rank by unaided accuracy (1 = hardest)")
    figure.legend(
        handles=_legend_handles(),
        loc="lower center",
        ncol=3,
        frameon=False,
        bbox_to_anchor=(0.5, -0.04),
    )
    _save(figure, path)


def generate_report(frames: StudyData, config: StudyConfig) -> Path:
    def read(report: str, filename: str) -> pd.DataFrame:
        return pd.read_csv(config.output_dir / report / "tables" / f"{filename}.csv")

    def primary(table: pd.DataFrame) -> pd.DataFrame:
        return table.loc[
            table["cohort"].eq("human") & table["presentation"].eq("always_visible")
        ]

    ranked = read("paper_difficulty", "ranked_per_video")
    bins = read("paper_difficulty", "difficulty_bins")
    _style()
    with create_report_paths(config.output_dir, "paper_figures") as paths:
        _primary(
            primary(read("paper_effects", "accuracy_effects")),
            primary(read("paper_effects", "sdt_effects")),
            read("paper_decomposition", "decomposition"),
            paths.figures_dir / "primary_results_new.pdf",
        )
        _difficulty(
            ranked,
            bins,
            paths.figures_dir / "Diff_results.pdf",
            config.random_seed,
            config.alpha,
        )
        _supplementary(
            ranked,
            bins,
            CONDITIONS[:3],
            paths.figures_dir / "figS1_manual.pdf",
            config.random_seed,
            config.alpha,
        )
        _supplementary(
            ranked,
            bins,
            CONDITIONS[3:],
            paths.figures_dir / "figS2_model.pdf",
            config.random_seed,
            config.alpha,
        )
    return paths.published_dir
