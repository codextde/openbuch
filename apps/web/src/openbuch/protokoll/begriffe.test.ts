import { describe, expect, it } from "vitest";
import { bezeichnung, feldaenderungen, protokollZiel, wertText } from "./begriffe.ts";

const ID = "0198f6a2-0000-7000-8000-000000000001";
const ANDERE = "0198f6a2-0000-7000-8000-000000000002";
const ohneGeschuetzt = (text: string) => text.replaceAll("\u00a0", " ");

describe("Änderungsprotokoll in Worten", () => {
  it("zeigt Beträge in Euro, Tage und Zeitpunkte in deutscher Zeit, lange Werte gekürzt", () => {
    expect(ohneGeschuetzt(wertText("gross", -119_00))).toBe("-119,00 €");
    expect(wertText("quantity", 1000)).toBe("1000");
    expect(wertText("issue_date", "2026-10-05")).toBe("05.10.2026");
    expect(wertText("locked_at", "2026-12-31T23:30:00+00:00")).toBe("01.01.2027, 00:30:00");
    expect(wertText("two_factor_enabled", true)).toBe("ja");
    expect(wertText("note", null)).toBe("");
    expect(wertText("note", "x".repeat(400))).toBe(`${"x".repeat(300)} …`);
    expect(wertText("seller", { name: "Nordlicht" })).toBe('{"name":"Nordlicht"}');
  });

  it("nennt beim Ändern nur Felder mit anderem Wert, beim Anlegen alle gefüllten", () => {
    const alt = { id: ID, name: "Nordlicht", email: null, ort: "Bremen", updated_at: "1" };
    expect(feldaenderungen(alt, { ...alt, name: "Südwind", updated_at: "2" })).toEqual([{ feld: "Name", alt: "Nordlicht", neu: "Südwind" }]);
    expect(feldaenderungen(null, alt).map(({ feld }) => feld)).toEqual(["Name", "Ort"]);
    expect(feldaenderungen(alt, null)).toContainEqual({ feld: "Ort", alt: "Bremen", neu: "" });
    expect(feldaenderungen({ neues_feld: 1 }, { neues_feld: 2 })).toEqual([{ feld: "neues feld", alt: "1", neu: "2" }]);
  });

  it("erkennt den Datensatz an Nummer oder Name", () => {
    expect(bezeichnung({ name: "Büro", number: "RE-2026-001" })).toBe("RE-2026-001");
    expect(bezeichnung({ description: "  ", filename: "beleg.pdf" })).toBe("beleg.pdf");
    expect(bezeichnung(null)).toBe("");
  });

  it("führt zur Seite des Datensatzes, von Positionen zu ihrem Beleg, und nie zu etwas Gelöschtem", () => {
    expect(protokollZiel("invoices", ID, "UPDATE", {})).toEqual({ to: "/rechnungen/$id", params: { id: ID } });
    expect(protokollZiel("invoices", ID, "DELETE", {})).toBeNull();
    expect(protokollZiel("invoice_lines", ID, "INSERT", { invoice_id: ANDERE })).toEqual({ to: "/rechnungen/$id", params: { id: ANDERE } });
    expect(protokollZiel("allocations", ID, "INSERT", { transaction_id: ANDERE, invoice_id: ID })).toMatchObject({ to: "/bank", search: { umsatz: ANDERE } });
    expect(protokollZiel("company", "1", "UPDATE", {})).toBeNull();
    expect(protokollZiel("documents", "../../etwas", "UPDATE", {})).toBeNull();
  });
});
