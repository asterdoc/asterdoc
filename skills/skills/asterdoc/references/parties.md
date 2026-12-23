---
name: parties
description: Party roles on a form. Role properties, required and optional roles, who gives each item (filledBy), signature and payment requirements, and the exact party fill value.
metadata:
  tags: parties, roles, partyType, min, max, filledBy, fill roles, payment, witnesses, notary, party data
---

# Parties

**Contents:** [Role properties](#role-properties) · [Required and optional roles](#required-and-optional-roles) · [Who gives each item](#who-gives-each-item) · [Signature requirements](#signature-requirements) · [Payment](#payment) · [Patterns](#patterns) · [Party fill values](#party-fill-values) · [SDK](#sdk)

A party role names who takes part in a form: `landlord`, `tenant`, `buyer`. Each role is filled with one or more people or organizations. Only forms have parties. Role keys are camelCase, up to 50 characters ([schemas.md § Identifier patterns](./schemas.md#identifier-patterns)). When the task signs or seals (signers, signatories, slots, captures), load [sealing.md](./sealing.md).

## Role properties

| Property | Type | Default | Constraint |
|----------|------|---------|------------|
| `label` | string | none | Required. 1-100 characters. |
| `description` | string | none | Up to 500 characters |
| `partyType` | `"person"`, `"organization"`, `"any"` | `"any"` | Which kind of party may fill the role |
| `min` | number ≥ 0 | `1` | Fewest parties |
| `max` | number ≥ 1 | `1` | Most parties. Must be at least `min`. |
| `required` | CondExpr | none | `true`, `false`, or a boolean expression |
| `signature` | object | none | See [Signature requirements](#signature-requirements) |
| `payment` | object | none | See [Payment](#payment) |
| `filledBy` | role id, list of role ids, or `null` | the form's `filledBy` | Who gives the parties of this role. See [Who gives each item](#who-gives-each-item) |

## Required and optional roles

`min` defaults to `1`, so a role is required unless you say otherwise. `prepareForSigning()` fails with `Role "guarantor" requires at least 1 party(ies)` when a required role is empty.

| Intent | Write |
|--------|-------|
| Required, one party | nothing extra (or `"required": true`) |
| Optional | `"min": 0` or `"required": false` |
| Required only when a condition holds | `"required": "fields.creditScore < 650"` |
| One to four parties | `"min": 1, "max": 4` |

A conditional `required` must type-check as boolean ([logic.md § Conditions are boolean](./logic.md#conditions-are-boolean)). When it is false, the role is optional.

Use `min: 0` only for a person who may not exist: a spouse, a preparer, an interpreter, a witness. A role the form always has keeps `min: 1`, also when another person completes its part. Never use `min: 0` to say "this person is not part of this fill": that is what fill roles are for ([Who gives each item](#who-gives-each-item)).

## Who gives each item

Many forms have a part that a person other than the filer completes: an official's certification, a physician's findings, a preparer's statement. `filledBy` states who gives an item. With it, a fill can name the roles it is for, and the tools refuse a value in another role's part.

| Where | Value | Meaning |
|-------|-------|---------|
| The form, a field, a fieldset, a list, a party role, an annex | A role id: `"employee"` | That role gives the item |
| | A list of role ids, each named once: `["employee", "manager"]` | One of those roles gives it |
| | `null` | No party gives it. It can be filled in every fill, and a `required` one is demanded in every fill |

- **Inheritance.** A field with no `filledBy` takes the one of the nearest fieldset or list above it, then the form's. A party role and an annex take their own, or the form's. A child overrides its parent.
- **All or none.** A form with no `filledBy` has no owners and works as before. A form that states one anywhere must resolve one for every field, party role and annex. Put the main filer's role on the form, and state `filledBy` only where another role gives the item.
- **Declared roles.** Each id names a key of `parties`. A role is each person who writes on the form, signs it, or is named in it.
- **A party record is an item.** The `filledBy` of a role says who gives the parties of that role: most often the role itself.
- **An annex** belongs to who attaches the document, not to who issued it.
- **Stop at the role.** One row of a list, or one party of a role with several parties, cannot have its own owner. Keep rows and parties in step with a count rule.
- **No order.** Who acts first, and who acts when, is the caller's workflow. Do not encode it.

```json schema=form
{
  "filledBy": "employee",
  "parties": {
    "employee": { "label": "Employee", "partyType": "person" },
    "manager": { "label": "Manager", "partyType": "person", "filledBy": "manager" },
    "witness": { "label": "Witness", "partyType": "person", "min": 0, "filledBy": "witness" }
  },
  "fields": {
    "requestNumber": { "type": "text", "label": "Request number", "filledBy": null },
    "startDate": { "type": "date", "label": "First day of leave", "required": true },
    "decision": {
      "type": "fieldset",
      "label": "Manager's decision",
      "filledBy": "manager",
      "fields": {
        "approved": { "type": "boolean", "label": "Approved", "required": true },
        "note": { "type": "text", "label": "Note" }
      }
    },
    "witnessDate": { "type": "date", "label": "Date witnessed", "required": true, "filledBy": "witness" }
  }
}
```

`npx asterdoc show <file>` prints the owner of each item. `npx asterdoc validate` refuses:

| Message | Fix |
|---------|-----|
| `This field has no filledBy, and no fieldset, list or form above it states one. ...` | State `filledBy` on the form, or on the field (`null` when no party gives it) |
| `This party role has no filledBy, and the form states none. ...` | State `filledBy` on the form or on the role |
| `filledBy names "boss", which is not a party role of this form` | Declare the role in `parties`, or correct the id |

### A role that may not exist

On a form that states `filledBy`, the tools derive the presence gate. The fields a `min: 0` role gives are demanded only when a party of that role is in the data, they get no default without one, and a value there with no such party is an error (`This field belongs to Witness (witness), and the data has no such party. Add the party, or remove the value.`).

So write each field as it is on paper. Do not write this pattern:

```json schema=form
{
  "defs": { "hasWitness": { "type": "boolean", "value": "partyCount('witness') > 0" } },
  "parties": { "witness": { "label": "Witness", "min": 0 } },
  "fields": { "witnessDate": { "type": "date", "label": "Date witnessed", "required": "hasWitness" } }
}
```

Write `"required": true` and `"filledBy": "witness"` on the field, and `"filledBy": "witness"` on the role, as in the example above. Keep a `required` or `visible` condition for what the form itself asks, such as "complete this item if you answered Yes". Do not tell a filler in `agentInstructions` when to add a party or whose part to skip: the caller names the fill roles.

### What a fill for named roles checks

A fill names the roles it is for (`as`) and the roles whose parts the data already holds (`given`): [filling.md § Fill for named roles](./filling.md#fill-for-named-roles). With none named, every part can be filled and the form is checked as a whole.

| In a fill for named roles | Behavior |
|---------------------------|----------|
| An item of a fill role | Demanded when `required`; can hold a value |
| An item of a given role | Accepted and read by conditions and rules; not demanded |
| An item of another role | A value there is refused |
| An item with `filledBy: null` | Can hold a value in every fill; demanded in every fill when `required` |
| A default | Applies only to a field that can hold a value in the fill |
| A rule | Checked when each item it reads belongs to a fill role or a given role, and one or more to a fill role ([logic.md § Rules](./logic.md#rules)) |

## Signature requirements

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `required` | boolean | `false` | The role must sign |
| `witnesses` | number ≥ 0 | `0` | Caller-declared witness attestations required for this role's signature |
| `notarized` | boolean | `false` | At least one attesting witness must be declared with notary status |

Put witnesses on the role they witness. A form's general witness block belongs to the last party that signs. Put `notarized: true` on the role whose signature the notary block certifies. To add witnesses and attestations at runtime, load [sealing.md § Witnesses and attestations](./sealing.md#witnesses-and-attestations).

## Payment

`payment` declares an amount a role owes.

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `required` | boolean | `false` | Payment is required |
| `amount` | Money or MoneyExpression | none | Required. A fixed amount, or one computed from filled data. |

A fixed amount is Money: `{ "amount": 100, "currency": "USD" }`. A computed amount is a MoneyExpression: `{ "type": "money", "value": { "amount": "<number expression>", "currency": "<string expression>" } }`. Both component strings are expressions, so a literal currency is quoted: `"'USD'"`, and a money field is read as `fields.fee.amount` ([logic.md § Money](./logic.md#money)).

```json schema=form
"fields": {
  "units": { "type": "number", "label": "Units", "min": 1 }
},
"parties": {
  "applicant": {
    "label": "Applicant",
    "partyType": "person",
    "payment": {
      "required": true,
      "amount": { "type": "money", "value": { "amount": "fields.units * 25", "currency": "'USD'" } }
    }
  },
  "sponsor": {
    "label": "Sponsor",
    "min": 0,
    "payment": { "amount": { "amount": 100, "currency": "USD" } }
  }
}
```

Resolve the amount with `resolvePartyPayment(form, payment, data)` from `@asterdoc/sdk`. It returns `{ required, amount: { amount, currency } }` and throws when an input is missing:

```typescript
import { a, resolvePartyPayment } from "@asterdoc/sdk";

const form = await a.form.load({
  name: "app-fee",
  fields: { units: { type: "number", min: 1 } },
  parties: {
    applicant: {
      label: "Applicant",
      payment: { required: true, amount: { type: "money", value: { amount: "fields.units * 25", currency: "'USD'" } } },
    },
  },
});

const due = resolvePartyPayment(form, form.parties.applicant.payment, { fields: { units: 3 } });
// { required: true, amount: { amount: 75, currency: "USD" } }
```

## Patterns

Two-party agreement:

```json schema=parties
"landlord": {
  "label": "Landlord",
  "partyType": "any",
  "signature": { "required": true }
},
"tenant": {
  "label": "Tenant",
  "partyType": "person",
  "min": 1,
  "max": 4,
  "signature": { "required": true }
}
```

Conditional guarantor, notarized seller, and an optional co-applicant:

```json schema=form
"fields": {
  "creditScore": { "type": "number", "label": "Credit score" }
},
"parties": {
  "guarantor": {
    "label": "Guarantor",
    "partyType": "person",
    "required": "fields.creditScore < 650",
    "signature": { "required": true }
  },
  "seller": {
    "label": "Seller",
    "signature": { "required": true, "witnesses": 1, "notarized": true }
  },
  "coApplicant": {
    "label": "Co-applicant",
    "partyType": "person",
    "min": 0,
    "signature": { "required": true }
  }
}
```

### Role names by domain

| Domain | Roles |
|--------|-------|
| Lease | `tenant`, `landlord`, `guarantor`, `propertyManager` |
| Purchase | `buyer`, `seller`, `buyerAgent`, `sellerAgent`, `escrowOfficer` |
| Loan | `borrower`, `coBorrower`, `lender`, `loanOfficer` |
| Employment | `applicant`, `hiringManager`, `hrRepresentative` |
| Healthcare | `patient`, `guardian`, `physician` |
| Tax | `taxpayer`, `preparer` |
| Contract | `partyA`, `partyB` |

### partyType

| Source form shows | `partyType` |
|-------------------|-------------|
| A person's name only | `person` |
| Company name, entity type, or EIN | `organization` |
| Either an individual or a business | `any` |

### min and max

| Source form shows | `min` | `max` |
|-------------------|-------|-------|
| One required signer | `1` | `1` |
| An optional signer | `0` | `1` |
| "Tenant(s)", one or more | `1` | an estimate, such as `4` |
| "Buyer 1" and "Buyer 2" blocks | `1` | `2` |
| Up to two co-applicants | `0` | `2` |

To bind one party of a multi-party role into a PDF, load [pdf.md § Binding values](./pdf.md#binding-values).

## Party fill values

Put party data under `parties.<role>` in the payload.

<!-- dep:C3 -->
A role key at the top level of the payload is rejected.

| Role `max` | Value |
|------------|-------|
| `1` (default) | One object. An array fails with `Role "tenant" takes one party object, not an array (max=1).` |
| `> 1` | An array, even for one party. An object fails with `Role "tenant" expects an array of parties (max=4).` |

Each party is a person or an organization. The type is inferred from its keys:

| Kind | Keys | Inferred when |
|------|------|---------------|
| Person | `name` (required), `title`, `firstName`, `middleName`, `lastName`, `suffix` | No organization key is present |
| Organization | `name` (required), `legalName`, `domicile`, `entityType`, `entityId`, `taxId` | At least one of `legalName`, `domicile`, `entityType`, `entityId`, `taxId` is present |

So an `organization` role filled with `{ "name": "Acme" }` alone is read as a person and fails with `Party type 'person' not allowed for this role. Expected 'organization'`. Give it one organization key, such as `legalName`. A party takes only these keys; put its email, phone or address in fields. A party's `taxId` and `entityId` are always [sensitive](./fields.md#sensitive-values): explanations and errors redact them.

`id` is optional on input. Core assigns `<role>-<index>` (`tenant-0`, `tenant-1`) and refuses an `id` that does not match the party's position.

```jsonc
// Payload for fill() or update()
{
  "fields": { "creditScore": 720 },
  "parties": {
    "landlord": { "name": "Acme Rentals", "legalName": "Acme Rentals LLC" },
    "tenant": [{ "name": "Jo Park" }, { "name": "Al Park" }]
  }
}
```

Change parties on a draft with `update()`. A role in the patch replaces that role's parties completely; roles not in the patch stay as they are. A signatory signs for one party, so a party that changes loses its signatories ([sealing.md § Bind signers](./sealing.md#2-bind-signers)). For the rest of the draft lifecycle, load [filling.md](./filling.md).

```typescript
// lease: the form built in the SDK section below
let draft = lease.fill({ parties: { tenant: [{ name: "Jo Park" }] } });
draft = draft.update({ parties: { landlord: { name: "Acme Rentals", legalName: "Acme Rentals LLC" } } });

draft.getParty("landlord"); // { name: "Acme Rentals", legalName: "Acme Rentals LLC", id: "landlord-0" }
draft.getParties("tenant"); // [{ name: "Jo Park", id: "tenant-0" }]
```

Expressions and templates read parties as `parties.<role>` and through the party functions ([logic.md § Party and witness functions](./logic.md#party-and-witness-functions)).

## SDK

`await a.form.load({ ... })` takes plain role objects. The builder chain takes `a.party()` builders or plain objects.

```typescript
import { a } from "@asterdoc/sdk";

const lease = await a.form.load(a
  .form()
  .name("lease")
  .parties({
    landlord: a.party().label("Landlord").signature({ required: true }),
    tenant: a.party().label("Tenant").partyType("person").min(1).max(4).signature({ required: true }),
    guarantor: a.party().label("Guarantor").required("fields.creditScore < 650"),
  })
  .fields({ creditScore: { type: "number" } })
  .build());
```

| Method | Sets |
|--------|------|
| `.label(text)` | `label` |
| `.description(text)` | `description` |
| `.partyType("person" \| "organization" \| "any")` | `partyType` |
| `.min(n)`, `.max(n)` | `min`, `max` |
| `.required(cond = true)` | `required` |
| `.signature({ required?, witnesses?, notarized? })` | `signature` |
| `.payment({ required?, amount })` | `payment` |
| `.filledBy(role \| roles \| null)` | `filledBy` |
| `.from(role)` | Every property of an existing role |
| `.build()` | Validates and returns the role |

Declare `payment` in a plain role object or with `.payment({ ... })`.

The form builder, each field builder and `a.annex()` have `.filledBy(role | roles | null)` too. `formOwnership(form)` from `@asterdoc/sdk` returns the resolved owners (`fieldOwners(key)`, `partyOwners(roleId)`, `annexOwners(annexId)`: role ids, or `null`), or `undefined` for a form with no `filledBy`.
