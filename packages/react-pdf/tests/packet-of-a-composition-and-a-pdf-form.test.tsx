import { readFile } from "node:fs/promises";

import { a, BundleSealError, sealBundle } from "@asterdoc/core";
import type { DocumentData } from "@asterdoc/react";
import { inspectAcroFormFields, pageTextRuns } from "@asterdoc/render/pdf";
import { createMemoryResolver } from "@asterdoc/resolvers/memory";
import type { Bundle, Form } from "@asterdoc/types";
import { beforeAll, describe, expect, it } from "vitest";

import { Document } from "../../components/src/components/document";
import { Section } from "../../components/src/components/section";
import { Signature } from "../../components/src/components/signature";
import { renderPdf } from "../src";
import { reactLayerRenderers } from "../src/layer";

const ORDER_LAYER = "composition";

const KEYS = { order: "order", certification: "certification", annex: "annex" } as const;

const orderSpec = {
  $schema: "https://schema.asterdoc.com/2026-11-06.json",
  kind: "form",
  name: "supply-order",
  version: "1.0.0",
  title: "Supply Order",
  parties: {
    buyer: {
      label: "Buyer",
      partyType: "person",
      min: 1,
      max: 1,
      signature: { required: true, witnesses: 0, notarized: false },
    },
  },
  fields: {
    orderNumber: { type: "text", label: "Order number", maxLength: 40, required: true, visible: true },
  },
  defaultLayer: ORDER_LAYER,
  layers: {
    [ORDER_LAYER]: {
      kind: "file",
      mimeType: "text/tsx",
      path: "supply-order.tsx",
      title: "Composition",
      signatures: {
        "buyer-signature": { party: { role: "buyer" }, type: "signature", label: "Buyer signature", placement: "flow" },
      },
    },
  },
} as const;

const certificationSpec = {
  $schema: "https://schema.asterdoc.com/2026-11-06.json",
  kind: "form",
  name: "supplier-certification",
  version: "1.0.0",
  title: "Supplier Certification",
  parties: {
    supplier: {
      label: "Supplier",
      partyType: "person",
      min: 1,
      max: 1,
      signature: { required: true, witnesses: 0, notarized: false },
    },
  },
  fields: {
    legalName: { type: "text", label: "Legal name", maxLength: 60, required: true, visible: true },
    taxId: { type: "text", label: "Tax identification number", maxLength: 20, required: true, visible: true },
  },
  defaultLayer: "pdf",
  layers: {
    pdf: {
      kind: "file",
      mimeType: "application/pdf",
      path: "supplier-certification.pdf",
      title: "PDF template",
      bindings: { legal_name: "legalName", tax_id: "taxId" },
      signatures: {
        "supplier-signature": {
          party: { role: "supplier", index: 0 },
          type: "signature",
          label: "Signature",
          placement: { page: 1, x: 72, y: 206, width: 228, height: 14 },
        },
        "supplier-date": {
          party: { role: "supplier", index: 0 },
          type: "date_signed",
          label: "Date",
          placement: { page: 1, x: 330, y: 206, width: 140, height: 14 },
        },
      },
    },
  },
} as const;

const annexSpec = {
  kind: "document",
  name: "delivery-terms",
  version: "1.0.0",
  title: "Delivery Terms",
  defaultLayer: "pdf",
  layers: { pdf: { kind: "file", mimeType: "application/pdf", path: "delivery-terms.pdf", title: "As supplied" } },
} as const;

const packetBundle = a
  .bundle({
    kind: "bundle",
    name: "supply-packet",
    version: "1.0.0",
    title: "Supply Packet",
    contents: [
      { type: "inline", key: KEYS.order, artifact: orderSpec },
      { type: "inline", key: KEYS.certification, artifact: certificationSpec },
      { type: "inline", key: KEYS.annex, artifact: annexSpec },
    ],
  } as Bundle)
  .toJSON() as Bundle;

function SupplyOrder({ artifact, data }: { artifact: Form; data: DocumentData }) {
  return (
    <Document artifact={artifact} data={data} id="order">
      <Section id="terms" title={`Order ${String(data.fields.orderNumber)}`} className="flex flex-col gap-6">
        <Signature party="buyer" />
      </Section>
    </Document>
  );
}

const renderers = () => reactLayerRenderers({ components: { [ORDER_LAYER]: SupplyOrder } });

const orderDraft = async () =>
  (await a.form.load(orderSpec))
    .fill({
      fields: { orderNumber: "SO-2026-0907" },
      parties: { buyer: { id: "buyer-0", name: "Avery Buyer" } },
    } as never)
    .addSigner("buyer-signer", { person: { name: "Avery Buyer" } })
    .addSignatory("buyer", "buyer-0", { signerId: "buyer-signer" });

let template: Uint8Array;

const certificationDraft = async () =>
  (await a.form.load(certificationSpec, {
    resolver: createMemoryResolver({ contents: { "supplier-certification.pdf": template } }),
  }))
    .fill({
      fields: { legalName: "Harbor Fasteners Ltd", taxId: "98-7654321" },
      parties: { supplier: { id: "supplier-0", name: "Sam Supplier" } },
    } as never)
    .addSigner("supplier-signer", { person: { name: "Sam Supplier" } })
    .addSignatory("supplier", "supplier-0", { signerId: "supplier-signer" });

let annex: Uint8Array;
let packet: Awaited<ReturnType<typeof sealBundle>>;
let pages: Awaited<ReturnType<typeof pageTextRuns>>;

const seal = async (signers?: Record<string, string>) =>
  sealBundle(packetBundle, {
    renderers: renderers(),
    ...(signers !== undefined && { signers }),
    contents: {
      [KEYS.order]: await orderDraft(),
      [KEYS.certification]: await certificationDraft(),
      [KEYS.annex]: { kind: "bytes", content: annex, mimeType: "application/pdf", filename: "delivery-terms.pdf" },
    },
  });

beforeAll(async () => {
  template = new Uint8Array(await readFile(new URL("./fixtures/supplier-certification.pdf", import.meta.url)));
  annex = (await renderPdf(<p>Delivery within 30 days of the order date.</p>)).bytes;
  packet = await seal();
  pages = await pageTextRuns(packet.pdf);
}, 180_000);

const textOf = (page: number) => pages[page - 1]!.runs.map((run) => run.text).join(" ");

describe("a packet of a composition, a PDF form and an annex", () => {
  it("carries every part in bundle order on contiguous packet pages", () => {
    expect(packet.parts.map((part) => [part.key, part.kind])).toEqual([
      [KEYS.order, "sealed"],
      [KEYS.certification, "sealed"],
      [KEYS.annex, "annex"],
    ]);
    let expected = 1;
    for (const part of packet.parts) {
      expect(part.firstPage).toBe(expected);
      expect(part.pageCount).toBeGreaterThan(0);
      expected += part.pageCount;
    }
    expect(pages).toHaveLength(expected - 1);
    expect(packet.warnings).toEqual([]);
  });

  it("prints each part's content on the pages it claims", () => {
    const [order, certification, terms] = packet.parts;
    expect(textOf(order!.firstPage)).toContain("SO-2026-0907");
    expect(textOf(certification!.firstPage)).toContain("Harbor Fasteners Ltd");
    expect(textOf(certification!.firstPage)).toContain("98-7654321");
    expect(textOf(terms!.firstPage)).toContain("Delivery within 30 days");
  });

  it("flattens the form, so the merged document has no fields left to edit", async () => {
    expect(await inspectAcroFormFields(template)).not.toHaveLength(0);
    expect(await inspectAcroFormFields(packet.pdf)).toHaveLength(0);
  });

  it("maps the composition's flow slot and the form's placed slots onto packet pages", () => {
    expect(packet.signatureMap.map((field) => field.id)).toEqual([
      `${KEYS.order}/buyer-signature`,
      `${KEYS.certification}/supplier-signature`,
      `${KEYS.certification}/supplier-date`,
    ]);
    const first = new Map(packet.parts.map((part) => [part.key, part.firstPage]));
    for (const field of packet.signatureMap) {
      expect(field.page).toBe(field.partPage + first.get(field.part)! - 1);
      expect(field.width).toBeGreaterThan(0);
    }
    const placed = packet.signatureMap.find((field) => field.id === `${KEYS.certification}/supplier-signature`)!;
    expect(placed).toMatchObject({ partPage: 1, x: 72, width: 228 });
  });

  it("holds one signer per part signer until the caller says two are one person", async () => {
    expect(packet.signers.map((signer) => signer.id)).toEqual([
      `${KEYS.order}/buyer-signer`,
      `${KEYS.certification}/supplier-signer`,
    ]);

    const merged = await seal({
      [`${KEYS.order}/buyer-signer`]: "one-person",
      [`${KEYS.certification}/supplier-signer`]: "one-person",
    });
    expect(merged.signers.map((signer) => signer.id)).toEqual(["one-person"]);
    expect(new Set(merged.signatureMap.map((field) => field.signerIndex))).toEqual(new Set([0]));
  }, 180_000);

  it("refuses a composition part with no component registered for its layer, naming the part", async () => {
    const failure = await sealBundle(packetBundle, {
      renderers: reactLayerRenderers({ components: {} }),
      contents: {
        [KEYS.order]: await orderDraft(),
        [KEYS.certification]: await certificationDraft(),
        [KEYS.annex]: { kind: "bytes", content: annex, mimeType: "application/pdf" },
      },
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BundleSealError);
    expect((failure as BundleSealError).problems).toEqual([
      expect.stringMatching(/^sealing part "order" failed: Cannot bind the React layer "composition" at supply-order\.tsx/),
    ]);
  }, 180_000);
});
