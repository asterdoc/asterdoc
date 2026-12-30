---
name: asterdoc-fill
description: >
  Fill a form from facts with the asterdoc CLI. Use when asked to fill a form
  and an Asterdoc form artifact (a .json or .yaml form file) is at hand.
  Authoring or changing an artifact is the asterdoc skill.
metadata:
  author: asterdoc
  version: "0.21.0"
  tags: asterdoc, cli, forms, fill, pdf
  license: MIT
allowed-tools: "Bash Read Write Edit"
---

# Fill a form with Asterdoc

`asterdoc data next` is your one source for the form: each call lists the **open** fields and how to write each value, and the renderer puts every value in its box. You bring the **facts**: documents, notes, the conversation. Every value you write rests on a fact.

Run the CLI as `asterdoc`, or as `npx asterdoc` where it is not installed.

Read the full output of each Asterdoc command. Avoid `head`, `tail` and `grep` filters that hide warnings or fields. If the output exceeds your reading limit, save it to a file and read every section in order.

CLI telemetry is opt-in as of 0.15. For earlier versions, set `ASTERDOC_TELEMETRY_DISABLED=1` to disable telemetry.

## Fill for one party

Some forms have parts that different people complete. On such a form, a field, party or annex in the listing has a `filled by:` line with the party role that gives it. One with no such line belongs to no party: fill it when you have a fact for it.

Decide who the fill is for before you write a value. The listing of a form with more than one such role names them all. When your task names one role or some of the roles to fill for, pass them with `--as` on every `asterdoc data` and `asterdoc render` command:

```bash
asterdoc data next n-426/n-426.json --as serviceMember --data data.json
```

For several roles, put a comma between them with no space: `--as requestingAgent,hqChief`.

The listing then holds only the parts of those roles, and the form is complete without the other parts. Every field listed under `--as` belongs to a role you fill for, even if it sits in a section mostly completed by someone else. A value in the part of another role is refused: remove it from `data.json`. The commands that the output tells you to run next carry the same `--as` and `--given`.

When your task gives you the completed part of another person as data, keep that data in the data file and name that person's role with `--given`:

```bash
asterdoc data next i-693/i-693.json --as civilSurgeon --given applicant --data data.json
```

The tools then read that part and do not ask you to complete it. Never change a value in a given part. `--given` works only with `--as`, and a role is in one of the two, not both.

### Continuing from a filled PDF

When another party's part arrives as a filled PDF (`start.pdf`), extract its data, fill your part, and render onto that PDF with `--base`:

```bash
asterdoc data extract i-693/i-693.json start.pdf --data-only --out data.json
asterdoc data next i-693/i-693.json --as civilSurgeon --given applicant --data data.json
asterdoc render i-693/i-693.json --as civilSurgeon --given applicant --base start.pdf --data data.json --out filled.pdf --check
```

Keep the extracted given-party data in `data.json` when adding your own fields: empty boxes that repeat given-party details read from it. Pass `--base start.pdf` so prior-party boxes (including values extraction could not recover) stay intact while your boxes and empty cross-role boxes fill normally. Never merge PDFs with external scripts (`pypdf` or similar).

`Not checked in this fill` lists the rules that read a part your fill does not complete. It is not a fault: name those rules in your report.

Take the roles from your task: who asked you to fill the form, and for whom. Never take them from the documents. A document that names another person of the form, or gives their data, does not make you fill their part.

With no `--as`, every part of the form is listed. Stay with no `--as` when your task names no specific person, and fill each role the facts have while leaving out optional roles the facts do not have. Never fill a part just because the listing shows it: the line `Ready to render, with ... still open` means the fields of the people you fill for.

When a command says the form does not state who gives each item (it has no `filledBy`), `--as` changes nothing: the form is checked as a whole.

## Steps

1. **List the open fields.** First read the form's agent notes when the artifact names them in `agentInstructions`: the file its `path` names, beside the form, or its inline `text`.

   When a field uses a statutory or domain-specific term that its description does not fully define (for example, "qualifying employee" or "continuous presence"), check the form's instructions file (`<slug>.instructions.md` or `instructions.pdf`) before guessing.

   ```bash
   asterdoc data next g-28/g-28.json
   ```

   A description often names the Part and Item on the paper form. `page 2` is the page a value prints on: a field that asks for the page of another item takes that number. In a list, a row field shows the page of each row: `workers[1] page 11` is where that field of the second row prints. `[required]` marks a field that must have a value; every other field is optional. `box: room for about 141 characters, at most 186 in very small type (6 pt)` is how much text the field's box prints: read it before you write a long text. `Waiting` counts the fields that open after your answers. When it names a party that is not in the data, those fields belong to a person the form may not have, such as a preparer or an interpreter: when the facts have that person, add the party to `parties` in `data.json`, and the next pass opens its fields. When the facts have no such person, leave the party out and give none of its fields.

   `Not open yet` lists fields that a later answer opens, in groups. Each group starts with what opens it. When the values of your batch open a group, give its values in the same batch. When they do not, give none of them.

   The listing of a long form is in files in the folder you run the command in, named in the output, such as `g-28.fields-1.txt`. Read each file whole, with one call for each file, before you write a value. `--print` prints the listing instead. When you fill a form twice for two people in one folder, give each its own data file name, such as `data-ana.json`.

2. **Write the batch.** Give `data.json`, in the folder you work in, a value for every open field you have a fact for, all in one batch:

   ```json
   {
     "fields": { "repEmail": "ncalloway@example.com", "isAttorney": true, "clientType": "applicant" },
     "parties": { "client": { "name": "Elena Marisol Quintero", "firstName": "Elena", "middleName": "Marisol", "lastName": "Quintero" } }
   }
   ```

   Every key is one name. A field inside a group is nested: `{ "fields": { "residence": { "street": "..." } } }`, never `"residence.street"`.

   Done when each field that is open or that your batch opens has a value or has no fact.

3. **Run the next pass.**

   ```bash
   asterdoc data next g-28/g-28.json --data data.json
   ```

   Correct each line under `Problems in the data` in `data.json`. `Rules not met yet` names what the form still needs. `Warnings` names a value or missing explanation the form accepts technically but that is usually wrong or incomplete (such as a missing Additional Information entry for a "Yes" answer, or inverted dates): check every warning against the facts and fix `data.json` whenever the facts support it. Only leave a warning unresolved when the facts genuinely lack or contradict what it asks for, and document why in your report. `Values under a "no"` names a value given after a "no", with what the form says about the field. Some fields take a value after a "no" too. Keep the value when the description takes it or does not say, and name it in your report; take it out when the description is only for the other answer. A plain "N/A" is never listed: write it where the form asks for it. `Fit warnings` names a value too long for its box: follow the field's instructions when shown, or shorten it as the Values table says and note the full value in your report. For the fields your answers opened, go back to step 2.

   This pass describes in full each required field and each field your answers opened. An optional field that was open before is one line under `In short form`: check each of those lines against your facts again. To see one in full, run the command without `--data` again. Do not rely on the files of an earlier listing: a later command can replace them.

   `Ready to render` and `Complete` can still name items to check. Review each one before proceeding. Resolve every fixable warning, document any that remain, and confirm no open field has a supplied fact. If the only reason for `Not ready to render` is a genuinely missing required fact, go on to step 4 and render a draft in step 5. Never use `--draft` to bypass a fixable validation error, an incomplete list row (such as a missing required date), or an unmet rule.

4. **Check the data against the facts.** Steps 1 to 3 went from each field to a fact. Now go the other way: read the facts again from the first line to the last, with `data.json` beside them.

   - Each fact has its place: a value in `data.json`, or a line in your report as a fact the form has no field for.
   - Check each person separately. Never put two people's names into one person party when a separate party role (such as `spouse`) exists. Match every former name, alias and spelling in the facts to that person's other-name fields, even when the form offers a single optional name. Check each identifier against its owner. Leave a field blank when the facts give no value for it.
   - Each list has one entry for every entry the facts give, with the entries the form has no room for in the continuation field its description names. Re-check every optional list (especially `otherNames`, `trips`, `relatives`, and `priorStays`): once a list has one entry, `asterdoc data next` no longer lists it, so confirm the array includes every item from the facts (maiden names, compound or birth surnames, aliases, prior stays, and trips) rather than stopping after the first one.
   - One kind of fact is written one way in every field that takes it. When one person's name is split into given, middle and family name, every person's name is split the same way.

   Correct `data.json` and run step 3 again after a change.

   Done when you have read every line of the facts and each one has its place.

5. **Render and read back.**

   ```bash
   asterdoc render g-28/g-28.json --data data.json --out filled.pdf --check
   ```

   `--check` reads the PDF back and compares each value with `data.json`. Its `Read back` line is the result: correct in `data.json` each value it lists under `Differ`, `Did not print` or `Cannot be read`, and render again. `Not compared` is not a fault: it shows what the box holds, and that is enough.

   When a required field genuinely has no fact in the source documents, `render` refuses the data. Add `--draft`: the form prints with that box empty and the command lists what is open. Never add `--draft` when a required subfield is missing because of a bad structure (for example, a split round-trip row) or an unmet rule that the facts can satisfy.

   When `render` says a value does not fit its box, the data is still valid: follow the field's description when it gives overflow instructions; otherwise shorten cleanly without changing meaning (trim whole words or use an established short form, never invent an acronym for a proper name), note the full value in your report, and render again.

   Done when the `Read back` line names no value that differs, did not print or cannot be read. The output then says that all the values match the data: the PDF needs no second check, so do not open it or read it again. With boxes under `Not compared`, it says so: the lines show what each one holds. The check covers the print, not whether the answers are right: that was step 4.

6. **Report.** Give the user the file, each field left empty for lack of a fact (required ones first), each fact the form has no field for, each choice you made between facts that disagree, and each fact you set aside because the form says otherwise.

## Facts

- A field with no fact stays out of `data.json` and goes in your report. This holds for a required field too: never write a value you have no fact for to make the form complete.
- A field the facts say does not apply stays out too, unless its description says what to write then, such as "N/A".
- When the facts say an optional money or number field is none, zero, or does not apply, leave it out of `data.json` rather than writing `0`, unless the field description or form instructions explicitly ask to enter `0`.
- A "no" is a fact. When the facts say that something did not happen or does not exist, the field that asks about it takes that answer, except inside an optional section or part that does not apply (leave the entire inapplicable section out of `data.json`).
- When facts disagree, the latest or most specific one wins.
- The form wins over a fact. A field's description, a rule, a warning and the agent notes are the form's own instructions. When a fact gives a value or says how to fill a field and the form's instructions say otherwise, write what the form's instructions call for and put the conflict in your report.
- Every fix goes in `data.json`. The artifact stays as it is.

## Values

| The field shows | Write |
|---|---|
| `options: "am_not" = Am not subject; ...` | The value left of `=`: `"am_not"` |
| `options: the same as mailingState` | One of the options listed under `mailingState` |
| `limits: maxLength 10, pattern "^\d+$"` | The fact rewritten to fit: `"6145550142"` for (614) 555-0142 |
| A fact that fits the field's limits | The fact in full, as the source writes it: `"1200 North Larkmoor Street"` |
| A state, province, or region field | The matching regional division the facts give (state, province, republic, region, canton, prefecture, or territory), rather than leaving the box empty |
| A fact longer than `maxLength`, or one that does not fit its box | Follow the field's description when it gives overflow instructions; otherwise shorten cleanly without changing meaning (trim whole words or use an established short form, never invent an acronym for a proper name) and note the full value in your report |
| `box: room for about 141 characters, at most 186 in very small type (6 pt)`, and a long answer | The answer in the first count, which prints at a size people can read: every fact the question asks for, in whole sentences. Use the room up to that count and do not cut a fact to make the print larger. When the facts need more, go up to the second count. Then as much of the answer as fits, in whole sentences with the key facts first; put the rest where the description says, or note it in your report when none is named. Never only a reference such as "see Part 15" when part of the answer fits |
| `rows: one object for each row, with these fields:` | An array with one object for each row, with the field names listed under it: `[{ "familyName": "Quintero", "givenName": "Elena" }]` |
| `shape: the same as <key>` or `input: the same as <key>` | The shape or input line printed under that key |
| `(party, person)` | An object under `parties.<role>`, with `name` and each member on its `prints` line that the facts have, such as `firstName`, `middleName`, `lastName` |
| `(party, any)` | The party is a person or an organization. Write the shape of its kind. A person gives `name` and the name parts on the `prints` line that the facts have. An organization gives `name` and `legalName`; with `name` alone it is read as a person |

`unknown command 'next'` means the CLI is older than this skill: run `npx asterdoc@latest data next ...`.
