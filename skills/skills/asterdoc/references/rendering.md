---
name: rendering
description: Render calls in the SDK and CLI - form.fill().render(), render options, createLayerRenderer engine options, resolvers, direct engines, PDF utilities, render errors
metadata:
  tags: rendering, render, createLayerRenderer, renderers, resolver, createFsResolver, createMemoryResolver, renderText, renderPdf, renderDocx, asterdoc render
---

# Rendering

**Contents:** [Install](#install) · [Render a form](#render-a-form) · [Render options](#render-options) · [createLayerRenderer options](#createlayerrenderer-options) · [Resolvers](#resolvers) · [Direct engines](#direct-engines) · [PDF utilities](#pdf-utilities) · [CLI](#cli) · [Errors](#errors)

This file covers render calls. To declare a layer, load [layers.md](./layers.md); to write a template, [templates.md](./templates.md); to seal a layer for signing, [sealing.md](./sealing.md); to read a filled PDF back, [pdf.md](./pdf.md#read-a-filled-pdf-back).

## Install

```bash
npm install @asterdoc/sdk @asterdoc/resolvers
```

`@asterdoc/sdk` includes the built-in engines and re-exports `createLayerRenderer`. Add `@asterdoc/render` only to import its subpaths directly (`@asterdoc/render/pdf`, `/text`, `/docx`).

## Render a form

Bind a resolver when you construct the form, fill it, and render a layer. The built-in engines are the default, so the call needs no renderer.

```typescript
import { readFile, writeFile } from "node:fs/promises";
import { a } from "@asterdoc/sdk";
import { createFsResolver } from "@asterdoc/resolvers/fs";

const schema = JSON.parse(await readFile("lease.json", "utf8"));
const form = await a.form.load(schema, { resolver: createFsResolver({ root: "." }) });

const draft = form.fill({
  fields: { tenantName: "Ada Lovelace", monthlyRent: { amount: 1500, currency: "USD" } },
});

const markdown = await draft.render(); // defaultLayer, or the first layer
const pdf = await draft.render({ layer: "pdf" }); // Uint8Array
await writeFile("lease.pdf", pdf);
```

- Text layers return a `string`. PDF, DOCX and React layers return a `Uint8Array`.
- The resolver root is the artifact file's directory. Layer paths resolve inside it.
- Every instance derived from the form (each `fill`, each `update`) carries the resolver. Bind it the same way with `await a.load(content, { resolver })`, `await a.form.load(a.form()...build(), { resolver })`, `a.document(def, { resolver })` or `a.checklist(def, { resolver })`.
- Inline layers need no resolver.
- A draft renders before every required field is filled. `progressive` sets how missing values print. Pass `require: "complete"` to refuse an incomplete draft.
- A file layer or font with a `checksum` is checked against the bytes the resolver returns; a mismatch throws `LayerChecksumError`.

Documents render raw layer content by default; forms and checklists render through their engine. See [layers.md](./layers.md#render-by-kind).

## Render options

`render()` on a form instance takes:

| Option | Type | Effect |
|--------|------|--------|
| `layer` | `string` | Layer key. Default: `defaultLayer`, then the first layer |
| `formatter` | `Formatter` | Locale and value styles for this render. The layer's `format` applies over it ([formatting.md](./formatting.md)). A formatter you create needs the [lookup providers](./formatting.md#lookup-providers) for phone styles and region names |
| `progressive` | `{ missing?, incomplete? }` | Enable progressive placeholders. Defaults (`—` and `…`) apply only when this option is passed |
| `renderers` | `Record<mimeType, renderer>` | Renderers keyed by MIME type, tried before the built-in engines. React layers need one |
| `renderer` | `AsterdocRenderer` | Replaces the engine for this call. Use `createLayerRenderer({ ... })` to pass engine options |
| `bindings` | `Record<string, string \| { path, format?, part? }>` | PDF layers only: PDF field name → Asterdoc path or [binding object](./pdf.md#binding-objects), merged over the layer's own `bindings`. Any other layer refuses it |
| `require` | `"complete"` | Refuse to render unless the draft passes the check `seal()` makes: no value missing or invalid, every error rule passing. Warnings never block. Throws `FormValidationError` or `FormRuleViolationError` |
| `basePdf` | `Uint8Array` | PDF layers only: stamp onto an existing fillable PDF of this form instead of the layer's blank PDF |
| `preserveRoles` | `readonly string[]` | Party role ids whose already-filled boxes in `basePdf` stay untouched. Requires `basePdf` |

```typescript
const preview = await form.fill({ fields: { tenantName: "Ada" } }).render({ progressive: { missing: "____" } });
// Rent: ____

await form.fill({ fields: { tenantName: "Ada" } }).render({ require: "complete" });
// throws FormValidationError: Form data validation failed: Missing required field: fields.monthlyRent
```

## createLayerRenderer options

`createLayerRenderer(options)` from `@asterdoc/sdk` builds the MIME-selected engine with options the render call does not take directly. Pass it as `renderer`:

```typescript
import { createLayerRenderer } from "@asterdoc/sdk";

const html = await draft.render({
  layer: "html",
  renderer: createLayerRenderer({ textSignatureOptions: { cssClass: "signature" } }),
});
```

| Option | Applies to | Effect |
|--------|-----------|--------|
| `formatter`, `progressive` | all | As in [Render options](#render-options) |
| `textSignatureOptions` | text | `format` (`"text"`, `"html"`, `"markdown"`; defaults from the layer's MIME type), `placeholder` and `captured` text per directive (a string or a function of the context), `altText`, `cssClass` |
| `docxSignatureOptions` | DOCX | `placeholder` and `captured` text per directive |
| `expressions` | text, DOCX | `{ functions, signatures }`: host functions templates can call. A function needs a signature ([logic.md](./logic.md)) |

`placeholder` and `captured` take keys `signature`, `initials`, `signatureDate`, `capacity` and `printedName`. The default output of each directive is in [templates.md](./templates.md#directive-output).

## Resolvers

A resolver reads the bytes of file layers, layer fonts and instruction files. Any object with `read(path): Promise<Uint8Array>` works.

| Resolver | Import | Rules |
|----------|--------|-------|
| Filesystem | `createFsResolver({ root })` from `@asterdoc/resolvers/fs` | Reads under `root` only. `../`, backslashes and drive paths fail. A leading `/` is stripped |
| HTTP | `createHttpResolver({ baseUrl, fetch? })` from `@asterdoc/resolvers/http` | Same path rules as the filesystem resolver, beneath `baseUrl`. Pass `fetch` to add host, timeout or size limits |
| Memory | `createMemoryResolver({ contents })` from `@asterdoc/resolvers/memory` | Keys match the layer's `path` exactly. Browser-safe |

```typescript
import { createMemoryResolver } from "@asterdoc/resolvers/memory";

const resolver = createMemoryResolver({
  contents: {
    "templates/lease.md": "# Lease\n\nRent: {{fields.monthlyRent}}", // layer path: "templates/lease.md"
    "templates/lease.pdf": pdfBytes, // layer path: "templates/lease.pdf"
  },
});
```

Write each memory key exactly as the layer's `path`: `"/templates/lease.md"` misses `templates/lease.md` with `Resolver content not found`. Use the memory resolver in unit tests, so they read no files.

## Direct engines

Call an engine directly to render a template you hold outside an artifact. Data is a flat record of field values; pass `form` to format them by type.

```typescript
import { renderText } from "@asterdoc/render/text";

const text = renderText({
  template: "# Lease\n\nRent: {{fields.monthlyRent}}",
  data: { monthlyRent: { amount: 1500, currency: "USD" } },
  form: schema,
});
// Rent: $1,500.00
```

| Function | Import | Options besides `template`, `data`, `form`, `formatter` |
|----------|--------|--------------------------------------------------------|
| `renderText` (sync, `string`) | `@asterdoc/render/text` | `mimeType` (`text/html` and `text/markdown` escape values), `progressive`, `signatureOptions: TextSignatureOptions`, `expressions`, `layer` |
| `renderPdf` (async) | `@asterdoc/render/pdf` | `bindings`, `layerFont`, `standardFont`, `format`, `overlays` |
| `renderDocx` (async) | `@asterdoc/render/docx` | `signatureOptions: DocxSignatureOptions`, `expressions`, `layer`, `format` |

`renderPdf({ overlays })` draws text or images at `page`, `x`, `y` (PDF points from the bottom-left corner), for example on a flat PDF with no form fields. A text overlay takes `text` or a `field` path, plus optional `fontSize`, `width`, `height` and `color`.

## PDF utilities

All from `@asterdoc/render/pdf`:

| Task | Function |
|------|----------|
| List form fields | `inspectAcroFormFields(pdf)` |
| Page count and sizes | `inspectPdf(pdf)` → `{ pages: [{ width, height }] }` |
| Check that bound values fit their fields | `checkPdfBindingFit({ template, form, bindings })` |
| Read a filled PDF back into data | `extractPdfData(...)`, or `form.extract(pdf)` ([pdf.md](./pdf.md)) |
| Flatten form fields into page content | `flattenPdf(pdf)`. A value it cannot draw fails with `PdfFieldFillError`, naming the field |
| Merge PDFs in order | `mergePdfs([a, b])` |
| Keep some pages | `selectPdfPages(pdf, [1, 3])` (1-based) |
| Find text or signing markers | `locate(pdf, queries)` |

## CLI

```bash
asterdoc render lease.json --data data.json                   # rendered layer to stdout
asterdoc render lease.json --data data.json --layer pdf --out lease.pdf
asterdoc render lease.json --data '{"fields":{"tenantName":"Ada"}}'
asterdoc render lease.json --dry-run                          # resolve the layer, render nothing
```

| Flag | Behavior |
|------|----------|
| `--data <pathOrJson>` | A complete, valid payload `{ fields, parties?, annexes? }` from a JSON/YAML file, `-` (stdin) or inline JSON. Forms only: other kinds print a warning and render raw |
| (no `--data`) | Prints the raw layer: the template text, or the PDF bytes unchanged |
| `--layer <key>` | Layer to render. Default: `defaultLayer`, then the first declared layer |
| `--out <file>` | Write to a file and print a summary. Without it, the content goes to stdout |
| `--format json` | Prints the `--out` or `--dry-run` summary as JSON. It does not change rendered content |
| `--dry-run` | Validate and resolve the layer only |

The CLI resolves layer files from the artifact's directory. It renders text, PDF and DOCX layers. For React layers use the SDK with `renderers`; `asterdoc check` finds faults and `asterdoc dev` previews compositions. Neither produces final React-layer output. Preview incomplete data through the SDK's progressive fill and render flow because CLI `--data` requires a complete valid payload.

Text, PDF, and DOCX rendering ship in the CLI. React layers require the project dependencies described by the `asterdoc-react` skill.

## Errors

| Error | Cause | Fix |
|-------|-------|-----|
| `UnboundResolverError: Layer "x" is file-backed ... but no resolver is bound` | File layer, no resolver | Pass `{ resolver }` where you construct the artifact |
| `Resolver path "../x" resolves outside the configured root` (`ERR_RESOLVER_OUTSIDE_ROOT`) | Path leaves the resolver root | Move the file under the artifact's directory |
| `Resolver content not found: "x"` (`ERR_RESOLVER_NOT_FOUND`) | Memory key differs from the layer path, or the HTTP resolver got a 404 from its fetch | Use the layer's `path` string as the key, or publish the file under the base URL |
| `ERR_RESOLVER_INVALID_OPTIONS` | A resolver was created with a bad `root`, `baseUrl` or `contents` | Pass the options in the table above |
| `Layer "x" not found` | Wrong `layer` or `defaultLayer` | Use a key from `layers` |
| `LayerChecksumError` (`layerKey`, `path`, `target`: `layer` or `font`, `expected`, `actual`) | The resolver returned bytes that differ from the layer's `checksum` | Restore the file, or run `asterdoc fix -y` to record the new one |
| `FormValidationError`, `FormRuleViolationError` | `require: "complete"` on an incomplete draft | Fill the open values ([filling.md § Readiness](./filling.md#readiness)) |
| `Cannot format fields.x (phone, unsupported): Phone style "national" needs the phone provider` (`missing_format_provider`) | A formatter without the lookup provider a format needs | Add `providers` ([formatting.md § Lookup providers](./formatting.md#lookup-providers)), or omit `formatter` |
| `UnregisteredLayerRendererError` | React layer without a renderer | Pass `renderers` (the `asterdoc-react` skill) |
| `Unsupported render layer MIME type: x` | No engine for the MIME type | Use a type from [layers.md](./layers.md#mime-type-and-engine) |
| `TemplateError` | An expression failed at render | Fix the expression at the reported layer, line and column ([templates.md](./templates.md)) |
| `PdfFieldFillError` (`overflow`, `comb-length`, `missing-glyph`, `unsupported-script`, `unknown-option`) | A value does not fit, cannot be drawn, or is no state or option of the PDF field | See [pdf.md](./pdf.md) |
