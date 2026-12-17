args <- commandArgs(trailingOnly = TRUE)
input <- args[[1]]
output <- args[[2]]
alpha <- as.numeric(args[[3]])
suppressPackageStartupMessages(library(lme4))
script <- sub("^--file=", "", commandArgs()[grepl("^--file=", commandArgs())])
source(file.path(dirname(normalizePath(script)), "fit_checks.R"))

data <- read.csv(input)
data$participant_id <- factor(data$participant_id)
data$video_id <- factor(data$video_id)
data$protocol_era <- factor(data$protocol_era)
data$truth <- as.numeric(data$source != "real") - 0.5
data$aid <- as.numeric(data$cell != "unaided") - 0.5

era_term <- if (nlevels(data$protocol_era) > 1) " + protocol_era" else ""
formula <- paste(
  "said_ai ~ truth * aid",
  era_term,
  "+ (1 | participant_id) + (1 | video_id)"
)

fit <- fit_checked(as.formula(formula), data, binomial(link = "probit"), "sdt", output)

coefficients <- summary(fit)$coefficients
terms <- c("truth", "aid", "truth:aid")
z <- qnorm(1 - alpha / 2)
rows <- coefficients[terms, , drop = FALSE]
result <- data.frame(
  term = terms,
  estimate = rows[, "Estimate"],
  standard_error = rows[, "Std. Error"],
  ci_low = rows[, "Estimate"] - z * rows[, "Std. Error"],
  ci_high = rows[, "Estimate"] + z * rows[, "Std. Error"],
  test_statistic = rows[, "z value"],
  raw_p_value = rows[, "Pr(>|z|)"],
  alpha = alpha
)
write.csv(result, file.path(output, "sdt_effects.csv"), row.names = FALSE)
