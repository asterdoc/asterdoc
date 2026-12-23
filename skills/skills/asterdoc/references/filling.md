---
name: filling
description: Progressive fill of a form draft. fill and immutable draft mutators, fill state and issues, checking input before applying it, conversational input for countries, regions and masks, clear and reset, persisting and resuming runtime instances, and @asterdoc/sessions for conversational intake. Reading a filled PDF lives in pdf.md.
metadata:
  tags: fill, update, draft, progressive, fill-state, validation, candidates, display, persist, resume, rehydrate, sessions, intake
---

# Filling

**Contents:** [The draft](#the-draft) · [Fill](#fill) · [Fill for named roles](#fill-for-named-roles) · [Update](#update) · [Fill state](#fill-state) · [Check input first](#check-input-first) · [Conversational input](#conversational-input) · [Readiness](#readiness) · [Persist and resume](#persist-and-resume) · [Sessions](#sessions) · [Extract from a filled PDF](#extract-from-a-filled-pdf)

A **draft** is a filled but unsealed form. `fill()` creates it; `update()`, `clear()`, `reset()`, and `setAnnex()` change it. Each call returns a new draft: reassign it. To build a value, look up its shape per field type in [fields.md](./fields.md) and per party in [parties.md § Party fill values](./parties.md#party-fill-values). To sign a finished draft, load [sealing.md](./sealing.md).

The examples use this form:

```typescript
import { a } from "@asterdoc/sdk";

const lease = await a.form.load({
  name: "residential-lease",
  fields: {
    propertyAddress: { type: "address", label: "Property address", required: true },
    monthlyRent: { type: "money", label: "Monthly rent", required: true },
    hasPets: { type: "boolean", label: "Pets allowed", default: false },
    petDeposit: { type: "money", label: "Pet deposit", visible: "fields.hasPets", required: "fields.hasPets" },
  },
  parties: {
    tenant: { label: "Tenant", partyType: "person", signature: { required: true } },
  },
  layers: {
    markdown: { kind: "inline", mimeType: "text/markdown", text: "Rent: {{fields.monthlyRent}}. Deposit: {{fields.petDeposit}}" },
  },
});
```

## The draft

<!-- dep:C1 -->
Draft mutators are immutable: reassign `update()`, `clear()`, `reset()`, and `setAnnex()` results.

| Step | Call | Returns |
|------|------|---------|
| Start | `form.fill(seed?, options?)` | `DraftForm` (throws `FormValidationError`) |
| Start, no throw | `form.safeFill(seed?, options?)` | `{ success: true, data: DraftForm }` or `{ success: false, error }` |
| Change | `draft.update(patch)` | `DraftForm` (throws `FormValidationError`) |
| Change, no throw | `draft.safeUpdate(patch)` | Same result shape as `safeFill` |
| Leave a field empty | `draft.clear("fields.<path>")` | `DraftForm` |
| Restore a default | `draft.reset("fields.<path>")` | `DraftForm` |
| Ask what is open | `draft.getFillState()` | `FillState` |
| Ask if complete | `draft.validate()` | `{ valid, errors, rules }` |

## Fill

```typescript
let draft = lease.fill(
  { fields: { monthlyRent: { amount: 1500, currency: "USD" } } },
  { context: { asOf: "2026-09-23T00:00:00Z" } },
);
```

- The seed is optional and may be partial. Supplied values are validated at once; omitted ones stay open.
- A field with a `default` has it while the field applies and no value is given, required or not. A field hidden by its `visible` condition, or by a fieldset above it, has none. The draft finds the defaults again after each change, so a field that `update()` hides loses its default and one that `update()` shows gets it.
- Seed keys: `fields`, `parties`, and `annexes`. Any other top-level key fails, naming it; a key that matches a declared party role says party data belongs under `parties.<role>`. To register signers, call `addSigner`/`addSignatory` on the draft ([sealing.md](./sealing.md)) instead of seeding them through `fill()`.
- `context.asOf` fixes the clock for `today()` and `now()` ([logic.md § Dates and the clock](./logic.md#dates-and-the-clock)). Set it for reproducible date logic and tests.
- `fill()` also checks the form's logic. A bad reference throws `Invalid form definition: Unknown variable: ...`.

## Fill for named roles

A form can state who gives each item with `filledBy` ([parties.md § Who gives each item](./parties.md#who-gives-each-item)). A fill for such a form can name the party roles it is for. The roles are not the identity of the caller: they are the roles whose parts the data may hold. Take them from the task (who asked for the fill, and for whom), never from the documents.

```typescript
// leave: a form where "employee" gives the request and "manager" gives fields.decision
const request = { parties: { employee: { name: "Dana Reyes" } }, fields: { startDate: "2027-03-01" } };

let whole = leave.fill(request);                                      // every part can be filled; checked as a whole
let forEmployee = leave.fill(request, { context: { as: ["employee"] } }); // only the employee's part is demanded
let forManager = leave.fill(
  { ...request, parties: { ...request.parties, manager: { name: "Sam Okafor" } }, fields: { ...request.fields, decision: { approved: true } } },
  { context: { as: ["manager"], given: ["employee"] } },                  // the employee's part is read, not demanded
);
```

| Option | Meaning |
|--------|---------|
| none | Every part can be filled. No value is refused for its owner, and the form is checked as a whole. |
| `context.as` | The fill roles. Only their items are demanded. A value in the part of another role is refused. |
| `context.given` | The given roles: parts the data already holds. Their values are accepted and read by conditions and rules, and not demanded. Needs `as`; a role is in one list only. |

- `fill()` and `update()` accept a value in another role's part; `validate()` reports it, and the fill state lists it in `notApplicable`: `fields.decision: This field belongs to Manager (manager), and this fill is for Employee (employee). Remove the value, or fill for manager too.`
- A rule is checked only when each item it reads belongs to a fill role or a given role, and one or more belong to a fill role. `validate().rules.notChecked` lists the others ([logic.md § Rules](./logic.md#rules)).
- A default applies only to a field that can hold a value in the fill.
- In the fill state, an item of a role outside `as` is in `blocked` with `outOfFill: true`, and the summary does not count it. Each target of `getFillBatch().open` has `filledBy`.
- An unknown role throws `TypeError: Unknown fill role "boss": not a party role of this form. ...` (or `Unknown given role`). `given` with no `as`, and a role in both lists, throw a `TypeError` that starts with `Invalid context.given.`
- The roles stay with the draft through `update()`, `toJSON()` and `runtimeFormFromJSON()`.
- On a form with no `filledBy`, the roles change nothing.
- Asterdoc does not check that a given value did not change. Compare the data before and after when that must be guaranteed.

The same lists on the other surfaces: `--as` and `--given` in the CLI ([cli.md § Fill for named roles](./cli.md#fill-for-named-roles)), `as` and `given` in the AI tools ([ai-tools.md § The fill loop](./ai-tools.md#the-fill-loop)), and `as` and `given` on the session `start` command ([Sessions](#sessions)).

## Update

```typescript
draft = draft.update({ fields: { hasPets: true } });
draft = draft.update({ parties: { tenant: { name: "Ada Lovelace" } } });
draft = draft.update({ fields: { propertyAddress: { line1: "1 Main St", locality: "Portland", region: "OR", postalCode: "97201", country: "US" } } });

const patch = JSON.parse('{"fields":{"monthlyRent":{"amount":"a lot"}}}'); // untyped input, such as a request body
const result = draft.safeUpdate(patch);
if (!result.success) console.error(result.error.message); // "Form data validation failed: Invalid input: expected number, received string"
```

| Patch value | Effect |
|-------------|--------|
| Object (address, money, fieldset) | Deep-merged into the stored value |
| List | Replaces the stored list |
| Party role | Replaces the role's parties, with nothing kept from the party before. `update()` assigns ids `<role>-<index>`. The signatories of a party that changed are removed: add them again. |
| Annex | Replaces the attachment, its `checksum` included. |
| `null` | The field is left empty on purpose, as `clear()` does: it gets no default. |

`clear()` and `reset()` take a schema path: `fields.<id>`, a nested path such as `fields.employer.since`, or `annexes.<id>`. `clear()` leaves a field empty on purpose: it gets no default, through later changes too, and a cleared required field is missing. `reset()` removes the value given or the choice to leave it empty, so a field that applies has its declared default again. `givenFields` and `toJSON()` hold a cleared field as `null`. An unknown path throws `Invalid form path "fields.<id>": unknown field "<id>".`

`setParty(role, party)`, `addParty(role, party)`, `removeParty(role, index)` and `setAnnex(id, attachment)` are shortcuts for role and annex patches. Each returns a new draft. `removeParty` renumbers the later parties and keeps their signatories.

## Fill state

```typescript
const state = draft.getFillState();
state.summary;        // { requiredTotal, requiredDone, requiredRemaining, completionPercent }
state.next;           // { kind: "field" | "party" | "annex", key, required, order } or null
state.openRequired;   // visible, unfilled, required items
state.blocked;        // every hidden, unfilled item; item.blockedBy lists known prerequisite paths when available
state.rules;          // { valid, errors, warnings }: failed rules, same objects as validateRules()
state.issues;         // expressions that failed to evaluate: { message, path, expression? }
```

| Member | Detail |
|--------|--------|
| `candidates`, `next` | Fill targets, parties first, then fields, then annexes. Required only, unless you pass `{ includeOptional: true }`. |
| `rules.notChecked` | The rules a fill for named roles did not check ([Fill for named roles](#fill-for-named-roles)). Absent when every rule was checked. |
| `openOptional`, `done` | Visible unfilled optional items; filled items |
| Item `status` | `hidden`, `optional` or `required`. `required` implies visible. |
| `issues` | Any issue blocks completion. When a `visible` or `required` condition fails, the rules are not run and `rules.valid` is `false`. |
| `defsValues` | Current def values |

`getNextFillTarget(options)` returns `state.next`. `getAvailableFillTargets(options)` returns the candidates. The options are `requiredFirst` (default `true`) and `includeOptional` (default `false`).

The per-field getters read the same logic: `isFieldVisible(id)`, `isFieldRequired(id)`, `isFieldDisabled(id)`, `getVisibleFields()`, `getRequiredVisibleFields()`, `isAnnexVisible(id)`, `isAnnexRequired(id)`, and `getLogicValue(defName)`.

A fill loop asks for the next target until nothing required is open:

```typescript
async function completeLease(ask: (target: { kind: string; key: string }) => Promise<unknown>) {
  let draft = lease.fill();
  for (let target = draft.getNextFillTarget(); target; target = draft.getNextFillTarget()) {
    const value = await ask(target);
    const section = target.kind === "party" ? "parties" : target.kind === "annex" ? "annexes" : "fields";
    const result = draft.safeUpdate({ [section]: { [target.key]: value } });
    if (result.success) draft = result.data; // otherwise ask again
  }
  return draft;
}
```

## Check input first

Check one answer before you apply it. These run on the design-time form, need no draft, and never require unrelated fields.

| Call | Input | Checks |
|------|-------|--------|
| `form.validateFieldInput({ fieldPath, value })` | `fieldPath` without the `fields.` prefix: `monthlyRent`, `propertyAddress.line1`, `pets[0]` | One field value |
| `form.validateFieldsPatch(fields)` | A partial `fields` object | Each supplied field |
| `form.validatePartyInput({ roleId, index?, value })` | One party | The party for the role; returns its normalized id |
| `form.validatePartiesPatch(parties)` | A partial `parties` object | Each supplied role |
| `form.validateAnnexInput({ annexId, value })` | One attachment | The annex key and the Attachment shape |
| `form.validateAnnexesPatch(annexes)` | A partial `annexes` object | Each supplied annex |

Each returns `{ success: true, value, errors: null }` or `{ success: false, value: null, errors: [{ field, message }] }`.

```typescript
const check = lease.validateFieldInput({ fieldPath: "monthlyRent", value: "ten" });
if (!check.success) console.error(check.errors[0].message); // "Invalid input: expected object, received string"
```

A refused value also carries `code` and `candidates` when the engine converts it ([fields.md § Input refusals](./fields.md#input-refusals)).

`form.parseData(payload, { context })` and `form.safeParseData(payload, { context })` check a **complete** submission, the payload `fill()` takes, as `fill(payload, { context }).validate()` decides. Missing required fields fail there, so use them on the final payload only.

## Conversational input

`country`, `region`, `address` with `codes: true`, and masked `text` fields convert what the person typed into a stored code or canonical value. Pass the answer as given and let the engine convert it:

```typescript
import { a, placeDisplayNames } from "@asterdoc/sdk";

const intake = await a.form.load({
  name: "intake",
  fields: {
    citizenship: { type: "country", label: "Country of citizenship" },
    home: { type: "address", label: "Home address", codes: true },
  },
});

let answers = intake.fill();
const result = answers.safeUpdate({ fields: { citizenship: "Georgia" } });
if (!result.success) {
  const [refusal] = result.error.errors;
  refusal.code;       // "ambiguous_country"
  refusal.candidates; // [{ code: "GE", name: "Georgia" }, { code: "US-GA", name: "Georgia, United States" }]
}

answers = answers.update({
  fields: {
    citizenship: "GE",
    home: { line1: "1 Main St", locality: "Toronto", region: "Ontario", postalCode: "M5V 2T6", country: "Canada" },
  },
});
answers.fields.home.region; // "ON"
placeDisplayNames(intake.toJSON().fields, answers.fields);
// { "fields.citizenship": "Georgia", "fields.home.country": "Canada", "fields.home.region": "Ontario, Canada" }
```

`placeDisplayNames(fields, values, { locale? })` gives the words for each stored code; country names follow `locale`, subdivision names are English. When a person, or an agent for one, answers:

1. Pass what the person said: `"Ontario"`, `"Canada"`, `"123-45-6789"`. Do not convert it yourself.
2. On a refusal with `candidates`, show the person the candidate names and ask which one they mean. Answer with that candidate's code. For a `country` field, a subdivision candidate (`US-GA`) means its country (`US`); give the subdivision to a region field.
3. Confirm the stored value in words (`Ontario, Canada`), never as a bare code.

`fieldInputGuidance(field)` returns this contract as a short note for one field, or `undefined` for a field that converts nothing. Show it next to the field in an agent's tool description; the AI tools do ([ai-tools.md](./ai-tools.md#conversational-input)).

## Readiness

```typescript
const report = draft.validate();
if (!report.valid) console.error(report.errors, report.rules.errors);
```

`validate()` reports value errors, effectively required fields that are missing, and failed error-severity rules: whether the data matches the artifact. It reads no layer. `isValid()` returns `report.valid`. `validateRules()` runs the rules alone. `renderProblems(layer)` is the render check of one layer: what stops valid data from rendering there (see [pdf.md § Fonts](./pdf.md#fonts)).

Preview a draft with blanks marked before it is complete: `await draft.render({ progressive: { missing: "(missing)" } })` ([rendering.md § Render options](./rendering.md#render-options)).

## Persist and resume

`toJSON()` on a runtime instance returns plain data: phase, definition, values, clock, signers, captures. A draft's `defaulted` lists the field keys whose value is a default, so the resumed draft still drops a default when its field stops applying. To store answers and fill again later, store `draft.givenFields`, not `draft.fields`: `fields` includes the defaults, and filling from it turns each default into a given value. The AI tools return the two as `data` and `values` for the same reason. Store it and rebuild the instance with the matching function.

```typescript
import { runtimeFormFromJSON } from "@asterdoc/sdk";

const saved = JSON.stringify(draft.toJSON());
const resumed = await runtimeFormFromJSON(JSON.parse(saved)); // add { resolver } when the form has file layers
if (resumed.phase === "draft") {
  const next = resumed.update({ fields: { hasPets: false } }); // a live draft again
}
```

| Instance | Rebuild with |
|----------|--------------|
| Form (any phase) | `runtimeFormFromJSON(json, { resolver? })` |
| Document | `runtimeDocumentFromJSON(json, { resolver? })` |
| Checklist | `runtimeChecklistFromJSON(json, { resolver? })` |
| Bundle | `runtimeBundleFromJSON(json, deserializeContent?)` |

A bundle stores its clock and each member with its kind, phase, and data. `runtimeBundleFromJSON(json)` rebuilds every member kind, nested bundles too. To bind a resolver, pass a `deserializeContent` that calls `runtimeContentFromJSON`:

```typescript
import { runtimeBundleFromJSON, runtimeContentFromJSON } from "@asterdoc/sdk";

const bundleJson = JSON.parse(storedBundle);
const resumedBundle = await runtimeBundleFromJSON(bundleJson);
const withFiles = await runtimeBundleFromJSON(bundleJson, async (member) => await runtimeContentFromJSON(member, { resolver }));
```

Loading checks each member like `prepare()` does. An undeclared key, a member of the wrong kind, or a member in the wrong phase for the bundle phase throws.

A sealed form serializes `signatureMap` and `canonicalPdfHash`, not `canonicalPdfBytes`. Store the PDF bytes yourself, keyed by the hash.

## Sessions

`@asterdoc/sessions` (re-exported by `@asterdoc/sdk`) runs a conversational intake as an event log. Every change is a command; the state is the replayed log. Use it when answers arrive turn by turn, get deferred or revised, and must be stored and replayed.

```typescript
import { a, createAsterdocRuntime, execute, deriveView, sessionPayload, type FormSession } from "@asterdoc/sdk";

const definition = {
  $schema: "https://schema.asterdoc.com/2026-12-23.json",
  kind: "form",
  name: "intake",
  fields: {
    fullName: { type: "text", label: "Full name", required: true },
    age: { type: "number", label: "Age", required: true },
  },
  parties: { applicant: { label: "Applicant", partyType: "person" } },
} as const;

const runtime = await createAsterdocRuntime(definition);
let session: FormSession = {
  formSessionId: "s-1",
  chatId: "c-1",
  artifactRef: { name: "intake" },
  events: [],
  createdAt: new Date().toISOString(),
};

const result = execute(session, runtime, { kind: "answer", fieldPath: "age", value: "36", source: "user" }, { kind: "user" });
if (result.ok) session = result.session;   // "36" is stored as 36
else console.error(result.code, result.reason); // a rejection carries no session: keep the old one

const view = deriveView(session, runtime);
view.phase;      // "collecting-required", "revisit-deferred", "collecting-optional", "unresolved", "ready", "rendered", "abandoned"
view.next;       // { fieldPath, required, deferred } or null
view.nextParty;  // { roleId, label } or null
view.nextAnnex;  // { annexId, label } or null
view.progress;   // { answered, requiredRemaining, optionalRemaining, deferredCount, ... }

const draft = (await a.form.load(definition)).fill(sessionPayload(view.projected, runtime)); // { fields, parties, annexes } answered so far
```

Only one of `next`, `nextParty`, and `nextAnnex` is set at a time. Continue until `view.phase === "ready"`.

| Part | Detail |
|------|--------|
| Commands | `start` (`as?`, `given?`: the party roles of the session, fixed at start), `prefill` (`values` by field path, `lockedPaths?`; each value checked against its field schema; visibility is not checked, and `hiddenFields` of the result names the fields that are hidden; a lock covers the values inside its path), `answer` and `revise` (`fieldPath`, `value`, `source`), `clear`, `defer`/`undefer`, `skip`/`unskip`, `answerParty` (`roleId`, `index?`, `value`; indices in order from 0 for a role with `max` above 1), `answerAnnex` (`annexId`, `value`), `clearAnnex`, `present`, `validate`, `render`, `abandon` |
| Coercion | Only inputs with one reading: `"36"` to 36, yes/no to a boolean, structured list and composite values (JSON strings are not parsed), `"25"` or `"25 EUR"` to money (the field's `currency` when none is given; never an invented one). Dates are not parsed: use `YYYY-MM-DD`. A phone number needs a leading `+`, unless `await createAsterdocRuntime(definition, { defaultCallingCode: "+1" })` supplies one. |
| Actor | `{ kind: "user" }`, `{ kind: "agent", model }`, `{ kind: "system", reason }` |
| Error codes | `field-not-found`, `field-not-visible`, `field-locked`, `invalid-value`, `stale-state`, `party-not-found`, `party-index-out-of-order`, `annex-not-found`, `session-not-active`, `session-already-started`, `invalid-roles` (a bad role list at `start`), `field-not-owned`, `party-not-owned`, `annex-not-owned` (a value in the part of a role the session is not for), and others on `CommandErrorCode` |
| Options | `execute(..., { expectedEventCount, now })`: `expectedEventCount` rejects with `stale-state` when another writer appended first |
| View | Also `pendingParties`, `pendingAnnexes`, `fieldIndex` (status and `locked` per field), `partyIndex` (status, `max`, `filled`) and `annexIndex`. The phase is `ready` only when no required field, party, or annex is open. In a session for named roles, the view covers only the items of the roles in `as`, and `rulesNotChecked` lists the rules it does not check. |
| Storage | Persist `session.events` append-only, in order, with no duplicates. `deriveView` replays the log as given. |

To give an AI agent fill tools instead of running the engine yourself, load [ai-tools.md](./ai-tools.md).

## Extract from a filled PDF

To start a draft from a filled PDF, call `form.extract(pdfBytes, { layer? })` and pass its `data` to `safeFill()`. To render the next party's answers back onto that PDF while keeping already-filled prior-party boxes untouched, pass `basePdf` and `preserveRoles` to `render()` ([rendering.md § Render options](./rendering.md#render-options)). The report, the statuses and the error codes are in [pdf.md § Read a filled PDF back](./pdf.md#read-a-filled-pdf-back).
