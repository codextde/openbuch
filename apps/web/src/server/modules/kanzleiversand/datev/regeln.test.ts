import { describe, expect, it } from "vitest";
import type { Mandantenpruefung } from "../../../db/openbuch/datev-verbindung.ts";
import { festeGuid } from "./api.ts";
import { belegtyp } from "./belege.ts";
import { alsFehler, codeAus, hilfeseite } from "./fehler.ts";
import { type Monatszahlen, monatsstand } from "./monate.ts";
import { befunde, type MonatInOpenBuch } from "./pruefung.ts";

const PRUEFUNG: Mandantenpruefung = {
  ...{ name: "Muster GmbH", belegeOnline: true, endungen: ["pdf"], belegtypen: [] },
  dienste: [{ name: "Buchungsdatenservice", scopes: ["datev:accounting:extf-files-import"] }],
  jahre: [{ von: "2026-01-01", bis: "2026-12-31", kontenlaenge: 4, rahmen: 3 }],
};
const MAERZ: MonatInOpenBuch = {
  ...{ dienst: "buchungen", monatVon: "2026-03-01", jahrVon: "2026-01-01", kontenlaenge: 4, kontenrahmen: "SKR03" },
  ...{ firma: "29098-55003", mandant: "29098-55003" },
};
const sperren = (pruefung: Partial<Mandantenpruefung>, monat: Partial<MonatInOpenBuch> = {}) =>
  befunde({ ...PRUEFUNG, ...pruefung }, { ...MAERZ, ...monat }).map((b) => `${b.schwere}: ${b.text}`);

describe("Prüfung vor dem Senden", () => {
  it("hat nichts einzuwenden, wenn alles passt", () => {
    expect(sperren({})).toEqual([]);
    expect(sperren({}, { kontenrahmen: "SKR03", firma: null, mandant: "455148-1" })).toEqual([]);
  });

  it.each([
    [
      "Wirtschaftsjahr",
      { jahre: [{ von: "2025-07-01", bis: "2026-06-30", kontenlaenge: 4, rahmen: 3 }] },
      {},
      "beginnt in OpenBuch am 01.01.2026, in DATEV am 01.07.2025",
    ],
    ["Kontenlänge", { jahre: [{ ...PRUEFUNG.jahre[0]!, kontenlaenge: 6 }] }, {}, "in DATEV 6 Stellen, im Stapel 4"],
    ["Kontenrahmen", {}, { kontenrahmen: "SKR04" }, "nach SKR04, in DATEV gilt SKR03"],
    ["Nummern", {}, { firma: "29098-1" }, "In den Firmendaten steht 29098 / 1"],
    ["Dienst", { dienste: [] }, {}, "Buchungsdatenservice"],
    ["Belege online", { belegeOnline: false }, {}, "Belege online"],
  ] as const)("sperrt bei falscher Angabe: %s", (_, pruefung, monat, text) => {
    const alle = sperren(pruefung as Partial<Mandantenpruefung>, monat);
    expect(alle).toHaveLength(1);
    expect(alle[0]).toMatch(/^sperre: /);
    expect(alle[0]).toContain(text);
  });

  it("weist auf ein unbekanntes Wirtschaftsjahr oder einen eigenen Kontenrahmen nur hin", () => {
    expect(sperren({ jahre: [] })).toEqual([expect.stringMatching(/^hinweis: .*kein Wirtschaftsjahr/)]);
    expect(sperren({ jahre: [{ ...PRUEFUNG.jahre[0]!, rahmen: 49 }] })).toEqual([expect.stringMatching(/^hinweis: .*Kontenrahmen 49/)]);
    // Ohne Stapel spielt das Rechnungswesen keine Rolle
    expect(sperren({ jahre: [], dienste: null }, { dienst: "belege" })).toEqual([]);
  });
});

describe("Stand eines Monats", () => {
  const zahlen = (werte: Partial<Monatszahlen>): Monatszahlen => ({
    ...{ buchungen: 5, buchungenOffen: 0, unterwegs: 0, buchungenBestaetigt: 0 },
    ...{ belege: 3, belegeOffen: 0, belegeFehler: 0, belegeBestaetigt: 0, belegeOhneVerweis: 0 },
    ...werte,
  });
  const fertig = new Date();
  it.each([
    ["leer", { buchungen: 0, belege: 0 }, undefined],
    ["offen", { buchungenOffen: 5, belegeOffen: 3 }, undefined],
    ["laeuft", { buchungenOffen: 0, belegeOffen: 3 }, { status: "belege", fertigAm: null }],
    ["vollstaendig", {}, { status: "uebertragen", fertigAm: fertig }],
    ["neu", { buchungenOffen: 1 }, { status: "uebertragen", fertigAm: fertig }],
    ["neu", { belegeOffen: 1 }, { status: "uebertragen", fertigAm: fertig }],
    ["unvollstaendig", { belegeOffen: 1, belegeFehler: 1 }, { status: "uebertragen", fertigAm: fertig }],
    ["unvollstaendig", { belegeOhneVerweis: 1 }, { status: "uebertragen", fertigAm: fertig }],
    ["ungewiss", { unterwegs: 5 }, { status: "uebertragen", fertigAm: fertig }],
    ["doppelt", {}, { status: "doppelt", fertigAm: fertig }],
    ["fehler", { buchungenOffen: 5 }, { status: "fehler", fertigAm: fertig }],
    ["ungewiss", {}, { status: "ungewiss", fertigAm: fertig }],
  ] as const)("ist %s", (stand, werte, letzte) => {
    expect(monatsstand(zahlen(werte), letzte ? [{ entschiedenVon: null, ...letzte }] : [], 0)).toBe(stand);
  });

  it("bleibt offen, was die Kanzlei klären muss, auch wenn danach ein Beleg einzeln hinausging", () => {
    const lauf = (status: "uebertragen" | "ungewiss" | "doppelt" | "fehler") => ({ status, fertigAm: fertig, entschiedenVon: null });
    for (const status of ["ungewiss", "doppelt"] as const) expect(monatsstand(zahlen({}), [lauf("uebertragen"), lauf(status)], 0)).toBe(status);
    expect(monatsstand(zahlen({}), [lauf("uebertragen"), lauf("fehler")], 0)).toBe("vollstaendig");
  });

  it("ist nie vollständig, solange etwas davon am Wort eines Menschen hängt", () => {
    expect(monatsstand(zahlen({ buchungenBestaetigt: 1 }), [], 1)).toBe("bestaetigt");
    expect(monatsstand(zahlen({ belegeOhneVerweis: 1 }), [], 1)).toBe("unvollstaendig");
    expect(monatsstand(zahlen({ buchungenOffen: 1 }), [], 1)).toBe("neu");
  });
});

describe("Fehler von DATEV", () => {
  it("liest beide Formen und verlinkt nur Hilfeseiten von DATEV", () => {
    expect(codeAus({ error: "#DCO01219", type: "" })).toBe("DCO01219");
    expect(codeAus({ error: "", type: "https://wissensplattform.apps.datev.de/help/document/1008834" })).toBe("1008834");
    expect(hilfeseite("https://apps.datev.de/knowledge/help/search?q=DCO01004")).toContain("apps.datev.de");
    for (const fremd of ["https://datev.de.boese.example/x", "http://apps.datev.de/x", "javascript:alert(1)", ""]) expect(hilfeseite(fremd)).toBeNull();
  });

  it("nennt die Felder und macht aus unbekannten Antworten keinen Absturz", () => {
    const antwort = (status: number, text: string, kopf = {}) => alsFehler({ status, text, kopf: new Headers(kopf) });
    const inhalt = { type: "https://wissensplattform.apps.datev.de/help/document/1008834", affected_elements: [{ name: "FY Begin", reason: "x" }] };
    expect(antwort(400, JSON.stringify(inhalt))).toMatchObject({ art: "abgelehnt", code: "1008834", text: expect.stringContaining("DATEV nennt: FY Begin.") });
    expect(antwort(502, "<html>")).toMatchObject({ art: "gestoert", code: "HTTP 502", hilfe: null });
    expect(antwort(429, "", { "retry-after": "7" })).toMatchObject({ art: "gebremst", warten: 7 });
  });
});

describe("Belege", () => {
  it("bekommen je Datei eine feste GUID", () => {
    expect(festeGuid("a b")).toBe(festeGuid("a b"));
    expect(festeGuid("a b")).not.toBe(festeGuid("a c"));
    expect(festeGuid("a b")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("nehmen den Belegtyp aus der Liste des Mandanten", () => {
    const typen = [
      { name: "Eingang", kategorie: "invoices_received" },
      { name: "Sonstige", kategorie: "other_documents" },
      { name: "Kassenbelege", kategorie: "other_documents" },
    ];
    expect(["beleg", "direktbuchung", "kasse", "rechnung"].map((art) => belegtyp(typen, { art: art as "beleg" }))).toEqual([
      ...["Eingang", "Sonstige", "Kassenbelege", "Eingang"],
    ]);
    expect(belegtyp([], { art: "beleg" })).toBeNull();
  });
});
