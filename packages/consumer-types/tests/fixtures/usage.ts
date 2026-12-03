import type { AsterdocToolsConfig } from '@asterdoc/ai-tools'
import { Decimal, parse } from '@asterdoc/expr'
import { createFormatter, type FormatterOptions, formatMoney, type MoneyFormatOptions } from '@asterdoc/format'
import { getRegistry } from '@asterdoc/mastra'
import { SCHEMA_VERSION } from '@asterdoc/schemas'
import { form } from '@asterdoc/sdk'
import type { Form, FormatterOptions as SharedFormatterOptions } from '@asterdoc/types'

type IsAny<T> = 0 extends 1 & T ? true : false
const notAny = <T>(value: IsAny<T> extends true ? never : T): T => value as T

export const options: FormatterOptions = {}
export const sameOptions: SharedFormatterOptions = options
export const formatter = notAny(createFormatter(options))
export const text: string = formatMoney({ amount: 1, currency: 'USD' })
export const typed: [
  IsAny<FormatterOptions>,
  IsAny<MoneyFormatOptions>,
  IsAny<Form>,
  IsAny<AsterdocToolsConfig>,
  IsAny<ReturnType<typeof getRegistry>>,
  IsAny<typeof form>,
] = [false, false, false, false, false, false]
export const version: string = SCHEMA_VERSION
export const parsed = notAny(parse('1 + 1'))
export const decimal = notAny(Decimal)
