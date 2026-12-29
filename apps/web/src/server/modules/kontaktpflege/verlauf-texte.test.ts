import { describe, expect, it } from "vitest";
import { beschreibe, type Daten, type EintragArt } from "./verlauf-texte.ts";

const ID = "00000000-0000-4000-8000-000000000001";
const zeile = (art: EintragArt, daten: Daten) => {
  const { titel, detail, betrag, status, pfad } = beschreibe(art, ID, daten, null);
  return { titel, detail, betrag: betrag?.replaceAll("\u00a0", " ") ?? null, status: status?.art === "wort" ? status.wort : null, pfad };
};

describe("Texte der Zeitleiste", () => {
  it.each<[string, EintragArt, Daten, Partial<ReturnType<typeof zeile>>]>([
    [
      "Rechnung",
      "rechnung",
      { nummer: "2026-001", betrag: 11900, kind: "rechnung" },
      { titel: "Rechnung 2026-001", betrag: "119,00 €", pfad: `/rechnungen/${ID}` },
    ],
    ["Entwurf", "angebot", { nummer: null, betrag: 0 }, { titel: "Angebot (Entwurf)", status: "Entwurf" }],
    ["andere Währung", "angebot", { nummer: "A1", betrag: 5000, waehrung: "CHF" }, { titel: "Angebot A1", betrag: "50,00 CHF" }],
    ["Beleg ohne Nummer", "beleg", { nummer: null, datei: "scan.pdf", gebucht: false }, { titel: "Beleg scan.pdf", status: "Zu prüfen" }],
    ["Storno eines Belegs", "beleg", { nummer: "L1", gebucht: true, storniert: true }, { status: "Storniert" }],
    ["Mahnung", "mahnung", { stufe: 2, nummer: "7", betrag: 500, rechnung: ID }, { titel: "1. Mahnung zur Rechnung 7", pfad: `/rechnungen/${ID}` }],
    [
      "Zahlung",
      "zahlung",
      { betrag: 11900, weg: "bank", konto: "Geschäftskonto", rechnung: ID, nummer: "7" },
      { titel: "Zahlung erhalten", detail: "Rechnung 7 · Geschäftskonto", betrag: "119,00 €" },
    ],
    [
      "Erstattung",
      "zahlung",
      { betrag: -11900, weg: "bank", konto: "Giro", rechnung: ID, nummer: "7" },
      { titel: "Erstattung an den Kunden", betrag: "119,00 €" },
    ],
    [
      "Zahlung an Lieferanten",
      "zahlung",
      { betrag: -4590, weg: "kasse", beleg: ID, nummer: "L1" },
      { titel: "Zahlung gesendet", detail: "Beleg L1 · bar", pfad: `/belege/${ID}` },
    ],
    [
      "gescheiterte Mail",
      "mail",
      { kind: "mahnung", an: "a@example.org", betreff: "Erinnerung", ok: false, fehler: "abgelehnt" },
      { titel: "Mahnung per E-Mail", detail: "an a@example.org · Erinnerung", status: "Nicht gesendet" },
    ],
    [
      "Annahme",
      "portal",
      { was: "angenommen", nummer: "A1", name: "Eva", betrag: 100, vor_ort: true, angebot: ID },
      { titel: "Angebot A1 angenommen", detail: "von Eva, vor Ort unterschrieben", status: "Angenommen" },
    ],
    ["angesehen", "portal", { was: "geoeffnet", linkart: "rechnung", nummer: "7", rechnung: ID }, { titel: "Rechnung 7 angesehen", pfad: `/rechnungen/${ID}` }],
    [
      "online bezahlt",
      "portal",
      { was: "bezahlt", nummer: "7", anbieter: "mollie", betrag: 100 },
      { titel: "Rechnung 7 online bezahlt", detail: "über Mollie" },
    ],
    ["Archiv", "archiv", { typ: "invoice", nummer: "RE1", betrag: 100 }, { titel: "Rechnung RE1", pfad: `/archiv/beleg/${ID}` }],
    ["übernommene Notiz", "notiz", { text: "x", quelle: "sevdesk" }, { titel: "Notiz", detail: "aus sevDesk", pfad: null }],
    ["Datei", "unterlage", { label: "AVV", datei: "avv.pdf", groesse: 2048 }, { titel: "AVV", detail: "avv.pdf (2 KB)", pfad: `/api/unterlage/${ID}` }],
  ])("%s", (_name, art, daten, soll) => expect(zeile(art, daten)).toMatchObject(soll));

  it("führt von einem Kommentar zur Seite des Belegs, von dem an einer Unterlage nirgendwohin", () => {
    const bezug = { titel: "Rechnung 7", contactId: null, pfad: "/rechnungen/x" };
    expect(beschreibe("kommentar", ID, { text: "Hallo", person: "Lena", von: "lena", rechnung: ID }, bezug)).toMatchObject({
      titel: "Kommentar zu Rechnung 7",
      text: "Hallo",
      person: "Lena",
      von: "lena",
      pfad: "/rechnungen/x",
    });
    expect(beschreibe("kommentar", ID, { text: "Hallo", unterlage: ID }, bezug).pfad).toBeNull();
  });
});
