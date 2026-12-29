import { describe, expect, it } from "vitest";
import { CONTACT_FIELDS, contactCandidates } from "./contacts.ts";
import { KONTAKT_SPALTEN } from "./kontakt-felder.ts";
import { suggestMapping } from "./mapping.ts";
import { readCsvTable } from "./read.ts";

/* Zusatzfelder des Kontaktimports und mehrere Personen je Kontakt. Alle Daten sind erfunden. */

function lies(kopf: string, ...zeilen: string[]) {
  const read = readCsvTable(new TextEncoder().encode([kopf, ...zeilen, ""].join("\n")), { encoding: "auto", delimiter: "auto" });
  if (!read.ok) throw new Error(read.error);
  return contactCandidates(read.table, suggestMapping(read.table.header, CONTACT_FIELDS));
}

describe("Zusatzfelder eines Kontakts", () => {
  it("liest Kontaktwege mit ihrem Zweck, jede Angabe einmal", () => {
    const [zeile] = lies(
      "Firma;E-Mail;E-Mail (Büro);Telefon;Telefon (Büro);Mobiltelefon;Telefon (privat);Weiteres Telefon;Fax;Webseite",
      "A GmbH;info@a.example;INFO@a.example, buero@a.example;'+49 40 1;'+49 40 1;0171 2;040 3;040 4, 040 5;040 6;a.example",
    );
    expect(zeile!.errors).toEqual([]);
    expect(zeile!.zusatz.kommunikation.map((e) => [e.art, e.zweck, e.wert])).toEqual([
      ["email", "allgemein", "info@a.example"],
      ["email", "allgemein", "buero@a.example"],
      ["telefon", "arbeit", "+49 40 1"],
      ["telefon", "mobil", "0171 2"],
      ["telefon", "privat", "040 3"],
      ["telefon", "arbeit", "040 4"],
      ["telefon", "arbeit", "040 5"],
      ["telefon", "fax", "040 6"],
      ["webseite", "allgemein", "a.example"],
    ]);
    expect(zeile!.value).toMatchObject({ email: "info@a.example, buero@a.example", telefon: "+49 40 1" });
    expect(zeile!.hint).toContain("Mehrere E-Mail-Adressen");
  });

  it("nimmt eine IBAN allein und lässt Bankangaben ohne IBAN mit Hinweis weg", () => {
    const [allein, voll, ohne] = lies(
      "Firma;IBAN;BIC;Kontoinhaber;Bank",
      "A GmbH;DE89 3704 0044 0532 0130 00;;;",
      "B GmbH;DE89370400440532013000;cobadeffxxx;B Holding;Hausbank",
      "C GmbH;;COBADEFFXXX;;",
    );
    expect(allein!.zusatz.bankverbindung).toEqual({
      iban: "DE89370400440532013000",
      bic: "",
      kontoinhaber: "",
      bezeichnung: "",
      bevorzugt: true,
      aktiv: true,
    });
    expect(voll!.zusatz.bankverbindung).toMatchObject({ bic: "COBADEFFXXX", kontoinhaber: "B Holding", bezeichnung: "Hausbank" });
    expect([ohne!.zusatz.bankverbindung, ohne!.hint, ohne!.errors]).toEqual([null, "Bankangaben ohne IBAN ausgelassen", []]);
  });

  it("nimmt eine Lieferanschrift nur ganz und nur, wenn sie eine andere ist", () => {
    const kopf = "Firma;Straße;PLZ;Ort;Lieferanschrift: Empfänger;Straße (Lieferadresse);PLZ (Lieferadresse);Ort (Lieferadresse);Land (Lieferadresse)";
    const [andere, gleiche, halbe, falsch] = lies(
      kopf,
      "A GmbH;Weg 1;20457;Hamburg;;Kai 2;1010;Wien;AT",
      "B GmbH;Weg 1;20457;Hamburg;;Weg 1;20457;Hamburg;",
      "C GmbH;Weg 1;20457;Hamburg;Lager;Kai 2;;Hamburg;",
      "D GmbH;Weg 1;20457;Hamburg;Lager;Kai 2;204;Hamburg;",
    );
    expect(andere!.zusatz.lieferanschrift).toEqual({ name: "A GmbH", adresszusatz: "", strasse: "Kai 2", plz: "1010", ort: "Wien", land: "AT" });
    expect([gleiche!.zusatz.lieferanschrift, gleiche!.hint]).toEqual([null, null]);
    expect([halbe!.zusatz.lieferanschrift, halbe!.hint]).toEqual([null, "Unvollständige Lieferanschrift ausgelassen"]);
    expect(falsch!.errors).toEqual([expect.stringMatching(/^Lieferanschrift: /)]);
  });

  it("macht aus einer Zeile ohne Firma eine Privatperson mit Anrede und Titel", () => {
    const [frau, familie] = lies("Firma;Anrede;Titel;Vorname;Nachname", ";Frau;Dr.;Erika;Muster", ";Familie;;;Kern");
    expect([frau!.value?.name, frau!.zusatz.person]).toEqual(["Dr. Erika Muster", { anrede: "Frau", titel: "Dr.", vorname: "Erika", nachname: "Muster" }]);
    expect(familie!.value?.name).toBe("Familie Kern");
    expect(frau!.personen).toEqual([]);
  });

  it("liest Zahlungsziel, Steuernummer, GLN und Notiz und nennt, was nicht stimmt", () => {
    const [gut, schlecht] = lies(
      "Firma;Zahlungsziel;Steuernummer;GLN;Notiz",
      "A GmbH;30 Tage;12/345/67890;4399901000001;Ruft gern an",
      "B GmbH;bald;;4399901000002;",
    );
    expect(gut!.zusatz).toMatchObject({ zahlungsziel: 30, steuernummer: "12/345/67890", gln: "4399901000001", notiz: "Ruft gern an" });
    expect(schlecht!.errors).toEqual([expect.stringMatching(/^GLN: /), expect.stringMatching(/^Zahlungsziel: „bald“/)]);
  });
});

describe("Ansprechpartner", () => {
  const KOPF = "Kundennummer;Firma;Ort;Vorname (Ansprechpartner);Nachname (Ansprechpartner);E-Mail (Ansprechpartner)";
  const personen = (zeile: ReturnType<typeof lies>[number] | undefined) => zeile?.personen.map((p) => p.person.nachname);

  it("sammelt die Personen mehrerer Zeilen desselben Kontakts; der Name darf dort fehlen", () => {
    const zeilen = lies(KOPF, "1;A GmbH;Kiel;Anna;Berg;", "2;B GmbH;Bonn;;;", "1;;;Bodo;Kern;kern@a.example", "1;a gmbh;;Anna;Berg;", "2;B GmbH;;Cem;Lorenz;");
    expect(zeilen.map((z) => [z.title, z.lines, personen(z), z.hint])).toEqual([
      ["A GmbH", [2, 4, 5], ["Berg", "Kern"], "2 Ansprechpartner"],
      ["B GmbH", [3, 6], ["Lorenz"], "1 Ansprechpartner"],
    ]);
    expect(zeilen[0]!.value).toMatchObject({ ort: "Kiel" });
  });

  it("gibt E-Mail und Telefon einer weiteren Zeile der Person und nennt, was sonst wegfällt", () => {
    const [firma] = lies(
      "Kundennummer;Firma;Ort;E-Mail;Telefon;Notiz;Vorname (Ansprechpartner);Nachname (Ansprechpartner)",
      "1;A GmbH;Kiel;info@a.example;040 1;;Anna;Berg",
      "1;A GmbH;Kiel;kern@a.example;040 2;Mag Tee;Bodo;Kern",
      "1;A GmbH;Bonn;INFO@a.example;040 3;;Anna;Berg",
    );
    expect(firma!.personen).toMatchObject([
      { person: { nachname: "Berg" }, email: "", telefon: "040 3" },
      { person: { nachname: "Kern" }, email: "kern@a.example", telefon: "040 2" },
    ]);
    expect(firma!.hint).toBe("Zeile 3 bringt nur die Person, nicht übernommen: Notiz; Zeile 4 bringt nur die Person, nicht übernommen: Ort; 2 Ansprechpartner");
    expect(firma!.zusatz.kommunikation.map((weg) => weg.wert)).toEqual(["info@a.example", "040 1"]);
  });

  it("bleibt eine Dublette, wenn dieselbe Nummer eine andere Firma nennt", () => {
    expect(lies(KOPF, "1;A GmbH;;Anna;Berg;", "1;Z GmbH;;Bodo;Kern;")).toHaveLength(2);
  });

  it("lehnt eine Person ohne Nachnamen ab und mit ihr die weiteren Zeilen des Kontakts", () => {
    const zeilen = lies(KOPF, "1;A GmbH;;Anna;;", "1;A GmbH;;Bodo;Kern;", "2;B GmbH;;;;nur@b.example");
    expect(zeilen.map((z) => z.errors)).toEqual([
      ["Ansprechpartner: Der Nachname fehlt zu „Anna“"],
      ["Gehört zu Zeile 2, die fehlerhaft ist"],
      ["Ansprechpartner: Der Nachname fehlt"],
    ]);
  });

  it("nimmt Vor- und Nachname neben einer Firma als Ansprechpartner; eine Anrede allein ist keine Person", () => {
    const [mit, ohne] = lies("Firma;Anrede;Vorname;Nachname", "A GmbH;Frau;Anna;Berg", "B GmbH;Firma;;");
    expect([mit!.value?.name, mit!.zusatz.person, personen(mit)]).toEqual(["A GmbH", null, ["Berg"]]);
    expect([ohne!.errors, personen(ohne)]).toEqual([[], []]);
  });
});

it("schlägt für jede Spalte von Vorlage und Export ihr eigenes Feld vor", () => {
  const labels = KONTAKT_SPALTEN.map((key) => CONTACT_FIELDS.find((f) => f.key === key)!.label);
  const mapping = suggestMapping(labels, CONTACT_FIELDS);
  expect(KONTAKT_SPALTEN.map((key) => mapping[key])).toEqual(KONTAKT_SPALTEN.map((_, i) => i));
  expect(new Set(KONTAKT_SPALTEN)).toEqual(new Set(CONTACT_FIELDS.map((f) => f.key)));
});

it("legt eine Zeile, die nur einen Ansprechpartner nennt, als diese Privatperson an", () => {
  const [zeile] = lies("Kundennummer;Firma;Vorname Ansprechpartner;Nachname Ansprechpartner;E-Mail (Ansprechpartner)", "7;;Erika;Muster;erika@muster.example");
  expect(zeile!.value).toMatchObject({ kundennummer: "7", name: "Erika Muster", email: "erika@muster.example" });
  expect([zeile!.zusatz.person?.nachname, zeile!.personen]).toEqual(["Muster", []]);
});
