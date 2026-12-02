// Generated from Asterdoc's forms library. Do not edit by hand.
// Regenerate with: bun run essentials:sync

import { describe, it, expect } from "vitest";
import { achChangeForm } from "./ach-change-form.js";

const happyPathInputs = {
  "parties": {
    "originator": {
      "id": "originator-0",
      "name": "Example Lender LLC",
      "entityType": "llc",
      "legalName": "Example Lender LLC"
    },
    "accountHolder": {
      "id": "accountHolder-0",
      "name": "Jane Doe",
      "firstName": "Jane",
      "lastName": "Doe"
    }
  },
  "fields": {
    "accountHolderType": "individual",
    "accountHolderAddress": {
      "line1": "5 Main St",
      "locality": "Boston",
      "region": "MA",
      "postalCode": "02101",
      "country": "US"
    },
    "oldAccountLast4": "1111",
    "changeType": "update_account_info",
    "newBankName": "Example Bank",
    "newRoutingNumber": "011000015",
    "newAccountNumber": "000123456789",
    "newAccountType": "checking",
    "effectiveDate": "2026-12-01"
  },
  "annexes": {
    "voidedCheck": {
      "name": "voided-check.pdf",
      "mimeType": "application/pdf"
    }
  }
} as const;

describe("ach-change-form", () => {
  it("loads via a.form.load()", async () => {
    expect((await achChangeForm.load()).isValid()).toBe(true);
  });

  it("accepts the bundled passing vector (llm.scenario.complete-unscoped-example)", async () => {
    const result = (await achChangeForm.load()).safeFill(happyPathInputs as any);
    expect(result.success).toBe(true);
  });

  it("passes its own test cases", async () => {
    const report = (await achChangeForm.load()).runTests();
    expect(report.results.filter((r) => !r.passed).map((r) => r.name)).toEqual([]);
    expect(report.results).toHaveLength(5);
  });

  it("renders the markdown layer on the bound resolver", async () => {
    const result = (await achChangeForm.load()).safeFill(happyPathInputs as any);
    if (!result.success) throw new Error("passing vector should be accepted");
    const output = await result.data.render({ layer: "markdown" });
    expect(typeof output).toBe("string");
    expect(output.length).toBeGreaterThan(0);
  });

  it("renders the PDF layer through the default renderer", async () => {
    const result = (await achChangeForm.load()).safeFill(happyPathInputs as any);
    if (!result.success) throw new Error("passing vector should be accepted");
    const output = await result.data.render({ layer: "pdf" });
    expect(output).toBeInstanceOf(Uint8Array);
    if (!(output instanceof Uint8Array)) throw new Error("PDF renderer should return bytes");
    expect(new TextDecoder().decode(output.slice(0, 4))).toBe("%PDF");
  });
});
