args <- commandArgs(trailingOnly = TRUE)
input <- args[[1]]
output <- args[[2]]
suppressPackageStartupMessages(library(lme4))
script <- sub("^--file=", "", commandArgs()[grepl("^--file=", commandArgs())])
source(file.path(dirname(normalizePath(script)), "fit_checks.R"))
data <- read.csv(input)
data$participant_id <- factor(data$participant_id)
data$video_id <- factor(data$video_id)
data$protocol_era <- factor(data$protocol_era)
data$source <- factor(data$source)
data$engagement <- factor(data$engagement, levels = c("none", "selective", "high"))
data$truth <- as.numeric(data$source != "real") - 0.5
data$aid <- as.numeric(data$cell != "unaided") - 0.5
data$selective <- as.numeric(data$engagement == "selective")
data$high <- as.numeric(data$engagement == "high")
era <- if (nlevels(data$protocol_era) > 1) " + protocol_era" else ""
random <- " + (1 | participant_id) + (1 | video_id)"
records <- list()
for (analysis in c("accuracy", "sdt")) {
  outcome <- if (analysis == "accuracy") "correct" else "said_ai"
  baseline <- if (analysis == "accuracy") "aid * source + engagement + truth:selective + truth:high" else "truth * aid + engagement + truth:selective + truth:high"
  family <- if (analysis == "accuracy") binomial else binomial(link = "probit")
  reduced_formula <- as.formula(paste(outcome, "~", baseline, era, random))
  full_formula <- as.formula(paste(outcome, "~", baseline, "+ aid:selective + aid:high + aid:truth:selective + aid:truth:high", era, random))
  full <- fit_checked(full_formula, data, family, paste0(analysis, "_interaction"), output)
  reduced <- fit_checked(reduced_formula, data, family, paste0(analysis, "_reduced"), output)
  result <- as.data.frame(anova(reduced, full, test = "Chisq"))
  records[[analysis]] <- data.frame(
    analysis = analysis,
    full_formula = paste(deparse(full_formula), collapse = " "),
    reduced_formula = paste(deparse(reduced_formula), collapse = " "),
    chi_squared = result$Chisq[[2]],
    degrees_of_freedom = result$Df[[2]],
    raw_p_value = result$`Pr(>Chisq)`[[2]],
    judgments = nrow(data), participants = nlevels(data$participant_id)
  )
}
write.csv(do.call(rbind, records), file.path(output, "interaction_tests.csv"), row.names = FALSE)
