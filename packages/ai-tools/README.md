<p align="center">
  <a href="https://asterdoc.com?utm_source=github&utm_medium=ai-tools" target="_blank" rel="noopener noreferrer">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://assets.asterdoc.com/asterdoc-logo-400x400-dark.png" type="image/png">
      <img src="https://assets.asterdoc.com/asterdoc-logo-400x400-dark.png" height="64" alt="Asterdoc logo">
    </picture>
  </a>
  <br />
</p>

<h1 align="center">@asterdoc/ai-tools</h1>

<div align="center">

[![Asterdoc documentation](https://img.shields.io/badge/Documentation-Asterdoc-red.svg)](https://docs.asterdoc.com?utm_source=github&utm_medium=ai-tools)
[![Follow on Twitter](https://img.shields.io/twitter/follow/asterdoc?style=social)](https://x.com/asterdoc)

</div>

[Asterdoc](https://asterdoc.com?utm_source=github&utm_medium=ai-tools) is **documents as code**. It lets developers and AI agents define, validate, and render business documents using typed, composable schemas. This eliminates template drift, broken mappings, and brittle glue code — while giving AI systems a reliable document layer they can safely read, reason over, and generate against in production workflows.

## Package overview

Framework-neutral AI tool definitions for Asterdoc. Provides Zod input schemas, execute functions, and an HTTP registry client that any AI framework adapter can wrap.

- **10 tools** - registry discovery, retrieval, inspection, validation, filling, fill-state inspection, updates, rendering, and PDF extraction
- **No framework dependency** - Pure tool protocol, no AI SDK lock-in
- **3 source modes** - Run operations against artifact JSON, a URL, or an indexed registry item
- **Registry client** - Fetch artifacts from any Asterdoc registry over HTTPS
- **Bounded output** - Request-scoped caching, cancellation, limits, and selectable render presentation

This package is the foundation for `@asterdoc/ai-sdk` (Vercel AI SDK), `@asterdoc/mastra` (Mastra), and `@asterdoc/tanstack-ai` (TanStack AI). Advanced users can build custom adapters for other frameworks.

## Installation

```bash
npm install @asterdoc/ai-tools
```

## Usage

### Direct usage (no framework)

```typescript
import {
  toolDefinitions,
  executeGetRegistry,
  executeGetArtifact,
  executeInspectArtifact,
  executeValidateArtifact,
  executeValidateInput,
  executeFill,
  executeGetFillState,
  executeUpdateFill,
  executeRender,
} from "@asterdoc/ai-tools";

// Fetch available artifacts from a registry
const registry = await executeGetRegistry({
  registry_url: "https://registry.acme.com",
});

// Fetch a specific artifact
const { artifact } = await executeGetArtifact({
  registry_url: "https://registry.acme.com",
  artifact_name: "pet-addendum",
});

// Validate the artifact schema
const validation = await executeValidateArtifact({ source: "artifact", artifact });

// Fill with data and check for errors
const fillResult = await executeFill({
  source: "artifact",
  artifact,
  data: {
    fields: { petName: "Buddy", species: "dog", weight: 45, isVaccinated: true },
    parties: {
      tenant: { id: "tenant-0", name: "Jane Doe" },
      landlord: { id: "landlord-0", name: "Acme Properties LLC", legalName: "Acme Properties LLC" },
    },
  },
});

if (!fillResult.accepted) throw new Error(fillResult.error?.message);

const state = await executeGetFillState({
  source: "artifact",
  artifact,
  data: fillResult.data,
  evaluation_context: fillResult.evaluation_context,
});

// Render to markdown (inline)
const rendered = await executeRender({
  source: "artifact",
  artifact,
  data: fillResult.data,
  evaluation_context: fillResult.evaluation_context,
  layer: "markdown",
});
```

### Render modes

The render tool supports three input modes via discriminated union:

| Mode | Fields | Resolution |
|------|--------|------------|
| `source: 'artifact'` | `artifact`, `base_url?` | Direct, no fetch needed |
| `source: 'url'` | `url` | Fetches artifact JSON and derives its layer base URL |
| `source: 'registry'` | `registry_url`, `artifact_name`, `edition?`, `version?` | Fetches `registry.json`, finds the edition and version (by default the current edition and the latest version), then retrieves that file and checks its SHA-256 |

### Configuration

```typescript
import type { AsterdocToolsConfig } from "@asterdoc/ai-tools";

const config: AsterdocToolsConfig = {
  defaultRegistryUrl: "https://registry.acme.com",
  fetch: customFetchWithAuth,
  approvedOrigins: ["https://registry.acme.com"],
  maxOutputBytes: 200_000,
};
```

The configured default is used only when an operation omits `registry_url`; an explicit input always wins. `maxOutputBytes` bounds content sent to a model while leaving application results complete, and defaults to 16,384. Local HTTP/loopback access requires `allowLocalDevelopment: true`. An empty `approvedOrigins` allows no origin; leave it out to allow every public one. `approvedOrigins` should be used with a connection-level egress policy when sources are untrusted, because lexical hostname checks cannot prevent DNS rebinding.

## Tools

| Tool | Input | Output | Network? |
|------|-------|--------|----------|
| `get_registry` | `{registry_url?}` | `{registry_url, name, description?, items[]}`, each item with its editions and versions | Yes |
| `get_artifact` | `{registry_url?, artifact_name, edition?, version?}` | `{artifact, artifact_name, edition?, version, releases, base_url, instructions?, agent_instructions?}` | Yes |
| `inspect_artifact` | A source plus selectable sections | Bounded artifact projection, with `filled_by` on each field, party role and annex of a form that states `filledBy` | Source dependent |
| `validate_artifact` | A source plus validation options | `{valid, artifact_kind?, issues?, warnings?}` | Source dependent |
| `validate_input` | A source plus one field/party/annex/item value, and `{as?, given?}` | Typed normalized value or structured errors | Source dependent |
| `fill` | A source plus `{data, as?, given?, evaluation_context?}` | `{accepted, complete, incomplete?, data?, display?, evaluation_context?, errors?}` | Source dependent |
| `get_fill_state` | A source plus draft data and `{as?, given?, evaluation_context?}` | Progress, open targets with `filled_by`, rules with `not_checked`, and next target | Source dependent |
| `update_fill` | A source plus draft, patch, clear/reset paths, and `{as?, given?, evaluation_context?}` | Lossless reusable draft payload | Source dependent |
| `render` | A source plus optional data, layer, and `{as?, given?, evaluation_context?}` | Text or base64 result with byte length, and `complete` with `incomplete?` for a form or checklist | Source dependent |
| `extract` | A source plus a filled PDF (`pdf` base64 or `pdf_url`) and optional layer | `{layer, data, report}` read back from the PDF's form fields; each recovered entry carries `lossy` | Source dependent |

The public operation names and schemas are available from `toolDefinitions`. Wire fields use `snake_case`; artifact JSON keeps its own field names. Form and checklist fill output keeps the accepted payload shape (`fields`, `parties`, `annexes`, and supported signer data), so it can be passed directly to `update_fill` or `render`. For a form, `data` holds only the given values and `values` adds the defaults of the fields that apply; pass `data` back, so a default stays a default across calls. `accepted` means supplied values were accepted; `complete` reports whether every required item has a value and every rule passes. While it is `false`, `incomplete` lists the open required items and the failing rules, in `fill`, `update_fill` and `render`: a draft renders, so `success` does not mean that the form is finished. Fill stores canonical values: a country or region name becomes its ISO code, masked text loses its separators, and `display` gives the place name for each stored code so an agent can confirm it in words. A value that names no place or more than one fails with a `code` such as `unknown_country` and the `candidates` to ask the person to choose from. In `get_fill_state`, each rule failure names its `paths`, and a sensitive value it read shows as `[redacted]`.

### Fill for named party roles

A form can state who gives each item with `filledBy`. `inspect_artifact` then shows the owner of each field, party role and annex as `filled_by`: a list of party role ids, or `null` for an item that no party gives.

`fill`, `update_fill`, `get_fill_state`, `render` and `validate_input` take two optional lists of party role ids:

- `as`: the roles whose parts this fill completes. Omitted, every part of the form can be filled.
- `given`: the roles whose completed parts the data already holds. The fill reads them and does not demand them. The tools do not check that a given value did not change: a host that must guarantee this compares the data before and after. It needs `as` in the same call, and a role is in one list only.

The roles come from the task, never from the documents. Name them when the task is to fill for one party.

```typescript
const draft = await executeFill({
  source: "artifact",
  artifact,
  data: { parties: { serviceMember }, fields: { dodIdNumber: "1234567890" } },
  as: ["serviceMember"],
});

const state = await executeGetFillState({
  source: "artifact",
  artifact,
  data: draft.data,
  evaluation_context: draft.evaluation_context,
});
```

- The roles stay with the draft in `evaluation_context`. A call that passes it back does not state them again. A call that states `as` or `given` replaces both lists. A call with neither the context nor the lists fills every part.
- A value in the part of a role that is in neither list is refused: `fill`, `update_fill` and `render` return their error result with the message of the form. `get_fill_state` still returns the state, with the same entries in `errors` and the value in `not_applicable`. The item of the value is in `done`.
- `complete` and the fill state count only the parts of the roles in `as`. An unfilled item of another role is in `blocked` with `out_of_fill: true`. With no role named, no unfilled item has `out_of_fill`.
- A role that may not exist (`min: 0`) with no party in the data: the party is an open optional target, and each item of the role is in `blocked` with the role id in `blockedBy`, with and without named roles. A value there is refused until the party is in the data. `validate_input` has no fill data, so it cannot check this.
- `rules.not_checked` in `get_fill_state` lists each rule the fill did not check, with a `reason` and the `roles` that make it checked.
- An unknown role, `given` with no `as` in the same call, a role in both lists, or roles on a checklist gives the error result of the tool.
- On a form with no `filledBy`, the lists change nothing.

## Changelog

View the [Changelog](https://github.com/asterdoc/asterdoc/blob/main/CHANGELOG.md) for updates.

## Related packages

- [`@asterdoc/ai-sdk`](../ai-sdk) - Vercel AI SDK adapter
- [`@asterdoc/mastra`](../mastra) - Mastra adapter
- [`@asterdoc/tanstack-ai`](../tanstack-ai) - TanStack AI adapter
- [`@asterdoc/sdk`](../sdk) - Asterdoc framework SDK

## Contributing

We're open to all community contributions! If you'd like to contribute in any way, please read our [contribution guidelines](https://github.com/asterdoc/asterdoc/blob/main/CONTRIBUTING.md) and [code of conduct](https://github.com/asterdoc/asterdoc/blob/main/CODE_OF_CONDUCT.md).

## License

This project is licensed under the MIT license.

See [LICENSE](https://github.com/asterdoc/asterdoc/blob/main/LICENSE) for more information.
