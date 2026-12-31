import { describe, expect, it } from "vitest";
import { ausAuswahl, dekodiere, kartenName, landCode, leseVcard } from "./adresskarte.ts";

const karte = (...zeilen: string[]) => ["BEGIN:VCARD", ...zeilen, "END:VCARD", ""].join("\r\n");

describe("vCard lesen", () => {
  it("liest eine Person mit Firma vom iPhone, mit gruppierten Feldern, Foto und gefalteten Zeilen", () => {
    const [erika] = leseVcard(
      karte(
        "VERSION:3.0",
        "PRODID:-//Apple Inc.//iPhone OS 19.0//EN",
        "N:Muster;Erika;Maria;Dr.;",
        "FN:Dr. Erika Maria Muster",
        "ORG:Muster & Söhne GmbH;Einkauf",
        "TITLE:Leiterin Einkauf",
        "item1.EMAIL;type=INTERNET;type=pref:erika@muster.example",
        "item1.X-ABLabel:_$!<Work>!$_",
        "EMAIL;type=INTERNET;type=HOME:erika@muster.example",
        "TEL;type=CELL;type=VOICE;type=pref:+49 171 1234567",
        "TEL;type=WORK;type=FAX:030 1234",
        "TEL;type=HOME:030 5678",
        "item2.ADR;type=WORK:;;Lange Straße 1\\, Hof;Ber",
        " lin;;10115;Deutschland",
        "item3.URL:https://muster.example",
        "PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQ",
        " SkZJRgABAQ==",
      ),
    );
    expect(erika).toEqual({
      firma: "Muster & Söhne GmbH",
      titel: "Dr.",
      vorname: "Erika Maria",
      nachname: "Muster",
      funktion: "Leiterin Einkauf",
      emails: ["erika@muster.example"],
      telefone: [
        { nummer: "+49 171 1234567", zweck: "mobil" },
        { nummer: "030 1234", zweck: "fax" },
        { nummer: "030 5678", zweck: "privat" },
      ],
      webseiten: ["https://muster.example"],
      adresszusatz: "",
      strasse: "Lange Straße 1, Hof",
      plz: "10115",
      ort: "Berlin",
      land: "DE",
    });
  });

  it("liest vCard 2.1 mit quoted-printable und Umbruch, vCard 4.0 mit URI und mehrere Karten", () => {
    const karten = leseVcard(
      karte(
        "VERSION:2.1",
        "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=B6rg;;;",
        "TEL;CELL:0171 1",
        "ADR;WORK;ENCODING=QUOTED-PRINTABLE;CHARSET=ISO-8859-1:;;Gr=FCner=",
        "=20Weg 5;K=F6ln;;50667;",
      ) +
        karte("VERSION:4.0", "FN:Lena Beispiel", 'TEL;VALUE=uri;TYPE="voice,home":tel:+49-30-1', "EMAIL:lena@beispiel.example") +
        karte("VERSION:3.0", "N:;;;;", "FN:Keramik Kolberg", "ORG:Keramik Kolberg", "X-ABShowAs:COMPANY") +
        karte("VERSION:3.0", "N:;;;;", "FN:"),
    );
    expect(karten.map(kartenName)).toEqual(["Jörg Müller", "Lena Beispiel", "Keramik Kolberg"]);
    expect(karten[0]).toMatchObject({ strasse: "Grüner Weg 5", ort: "Köln", land: "" });
    expect(karten[1]).toMatchObject({ vorname: "Lena", nachname: "Beispiel", telefone: [{ nummer: "+49-30-1", zweck: "privat" }] });
    expect(karten[2]).toMatchObject({ firma: "Keramik Kolberg", nachname: "" });
  });

  it("liest zurück, was OpenBuch selbst ausgibt", async () => {
    const { kontaktKarte, personKarte } = await import("../../server/modules/carddav/vcard.ts");
    const text =
      kontaktKarte({
        id: "1",
        name: "Komma, Semikolon; und Co.",
        kundennummer: "K-1",
        adresszusatz: "c/o Hof",
        strasse: "Weg 1",
        plz: "10115",
        ort: "Berlin",
        land: "AT",
        kommunikation: [{ art: "email", zweck: "allgemein", wert: "post@co.example" }],
      }) + personKarte({ id: "2", name: "Max von Muster", email: "", telefon: "030 1", funktion: "Chef", firma: "Komma, Semikolon; und Co." });
    expect(leseVcard(text)).toMatchObject([
      { firma: "Komma, Semikolon; und Co.", nachname: "", adresszusatz: "c/o Hof", land: "AT", emails: ["post@co.example"] },
      { firma: "Komma, Semikolon; und Co.", vorname: "Max von", nachname: "Muster", funktion: "Chef" },
    ]);
  });

  it("übersteht Unsinn und erkennt Windows-1252", () => {
    expect(leseVcard("kein vCard\n:::\nEND:VCARD")).toEqual([]);
    expect(leseVcard("BEGIN:VCARD\nFN:Ohne Ende")).toEqual([]);
    expect(dekodiere(new Uint8Array([0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72]))).toBe("Müller");
  });
});

describe("Kontaktauswahl des Browsers und Länder", () => {
  it("macht aus einem gewählten Kontakt eine Karte", () => {
    expect(ausAuswahl([{ name: ["Erika Muster"], email: ["e@x.example"], tel: ["0171 1", "0171 1"] }, { name: [""] }])).toMatchObject([
      { vorname: "Erika", nachname: "Muster", emails: ["e@x.example"], telefone: [{ nummer: "0171 1", zweck: "mobil" }], land: "" },
    ]);
  });

  it("findet das Land in mehreren Sprachen und rät nicht", () => {
    expect(["Deutschland", "Germany", "de", "Österreich", "Schweiz", "Atlantis", ""].map(landCode)).toEqual(["DE", "DE", "DE", "AT", "CH", "", ""]);
  });
});
