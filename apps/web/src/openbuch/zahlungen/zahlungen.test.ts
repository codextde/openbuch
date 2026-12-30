import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AuftragZeile, UeberweisungPosten, Zahlungszeile } from "../../server/modules/zahlungen/index.ts";

vi.mock("@tanstack/react-start", async (original) => ({ ...(await original<object>()), useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: ({ children }: { children: unknown }) => children,
  useNavigate: () => vi.fn(),
  useRouter: () => ({ invalidate: vi.fn() }),
}));
// Den Rahmen des Dialogs gibt es nur im Browser; hier zählt sein Inhalt
vi.mock("../../components/FormDialog.tsx", () => ({ FormDialog: ({ children }: { children: unknown }) => children }));
const { nochmalUeber, standText, vermerke } = await import("./art.ts");
const { schonUnterwegs } = await import("./DoppeltRueckfrage.tsx");
const { Auftragskopf } = await import("./Sendeablauf.tsx");
const { AuftragSchritt, Namensabgleich } = await import("./AuftragSchritt.tsx");
const { SendenDialog } = await import("./SendenDialog.tsx");
const { Vorlagen } = await import("./Vorlagen.tsx");

/** Text einer Ausgabe ohne Tags und mit einfachen Leerzeichen */
const text = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(element)
    .replace(/<[^>]*>/g, " ")
    .replace(/[\s\u00a0]+/g, " ");

const posten = (teil: Partial<UeberweisungPosten>) => ({ art: "beleg", stand: "erzeugt", auftrag: null, gebuchtAm: null, ...teil }) as UeberweisungPosten;

describe("„Noch einmal überweisen“ unter „Erzeugt“", () => {
  it("führt bei Beleg, Lohn und Steuer zur Quelle, wo die Sperren gegen doppelte Zahlungen greifen", () => {
    for (const art of ["beleg", "lohn", "steuer"] as const) expect(nochmalUeber(posten({ art }))).toBe("vorbereitet");
    expect(nochmalUeber(posten({ art: "frei" }))).toBe("frei");
    expect(nochmalUeber(posten({ art: "eigen" }))).toBe("eigen");
    // Beiträge und Lohnsteuer von der Seite Lohn stehen nie unter „Vorbereitet“
    expect(nochmalUeber(posten({ art: "lohn", payslipId: null }))).toBeNull();
  });

  it("fehlt, solange der Auftrag an die Bank läuft oder unklar ist", () => {
    for (const auftrag of ["vorbereitet", "gesendet", "abgleich", "tan", "unklar"] as const)
      for (const art of ["beleg", "frei", "eigen", "lohn", "steuer"] as const) expect(nochmalUeber(posten({ art, auftrag })), `${art} ${auftrag}`).toBeNull();
    for (const auftrag of ["angenommen", "abgelehnt", "nicht_ausgefuehrt"] as const) expect(nochmalUeber(posten({ art: "frei", auftrag }))).toBe("frei");
  });

  it("vermerken lässt sich nur, was weder im Auszug steht noch bei der Bank läuft", () => {
    expect(vermerke(posten({}))).toEqual(["ausgefuehrt", "nicht_ausgefuehrt"]);
    expect(vermerke(posten({ stand: "nicht_ausgefuehrt" }))).toEqual(["offen"]);
    expect(vermerke(posten({ stand: "ausgefuehrt" }))).toEqual(["offen"]);
    expect(vermerke(posten({ stand: "ausgefuehrt", gebuchtAm: "2026-10-01" }))).toEqual([]);
    expect(vermerke(posten({ stand: "gefunden" }))).toEqual([]);
    expect(vermerke(posten({ auftrag: "unklar" }))).toEqual([]);
    expect(standText(posten({ stand: "ausgefuehrt" })).text).toBe("Ausgeführt");
  });
});

it("Ein Beleg, dessen offener Betrag samt Skonto unterwegs ist, braucht die Rückfrage", () => {
  const zeile = (unterwegs: number) => ({ betrag: 11_900, beleg: { offen: 11_900, unterwegs } }) as Zahlungszeile;
  expect(schonUnterwegs(zeile(11_900))).toBe(true);
  expect(schonUnterwegs(zeile(0))).toBe(false);
});

const LISTE = [
  {
    endToEndId: "1",
    empfaenger: "Druckerei Lohse",
    iban: "AT611904300234573201",
    betrag: 11_900,
    zweck: "Rechnung DL-17",
    hinweise: ["IBAN erst seit gestern"],
  },
  { endToEndId: "2", empfaenger: "Anna Meier", iban: "DE23750500000000123456", betrag: 5_000, zweck: "Honorar", hinweise: [], vorbereitetVon: "Kim" },
];
const auftrag = (teil: Partial<AuftragZeile>) =>
  ({
    ...{ id: "a", art: "sammler", kontoName: "Girokonto", summe: 16_900, anzahl: 2, ausfuehrung: "2026-10-01", erstelltVon: "Max", erstelltVonId: "max" },
    ...{ ohneAbgleich: false, plan: null, posten: LISTE, stand: "vorbereitet" },
    ...teil,
  }) as AuftragZeile;

describe("Vor dem Senden steht da, wohin das Geld geht", () => {
  it("jede Überweisung mit Empfänger, IBAN, Betrag, Zweck und Hinweis, die Summe darüber, dazu wer vorbereitet hat", () => {
    const kopf = text(createElement(Auftragskopf, { auftrag: auftrag({}), titel: null }));
    for (const erwartet of ["169,00 €", "Druckerei Lohse", "AT61 1904 3002 3457 3201", "119,00 €", "Rechnung DL-17", "IBAN erst seit gestern", "Anna Meier"])
      expect(kopf).toContain(erwartet);
    expect(kopf.indexOf("169,00 €")).toBeLessThan(kopf.indexOf("Druckerei Lohse"));
    expect(kopf).toContain("vorbereitet von Max");
    expect(kopf).toContain("Vorbereitet von Kim");
    expect(kopf).not.toContain("Ohne Namensabgleich");
  });

  it("der Verzicht auf den Namensabgleich und der Plan eines Dauerauftrags", () => {
    expect(text(createElement(Auftragskopf, { auftrag: auftrag({ ohneAbgleich: true }), titel: null }))).toContain("Ohne Namensabgleich");
    const plan = { ab: "2027-02-01", einheit: "M", turnus: 1, tag: 1, bis: null } as const;
    const dauer = text(createElement(Auftragskopf, { auftrag: auftrag({ art: "dauerauftrag", anzahl: 1, plan, posten: [LISTE[0]!] }), titel: null }));
    expect(dauer).toContain("Jeden Monat am 1., ab 01.02.2027 ohne Ende");
  });

  it("auch der Dialog der Person, die selbst sendet, nennt jeden Empfänger, schon bei einer einzigen Überweisung", () => {
    const auswahl = { bankAccountId: "k", executionDate: "2026-10-01", terminJeZahlung: false, trotzdem: false, items: [] };
    const props = { auswahl, posten: [LISTE[0]!], kontoName: "Girokonto", arten: [], heute: "2026-10-01", ich: "max", onClose: vi.fn() };
    const dialog = text(createElement(SendenDialog, props));
    for (const erwartet of ["119,00 €", "Druckerei Lohse", "AT61 1904 3002 3457 3201", "IBAN erst seit gestern"]) expect(dialog).toContain(erwartet);
  });

  it("die PIN geht an eine Bank, deren Name und Server dastehen", () => {
    const schritt = { art: "pin", vorgang: "v", login: "max", bank: "Testbank", host: "fints.testbank.example" } as const;
    const dialog = { busy: false, notice: null } as never;
    const pin = text(createElement(AuftragSchritt, { schritt, dialog, onAbbrechen: vi.fn() }));
    expect(pin).toContain("Für Testbank, Anmeldename max. Sie geht an fints.testbank.example");
  });

  it("„Diesen Namen übernehmen“ steht nur, wo es geht", () => {
    const zeile = { ...LISTE[0]!, ergebnis: "aehnlich", nameLautBank: "Druckerei Lohse GmbH", grund: null } as const;
    const zeigen = (uebernehmbar: boolean) =>
      text(createElement(Namensabgleich, { abgleich: { posten: [{ ...zeile, uebernehmbar }], hinweis: null }, onUebernehmen: vi.fn() }));
    expect(zeigen(true)).toContain("Diesen Namen übernehmen");
    expect(zeigen(false)).not.toContain("Diesen Namen übernehmen");
  });
});

it("Vorlagen zeigen den Verwendungszweck ausgefüllt, nicht den Platzhalter", () => {
  const vorlage = { id: "v", name: "Miete", empfaenger: "Vermieter", iban: "DE23750500000000123456", bic: "", betrag: null, zweck: "Miete Büro {monat}" };
  const html = text(createElement(Vorlagen, { data: { vorlagen: [vorlage], today: "2026-10-05" } as never }));
  expect(html).toContain("Miete Büro Oktober 2026");
  expect(html).not.toContain("Miete Büro {monat}");
});
