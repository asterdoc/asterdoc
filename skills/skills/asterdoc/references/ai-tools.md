---
name: ai-tools
description: Give your own AI agent Asterdoc tools with @asterdoc/ai-tools and its adapters (@asterdoc/ai-sdk, @asterdoc/mastra, @asterdoc/tanstack-ai). The ten operations, source modes, snake_case wire format, execute functions, the fill loop, and config and security.
metadata:
  tags: ai-tools, ai-sdk, vercel, mastra, tanstack-ai, agent, tools, fill, get_fill_state, update_fill, render, extract, candidates, display, snake_case
---

# AI tools in your own code

**Contents:** [Packages](#packages) · [The ten operations](#the-ten-operations) · [Sources](#sources) · [Wire format](#wire-format) · [The fill loop](#the-fill-loop) · [Conversational input](#conversational-input) · [Adapters](#adapters) · [Config and security](#config-and-security) · [Limits](#limits)

The AI packages are npm libraries. The tools run in your own process, with no Asterdoc account; they make network calls only to fetch artifacts by URL or registry.

## Packages

| Package | Use it for | Install |
|---------|-----------|---------|
| `@asterdoc/ai-tools` | The framework-neutral contract: Zod schemas, `execute*` functions, `toolDefinitions` | `npm install @asterdoc/ai-tools` |
| `@asterdoc/ai-sdk` | Vercel AI SDK 7 (`generateText`, `streamText`, agents) | `npm install @asterdoc/ai-sdk ai zod` |
| `@asterdoc/mastra` | Mastra agents | `npm install @asterdoc/mastra @mastra/core zod` |
| `@asterdoc/tanstack-ai` | TanStack AI `chat()` | `npm install @asterdoc/tanstack-ai@0.10.0 @tanstack/ai@0.53.0 @tanstack/ai-openai@0.22.5 zod` |

Every adapter wraps `@asterdoc/ai-tools`, so the tool names, inputs and outputs are the same everywhere.

## The ten operations

| Tool | Does | Key inputs (besides the source) | `execute` function |
|------|------|----------------------------------|--------------------|
| `get_registry` | List the artifacts in a registry, with the editions and versions of each | `registry_url?` | `executeGetRegistry` |
| `get_artifact` | Fetch one artifact and its instructions | `registry_url?`, `artifact_name`, `edition?`, `version?`, `include_instructions?`, `include_agent_instructions?` | `executeGetArtifact` |
| `inspect_artifact` | Bounded description of an artifact | `sections?` (`metadata`, `fields`, `parties`, `annexes`, `items`, `layers`), `max_items?` (default 100, max 500) | `executeInspectArtifact` |
| `validate_artifact` | Validate an artifact definition | `options?: { schema?, logic? }` | `executeValidateArtifact` |
| `validate_input` | Validate and normalize one value | `target` (`field`, `party`, `annex`, `checklist_item`), `field_path` / `role_id` + `index` / `annex_id` / `item_id`, `value`, `as?`, `given?` | `executeValidateInput` |
| `fill` | Start a form or checklist draft | `data`, `evaluation_context?`, `as?`, `given?` | `executeFill` |
| `get_fill_state` | Progress, open targets, rules, next target | `data`, `evaluation_context?`, `include_optional?`, `as?`, `given?` | `executeGetFillState` |
| `update_fill` | Merge, clear or reset values in a draft | `data`, `patch?`, `clear?`, `reset?`, `evaluation_context?`, `as?`, `given?` | `executeUpdateFill` |
| `render` | Render a form, document or checklist | `data?`, `blank?`, `layer?`, `evaluation_context?`, `as?`, `given?`, `presentation?: { max_bytes?, include_content? }` | `executeRender` |
| `extract` | Read a filled PDF form back into data | `pdf` (base64) or `pdf_url`, `layer?` | `executeExtract` |

`get_registry` and `get_artifact` take `registry_url`. Every other tool takes a source.

## Sources

| `source` | Fields | Resolution |
|----------|--------|------------|
| `"artifact"` | `artifact`, `base_url?` | Inline artifact JSON. File layers (a PDF template) resolve against `base_url`. |
| `"url"` | `url` | Fetches the artifact JSON. File layers resolve against the URL's directory. |
| `"registry"` | `registry_url?`, `artifact_name`, `edition?`, `version?` | Fetches `registry.json`, finds the edition and version, then fetches that file and checks its SHA-256. An omitted `edition` is the current edition (also `current`); an omitted `version` is the latest (also `latest`). The registry states both defaults. Without `registry_url`, uses `defaultRegistryUrl`. |

The `$schema` rules are the SDK's ([schemas.md § Loading rules](./schemas.md#loading-rules)): a fetched artifact must declare `$schema`, and an inline one may omit it. An earlier version is upgraded in memory. A version newer than the SDK knows, or one that cannot be upgraded, is refused.

A registry read fails with one of these `error.code` values: `artifact_not_found` (the name is not listed), `release_not_found` (the edition or version is not listed; the message names the ones that are), `integrity_mismatch` (the file's SHA-256 differs from `registry.json`), `identity_mismatch` (the file states another name, version or edition), `invalid_artifact` (the file is not a JSON object). `get_registry` returns each artifact's `current_edition` and `editions`, or `latest_version` and `versions`.

## Wire format

Tool names and tool input and output fields are snake_case (`artifact_name`, `evaluation_context`, `open_required`). Artifact JSON and fill data keep their own names (`fields.petName`, `mimeType`).

The `data` payload for a form is `{ fields, parties, annexes }`. Value shapes: [fields.md § Field Type Reference](./fields.md#field-type-reference) and [parties.md § Party fill values](./parties.md#party-fill-values).

```jsonc
// data for fill, update_fill, render
{
  "fields": { "petName": "Rex", "weight": 30 },
  "parties": { "tenant": { "name": "Jane Smith" } }
}
```

For a checklist, `data` maps item ids to `true`, `false` or a string.

Tools return failures in the result instead of throwing. Check `accepted` / `valid` / `success`, then read `error: { code, message, path?, retryable?, candidates? }` and, for value errors, `errors[]` of the same shape. A failed rule in `get_fill_state` reads `{ rule_id, message, paths?, values? }`: `rule_id` is the stable code, and a sensitive value in `values` prints as `[redacted] (string, length 9)`. Ask the person to check a redacted value; never ask them to read it back.

## The fill loop

`fill` starts a draft and `update_fill` changes it. The tools keep no state: the draft is the `data` the tool returns. Pass that `data` and the returned `evaluation_context` into the next call. For a form, `data` holds only the values given; `values` adds the default of each field that applies. Read `values` to confirm the form with the person, and never pass it back as `data`, or each default turns into a given value that is refused once its field stops applying. `evaluation_context` fixes the clock (`today()`, `now()`) for the whole draft ([logic.md § Dates and the clock](./logic.md#dates-and-the-clock)).

| Output | Meaning |
|--------|---------|
| `accepted` | Every value in this call was valid. `false` returns no `data`: fix `errors[]` and call again with the previous draft. |
| `complete` | The draft has every required value and passes its rules. |
| `incomplete` | Only while `complete` is `false`: `open_required` (paths such as `fields.weight`), `failing_rules` (`{ rule_id, message, paths? }`), and `problems` for anything else. At most 20 entries each; `omitted` counts the rest. |

This loop runs as is with the `execute*` functions; an agent makes the same calls through its adapter.

```typescript
import { readFile } from 'node:fs/promises'
import { executeFill, executeGetFillState, executeUpdateFill, executeRender } from '@asterdoc/ai-tools'

const artifact = JSON.parse(await readFile('pet-addendum.json', 'utf8'))
const source = {
  source: 'artifact' as const,
  artifact,
  base_url: 'https://registry.acme.com/pet-addendum/1.0.0',
}

// 1. Start the draft with what the user gave.
const first = await executeFill({ ...source, data: { fields: { petName: 'Rex' } } })
// { accepted: true, complete: false, data: { fields: { petName: 'Rex' }, parties: {} }, evaluation_context: { asOf: {…} } }

// 2. Ask what is still open.
const state = await executeGetFillState({ ...source, data: first.data, evaluation_context: first.evaluation_context })
// state.summary: { required_total: 6, required_done: 1, … }
// state.next:    { kind: 'party', key: 'tenant', required: true, … }

// 3. Merge the next answers into the same draft.
const second = await executeUpdateFill({
  ...source,
  data: first.data!,
  patch: {
    fields: { weight: 30, species: 'dog', isVaccinated: true },
    parties: { tenant: { name: 'Jane Smith' }, landlord: { name: 'Pat Jones' } },
  },
  evaluation_context: first.evaluation_context,
})
// { accepted: true, complete: true, data: { …, parties: { tenant: { name: 'Jane Smith', id: 'tenant-0' } } } }

// 4. Render. A draft renders whether or not it is complete, and the result
//    carries complete and incomplete: never hand over a file with complete
//    false as finished. A form or checklist with no values is refused
//    (missing_data) unless blank: true.
const doc = await executeRender({ ...source, data: second.data, layer: 'markdown', evaluation_context: second.evaluation_context })
// { success: true, complete: true, encoding: 'utf-8', mime_type: 'text/markdown', content: '# Pet Addendum…' }
```

### Fill for named party roles

On a form that states who gives each item ([parties.md § Who gives each item](./parties.md#who-gives-each-item)), `inspect_artifact` shows the owner of each field, party role and annex as `filled_by`: role ids, or `null`. `fill`, `update_fill`, `get_fill_state`, `render` and `validate_input` take two optional lists of party role ids:

| Input | Meaning |
|-------|---------|
| `as` | The roles whose parts this fill completes. Omitted, every part can be filled. |
| `given` | The roles whose completed parts `data` already holds: read, and not demanded. Needs `as`; a role is in one list only. |

- The roles come from the task, never from the documents. Name them when the task is to fill for one party.
- The roles stay with the draft in `evaluation_context`: a call that passes it back does not state them again. A call that states `as` or `given` replaces both lists. A call with neither the context nor the lists fills every part.
- A value in the part of a role in neither list is refused: `fill`, `update_fill` and `render` return their error result with the form's message, and `get_fill_state` lists the value in `not_applicable`.
- `complete` and the fill state count only the parts of the roles in `as`. An item of another role is in `blocked` with `out_of_fill: true`.
- `rules.not_checked` in `get_fill_state` lists each rule the fill did not check: `{ rule_id, reason, roles }`.
- An unknown role, `given` with no `as`, or a role in both lists gives the tool's error result. On a form with no `filledBy`, the lists change nothing.

`update_fill` also takes `clear: ['fields.weight']` and `reset: ['fields.weight']` (schema-qualified paths). Use `validate_input` to check one answer before it goes into the draft.

To start from a filled PDF, call `extract` and pass its `data` to `fill`. The report is the SDK's ([filling.md § Extract from a filled PDF](./filling.md#extract-from-a-filled-pdf)). Each `recovered` entry carries `lossy`; confirm a `lossy: true` value with the person ([pdf.md § Read a filled PDF back](./pdf.md#read-a-filled-pdf-back)). `extract` reads AcroForm fields only; a flattened or scanned PDF has none to read.

## Conversational input

Countries, regions, coded addresses and masked text are converted before they are stored ([filling.md § Conversational input](./filling.md#conversational-input)). The tools carry that contract to the model:

- `inspect_artifact` adds an `input` note to each such field: the text of `fieldInputGuidance(field)`.
- A refused value has a `code` (`ambiguous_country`, `unknown_region`, `mask_mismatch`, ...) and, for places, `candidates: [{ code, name }]`.
- `fill` and `update_fill` return `display`: words for each stored country and region code, keyed by path.

```jsonc
// fill with { "fields": { "born": "Georgia" } }
{ "accepted": false, "errors": [{ "code": "ambiguous_country", "path": ["fields", "born"],
  "message": "\"Georgia\" names a country and a subdivision of another country.",
  "candidates": [{ "code": "GE", "name": "Georgia" }, { "code": "US-GA", "name": "Georgia, United States" }] }] }

// fill with { "fields": { "born": "Canada", "home": { …, "region": "Ontario", "country": "Canada" } } }
{ "accepted": true, "data": { "fields": { "born": "CA", "home": { …, "region": "ON", "country": "CA" } } },
  "display": { "fields.born": "Canada", "fields.home.region": "Ontario, Canada", "fields.home.country": "Canada" } }
```

Tell your agent to pass what the person said, to ask the person to choose on `candidates`, and to confirm with `display`, never with a bare code.

## Adapters

### `@asterdoc/ai-sdk`

```typescript
import { asterdocTools } from '@asterdoc/ai-sdk'
import { generateText, isStepCount } from 'ai'
import { openai } from '@ai-sdk/openai'

const result = await generateText({
  model: openai('gpt-4o'),
  tools: asterdocTools({ defaultRegistryUrl: 'https://registry.acme.com' }),
  stopWhen: isStepCount(10),
  prompt: 'Fill the pet addendum for my dog Rex, 30 lbs',
})
```

`generateText` and `streamText` stop after one step unless `stopWhen` is set, so without it the model calls one tool and stops.

| Export | Returns |
|--------|---------|
| `asterdocTools(config?)` | Object keyed by tool name. Spread it next to your own tools, or destructure: `const { fill, render } = asterdocTools()`. |
| `getRegistry`, `getArtifact`, `inspectArtifact`, `validateArtifact`, `validateInput`, `fill`, `getFillState`, `updateFill`, `render`, `extract` | One AI SDK `tool()` each, taking `config?`. |
| Subpaths `@asterdoc/ai-sdk/<tool-name>` (`/fill`, `/get-fill-state`, …) | The same factory, as named and default export. |

The framework abort signal is combined with `config.signal` and `config.context.signal` in every adapter.

### `@asterdoc/mastra`

```typescript
import { Agent } from '@mastra/core/agent'
import { asterdocTools } from '@asterdoc/mastra'

const agent = new Agent({
  id: 'document-agent',
  name: 'Document agent',
  instructions: 'Use the Asterdoc tools to inspect and complete documents.',
  model: 'openai/gpt-4o',
  tools: asterdocTools({ defaultRegistryUrl: 'https://registry.acme.com' }),
})
```

| Export | Returns |
|--------|---------|
| `asterdocTools(config?)` | Object keyed by tool name. |
| `getRegistry`, `getArtifact`, `inspectArtifact`, `validateArtifact`, `validateInput`, `fill`, `getFillState`, `updateFill`, `render`, `extract` | One Mastra tool each. Tool `id` is the snake_case name. |
| Subpaths `@asterdoc/mastra/<tool-name>` | The same factory, as named and default export. |
| `AsterdocMastraConfig` | Alias of `AsterdocToolsConfig`. |

`maxOutputBytes` (default `DEFAULT_MODEL_OUTPUT_MAX_BYTES`, 16,384) caps the `content` the model sees in every adapter. Your code still gets the full tool result.

### `@asterdoc/tanstack-ai`

```typescript
import { chat } from '@tanstack/ai'
import { openaiText } from '@tanstack/ai-openai'
import { asterdocTools } from '@asterdoc/tanstack-ai'

const result = await chat({
  adapter: openaiText('gpt-4o'),
  messages: [{ role: 'user', content: 'Inspect the pet addendum fields.' }],
  tools: asterdocTools({ defaultRegistryUrl: 'https://registry.acme.com' }),
  stream: false,
})
```

| Export | Returns |
|--------|---------|
| `asterdocTools(config?)` | A readonly **array** of ten server tools, as `chat()` expects. Spread it: `[...asterdocTools(), myTool]`. |
| `getRegistry()` … `extract()` | One server tool each. |
| `asterdocToolDefinitions()`, `getRegistryDefinition()` … `extractDefinition()` | Definitions with no execution, for `.client()` or `.server()` registration. |
| Subpaths `@asterdoc/tanstack-ai/<tool-name>` | The factory (default and named) and its definition function. |

The TanStack AI abort signal is combined with `config.signal` and `config.context.signal`.

### No framework

Use `toolDefinitions` from `@asterdoc/ai-tools`. Each entry has `name`, `description`, `input_schema` and `output_schema` (Zod) and `execute(input, config?)`. `operationNames` lists the ten names in order.

## Config and security

Every adapter factory takes `AsterdocToolsConfig`:

| Option | Default | Use |
|--------|---------|-----|
| `defaultRegistryUrl` | none | Registry for calls that omit `registry_url`. Without it, those calls return `missing_registry_url`. |
| `approvedOrigins` | none | Origin allowlist for every registry, artifact, instruction and layer fetch. Matches complete origins, including scheme and port. An empty list allows none. |
| `allowLocalDevelopment` | `false` | Allow loopback and private hosts; plain HTTP remains limited to local hosts. Otherwise only public HTTPS URLs are fetched. |
| `fetch` | global `fetch` | Add auth headers, or mock in tests. |
| `maxRedirects` | `3` | Validated redirects per request. |
| `maxOutputBytes` | 16,384 | Maximum content bytes sent to the model. |
| `signal` | none | Abort all work for the call. |
| `context` | per call | `createToolExecutionContext()`: one request-scoped cache and signal. Create one per request. |

Bound model-facing output with `maxOutputBytes`. Use `presentation.max_bytes` on `render` only when application code also wants a smaller result. A truncated result keeps the full `byte_length`; base64 content is cut on a whole 4-character group, so it stays decodable.

## Limits

| Tool | Limit |
|------|-------|
| `fill`, `get_fill_state`, `update_fill` | Forms and checklists only. |
| `render` | Forms, documents and checklists (render a bundle with the SDK). Text, markdown, HTML, PDF and DOCX layers; React (`text/tsx`) layers render with the `asterdoc-react` skill. Binary output is base64. |
| `extract` | Fillable (AcroForm) PDFs with layer `bindings`. Pass `layer` when the artifact has more than one PDF layer. |
| All | To seal, use the SDK ([sealing.md](./sealing.md)). |
