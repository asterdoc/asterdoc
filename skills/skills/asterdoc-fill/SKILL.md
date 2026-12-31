---
name: asterdoc-fill
description: >
  Fill a form from facts with the asterdoc CLI. Use when asked to fill a form
  and an Asterdoc form artifact (a .json or .yaml form file) is at hand.
  Authoring or changing an artifact is the asterdoc skill.
metadata:
  author: asterdoc
  version: "0.22.1"
  tags: asterdoc, cli, forms, fill, pdf
  license: MIT
allowed-tools: "Bash Read Write Edit"
---

# Fill a form with Asterdoc

`asterdoc data next` lists the **open** fields and how to write each value, and the renderer puts every value in its box. You bring the **facts**: documents, notes, the conversation. Every value you write rests on a fact.

Run the CLI as `asterdoc`, or as `npx asterdoc` where it is not installed. Its output explains its own sections, so read all of it, and each listing file it names, before you write a value. A `head`, `tail` or `grep` filter hides warnings and fields. When the output exceeds your reading limit, save it to a file and read every part.

## Who you fill for

Take the roles for `--as` from your task: who asked, and for whom. Never take them from the documents. When the task names a role, a document that gives another person's data does not make you fill that person's part.

- **The task names no one:** use no `--as`. Fill each role the facts have, also a preparer or an interpreter that only the documents name.
- **The facts say that someone completes their own part later,** such as an office that fills in its block after it receives the form: leave that part empty, also when the facts have its values. Pass every other role you fill for with `--as`. This is the one case where the documents decide the roles.
- **The task names one or more roles:** pass them on every `asterdoc data` and `asterdoc render` command, as `--as serviceMember` or `--as requestingAgent,hqChief`. Every field then listed is yours to fill when you have the fact, also in a section that someone else mostly completes.
- **The task gives you another person's completed part as data:** keep it in `data.json`, never change a value in it, and add `--given <role>` next to `--as`.
- **That part comes as a filled PDF:** extract it, add your values to the extracted `data.json` without removing any, and render onto that PDF. `--base` is only for this case, never for the blank form.

  ```bash
  asterdoc data extract i-693/i-693.json start.pdf --data-only --out data.json
  asterdoc data next i-693/i-693.json --as civilSurgeon --given applicant --data data.json
  asterdoc render i-693/i-693.json --as civilSurgeon --given applicant --base start.pdf --data data.json --out filled.pdf --check
  ```

Never add a role or a party only to clear a message. Leave out a person the facts do not have, such as a preparer or an interpreter, also when `Waiting` names that party. A value that is refused because it belongs to another role comes out, unless the task gave you that part: then name the role with `--given`. `Not checked in this fill` is not a fault: name those rules in your report.

## Steps

1. **List the open fields.** First read the form's agent notes when the artifact names them in `agentInstructions`: the file its `path` names, beside the form, or its inline `text`.

   ```bash
   asterdoc data next g-28/g-28.json
   ```

   When a field uses a legal or technical term that its description does not define, look it up before you guess, in the form's instructions: the file that `instructions` in the artifact names, such as `g-28.instructions.md`, or its inline text. A field that asks for the page of another item takes the `page` shown for that item or row.

2. **Write the batch.** Give `data.json`, in the folder you work in, a value for every open field you have a fact for, and for every field that these values open. Use one data file for each fill:

   ```json
   {
     "fields": { "isAttorney": true, "residence": { "street": "12 Elm Street" }, "otherNames": [{ "familyName": "Vega", "givenName": "Elena" }] },
     "parties": { "client": { "name": "Elena Marisol Quintero", "firstName": "Elena", "middleName": "Marisol", "lastName": "Quintero" } }
   }
   ```

   - Nest a field inside its group: never `"residence.street"`. For `options: "am_not" = Am not subject`, write the value left of `=`.
   - Give a person's `name` and every part of it that the facts have, also a `middleName` that the `prints` line does not show. A first-name field never takes the middle name, unless its label or description asks for both.
   - Write a fact in full, as the source writes it. Change it only to meet the field's format, shape, `input`, `limits` or box: `"1990-03-03"` for March 3, 1990 in a date field, `"6145550142"` for (614) 555-0142 in a text field that takes 10 digits.
   - **The space:** `box: room for about 141 characters, at most 186 in very small type` gives two counts. Within the first, give every fact the question asks for, in whole sentences. Go up to the second before you drop a fact. When the facts need still more, write whole sentences with the key facts first, and put the rest where the description says, or in your report. Never write only a reference, such as "see Additional Information".
   - An Additional Information entry is for what does not fit in its own place: the rest of a long answer, list entries the form has no row for, or an explanation the form asks for there. Give each one that is due, and none that only repeats an answer given in full.

3. **Run the next pass.**

   ```bash
   asterdoc data next g-28/g-28.json --data data.json
   ```

   Correct every problem, unmet rule and fit warning it names. A warning is usually a wrong or missing value, such as dates in the wrong order or an explanation that a "Yes" needs: check each one against the facts, also when the output says `Ready to render` or `Complete`. Check each value under a "no" against its description, and each optional field under `In short form` against the facts. Repeat steps 2 and 3 until no open field has a fact. What the facts do not have stays open: go on to step 4.

4. **Check the data against the facts.** Read the facts again from the first line to the last. Each one has a value in `data.json`, or a line in your report. Then check:

   - Each list has every entry the facts give: other names, trips, relatives, earlier stays. A list with one entry is no longer listed as open. Entries the form has no room for go where the list's description says.
   - Each identifier and each former name, birth name, alias or other spelling is with its own person, also when the form has a single optional field for other names. Never put two people in one party.
   - One kind of fact is written one way in every field: when one person's name is split into its parts, every person's name is.

   Run step 3 again after a change.

5. **Render and read back.** Add `--check` to the render command that the output gives you, and `--base` when you continue a filled PDF:

   ```bash
   asterdoc render g-28/g-28.json --data data.json --out filled.pdf --check
   ```

   Correct in `data.json` each value under `Differ`, `Did not print` or `Cannot be read`, and render again. When all values match, do not open the PDF for a second check.

   Add `--draft` only when the facts do not have what a required field or a rule needs. It is not a way past a problem, an incomplete row or a rule that the facts can meet, also when the output offers it.

   Leave signatures and signing dates blank for the signer. Fill one only when the listing has a field for it and the facts give the value: never use today's date. Do not add them, or merge PDFs, with a script.

6. **Report.** Give the user the file, each field left empty for lack of a fact (required ones first), each fact the form file has no field for, each name part the `prints` line does not show (it may not print), the signatures and signing dates left for the signer, each value you shortened with its full text, each warning and each value under a "no" that stays with the reason, and each choice between facts that disagree.

## Facts

- A field with no fact stays out of `data.json`, a required one too, and goes in your report. Never invent a value to complete the form.
- A field that does not apply stays out, unless its description says what to write then, such as "N/A".
- An optional amount or number that the facts give as none or zero stays out too. "None" in the facts is not a request for a `0`: write `0` only where the field's description or the form's instructions ask for it.
- A "no" is a fact. When the facts say that something did not happen or does not exist, the field that asks about it takes that answer. When an optional section does not apply, answer the question that opens it if the facts do, and leave out the rest.
- When facts disagree, the latest or most specific one wins.
- The form wins over a fact. A field's description, a rule, a warning and the agent notes are the form's own instructions. When a fact says otherwise, follow them and put the conflict in your report.
- A state, province or region field takes the regional division the facts give, in any country.
- To shorten a value, follow the field's description, or trim whole words or use an established short form. Never change the meaning or invent an acronym for a proper name.
- Every fix goes in `data.json`. The artifact stays as it is.

`unknown command 'next'` means the CLI is too old: run `npx asterdoc@latest data next ...`.
