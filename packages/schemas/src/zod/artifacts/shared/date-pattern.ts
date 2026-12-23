const SEP = '[/., -]'
const YEAR_FIXED = `(?:YYYY|YY)(?=${SEP}|$|MM(?!M)|DD(?!D))`
const MONTH_FIXED = `MM(?=${SEP}|$|YYYY(?!Y)|YY(?!Y)|DD(?!D))`
const DAY_FIXED = `DD(?=${SEP}|$|YYYY(?!Y)|YY(?!Y)|MM(?!M))`
const FIXED = `(?:${YEAR_FIXED}|${MONTH_FIXED}|${DAY_FIXED})`
const VARIABLE = `(?:MMMM|MMM|M|D)(?=${SEP}|$)`
const TOKEN = `(?:${FIXED}|${VARIABLE})`

/**
 * Strict grammar for `format.date.pattern`: one to three unique date component
 * tokens (`YYYY`, `YY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `D`) separated by
 * `/`, `.`, `,`, `-`, or space; adjacent tokens without a separator must both
 * be fixed-width (`YYYY`, `YY`, `MM`, `DD`).
 */
export const DATE_PATTERN_REGEX = new RegExp(
  `^(?!.*Y[^Y]+Y)(?!.*M[^M]+M)(?!.*D[^D]+D)${TOKEN}(?:${SEP}+${TOKEN}|${FIXED})*$`,
)

/** The rule an invalid `format.date.pattern` breaks, stated once so every error reads the same. */
export const DATE_PATTERN_RULE =
  'Date pattern must use tokens YYYY, YY, MMMM, MMM, MM, M, DD, D with literal separators (/, -, ., comma, space), at most one year, month and day token, and a separator around variable-width tokens'
