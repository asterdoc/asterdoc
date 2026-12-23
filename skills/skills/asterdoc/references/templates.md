---
name: templates
description: Template syntax for text (Markdown, HTML, plain) and DOCX layers - markers, format modifiers, roots, conditions, loops, the five signing directives, default output per engine, DOCX commands
metadata:
  tags: templates, markers, format modifiers, if, each, loops, conditions, signature, initials, signatureDate, capacity, printedName, docx, FOR, IF
---

# Templates

**Contents:** [Markers](#markers) · [Format modifiers](#format-modifiers) · [Roots](#roots) · [Conditions](#conditions) · [Loops](#loops) · [Signing directives](#signing-directives) · [Directive output](#directive-output) · [DOCX commands](#docx-commands) · [Validation](#validation)

Text layers (`text/markdown`, `text/html`, `text/plain`) and DOCX layers are templates. Everything inside `{{ }}` is an artifact expression: the language of `visible`, `required`, defs and rules, described in [logic.md](./logic.md). No JavaScript runs.

A PDF layer is not a template: it maps PDF field names to data through `bindings` ([pdf.md](./pdf.md)). A binding that prints several values in one box takes a `template` in this same language, without `{{#each}}` and the signing directives ([pdf.md § Template bindings](./pdf.md#template-bindings)). A React composition reads data through components (the `asterdoc-react` skill).

## Markers

| Marker | Effect |
|--------|--------|
| `{{expr}}` | Print the value, formatted for its type. HTML and Markdown layers escape it: a value cannot add markup, except that a web or email address in a Markdown layer can become a link |
| `{{{expr}}}` | Print without escaping |
| `{{#if cond}}…{{else}}…{{/if}}` | Condition. `{{else}}` is optional |
| `{{#unless cond}}…{{/unless}}` | Negated condition |
| `{{#each list}}…{{else}}…{{/each}}` | Loop. `{{else}}` renders when the list is empty or missing |
| `{{! note }}` | Comment. Prints nothing |

A `{{` with no `}}`, or a `}}` with no `{{`, is an error. Balanced braces of CSS or JSON are not. To print the braces, write `{{"{{"}}`.

A block marker that stands alone on its line removes that line from the output, so block markers on their own lines leave no blank lines.

```text
# Residential Lease

**Tenant:** {{fields.tenantName}}
**Monthly rent:** {{fields.monthlyRent}}
**Deposit:** {{fields.monthlyRent.amount * 2}}

{{#if fields.hasPets}}
Pet deposit: {{fields.petDeposit}}
{{/if}}
```

A path prints formatted for its field type: money as `$1,500.00`, an enum or multiselect as its option labels, a masked text field through its mask. A computed value is formatted by its result type. Locale and styles come from the formatter and the layer's `format` ([formatting.md](./formatting.md)).

## Format modifiers

A value placeholder can set how its one value prints, after a single `|`:

```text
Born: {{ fields.dob | date.pattern="MM/DD/YYYY" }}
Year: {{ fields.dob | date.pattern="YYYY" }}
SSN: {{ fields.ssn | text.mask=false }}
Name: {{ fields.name | person.order="family-first", case="upper" }}
Fee: {{ fields.fee | money.currencyDisplay="none", locale="fr-FR" }}
```

For a date of 1990-06-15, an SSN masked `###-##-####` and a person Ada Lovelace, the first four print `06/15/1990`, `1990`, `123456789` and `LOVELACE, ADA`.

- Modifiers are a comma-separated list of `key=literal`. A key is a dotted path into a [format](./formatting.md#artifact-formats): `locale`, `case`, `date.pattern`, `date.century`, `money.currencyDisplay`, `money.fractionDigits`, `money.useGrouping`, `phone.style`, `phone.region`, `country.display`, `region.display`, `choice.display`, `boolean.trueLabel`, `boolean.falseLabel`, `person.order`, `text.mask`. A literal is a string, number or boolean.
- `part` prints one piece of a phone or money value as plain digits, as a [PDF binding part](./pdf.md#binding-objects) does. For date pieces, use `date.pattern` (such as `date.pattern="YYYY"` or `date.pattern="MMMM D"`).
- `text.mask` takes `true`, `false` or a mask string, and needs a declared text field. `choice.display` needs a declared `enum` or `multiselect` field.
- They merge over the formatter and the layer's `format`, per property.
- They work in `{{ }}` and `{{{ }}}`, before escaping, and in DOCX placeholders. Block markers and DOCX commands take none.
- A whole list, `{{ fields.rates }}`, prints its items joined with `, `, each formatted by the list's `item` field.
- A modifier formats one value. On a list or fieldset, write it on a placeholder inside `{{#each}}`.
- Validation refuses an unknown key, a value the key does not take, and a key that does not apply to the value: `date.pattern` on a text field fails with `date.pattern applies to dates, not to fields.note, a text value.`

## Roots

| Root | Example | Notes |
|------|---------|-------|
| `fields.<id>` | `{{fields.address.line1}}` | Field values. A bare `{{tenantName}}` is an unknown reference |
| a def, by name | `{{totalDue}}` | Computed values from `defs`. There is no `defs.` prefix |
| `parties.<role>` | `{{parties.landlord.name}}`, `{{parties.tenant[0].name}}` | A role with `max > 1` is a list |
| `items.<id>` | `{{items.reviewed}}`, `{{items["signed-contract"]}}` | Checklists. Use brackets for ids with hyphens |

Functions from [logic.md](./logic.md) work in templates too, including the party functions: `{{partyCount("tenant")}}`, `{{coalesce(fields.nickname, fields.firstName)}}`.

## Conditions

A condition is a boolean gate ([logic.md § Conditions are boolean](./logic.md#conditions-are-boolean)): compare text, numbers and optional values. A missing value reads as false.

```text
{{#if fields.notes != null}}Notes: {{fields.notes}}{{/if}}
{{#if fields.status == "active" and fields.balance.amount > 0}}Balance due.{{else}}Nothing due.{{/if}}
{{#unless fields.smokingAllowed}}No smoking.{{/unless}}
{{#if parties.tenant[1] != null}}Co-tenant: {{parties.tenant[1].name}}{{/if}}
```

`{{#if fields.notes}}` on a text field fails with `A condition must be boolean, got string. Compare it, such as value != null.`

## Loops

A loop source must be a list. A missing list gives no rows. Inside a loop, `item` is the current row and `parent` the enclosing loop's row. `index(item)` (0-based), `first(item)` and `last(item)` work inside loops only.

```text
Pets: {{#each fields.pets}}{{item}}{{#unless last(item)}}, {{/unless}}{{else}}none{{/each}}
{{#each fields.orders}}{{index(item) + 1}}. {{item.name}}: {{#each item.parts}}{{parent.name}}/{{item}} {{/each}}{{/each}}
Total: {{sum(fields.orders.amount)}}
```

Write expressions, not Handlebars helpers: `a == b` for `(eq a b)`, `item` for `this`, `index(item)` for `@index`, `{{coalesce(v, "x")}}` for `{{default v "x"}}`, `[0]` for `.[0]`. A loop runs over lists only, so there is no `@key`.

## Signing directives

Place every signing mark with a directive: sealing finds slots only through directives.

| Directive | Places | Slot `type` |
|-----------|--------|-------------|
| `{{signature(party, "location")}}` | Signature | `signature` |
| `{{initials(party, "location")}}` | Initials | `initials` |
| `{{signatureDate(party, "location")}}` | Date of the signature at that location | none: pass the signature's location |
| `{{capacity(party, "location")}}` | Signer's capacity or title | `capacity` |
| `{{printedName(party, "location")}}` | Signer's printed name | `printed_name` |

The location string is the slot id. Declare each slot in the layer's `signatures` map, following the [slot rules](./layers.md#slot-rules). `signatureDate` prints the date of the signature captured at the location you pass.

Pass the party first. Inside `{{#each parties.<role>}}` or `{{#each parties.<role>.signatories}}`, omit it: the directive signs for the current row. The location is an expression, so build one per row:

```text
Landlord: {{parties.landlord.name}}
Signature: {{signature(parties.landlord, "landlord-sig")}}
Date: {{signatureDate(parties.landlord, "landlord-sig")}}

{{#each parties.tenant}}
Tenant {{index(item) + 1}}: {{item.name}}
Signature: {{signature("tenant-" + index(item) + "-sig")}}
{{/each}}
```

The loop renders locations `tenant-0-sig` and `tenant-1-sig`, one declared slot per index.

For an organization that signs through people, loop over its signatories:

```text
{{#each parties.landlord.signatories}}
{{printedName("landlord-name")}}, {{capacity("landlord-cap")}}
Signature: {{signature("landlord-sig")}}
{{/each}}
```

A directive for an optional party the data does not have prints nothing. To drop the labels around it too, guard the block: `{{#if parties.guarantor != null}}…{{/if}}`.

## Directive output

What a directive prints depends on the engine and on whether a capture exists.

| Directive | Plain text layer | Plain text layer after capture | DOCX layer |
|-----------|----------------------|--------------------------|------------|
| `signature` | `[SIGNATURE]` | `[Signed]` | underscores, `[Signed]` after capture |
| `initials` | `[INITIALS]` | `[Initialed]` | underscores, `[Initialed]` after capture |
| `signatureDate` | `[DATE]` | `YYYY-MM-DD` of the capture | underscores, the date after capture |
| `capacity` | the signatory's capacity, else `[CAPACITY]` | the captured text | the capacity, else underscores |
| `printedName` | the signer's name, else `[PRINTED NAME]` | the captured text | the name, else underscores |

A `text/html` layer prints signing marks as HTML (a `<span>`, or an `<img>` tag for a captured image), and a `text/markdown` layer as Markdown (an image link for a captured image). `textSignatureOptions.format` overrides the layer's format. HTML marks print unescaped inside `{{ }}`. A person party with no signatories signs for itself: a capture with `signerId` equal to its party ID is its signature. `placeholder` and `captured` in `textSignatureOptions` and `docxSignatureOptions` replace the default text; see [rendering.md](./rendering.md#createlayerrenderer-options).

## DOCX commands

A DOCX template takes the text markers inside a paragraph, plus these commands. Each closer must match its block, and an IF takes at most one ELSE:

| Command | Effect |
|---------|--------|
| `{{IF cond}}` … `{{ELSE}}` … `{{END-IF}}` | Condition. `{{ELSE}}` is optional |
| `{{FOR line IN fields.lines}}` … `{{END-FOR line}}` | Loop. The row is named: `{{line.description}}`, `{{index(line) + 1}}` |

```text
{{IF fields.hasPets}}
Pet deposit: {{fields.petDeposit}}
{{ELSE}}
No pets.
{{END-IF}}
{{FOR line IN fields.lines}}
{{index(line) + 1}}. {{line.description}} {{line.amount}}
{{END-FOR line}}
```

- A row name cannot be `fields`, `parties` or a computed value's name: validation and render refuse it.
- Write each command alone in its own paragraph, or the whole block inside one paragraph: `Rent is {{IF fields.due}}due{{ELSE}}waived{{END-IF}}.`
- To repeat table rows, put `{{FOR x IN list}}` and `{{END-FOR x}}` each alone in its own table row. The rows between them repeat, and the two marker rows are removed. A block that opens in one cell and closes in another is an error.
- Templates work in the body, headers, footers, footnotes, endnotes and text boxes.
- A placeholder inside a Word field code, such as `HYPERLINK "{{fields.url}}"`, is an error. Write it in the text.
- A template that unpacks to more than 100 MB is refused.

## Validation

`validate()`, `asterdoc validate` and the `validate_artifact` tool check every expression in inline templates. File templates need their bytes: `asterdoc validate` reads them from the artifact's directory, and in code `validateLayers(artifact, { resolver })` does the same. Each error names the layer, the line and column (or the DOCX part and paragraph), and the expression:

```text
Template error at layer "md", line 1, column 3 in {{a}}: Unknown reference: a
```

A failed expression at render time throws `TemplateError` with the same `layer`, `position` and `expression`. A file template is also checked when it renders: an expression that validation refuses, such as a reference to a field the form does not declare, throws `TemplateError` and nothing prints.
