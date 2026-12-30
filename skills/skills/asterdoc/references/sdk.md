---
name: sdk
description: TypeScript SDK surface. Install and imports, the package map, defining artifacts (object and builder), loading and migrating files, documents, checklists and bundles at runtime, serialization, and type inference.
metadata:
  tags: sdk, typescript, install, imports, builder, object-pattern, load, migrate, bundle, checklist, document, type-inference
---

# SDK surface

**Contents:** [Install](#install) · [Define an artifact](#define-an-artifact) · [Load and migrate](#load-and-migrate) · [Check a definition](#check-a-definition) · [Form runtime](#form-runtime) · [Documents](#documents) · [Checklists](#checklists) · [Bundles](#bundles) · [Serialize](#serialize) · [Type inference](#type-inference) · [Errors](#errors)

Use this surface to define, load, fill, render and seal artifacts from TypeScript. For the shape of what you define, load the topic ref: [artifacts.md](./artifacts.md) (kinds), [fields.md](./fields.md), [parties.md](./parties.md), [logic.md](./logic.md), [layers.md](./layers.md).

## Install

```bash
npm install @asterdoc/sdk
npm install @asterdoc/resolvers   # only when an artifact has file layers (PDF, DOCX, template files)
```

The packages need Node 20 or later. `@asterdoc/react-pdf` needs Node 20.19.

```typescript
import { a } from "@asterdoc/sdk";
import { createFsResolver } from "@asterdoc/resolvers/fs";
```

`@asterdoc/sdk` is the umbrella. It re-exports all of `@asterdoc/core`, `@asterdoc/format` and `@asterdoc/sessions`, plus `createLayerRenderer` (render's MIME-selected renderer factory), the placement helpers (`locate`, `locator`, `extractFieldsFromPdf`) and `expr` (the `@asterdoc/expr` namespace). Import each package only from the paths in its `exports`:

| Package | Import paths | Install it when |
|---------|--------------|-----------------|
| `@asterdoc/sdk` | `@asterdoc/sdk` | Always, for TypeScript work |
| `@asterdoc/resolvers` | `/fs`, `/http`, `/memory` (no root export) | The artifact has file layers |
| `@asterdoc/render` | root, `/text`, `/text/field-formatter`, `/pdf`, `/docx` | You call `renderPdf`, `inspectPdf`, `mergePdfs` or a template check directly ([rendering.md](./rendering.md)) |
| `@asterdoc/essentials` | root, `/tax`, `/banking`, `/employment` | You fill a standard form |
| `@asterdoc/core`, `@asterdoc/format`, `@asterdoc/sessions`, `@asterdoc/expr` | root | You must keep a bundle small; the SDK already re-exports them |

## Define an artifact

Use the **object pattern** by default. One `await a.form.load({...})` call keeps literal types for [type inference](#type-inference).

```typescript
import { a } from "@asterdoc/sdk";

const lease = await a.form.load({
  name: "residential-lease",
  version: "1.0.0",
  title: "Residential Lease",
  fields: {
    propertyAddress: { type: "address", label: "Property address", required: true },
    monthlyRent: { type: "money", label: "Monthly rent", required: true },
    hasPets: { type: "boolean", label: "Pets allowed", default: false },
    petDeposit: { type: "money", label: "Pet deposit", visible: "fields.hasPets", required: "fields.hasPets" },
  },
  parties: {
    tenant: { label: "Tenant", partyType: "person", signature: { required: true } },
  },
  rules: {
    rentPositive: { expr: "fields.monthlyRent.amount > 0", message: "Rent must be positive" },
  },
});
```

The **builder pattern** chains setters and ends with `.build()`. Its `.field()` and `.fields()` take plain objects, field builders, or a mix.

```typescript
const lease = await a.form.load(a.form()
  .name("residential-lease")
  .fields({
    monthlyRent: a.field.money().label("Monthly rent").required(),
    notes: { type: "text", label: "Notes" },
  })
  .build());
```

| Constraint | Detail |
|------------|--------|
| Plain values in the object pattern | A field builder inside `a.form.load({...})` fails with `Invalid discriminator value`. Call `.build()` on it first, or use the builder pattern. |
| Builder methods | `name`, `version`, `title`, `description`, `code`, `language`, `issuer`, `edition({ key, label, date?, effectiveFrom? })`, `metadata`, `instructions`, `agentInstructions`, `defs`/`def`, `rules`, `tests`, `field`/`fields`, `layers`/`layer`/`inlineLayer`/`fileLayer`, `defaultLayer`, `annex`/`annexes`, `allowAdditionalAnnexes`, `party`/`parties`, `build` |
| Bundle registry items | `.registry(key, coordinate, include?)` takes `@org/repo/name[/edition][@version]` and stores `slug`, `edition` and `version` separately. A two-segment value such as `@acme/disclosure` throws. |
| Other kinds | `a.document`, `a.checklist` and `a.bundle` take the same two patterns |
| File layers | Pass the resolver at load: `await a.form.load(def, { resolver })`. `render()` takes no resolver. `a.form()` with an argument throws. |

<!-- dep:C5 -->
The form builder has `.rules()` and `.tests()` ([logic.md § Test cases](./logic.md#test-cases)). Field builder methods are in [fields.md § Field builder methods](./fields.md#field-builder-methods).

<!-- dep:C2 -->
`a.form.load()` and the other kinds' entry points upgrade an earlier `$schema` in memory, take `strictSchema: true` to refuse it, and throw `SchemaVersionError` on a newer or unknown version.

## Load and migrate

Load an artifact with `await load(...)`: JSON or YAML text, or a parsed object. It returns the instance for the artifact's `kind` and applies the schema version rules: an earlier version is upgraded in memory and named in `migratedFrom`. A form is loaded with `form.load()`, which reads every PDF layer through the resolver, so a form whose PDF layer cannot be read does not load.

```typescript
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { load, isFormInstance } from "@asterdoc/sdk";
import { createFsResolver } from "@asterdoc/resolvers/fs";

const file = "forms/lease.json";
const artifact = await load(readFileSync(file, "utf8"), {
  resolver: createFsResolver({ root: dirname(file) }), // file-layer paths are relative to the artifact file
});
if (!isFormInstance(artifact)) throw new Error("expected a form");
```

| Function | Input | `$schema` rule | Failure |
|----------|-------|----------------|---------|
| `await load(text, { resolver, strictSchema })` | JSON or YAML text | Required; earlier upgraded, unless `strictSchema` | Rejects with `LoadError` or `SchemaVersionError` |
| `await load(obj, { resolver, strictSchema })` | Parsed object | Optional; earlier upgraded, unless `strictSchema` | Same |
| `await safeLoad(...)` | Same | Same | Resolves to `{ success, data \| error }` |
| `await a.form.load(obj, { resolver, strictSchema })`, `a.form.safeLoad(...)` | Form definition | Optional; earlier upgraded, unless `strictSchema` | Rejects with `SchemaVersionError`, `Error("Invalid Form ...")`, `UnboundResolverError`, `LayerReadError` or `LayerChecksumError` |

A bundle takes no resolver (its members carry their own); passing one throws `BundleResolverError`. Narrow the result with `isFormInstance`, `isDocumentInstance`, `isChecklistInstance` or `isBundleInstance`. Use `createMemoryResolver({ contents: { "lease.pdf": bytes } })` from `@asterdoc/resolvers/memory` in a browser or a test.

To rewrite an artifact at the current version, migrate it. `migrateArtifact` returns a new object and validates it.

```typescript
import { migrateArtifact } from "@asterdoc/sdk";

const unversioned = { kind: "form", name: "lease" };
const result = migrateArtifact(unversioned, { from: "2026-11-06" }); // from names the version when $schema has none
const current = result.artifact; // result.status is "current" or "migrated"
```

`migrateArtifactSource(text, { format?, from? })` does the same on JSON or YAML text and returns `{ status, content }` in the input's format. Both throw `SchemaMigrationError` with a `code` (`missing-version`, `unknown-version`, `version-conflict`, `no-migration-path`, `unconvertible-value`, `invalid-result`, `not-an-artifact`, or `unparseable`; `unparseable` applies only to `migrateArtifactSource`). The CLI equivalent is [`asterdoc migrate`](./cli.md#migrate).

## Check a definition

`await a.form.load({...})` checks structure, and reads each PDF layer. Expressions (defs, rules, `visible`, `required`, template markers) are checked by `validate()` and again when you call `fill()`.

```typescript
import { validate } from "@asterdoc/sdk";

const report = lease.validate(); // StandardSchema result
if ("issues" in report && report.issues) console.error(report.issues);

const fromObject = validate(someArtifactObject); // any kind, same result shape
```

`lease.isValid()` returns the same verdict as a boolean. `await validateLayers(artifactObject, { resolver })` also reads each file layer. The CLI `asterdoc validate <file>` runs all of these.

To change an artifact object, apply an RFC 6902 JSON Patch. The patched copy is validated, and the input stays as it was:

```typescript
import { safeApplyArtifactPatch } from "@asterdoc/sdk";

const patched = safeApplyArtifactPatch(artifactObject, [
  { op: "replace", path: "/fields/rent/label", value: "Monthly rent" },
]);
if (!patched.success) console.error(patched.error.code, patched.error.message);
```

`applyArtifactPatch` returns the patched artifact and throws `JsonPatchError`, whose `code` is `validation_failed` (with `issues`) or names the operation that failed (with `operationIndex` and `pointer`). `toJsonPointer(issue.path)` turns the `path` of an issue into the `path` of an operation. These check the schema and logic only: run `validateLayers` for the layer files.

## Form runtime

A form moves through these phases:

| Phase | Type | Created by | Moves on with |
|-------|------|-----------|---------------|
| design | `FormInstance` | `a.form`, `load` | `fill()` |
| draft | `DraftForm` | `fill()`, `update()` | `prepareForSigning()` or `seal()` |
| signable | `SignableForm` | | `finalize()` |
| executed | `ExecutedForm` | | terminal |

```typescript
let draft = lease.fill({ fields: { monthlyRent: { amount: 1500, currency: "USD" } } });
draft = draft.update({ parties: { tenant: { name: "Ada Lovelace" } } });
const { summary, next } = draft.getFillState(); // what is still open
```

- Filling, `update()`, fill state, validators, persist and resume, sessions, and PDF extraction: [filling.md](./filling.md).
- A fill for named party roles, `fill(data, { context: { as, given } })`: [filling.md § Fill for named roles](./filling.md#fill-for-named-roles).
- Signers, signatories, `seal()`, captures and `finalize()`: [sealing.md](./sealing.md).
- Render options, renderers and resolvers: [rendering.md](./rendering.md).
- `form.runTests()` runs the form's `tests` ([logic.md § Test cases](./logic.md#test-cases)). `draft.contentHash()` is the `sha256:` hash of the definition as stored ([sealing.md](./sealing.md)).

## Documents

A document has no fields or parties. Its phases are `draft → final`.

```typescript
const policy = a.document({
  name: "privacy-policy",
  layers: { markdown: { kind: "inline", mimeType: "text/markdown", text: "# Privacy Policy" } },
});
const draft = policy.prepare();         // optional target layer key
const text = await draft.render();
const final = draft.finalize();
```

## Checklists

Phases are `draft → completed`. `fill()` and `update()` take partial answers. `complete()` requires every item after defaults; an explicit `false` counts as an answer.

```typescript
const closing = a.checklist({
  name: "closing",
  items: [
    { id: "titleSearch", title: "Title search", status: { kind: "boolean" } },
    {
      id: "appraisal",
      title: "Appraisal",
      status: {
        kind: "enum",
        options: [{ value: "pending", label: "Pending" }, { value: "done", label: "Done" }],
        default: "pending",
      },
    },
  ],
});

let draft = closing.fill();                        // no answers yet
draft = draft.update({ titleSearch: true });
const state = draft.getFillState();                // summary, next target
const completed = draft.complete();                // throws "Missing required checklist item: items.<id>" if one is open
```

`clear("items.<id>")` removes an answer and `reset("items.<id>")` restores its default. `closing.validateItemInput({ itemId, value })` and `validateItemsPatch(items)` check answers before you apply them.

## Bundles

A bundle orders other artifacts. Its phases are `draft → signable → executed`. The bundle shape and its expression context are in [artifacts.md](./artifacts.md#bundle).

```typescript
const application = await a.form.load({
  name: "loan-application",
  fields: { loanAmount: { type: "number", label: "Loan amount", required: true } },
  layers: { markdown: { kind: "inline", mimeType: "text/markdown", text: "Amount: {{fields.loanAmount}}" } },
});
const disclosure = a.document({
  name: "truth-in-lending",
  layers: { markdown: { kind: "inline", mimeType: "text/markdown", text: "# Truth in Lending" } },
});

const loanPackage = a.bundle()
  .name("loan-package")
  .inline("application", application) // takes an instance or a plain object
  .inline("disclosure", disclosure, "forms.application.fields.loanAmount > 10000")
  .build();

let draft = loanPackage.prepare({
  application: application.fill({ fields: { loanAmount: 20000 } }),
  disclosure: disclosure.prepare(),
});
draft = draft.setContent("application", application.fill({ fields: { loanAmount: 5000 } }));

const included = Object.keys(draft.getIncludedContents()); // ["application"]
const { outputs } = await draft.render();                   // keyed by content key: { content, mimeType, filename }
const executed = draft.prepareForSigning().finalize();
```

- Each member is a runtime instance that carries its own resolver. The bundle binds none.
- `bundle.assemble({ contents })` renders the included members from the design-time bundle. A nested bundle's parts get folder-style keys such as `nested/docA`.
- `getInclusionState()` lists each member's decision: `included`, `excluded`, or `unresolved` with a reason.
- `prepare(contents, { context: { asOf } })` fixes the bundle clock. Include conditions read `today()` and `now()` from it, never from a member's clock. Without `asOf`, `prepare()` captures the current instant.
- Only included members change phase at `prepareForSigning()` and `finalize()`. An excluded member stays a draft. A missing included member throws. `prepareForSigning({ partial: true })` accepts members filled for named roles only.
- A member must be the artifact its key declares: the same name, and the version and edition when the item names them.
- A sealed packet (one PDF for all members) is `sealBundle`: see [sealing.md](./sealing.md).

## Serialize

| Call | On | Result |
|------|----|--------|
| `toJSON()` | Any instance | Plain object. Design-time instances include `$schema`; pass `{ includeSchema: false }` to omit it. |
| `toYAML()` | Any instance | YAML text with a `yaml-language-server` schema line |
| `clone()` | Any instance | An exact copy |
| `compile(form)` | `FormInstance` | JSON Schema for the fill payload |

Runtime `toJSON()` output resumes with `runtimeFormFromJSON` and its siblings: see [filling.md](./filling.md#persist-and-resume).

## Type inference

```typescript
import { type InferFormPayload, type ProgressiveFormPayload } from "@asterdoc/sdk";

type LeasePayload = InferFormPayload<typeof lease>;         // a complete submission
type LeasePatch = ProgressiveFormPayload<typeof lease>;     // what fill() and update() accept
```

- Only a literal `required: true` makes a key required in `InferFormPayload`. An expression `required` gives an optional key.
- In `InferFormPayload`, each party needs its `id` (`"<role>-<index>"`). `fill()` and `update()` assign ids, so a patch can leave them out.
- Inference needs the literal definition. Define it in one `a.form.load({...})` call or end the builder chain with `.build()`.

| Field type | TypeScript type |
|------------|-----------------|
| `text`, `email`, `uuid`, `uri`, `country`, `region` | `string` |
| `date`, `datetime`, `time`, `duration` | `string` |
| `number`, `percentage`, `rating` | `number` |
| `boolean` | `boolean` |
| `enum` | union of the option `value`s |
| `multiselect` | array of the option `value`s |
| `money` | `{ amount, currency }` |
| `address`, `phone`, `person`, `organization`, `identification`, `coordinate`, `bbox` | the composite object ([fields.md](./fields.md)) |
| `fieldset` | nested object of its fields |
| `list` | array of the item type |

## Errors

| Message or class | Cause | Fix |
|------------------|-------|-----|
| `SchemaVersionError: The artifact was written for schema version <v>` | Old `$schema` with `strictSchema: true` | `migrateArtifact` or `asterdoc migrate` |
| `SchemaVersionError: ... newer than this SDK knows; update @asterdoc/core` | `$schema` from a later release | Update the Asterdoc packages |
| `SchemaVersionError: The artifact has no $schema` | `load()` on a file with no `$schema` | Add the current `$schema`, or migrate with `--from` |
| `Invalid Form at fields.<id>.type: Invalid discriminator value` | Unknown field type, or a builder inside `a.form.load({...})` | Use a schema type; call `.build()` on nested builders |
| `Invalid form definition: Unknown variable: "defs.<name>"` | Defs are referenced by bare name | Write `<name>`, not `defs.<name>` ([logic.md](./logic.md)) |
| `UnboundResolverError: Layer "<key>" is file-backed ("<path>") but ...` | A file layer rendered with no resolver | Pass `{ resolver }` when you construct or load the artifact |
| `BundleResolverError` | A resolver passed to a bundle | Bind resolvers on the members |
| `FormValidationError`, `FormRuleViolationError` from `render({ require: "complete" })` or `seal()` | A value is missing or invalid, or an error rule fails | Fill the open values; see `draft.validate()` ([filling.md § Readiness](./filling.md#readiness)) |
| `LayerChecksumError` | A layer file or font differs from its `checksum` | Restore the file, or run `asterdoc fix -y` to record the new checksum |
| `ERR_PACKAGE_PATH_NOT_EXPORTED` for `@asterdoc/resolvers` | The package has no root export | Import `@asterdoc/resolvers/fs`, `/http` or `/memory` |
