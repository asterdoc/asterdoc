// Generated from Asterdoc's forms library. Do not edit by hand.
// Regenerate with: bun run essentials:sync

import { describe, it, expect } from "vitest";
import { achBankAccountInfo } from "./ach-bank-account-info.js";

const happyPathInputs = {
  "parties": {
    "requestor": {
      "id": "requestor-0",
      "name": "Example Payer LLC",
      "entityType": "llc",
      "legalName": "Example Payer LLC"
    },
    "accountHolder": {
      "id": "accountHolder-0",
      "name": "Example Vendor LLC",
      "legalName": "Example Vendor LLC"
    }
  },
  "fields": {
    "actionType": "new",
    "accountHolderType": "organization",
    "orgEntityType": "sole_prop",
    "bankName": "Example Bank",
    "routingNumber": "011000015",
    "accountNumber": "000123456789",
    "accountType": "checking"
  }
} as const;

describe("ach-bank-account-info", () => {
  it("loads via a.form.load()", async () => {
    expect((await achBankAccountInfo.load()).isValid()).toBe(true);
  });

  it("accepts the bundled passing vector (llm.scenario.complete-unscoped-example)", async () => {
    const result = (await achBankAccountInfo.load()).safeFill(happyPathInputs as any);
    expect(result.success).toBe(true);
  });

  it("passes its own test cases", async () => {
    const report = (await achBankAccountInfo.load()).runTests();
    expect(report.results.filter((r) => !r.passed).map((r) => r.name)).toEqual([]);
    expect(report.results).toHaveLength(6);
  });

  it("renders the markdown layer on the bound resolver", async () => {
    const result = (await achBankAccountInfo.load()).safeFill(happyPathInputs as any);
    if (!result.success) throw new Error("passing vector should be accepted");
    const output = await result.data.render({ layer: "markdown" });
    expect(typeof output).toBe("string");
    expect(output.length).toBeGreaterThan(0);
  });

  it("renders the PDF layer through the default renderer", async () => {
    const result = (await achBankAccountInfo.load()).safeFill(happyPathInputs as any);
    if (!result.success) throw new Error("passing vector should be accepted");
    const output = await result.data.render({ layer: "pdf" });
    expect(output).toBeInstanceOf(Uint8Array);
    if (!(output instanceof Uint8Array)) throw new Error("PDF renderer should return bytes");
    expect(new TextDecoder().decode(output.slice(0, 4))).toBe("%PDF");
  });
});
