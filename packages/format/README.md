<p align="center">
  <a href="https://asterdoc.com?utm_source=github&utm_medium=format" target="_blank" rel="noopener noreferrer">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://assets.asterdoc.com/asterdoc-logo-400x400-dark.png" type="image/png">
      <img src="https://assets.asterdoc.com/asterdoc-logo-400x400-dark.png" height="64" alt="Asterdoc logo">
    </picture>
  </a>
  <br />
</p>

<h1 align="center">@asterdoc/format</h1>

<div align="center">

[![Asterdoc documentation](https://img.shields.io/badge/Documentation-Asterdoc-red.svg)](https://docs.asterdoc.com?utm_source=github&utm_medium=format)
[![Follow on Twitter](https://img.shields.io/twitter/follow/asterdoc?style=social)](https://x.com/asterdoc)

</div>

`@asterdoc/format` presents structured Asterdoc values as human-readable text. It keeps display policy separate from stored values, currency conversion, and artifact validation. It also reads country, subdivision, and masked input into the canonical values artifacts store.

The formatter presents numbers, money, percentage points, people, organizations, parties, phones, postal addresses, coordinates, bounding boxes, identifications, attachments, signatures, dates, datetimes, times, ISO 8601 durations, and the selection values a form field carries: booleans, single choices, multiple choices, and ratings. It is immutable and reusable, so repeated calls under one effective policy reuse bounded Intl formatter caches.

```ts
import { createFormatter } from '@asterdoc/format'

const formatter = createFormatter({ locale: 'de-DE' })

formatter.formatNumber(1234567.89) // '1.234.567,89'
formatter.formatMoney({ amount: 1500.5, currency: 'USD' }) // '1.500,50 $'
formatter.formatPercentage(8.25) // '8,25 %'
```

Contact and capture values use the same standalone and dynamic operations. This block uses an `en-US` formatter:

```ts
const us = createFormatter({ locale: 'en-US' })

us.formatPerson({ firstName: 'Jane', lastName: 'Smith' }) // 'Jane Smith'
us.formatPhone({ number: '+442071838750', extension: '42' }) // '+442071838750 ext. 42'
us.formatAddress({
  line1: '10 Downing Street',
  locality: 'London',
  region: 'Greater London',
  postalCode: 'SW1A 2AA',
  country: 'GB',
}) // '10 Downing Street, London, Greater London, SW1A 2AA, GB'

us.formatCoordinate({ lat: 40.7128, lon: -74.006 }) // '40.7128; -74.006'
us.formatBbox({
  southWest: { lat: 40.4774, lon: -74.2591 },
  northEast: { lat: 40.9176, lon: -73.7004 },
}) // '40.4774; -74.2591 | 40.9176; -73.7004'
us.formatIdentification({
  type: 'passport',
  number: 'A1',
  issueDate: '2020-01-15',
}) // 'passport: A1 (issued Jan 15, 2020)'
us.formatAttachment({ name: 'contract.pdf', mimeType: 'application/pdf' }) // 'contract.pdf (application/pdf)'
us.formatSignature({ timestamp: '2026-09-04T15:30:00Z', method: 'drawn' }) // 'Signature (drawn) on Sep 4, 2026'
```

Coordinates use `latitude; longitude`; bounding boxes use `southWest | northEast`. The semicolon and pipe separators remain unambiguous when a locale uses a comma as its decimal separator. Coordinate values default to up to nine fractional digits and accept the same number precision options as `formatNumber`.

Phones print in `e164` by default, as stored. The `international`, `national`, and `digits` styles need numbering-plan data, which lives in its own entry so a browser bundle only carries it when asked:

```ts
import { phoneProvider } from '@asterdoc/format/phone'
import { regionsProvider } from '@asterdoc/format/regions'

const full = createFormatter({ locale: 'en-US', providers: { phone: phoneProvider, regions: regionsProvider } })

full.formatPhone('+12025550123', { style: 'national' }) // '(202) 555-0123'
us.safeFormatPhone('+12025550123', { style: 'national' }) // { success: false, status: 'unsupported', issues: [{ code: 'missing_format_provider', ... }] }
```

`@asterdoc/format/phone` exports `phoneProvider` (built on libphonenumber-js). `@asterdoc/format/regions` exports `regionsProvider`, the ISO 3166-2 subdivisions with their English CLDR names. A format or lookup that needs a provider the caller did not pass fails with `missing_format_provider`, naming the entry to import. `defaultFormatter` from this package carries no providers; `@asterdoc/render`'s `defaultFormatter` carries both.

Country, region, and mask primitives read input into the canonical value an artifact stores. A failed lookup returns a `code` and, when the input names no place or more than one, the `candidates` to choose from:

```ts
import { resolveCountry, resolveRegion, canonicalizeMasked, formatMasked } from '@asterdoc/format'

resolveCountry('CAN') // { ok: true, value: 'CA' }
resolveCountry('Germny', { regions: regionsProvider })
// { ok: false, code: 'unknown_country', candidates: [{ code: 'DE', name: 'Germany' }, ...], ... }
resolveRegion('Ontario', { country: 'CA', regions: regionsProvider }) // { ok: true, value: 'CA-ON' }

canonicalizeMasked('@@-####', 'AB-1234') // { success: true, value: 'AB1234', complete: true }
formatMasked('@@-####', 'AB1234') // { success: true, value: 'AB-1234', complete: true }
```

Mask tokens are `#` for a digit, `@` for an ASCII letter, and `*` for either; any other printable ASCII character is a literal, and `\` escapes a token character. A country name needs `regions`, because a name such as Georgia can also name a subdivision of another country.

A number prints up to six decimals as given; a longer fraction, such as the result of 1/3, prints three, and a percentage two. A fraction prints at most 15 significant digits, so `0.1 + 0.2` prints `0.3`. Set `maximumFractionDigits` or `fractionDigits` for another limit. Renderers print a number or percentage field with every digit of its value, or with at most the decimals its `step` or `precision` allows.

Address country and document locale are independent. An address may leave out `region` and `postalCode` where its country does not use them; `requiredAddressMembers(country)` lists the ones it needs, and an address without one of those is `incomplete`. The default `layout: 'country'` policy provides layouts for US, GB, DE, FR, and SA and returns an `unsupported` result for another country. Select `layout: 'generic'` when a component-preserving layout is appropriate, or provide a `countryLayouts` object whose ISO country-code keys map to formatter functions for another country. Party values with only the shared `name` member are ambiguous; use `partyType: 'person'` or provide a distinguishing person or organization member.

Money always supplies its currency. A bare amount is never assigned a default currency. Percentage values use Asterdoc's percentage-point scale, so `8.25` means `8.25%`, not `825%`.

Temporal values keep their declared meaning. A plain `YYYY-MM-DD` date is a calendar date and is never shifted by timezone. A `Date` object and a datetime string with `Z` or a numeric offset are instants and use the configured `timeZone`; an offsetless datetime string is a local calendar/clock value and stays unchanged. Times of day are formatted as clock values in UTC so the host timezone never changes them. All temporal formatters default to Gregorian calendar, UTC for instants, and the selected locale's numbering system. Per-call options can choose a supported `calendar`, `numberingSystem`, `timeZone`, or Intl precision option.

Durations use Asterdoc's canonical ISO 8601 syntax (`P[n]Y[n]M[n]W[n]DT[n]H[n]M[n]S`, with fractional seconds allowed). Zero components are omitted and a zero duration is shown as zero seconds. Duration components display with up to nine fractional digits by default; set `maximumFractionDigits` or related Intl number options to choose a different display precision without changing the stored duration. Duration unit labels are supplied for the initial English, German, French, Spanish, and Arabic resources, and multiple components use the locale's standard unit-list conventions. Additional locales must provide `duration.<unit>.<plural-category>` messages, such as `duration.day.one: '{value} day'`, or explicitly choose a configured `fallbackLocale` for package messages. The requested locale still controls number and list formatting when a message fallback is used. Without a supplied fallback language, missing package messages return `unsupported`. `missingLocaleWords(kind, locale, messages?)` lists the messages a value kind needs and the locale lacks, before any value is printed.

Selection values are presented with what the field declares. A boolean prints the locale's own yes and no words, which `trueLabel` and `falseLabel` replace. An enum and a multiselect print the label of the option that carries the value; a value no option declares is `invalid`, unless `unknownOption: 'value'` explicitly prints it as itself. A multiselect joins those labels with the locale's own list conjunction and separator, in the locale's direction; `listType` (`conjunction`, `disjunction`, `unit`) and `listStyle` (`long`, `short`, `narrow`) choose the relation and its verbosity. A rating prints with the scale it was given on.

```ts
const services = [{ value: 'plumbing', label: 'Plumbing' }, { value: 'wiring', label: 'Wiring' }]

formatter.formatBoolean(true) // 'Ja' for de-DE
formatter.formatEnum('wiring', { options: services }) // 'Wiring'
formatter.formatMultiselect(['plumbing', 'wiring'], { options: services }) // 'Plumbing und Wiring' for de-DE
formatter.formatRating(4, { max: 5 }) // '4 von 5' for de-DE
```

Two selection presentations can be unavailable rather than wrong, and both return an `unsupported` result the caller decides about. A rating with no `max` has no scale to print; a runtime whose locale data carries no list conjunction cannot join a multiselect. Asterdoc's renderers fall back to the plain number and to a comma join respectively, and keep the formatter's outcome on the value. The fallback join uses a plain comma on purpose: it only runs when the runtime holds no list data for the locale, so there is no locale-correct separator left to use.

Strict methods return text and throw a `FormatError` for missing, incomplete, invalid, unsupported, or unexpected values. Use the safe methods when a progressive flow needs structured diagnostics:

```ts
const result = formatter.safeFormatMoney({ amount: 10 })
// { success: false, status: 'incomplete', issues: [...] }
```

The safe methods are named `safeFormatMoney`, `safeFormatNumber`, `safeFormatPercentage`, `safeFormatAddress`, `safeFormatPhone`, `safeFormatPerson`, `safeFormatOrganization`, `safeFormatParty`, `safeFormatCoordinate`, `safeFormatBbox`, `safeFormatIdentification`, `safeFormatAttachment`, `safeFormatSignature`, `safeFormatDate`, `safeFormatDatetime`, `safeFormatTime`, `safeFormatDuration`, `safeFormatBoolean`, `safeFormatEnum`, `safeFormatMultiselect`, and `safeFormatRating`. Dynamic callers can use `formatValue(kind, value)` or `safeFormatValue(kind, value)`. A kind the formatter does not know returns `unsupported` with the code `unknown_kind`.

A bad option is `invalid` with the code `invalid_options`, like a bad value: a malformed locale, an unknown timezone, calendar, or numbering system, or an Intl option out of range. `unsupported` means the input is right and the runtime or the resources fall short: a locale the runtime has no data for (`unsupported_locale`), a missing package message (`missing_message`), a country with no address layout (`unsupported_country_layout`), or a format that needs a provider the formatter was not given (`missing_format_provider`).

A value family that formats through another kind, such as a signature's date, a bounding box's corners, a rating's number, or a multiselect's labels, passes only its own options. The other kind's formatter-level options do not apply, so `number: { maximumFractionDigits: 0 }` does not round a rating. Overrides of the other kind still apply.

Locale, numbering-system, calendar, and timezone choices are independent. The default locale is `en-US`, the default timezone `UTC`, and the default calendar Gregorian. An unsupported runtime locale fails at construction unless `unsupportedLocale: 'fallback'` and an explicit `fallbackLocale` are provided. `fallbackLocale` also supplies package-authored messages, for every value family, when the requested runtime locale is supported but has no matching messages; it does not change the requested locale used for Intl numbers, dates, times, or lists.

```ts
const amountOnly = formatter.compose({
  money: { currencyDisplay: 'none' },
})

amountOnly.formatMoney({ amount: 1500.5, currency: 'USD' }) // '1.500,50'
```

`currencyDisplay: 'none'` drops the symbol and keeps the currency's fraction digits (two for USD, none for JPY) unless you set digits. `fractionDigits` sets both digit bounds at once and rounds half away from zero, so `{ fractionDigits: 0 }` prints 1234.5 USD as `$1,235` in `en-US`. `person: { order: 'family-first' }` prints Jane Q Smith as `Smith, Jane Q`.

`compose` and `withOverrides` return independent formatter instances. Overrides can delegate to the previous implementation through the third callback argument, without recursively invoking themselves.

`cacheStats()` reports the size, hits, misses, and limit of each bounded cache: `number`, `money`, `percentage`, `date`, `datetime`, `time`, `timeZone`, `duration`, `durationPlural`, `durationList`, and `selectionList`. `cacheSize` (default 64, from 1 to 256) bounds each one; the least recently used entry is dropped first.
