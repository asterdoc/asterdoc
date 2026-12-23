import { choiceDrawing, namedChoice, takesOnlyOptions, type ButtonChoice } from './acroform'
import { PdfFieldFillError } from './field-appearance'

const LISTED_OPTIONS = 20

const quoted = (value: string) => JSON.stringify(value)

function refuse(field: string, value: string, options: readonly string[]): never {
  const listed = options.slice(0, LISTED_OPTIONS).map(quoted).join(', ')
  const more = options.length > LISTED_OPTIONS ? ` and ${options.length - LISTED_OPTIONS} more` : ''
  const known = `The values it can hold are ${listed}${more}.`
  throw new PdfFieldFillError(
    field,
    'unknown-option',
    { options },
    `the PDF field cannot hold the value ${quoted(value)}. ${known}`,
    `the PDF field cannot hold the value. ${known}`,
  )
}

export function selectedState(field: string, choices: readonly ButtonChoice[], value: unknown): string | undefined {
  if (typeof value === 'boolean' && choices.length === 1) return value ? choices[0]!.state : undefined
  const text = String(value)
  const choice = namedChoice(choices, text)
  if (choice) return choice.state
  if (text === '' || text === 'Off') return undefined
  return refuse(
    field,
    text,
    choices.flatMap(({ value: state, label }) =>
      label !== state && namedChoice(choices, label)?.value === state ? [state, label] : [state],
    ),
  )
}

export function assertSelectable(
  field: string,
  flags: number,
  options: ReadonlyArray<{ value: string; display: string }>,
  value: unknown,
): void {
  if (!takesOnlyOptions(flags, options)) return
  const values = options.map((option) => option.value)
  const unknown = choiceDrawing(flags, options, value).selected.find((item) => item !== '' && !values.includes(item))
  if (unknown !== undefined) refuse(field, unknown, values)
}
