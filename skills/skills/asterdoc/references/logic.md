---
name: logic
description: The Asterdoc expression language. Where expressions go and what each site reads, grammar and precedence, every builtin function, list aggregates, row references, typing rules, missing and failed values, the as-of clock, limits, defs, rules and their paths, test cases, and the @asterdoc/expr API.
metadata:
  tags: logic, expressions, condexpr, defs, rules, paths, tests, check digits, functions, aggregates, lists, dates, clock, expr
---

# Logic

**Contents:** [Sites](#where-expressions-go) · [Grammar](#grammar) · [Types](#types) · [Functions](#functions) · [List aggregates](#list-aggregates) · [Row references](#row-references-item-parent) · [Missing and failed values](#missing-and-failed-values) · [Dates and the clock](#dates-and-the-clock) · [Defs](#defs) · [Rules](#rules) · [Test cases](#test-cases) · [Limits](#limits) · [Patterns](#patterns) · [SDK](#sdk) · [@asterdoc/expr](#the-asterdocexpr-api)

One expression language drives every artifact: conditions, defs, rules, bundle `include`, party payment amounts, and the `{{ }}` markers in templates. `asterdoc validate` (or `validate()` in code) type-checks every expression in an artifact and exits 0 only when every reference resolves and every type fits.

## Where expressions go

| Site | Property | Result must be | Reads |
|------|----------|----------------|-------|
| Field | `required`, `visible` | boolean | `fields.<id>`, defs by key, `parties.<role>`, party functions |
| Field inside a list item | `required`, `visible` | boolean | the same, plus `item` and `parent` ([Row references](#row-references-item-parent)) |
| Annex | `required`, `visible` | boolean | same as a field |
| Party role | `required` | boolean | same as a field |
| Party role | `payment.amount.value.amount` / `.currency` | number / string | same as a field ([parties.md § Payment](./parties.md#payment)) |
| Def (form) | `value` | the def's declared `type` | `fields.<id>`, other defs by key, `parties.<role>` |
| Rule | `expr` | boolean | everything a def reads, plus field ids as bare names |
| Bundle item | `include` | boolean | `forms.<key>.fields.<id>`, `forms.<key>.<defKey>`, `bundles.<key>.forms.<key>.fields.<id>`, bundle defs ([artifacts.md § Include conditions](./artifacts.md#include-conditions)) |
| Def (bundle) | `value` | the def's declared `type` | same as bundle `include` |
| Template | `{{ … }}` | a value to print, or boolean in a condition | what field conditions read, `items.<id>` in a checklist, `item`/`parent` in a loop ([templates.md](./templates.md)) |

A condition (CondExpr) is `true`, `false`, or an expression string.

Reference rules:

- Read a field as `fields.<id>`, and a nested value by path: `fields.home.country`, `fields.rent.amount`. Rules also accept a bare field id; write `fields.<id>` in every site so one form reads the same everywhere.
- Read a def by its bare key: `isAdult`. `defs.isAdult` is an unknown reference.
- `parties.<role>` is one party, or a list when the role's `max` is above 1: `count(parties.tenant) > 1`, `parties.tenant[0].name`.

## Grammar

### Literals

| Literal | Examples |
|---------|----------|
| Number | `42`, `0.075` (exact decimal) |
| String | `'employed'`, `"it's"`, `'it\'s'` |
| Boolean | `true`, `false` |
| Null | `null` |
| Array | `['CA', 'NY']`, `[]` |

### Operators

Tightest binding first. All binary operators are left-associative.

| Precedence | Operators | Notes |
|------------|-----------|-------|
| 1 | `x.y`, `x[0]`, `x['key']`, `f(…)` | Member access is null-safe. Brackets index arrays or read a key that is not an identifier (`items['signed-contract']`). |
| 2 | `not x`, `!x`, `-x` | `!` is an alias for `not`. |
| 3 | `*`, `/`, `%` | Numbers only. |
| 4 | `+`, `-` | `+` adds numbers, or concatenates when either side is a string (`'Hi ' + fields.name`). |
| 5 | `in`, `not in` | Membership in an array, or substring in a string. |
| 6 | `<`, `<=`, `>`, `>=` | Numbers, strings, or two values of the same temporal type. |
| 7 | `==`, `!=` | Any values. |
| 8 | `and` | Short-circuits. |
| 9 | `or` | Short-circuits. |
| 10 | `cond ? a : b` | Loosest. |

Unary operators bind tighter than comparison. `not fields.a == 1` means `(not fields.a) == 1`. Write `fields.a != 1` or `not (fields.a == 1)`; `validate` reports the first form unless the other side is a boolean.

### Rejected forms

| Written | Error | Write instead |
|---------|-------|---------------|
| `a && b` | `Use 'and'; '&&' is not supported.` | `a and b` |
| `a \|\| b` | `Use 'or' for logic and '+' to concatenate strings; '\|\|' is not supported.` | `a or b` |
| `a = 1` | `Use '==' for equality; '=' (assignment) is not allowed.` | `a == 1` |
| `indexOf(…)`, `age()`, any unlisted name | `Unknown function: <name>` | a function from [Functions](#functions) |
| `fields.status == 'actve'` | `'actve' is not an option of fields.status; its options are …` | an option value |
| `fields.age == '18'` | `fields.age is number and '18' is string, so they are never equal` | `fields.age == 18` |
| `partyCount('tenannt')` | `partyCount: the artifact has no party role "tenannt"; the roles are …` | a declared role |
| `fields.a / 0` | `Division by zero` | a divisor that can have a value |

Work over list rows with the [list aggregates](#list-aggregates) and their filters; there are no lambdas, `map`, `filter`, or `reduce`. The words `and or not in true false null` are reserved and never read as names.

## Types

Each field type has one expression type. Operators and functions check against it.

| Field type | Expression type | Read it as |
|------------|-----------------|------------|
| `text`, `email`, `uuid`, `uri` | string | `fields.name` |
| `number`, `percentage`, `rating` | number | `fields.qty` |
| `boolean` | boolean | `fields.hasPets` |
| `date`, `datetime`, `time` | date, datetime, time | `fields.startDate` |
| `duration` | duration (ISO 8601, `P1Y2M`) | `addDuration(fields.start, fields.term)` |
| `money` | money | `fields.rent.amount` (number), `fields.rent.currency` (string) |
| `enum` | string (number when every option value is a number) | `fields.status == 'employed'` |
| `multiselect` | array of option values | `'email' in fields.channels` |
| `fieldset` | object | `fields.applicant.email` |
| `list` | array of rows | `count(fields.items)`, `fields.items[0].qty` |
| `address`, `phone`, `coordinate`, `bbox`, `person`, `organization`, `identification` | object | `fields.home.country`, `fields.employer.legalName`, `fields.id.expiryDate`. An address's `line2`, `region` and `postalCode` may be absent |

Member names follow the value shapes in [fields.md](./fields.md).

### Conditions are boolean

A gate (`required`, `visible`, `include`, rule `expr`, aggregate filter) must type-check as boolean. `"visible": "fields.nickname"` on a text field fails with `A gate must be boolean, got string`. Write the test you mean:

```text
isNotEmpty(fields.nickname)
fields.nickname != null
fields.qty > 0
```

`and`, `or`, `not`, and the ternary test read their operands by truthiness: `null`, `false`, `0`, `''`, and `[]` are false; everything else is true. The gate's final result must still be boolean.

### Money

Arithmetic and ordering work on numbers, so read `.amount`:

| Written | Result |
|---------|--------|
| `fields.deposit <= fields.rent * 2` | `Operator '*' requires numbers, got money and number` |
| `fields.deposit.amount <= fields.rent.amount * 2` | valid |
| `fields.price + fields.tax` | `Cannot add money and money` |
| `fields.price.amount + fields.tax.amount` | valid |

`sum`, `avg`, `min`, and `max` over a list accept money directly and keep its currency. `==` compares whole values, so `fields.a == fields.b` on money compares amount and currency.

### Dates, datetimes, times

- Compare two values of the same temporal type: `fields.endDate > fields.startDate`, `fields.startDate <= today()`, `fields.signedAt < now()`.
- A string literal is not a date. `fields.startDate > '2020-01-01'` fails with `Cannot compare date and string`. Pass the literal to a date function, which validates it: `dateDiff('2020-01-01', fields.startDate) > 0`.
- Date values are `YYYY-MM-DD`. Datetime values need `Z` or a `±HH:MM` offset. Times are `HH:MM:SS` with optional fractional seconds.

### Numbers

Numbers are exact decimals: `0.1 + 0.2 == 0.3` is true. Division keeps up to 20 fractional places. Division by zero fails the expression ([Missing and failed values](#missing-and-failed-values)).

## Functions

The complete builtin set (`DEFAULT_SIGNATURES` in `@asterdoc/expr`). Any other name is `Unknown function`.

### String and value functions

| Function | Returns | Behavior |
|----------|---------|----------|
| `contains(haystack, needle)` | boolean | Substring in a string, or element in an array. `false` when `haystack` is `null`. |
| `startsWith(value, prefix)` | boolean | |
| `endsWith(value, suffix)` | boolean | |
| `trim(value)` | string | |
| `lower(value)` | string | |
| `upper(value)` | string | |
| `matches(value, pattern)` | boolean | Regex test over a bounded subset: literals, classes `[A-Z]`, anchors `^ $`, `.`, escapes such as `\d`, written `\\d` in the expression (`'^\\d\\d$'`); one backslash is a syntax error. `[0-9]` needs no backslash. A fixed count is fine: `'^[0-9]{3}-[0-9]{2}$'`. Other repetition `+ * ? {2,5}`, a count after a group, alternation `\|`, groups starting `(?`, and backreferences are refused, and `validate` reports them. Pattern at most 512 chars with its counts added up, input at most 10,000. |
| `isEmpty(value)` | boolean | `true` for `null`, `''`, or `[]`. |
| `isNotEmpty(value)` | boolean | The negation of `isEmpty`. |
| `length(value)` | number | UTF-16 code units of a string, or elements of an array (list rows, multiselect choices). `0` for `null`. |
| `substring(value, start, end?)` | string | JavaScript `substring`: `end` exclusive, defaults to the end; indexes clamped to the string; a `start` after `end` swaps them. `substring(s, 0, length(s))` is `s`. |
| `charAt(value, index)` | string | The code unit at `index`; `''` out of range. |
| `split(value, separator)` | array of strings | Keeps empty pieces. `''` splits into code units. |
| `checkDigit(value, algorithm)` | boolean | Validates the whole string, check characters included. See [Check digits](#check-digits). |
| `weightedMod(value, weights, modulus)` | number | Sum of each digit times its weight, modulo `modulus`. See [Check digits](#check-digits). |
| `coalesce(a, b, …)` | common type of the arguments | The first argument that is not `null`, left to right. |

`startsWith`, `endsWith`, `trim`, `lower`, `upper`, `matches`, `substring`, `charAt`, `split`, `checkDigit`, and `weightedMod` need a string. With an unanswered field they make the expression missing, not failed.

Indexes of `substring` and `charAt` count UTF-16 code units and must be whole numbers. They can split a surrogate pair (half an emoji).

### Check digits

`checkDigit(value, algorithm)` takes `algorithm` as one of these literals. Any other name is a `validate` type error, and fails the fill. A character outside the algorithm's set is `false`; nothing is stripped or folded, and the value needs at least one character besides its check characters.

| Algorithm | Allowed characters |
|-----------|--------------------|
| `'luhn'` | digits |
| `'verhoeff'` | digits |
| `'damm'` | digits |
| `'mod11-2'` | ISO 7064 MOD 11-2: digits, `X` (ten) only as the last character |
| `'mod97-10'` | ISO 7064 MOD 97-10: digits and `A`-`Z` (`A` = 10 … `Z` = 35); the last two characters must be digits. Lowercase is `false`; call `upper()` first. LEIs pass as written. |

`checkDigit` does no rearrangement. IBAN check digits (not the country's length or format): `checkDigit(substring(x, 4) + substring(x, 0, 4), 'mod97-10')`.

`weightedMod(value, weights, modulus)` multiplies each digit by a weight, from the leftmost digit, repeating `weights` when shorter than the value, and returns the sum modulo `modulus` (never negative). It is `null` when `value` is empty or has any non-digit, so `== 0` is then `false`; arithmetic on `null` is an expression error and `!= 0` is `true`, so test the digits first (`matches`, `length`) or use `coalesce`. Weights and `modulus` are whole numbers; it fails with no weights or a modulus below 1. ABA routing number: `length(x) == 9 and weightedMod(x, [3, 7, 1], 10) == 0`.

### Number functions

| Function | Returns | Behavior |
|----------|---------|----------|
| `round(value, digits?)` | number | Half away from zero. `digits` defaults to `0` and must be a whole number from `0` to `1000`. `round(2.345, 2)` is `2.35`. |
| `floor(value)` | number | |
| `ceil(value)` | number | |
| `abs(value)` | number | |
| `min(a, b, …)` | number | Smallest argument, skipping `null`. `null` when every argument is `null`. |
| `max(a, b, …)` | number | Largest argument, skipping `null`. |

Given a path into a list, `min` and `max` aggregate instead ([List aggregates](#list-aggregates)).

### Date functions

| Function | Returns | Behavior |
|----------|---------|----------|
| `today()` | date | The as-of date ([Dates and the clock](#dates-and-the-clock)). |
| `now()` | datetime | The as-of instant. |
| `yearsBetween(from, to)` | number | Whole calendar years from `from` to `to`. Age: `yearsBetween(fields.birthDate, today())`. |
| `dateDiff(from, to, unit?)` | number | `to - from` in `'days'` (default), `'months'`, or `'years'`. Days truncate toward zero; months and years floor, so backward spans round away from zero. `validate` reports any other unit. |
| `addDays(date, days)` | date | `days` may be negative. |
| `addDuration(date, duration)` | date | Date components only (`P1Y2M3W4D`). Month and year steps clamp to the last valid day: `addDuration('2026-01-31', 'P1M')` is `2026-02-28`. |

### Party and witness functions

| Function | Returns | Behavior |
|----------|---------|----------|
| `partyCount(role)` | number | Parties filled in the role. |
| `partyType(role)` | string | `'person'` or `'organization'`. `''` when the role has no party. |
| `signedCount(role)` | number | Parties in the role that have signed: each signatory of the party has a captured signature. |
| `allSigned(role)` | boolean | `false` when the role has no party. |
| `anySigned(role)` | boolean | |
| `witnessCount()` | number | |
| `allWitnessesSigned()` | boolean | `false` when there are no witnesses. |
| `anyWitnessSigned()` | boolean | |

`role` is the role key as a string literal: `partyCount('tenant') > 1`.

The signing functions read the instance's signing records: a party has signed once its `signature` capture exists (initials alone do not count), and a witness once it has an attestation. Before signing they are `0` or `false`, so a rule over them blocks `prepareForSigning()` unless its `severity` is `"warning"`.

The aggregates `sum`, `count`, `avg`, `min`, `max`, `any` and `all` complete the set ([List aggregates](#list-aggregates)).

## List aggregates

Seven functions compute one value from the rows of a `list` field. Each takes a path into the list and an optional boolean filter over the same rows.

| Function | Values | No rows |
|----------|--------|---------|
| `sum(path, filter?)` | number, percentage, money | `0` |
| `count(path, filter?)` | any row | `0` |
| `avg(path, filter?)` | number, percentage, money | `null` |
| `min(path, filter?)` / `max(path, filter?)` | number, percentage, money, date, datetime, time | `null` |
| `any(path, filter?)` | boolean | `false` |
| `all(path, filter?)` | boolean | `true` |

```json schema=form
{
  "fields": {
    "currency": { "type": "text", "default": "USD" },
    "lineItems": {
      "type": "list",
      "item": {
        "type": "fieldset",
        "fields": {
          "kind": { "type": "enum", "enum": [{ "value": "goods" }, { "value": "other" }] },
          "qty": { "type": "number" },
          "amount": { "type": "money" },
          "taxable": { "type": "boolean" }
        }
      }
    }
  },
  "defs": {
    "subtotal": { "type": "money", "value": { "amount": "sum(fields.lineItems.amount.amount)", "currency": "fields.currency" } },
    "taxableTotal": { "type": "number", "value": "sum(fields.lineItems.amount.amount, fields.lineItems.taxable)" },
    "hasOther": { "type": "boolean", "value": "count(fields.lineItems, fields.lineItems.kind == 'other') > 0" }
  },
  "rules": {
    "positiveQty": { "expr": "count(fields.lineItems, fields.lineItems.qty <= 0) == 0", "message": "Every line needs a positive quantity" }
  }
}
```

- `fields.lineItems.amount` reads every row's `amount`. `fields.lineItems` alone is the rows (for `count`).
- In the filter, `fields.lineItems.taxable` is the current row's value. A filter must test the same list.
- A money total is `sum(fields.lineItems.amount)`: money, or the number `0` for an empty list. `sum(fields.lineItems.amount).amount` and `sum(fields.lineItems.amount.amount)` are the plain number, `0` for an empty list.
- Nested lists flatten: `sum(fields.orders.parts.cost)` totals every part of every order. A filter may test either level.
- Inside a list item, `sum(item.parts.cost)` aggregates the current row's own nested list.
- Hidden rows (the list, a field above it, or the row itself not visible) never count. A row whose `visible` condition reads a missing input is hidden, as it is in the form state. `sum`, `avg`, `min`, and `max` skip `null` values. `count` still counts the row.
- Money keeps its currency. Mixed currencies fail the expression, naming the currencies.
- A list path outside an aggregate (`fields.lineItems.qty > 0`) fails validation. Index one row with brackets: `fields.lineItems[0].qty`.
- Compute a total of rows as a `sum` def, so it always agrees with its rows.

## Row references (`item`, `parent`)

Inside a list item, `item` is the current row. In a list nested in a list item, `parent` is the enclosing row. Use them for per-row conditions:

```json schema=form
{
  "fields": {
    "lines": {
      "type": "list",
      "item": {
        "type": "fieldset",
        "fields": {
          "kind": { "type": "enum", "enum": [{ "value": "travel" }, { "value": "other" }] },
          "explanation": { "type": "text", "visible": "item.kind == 'other'", "required": "item.kind == 'other'" },
          "parts": {
            "type": "list",
            "item": {
              "type": "fieldset",
              "fields": {
                "cost": { "type": "number" },
                "note": { "type": "text", "required": "parent.kind == 'other' and item.cost > 100" }
              }
            }
          }
        }
      }
    }
  }
}
```

- A scalar item (a list of `number`) is `item` itself: `"required": "item > 0"`. Composite items keep their parts: `item.amount.amount`.
- Only conditions inside a list item see rows. Defs, rules, annexes, parties, and the list field's own `visible`/`required` do not. `item` there fails validation, and so does `parent` outside a nested list.
- `item` and `parent` are reserved: a def with either name fails validation. So are `fields` and `parties` ([Defs](#defs)).

## Missing and failed values

A reference to a field with no answer reads as `null`. Member access through `null` is `null`. From there:

| Expression over a missing value | Result |
|---------------------------------|--------|
| `fields.x == null` | `true` |
| `fields.x != 'a'` | `true`, so a gate like `fields.status != 'employed'` holds before the field is answered |
| `fields.x > 1`, `fields.x < 1` | `false` |
| `isEmpty(fields.x)`, `coalesce(fields.x, 0)`, `length(fields.x)` | handle `null` themselves |
| `fields.x * 2`, `upper(fields.x)`, a def over it | **missing** |

A **missing** result is not an error. It means the expression cannot be computed yet:

- A def is `null` while an input it reads is unanswered or another def is missing. Defs need no `x == null ? null : …` guards.
- A condition over a missing value is false: the field waits on its inputs.
- A rule over a missing value is not met and fails with its own `message`.

A result **fails** when the operation that errors did not read a missing value: a type mismatch, division by zero, a mixed-currency sum, a `matches` pattern outside the subset. A missing value elsewhere does not hide the failure: `(fields.total - coalesce(fields.discount, 0)) / fields.count` with no discount and a count of `0` fails with division by zero. Then:

- A failed def reads as missing, and `getFillState().issues` has an entry with path `["defs", "<key>"]`. The rest of the form still evaluates, and completion is blocked.
- A failed condition uses the property's default and adds an issue.
- A failed rule fails with `Rule expression error: <error>`.
- When the expression reads a sensitive value (a `sensitive` field, an identification field, a party or organization `taxId` or `entityId`, or a def computed from one), the error text is dropped: the rule fails with `Rule expression error`, a condition's issue reads `Failed to resolve form expression`, a def's issue names the def only, and bundle include conditions, party payment expressions and template placeholders fail without the error text too. Counting rows (`count(fields.owners)`) does not count as reading a sensitive value.

Form `fill()` and `update()` reject `NaN` and `Infinity` before expressions run. A low-level `evaluateExpression()` context containing either value returns a `type-error` when an expression reads its root.

## Dates and the clock

`today()` and `now()` read the instance's retained clock, never the wall clock during evaluation. `fill()` captures the current instant once, and the instance keeps it through `update()` and `toJSON()`. Pass `asOf` to fix it for reproducible results and tests:

```typescript
import { a } from "@asterdoc/sdk";

const form = await a.form.load({
  $schema: "https://schema.asterdoc.com/2026-12-22.json",
  name: "age-check",
  kind: "form",
  fields: { birthDate: { type: "date" } },
  defs: { age: { type: "number", value: "yearsBetween(fields.birthDate, today())" } },
});

let draft = form.fill({ fields: { birthDate: "2000-06-15" } }, { context: { asOf: "2026-01-01T09:00:00Z" } });
draft.getLogicValue("age"); // 25

draft = draft.update({ fields: { birthDate: "1990-06-15" } });
draft.getLogicValue("age"); // 35, same clock
```

- `asOf` is an ISO instant with `Z` or an offset. `"2026-01-01"` alone throws `Invalid context.asOf`.
- `today()` is the UTC calendar date of that instant: `2026-01-01T02:00:00+05:00` gives `2025-12-31`.
- A bundle has one clock, captured by `prepare()`. Bundle include conditions and bundle defs read it, not the clocks of its members.

## Defs

`defs` holds typed computed values, on forms and bundles. Each def has a key (`^[a-z][a-zA-Z0-9_]*$`), a `type`, a `value`, and optional `label` and `description`. The keys `fields`, `parties`, `item`, and `parent` are reserved and fail validation. Defs may reference each other in any key order. A cycle fails validation (`Circular dependency detected`).

For a scalar type, `value` is one expression string, checked against the declared type (`Expected expression type number, got boolean`):

| `type` | `value` evaluates to |
|--------|----------------------|
| `boolean` | boolean |
| `string` | string |
| `number`, `integer`, `percentage`, `rating` | number |
| `date`, `datetime`, `time`, `duration` | that temporal type |

For a compound type, `value` is an object with one expression per component:

| `type` | Components (required first) |
|--------|-----------------------------|
| `money` | `amount`, `currency` |
| `address` | `line1`, `locality`, `country`; `line2`, `region`, `postalCode` |
| `phone` | `number`; `type`, `extension` |
| `coordinate` | `lat`, `lon` |
| `bbox` | `southWest`, `northEast`, each with `lat` and `lon` |
| `person` | `name`; `title`, `firstName`, `middleName`, `lastName`, `suffix` |
| `organization` | `name`; `legalName`, `domicile`, `entityType`, `entityId`, `taxId` |
| `identification` | `type`, `number`; `issuer`, `issueDate`, `expiryDate` |

A compound def exposes its components: `total.amount`, `mailing.country`.

```json schema=form
{
  "fields": {
    "salary": { "type": "money" },
    "bonus": { "type": "money" },
    "monthlyDebt": { "type": "number" },
    "loanAmount": { "type": "number" },
    "applicantName": { "type": "text" }
  },
  "defs": {
    "totalIncome": {
      "type": "money",
      "value": { "amount": "fields.salary.amount + coalesce(fields.bonus.amount, 0)", "currency": "fields.salary.currency" }
    },
    "debtRatio": { "type": "percentage", "value": "round(fields.monthlyDebt / (totalIncome.amount / 12) * 100, 1)" },
    "isHighValue": { "type": "boolean", "value": "fields.loanAmount > 500000", "label": "High value loan" },
    "greeting": { "type": "string", "value": "'Dear ' + fields.applicantName" }
  }
}
```

## Rules

`rules` holds form-level checks, on forms only. Each rule key matches `^[a-z][a-zA-Z0-9_]*$`.

| Property | Required | Description |
|----------|----------|-------------|
| `expr` | yes | Boolean expression. The rule passes when it is `true`. |
| `message` | yes | Shown when the rule fails. 1-500 chars. |
| `severity` | no | `"error"` (default) blocks validity. `"warning"` is advisory. |
| `paths` | no | 1-50 field paths the failure attaches to, such as `fields.ssn`. Each must name a field. Without it the failure is form level; paths are never inferred from `expr`. |

```json schema=form
{
  "fields": {
    "startDate": { "type": "date" },
    "endDate": { "type": "date" },
    "monthlyRent": { "type": "money" },
    "securityDeposit": { "type": "money" },
    "employmentStatus": { "type": "enum", "enum": [{ "value": "employed" }, { "value": "other" }] },
    "employerName": { "type": "text" }
  },
  "rules": {
    "endAfterStart": { "expr": "fields.endDate > fields.startDate", "message": "End date must be after start date" },
    "depositLimit": {
      "expr": "fields.securityDeposit.amount <= fields.monthlyRent.amount * 2",
      "message": "Deposit exceeds twice the monthly rent",
      "severity": "warning"
    },
    "employerGiven": {
      "expr": "fields.employmentStatus != 'employed' or isNotEmpty(fields.employerName)",
      "message": "Employer name is required when employed",
      "paths": ["fields.employerName"]
    }
  }
}
```

A rule over an unanswered field fails with its message until the field is filled ([Missing and failed values](#missing-and-failed-values)).

A rule has no `filledBy`. On a form that states who gives each item ([parties.md § Who gives each item](./parties.md#who-gives-each-item)), a fill for named roles reads the fields and parties of each rule from its expression, also through defs:

| The rule reads | In a fill for named roles |
|----------------|---------------------------|
| Only items of fill roles, or items with `filledBy: null` | Checked |
| Items of fill roles and of given roles | Checked |
| An item of a role that is neither a fill role nor a given role | Not checked |
| Only items of given roles | Not checked: the fill cannot correct them |

With no roles named, every rule is checked. `validate().rules.notChecked` (and `getFillState().rules.notChecked`) lists the rules a fill did not check: `{ ruleId, reason: "outside" | "given", roles }`. So a rule that reads the items of two roles runs only in a fill that has both. For a check in a fill for one role alone, write a rule that reads only that role's items.

The rule id is the stable code of its failure: match on `ruleId`, not on `message`. A failed rule in `validate().rules.errors` (and `getFillState().rules`) reads:

```typescript
{
  ruleId: "ssnNot000",
  passed: false,
  message: "SSN cannot start with 000",
  severity: "error",
  paths: ["fields.ssn"],
  explanation: { values: [{ path: "fields.ssn", value: "[redacted] (string, length 9)" }] },
}
```

`explanation.values` lists each value the expression read, as printed: JSON for a present value, `null` for a missing one, at most ten list elements. A [sensitive](./fields.md#sensitive-values) value prints as its kind and length. `validate({ explain: { raw: true } })` prints it raw; never pass that where the output is logged or shown to a model.

## Test cases

`tests` on a form lists inputs and the outcome each must have. Each case fills an empty draft with its `context`, applies `input` through `update()` (so masks, countries and regions convert as for any input), validates, and compares.

```json schema=form
{
  "fields": {
    "age": { "type": "number", "label": "Age" },
    "routingNumber": { "type": "text", "label": "Routing number", "mask": "#########" }
  },
  "rules": {
    "adult": { "expr": "fields.age >= 18", "message": "Must be 18 or older", "paths": ["fields.age"] },
    "routingChecksum": {
      "expr": "weightedMod(fields.routingNumber, [3, 7, 1], 10) == 0",
      "message": "Check the routing number",
      "paths": ["fields.routingNumber"]
    }
  },
  "tests": [
    { "name": "adult with a valid routing number", "input": { "fields": { "age": 30, "routingNumber": "011000015" } }, "expect": { "valid": true } },
    { "name": "minor", "input": { "fields": { "age": 12, "routingNumber": "011000015" } }, "expect": { "valid": false, "failures": ["adult"] } },
    { "name": "bad check digit", "input": { "fields": { "age": 30, "routingNumber": "011000016" } }, "expect": { "valid": false, "failures": ["routingChecksum"] } }
  ]
}
```

| Key | Description |
|-----|-------------|
| `name` | Unique within the form, 1-200 characters |
| `input` | `{ fields?, parties?, annexes? }`, as passed to `update()` |
| `context.asOf` | Optional instant `today()` and `now()` read ([Dates and the clock](#dates-and-the-clock)) |
| `context.as` | Optional. The party roles the case fills for, on a form that states `filledBy`. Omitted, every part can be filled |
| `context.given` | Optional, only with `context.as`. The party roles whose parts `input` holds as given. A role is in one list only |
| `expect.valid` | Whether the draft is valid: the input is accepted, no value is missing or invalid, every error rule passes. A refused input is invalid with no failures |
| `expect.failures` | Optional. The ids of every failing rule, warnings included, in any order. Omitted, failures are not compared |

On a form with parts for several roles, add a case for each role's fill: one that is complete for the role alone, and one that puts a value in another role's part (`"expect": { "valid": false }`).

```json schema=form
{
  "filledBy": "employee",
  "parties": {
    "employee": { "label": "Employee" },
    "manager": { "label": "Manager", "filledBy": "manager" }
  },
  "fields": {
    "requestDate": { "type": "date", "label": "Date of request", "required": true },
    "decisionDate": { "type": "date", "label": "Date of decision", "required": true, "filledBy": "manager" }
  },
  "rules": {
    "decisionAfterRequest": {
      "expr": "fields.decisionDate >= fields.requestDate",
      "message": "The decision is dated before the request"
    }
  },
  "tests": [
    {
      "name": "the employee part alone is complete for the employee",
      "input": { "parties": { "employee": { "name": "Dana Reyes" } }, "fields": { "requestDate": "2027-02-01" } },
      "context": { "as": ["employee"] },
      "expect": { "valid": true }
    },
    {
      "name": "the employee cannot date the decision",
      "input": {
        "parties": { "employee": { "name": "Dana Reyes" } },
        "fields": { "requestDate": "2027-02-01", "decisionDate": "2027-02-03" }
      },
      "context": { "as": ["employee"] },
      "expect": { "valid": false }
    },
    {
      "name": "a decision dated before the request fails",
      "input": {
        "parties": { "employee": { "name": "Dana Reyes" }, "manager": { "name": "Sam Okafor" } },
        "fields": { "requestDate": "2027-02-01", "decisionDate": "2027-01-15" }
      },
      "context": { "as": ["manager"], "given": ["employee"] },
      "expect": { "valid": false, "failures": ["decisionAfterRequest"] }
    }
  ]
}
```

Run them with `form.runTests()`, which returns `{ passed, results: [{ name, passed, valid, failures, errors, expected, sensitiveInputs }] }`, or with `npx asterdoc validate`, where a failing case is an error. Test inputs ship inside the artifact when it is published: use synthetic values only. `sensitiveInputs` lists the sensitive fields a case sets, and `asterdoc validate` warns about each.

## Limits

| Limit | Value |
|-------|-------|
| Expression string in an artifact (condition, def value or component, rule `expr`) | 1-2000 chars |
| Rule `message` | 1-500 chars |
| Parser complexity | 256 bracket-nesting levels; 256 total `(`, `[`, `?`, `not`, `!`, and unary `-` tokens; AST depth 256 |
| `matches` pattern / input | 512 / 10,000 chars |
| `round` digits | 0-1000 |

Exceeding an evaluation limit gives code `limit-exceeded`.

## Patterns

| Signal | Add |
|--------|-----|
| Show field X only when Y is set or selected | `visible` on X |
| Require X only when Y has a value | `required` on X |
| The same condition in three or more places | a boolean def, referenced by key |
| A total of rows | a def with `sum(…)` |
| Every row must satisfy a test | a rule with `count(list, <failing test>) == 0` |
| A relation between fields (end after start, deposit limit) | a rule |
| A soft threshold | a rule with `"severity": "warning"` |
| An identifier with a check digit | a rule with `checkDigit` or `weightedMod`, and `paths` on the field |
| Expected outcomes to keep true | `tests` |

Progressive disclosure with a shared condition in a def:

```json schema=form
{
  "fields": {
    "hasPets": { "type": "boolean", "label": "Do you have pets?", "default": false },
    "propertyAllowsPets": { "type": "boolean" },
    "petCount": { "type": "number", "visible": "petsApplicable", "required": "petsApplicable" },
    "petBreed": { "type": "text", "visible": "petsApplicable" },
    "petDeposit": { "type": "money", "visible": "petsApplicable" }
  },
  "defs": {
    "petsApplicable": { "type": "boolean", "value": "fields.hasPets == true and fields.propertyAllowsPets == true" }
  }
}
```

Naming: boolean defs start with `is` or `has` (`isHighRisk`). Computed values say what they hold (`totalIncome`). Rules say what they check (`endAfterStart`).

## SDK

In `await a.form.load({ ... })`, `defs` and `rules` take the same objects as the JSON above. The builder adds a def with `.def(name, expression)`: a string makes a boolean def; pass `{ type, value }` for any other type.

```typescript
import { a, validateLogic } from "@asterdoc/sdk";

const term = await a.form.load(a.form()
  .name("term")
  .fields({ leaseTermMonths: { type: "number" } })
  .def("isLongTerm", "fields.leaseTermMonths >= 12")
  .def("termYears", { type: "number", value: "fields.leaseTermMonths / 12" })
  .build());

const draft = term.fill({ fields: { leaseTermMonths: 18 } });
draft.getLogicValue("isLongTerm"); // true

validateLogic(term.toJSON()); // { value } or { issues: [{ message, path, expression?, variable?, expectedType?, actualType? }] }
```

<!-- dep:C5 -->
The builder's `.rules({ … })` takes the same object as `rules`.

`validate()` runs the schema and then the logic; `validateLogic()` runs the logic only. Every logic issue fails validation, a circular def included. Failed defs, conditions and rules on a draft are in `getFillState()` ([filling.md § Fill state](./filling.md#fill-state)).

## The `@asterdoc/expr` API

Evaluate or check an expression outside an artifact with `@asterdoc/expr`, also exported as the `expr` namespace of `@asterdoc/sdk`.

```typescript
import { expr } from "@asterdoc/sdk"; // or: import { … } from "@asterdoc/expr"

const ctx = expr.createContext(
  { fields: { age: 25 } },
  { asOf: { date: "2026-09-23", datetime: "2026-09-23T00:00:00Z" } },
);

expr.evaluateExpression("fields.age >= 18", ctx);
// { success: true, value: { kind: "boolean", value: true } }

expr.evaluateExpression("fields.missing * 2", ctx);
// { success: false, code: "missing-input", missing: ["fields.missing"], error: "Missing input: fields.missing" }

const env = expr.createTypeEnv({ "fields.age": expr.T.number });
expr.check("fields.age + fields.x", env).diagnostics;
// [{ name: "fields.x", severity: "error", code: "unknown-identifier", message: "Unknown reference: fields.x", span }]
expr.checkBooleanGate("fields.age", env).diagnostics;
// [{ code: "non-boolean-gate", message: "A gate must be boolean, got number", … }]
```

| Export | Use |
|--------|-----|
| `evaluateExpression(source, ctx)` | Parse and evaluate. Never throws. Values are tagged `{ kind, value }`; numbers are `Decimal`. |
| `createContext(data, { asOf?, hostFunctions?, registry? })` | Build a context from plain data. Without `asOf`, `today()`/`now()` fail with `missing-clock`. |
| `check(source, env)` / `checkBooleanGate(source, env)` | Type-check against a `createTypeEnv({ path: T.<type> })` environment. |
| `parse(source)` | `{ ast, errors }`. |
| `extractReferences(ast)` / `missingReferences(ast, ctx)` | The paths an expression reads, and which have no value. |
| `DEFAULT_SIGNATURES`, `CHECK_DIGIT_ALGORITHMS`, `buildRegistry(extra, { explicitOverrides })` | The builtin set, the `checkDigit` algorithm names, and a registry with host functions added. A host function must be deterministic, and its name may not collide with a builtin unless listed in `explicitOverrides`. |
| `Decimal`, `MAX_EXPRESSION_LENGTH`, `MAX_EXPRESSION_DEPTH`, `MAX_DECIMAL_DIGITS`, `MAX_DECIMAL_SCALE` | Exact arithmetic and engine limits. |

Failure codes: `missing-input`, `syntax` (the source does not parse), `type-error`, `division-by-zero`, `currency-mismatch`, `unknown-function`, `arity`, `missing-clock`, `missing-capability` (a party function with no party context), `limit-exceeded`, `host-error`.

Templates can also call host functions configured on the renderer: see [rendering.md](./rendering.md).
