---
name: sealing
description: The one signing lifecycle for forms. Signers and signatories, signature slots, seal and prepareSeal (local PDF, SealAdapter), capture, finalize, signatureMap and canonicalPdfHash, and packets with sealBundle and mergePdfs.
metadata:
  tags: sealing, signing, seal, prepareSeal, SealAdapter, signatureMap, canonicalPdfHash, capture, finalize, witnesses, packets, sealBundle, mergePdfs
---

# Sealing and signing

**Contents:** [Lifecycle](#lifecycle) · [1. Declare slots](#1-declare-slots) · [2. Bind signers](#2-bind-signers) · [3. Seal](#3-seal) · [4. Capture](#4-capture) · [5. Finalize](#5-finalize) · [Packets](#packets)

Sealing turns a filled draft into the document a signer signs: one flattened, canonical PDF, its SHA-256 hash (`canonicalPdfHash`), and a `signatureMap` that says where each signer signs. Placement and hashing always run in your process, so the result is verifiable. A signing ceremony (your e-sign provider, or your own UI) then captures signatures against that map.

## Lifecycle

```text
draft ── addSigner ── addSignatory ──┬── seal()             ──► signable (sealed: canonical PDF + signatureMap)
                                     └── prepareForSigning() ──► signable (unsealed: no PDF, no map)
signable ── capture* ── finalize() ──► executed
```

| Phase | Get there with | Changes allowed |
|-------|----------------|-----------------|
| `draft` | `form.fill(data)` | `update()`, parties, annexes, `addSigner`, `removeSigner`, `addSignatory`, `setTargetLayer` |
| `signable` | `draft.seal(options)` or `draft.prepareForSigning()` | Data is frozen. `capture*`, `addWitness`, `addAttestation` |
| `executed` | `signable.finalize()` | None. Read-only record with `executedAt` |

To store a form in any phase and load it back, see [filling.md § Persist and resume](./filling.md#persist-and-resume).

Import everything from `@asterdoc/sdk` (it re-exports `@asterdoc/core`). `mergePdfs` comes from `@asterdoc/render/pdf`.

## 1. Declare slots

A layer declares where each party signs in its `signatures` map. Write the slots by [layers.md § Signature slots](./layers.md#signature-slots), and place `flow` slots in a text template with the [signing directives](./templates.md#signing-directives).

This scratch form has a PDF layer with absolute slots and a markdown layer with a `flow` slot. It is used through the rest of this file.

```json schema=artifact
{
  "$schema": "https://schema.asterdoc.com/2026-12-23.json",
  "kind": "form",
  "name": "pet-addendum",
  "version": "1.0.0",
  "title": "Pet Addendum",
  "fields": {
    "petName": { "type": "text", "label": "Pet name", "required": true, "maxLength": 20 },
    "weight": { "type": "number", "label": "Weight in pounds", "required": true, "min": 0, "max": 100 }
  },
  "parties": {
    "tenant": { "label": "Tenant", "partyType": "person", "signature": { "required": true } }
  },
  "defaultLayer": "pdf",
  "layers": {
    "pdf": {
      "kind": "file",
      "mimeType": "application/pdf",
      "path": "pet-addendum.pdf",
      "bindings": { "name": "petName", "weight": "weight" },
      "signatures": {
        "tenant-sig": {
          "party": { "role": "tenant" },
          "type": "signature",
          "placement": { "page": 1, "x": 72, "y": 300, "width": 200, "height": 30 }
        },
        "tenant-date": {
          "party": { "role": "tenant" },
          "type": "date_signed",
          "placement": { "page": 1, "x": 300, "y": 300, "width": 100, "height": 30 }
        }
      }
    },
    "summary": {
      "kind": "inline",
      "mimeType": "text/markdown",
      "text": "# Pet Addendum\n\nPet: {{fields.petName}}\n\nTenant signature: {{signature(parties.tenant, \"tenant-flow-sig\")}}",
      "signatures": {
        "tenant-flow-sig": { "party": { "role": "tenant" }, "type": "signature", "placement": "flow" }
      }
    }
  }
}
```

## 2. Bind signers

A **signer** is a person who signs. A **signatory** binds a signer to one filled party. Sealing and capture both read the binding. A person party with no signatories signs for itself: its signer id is its party id, and it needs no `addSigner`. An organization with no signatories has no signer.

```typescript
import { readFile } from 'node:fs/promises'
import { a } from '@asterdoc/sdk'
import { createFsResolver } from '@asterdoc/resolvers/fs'

const schema = JSON.parse(await readFile('pet-addendum.json', 'utf8'))
const form = await a.form.load(schema, { resolver: createFsResolver({ root: process.cwd() }) })

let draft = form.fill({
  fields: { petName: 'Rex', weight: 30 },
  parties: { tenant: { name: 'Jane Smith' } }, // id defaults to "tenant-0"
})
draft = draft
  .addSigner('jane', { person: { name: 'Jane Smith' } })
  .addSignatory('tenant', 'tenant-0', { signerId: 'jane' })
```

| Call | Shape | Notes |
|------|-------|-------|
| `addSigner(signerId, signer)` | `{ person: Person, adopted?: { signature?, initials? } }` | `adopted.*` is `{ image?, method: 'drawn' \| 'typed' \| 'uploaded' \| 'certificate' }`. A capture without its own image uses the adopted one. |
| `addSignatory(role, partyId, signatory)` | `{ signerId, capacity? }` | `capacity` is the title the signer signs as ("Managing Member"). One signer can sign for several parties. |
| `removeSigner(signerId)` | | Draft only. |

Bind the file resolver when you load the form. For Essentials, use `const form = await w9.load()` to bind the bundled resolver, then call `.seal()` on the draft.

## 3. Seal

| Goal | Call |
|------|------|
| Seal a PDF layer | `await draft.seal()` (local, no adapter) |
| Seal a markdown, HTML or DOCX layer | `await draft.setTargetLayer('summary').seal({ adapter })` |
| Seal a React (`text/tsx`) layer | `await draft.seal({ renderers })`: see the `asterdoc-react` skill |
| Sign one role's part of a form filled with `context.as` | `await draft.seal({ partial: true })` or `draft.prepareForSigning({ partial: true })` |
| Get the signature map without sealing | `await draft.prepareSeal(options)` (stays a draft) |
| Sign without a canonical PDF | `draft.prepareForSigning()` (no `signatureMap`, no hash) |

Signing needs the whole form to be valid, also when the draft was filled for named roles only. `partial: true` checks only the part of the roles in `context.as`, and the record keeps those roles.

`seal()` targets the draft's target layer: the artifact's `defaultLayer` unless `setTargetLayer(key)` changed it.

### PDF layer

```typescript
const signable = await draft.seal()

signable.phase             // 'signable'
signable.canonicalPdfBytes // Uint8Array: the flattened PDF the signer sees
signable.canonicalPdfHash  // 'sha256:59f0…'
signable.signatureMap      // [{ id: 'tenant-sig', signerId: 'jane', type: 'signature', page: 1, x: 72, y: 300, width: 200, height: 30, … }, …]
signable.integrity         // { contentHash: 'sha256:…', recordHash: 'sha256:…', sdkVersion: '0.12.0', uncovered: [] }
signable.sealWarnings      // what the seal reported without failing, such as a skipped slot
```

`integrity` records the definition the seal used. `contentHash` is the RFC 8785 canonical hash of the definition as stored, at its own `$schema`; `draft.contentHash()` returns the same value. A definition edited after it was read, or made in memory, hashes what `toJSON()` writes for it. Keys are sorted, so the order of `layers` is not part of the hash: set `defaultLayer` when the first layer matters. A runtime's definition is a frozen snapshot taken at fill; edit the authoring definition and fill again. `sdkVersion` and `migratedFrom` sit beside it and are not hashed. `uncovered` lists what the hash leaves out: a layer file or font with no `checksum`, a React module, and a renderer or adapter supplied at seal time. A declared `checksum` is checked against the bytes the resolver returns, at render and at seal; a mismatch throws `LayerChecksumError`.

`recordHash` covers everything the seal froze: the values above, the field values, parties, annexes, signers, signatories, target layer, context, `signatureMap` and `canonicalPdfHash`. Captures, witnesses and attestations come after the seal and are outside it. `runtimeFormFromJSON()` checks both hashes and throws `SealMismatchError` when the saved form is not what was sealed, or when a part of the seal is missing. To check a saved form with its stored PDF, use `verifySeal`:

```typescript
import { verifySeal } from '@asterdoc/sdk'

const check = await verifySeal(savedForm, storedPdfBytes, { recordHash: keptRecordHash })
check.valid      // boolean
check.mismatches // [{ part: 'seal' | 'definition' | 'record' | 'pdf', message }]
```

These hashes find a change. They are not a signature: a person who can change the saved form can also compute new hashes for it. Keep `recordHash` and `canonicalPdfHash` in a place that person cannot write to, and pass the `recordHash` you kept to `verifySeal`. A saved form with its seal taken out loads as an unsealed form, so where you expect a sealed one, check that `canonicalPdfHash` is there or call `verifySeal`, which reports `the form is not sealed`.

`signatureMap` entries are `SigningField` values: `id` (the slot id), `signerId`, `signerIndex`, `type`, `page` (1-based), `x`, `y` (points from the top-left), `width`, `height`, and optional `required` and `label`.

### Markdown, HTML or DOCX layer: `SealAdapter`

A non-PDF layer needs a converter that turns the rendered document into PDF bytes. Core does the placement itself, so a pure byte converter is enough.

```typescript
import type { SealAdapter } from '@asterdoc/sdk'

const adapter: SealAdapter = {
  async convert({ document }) {
    // document.content: string | Uint8Array, document.mimeType: 'text/markdown' | …
    return { pdf: await myHtmlToPdf(document.content) }
  },
}

const signable = await draft.setTargetLayer('summary').seal({ adapter })
```

For `flow` slots, core renders twice: a pass with invisible markers that it locates in the converted PDF, then a clean pass that becomes the canonical document. If the markers move a line wrap between the passes, the seal fails instead of placing a field in the wrong spot.

| `SealOptions` | Use |
|---------------|-----|
| `adapter` | Converter for a non-PDF layer. |
| `renderers` | Renderer registry keyed by MIME type. A React layer renders through it and needs no adapter. |
| `renderer` | Custom renderer for the sealed layer. Not allowed with `flow` slots. |
| `locate` | Custom `SealLocator` for anchor placements. The built-in locator is the default. |
| `formatter` | Value formatting for every seal render pass. See [formatting.md](./formatting.md). |
| `partial` | `true` seals a draft filled for named roles without the parts of the other roles. |

### Inspect placements first

`prepareSeal()` resolves the signature map and returns the unflattened PDF it describes. The form stays a draft. Use it when an envelope flow needs coordinates before you commit.

```typescript
const prep = await draft.prepareSeal()
prep.signatureMap // same fields seal() produces
prep.provenance   // { 'tenant-sig': 'declared', … }: 'declared' | 'anchor' | 'marker'
prep.warnings     // for example, slots skipped because a party index is unfilled
prep.pdf          // the converted PDF, before flattening
```

### Seal errors

`seal()` and `prepareSeal()` throw `SealConfigError` before anything renders. `error.problems` lists every problem.

| Message contains | Fix |
|------------------|-----|
| `required slots without signatories: slot "tenant-sig" (tenant[0]) has no signatory` | The party is an organization with no signatory. `addSignatory(role, partyId, { signerId })` for that party. |
| `party role "tenant" requires a signature but no signature slot places it on this layer` | Add a `signature` slot for the role on the layer you seal, or seal another layer. |
| `tenant[1] has no signature slot on this layer` | Each party that must sign needs a `signature` slot at its index. An `initials` slot alone is not enough. Add the slot, or fill fewer parties. |
| `tenant[0] has 2 signatories and one place to sign, so "sam" cannot sign` | A slot takes one signer for each party. Give the party one signatory, or make the second person a party of the role. |
| `the signature map the adapter reported does not fit this form` | On a layer with no slots the adapter gives the map. Each `signerId` in it must be a signer or a party of the form, and each signer who must sign needs a `signature` field. |
| `slot "x" references unknown party role "y"` | Fix `party.role` in the slot. |
| `Cannot seal text/markdown without a converter` | Pass `adapter`, or seal a PDF layer. |
| `'flow' placement needs a text-template layer` | Use absolute or anchor placement on PDF layers. |
| `flow supports signature and initials` | Give `date_signed`, `capacity` and `printed_name` slots absolute or anchor placement. |
| `'flow' placement is incompatible with a custom renderer override` | Drop `renderer`, or change the slot's placement. |
| `declares no signature slots` | `prepareSeal()` needs a layer with `signatures`. Add slots, or call `seal()`. |
| `form has no parties` / `no party has a required signature` | A layer with no slots seals only for a party whose signature is required and that has a signer: a person, or an organization with a signatory. |

A slot for an unfilled party index (for example `tenant` index 2 when one tenant is filled) is skipped with a warning, not an error. A signatory with no slot, in a role whose signature is not required, is a warning too. `prepareSeal()` returns them in `warnings`, and a sealed form in `sealWarnings`.

## 4. Capture

Captures record a signature against a slot. On a sealed form the location is a `signatureMap` id. Sign-date fields (`date_signed`) are stamped at signing and take no capture.

```typescript
let signed = signable.captureSignature('tenant', 'tenant-0', 'jane', 'tenant-sig', {
  image: 'data:image/png;base64,iVBORw0KGgo…',
  method: 'drawn',
})
```

| Method | Slot type | Extra argument |
|--------|-----------|----------------|
| `captureSignature(role, partyId, signerId, locationId, options?)` | `signature` | `options.image`, `options.method`, `options.timestamp` |
| `captureInitials(role, partyId, signerId, locationId, options?)` | `initials` | as above |
| `captureCapacity(role, partyId, signerId, locationId, text, options?)` | `capacity` | `text`: the title |
| `capturePrintedName(role, partyId, signerId, locationId, text, options?)` | `printed_name` | `text`: the name |

Each capture checks its slot and throws with the value it rejects:

| Error | Cause |
|-------|-------|
| `Signer with ID "jane" not found in registry` | No `addSigner` for that id. A person party with no signatories captures with its party id as `signerId`. |
| `signer "jane" is not a signatory for party "tenant-0" in role "tenant"` | No `addSignatory` binding. |
| `location "x" not found in signatureMap` | Sealed form: the location is not a slot id. |
| `location "tenant-sig" already has a signature capture for signer "jane"` | A slot takes one capture. To redo it, capture on the form instance from before the first capture. |

Read progress with `getSignatureStatus(role)`, `getOverallSignatureStatus()`, `getCapturesForParty(role, partyId)` and `getCapturesForLocation(locationId)`.

### Witnesses and attestations

Add them in the signable phase. A witness is always a person.

```typescript
signed = signed
  .addWitness({ id: 'witness-0', party: { name: 'Sam Witness' }, notary: false })
  .addAttestation({
    witnessId: 'witness-0',
    signature: { image: 'data:image/png;base64,…', method: 'drawn', timestamp: new Date().toISOString() },
    attestsTo: [{ role: 'tenant', partyId: 'tenant-0', signerId: 'jane' }],
  })
```

The number of witnesses a party needs is `parties.<role>.signature.witnesses` in the artifact: that many different witnesses, so a second attestation by the same witness is refused. Witnesses are counted by `id`; the framework does not compare the people behind two ids. An attestation needs a target that the form has: its role, party, signer and `locationId`. See [parties.md](./parties.md).

## 5. Finalize

```typescript
const executed = signed.finalize()
executed.phase      // 'executed'
executed.executedAt // ISO timestamp
```

On a sealed form, `finalize()` throws until every `signatureMap` slot that is not `required: false` has a capture: `Cannot finalize: required signing slots have no capture: "tenant-sig" (signature, signer "jane")`. On every form, sealed or not, `finalize()` also throws `Cannot finalize: required signatures, witnesses, or notary attestations are incomplete` until `getOverallSignatureStatus().complete` is `true`. A party with several signatories has signed when each of them has. A saved executed form is checked in the same way when it loads.

## Packets

A packet is a bundle that a signer receives and signs as one document. `sealBundle()` seals each part that has slots, renders the others, flattens and merges them in bundle order, and returns one PDF with one signature map on packet pages. For the bundle shape, see [artifacts.md](./artifacts.md).

```typescript
import { readFile } from 'node:fs/promises'
import { a, sealBundle, BundleSealError } from '@asterdoc/sdk'
import { w9 } from '@asterdoc/essentials'

// `form` and the `draft` bound to signer "jane" come from steps 1 and 2.
const w9Draft = w9
  .fill({
    fields: {
      taxClassification: 'individual_or_sole_proprietor',
      ssn: '123-45-6789',
      mailingAddress: { line1: '1 Main St', locality: 'Springfield', region: 'IL', postalCode: '62701', country: 'US' },
    },
    parties: { taxpayer: { name: 'Jane Smith', firstName: 'Jane', lastName: 'Smith' } },
  })
  .addSigner('jane', { person: { name: 'Jane Smith' } })
  .addSignatory('taxpayer', 'taxpayer-0', { signerId: 'jane' })

const bundle = a.bundle({
  $schema: 'https://schema.asterdoc.com/2026-12-23.json',
  name: 'move-in-packet',
  version: '1.0.0',
  title: 'Move-in Packet',
  contents: [
    { type: 'inline', key: 'addendum', artifact: form.toJSON() },
    { type: 'inline', key: 'w9', artifact: w9.toJSON() },
    {
      type: 'inline',
      key: 'id',
      artifact: {
        kind: 'document', name: 'photo-id', version: '1.0.0', title: 'Photo ID', defaultLayer: 'pdf',
        layers: { pdf: { kind: 'file', mimeType: 'application/pdf', path: 'photo-id.pdf' } },
      },
    },
  ],
})

const packet = await sealBundle(bundle, {
  contents: {
    addendum: draft,
    w9: w9Draft,
    id: { kind: 'bytes', content: new Uint8Array(await readFile('photo-id.pdf')), mimeType: 'application/pdf', filename: 'photo-id.pdf' },
  },
  signers: { 'addendum/jane': 'jane', 'w9/jane': 'jane' },
})
```

| `BundleSealOptions` | Use |
|---------------------|-----|
| `contents` | One entry per bundle content key: a filled draft, or `{ kind: 'bytes', content, mimeType, filename? }` for supplied files. The packet reads no paths from the bundle. |
| `signers` | Which part signers are one person: `'<part>/<signerId>'` → packet signer id. Without an entry, each part signer is a separate packet signer. A key that names no part signer is an error. |
| `context` | `{ asOf }`: the clock include conditions read for `today()` and `now()`. Defaults to the current instant. |
| `renderers`, `adapter`, `locate` | As in `SealOptions`, for every part. No resolver: each draft carries its own. |

| Result | Meaning |
|--------|---------|
| `pdf` | The merged, flattened packet. |
| `canonicalPdfHash` | Hash of `pdf`. A signing ceremony binds to this one. |
| `packetHash` | Hash over the merged PDF and every part, including parts carried as attachments. It is the packet's record, not what a signer signs. |
| `signers` | `[{ id: 'jane', index: 0, parts: ['addendum/jane', 'w9/jane'] }]` |
| `signatureMap` | Slot ids prefixed with the part key (`w9/sb1`), `page` on packet pages. Each entry also has `part`, `slot`, `partPage`, `partSignerId`. |
| `parts` | Per part: `kind` (`sealed`, `rendered`, `annex`), `firstPage`, `pageCount`, `digest`, `attached`, and `integrity` for an artifact part. |
| `warnings` | Everything reported without failing. |
| `integrity` | The content hash of the bundle (as `contentHash()` on its instance gives it), `sdkVersion`, `migratedFrom`, and `uncovered` across every part, each entry with its `part`; every annex supplied as bytes is listed as `{ kind: 'annex', part }`. |

`sealBundle()` throws `BundleSealError` when the packet cannot be built. `error.problems` lists each issue (for example `bundle content "w9" has no entry`), `error.part` names the content key when one part failed, and `error.cause` preserves an underlying PDF or renderer error. It also refuses a bytes entry whose content signature does not match its declared `mimeType`. A part whose renderer does not produce PDF throws `SealConfigError`.

An unreadable supplied annex does not fail the packet. It is carried as an attachment with `attached: true`, and `warnings` explains why it could not be painted. An unreadable or encrypted PDF produced by a renderer cannot be treated as an annex, so it fails with `BundleSealError` and names the part.

To merge PDFs with no signing, use `mergePdfs`. Flatten filled AcroForms first: a merge drops interactive form fields.

```typescript
import { mergePdfs } from '@asterdoc/render/pdf'

const merged = await mergePdfs([firstPdfBytes, secondPdfBytes]) // Uint8Array
```
