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
data$truth <- as.numeric(data$source != "real") - 0.5
data$aid <- as.numeric(data$cell != "unaided") - 0.5
era_term <- if (nlevels(data$protocol_era) > 1) " + protocol_era" else ""
formula <- as.formula(paste(
  "said_ai ~ truth * aid", era_term,
  "+ (1 | participant_id) + (1 | video_id)"
))
fit <- fit_checked(formula, data, binomial(link = "probit"), "decomposition", output)
parameters <- fixef(fit)
write.csv(data.frame(term = names(parameters), estimate = unname(parameters)),
          file.path(output, "parameters.csv"), row.names = FALSE)
write.csv(as.matrix(vcov(fit)), file.path(output, "covariance.csv"))
grid <- expand.grid(truth = c(-0.5, 0.5), aid = c(-0.5, 0.5),
                    protocol_era = levels(data$protocol_era))
grid$protocol_era <- factor(grid$protocol_era, levels = levels(data$protocol_era))
design <- model.matrix(delete.response(terms(fit, fixed.only = TRUE)), grid)
rows <- list()
for (truth in c(-0.5, 0.5)) {
  for (aid in c(-0.5, 0.5)) {
    selected <- grid$truth == truth & grid$aid == aid
    row <- as.data.frame(as.list(colMeans(design[selected, , drop = FALSE])), check.names = FALSE)
    row$truth <- truth
    row$aid <- aid
    rows[[length(rows) + 1]] <- row
  }
}
write.csv(do.call(rbind, rows), file.path(output, "design.csv"), row.names = FALSE)
