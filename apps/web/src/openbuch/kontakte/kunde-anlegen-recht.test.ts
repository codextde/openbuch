import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { InvoiceEditorProps } from "../../components/invoice-editor-types.ts";
import type { Rechte } from "../rechte/bereiche.ts";

vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: async () => {} }), Link: () => null }));
vi.mock("../../components/InvoiceEditorFields.tsx", () => ({ InvoiceCustomerFields: () => null, InvoiceDateFields: () => null }));
vi.mock("../../components/DatumFeld.tsx", () => ({ DatumFeld: () => null }));
vi.mock("../belegangaben/Kopffelder.tsx", () => ({ DatumsartFeld: () => null }));

import { InvoiceEditorDetails } from "../../components/InvoiceEditorDetails.tsx";
import { EmpfaengerFelder } from "../../components/kontakte/EmpfaengerFelder.tsx";
import { useInvoiceEditorState } from "../../components/use-invoice-editor-state.ts";
import { KontoKontext } from "../rechte/use-recht.tsx";

const initial = { issueDate: "2026-10-05", paymentTermDays: 14, format: "zugferd", note: "", lines: [] };
const kontext = { contacts: [], articles: [], company: {}, companySkonto: [], planTemplates: [] };

function Daten() {
  const state = useInvoiceEditorState({ kind: "rechnung", initial, kontext, entwurf: {} } as unknown as InvoiceEditorProps);
  return createElement(InvoiceEditorDetails, { editor: { ...state, error: () => undefined } } as unknown as Parameters<typeof InvoiceEditorDetails>[0]);
}
const einmalkunde = {
  empfaenger: null,
  onChange: () => undefined,
  einmalkunde: true,
  anschriften: [],
  kontaktZeile: "",
  error: () => undefined,
  disabled: false,
  onAlsKontakt: () => undefined,
};

function Mitarbeiter({ rechte }: { rechte: Rechte }) {
  const felder = createElement("div", null, createElement(Daten), createElement(EmpfaengerFelder, einmalkunde));
  return KontoKontext({ konto: { konto: "mitarbeiter", rechte }, children: felder });
}

const mit = (rechte: Rechte) => renderToStaticMarkup(createElement(Mitarbeiter, { rechte }));

describe("Kunden aus der Rechnung anlegen", () => {
  it("bietet der Editor nur an, wer Kontakte bearbeiten darf", () => {
    const erlaubt = mit({ verkauf: "bearbeiten", kontakte: "bearbeiten" });
    expect(erlaubt).toContain("Kunden anlegen");
    expect(erlaubt).toContain("Als Kontakt speichern");
    const ohne = mit({ verkauf: "bearbeiten", kontakte: "lesen" });
    expect(ohne).toContain("Noch keine Kontakte.");
    expect(ohne).not.toContain("Kunden anlegen");
    expect(ohne).not.toContain("Als Kontakt speichern");
  });
});
