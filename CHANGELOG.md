# Changelog

All notable changes to Asterdoc (named Paradoc through 0.8). Packages are versioned in lockstep.

## [Unreleased]

## [0.22.1] - 2026-12-31

Asterdoc 0.22.1 corrects the `asterdoc-fill` skill: it tells an agent not to write zeros in amounts that must stay blank, and not to fill a part that someone else completes later. The packages have no code changes, and the schema stays at `2026-12-25`.

### Skills

- `asterdoc-fill` leaves out an optional amount that the facts give as none or zero, unless the form asks for a `0`. In 0.22.0 the shorter text made some models write zeros in boxes that must stay blank.
- `asterdoc-fill` leaves a part empty when the facts say that someone else completes it later, such as an "Employers Only" block.

## [0.22.0] - 2026-12-30

Asterdoc 0.22 moves React PDFs to a newer drawing engine, checks the country codes in your expressions, and shows on which page a value prints when it prints through a computed value. The schema stays at `2026-12-25`, so artifacts need no migration.

### Highlights

- React PDFs draw JPEG and WebP images, and dashed and dotted borders.
- A GIF, or a damaged JPEG, PNG or WebP image, now stops a React PDF render with an error that names it. Before, some of these images were left out with no error.
- `asterdoc validate` finds a country comparison that can never match, such as `fields.country == 'United States'`.
- A time read back from a filled PDF is in the form that a `time` field accepts.
- `asterdoc data next` shows the page of a value that prints through a computed value.
- The `asterdoc-fill` skill is 43% shorter, so each fill costs fewer tokens.

### Breaking changes

#### Core & CLI

- Text compared with a coded country must be a two-letter ISO 3166-1 code. This applies to a `country` field, and to the `.country` of an address with `codes: true`. `validateLayers()` and `asterdoc validate` report other text as an error. Such text never matched before. Write `'US'`, not `'United States'`.

#### React PDF

- `@asterdoc/react-pdf` needs Node.js 20.19 or newer. Before, it needed Node.js 20.
- A GIF, or a damaged JPEG, PNG or WebP image, makes `renderPdf` fail with `UnsupportedPdfContentError`. GIF was not drawn before either. Use PNG, JPEG or WebP.
- A line can now break after a hyphen that comes before a digit, as in Chromium. A number, date or ID such as `12-3456789` or `2026-12-30` can split over two lines in a narrow column. To keep it on one line, put it in an element with the class `whitespace-nowrap`.
- A `PageBreak` at the end of a document that you render with a page plan now adds a blank last page. Remove it.

### Upgrading from 0.21

1. Run `asterdoc validate` on your artifacts. Where it reports a country, write the two-letter ISO code.
2. If you use `@asterdoc/react-pdf`, move to Node.js 20.19 or newer.
3. Replace GIF images in React PDFs with PNG, JPEG or WebP.
4. Add `whitespace-nowrap` to numbers, dates and IDs that must stay on one line.
5. Remove a `PageBreak` at the end of a document.
6. Render your React PDFs again and check the pages. Text can move by a point or two, which can change where a full page breaks.

### Changes

#### React PDF

- The default PDF engine is `takumi-pdf` 0.23.1. Before, it was 0.4.2.
- JPEG and WebP images are drawn.
- `border-solid`, `border-dashed`, `border-dotted`, `align-super` and `align-sub` are drawn.
- A row with only a bottom border no longer gets an outline on its other sides.
- Underlined and italic words have better spacing.
- The engine repairs and draws most broken SVG images. One that it cannot read leaves an empty space with no error, so check your SVG files.

#### Render

- A `time` read back from a PDF is `HH:MM:SS`. Before, a box that prints `14:30` gave `14:30`, and the form refused it. When the box prints no seconds, the value is marked `lossy`. `9:05`, `14.30` and `14 h 30` are read when the format prints times that way.
- `pdfBindingPages()` takes the artifact's `defs`, and gives a value that prints through a computed value the page of its box. A value that only decides a condition, or is one of several inputs of a calculation, has no page.
- `pdfBindingPages()` names a list row in a binding template as `designees[1].name`, as it does for a path binding.
- Added `printedDefPaths()`, which lists the data paths that a computed value prints.
- Signing markers are found in PDFs that have very small gaps between the letters.

#### Core & CLI

- New warning `address-code-comparison`: an expression compares the country or region of an address without `codes: true` with text. Such an address keeps the text it is given, so `US` and `United States` do not match. Set `codes: true`, or use a `country` or `region` field.
- `asterdoc data next` shows the page of a value that prints through a computed value, and of each list row that prints through a template.
- The `prints` of a party in `getFillBatch()` and `asterdoc data next` includes the members that print through a computed value, such as a middle name that prints as an initial.

#### Format

- Phone number rules are up to date (`libphonenumber-js` 1.13.19).

#### Skills

- `asterdoc-fill` tells the agent to give every part of a name that the facts have, to keep a middle name out of a first-name field, and never to fill a signing date with today's date.
- `asterdoc-react` lists the new border and alignment classes, and says that the default PDF engine does not draw GIF.

## [0.21.0] - 2026-12-26

Asterdoc 0.21 adds PDF continuation chains (`continuesIn`) in schema `2026-12-25` so a single text value or template flows across stacked AcroForm text fields at one uniform font size and reads back without loss. It also catches missing PDF bindings during validation and improves sizing for narrow single-line PDF boxes.

### Highlights

- Schema `2026-12-25`: adds optional `continuesIn` on PDF layer binding objects (`layers.<pdf>.bindings`) so a single text value or template flows across chained AcroForm text fields in reading order, with an identity migration step from `2026-12-23`.
- Continuation chains draw at one uniform font size without splitting words across boxes, store each box's exact source slice for lossless extraction (`lossy: false`), and measure combined box capacity and fit as one container.
- `validateLayers()` and `asterdoc validate` report `pdf-no-bindings` as an error when a fillable PDF layer on a form with fields or parties omits `bindings` without matching top-level field ids, and as a warning when `bindings` is explicitly `{}`.
- Narrow single-line PDF text fields now use edge clearance instead of a fixed horizontal margin so short boxes fit text cleanly without premature overflow.

### Changes

#### Schemas & Types

- Schema `2026-12-25`: added optional `continuesIn` on `PdfPathBindingSchema` and `PdfTemplateBindingSchema` (and `PathBinding` / `TemplateBinding` types) with uniqueness validation and an identity migration step from `2026-12-23`.

#### Render

- Added continuation-chain layout, uniform font sizing, exact-slice storage, combined box capacity, fit checking, and lossless extraction for PDF `continuesIn` bindings.
- Exported `checkPdfBindingChains` (with `CheckPdfBindingChainsOptions` and `PdfBindingChainIssue`) from `@asterdoc/render/pdf` and `bindingContinuesInProblem` from `@asterdoc/render`.
- Switched narrow single-line PDF fields to edge clearance so short text boxes do not lose usable width to oversized padding.

#### Core & CLI

- Added structural validation for PDF `continuesIn` chains in `validateLayers()` and `asterdoc validate`.
- Added `pdf-no-bindings` validation: error when a fillable PDF layer omits `bindings` and has no matching top-level field ids on a form with fields or parties; warning when `bindings` is explicitly `{}` (including via `bindingsFrom`).
- Updated `asterdoc migrate` to target schema `2026-12-25`.

#### Skills

- Updated `asterdoc`, `asterdoc-fill`, and `asterdoc-react` skills to `2026-12-25` / `0.21.0`, including `continuesIn` guidance and clearer `asterdoc-fill` rules for optional zero values, inapplicable sections, and separate party roles.

## [0.20.0] - 2026-12-23

Asterdoc 0.20 replaces the three-value date pattern enum with a strict, invertible calendar date token grammar and optional preprinted century read-back so PDFs with split or partial date boxes (such as `March 18, 20[27]`) print and extract back to canonical ISO dates without loss.

### Highlights

- Schema `2026-12-23`: `format.date.pattern` accepts strict calendar date token patterns (`YYYY`, `YY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `D` with separators `/`, `-`, `.`, `,`, space), covering full dates, partial dates (`MMMM D`), single components (`YY`, `YYYY`, `MM`, `DD`), and fixed-width comb boxes (`MMDDYYYY`).
- Optional `format.date.century` (`0..9900`, multiple of 100, e.g. `2000`) declares a preprinted century beside a `YY` box so PDF extraction recovers the full ISO date with `status: "from_artifact"` and `lossy: false`.
- Split date boxes across multiple PDF fields reassemble cleanly on extraction and are measured statically in `checkPdfBindingFit` against box width and `MaxLen` across all 12 locale month names.
- Date projection is unified under `format.date.pattern`: legacy `part: "year" | "month" | "day"` bindings and inline/PDF template modifiers migrate automatically from `2026-12-22`.

### Breaking changes

#### Schemas & Types

- Schema `2026-12-23` replaces `2026-12-22`. `ValuePart` no longer includes `'year'`, `'month'`, or `'day'` (`part` applies only to `phone` and `money`); use `format.date.pattern` for date components. The migration step from `2026-12-22` converts PDF binding `part: "year" | "month" | "day"` to `format.date.pattern: "YYYY" | "MM" | "DD"` and rewrites `part="year" | "month" | "day"` inline and PDF binding template modifiers to `date.pattern="YYYY" | "MM" | "DD"`. External `.md`, `.html`, `.txt`, or `.docx` template files that used `part="year" | "month" | "day"` must be updated to `date.pattern`.

### Changes

#### Format

- Added `parseDatePattern`, `isValidDatePattern`, `isValidDateCentury`, `monthNames`, `formatDatePattern`, and `parseDatePatternText`.

#### Render & Core

- Added full, partial, and single-component `date.pattern` and `date.century` support across PDF bindings, layer formats, React element formats, and text/DOCX/PDF template pipes.
- Extended `checkPdfBindingFit` to check `date.pattern` width and `MaxLen` across all 12 locale month names and digit widths.
- Extended PDF extraction to assemble multi-box split dates back into canonical ISO dates and report bare `YY` without `date.century` as `not_recoverable`.

## [0.19.0] - 2026-12-23

Asterdoc 0.19 repairs problems found in a review of the schemas, the core libraries and the renderers, most of which let wrong output through without an error: a signature in the wrong place, a character that vanished, a rate printed with fewer digits than its value. A value or an artifact that cannot be honored now fails with a message that names it.

### Highlights

- Schema `2026-12-22`: addresses ask for a region and a postal code only where the country uses them, option labels hold 1,000 characters, a rating has real defaults, names every object has are refused as ids, and a rule reads a field as `fields.<id>`.
- Number and percentage fields print the digits they hold, and a printed list prints each item as its field does. `precision` and `step` are a maximum.
- PDF signatures and overlays land where they belong on PDFs made by Chrome, and flattening draws the values a file has no drawing for.
- A sealed form is checked against its seal when it loads, and `verifySeal()` checks a saved form with its stored PDF.
- Word templates keep everything around a placeholder as Word wrote it, and take blocks in paragraphs, table rows, cells and running text.
- React PDFs print Latin, Vietnamese and Cyrillic text with the font in the package, and refuse a character no font has.
- Agent tools say `complete`, and `incomplete` says what keeps a form open.

### Breaking changes

#### Schemas

- Schema `2026-12-22` replaces `2026-12-04`. An older artifact loads and migrates unless it holds something this release refuses: a name every object has, a pattern or a rating described below, or a value that a new check refuses. The error names the place, and you correct the artifact by hand.
- An id that every JavaScript object already has as a member, such as `constructor`, `toString` or `valueOf`, is refused for fields, parties, annexes, definitions, rules, layers, bundle parts, checklist items and signature slots. Rename it before you migrate.
- A field `pattern` is read with the `u` flag, so `\-` outside a class is refused: write `-`. In an older artifact, the migration step rewrites such an escape to the same meaning; `\p{L}` now names a character property, and an emoji counts as one character. A pattern is refused when some text of up to 10,000 characters could make it run for seconds, when it is too complex to check for that, and when it has a backreference, a lookbehind or an inline modifier. The step does not convert such a pattern. The check is part of the framework and replaces `safe-regex`. `createSafeRegex` takes no flags. Text longer than 10,000 characters fails a pattern without running it.
- A rating with no `min`, `max` or `step` takes 1 to 5 in steps of 1, as its documentation said. A rating that states one bound outside the other default, such as `min: 6` alone, is refused. State both.
- A rule reads a field as `fields.<id>`, as every other expression does. A bare id, such as `amount > 0`, is refused with the name to write. In an older artifact, the migration step adds the prefix. An artifact with no `$schema` counts as current, so write the prefix there yourself.
- A `uri` value with the scheme `javascript`, `data`, `vbscript` or `blob` is refused.

#### Expressions

- A rule that adds or compares an unanswered field fails with its own message. With a bare id it showed `Rule expression error: Cannot add null and number`.
- `evaluateRules()` and `evaluateFormRules()` no longer take the field values: `evaluateFormRules(form, defsValues, context, options)`. They read them from the context. The `path` in a failed rule's explanation starts with `fields.`.
- Validation reports what can never work: a comparison with an unknown enum option, a comparison of two kinds that are never equal, `not x == y`, an unknown party role, a pattern `matches()` cannot use, an unknown date unit, and a division by a literal zero. The code for a literal argument is `invalid-argument`.
- `.amount` of a money sum over no rows is `0`. It failed.

#### Core

- `region` and `postalCode` are optional in the `Address` type. TypeScript code that reads them as strings must allow `undefined`.
- `update()` replaces a party and an annex value, as `setParty()` and `setAnnex()` do. It merged the members it was given into the value that was there.
- When data changes, a party that differs loses its signatories. Add them again. The other parties keep theirs, and after `removeParty()` the signatories of later parties move with them.
- A party with several signatories has signed when each of them has. One signature was enough on a form that is not sealed, and in `signedCount()`, `allSigned()` and `anySigned()`.
- `integrity` of a sealed form has a required `recordHash`. `runtimeFormFromJSON()` throws `SealMismatchError` for a sealed form that does not match its seal, and refuses signing records the methods of a form would refuse. A form sealed by an earlier version has no `recordHash`: seal it again.
- `buildSlotPlan()`, `prepareSeal()` and `seal()` refuse a party that must sign and has no `signature` slot at its index, or more signatories than places. For a role whose signature is not required, `sealWarnings` says it. An `initials` slot no longer counts for a party that must sign, in `validate()` too: such a form sealed and could never be finalized.
- `seal()` refuses a signature map from an adapter that names an unknown signer, or that has no `signature` field for a signer who must sign. An empty map is still taken.
- A form filled for one role (`as`, `given`) is not ready to sign while the outside part is open. Pass `partial: true` to `prepareForSigning()` to sign the part alone.
- An attestation must name one witness and at least one signature of a signer the form has, and a witness attests to a signature once. `witnesses: 2` needs two witnesses with different ids.
- A part in the saved JSON of a bundle is the `toJSON()` of that part, and it loads with the checks it gets alone. A saved bundle with a part it does not define is refused. `RuntimeContentJSON` changed to match.
- `validate()` and `validateLayers()` check each artifact written inside a bundle as they check it alone.
- A field `default` is checked as a fill checks a value. `default: ""` is refused on a text field that is or can be required, because it counts as no value.
- `bindingsFrom` may name only a PDF layer with bindings of its own.
- An `include` condition is checked against each part it reads that is written in the bundle, also when the content that carries the condition is a file or a registry item. Such a condition had no check, and a mistake in it kept the bundle from signing. A condition that reads a party function, such as `partyCount("buyer")`, is refused: a bundle has no parties, so it was always false.
- A file template that reads something the artifact does not declare throws `TemplateError` at render.

#### Format

- A number or percentage field prints every digit of its value, or at most the decimals its `step` or `precision` allows. A rate of `8.375` prints `8.375%`. It printed `8.38%`.
- A computed value, or a value given to the formatter on its own, prints whole up to six decimals. A longer fraction prints three, or two for a percentage. Set `maximumFractionDigits` for another limit.
- A fraction prints at most 15 significant digits, so `0.1 + 0.2` prints `0.3`. Money keeps the digits of its currency.

#### Render

- A checkbox, radio group or dropdown refuses a value it has no state or option for: `PdfFieldFillError` with the reason `unknown-option`, and the code `pdf-unknown-option` from `validateLayers()`. A combo box a person can type in still takes any text.
- A checkbox field whose boxes have different states, such as a Yes box and a No box, is listed as `radio` and takes the name of one state. Every box was ticked before.
- PDF fields that share a full name are one field. Each box keeps its own comb, length limit and flags.
- A PDF field no longer takes a value from a group that is not a field of its type. Boxes and signature lines of some government forms read back `1` or `Y`.
- `bindingsFrom` fails at render when the layer it names is not a PDF layer with bindings of its own. It gave an empty PDF.
- The options `cmdDelimiter` and `processLineBreaks` and the types `DocxRenderOptions` and `DocxCheckOptions` are removed.
- In a Word template, the command that opens a block and the command that closes it sit in the same kind of place. A block that opens in one cell and closes in another is an error that names both.
- A placeholder inside a Word field code is an error. It stayed in the file as written.
- Content beside a Word command belongs to the block the command opens or closes.
- A Word template that unpacks to more than 100 MB is refused.
- A `text/markdown` layer escapes values in `{{ }}`, and prints a value of only spaces as one space, or as nothing at the start of a line. Use `{{{ }}}` for a value that holds Markdown.
- A list printed whole, in a template or a PDF text box, formats each item by the list's item field and joins the items with a comma and a space. Percentages printed without `%`, dates as stored, and options as values and not labels.
- An unmatched `{{` or `}}`, and a placeholder for a record, are template errors. A signing directive that is given something other than a party is an error too; it printed the error text on the page.

#### React PDF

- The Takumi engine throws `MissingGlyphError` for a character no font covers, such as Greek, CJK, `☐` or `→`. Such characters printed as empty boxes. Supply a font through `fonts`.

#### Sessions and AI tools

- A prefill lock covers the values inside its path and what holds it.
- `approvedOrigins: []` allows no origin. The checks also refuse more forms of a local or private address.

### Upgrading from 0.18

1. Run `asterdoc migrate` on your artifacts, then `asterdoc validate`. Correct by hand what `migrate` refuses, and write `fields.<id>` in the rules of an artifact that has no `$schema`. Most new errors name fields, layers and expressions that did not work before either.
2. Update TypeScript code: allow `undefined` for the `region` and `postalCode` of an `Address`, call `evaluateFormRules()` and `evaluateRules()` without the field values, and remove `cmdDelimiter`, `processLineBreaks`, `DocxRenderOptions` and `DocxCheckOptions`.
3. Add the signatories of a party again after you change that party, and pass `partial: true` to `prepareForSigning()` or `seal()` to sign the part of one role alone.
4. Set `precision` on a percentage field, or `step` on a number field, where you want fewer decimals than the value holds.
5. Use `{{{ }}}` in Markdown layers for values that hold Markdown.
6. Supply a font through `fonts` for React PDFs with Greek, CJK, Arabic or symbol text.
7. Seal stored sealed forms again, and keep the `recordHash` where the saved form cannot be edited.
8. Read `complete` in agent tool results before you treat a document as finished.

### Schemas

- An option label holds up to 1,000 characters.
- `asterdoc migrate` keeps YAML aliases, and writes the value out where it now differs from the anchor's. It refuses a file with the merge key `<<` and names the line, because Asterdoc does not read merge keys. A file that uses its aliases too many times, or an alias inside the value it names, is a `SchemaMigrationError` with the code `unparseable`.

### Core

- Address fields check the members the country needs. `region` and `postalCode` are required in Australia, Brazil, Canada, China, India, Mexico and the United States, and the postal code alone in Japan, New Zealand, South Korea, the United Kingdom, much of Europe and most US territories. Other countries require neither. A postal code is stored in capital letters. `validateFieldInput()` checks a whole address the same way. One table of country names and codes serves input, checks and formatting.
- `render({ data })` on a form definition prints the signature mark of each party in the data, as a filled form does, and `asterdoc render --data` with it. It printed `[Signature error: no party...]` in that place.
- `verifySeal(form, pdf, { recordHash })` returns what differs between a saved form, its seal and its PDF. The hashes find a change. They are not a signature. A saved form with its seal taken out loads as an unsealed form, and `verifySeal()` reports that it is not sealed.
- An `include` condition can read a part whose definition is in another file: `validate()` accepts it, and the bundle reads it once the part is loaded. A key with a hyphen goes in brackets, as in `forms["rental-app"].fields.pets`, and `validate()` says so when it is written with a dot. The list functions read such a path too.
- The fill state lists every value given under a "no". It stopped at 100. A value whose check takes too much work, such as one behind several hidden questions with many options, is named in the new `underNoNotChecked`.
- `validate()` and `getNextFillTarget()` no longer look for values under a "no". To fill and validate a list of 1,000 such rows took about 270 ms and takes about 18 ms.
- `validateLayers()` warns with the code `locale-words` when a layer or binding prints a boolean, rating, phone number, organization, party, duration, identification or signature in a locale the package has no words for. It has words for English, German, French, Spanish and Arabic. Dates, numbers and addresses need none.

### Format

- Spanish has words for every kind that prints them: yes and no, ratings, durations, phone extensions, organizations, identifications and signatures. The package had none.
- Dates, times and lists in English, German, French, Spanish and Arabic print the same text on Bun and Node. The space before AM and PM is a plain space, and British English writes `Sept`. A few rare forms still follow the runtime, such as a weekday and a day with no month in US English, French day-period words, and calendars other than the Gregorian.
- `currencyFractionDigits`, `missingLocaleWords`, `countryCodeOf` and `requiredAddressMembers` are exported.

### Render

- Overlays, flattened fields and signatures start from the page's default state, so they land at the right place and size on PDFs made by Chrome.
- A filled PDF box keeps the background, border, comb dividers and rotation the field declares.
- PDFs are read through their cross-reference data, at their newest revision. The search for objects is the fallback for a damaged file. A change to such a file is added at its end, so a signature in it still covers the same bytes.
- A PDF built to exhaust its reader fails with `PdfLimitError` (`pdf_limit`). One stream may unpack to 64 MiB, and the streams one call reads to 256 MiB or 16 times the size of the file. Images do not count.
- Typographic spaces, minus signs, hyphens and separate accents that a font lacks are drawn as the nearest character it has. The stored value does not change.
- `flattenPdf()` draws a value the file has no drawing for, or fails and names the field. In a file that asks viewers to draw its values, it replaces a drawing that is blank or shows other text, and keeps a barcode or a picture.
- A PDF password field shows asterisks. The PDF still stores the value.
- A radio group takes the text its `/Opt` list gives a button, and button states with letters outside ASCII can be selected.
- A field whose type or flags the PDF keeps in an object of their own is read. It was skipped.
- `inspectPdf()`, overlays and field boxes read a page or box whose corners the PDF names in another order.
- A changed PDF leaves out Adobe's usage-rights signature. A certification signature stays.
- `readPdfSignature()` reads the newest signature of a file that also keeps an older one from before it was rewritten. It read the old one, and the file looked changed after signing.
- `checkPdfBindingChoices()` compares the values a binding can give with the options of its PDF field.
- Word values with characters XML cannot hold no longer damage the file. Hyperlinks, page breaks, pictures and fields beside a placeholder stay.
- Signing marks of an absent optional party print nothing.
- A PDF box that holds an abbreviated month reads back as `Sep` or `Sept`, whichever runtime wrote it.

### React PDF

- The package ships Geist for Vietnamese and Cyrillic.
- The Chromium renderer starts a new browser after the old one stops.

### AI Tools

- `update_fill` refuses a patch that leaves a value without a part it needs, such as an address with no city, and names the part. It accepted the patch and then refused its own result in the next call.
- `fill`, `update_fill` and `render` answer `complete`. When it is `false`, `incomplete` lists the open required items and the failing rules.

### CLI

- `asterdoc data next` prints warnings, values that do not fit, rules not met and values under a "no" before the list of open targets, and counts the warnings in its second line. They came after the list, where a reader who stopped early missed them.

### Skills

- The `asterdoc`, `asterdoc-fill` and `asterdoc-react` skills describe this release. The `asterdoc` skill now covers `asterdoc patch`, `asterdoc data patch`, `asterdoc data next` and `render --draft`, and no longer lists a `bindings` render option that does not exist.

## [0.18.0] - 2026-12-20

Asterdoc 0.18 adds atomic RFC 6902 JSON Patch commands and SDK helpers for artifacts and form data, one-pass artifact validation with RFC 6901 JSON Pointers and single PDF loading, and static satisfiability checks for masked text fields. It also improves PDF data extraction for typed currency amounts, locale-formatted numbers, foreign phone numbers, and blank radio groups.

### Highlights

- Atomic RFC 6902 patching for artifacts (`asterdoc patch`, `applyArtifactPatch`, `safeApplyArtifactPatch`, `applyJsonPatch`) and incremental form-data patching (`asterdoc data patch` with `--patch`, `--ops`, `--clear`, and `--reset`).
- One-pass validation across schema, logic, templates, references, masks, layers, and tests, with RFC 6901 JSON Pointers (`pointer`) on every `asterdoc validate --json` error and warning and a single PDF load per PDF layer.
- Static masked-field validation in `@asterdoc/core` and `@asterdoc/render` (`patternMatchesMask`) catches masked `text` fields whose `pattern`, `minLength`, or `maxLength` cannot match any canonical stored value.
- `asterdoc data next` and `getFillBatch()` surface labels, descriptions, and conditions for fieldsets nested inside list rows, and warn before suggesting `--draft` when rule warnings are present.
- PDF extraction handles typed currency amounts and locale-formatted numbers, rejects malformed thousand separators, and ignores stale radio-group values that name no button.

### Core

- Exported RFC 6901 JSON Pointer helpers (`toJsonPointer`, `parseJsonPointer`, `escapeJsonPointerSegment`, `unescapeJsonPointerSegment`, `JsonPointerSegment`), RFC 6902 patching (`applyJsonPatch`, `applyArtifactPatch`, `safeApplyArtifactPatch`, `JsonPatchError`, and operation/result types), and `validateArtifactSchema` (re-exported from `@asterdoc/sdk`).
- Artifact validation (`validateArtifact` / `validateLayers`) runs all post-schema checks in one pass when `collectAllErrors` is enabled, attaches structured `path` segments to issues, and reuses a single parsed PDF document per PDF layer across AcroForm, fit, default-print, and test checks.
- Static validation refuses masked `text` fields whose `minLength`, `maxLength`, or `pattern` cannot match any canonical stored value (after mask literals are stripped), and fill-time regex errors on masked fields clarify that `pattern` runs against the stored value without mask literals.
- `getFillBatch()` includes a `fieldset` entry in `rows` before its members when a nested group inside a list row has a label, description, or condition, and marks members of conditional groups with `conditional`.

### Render

- Exported `patternMatchesMask` and `PatternMaskMatch` to check whether a regular expression can match any canonical stored value of a mask without false positives.
- PDF extraction reads an amount a person or another tool typed, such as `78400`, `78,400` or `$78,400`, when the money field declares its `currency`. It no longer has to match the text Asterdoc prints. Text that names another currency, or that could state another amount (`78.400`, `1,50`), is still `unparseable`.
- PDF extraction no longer reads a number wrong when its separators do not group thousands. `1,50` in a number or percentage box was read as 150 and is now `unparseable`.
- PDF extraction reads a number or percentage in the formatter's locale first. A German `1.234`, which is how 1234 prints, was read as 1.234 and is now 1234.
- PDF extraction reports a foreign number's national digits that start with the assumed calling code, such as `15123456789` under `phone.region: "US"`, as `not_recoverable`. They were `unparseable`.
- PDF extraction no longer takes a radio group's stored value for an answer when it names none of its buttons. It reads the button that the page shows as selected, or empty when there is none. Some blank government forms store such a value, for example `Yes` on VA Form 20-0995, and extraction reported it as an answer. `inspectAcroFormFields` does the same, and `preserveWhenFilled` no longer takes it for an answer.

### AI Tools

- Structured error `path` arrays parse bracketed array indices (for example `fields.dependents[0].name` -> `["fields", "dependents", 0, "name"]`) via `parseFieldPath`.

### CLI

- Added `asterdoc patch <artifact> [patch-file]` (`--ops`, `--dry-run`, `--json`, `--schema-only`) to atomically apply RFC 6902 JSON Patch operations and validate before writing.
- Added `asterdoc data patch <file>` (`--data`, `--patch`, `--ops`, `--clear`, `--reset`, `--as`, `--given`, `--out`, `--dry-run`, `--json`, `--yaml`) to patch form data incrementally.
- `asterdoc validate --json` includes an RFC 6901 `pointer` alongside `path` on every error and warning, runs all validation phases in one pass, and loads each PDF layer once.
- `asterdoc render --check` no longer reports a foreign phone number as different when the box holds its national digits and the layer's `phone.region` names another plan. It lists the number under `Not compared`.
- `asterdoc data next` prints the label and description of a group of fields inside a list row, before the members of the group. It left them out, so a filler did not see a note such as "Only for a child who does not live with you". In `--json` and `getFillBatch()`, the group is an entry of `rows` with the type `fieldset`, and a member of a conditional group has `conditional`.
- `asterdoc data next` reminds callers to check items under `Warnings` before rendering a `--draft`.

## [0.17.0] - 2026-12-10

Asterdoc 0.17 adds incremental PDF continuation for multi-party handoffs and updates `phone.region` (schema `2026-12-04`) so national-digit boxes work on phone fields that accept every country. It also keeps a party's fields open when a condition depends on another party's unknown answer.

### Highlights

- Schema `2026-12-04` changes what `phone.region` means: the numbering plan a box is written in. It refuses no number, so a PDF that prints only national digits can sit on a phone field that accepts every country, and reading it back assumes the region's calling code.
- Incremental PDF continuation lets a second party stamp their answers onto an already-filled PDF (`asterdoc render --base`, SDK `basePdf` and `preserveRoles`) while leaving the prior party's boxes untouched.
- `asterdoc data extract --data-only` outputs a bare `{ fields, parties }` payload ready for `data next --data` and `render --data`, and handles partial PDFs and single-role computed fields.
- Scoped fills (`as` / `given`) keep a role's fields open when a `visible` condition reads an unknown answer from another party's part, and report outside answers without holding the fill back.
- PDF extraction reads phone parts typed with punctuation (`(503) 555-0139`, `+1`) and full `+` numbers typed inside a national-number box.

### Breaking changes

#### Schemas

- Schema `2026-12-04` keeps the shape of `2026-11-26` and changes the meaning of a layer's or binding's `phone.region`. It no longer refuses a number of another plan, so validation no longer needs the field's `countryCode` to be the region's. A field `countryCode` of another plan than the region, and a region with no numbering plan, still fail. An artifact on `2026-11-26` or earlier loads and migrates with nothing changed. Version 0.16 refuses an artifact that puts `phone.region` on a phone field without `countryCode`, so give such an artifact the new date.

#### Format

- `PHONE_REGION_MISMATCH` is removed. `formatPhone` under `national` or `digits` prints a number of another plan than `region` names in that number's own layout. A region the phone provider does not know is still refused as an option.

#### Render

- A phone part or a `national` or `digits` phone under `phone.region` prints a number of another plan instead of failing with `phone_region_mismatch`.
- `printValuePart` takes no options argument.
- PDF extraction can report a phone as `from_artifact` with `lossy: true`: its calling code was assumed from `phone.region`. Read `lossy` before you rely on the number.
- PDF extraction reads phone parts typed with spaces, brackets, hyphens or dots, such as `(503) 555-0139`, and a country code part with `+`, as their digits. A national number box that holds a full number with `+` is read as that number: `recovered`, with a `reason` that says so. A `recovered` entry can now carry a `reason`.

#### Sessions

- `defaultCallingCode` completes a phone number only when the result is a valid number of that plan, as core does under a field `countryCode`. Other digits are refused as a number with no country code is. A national number with a trunk `0`, such as `020 7946 0958` under `+44`, is now accepted. Change code that relies on the old completion.

### Upgrading from 0.16

1. For a PDF box that prints only national digits on a form that takes foreign numbers, keep the phone field without `countryCode` and set `"format": { "phone": { "region": "US" } }` on the layer or the binding. Set `$schema` to `2026-12-04`.
2. Handle `from_artifact` entries with `lossy: true` in extraction consumers.
3. Update code that imports `PHONE_REGION_MISMATCH`, passes options to `printValuePart`, or relies on the previous `sessions` `defaultCallingCode` completion.

### Types

- `AsterdocRendererContext` adds `preserveWhenFilled` (AcroForm field names whose non-empty values stay untouched in a base PDF) and `allowUnusedMissingFields` (skips missing AcroForm fields in a partial base PDF when no non-empty value writes to them).

### Core

- A phone field states which numbers are allowed in one of two ways. With `countryCode`, only numbers of that plan are allowed, and a number given with no country code is completed in that plan. Without it, every plan is allowed, and a number given with no country code is refused. A layer's `phone.region` never changes which numbers are allowed.
- `completePhoneNumber(number, callingCode)` gives the E.164 number of a phone number written with no country code, when it is a valid number of that plan.
- `RenderOptions` and `RuntimeFormRenderOptions` add `basePdf` and `preserveRoles` to stamp onto an existing filled PDF while preserving prior roles' boxes, including single-role computed (`defs`) fields. `defReads` and `DefReads` are exported.
- In scoped fills (`context.as` / `context.given`), a `visible` condition that reads an unknown answer from another party's part keeps the fill's own field open without demanding it. Values in a `given` part are no longer refused as not applying. `FillBatchWaitingTarget.opens` adds `outside`, and `FillBatchRoles` is exported.

### Render

- Reading a PDF back joins a national number with the field's `countryCode`, as before. On a field without `countryCode`, it joins the digits with the calling code of the binding's `phone.region` when they make a valid number of that plan, reports the entry `from_artifact` and `lossy`, and gives a reason that names the assumed code. Other digits are `not_recoverable`. A whole phone printed `national` or `digits` on such a field gets the same mark. A foreign number whose national digits also form a valid number of the region's plan reads back as a number of that plan; the `lossy` mark is there for this case.
- The fit check measures a `nationalNumber` part, a `countryCode` part, and a `national` or `digits` phone in `phone.region`'s plan only when the field's `countryCode` is the region's. On a field without `countryCode` it measures at any plan, as before.
- PDF rendering honors `preserveWhenFilled` to leave already-filled AcroForm boxes intact during incremental continuation, and `allowUnusedMissingFields` to render onto partial base PDFs.
- PDF extraction supports partial PDFs and falls back to `defs`-bound boxes when direct fields are absent.

### CLI

- `asterdoc render --base <pdf>` stamps onto an existing filled PDF of the form and preserves already-filled boxes belonging to `--given` roles (including single-role `defs` bindings).
- `asterdoc data extract --data-only` writes only the `{ fields, parties }` payload for direct use with `--data`.
- `asterdoc data next` names answers from another person's part (`opens.outside`) that do not hold a waiting field back, and clarifies multi-role and fit-warning guidance alongside `render` and `data validate`.

### AI tools

- The `extract` output describes a calling code assumed from `phone.region` under `from_artifact` and `lossy`.

### Skills

- The `asterdoc` and `asterdoc-fill` skills cover schema `2026-12-04` phone boxes, incremental PDF continuation (`--base`, `--data-only`), `given`-party data retention, and multi-role and fit-warning guidance.

## [0.16.0] - 2026-12-04

Asterdoc 0.16 makes forms easier to fill in one pass and makes PDFs break onto the same pages on every computer. It also moves to TypeScript 6 and pdf.js 6.

### Highlights

- `data next` lists fields that are not open yet with what opens each, so one batch can give an answer and the values it opens.
- Long `data next` listings go to files, so agents can read them whole.
- Fill state flags values given under a "no" and shows how much text prints at a readable size.
- A national phone number is accepted in a field with a `countryCode` and stored as the full international number.
- The Chromium adapter draws text only in supplied fonts and ships Geist as its default.
- PDF previews run on pdf.js 6 and refuse a scanned PDF they cannot decode, instead of leaving out the image.

### Breaking changes

#### All packages

- TypeScript projects need TypeScript 6 or newer. TypeScript 5 is no longer tested. The JavaScript and the exported types did not change for this.

#### Core

- `FillState` requires `underNo`; `FillBatch` requires `underNo` and `waiting.targets`; `BoxCapacity` requires `readableSize` and `charactersReadable`. Add them in code that builds these objects.
- A phone number with no country code is accepted in a field with a `countryCode`, when it is a valid number there, and stored as the full international number. A field with no `countryCode` still refuses it. Change code that relies on the refusal.
- `fieldInputGuidance` gives new text for a `phone` field, one for a field with a `countryCode` and one for a field without. Change code that compares the text.
- The message for a key with a dot, such as `residence.street`, names the right shape. Change code that compares the whole message.

#### Render

- `PdfBoxCapacity` requires `readableSize` and `charactersReadable`. Add them in code that builds this object.

#### CLI

- When the output of `data next` is over 28,000 bytes and does not go to a terminal, its listing is written to files of at most 28,000 bytes in the current folder (a single longer target has a file of its own), named `<form>.fields-N.txt`. With roles or a data file, the name also holds them and a short code. Read the files, or pass `--print` for the old output.
- The `box` line of `data next` reads `room for about 141 characters, at most 186 in very small type (6 pt)`. The first count is at 8 pt, or the box's own size when that is smaller. Update code that reads the line.
- With `--as`, or on a form with one role, `data next` names the most common owner once and leaves its `filled by` line out. Update code that reads the line.

#### React

- `Pages` refuses to paginate text set in a generic family such as `sans-serif` or `system-ui`, because each computer draws it in its own font. Load a font file, for example from an `@fontsource` package, and set the document in its family. The captured plan also carries the faces of fallback families.
- The optional `pdfjs-dist` peer moves from 5.4.296 to 6.5.438, and the painter loads pdf.js's legacy build. Serve `pdfjs-dist/legacy/build/pdf.worker.min.mjs` as `workerSrc`. A worker URL set on the `GlobalWorkerOptions` of `pdfjs-dist` itself no longer reaches the painter, so pass `workerSrc`.
- pdf.js 6 decodes JBIG2 and CCITT fax images in WebAssembly, as it already did JPEG 2000. Serve `pdfjs-dist/wasm/` and pass the new `wasmUrl` to `PdfPages`, `usePdfPages`, or `paintPdfPages`. Without it, a PDF with such an image is refused and shows as an attachment.

#### React PDF

- The Chromium adapter throws `HostFontError` when it would draw any text, including a header or footer band, in a font installed on the rendering computer. That covers a generic family and a character no supplied face covers. Supply a face that covers the text.
- With no faces from `fonts` or the plan, the Chromium adapter sets the document in Geist, shipped as `DEFAULT_FONT_FAMILY` (about 46 KB). Supplied faces set the document in their family when no stylesheet names one, as Takumi already does. Check the page breaks of documents that relied on an installed font.

### Upgrading from 0.15

1. Move TypeScript projects to TypeScript 6 or newer.
2. If you preview PDFs, install `pdfjs-dist` 6.5.438, serve its legacy worker and its `wasm` folder, and pass `workerSrc` and `wasmUrl`.
3. If you lay out pages with `Pages` or Chromium, load a font file for your document and for every script it uses.
4. Add the new members in code that builds fill state, fill batch, or box capacity objects.
5. Update scripts that read `data next` text: read the listing files or pass `--print`.
6. Update code that expects a national phone number to be refused, or that compares phone guidance or unknown-field messages.

### Core

- `FillState.underNo` lists each value given in an item that a "no" leaves out.
- `FillBatch.waiting.targets` describes each target that an open one can open, with what opens it.

### CLI

- On a form that several roles fill, `data next` without `--as` names the roles and says to name the ones the fill is for, and no longer says to fill every open target.
- `data next` lists a value given under a "no" with what the form says about the field, so the filler can check it. A plain "N/A" or "not applicable" is not listed.
- `render --check` ends a clean read back with the number of values that match and says that the PDF needs no second check. It does not say that the answers are right.
- `asterdoc dev` also accepts `@vitejs/plugin-react` 6, next to 4 and 5. Version 6 needs Vite 8.

### React PDF

- With signing markers on, the Chromium adapter no longer hides a variable-weight face behind the braille marker face, which made its text fall back to a host font.

## [0.15.0] - 2026-11-30

Asterdoc 0.15 adds party ownership to form items and lets callers fill the parts assigned to named roles. It also updates the ten Essentials forms and reports how much text each PDF box can hold.

### Highlights

- Schema `2026-11-26` adds `filledBy` to fields, fieldsets, lists, party roles, and annexes. A form can set the default owner.
- Fill for named roles through the SDK, CLI, AI tools, sessions, and Execution API. The fill state shows who owns each item and which rules the fill did not check.
- Essentials bundles version `1.2.0` of all ten forms, including W-9, I-9, and the ACH authorizations.
- PDF fill state reports box capacity and flags values that will not fit. Extraction completes certain missing parts from artifact metadata.
- Agents can search the docs at `/.well-known/search?q={query}` for Markdown passages with links to the full pages.

### Breaking changes

#### Expr

- Expression string literals reject unknown escapes. Escape the backslash when passing a regex escape through a string literal.

#### Render

- PDF extraction adds the `from_artifact` report status and includes those values in `data`. Handle the new status in exhaustive consumers and account for the extra values in downstream comparisons.

### Upgrading from 0.14

1. Fix unknown escapes reported by `asterdoc validate`. Use `[0-9]` for digits or escape the backslash in the expression literal.
2. Update extraction report consumers to handle `from_artifact`. A completed phone number retains the source of its printed part. An inferred party ID has no PDF source.
3. If you use Essentials, check saved inputs against the updated form's `spec` and `safeParseData()`. Load the form with `await w9.load()` or the equivalent export before filling.

### Core

- Set ownership with `.filledBy()` on builders and inspect resolved roles with `formOwnership(form)`. A form that declares any ownership must resolve it for every field, party role, and annex. Older artifacts load with their existing definitions, and migration updates their schema date.
- Set `context.as` to the roles being filled and `context.given` to roles whose parts are already supplied. Scoped fills require answers for their own roles and report rules they could not check. An optional role's fields become available when that party is present. Test cases can use the same context.
- Fill state and fill batches expose PDF box capacity and fit warnings. Layer validation reports coded warnings and checks binding options, optional lists, and names that would print blank.
- Enum and multiselect input can match a single option after edge whitespace is trimmed. Exact matches take precedence.
- Cloning or updating an instance reuses its compiled definition. Each direct call to `compile(form)` returns an independent schema.

### Render

- PDF fit checks account for printed number and money formatting, phone numbering plans, and field-level `MaxLen`. A value that exceeds the actual box still triggers a render error.
- PDF extraction can complete party IDs, names, and partial phone values using the artifact. Use the report to distinguish each recovered value and its source.

### CLI

- `data validate`, `data next`, `data fill`, and `render` accept `--as` and `--given`. `show` and `data next` report owners, and JSON output identifies rules outside the current fill.
- `data next` shows PDF box capacity, list-row pages, and fit warnings. `data validate` reports warning rules and indicates when later checks are pending. `validate` groups warnings and supports `--quiet-warning <kind>`.
- `render --check` compares multi-select values as sets and accounts for values the artifact completes during extraction.
- Telemetry is opt-in through `ASTERDOC_TELEMETRY=1` or the CLI configuration. `asterdoc check` identifies the JSX runtime setting when a React composition fails to load.

### AI tools

- `fill`, `update_fill`, `get_fill_state`, `render`, and `validate_input` accept `as` and `given`. Inspection and fill state expose `filled_by`.

### Sessions

- Set `as` and `given` when starting a session. The roles persist through replay and the view lists rules outside the fill.

### Format

- Country formatting accepts Kosovo as `XK` and recognizes both Macau and Macao for `MO`.

### Skills

- The authoring and filling skills cover role ownership, scoped validation, and using PDF box capacity to plan a fill.

## [0.14.0] - 2026-11-18

Asterdoc 0.14 makes printing predictable: a form loads with `await form.load(...)`, a render check reports up front any valid value a PDF layer cannot draw, and artifact validation refuses prints that would fail for some accepted value. PDF text draws in the standard PDF fonts, phone fields take a `countryCode`, and schema version 2026-11-17 is added.

### Highlights

- `await form.load(definition, { resolver })` is the one way to get a form instance. It reads every PDF layer into a print profile of each field.
- `draft.renderProblems(layer)` is the render check of a layer: each value that overflows its field, does not fit a comb, or has a character the font cannot draw, with code `unprintable`. `render()`, `prepareSeal()` and `seal()` run it first and throw `RenderRefusedError` with the same `problems`.
- PDF text draws in Helvetica, a standard font every viewer has, so nothing is embedded. An artifact may choose Courier for a layer (`"font": "Courier"`) or for one binding (`{ "path": "fields.ssn", "font": "Courier" }`). A layer's TrueType font stays opt-in.
- A phone field takes `countryCode`, the country calling code every number must have (`"1"` for the North American plan). Fill refuses a number of another plan, or one that is not valid in the plan.
- Artifact validation reports a list a PDF layer binds by row that can hold more items than the rows bound, binds rows with a gap, or binds fewer members in a later row, or binds a row at or past its `maxItems`, which never fills. Give the list `maxItems`. Render no longer throws at fill time for too many items.
- Artifact validation reports `country.display` or `region.display` on an address without `"codes": true`, in PDF, text and DOCX layers.
- Artifact validation reports a PDF binding or placeholder that prints `areaCode` or `subscriberNumber` of a phone field without `"countryCode": "1"`, a `phone.region` style on a phone field of another plan, and a money `units` or `cents` part on a field that accepts other currencies or amounts below zero. Each message names the field and what to add. Before, such a form rendered for some data and failed at render for other valid data.

### Breaking changes

#### Schemas

- Schema 2026-11-17 adds `countryCode` to phone fields, and a standard font name (`"Helvetica"` or `"Courier"`) as a PDF layer's `font` and as a binding object's `font`. An artifact on 2026-11-12 or earlier loads with nothing added. If it binds `areaCode` or `subscriberNumber`, or prints a phone under `phone.region` with `national`, `digits` or a part, on a phone field without the matching `countryCode`, `validate` and `npx asterdoc migrate` refuse it and name the field and the code to add.

#### Core

- `a.form(definition)`, `form.from`, `form.safeFrom`, `loadFromObject`, `safeLoadFromObject` and `validateFormData` are removed. Use `await a.form.load(definition, options)` or `await a.form.safeLoad(...)`. A form builder's `.build()` returns the definition; pass it to `a.form.load`. `a.form()` with an argument throws a `TypeError` that names `form.load`.
- `load()` and `safeLoad()` are async and take a string or an object. `runtimeFormFromJSON`, `runtimeBundleFromJSON` and `runtimeContentFromJSON` are async.
- A form with a PDF layer needs its resolver at load. A layer that cannot be read throws `LayerReadError`, naming the file that failed, and a missing resolver throws `UnboundResolverError`.
- A render of valid data that a PDF layer cannot draw throws `RenderRefusedError` before drawing, in place of a `PdfFieldFillError` from the middle of the render. `seal()` and `prepareSeal()` refuse the same way.
- The `bindings` render option is removed, and `render()` refuses an option it does not have. A PDF layer fills from the bindings the artifact declares, the same bindings the render check reads. To change a binding, edit the artifact.
- Artifact validation refuses a phone `countryCode` that no numbering plan has (a country's, or a non-geographic one such as +800), and a default number whose parsed calling code is not the field's `countryCode`. The schema checks only the code's shape.
- Artifact validation refuses a binding to a PDF text or choice field with more than one widget, naming the field and its pages: a value would print in every widget. Split the field in the PDF into one field per widget.
- `validateLayers` and `asterdoc validate` run the render check on the form with no values given: a default, a set of defaults, or constant text a layer cannot draw is an error that names the layer, the PDF field and the cause. Fix the default or the box.
- `validateLayers` and `asterdoc validate` run the full render check on each valid test in `tests`; 0.13 checked only the fonts. A valid test whose values do not print is now an error.
- `form.load` refuses a PDF layer binding key that is not a field of the PDF, with the `PdfBindingKeyError` a render throws.
- `asterdoc generate` for a form writes `schema` and `load<Name>(options)` in place of a constructed instance.
- Artifact validation refuses a bound list without `maxItems` within its bound rows, a place format on an address without `codes: true`, and the prints above. Give the phone field `"countryCode": "1"` (or the region's code), and the money field a two-decimal `currency` and `"min": 0`.
- Artifact validation refuses a default that decides its own visibility: a `visible` condition that reads, directly or through a computed value, a default it shows or hides. The message names the fields; change the default or the condition.
- A runtime form has `givenFields`, the field values given without defaults. Store and fill again from it, not from `fields`.
- `clear(path)` keeps the field empty on purpose (`null`), so its default does not come back; `reset(path)` brings the default back. `fill()` and `update()` take `null` the same way; before, they refused it.
- `parseData()` and `safeParseData()` take the payload `fill()` takes, decide as `fill().validate()` does, take `{ context }` for `today()` and `now()`, and return `{ fields, parties, annexes }`. A hidden `required` field with a default no longer fails as missing.
- A draft's `toJSON()` lists the defaulted keys in `defaulted`, and `runtimeFormFromJSON()` reads it. A draft stored without it treats every stored value as given.

#### Render

- A PDF render refuses, before any value, a layer that prints a phone `areaCode` or `subscriberNumber` on a field without `"countryCode": "1"`, a `phone.region` style or part on a field of another plan, or a money `units` or `cents` part on a field that accepts other currencies or amounts below zero, with `PdfPrintRuleError`.
- `pdfRenderer({ font })` and the `font` option of `createLayerRenderer` are removed. A layer's TrueType font travels with the artifact; `RenderPdfOptions` takes `layerFont` and `standardFont`.
- The font a PDF field itself names (an embedded font, Times-Roman or Courier) is no longer drawn with: the field draws in Helvetica unless the artifact chooses Courier.
- `pdfFontCheck` and `fontCoverage` are removed. The render check does the work.

#### Format

- `PhoneProvider` has `knowsCallingCode(code)`. A custom phone provider must add it.

#### Essentials

- Each essential exports `{ spec, resolver, load() }`. `await w9.load()` returns the form instance.

#### Sessions

- `createAsterdocRuntime` is async and takes `resolver`.

#### AI tools

- `render` decides that a form has no values to render from the values the draft holds, defaults included. A form whose values are all defaults renders from `data` that gives none.
- `fill` and `update_fill` return `data`, the values given without defaults, to pass to the next call, and `values`, which adds the defaults, to show. Before, `data` carried the defaults.
- A form tool loads its form with `form.load`, with the resolver of its `base_url`. `complete` is `draft.isValid()`: the data matches the artifact. The render tool returns the render check's report as `errors`, with `error.code` `render_refused`, when a layer cannot draw the data.
- `artifactFileResolver(artifact, base_url, config)` is exported: the resolver the tools read an artifact's layer files with, for a host that loads the form itself.
- A form tool needs `base_url` for a form with a PDF file layer. Without it, the tool returns `layer_files_unreachable`; a file it cannot read returns `layer_file_unreadable`, and a checksum mismatch `layer_checksum_mismatch`. Layer files are cached per tools config, so a host that serves several tenants gives each its own config.

#### CLI

- `asterdoc data fill --out` writes the values given, without defaults, so the file fills again with each default still a default. `asterdoc data validate --json` returns them as `data` and adds `values`, the values with the defaults that apply. `asterdoc render` and `asterdoc check` render `values`.
- A form whose PDF file is missing fails to load with a message that names the layer and the path.
- `asterdoc data validate` takes `--render-check <layer>`, and `asterdoc render` prints the render check's report when it refuses.
- `asterdoc inspect` lists every widget of a field: a `Pages` column, a list of each widget of a field with several, and `widgets` in `--format json`.
- `asterdoc render --bindings` is removed. A PDF layer fills from the bindings the artifact declares.
- `asterdoc validate` fails a form whose own tests did not run because the form did not load, for example from stdin with its PDF out of reach, and names why. Before, the tests were skipped and the form was valid.

### Upgrading from 0.13

1. Replace `a.form(definition)`, `form.from`, `loadFromObject` and `.build({ resolver })` with `await a.form.load(definition, { resolver })`, and await `load()`, `runtimeFormFromJSON` and `createAsterdocRuntime`. Remove `pdfRenderer({ font })`.
2. Where a caller relied on a render error for a value that does not fit, call `draft.renderProblems(layer)` before the render, or catch `RenderRefusedError`.
3. Store and send back the values given, never the values with defaults: `draft.givenFields` in the SDK, `data` from the AI tools `fill` and `update_fill`, `normalized_input` from the Platform `fill`, `prefill` and `validate`. Show `fields` or `values`, which add the defaults. `asterdoc data fill --out` writes the values given. A field set to `null` is left empty on purpose and gets no default; `reset(path)` brings the default back.
4. Run `npx asterdoc validate` on your artifacts. For each print it names, add the `countryCode`, `currency` or `min` it asks for. Change a default whose field's `visible` condition reads it, directly or through a computed value: validation now refuses it.
5. For each valid test that `npx asterdoc validate` now says does not print, bound the field (a `maxLength` that fits the box), bind its parts, or change the test's values.
6. Run `npx asterdoc migrate <file>` to write the new `$schema`. This step is optional: older dates load upgraded in memory. A 2026-11-12 form that binds a phone `areaCode` or `subscriberNumber`, or prints a phone under `phone.region`, without the matching `countryCode` does not migrate silently: `migrate` and `validate` refuse it, name the field and the `countryCode` to add (step 4), and the form migrates once it has it.

### Core

- `renderProblemReport(problem)` gives a render problem in the one shape the Asterdoc APIs and the AI tools return: `path`, `keyword` `"render"`, `code`, `message`, `layer` and `pdf_field`. The AI tools `render` refusal now carries `keyword`, `layer` and `pdf_field` beside `code`, `message` and `path`.
- `phoneField().countryCode('1')` in the field builders.
- A default applies only while its field applies, and a draft works the defaults out again after each change. Before, `fill()` stored defaults as given values: a field hidden later kept its default and failed `validate()`, and a field shown later never got its default.

### Render

- A PDF box bound to a computed value (`defs.<name>`) reads back as `not_recoverable` when it holds a value and `empty` when it does not, for a checkbox, radio group and dropdown as for a text box. Before, a checked box bound to a def read back as `unparseable`, and `asterdoc render --check` failed.
- `PdfFieldInfo` has `widgets`: each widget's `page` and `rect`. `page` and `rect` stay the first widget's, and `page` is now also found through the page's annotations.
- `readPdfPrintProfile` and `pdfPrintFailures` read a PDF layer's print profile and check data against it.
- `layerPrintProblems(form, bindings, format)` lists the prints of a PDF layer that fail for some accepted value. `BindingTemplate.slots` lists every placeholder of a binding template.

### Sessions

- `FormSession.artifactRef.baseUrl` keeps the base URL of the version a session opened, so a later turn reads that version's layer files, not the latest version's.

### Skills

- The asterdoc skill describes `countryCode`, schema 2026-11-17, `form.load`, the standard PDF fonts and the render check.

## [0.13.0] - 2026-11-16

0.13 lets one PDF field print several values with a binding template, and adds a batch fill path for agents: `fillBatch()`, `asterdoc data next`, `render --draft` and `render --check`, and the new asterdoc-fill skill. It adds schema version 2026-11-12. Artifacts on older schema versions keep loading: the SDK upgrades them in memory, and turns each comma-joined binding into a template.

### Highlights

- A PDF binding can be a template (`{ template: "{{fields.city}}, {{fields.state}} {{fields.zip}}" }`) with format modifiers, `{{#if}}` and `{{#unless}}` blocks, and line breaks for a multi-line field. Fill, the fit check and extraction read it.
- `fillBatch(form, state)` and `draft.getFillBatch()` describe each target open now, with its label, type, options, shape, format and limits, and report unmet rules. `asterdoc data next` prints the same batch, with the PDF page of each field.
- `asterdoc render --draft` renders data that is not complete and lists what is open. `asterdoc render --check` reads the PDF back and compares it with the data.
- A new skill, asterdoc-fill, teaches an agent the fill loop: `data next`, write a batch, repeat, check the data against the facts, render.
- `validate()` names values given for fields that do not apply, and parties whose name a PDF layer does not print. Before, such a form rendered with the value printed, or with the name empty.
- `validateLayers()` checks each test value of a form against the fonts of its PDF layers. A value that no font can draw names the artifact path it comes from.
- `asterdoc inspect` lists the options of a dropdown and of a radio group: the value the PDF stores and the text it shows.

### Breaking changes

#### Schemas

- Schema 2026-11-12 refuses a comma-joined PDF binding such as `"city, state"`. Write a template binding. An artifact on 2026-11-10 or earlier loads with each joined binding turned into the template that prints the same text; `npx asterdoc migrate <file>` rewrites the file.

#### Core

- `validate()` reports a value given for a field hidden by a condition that is not met (`notApplicable`), and a party whose name a PDF layer does not print (`unprintedNames`). `prepareForSigning()`, `seal()` and `asterdoc render` refuse such a form. `fill()` still accepts it. Remove the value, or give the name members the layer prints (such as `firstName` and `lastName`, or `legalName`).
- `validateLayers()` reports a test value that the fonts of a PDF layer cannot draw. Set the layer's `font`, or change the test value.

### Upgrading from 0.12

1. Run `npx asterdoc migrate <file>` on each artifact you store on 2026-11-10 or earlier. This step is optional: older dates load upgraded in memory.
2. Run `npx asterdoc validate` on your artifacts and fix each `notApplicable`, `unprintedNames` and font report.

### Core

- `fillBatch()` and `draft.getFillBatch()`: the targets open now, the count that waits behind unfilled answers, unmet rules, values that do not apply and names that do not print.
- A form that renders a payload computes its defs, so a PDF box bound to a def no longer prints empty.
- A party that can be a person or an organization is read as a person when it gives only `name`; an organization that gives `legalName` prints on a layer that binds `legalName`.
- `PdfFieldFillError` holds `paths`, the artifact paths the field prints, and its message names them.

### Render

- PDF template bindings, and `pdfBindingPages()` in `@asterdoc/render/pdf`, the page each bound field prints on.
- The font advice of a fill error names the `font` of the PDF layer first.

### CLI

- `asterdoc data next <form> [--data <file>] [--layer <name>] [--full] [--json]`.
- `asterdoc render --draft` and `asterdoc render --check`.
- `asterdoc inspect` lists dropdown and radio options and shows which text fields are multi-line.
- A command writes all its output to a pipe before the process ends. Before, output over 64 KB to a pipe was cut on macOS with exit code 0.
- The update notice goes to stderr, and only when stderr is a terminal.

### Skills

- New asterdoc-fill skill.
- The asterdoc skill (0.13.0) describes template bindings and schema 2026-11-12.

## [0.12.0] - 2026-11-10

0.12 lets a form choose how each value prints: a country as its code or its name, a phone in one of several styles, an identifier with or without its mask, any part of a date, phone or amount. It adds check-digit rules, sensitive values, test cases inside artifacts, and verified template checksums, and a new schema version, 2026-11-10. Artifacts on older schema versions keep loading: the SDK upgrades them in memory.

### Highlights

- A `format` on any layer that prints values (PDF, text, Markdown, HTML, DOCX, React), on a single PDF binding (`{ path, format, part }`), on a template placeholder (`{{ fields.phone | phone=national }}`) or on a React element. With no format, output is the same as in 0.11.
- New `country` and `region` field types, `codes: true` on addresses, and `mask` on text fields. Input in names, codes or formatted text is stored as one canonical value, and agents get candidates when an answer is ambiguous.
- Rules can check identifiers with `checkDigit` (Luhn, ISO 7064 MOD 97-10 and MOD 11-2, Verhoeff, Damm) and `weightedMod`, use `substring`, `charAt` and `split`, and attach their failure to field `paths`.
- Fields can be `sensitive`: rule explanations and AI tool errors print `[redacted]` with the value's kind and length.
- An artifact can carry its own `tests`, run by `runTests()` and `asterdoc validate`.
- Render and seal verify layer and font checksums, and a seal records the definition's `contentHash`.
- Older schema versions upgrade in memory on load, so no artifact needs to be migrated or republished.

### Breaking changes

#### Core

- `assertCurrentSchemaVersion` is removed. An artifact on an earlier schema version now upgrades in memory on load. To refuse every version but the current one, call `upgradeArtifact(artifact, { required, strictSchema: true })`, which throws the same `SchemaVersionError`.
- Render and seal check a file layer's `checksum`, and its font's, against the bytes the resolver returns, and throw `LayerChecksumError` (layer, path, expected and actual digest) when they differ. A layer with no checksum renders as before.
- A runtime's `toJSON()` writes a copy of the definition as it was read, at its own `$schema`, while the definition it was filled from is unedited; otherwise, and for a definition made in memory, it writes the definition with the current `$schema`. A restore keeps the content hash.
- A definition string or property name with an unpaired UTF-16 surrogate is a validation issue at its path, and reading such a definition fails.
- A runtime's definition (`form`, `document`, `checklist`, `bundle`) is a frozen snapshot taken at fill or prepare: writing to it throws. Edit the authoring definition and fill again.
- An instance's `migratedFrom` is `undefined` once its definition is edited after it was read. A definition read from a file and edited to hold a value with no JSON form throws `DefinitionNotJsonError` from `clone()` and `contentHash()`.
- Every framework package needs Node 20 or later (`engines.node` was `>=18`): render and seal use `globalThis.crypto`. The AI integration packages (`ai-sdk`, `ai-tools`, `tanstack-ai`, `mastra`) keep their Node 22 requirement.

### Upgrading from 0.11

1. Use Node 20 or later for the framework packages.
2. Replace `assertCurrentSchemaVersion` with `upgradeArtifact(artifact, { required, strictSchema: true })` where you must refuse older schema versions.
3. Run `asterdoc validate` on your artifacts: a layer or font whose `checksum` no longer matches its file now fails render and seal. Correct the checksum or the file.
4. Edit an artifact's authoring definition, not a runtime's: a runtime's definition is frozen.

### Other changes

#### Schemas

- Schema version `2026-11-10`. Every change is additive to `2026-11-06`, and artifacts on older dates are upgraded on load. A date newer than the SDK knows fails with "newer than this SDK knows; update @asterdoc/core".
- `format` on every layer kind that prints values, with `country`, `region`, `phone`, `choice`, `boolean`, `person`, `text.mask`, `case`, `locale`, and `money.fractionDigits` and `useGrouping`. `money.currencyDisplay` is optional.
- A PDF binding can be an object, `{ path, format?, part? }`.
- Field types `country` (ISO 3166-1 alpha-2) and `region` (full ISO 3166-2 code, optional `country` constraint). `codes: true` on `address` fields, `mask` on `text` fields, and `sensitive` on fields.
- Rule `paths`, and a form `tests` section.

#### Expressions

- `checkDigit(value, algorithm)` for `luhn`, `mod97-10`, `mod11-2`, `verhoeff` and `damm`; `weightedMod(value, weights, modulus)`; and the string tools `substring`, `charAt` and `split`, which count UTF-16 code units.

#### Format

- `@asterdoc/format/phone` (libphonenumber-js) and `@asterdoc/format/regions` (ISO 3166-2 subdivisions with English names) are lookup providers. A formatter from `createFormatter()` carries neither; the default formatters of the SDK, render, CLI and `@asterdoc/react-pdf/formatter` carry both.
- Country normalization, region lookup and mask parsing, with structured outcome codes (`ambiguous_country`, `unknown_region`, `mask_mismatch` and others).
- `MoneyFormatOptions` takes `fractionDigits` and `useGrouping`.

#### Render

- PDF, text and DOCX layers print each value with its layer, binding and placeholder formats. A format that cannot print a value throws `ArtifactFieldFormatError`, with the code in `issues[].code`.
- Template placeholders take format modifiers, `{{ path | key=value }}`, checked with the template.
- A PDF binding can print one `part` of a date, phone, amount or masked value.
- The fit check measures the widest value a format can print. Reading a filled PDF back marks a value `lossy` when its format dropped information.

#### Core

- `canonicalizeFieldValue`: `country`, `region`, `codes: true` address and masked fields are stored canonical on every write path. `validateFieldInput` returns the outcome code and candidates, and `fieldInputGuidance` and `placeDisplayNames` help agents ask for and show these values.
- A failed rule attaches to its `paths`, and its id is the stable code. A failed rule's explanation prints the values it read, with sensitive values redacted unless `explain: { raw: true }`.
- `runTests()` runs an artifact's test cases; each can set `context.asOf`.
- `DraftForm.render({ require: 'complete' })` refuses a draft with an error-severity failure.
- `contentHash()` on every artifact instance and runtime: the `sha256:` digest of the RFC 8785 canonical JSON of the definition as stored, at the schema version it declares. `canonicalJson` and `contentHashOf` are exported.
- `verifyLayerChecksum` is exported: it checks bytes against a layer's or font's declared checksum the way render and seal do, and throws `LayerChecksumError` on a mismatch.
- A form seal records `integrity`: `contentHash`, `sdkVersion`, `migratedFrom`, and `uncovered`, the content the hash leaves out (a layer file or font with no checksum, a React module, a renderer or adapter supplied at seal time). `sealBundle` records the bundle's and each artifact part's, lists every annex supplied as bytes, and reads the bundle at the current schema version.

#### Sessions

- Coercion gets the whole field and the session's locale, so country, region and masked answers are stored canonical, and refusals keep their outcome code.

#### AI tools

- Fill tools store a place name as its code and return candidates for an ambiguous or unknown answer. Results carry `display` and `lossy` beside the stored data. Sensitive values are redacted in tool errors.

#### React

- A React layer's `format` and an element's `format` on the printing hooks; `createValueFormatter` and `formatByType`. The browser default formatter carries no phone or regions provider, so neither ships in a browser bundle unless you add it.

#### React PDF

- `@asterdoc/react-pdf/formatter`: a formatter with every lookup provider. The PDF renderer and its check apply layer and element formats.

#### Essentials

- The bundled forms are at version 1.1.0, on schema `2026-11-10`: ACH routing numbers pass the ABA check, account numbers, SSNs, EINs, ITINs and identity document numbers are sensitive, and each form carries its own test cases.

#### CLI

- `asterdoc validate` runs an artifact's test cases, and warns when a test sets a sensitive field.
- `asterdoc validate` says what a missing checksum on a layer file or font costs: render and seal cannot verify it, and the content hash does not cover it.
- `asterdoc data template` knows the `country` and `region` field types.

## [0.11.0] - 2026-11-07

0.11 makes filled PDFs more faithful to the form: dates print in the box's own pattern, foreign addresses print, and XFA forms show their filled fields. It adds schema version 2026-11-06, and the CLI now needs Node 24.14 or later.

### Highlights

- A PDF layer can declare `format.date.pattern` (`MM/DD/YYYY`, `DD/MM/YYYY` or `YYYY-MM-DD`). Fill prints every date in it, and extraction reads it back by the same pattern.
- An address in a country with no address layout prints in the generic layout, in place of stopping the render.
- Filling a PDF removes its XFA form, so every viewer shows the filled fields.
- The CLI uses Node's built-in fetch and proxy support. It honors `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`, and no longer depends on undici.

### Breaking changes

#### Schemas

- The current schema version is `2026-11-06`. The SDK loads only artifacts on it: run `asterdoc migrate` on artifacts on `2026-10-28`.

#### CLI

- `@asterdoc/cli` and `asterdoc` need Node 24.14 or later.

### Upgrading from 0.10

1. Use Node 24.14 or later for the CLI.
2. Run `asterdoc migrate <path>` on your artifact files. The step from `2026-10-28` changes only `$schema`.
3. Install registry artifacts again to get their versions on `2026-11-06`. The public registry lists only those.

### Other changes

#### Format

- Exports `UNSUPPORTED_COUNTRY_LAYOUT`, the code a formatter gives for a country with no address layout.

#### Render

- A fill that drops an XFA form writes the PDF whole, so no XFA bytes and no earlier revision stay. A template without XFA is still filled as an incremental update.
- `writePdf` records each object's own generation number in the cross-reference table.

## [0.10.0] - 2026-10-31

0.10 renames the builder namespace from `p`, which stood for Paradoc, to `a`, for Asterdoc. Nothing else in the API or the artifact format changes.

### Highlights

- Build artifacts with `a`: `import { a } from "@asterdoc/sdk"`, then `a.form()`.

### Breaking changes

#### Core

- The builder namespace is now `a`, for Asterdoc. Import `{ a }` from `@asterdoc/core` or `@asterdoc/sdk` and write `a.form()`, `a.field.text()` and `a.party()`. `p` is removed.
- `asterdoc generate` and the code generator write `a.<kind>(schema)` modules.

### Upgrading from 0.9

1. Rename the `p` import to `a`, and each `p.` call to `a.`.
2. Run `asterdoc generate` again for generated artifact modules.

From Paradoc 0.8, first do the 0.9 `Upgrading from 0.8` steps with `0.10.0` in place of `0.9.0`, then these steps.

## [0.9.0] - 2026-10-29

Paradoc is now Asterdoc. 0.9 renames the packages, the CLI, the project files and the hosts, and starts a new schema history at `2026-10-28`. The artifact format is the same as in Paradoc 0.8.

### Highlights

- The packages are `@asterdoc/*`. The CLI is `@asterdoc/cli`, or the `asterdoc` package, and the command is `asterdoc`.
- Schemas are at `https://schema.asterdoc.com`. The current version, `2026-10-28`, has the same shape as Paradoc's `2026-10-02`.
- Hosts move from `*.paradoc.dev` to `*.asterdoc.com`. The documentation is at `docs.asterdoc.com` and the public registry is at `public.asterdoc.com`.
- The source is at `github.com/asterdoc/asterdoc`.

### Breaking changes

#### All packages

- Each `@paradoc/*` package is now the `@asterdoc/*` package with the same name. The `@paradoc/*` packages get no more releases.

#### Schemas

- The schema host is `schema.asterdoc.com`, and `SCHEMA_VERSIONS` starts again at `2026-10-28`. The Paradoc versions and their migration steps are removed, so a `schema.paradoc.dev` address reads as `unknown-version`.
- A signature `timestamp` and a lock file `installedAt` must include seconds.

#### CLI

- The command is `asterdoc`, from `@asterdoc/cli` or the `asterdoc` package. It replaces `paradoc` from `@paradoc/cli` or `paradoc-cli`.
- A project uses `asterdoc.json` and `.asterdoc/`, and user settings are in `~/.asterdoc/config.json`.
- Environment variables start with `ASTERDOC_` in place of `PARADOC_`: `ASTERDOC_SCHEMA_URL`, `ASTERDOC_NAMESPACE`, `ASTERDOC_NO_UPDATE_CHECK`, `ASTERDOC_TELEMETRY_DISABLED`, `ASTERDOC_TELEMETRY_URL` and `ASTERDOC_TELEMETRY_DEBUG`.

#### React

- The document root has the class `asterdoc-document` in place of `paradoc-document`.

#### Agent skills

- The skills are `asterdoc` and `asterdoc-react`, from `github.com/asterdoc/asterdoc`.

### Upgrading from 0.8

1. Replace each `@paradoc/*` dependency with the `@asterdoc/*` package of the same name at `0.9.0`, and change the imports.
2. Remove `paradoc-cli` or `@paradoc/cli`, and install the CLI with `npm install -g asterdoc`.
3. In each project, rename `paradoc.json` to `asterdoc.json` and `.paradoc/` to `.asterdoc/`. Move `~/.paradoc/config.json` to `~/.asterdoc/config.json`.
4. Rename each `PARADOC_*` environment variable to `ASTERDOC_*`.
5. If an artifact is older than Paradoc's `2026-10-02`, bring it to `2026-10-02` with `paradoc migrate` from Paradoc 0.8. Then run `asterdoc migrate <files> --from 2026-10-28`. It changes only `$schema`, to `https://schema.asterdoc.com/2026-10-28.json`.
6. Change registry URLs and links from `*.paradoc.dev` to `*.asterdoc.com`, and publish your hosted artifacts again after step 5.
7. Install the agent skills again from `github.com/asterdoc/asterdoc`.

### Other changes

#### CLI

- `undici` and `vite` move to patched releases.

## [0.8.0] - 2026-10-19

Paradoc 0.8 gives registries editions and versions. A registry manifest now lists every release of an artifact with its checksum, and the CLI and AI tools can ask for one edition or version.

### Highlights

- `paradoc add @ns/name[/edition][@version]` installs one release, checks its SHA-256, and records the edition and version in `.paradoc/lock.json`.
- `get_artifact` and registry sources in the AI tools take `edition` and `version`, and the output names the release that was read.
- `paradoc registry compile` builds a registry from `registry.config.json`: one manifest and a folder for each release.

### Breaking changes

#### Registries

- The registry manifest (`registry.json`) lists `currentEdition` and `editions`, or `latestVersion` and `versions`, for each item. `artifactsPath` and the item `path` are removed. Paradoc 0.8 cannot read an older manifest, and 0.7 cannot read a new one.

#### CLI

- `paradoc registry make` writes `registry.config.json` and no longer takes `--artifacts-path`. `registry catalog add`, `catalog remove` and `compile` read that file: `-r, --registry` is now `-c, --config`, and `catalog add` has no `--yes`.
- `paradoc check` takes `tsx` from your project, which halves the CLI install. Without it, the command stops and prints the install line.

#### AI tools

- `fetchRegistryItem`, `fetchRegistryItemResponse` and `buildArtifactItemUrl` are removed.
- The `get_registry` output has no `artifacts_path` or item `path`. Each item lists its editions and versions.

### Upgrading from 0.7

1. If you host a registry, run `paradoc registry make`, add your artifact files to `registry.config.json`, and run `paradoc registry compile`. Host the output in place of the old `registry.json` and `r/` folder, and upgrade its clients to 0.8 at the same time.
2. Replace calls to the removed AI tools registry functions with `fetchRegistryArtifact`.
3. Run `npm install -D tsx` in a project that runs `paradoc check`.

### Other changes

#### Schemas

- New exports resolve a release from a manifest (`resolveRegistryRelease`, `listRegistryReleases`), parse and format registry references, and compare versions by SemVer precedence.
- A lock file entry can record an `edition`.

#### Core

- An empty string no longer satisfies a required field or annex, so fill state keeps it open and validation reports it as missing.

#### CLI

- `paradoc search` shows every edition and version of an artifact.
- A reference to an edition or version the registry does not list fails and names the ones it does list.

## [0.7.1] - 2026-10-08

Paradoc 0.7.1 fixes problems that real models hit with the AI tools. Renders no longer report a blank file as success, registry calls can rely on the configured default registry, and the Mastra adapter passes free-form JSON through intact.

### Highlights

- `render` refuses a form or checklist with no values instead of returning a blank file. Set `blank: true` to render a blank copy on purpose.
- `registry_url` is optional. A call without it uses `defaultRegistryUrl`.
- `get_fill_state` returns typed targets, exported as `FillTarget` and `FillItemState` from every adapter.
- Mastra tools keep `data`, `patch` and `artifact` inputs, so OpenAI models no longer send `null` for them.
- The documentation has separate Docs and Reference tabs, and the AI agents section is rewritten as task guides.

### Other changes

#### AI tools

- `render` with missing, `null` or empty `data` for a form or checklist returns `success: false` with `missing_data`. If you render blank copies, pass `blank: true`.
- A registry call with no `registry_url` and no `defaultRegistryUrl` fails with `missing_registry_url`.
- The `get_fill_state` output schema types `open_required`, `open_optional`, `blocked`, `done`, `candidates` and `next`.

#### Core

- Progressive validation refuses an array for a party role with `max` 1. Pass one party object.

#### Adapters

- `@asterdoc/mastra` creates its tools with `strict: false`.
- `@asterdoc/ai-sdk`, `@asterdoc/mastra` and `@asterdoc/tanstack-ai` export the `FillTarget` and `FillItemState` types.

## [0.7.0] - 2026-10-08

Paradoc 0.7 records who issued a form and which edition an artifact encodes, and lets bundles address registry artifacts by edition and version. It also adds PDF digital-signature helpers and per-overlay fonts to the renderer.

### Highlights

- Artifacts carry an optional `issuer` and `edition` (`key`, `label`, `date`, `effectiveFrom`), and `code` is the form number as the issuer prints it.
- Registry coordinates take the form `@org/repo/name[/edition][@version]`, with helpers to parse and format them.
- `@asterdoc/render/pdf` can prepare, embed and read a PDF digital signature.
- PDF text overlays can each use their own font, and `pdfFontMetrics()` reports whether a font can draw a string and how wide it is.
- `paradoc migrate` moves artifacts to schema `2026-10-02`.

### Breaking changes

#### Schemas and artifacts

- Schema `2026-10-02` removes `releaseDate`. Record the issuer and edition with `issuer` and `edition` instead.
- A registry bundle item's `slug` is only the address `@org/repo/name`. Edition and version move to the new `edition` and `version` fields. Edition keys cannot be `current`, `latest`, `editions`, `tags` or `diff`.
- The hosted `2026-09-24` schemas are removed from `schema.paradoc.dev`. Run `paradoc migrate` to move files to `2026-10-02`.

#### Core and SDK

- The builders drop `.releaseDate()` for `.issuer()` and `.edition()`. `.registry(key, coordinate, include?)` takes a full three-segment coordinate and throws a `TypeError` on any other value.

#### Essentials

- Each form's `spec` has a top-level `issuer` instead of `metadata.issuer`, and `metadata.sourceUrl` is removed.

### Upgrading from 0.6

1. Run `paradoc migrate <file-or-directory> --dry-run`, review the changes, then rerun without `--dry-run`. The step removes `releaseDate` and moves a slug's `@version` into `version`.
2. Correct by hand any registry slug that is not `@org/repo/name[@version]`, such as `@asterdoc/essentials/tax/w-9@1.0.0`. The migration stops on it.
3. Replace `.releaseDate()` with `.issuer()` and `.edition()`, and pass full `@org/repo/name` coordinates to `.registry()`.
4. Read `issuer` from an essentials form's `spec` instead of `spec.metadata.issuer`.

### Other changes

#### Schemas and types

- `@asterdoc/schemas` exports `parseArtifactCoordinate`, `formatArtifactCoordinate`, `ArtifactCoordinateSchema`, the edition and version selector schemas, and the reserved edition keys. `@asterdoc/types` exports `ArtifactEdition`.

#### Core

- `sealBundle` refuses a part whose edition differs from the edition its bundle item declares.

#### Render

- `preparePdfSignature`, `signedBytes`, `embedPdfSignature` and `readPdfSignature` sign a PDF with a container from any signing service.
- A text overlay takes its own `font`, and `pdfFontMetrics(font)` returns `canDraw` and `width`.
- Rendering on a page that an earlier render drew on keeps the earlier fonts and images.

#### CLI

- `paradoc show` prints the issuer and edition, and shows registry bundle items as full coordinates. `paradoc new --code` sets the issuer's form number.
- The CLI sends all telemetry to `telemetry.paradoc.dev`. Public-registry installs send a `directory.installed` event in the same batch, and nothing goes to `tasks.paradoc.dev`. `PARADOC_TELEMETRY_URL` points the CLI at another telemetry origin, such as `https://telemetry-dev.paradoc.dev`.

#### AI tools

- `inspect_artifact` returns the artifact's issuer and edition.

## [0.6.1] - 2026-09-28

Paradoc 0.6.1 tightens prerelease schema distribution and makes the documentation easier for people and agents to discover. It also publishes a reusable service-layer boundary for projects using the Paradoc ESLint configuration.

### Highlights

- `@asterdoc/schemas` now packages only the current dated schema set and live-root schemas, while older prerelease schemas remain available through Git history.
- The documentation publishes a permanent page for each release alongside the latest changelog index.
- Canonical URLs, a generated sitemap, and improved Markdown responses make documentation routes easier for search engines and agents to discover.
- `@asterdoc/eslint-config/service-boundary` enforces API-free service modules by preventing imports from co-located contracts and `@shared/api-kernel`.

### Other changes

#### Documentation

- Public navigation no longer advertises the hosted MCP reference; AI guidance directs developers to the published adapter packages for in-process tools.
- Sidebar and content-grid behavior is more consistent across documentation pages.

## [0.6.0] - 2026-09-25

Paradoc 0.6 turns documents into a complete application surface: compose them in React, migrate versioned artifacts, extract filled PDFs, and seal multi-document packets. It also tightens public contracts across the SDK, CLI, rendering, sessions, and AI adapters.

### Highlights

- Dated schemas and `paradoc migrate` make artifact upgrades explicit, reviewable, and reversible with `--dry-run`.
- React layers, live `paradoc dev` previews, `paradoc check`, and the copyable component registry provide an end-to-end document composition workflow.
- `sealBundle` prepares and seals multi-part packets with one canonical PDF, packet-wide signer mapping, and part-level provenance.
- PDF rendering now embeds fonts, follows AcroForm appearance settings, rejects encrypted inputs, and can extract filled values back into artifact data.
- Templates and artifact logic share `@asterdoc/expr`, including typed conditions, list aggregates, party data, and row-aware expressions.
- `@asterdoc/format` replaces serialization with locale-aware formatting shared by text, DOCX, PDF, and React output.
- AI SDK, TanStack AI, and Mastra adapters expose the same validated document operations, including extraction and progressive filling.

### Breaking changes

#### Schemas and artifacts

- Artifact files must use the current dated `$schema`; run `paradoc migrate` before loading older, undated, or unversioned files.
- Signing fields now live only in `signatures`; migrate legacy `signatureBlocks` and `anchorBlocks` to signature slots.
- Field, party, option, and config schemas reject unknown keys; correct misspellings instead of relying on dropped properties.
- The marker placement literal is `flow`, not `auto`; the migration rewrites existing slots.

#### Core and SDK

- Import the builder namespace as `p` instead of `para`.
- `fill()` and `safeFill()` are progressive; replace partial-fill APIs with `fill()` followed by `update()`.
- Bind file resolvers when constructing or loading an artifact, not in `render()`, `seal()`, or bundle operations.
- Pass a `SealAdapter` through `seal({ adapter })`; the legacy `Sealer` overload and formal-signing aliases are removed.
- Replace `DraftForm.setField()` and `updateFields()` with `draft.update({ fields: ... })`.
- Custom renderers must read `parties`, `annexes`, `signers`, `captures`, and `defs` beside `data.fields`.

#### Rendering and React

- Import PDF runtime APIs from `@asterdoc/react-pdf`; `@asterdoc/react` now contains the headless React runtime and discovery APIs.
- Text and DOCX templates must use full paths such as `{{fields.name}}`; binding aliases are supported only on PDF file layers.
- PDF bindings now fail on missing fields, invalid roots, and malformed qualifiers; use AcroForm field names as keys and Paradoc paths as values.
- Replace legacy template helpers and Handlebars context paths with artifact expressions, `item`, `parent`, and `index(item)`.
- Application styles own typography; remove `fontFamily` tokens and registered package font families.
- Remove PDF signature rendering options and deprecated SDK renderer wrappers; use built-in rendering or `@asterdoc/render` subpaths.

#### CLI, sessions, AI, and resolvers

- The CLI, `@asterdoc/ai-tools`, `@asterdoc/ai-sdk`, and `@asterdoc/tanstack-ai` require Node.js 22 or newer.
- Invoke the CLI as `paradoc`; the `para` binary is removed.
- Configure every registry explicitly; the CLI no longer falls back to a default registry.
- Session projections now include annexes and richer party state; persist events directly instead of using the removed spine adapter.
- Use the unified `@asterdoc/ai-tools` operation contracts and renamed validation outputs.
- Import resolvers from `@asterdoc/resolvers/fs`, `/http`, or `/memory`; the package root exports nothing.
- Replace `@paradoc/serialization` with `@asterdoc/format` and pass a formatter through render context.

### Upgrading from 0.5

1. Upgrade CLI and AI runtimes to Node.js 22 or newer.
2. Run `paradoc migrate <file-or-directory> --dry-run`, review the schema and signature-slot changes, then rerun without `--dry-run`.
3. Rename `para` imports to `p`, bind resolvers when artifacts are constructed, and replace removed draft and fill helpers.
4. Install `@asterdoc/react-pdf` for React PDF rendering, checking, or Chromium output and update imports from `@asterdoc/react`.
5. Replace template binding aliases and helpers, then run `paradoc validate` and `paradoc check` across the migrated project.

### Other changes

#### Core, schemas, and sessions

- Builders cover every schema key, and validation reports schema versions, file references, template expressions, signing slots, and PDF bindings earlier.
- List aggregates, typed party expressions, row references, progressive checklists, annex commands, and rule IDs improve guided form completion.
- Bundle rendering preserves nested parts, while sealing and finalization enforce signer, capture, and required-slot integrity.

#### Render, React, and components

- PDF fill and extraction support embedded fonts, Unicode strings, comb fields, multiline values, overlays, page selection, flattening, and merging.
- React documents add pagination, page furniture, explicit breaks, application fonts, right-to-left output, annex images, and packet previews.
- The `@paradoc` component registry ships document components and complete blocks for invoices, engagement letters, purchase orders, and vendor packets.
- Formatters add selection, rating, contact, temporal, money, party, attachment, and signature output with locale fallbacks and structured issues.

#### CLI, SDK, and AI

- `paradoc migrate`, `data extract`, `dev`, and `check` cover schema upgrades, PDF recovery, live composition previews, and static composition checks.
- CLI validation accepts multiple artifacts, validates project files and data through core, and preserves installed layer dependencies and checksums.
- AI adapters share bounded model output, validated inputs and outputs, fill-state inspection, updates, rendering, and extraction.
- `hostedSealAdapter` uses the served conversion route, supports cancellation, and reports structured conversion and response errors.

#### Packages

- `@asterdoc/react`, `@asterdoc/react-pdf`, `@asterdoc/format`, and `@asterdoc/mastra` join the public framework.
- `@asterdoc/resolvers/http` safely resolves file-backed layers beneath a base URL in any runtime with `fetch`.
- Essentials artifacts and examples use current schemas, signature slots, formatter behavior, and rendering limits.

## [0.5.0] - 2026-08-10

Paradoc 0.5 introduces a single signature-slot model and a dependency-light placement engine for preparing documents before signing.

### Highlights

- Layers declare a unified `signatures` map for marker, anchor, or absolute signature placement.
- `prepareSeal()` returns the exact pre-flatten PDF, resolved fields, provenance, and warnings without changing form state.
- The built-in PDF locator resolves signature markers and anchor text without a PDF rendering engine.
- Pure byte converters such as `hostedSealAdapter` work with anchor-based sealing without extra placement configuration.

### Breaking changes

#### Core and types

- `SealingRequest.options` is removed; stop passing its unused `renderer` or `format` keys.

### Other changes

#### Schemas and render

- Schema version `2026-08-10` adds signature slots while keeping the published `2026-08-06` schemas available.
- `SealOptions.locate` allows a custom placement locator when the built-in PDF locator is not suitable.
- PDF parsing resolves indirect stream lengths, preserving content from PDFs written by LibreOffice.

## [0.4.0] - 2026-08-06

Paradoc 0.4 consolidates rendering into one dependency-light package and makes MIME-selected rendering the default across the framework.

### Highlights

- `@asterdoc/render` renders text, Markdown, HTML, PDF, and DOCX layers through one public package.
- Form rendering and sealing select built-in renderers by MIME type while preserving custom renderer overrides.
- Recursive list fields work across builders, schemas, validation, serialization, and rendering.
- Sealing can flatten PDFs locally and delegate non-PDF conversion through an adapter.

### Breaking changes

#### Render

- Replace `@paradoc/renderers` and the format-specific renderer packages with `@asterdoc/render` and its `/text`, `/pdf`, and `/docx` subpaths.

### Upgrading from 0.3

1. Update renderer imports and remove dependencies on `@paradoc/renderer-text`, `@paradoc/renderer-pdf`, and `@paradoc/renderer-docx`.

### Other changes

#### Schemas

- Schema version `2026-08-06` becomes current while the published `2026-01-01` schemas remain available.
- Rendering and e-signing paths no longer require the previous heavy PDF, DOCX templating, and Handlebars dependency stack.

## [0.3.0] - 2026-06-19

Paradoc 0.3 adds a purpose-built expression language and publishes the deterministic session engine for guided form completion.

### Highlights

- `@asterdoc/expr` provides a typed parser, evaluator, and artifact-aware checker with exact decimal and temporal values.
- `@asterdoc/sessions` provides an event-sourced, storage-agnostic form-completion engine.
- Fill state reports one visibility and requirement status, transitive blockers, and the next field in dependency order.
- The SDK exposes expression APIs through `expr`, including parsing, checking, and `Decimal`.

### Other changes

#### Core

- Artifact logic runs on `@asterdoc/expr`, and hidden fieldsets now hide their full subtree.
- The `expr-eval-fork` dependency is removed.

## [0.2.0] - 2026-05-19

Paradoc 0.2 adds labeled enum choices and source-language metadata across artifacts, schemas, builders, and CLI workflows.

### Highlights

- Enum and multiselect options use `{ value, label? }`, allowing display labels without changing stored values.
- Artifacts can declare a BCP 47 source language through `language`.
- Shared artifact methods expose the artifact `code`.

### Breaking changes

#### Types and schemas

- Replace primitive enum arrays with `EnumOption[]`; multiselect defaults now contain option values rather than option objects.

### Upgrading from 0.1

1. Rewrite enum options as `{ value, label? }` and keep multiselect defaults as the selected primitive values.

### Other changes

#### CLI and schemas

- CLI fill, validation, and template commands understand labeled options.
- Published per-form JSON schemas are regenerated without the stale non-standard `id` property.

## [0.1.1] - 2026-05-08

This patch expands signature blocks and corrects rendering and schema behavior for common field values.

### Highlights

- Signature blocks support `capacity` and `printed_name`, with matching text and PDF helpers.
- PDF rendering handles multiselect arrays in qualified checkbox bindings.
- Address-region schema and rendering behavior are corrected.

### Other changes

#### Packages

- All public packages remain on the same 0.1.1 lockstep version.

## [0.1.0] - 2026-04-28

The first public Paradoc release establishes documents as typed, machine-readable artifacts for applications and AI agents.

### Highlights

- Typed builders define forms, documents, checklists, bundles, parties, fields, annexes, and output layers.
- Core validation checks artifact definitions and filled data against shared Zod and JSON Schema contracts.
- Text, PDF, and DOCX renderers produce multiple outputs from the same artifact definition.
- `@asterdoc/sdk` provides the all-in-one framework entry point, with CLI and AI adapter packages alongside it.
- The published packages support Node.js 18 and are released in lockstep under the MIT license.
