// Generated from Asterdoc's forms library. Do not edit by hand.
// Regenerate with: bun run essentials:sync

import { describe, it, expect } from "vitest";
import { achCreditAuthorization } from "./ach-credit-authorization.js";

const happyPathInputs = {
  "parties": {
    "originator": {
      "id": "originator-0",
      "name": "Example Payer LLC",
      "legalName": "Example Payer LLC"
    },
    "payee": {
      "id": "payee-0",
      "name": "Jane Doe",
      "firstName": "Jane",
      "lastName": "Doe"
    }
  },
  "fields": {
    "originatorAddress": {
      "line1": "1 Example Way",
      "locality": "New York",
      "region": "NY",
      "postalCode": "10001",
      "country": "US"
    },
    "payeeType": "individual",
    "payeeAddress": {
      "line1": "5 Main St",
      "locality": "Boston",
      "region": "MA",
      "postalCode": "02101",
      "country": "US"
    },
    "payeeBankName": "Example Bank",
    "accountType": "checking",
    "payeeRoutingNumber": "011000015",
    "payeeAccountNumber": "000123456789",
    "paymentMode": "one_time",
    "amount": {
      "amount": 250,
      "currency": "USD"
    },
    "paymentDate": "2026-12-01"
  }
} as const;

describe("ach-credit-authorization", () => {
  it("loads via a.form.load()", async () => {
    expect((await achCreditAuthorization.load()).isValid()).toBe(true);
  });

  it("accepts the bundled passing vector (llm.scenario.complete-unscoped-example)", async () => {
    const result = (await achCreditAuthorization.load()).safeFill(happyPathInputs as any);
    expect(result.success).toBe(true);
  });

  it("passes its own test cases", async () => {
    const report = (await achCreditAuthorization.load()).runTests();
    expect(report.results.filter((r) => !r.passed).map((r) => r.name)).toEqual([]);
    expect(report.results).toHaveLength(5);
  });

  it("renders the markdown layer on the bound resolver", async () => {
    const result = (await achCreditAuthorization.load()).safeFill(happyPathInputs as any);
    if (!result.success) throw new Error("passing vector should be accepted");
    const output = await result.data.render({ layer: "markdown" });
    expect(typeof output).toBe("string");
    expect(output.length).toBeGreaterThan(0);
  });

  it("renders the PDF layer through the default renderer", async () => {
    const result = (await achCreditAuthorization.load()).safeFill(happyPathInputs as any);
    if (!result.success) throw new Error("passing vector should be accepted");
    const output = await result.data.render({ layer: "pdf" });
    expect(output).toBeInstanceOf(Uint8Array);
    if (!(output instanceof Uint8Array)) throw new Error("PDF renderer should return bytes");
    expect(new TextDecoder().decode(output.slice(0, 4))).toBe("%PDF");
  });
});
