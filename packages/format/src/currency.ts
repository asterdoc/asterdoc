const MINOR_DIGITS: Readonly<Record<number, readonly string[]>> = {
  0: 'BIF BYR CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF'.split(' '),
  3: 'BHD IQD JOD KWD LYD OMR TND'.split(' '),
  4: 'CLF UYW'.split(' '),
}

const DIGITS_BY_CURRENCY: ReadonlyMap<string, number> = new Map(
  Object.entries(MINOR_DIGITS).flatMap(([digits, codes]) => codes.map((code) => [code, Number(digits)] as const)),
)

/**
 * The fraction digits ISO 4217 gives a currency: 2 for USD, 0 for JPY, 3 for
 * KWD. A runtime's own currency data can differ from ISO 4217, so formatting
 * and checks read this instead.
 */
export function currencyFractionDigits(currency: string): number {
  return DIGITS_BY_CURRENCY.get(currency.toUpperCase()) ?? 2
}
