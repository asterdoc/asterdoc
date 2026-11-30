# Changelog

All notable changes to Asterdoc (named Paradoc through 0.8). Packages are versioned in lockstep.

## [Unreleased]

### Breaking changes

- Expr: a string literal refuses an unknown escape, so an expression that was accepted before is now an artifact error. Before, the backslash was dropped, so `matches(x, '^\d\d$')` matched the letters `dd` and not digits. Now the parse fails with a syntax error that names the escape, and `asterdoc validate` reports it at the rule. The known escapes are `\n`, `\t`, `\r`, `\\`, `\'` and `\"`. To fix a rule, write `\\d` in the expression, or use the class `[0-9]`.

- Extraction reports have a new entry status, `from_artifact`, and `data` holds those values. Code that handles each status must handle it: a value the PDF holds in part, such as a phone with its national number, keeps its box in `sources`; a member no box prints, such as a party `id`, has none. See Render.

### Core

- Schema 2026-11-26 adds `filledBy` to a form, a field (a fieldset and a list included), a party role and an annex: the party role that gives the item, a list of roles of which one gives it, or `null` for an item that no party gives. A field with no `filledBy` takes the one of the nearest fieldset or list above it, then the form's; a party role and an annex take their own or the form's. A form that states `filledBy` anywhere must resolve one for every field, party role and annex, and each role it names must be a party role of the form: `validate` names each item that fails. The builders have `.filledBy()`, and `formOwnership(form)` returns the resolved owners.
- Nothing changes for an existing artifact until it adds `filledBy`. A form with none has no owners and fills as before. An artifact on 2026-11-17 or earlier loads with nothing added, and `npx asterdoc migrate` writes only the new `$schema`: the step never guesses an owner.
- A fill can name the party roles it is for: `form.fill(data, { context: { as: ['serviceMember'] } })`, also on `safeFill`, `parseData` and `safeParseData`. With no roles named, every part can be filled and the form is checked as a whole, as before. With roles named, on a form that states `filledBy`, only the items of those roles are demanded, and `validate()` refuses a value in the part of another role: `fields.certifyingOfficialTitle: This field belongs to Certifying Official (certifyingOfficial), and this fill is for Service Member (serviceMember). Remove the value, or fill for certifyingOfficial too.` The roles stay with the draft through `update()`, `toJSON()` and `runtimeFormFromJSON()`.
- A fill that names its roles can also name given roles, `context.given`: roles whose parts the data already holds. A value in a given part is accepted, read by conditions and rules, and not demanded. `given` needs `as`, and a role is in one list only; a wrong list, or a role the form does not declare, throws a `TypeError`. Asterdoc does not check that a given value did not change.
- In a fill for named roles, a rule is checked only when each field and party it reads, also through computed values, belongs to a fill role or a given role, and one or more belong to a fill role. `validate().rules.notChecked` and the fill state's `rules.notChecked` list the rules not checked, each with its `ruleId`, a `reason` (`outside` or `given`) and the `roles` that would make it checked. A default applies only to a field that can hold a value in the fill.
- On a form that states `filledBy`, the fields that a `min: 0` role gives are demanded only when a party of that role is in the data, and a value there with no such party is an error. An artifact no longer needs `required: "has<Role>"` with a `partyCount('<role>') > 0` def on each field of another person's part: state the owner, and write the field as it is on paper. `min: 0` then means only that the person may not exist.
- The fill state marks an item of a role outside the fill with `outOfFill: true` in `blocked` and does not count it, lists a value given there in `notApplicable` with its `reason`, and gives each fill batch target its `filledBy`.
- A form test case can fill for named roles: `tests[].context.as` and `tests[].context.given`.

- A form, document, checklist or bundle instance checks its definition once. Later instances from update, `clone()` or other transitions reuse the frozen definition and its compiled data schema, so `validateLayers` on a large form runs two to four times as fast.
- `compile(form)` returns a schema that shares no object with the definition or with another result: a field `default` is copied where its schema is built, so editing the schema or the definition does not change the other.
- An enum or multiselect value that equals one option's `value` after the spaces at its ends are removed is stored as that option's `value`, at fill, update and data validation: `"TX"` is stored as `" TX"`. An exact match comes first, and a value that matches two options so is refused. "Must be one of" quotes each option, so a space shows.
- `validateLayers` warns on a `list` with `minItems` of 1 or more, and a `multiselect` with `min` of 1 or more, that is not `required`: such a field accepts no value at all, because the least count applies only to a value given. Add `"required": true` or a condition.
- Artifact validation refuses a PDF binding that tests an option of a def that is not boolean, such as `"defs.unitType:ste"`: a def has no options, so the box never printed. Bind the box to a boolean def.
- A `person` or `organization` field value, in the fields or in a list row, that gives none of the name members a PDF layer prints is listed in the fill state's `unprintedFieldNames` and reported by `validate()`, as a party is. Before, it validated and printed empty name boxes.
- `validateLayers` gives each warning a `code`, one of the exported `LAYER_ISSUE_CODES`: `pdf-fit-overflow`, `pdf-fit-comb-length`, `pdf-fit-max-length`, `pdf-fit-unbounded`, `pdf-label-collision`, `place-format-default`, `person-family-first` or `list-presence`. PDF fit errors have one too.
- The fill state gives each target that a PDF text box prints as free text its `boxes`: the layer, the PDF field, and the box capacity (`characters` of usual text at its own font `size`, and `charactersAtMinimum` at 6 pt; `lines` for a multi-line box, `maxLength` for a box with its own `MaxLen`, `comb` for comb cells). A list has a box for each row, and a box a template fills names the other values it prints (`sharedWith`). `getFillState()`, `getFillBatch()` (on each target) and `get_fill_state` give them; `getFillState({ layer })` and `getFillBatch({ layer })` choose the PDF layer. Before, a filler learned how much text fits a box only when the render refused a value.
- The fill state lists in `fitWarnings`, and the fill batch in `fitWarnings`, each value given that does not fit its box even at the minimum size, in the words of the render check. The data stays valid; the batch is not `complete` while a value does not fit, because the render refuses it.

### Render

- The PDF fit check no longer refuses a `maxLength` within the `MaxLen` of a PDF field that prints it and is not a comb, when a value that long does not fit the box at 6 pt. The `MaxLen` is the PDF's limit of the data, so an artifact keeps `maxLength: 255` for a box with `MaxLen` 255 that holds about 61 characters. The `MaxLen` of one row's box holds for the other rows of the list, whose boxes may have none. Before, `asterdoc validate` refused it, and only a box-fit limit passed. A given value that does not fit is still reported per value (`renderProblems`, `asterdoc render --check`, `fitWarnings` in `asterdoc data next`), and the render refuses it. A `maxLength` above the `MaxLen` is a `max-length` warning, not an overflow error. A `pattern`, a mask, a comb, a template, or a `maxLength` that no `MaxLen` gives is still an overflow error when a typical value cannot print.
- The PDF fit check no longer warns (`unbounded`, code `pdf-fit-unbounded`) about a free-text field (`text`, `email`, `uuid`, `uri`) with no `maxLength` or `pattern`. The size of a box is not a limit of the data, so an artifact should not copy it into `maxLength`. Such a field is checked only against the PDF field's own `MaxLen` (a `max-length` warning) or its comb boxes (a `comb-length` warning). A given value that does not fit its box is still reported per value by the render check (`renderProblems`, `asterdoc render --check`, `asterdoc data validate --render-check`), and the render refuses it: the data stays valid. A number or money field with no `min` or `max` is still an `unbounded` warning.
- The PDF fit check measures a bound number, and money of one `currency`, at the text the formatter prints for the values `min` and `max` allow: with grouping separators, sign and fraction digits. `max: 99999` in a 5-box comb is an error, since 99999 prints as "99,999". Before, a number was not checked. A number or money field without `min` or `max` is an `unbounded` warning.
- The PDF fit check warns (`max-length`) when a value has more characters than the `MaxLen` of a PDF field that is not a comb. Filling draws every character, but a viewer may cut the value when it is edited. A phone `nationalNumber` of any plan (14 digits) in a box with `MaxLen` 10 is such a warning.
- A phone `nationalNumber` or `countryCode` part with no `phone.region` is checked in the plan of the field's `countryCode`: 10 digits for `"1"`. Before, any plan's 14 digits were used.
- A phone that a PDF layer prints by part, such as `part: "nationalNumber"`, and that no numbering plan accepts (`+447700900123`) is refused at input, not first at render. `validate()`, the fill state (`unprintedParts`), the fill batch, `asterdoc data validate`, `asterdoc data next` and `get_fill_state` (`unprinted_parts`) name the field, the value, the layer, the PDF field and what to give. The check uses the part logic of the render (`pdfPartFailures` in `@asterdoc/render/pdf`). A phone bound whole is not affected.
- `pdfBoxCapacities(profile)` in `@asterdoc/render/pdf` gives, for each PDF text box a layer fills with free text, how much usual text it prints at its own size and at the minimum size. It measures with the layout code a render draws with, on the same usual text as the fit check, and reads no file.

- Extraction completes what the artifact declares and the PDF does not hold, so data read back from a valid fill validates. Each such value has the new report status `from_artifact`, with a `reason` that says what was taken. A party read from its member boxes gets the `id` filling gives it (`<role>-<index>`), a `name` composed from the name parts read when no box prints the full name, and, for a role that declares an organization, a `legalName` with the text of its name, so it reads as the type the role declares. A `person` or `organization` field gets its `name` the same way. A phone whose box holds only the national number takes the field's `countryCode`. Before, a party came back without its `name` and `id`, or as a person for an organization role, and `validate` stopped at it. A party or field that cannot be named, because its name box holds text that cannot be read or no box gives a name, is left out, and its member entries are `not_recoverable`; a role of several parties is left out whole in that case.

### CLI

- `asterdoc data validate`, `data next`, `data fill` and `render` take `--as <roles>`, the party roles the fill is for, and `--given <roles>`, the roles whose parts the data already holds. Roles are separated by commas, or given one for each flag. Each command prints the rules the fill did not check under `Not checked in this fill`; `data validate --json`, `data next --json` and `render --format json` list them in `rulesNotChecked`. A role the form does not declare, `--given` with no `--as`, or a role in both lists is an error of the command. On a form with no `filledBy`, the flags change nothing and the command says so.
- `asterdoc data next` prints a `filled by` line for each target a party role gives (`filledBy` in `--json`), and the commands it suggests carry the `--as` and `--given` of the call.
- `asterdoc show` prints the owner of each field of a form that states `filledBy` (`startDate (date), filled by employee`, or `no party gives it`), and a Parties and an Annexes section with the owner of each.

- `asterdoc render --check` compares a multiselect value as a set of choices: data that lists the choices out of option order equals the read-back, because the same boxes print. A missing, extra or repeated choice still differs, and a list keeps its row order. Before, the check compared the choices in order and failed such data.
- `asterdoc render --check` compares a value read-back completes from the artifact when a box holds part of it, such as a phone's national number, and passes over a member no box prints, such as a party `id`.
- `asterdoc data validate` lists each failed warning rule: in `warnings` (`ruleId`, `message`) with `--json`, and under Warnings in the text output. `success` does not change.
- `asterdoc data validate` and `asterdoc data fill --data` say that more errors may follow when a step stops the check: value types come first, then masks, then required fields and rules, so an error of one step hides those of the later steps. `data validate --json` adds `moreErrorsMayFollow: true`, also when `--render-check` did not run because the data is not valid.
- `asterdoc validate` ends its text output with a count of warnings per kind, and `--json` gives each warning its `kind` and adds `warningSummary`. `--quiet-warning <kind>`, repeatable, counts a kind but does not list its warnings. The CLI kinds are `checksum-missing` and `sensitive-test-input`, and the `validateLayers` codes.
- `asterdoc data next` prints the page of each list row: a row field shows the page of each row (`familyName (text, workers[0] page 2, workers[1] page 11)`), a row whose fields all print on the same pages gets one note, and `--json` adds `rowPages` to the list.
- `asterdoc data next` prints a `box` line for each field a PDF text box prints as free text: `box: about 111 characters at 10 pt, 186 at 6 pt`, with the lines of a multi-line box, the `MaxLen` of a box that has one, and each row of a list where the rows' boxes differ. `--json` adds `boxes` to each open target. With `--data`, `Fit warnings` lists each value that does not fit its box even at 6 pt, in the words of `data validate --render-check` (`fitWarnings` in `--json`); the data stays valid, and the second line says the data is not ready to render.
- `asterdoc validate` prints the warnings `validateLayers` gives on fields, under Fields. Before, they were not shown.
- Telemetry is now opt-in: set `ASTERDOC_TELEMETRY=1` to send usage events.
- `asterdoc check` explains `React is not defined` instead of printing it. When there is no tsconfig.json above the composition, or the nearest one does not set `compilerOptions.jsx` to `"react-jsx"` or `"react-jsxdev"` (read through `extends`), the error names the composition, the tsconfig and its `jsx` value (or that none was found), and the setting to add. When the tsconfig does set the automatic runtime, the error says that the composition, or a module it imports, uses `React` without importing it.

### AI tools

- `fill`, `update_fill`, `get_fill_state`, `render` and `validate_input` take `as` and `given`: the party role ids the fill is for, and the roles whose parts the data already holds. The roles stay with the draft in `evaluation_context`. `get_fill_state` gives each item its `filled_by`, marks an item of another role `out_of_fill`, and lists the rules not checked in `rules.not_checked`. `inspect_artifact` gives each field, party role and annex of a form that states `filledBy` its `filled_by`.

### Sessions

- The `start` command takes `as` and `given`: the party roles of the session, fixed for its whole log. A value in the part of another role rejects with `field-not-owned`, `party-not-owned` or `annex-not-owned`, and a wrong role list with `invalid-roles`. The view covers the items of the roles in `as` and lists the rules not checked in `rulesNotChecked`.

### Skills

- The `asterdoc` skill describes `filledBy`, schema 2026-11-26, the fill roles and given roles on each surface, which rules a fill for named roles checks, and test cases with `context.as` and `context.given`. It no longer leaves an author to gate another person's part on `partyCount`: it says to state the owner.
- The `asterdoc-fill` skill says how to fill for one party: name the roles of the task with `--as`, pass a completed part of another person with `--given`, and take the roles from the task, never from the documents.
- The `asterdoc` skill says how `asterdoc validate` counts and folds warnings by kind, that `data validate` stops at the first step that fails, and how the fit check measures numbers, money, a `maxLen` that is not a comb, and a phone `nationalNumber`.
- The `asterdoc` skill says that free text with no `maxLength` is not held to the size of its box. The `asterdoc-fill` skill says what to write when `render` says a value does not fit its box: the form's short form, or the continuation entry the description names.
- The `asterdoc-fill` skill reads a field's `box` line before it writes a long text: it puts as much of the answer in the box as fits, in whole sentences with the key facts first, and the rest in the continuation entry the description names, never only a reference such as "see Part 15". It names `Fit warnings`, and writes "N/A" for a field that does not apply only when the field's description asks for it.

### Expr

- Comparing or type-checking strings no longer throws and catches an error for each value that is not a date, datetime or duration. Results are the same; datetime comparisons on non-datetime strings are faster.

### Format

- A country accepts Kosovo: the name `Kosovo`, the code `XK` (user-assigned, in common use, also by U.S. agencies) and the alpha-3 codes `XKK`, `XKX` (EU, IMF) and `RKS` (ICAO passports). It stores as `XK` and prints as `Kosovo`. `COUNTRY_CODES` now holds 250 codes.
- A country accepts the name `Macau` for `MO`, beside `Macao`.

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
