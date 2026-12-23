import { describe, expect, it } from 'vitest'
import {
  check,
  createContext,
  createTypeEnv,
  evaluateExpression,
  extractReferences,
  parseOrThrow,
  staticPath,
  T,
  Values,
} from '../src/index'

const env = createTypeEnv({
  'forms.rental-app.fields.rows': T.array(T.object),
  'forms.rental-app.fields.rows.amount': T.number,
  'forms.rental-app.fields.pets': T.boolean,
})
const context = createContext({
  forms: { 'rental-app': { fields: { rows: [{ amount: 1 }, { amount: 5 }], pets: true } } },
})
const run = (source: string) => {
  const result = evaluateExpression(source, context)
  return result.success ? result.value : result.code
}

describe('a member written as a text key', () => {
  it.each([
    ['sum(forms["rental-app"].fields.rows.amount)', Values.num('6')],
    ['count(forms["rental-app"].fields.rows)', Values.num('2')],
    ['count(forms["rental-app"].fields.rows, forms["rental-app"].fields.rows.amount > 1)', Values.num('1')],
    ['forms["rental-app"].fields.pets', Values.boolean(true)],
  ])('is checked and evaluated as the dotted path: %s', (source, value) => {
    expect(check(source, env).diagnostics).toEqual([])
    expect(run(source)).toEqual(value)
  })

  it('has the type and the errors of the dotted path', () => {
    expect(check('forms["rental-app"].fields.pets', env).type).toEqual(T.boolean)
    expect(check('forms["rental-app"].fields.pets == "yes"', env).diagnostics).toHaveLength(1)
    expect(check('forms["rental-app"].fields.petz', env).diagnostics).toEqual([
      expect.objectContaining({
        code: 'unknown-identifier',
        message: 'Unknown reference: forms.rental-app.fields.petz',
      }),
    ])
  })

  it('is part of the reference an expression reads', () => {
    const { paths, fullyStatic } = extractReferences(
      parseOrThrow('sum(forms["rental-app"].fields.rows.amount) > 1 and forms["rental-app"].fields.pets'),
    )
    expect(paths).toEqual(['forms.rental-app.fields.pets', 'forms.rental-app.fields.rows.amount'])
    expect(fullyStatic).toBe(true)
  })

  it.each([
    ['forms["rental-app"].fields["pets"]', ['forms.rental-app.fields.pets'], true],
    ['fields["rent"] > 1', ['fields.rent'], true],
    ['x["a.b"]', ['x'], true],
    ['x.rows[0]', ['x.rows'], true],
    ['x[fields["name"]]', ['fields.name', 'x'], false],
  ])('is read whole when the key ends the path, and only then: %s', (source, paths, fullyStatic) => {
    expect(extractReferences(parseOrThrow(source))).toEqual({ paths, fullyStatic })
  })

  it.each(['x["a.b"]', 'x["a.b"].c', 'x[""]', 'x["a"]["b.c"]'])('has no path when the key is not one: %s', (source) => {
    expect(staticPath(parseOrThrow(source))).toBeNull()
  })

  it('never reads a key with a dot as the path it spells', () => {
    const dotted = createContext({ x: { a: { b: 1 }, 'a.b': 2 } })
    expect(evaluateExpression('x["a.b"]', dotted)).toEqual({ success: true, value: Values.num('2') })
    expect(evaluateExpression('x["a.c"]', dotted)).toEqual({ success: true, value: Values.null })
  })

  it('reads only what the value holds itself', () => {
    expect(run('forms["constructor"]')).toEqual(Values.null)
    expect(run('forms["toString"].fields.pets')).toEqual(Values.null)
  })

  it('does not index a list', () => {
    const list = createTypeEnv({ rows: T.array(T.object), 'rows.amount': T.number })
    expect(check('rows["amount"]', list).diagnostics).toEqual([
      expect.objectContaining({ code: 'type-mismatch', message: 'Array index must be a number' }),
    ])
  })
})
