fit_checked <- function(formula, data, family, name, output) {
  attempts <- list(
    list(optimizer = "bobyqa", options = list(maxfun = 200000), tolerance = 1e-7, refined = FALSE),
    list(optimizer = "nloptwrap", options = list(maxeval = 200000), tolerance = 1e-7, refined = FALSE),
    list(optimizer = "bobyqa", options = list(maxfun = 1000000, rhoend = 1e-9), tolerance = 1e-10, refined = TRUE)
  )
  last_problem <- ""
  for (attempt in attempts) {
    settings <- paste(names(attempt$options), unlist(attempt$options), sep = "=", collapse = ";")
    fit_warnings <- character(0)
    fit <- tryCatch(withCallingHandlers(
      glmer(
        formula, data = data, family = family,
        control = glmerControl(
          optimizer = attempt$optimizer,
          optCtrl = attempt$options,
          tolPwrss = attempt$tolerance,
          check.conv.singular = "ignore"
        )
      ),
      warning = function(w) {
        fit_warnings <<- c(fit_warnings, conditionMessage(w))
        invokeRestart("muffleWarning")
      }
    ), error = function(e) e)
    if (inherits(fit, "error")) {
      last_problem <- conditionMessage(fit)
      record <- data.frame(
        model = name, formula = paste(deparse(formula), collapse = " "),
        optimizer = attempt$optimizer, precision_refined = attempt$refined,
        tol_pwrss = attempt$tolerance, optimizer_options = settings,
        converged = FALSE, singular = NA,
        rank_deficient = NA, dropped_fixed_columns = "", usable = FALSE, observations = nrow(data),
        warning = paste(fit_warnings, collapse = " | "), problem = last_problem
      )
    } else {
      messages <- fit@optinfo$conv$lme4$messages
      converged <- is.null(messages) && all(fit@optinfo$conv$opt == 0)
      finite <- all(is.finite(fixef(fit))) && all(is.finite(as.matrix(vcov(fit))))
      dropped <- attr(getME(fit, "X"), "col.dropped")
      last_problem <- if (is.null(messages)) "" else paste(messages, collapse = " | ")
      record <- data.frame(
        model = name, formula = paste(deparse(formula), collapse = " "),
        optimizer = attempt$optimizer, precision_refined = attempt$refined,
        tol_pwrss = attempt$tolerance, optimizer_options = settings,
        converged = converged,
        singular = isSingular(fit, tol = 1e-4),
        rank_deficient = !is.null(dropped),
        dropped_fixed_columns = paste(names(dropped), collapse = " | "),
        usable = converged && finite,
        observations = nrow(data), warning = paste(fit_warnings, collapse = " | "),
        problem = last_problem
      )
    }
    path <- file.path(output, "diagnostics.csv")
    write.table(record, path, sep = ",", row.names = FALSE,
                col.names = !file.exists(path), append = file.exists(path))
    if (!inherits(fit, "error") && record$usable) return(fit)
  }
  stop(paste("No usable fit for", name, last_problem))
}
