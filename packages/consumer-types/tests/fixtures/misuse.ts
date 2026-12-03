import { parse } from '@asterdoc/expr'
import { createFormatter, formatMoney, type MoneyFormatOptions } from '@asterdoc/format'
import { form } from '@asterdoc/sdk'

createFormatter(5)
formatMoney('1 USD')
parse(5)
form(5)
export const options: MoneyFormatOptions = 'bad'
