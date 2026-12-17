args <- commandArgs(trailingOnly = TRUE)
input <- args[[1]]
contrast_input <- args[[2]]
case_input <- args[[3]]
output <- args[[4]]
alpha <- as.numeric(args[[5]])
suppressPackageStartupMessages(library(lme4))
suppressPackageStartupMessages(library(emmeans))
script <- sub("^--file=", "", commandArgs()[grepl("^--file=", commandArgs())])
source(file.path(dirname(normalizePath(script)), "fit_checks.R"))

cases <- read.csv(case_input)
data <- read.csv(input)
data$participant_id <- factor(data$participant_id)
data$video_id <- factor(data$video_id)
data$protocol_era <- factor(data$protocol_era)
data$source <- factor(data$source, levels = unique(cases$source))
data$cell <- factor(data$cell)

era_term <- if (nlevels(data$protocol_era) > 1) " + protocol_era" else ""
random_structure <- "(1 | participant_id) + (1 | video_id)"

formula <- paste("correct ~ cell * source", era_term, "+", random_structure)
final <- fit_checked(as.formula(formula), data, binomial, "full", output)

grid <- regrid(emmeans(final, ~ cell * source, type = "response"), transform = "response")
cells <- as.data.frame(grid)
spec <- read.csv(contrast_input)
records <- NULL
for (case_name in unique(cases$case)) {
  case_rows <- cases[cases$case == case_name, ]
  source_weights <- setNames(case_rows$weight, case_rows$source)
  for (name in unique(spec$contrast)) {
    contrast_rows <- spec[spec$contrast == name, ]
    cell_weights <- setNames(contrast_rows$weight, contrast_rows$cell)
    weights <- cell_weights[as.character(cells$cell)] *
      source_weights[as.character(cells$source)]
    weights[is.na(weights)] <- 0
    side <- contrast_rows$side[[1]]
    estimate <- contrast(grid, setNames(list(unname(weights)), name))
    summary_row <- as.data.frame(
      summary(estimate, side = side, level = 1 - alpha, infer = c(TRUE, TRUE))
    )
    records <- rbind(records, data.frame(
      scope = name,
      case = case_name,
      side = side,
      estimate_pp = 100 * summary_row$estimate,
      ci_low_pp = 100 * summary_row$asymp.LCL,
      ci_high_pp = 100 * summary_row$asymp.UCL,
      test_statistic = summary_row$z.ratio,
      raw_p_value = summary_row$p.value,
      alpha = alpha
    ))
  }
}
write.csv(records, file.path(output, "effects.csv"), row.names = FALSE)
