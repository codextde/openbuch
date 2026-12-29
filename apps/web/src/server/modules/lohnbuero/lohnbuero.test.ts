import { formatDecimal, LOHNBUERO_KONTEN } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { LohnbuchungEingabe } from "./eingabe.ts";

/*
 * Lohn aus der Abrechnung eines Lohnbüros mit Postgres: Buchung, Umsatzsteuer der Sachbezüge, Zahlung im Bankabgleich, Storno
 * und Korrektur, EÜR, Abgleich, Fristen und Liquiditätsvorschau. Alle Beträge sind erfunden.
 */

/** Kontoauszug im DKB-Format mit Ausgängen */
function dkbCsv(rows: [date: string, to: string, amount: number][]) {
  const kopf = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Kontostand vom 31.12.2026:";"10.000,00 €"\n""\n`;
  const spalten = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  const body = rows
    .map(([date, to, amount]) =>
      [date, date, "Gebucht", "Firma", to, "Zweck", amount < 0 ? "Ausgang" : "Eingang", "", formatDecimal(amount), "", "", ""].map((c) => `"${c}"`).join(";"),
    )
    .join("\n");
  return { bytes: new TextEncoder().encode(`﻿${kopf}${spalten}${body}\n`), filename: "auszug.csv" };
}

const pdf = (inhalt: string) => ({ bytes: new TextEncoder().encode(`%PDF-1.7\n${inhalt}\n%%EOF`), filename: "Lohnjournal 11-2026.pdf" });

/** November 2026: Gehalt 4.080 € mit Firmenwagen 580 € */
const november = (rest: Partial<LohnbuchungEingabe> = {}): LohnbuchungEingabe => ({
  id: crypto.randomUUID(),
  monat: "2026-11",
  zahltag: "2026-11-30",
  zeilen: [
    { art: "gehaelter", betrag: 4080_00 },
    { art: "sozial", betrag: 864_00 },
    { art: "lohnsteuer", betrag: 612_00 },
    { art: "sozialversicherung", betrag: 1000_00, text: "AOK Bremen" },
    { art: "sozialversicherung", betrag: 718_00, text: "Barmer" },
    { art: "sachbezugKfz", betrag: 580_00 },
    { art: "netto", betrag: 2034_00 },
  ],
  ...rest,
});

describe.skipIf(!testDatabaseUrl)("Lohnbuchung aus dem Lohnbüro (Postgres)", () => {
  let buero: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let abgleich: typeof import("../auswertungen/abgleich.ts");
  let ust: typeof import("../umsatzsteuer/index.ts");
  let fristen: typeof import("../finanzamt/fristen.ts");
  let liquiditaet: typeof import("../liquiditaet/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    buero = await import("./index.ts");
    bank = await import("../bank/index.ts");
    reports = await import("../auswertungen/reports.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    ust = await import("../umsatzsteuer/index.ts");
    fristen = await import("../finanzamt/fristen.ts");
    liquiditaet = await import("../liquiditaet/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(
    rechtsform: "gmbh" | "einzelunternehmen",
    kontenrahmen: "SKR03" | "SKR04",
    versteuerung: "ist" | "soll" = "soll",
    kleinunternehmer = false,
  ) {
    await leeren(sql)`truncate openbuch_lohnbuchung_dateien, openbuch_lohnbuchung_stornos, openbuch_lohnbuchung_zeilen, openbuch_lohnbuchungen,
      openbuch_einstellungen, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, year_closings, vat_returns,
      document_cancellations, document_splits, document_amounts, documents, own_accounts, cost_centers, kleinunternehmer_changes, payslip_cancellations, payslips, payroll_runs, employees, company, audit_log, audit_chain cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform, kleinunternehmer)
      values (1, 'Nordlicht Software', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB',
              ${kontenrahmen}, ${versteuerung}, ${rechtsform}, ${kleinunternehmer})`;
  }

  const journal = async (id: string) =>
    sql<{ date: string; description: string; reverses_id: string | null; lines: [string, number, number, string | null, number | null][] }[]>`
      select e.date::text, e.description, e.reverses_id,
             json_agg(json_build_array(l.account, l.debit, l.credit, l.tax_code, l.basis) order by l.debit desc, l.account) as lines
        from journal_entries e join journal_lines l on l.entry_id = e.id
       where e.source_type = 'lohnbuero' and e.source_id = ${id} group by e.id order by e.created_at`;

  /** Zeilen des Abgleichs, in denen Journal und Vergleichswert nicht übereinstimmen */
  const abweichungen = async (heute: string) => (await abgleich.abgleichJahr(2026, heute)).zeilen.filter((z) => z.journal + 0 !== z.quelle + 0);

  async function buchen(eingabe: LohnbuchungEingabe, dateien: Parameters<typeof buero.lohnbuchungBuchen>[2] = []) {
    const ergebnis = await buero.lohnbuchungBuchen(actor, eingabe, dateien);
    if (!ergebnis.ok) throw new Error(ergebnis.hinweise.map((h) => h.text).join(" "));
    return ergebnis.id;
  }

  it.each([
    ["SKR03", "soll"],
    ["SKR04", "ist"],
  ] as const)("GmbH, %s, %s: bucht am Monatsende mit Umsatzsteuer auf den Firmenwagen", async (kr, versteuerung) => {
    await firma("gmbh", kr, versteuerung);
    const id = await buchen(november(), [pdf("November")]);
    const k = LOHNBUERO_KONTEN[kr];
    const [buchung] = await journal(id);
    expect(buchung).toMatchObject({ date: "2026-11-30", description: "Lohn November 2026 · Lohnbüro", reverses_id: null });
    expect(buchung!.lines).toEqual([
      [k.gehaelter, 4080_00, 0, null, null],
      [k.sozial, 864_00, 0, null, null],
      ...[
        [k.netto, 0, 2034_00, null, null],
        [k.lohnsteuer, 0, 612_00, null, null],
        [k.sozialversicherung, 0, 1718_00, null, null],
        [kr === "SKR03" ? "1776" : "3806", 0, 92_61, "USt19", null],
        [k.sachbezugKfz, 0, 487_39, "USt19", null],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ]);
    expect(await ust.computeVatFigures({ year: 2026, month: 11 })).toMatchObject({ kz81: 487_39, tax81: 92_61 });
    expect(await abweichungen("2026-12-15")).toEqual([]);
    expect(await buero.lohnbuchungDetail(id)).toMatchObject({
      summe: 4944_00,
      offen: { netto: 2034_00, lohnsteuer: 612_00, sozialversicherung: 1718_00 },
      dateien: [{ filename: "Lohnjournal 11-2026.pdf", mimeType: "application/pdf" }],
      storno: null,
    });
  });

  it("bucht dieselbe id nur einmal und fragt vor einer zweiten Buchung im Monat", async () => {
    await firma("gmbh", "SKR04");
    const eingabe = november();
    const id = await buchen(eingabe, [pdf("November")]);
    expect(await buchen(eingabe)).toBe(id);
    expect(await journal(id)).toHaveLength(1);
    const zweite = november({ bezeichnung: "Nachberechnung" });
    const gefragt = await buero.lohnbuchungBuchen(actor, zweite, [pdf("November")]);
    expect(gefragt).toMatchObject({ ok: false, hinweise: [{ art: "doppelt" }, { art: "datei" }] });
    expect(await journal(zweite.id)).toEqual([]);
    expect(await buero.lohnbuchungBuchen(actor, { ...zweite, gesehen: ["doppelt", "datei"] }, [pdf("November")])).toEqual({ ok: true, id: zweite.id });
  });

  it("lehnt ab, was nicht aufgeht, und schreibt nichts", async () => {
    await firma("gmbh", "SKR04");
    const ohneNetto = november();
    ohneNetto.zeilen = ohneNetto.zeilen.slice(0, -1);
    await expect(buchen(ohneNetto)).rejects.toThrow(/Unter „Zu zahlen und einbehalten“ fehlen 2\.034,00/);
    await expect(buchen(november({ zahltag: "2027-02-01" }))).rejects.toThrow(/Zahltag liegt im November 2026/);
    await expect(
      buchen(
        november({
          zeilen: [
            { art: "gehaelter", betrag: 1_00, kost1: "Lager" },
            { art: "netto", betrag: 1_00 },
          ],
        }),
      ),
    ).rejects.toThrow(/Kostenstelle „Lager“ gibt es nicht/);
    await sql`insert into own_accounts (kontenrahmen, account, name, parent_category, created_by) values ('SKR04', '6010', 'Löhne', 'berufsgenossenschaft', 'test')`;
    await expect(
      buchen(
        november({
          zeilen: [
            { art: "loehne", betrag: 1_00 },
            { art: "netto", betrag: 1_00 },
          ],
        }),
      ),
    ).rejects.toThrow(/6010 ist bei dir ein eigenes Konto/);
    await sql`insert into year_closings (year) values (2026)`;
    await expect(buchen(november())).rejects.toThrow(/abgeschlossen/);
    expect(await sql`select id from openbuch_lohnbuchungen`).toEqual([]);
    expect(await sql`select id from journal_entries`).toEqual([]);
  });

  it("nimmt nach dem Buchen weder Änderungen noch neue Zeilen an, Dateien schon", async () => {
    await firma("gmbh", "SKR04");
    const id = await buchen(november());
    await expect(sql`update openbuch_lohnbuchungen set bezeichnung = 'x' where id = ${id}`).rejects.toThrow();
    await expect(sql`delete from openbuch_lohnbuchung_zeilen where lohnbuchung_id = ${id}`).rejects.toThrow();
    await expect(sql`insert into openbuch_lohnbuchung_zeilen (lohnbuchung_id, position, art, betrag) values (${id}, 99, 'netto', 1)`).rejects.toThrow(
      /nimmt keine Zeilen mehr an/,
    );
    await buero.dateienErgaenzen(actor, id, [pdf("nachgereicht")]);
    await expect(buero.dateienErgaenzen(actor, id, [pdf("nachgereicht")])).rejects.toThrow(/hängt schon/);
    expect((await buero.lohnbuchungDetail(id))!.dateien).toHaveLength(1);
  });

  it("storniert am selben Tag mit Umsatzsteuer und berichtigt in einem Schritt", async () => {
    await firma("gmbh", "SKR03", "ist");
    const id = await buchen(november());
    await expect(buero.lohnbuchungStornieren(actor, { id, grund: "" })).rejects.toThrow();
    const richtig = november({ korrektur: { id, grund: "Steuerklasse geändert" } });
    richtig.zeilen = richtig.zeilen.map((z) => (z.art === "lohnsteuer" ? { ...z, betrag: 600_00 } : z.art === "netto" ? { ...z, betrag: 2046_00 } : z));
    const neu = await buchen(richtig);
    const [, storno] = await journal(id);
    expect(storno).toMatchObject({ date: "2026-11-30", description: "Storno: Lohn November 2026 · Lohnbüro" });
    expect(await ust.computeVatFigures({ year: 2026, month: 11 })).toMatchObject({ kz81: 487_39, tax81: 92_61 });
    expect(await buero.lohnbuchungDetail(id)).toMatchObject({ storno: { grund: "Steuerklasse geändert" }, ersetztDurch: neu, offen: { netto: 0 } });
    expect(await buero.lohnbuchungDetail(neu)).toMatchObject({ ersetztId: id, offen: { netto: 2046_00, lohnsteuer: 600_00 } });
    await expect(buero.lohnbuchungStornieren(actor, { id, grund: "noch einmal" })).rejects.toThrow(/schon storniert/);
    await buero.lohnbuchungStornieren(actor, { id: neu, grund: "falscher Monat" });
    expect(await ust.computeVatFigures({ year: 2026, month: 11 })).toMatchObject({ kz81: 0, tax81: 0 });
    expect(await abweichungen("2026-12-15")).toEqual([]);
    expect((await buero.lohnbuchungenListe()).buchungen.map((b) => b.storniert)).toEqual([true, true]);
  });

  it("meldet bei einem Elektrofahrzeug die Umsatzsteuer vom vollen Listenpreis und zählt sie zum Gesamtumsatz", async () => {
    await firma("gmbh", "SKR04", "ist");
    await buchen(
      november({
        zeilen: [
          { art: "gehaelter", betrag: 2_100_00 },
          { art: "sachbezugKfz", betrag: 100_00, ustBrutto: 400_00 },
          { art: "sachbezugSonstige19", betrag: 0, ustBrutto: 40_00, text: "Dienstrad" },
          { art: "netto", betrag: 2_000_00 },
        ],
      }),
    );
    expect(await ust.computeVatFigures({ year: 2026, month: 11 })).toMatchObject({ kz81: 336_13 + 33_61, tax81: 63_87 + 6_39 });
    expect(await abweichungen("2026-12-15")).toEqual([]);
    const { gesamtumsatzForYear } = await import("../auswertungen/gesamtumsatz.ts");
    expect((await gesamtumsatzForYear(2026)).items.map((i) => [i.source, i.net])).toEqual([["journal", 336_13 + 33_61]]);
  });

  it("warnt vor Buchung, Storno und Korrektur, wenn sie eine gemeldete Umsatzsteuer ändern", async () => {
    await firma("gmbh", "SKR04");
    await sql`insert into vat_returns (year, month, status, sent_at) values (2026, 11, 'sent', '2026-12-10')`;
    expect(await buero.lohnbuchungBuchen(actor, november())).toMatchObject({ ok: false, hinweise: [{ art: "gemeldet" }] });
    const id = await buchen(november({ gesehen: ["gemeldet"] }));
    const storno = { id, grund: "falsche Abrechnung" };
    expect(await buero.lohnbuchungStornieren(actor, storno)).toMatchObject({
      ok: false,
      hinweise: [{ art: "gemeldet", text: expect.stringContaining("berichtigte Voranmeldung") }],
    });
    expect(await journal(id)).toHaveLength(1);
    // Ohne den Firmenwagen fällt Umsatzsteuer weg, mit ihm bleibt sie gleich
    const korrektur = { id, grund: "Netto geändert" };
    const ohneWagen = november({ korrektur });
    ohneWagen.zeilen = ohneWagen.zeilen.filter((z) => z.art !== "sachbezugKfz").map((z) => (z.art === "netto" ? { ...z, betrag: 2614_00 } : z));
    expect(await buero.lohnbuchungBuchen(actor, ohneWagen)).toMatchObject({ ok: false, hinweise: [{ art: "gemeldet" }] });
    const neu = await buchen(november({ korrektur }));
    expect(await buero.lohnbuchungStornieren(actor, { ...storno, id: neu, gesehen: ["gemeldet"] })).toEqual({ ok: true });
  });

  it("verweist nach dem Jahresabschluss auf eine Nachberechnung in einem offenen Monat, die den offenen Betrag mindert", async () => {
    await firma("gmbh", "SKR04");
    const id = await buchen(november());
    await sql`insert into year_closings (year) values (2026)`;
    const weg = /2026 ist abgeschlossen.*neue Lohnbuchung in einem offenen Monat.*mit Minus/;
    await expect(buero.lohnbuchungStornieren(actor, { id, grund: "falsche Abrechnung" })).rejects.toThrow(weg);
    await expect(buchen(november({ korrektur: { id, grund: "Netto geändert" } }))).rejects.toThrow(weg);
    expect(await journal(id)).toHaveLength(1);
    const nach = await buchen(
      november({
        monat: "2027-01",
        zahltag: "2027-01-29",
        bezeichnung: "Nachberechnung",
        zeilen: [
          { art: "gehaelter", betrag: -100_00 },
          { art: "lohnsteuer", betrag: -12_00 },
          { art: "netto", betrag: -88_00 },
        ],
      }),
    );
    expect(await buero.lohnbuchungDetail(id)).toMatchObject({ offen: { netto: 1946_00, lohnsteuer: 600_00, sozialversicherung: 1718_00 } });
    expect(await buero.lohnbuchungDetail(nach)).toMatchObject({ offen: { netto: 0, lohnsteuer: 0 } });
    // Überwiesen wird der geminderte Betrag; danach ist auch die ältere Buchung bezahlt
    await bank.importStatement(actor, dkbCsv([["10.02.27", "Finanzamt Bremen", -600_00]]), null);
    expect((await buero.offeneLohnzahlungen()).filter((z) => z.art === "lohnsteuer").map((z) => z.betrag)).toEqual([600_00]);
    const [umsatz] = await sql`select id from bank_transactions`;
    await bank.allocate(actor, { kind: "lohnsteuer", transactionId: umsatz!.id as string, amount: -600_00 });
    expect(await buero.lohnbuchungDetail(id)).toMatchObject({ offen: { lohnsteuer: 0 } });
    expect((await buero.lohnbuchungenListe()).gesamt.lohnsteuer).toBe(0);
  });

  it.each(["SKR03", "SKR04"] as const)("Einzelunternehmen, %s, Ist: Zahlungen gleichen die Posten aus, die EÜR zählt sie mit der Zahlung", async (kr) => {
    await firma("einzelunternehmen", kr, "ist");
    await bank.importStatement(
      actor,
      dkbCsv([
        ["30.11.26", "Mitarbeiter", -2000_00],
        ["26.11.26", "AOK Bremen", -1000_00],
        ["26.11.26", "Barmer", -718_00],
        ["10.12.26", "Finanzamt Bremen", -612_00],
        ["01.12.26", "Bausparkasse", -34_00],
        ["15.12.26", "AOK Bremen", 250_00],
      ]),
      null,
    );
    const umsatz = async (amount: number) => (await sql`select id from bank_transactions where amount = ${amount}`)[0]!.id as string;
    await expect(bank.allocate(actor, { kind: "aagErstattung", transactionId: await umsatz(250_00), amount: 250_00 })).rejects.toThrow(/nichts offen/);
    const eingabe = november();
    eingabe.zeilen = [
      ...eingabe.zeilen.slice(0, -1),
      { art: "netto", betrag: 2000_00 },
      { art: "vermoegensbildung", betrag: 34_00 },
      { art: "aagForderung", betrag: 250_00 },
      { art: "aagErstattung", betrag: 250_00 },
    ];
    const id = await buchen(eingabe);
    // Nur gebucht: Sachbezug und Firmenwagen gleichen sich aus, bezahlt ist nichts
    const gebucht = await reports.euerForYear(2026);
    expect(gebucht.totalEinnahmen - gebucht.totalAusgaben).toBe(0);
    expect(gebucht.ausgaben.find((l) => l.key === "personal")?.amount).toBe(580_00);

    for (const [kind, betrag] of [
      ["lohn", -2000_00],
      ["sozialversicherung", -1000_00],
      ["sozialversicherung", -718_00],
      ["lohnsteuer", -612_00],
      ["vermoegensbildung", -34_00],
      ["aagErstattung", 250_00],
    ] as const)
      await bank.allocate(actor, { kind, transactionId: await umsatz(betrag), amount: betrag });
    const bezahlt = await reports.euerForYear(2026);
    expect(bezahlt.ausgaben.find((l) => l.key === "personal")?.amount).toBe(4080_00 + 864_00);
    expect(bezahlt.totalEinnahmen - bezahlt.totalAusgaben).toBe(580_00 + 250_00 - 4080_00 - 864_00);
    expect((await buero.lohnbuchungDetail(id))!.offen).toEqual({ netto: 0, lohnsteuer: 0, sozialversicherung: 0, vermoegensbildung: 0, einbehalt: 0 });
    expect(await buero.lohnbuchungenListe()).toMatchObject({ forderungen: { aagForderung: 0, vorschuss: 0 } });
    expect(await abweichungen("2026-12-31")).toEqual([]);
  });

  it("zählt Lohn nicht doppelt, der schon ohne Lohnbuchung als Ausgabe steht", async () => {
    await firma("einzelunternehmen", "SKR03", "ist");
    const auszug = dkbCsv([
      ["30.11.26", "Mitarbeiter", -2034_00],
      ["10.12.26", "Finanzamt Bremen", -612_00],
    ]);
    await bank.importStatement(actor, auszug, null);
    const direkt = async (amount: number) => {
      const [umsatz] = await sql`select id from bank_transactions where amount = ${amount}`;
      return bank.allocate(actor, { kind: "kategorie", transactionId: umsatz!.id as string, amount, kategorie: { kategorie: "loehneDirekt", steuersatz: 0 } });
    };
    await direkt(-2034_00);
    expect(await buero.lohnbuchungBuchen(actor, november())).toMatchObject({
      ok: false,
      hinweise: [{ art: "direkt", text: expect.stringMatching(/4120 stehen im selben und im folgenden Monat schon 2\.034,00.€/) }],
    });
    await buchen(november({ gesehen: ["direkt"] }));
    await expect(direkt(-612_00)).rejects.toThrow("Für November 2026 gibt es eine Lohnbuchung.");
  });

  it("findet direkten Lohn auch im Folgemonat und am Beleg und lässt ihn mit Bilanz nicht zu", async () => {
    const documents = await import("../belege/documents.ts");
    const beleg = async (documentDate: string) => {
      const { id } = await documents.uploadDocument(actor, {
        bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, Number(documentDate.slice(8)), Number(documentDate.slice(5, 7))]),
        filename: "lohn.jpg",
      });
      await documents.updateDocument(actor, id, {
        supplierName: "Erika Beispiel",
        supplierUstId: "",
        invoiceNumber: "",
        documentDate,
        dueDate: null,
        payment: "privat",
        note: "",
        reverseCharge: null,
        asset: null,
        amounts: [{ taxRate: 0, net: 2034_00, tax: 0 }],
        positions: [{ category: "loehneDirekt", taxRate: 0, net: 2034_00, ownAccountId: null, kost1Id: null, kost2Id: null, parentId: null }],
      } as never);
      return documents.bookDocument(actor, id);
    };
    await firma("einzelunternehmen", "SKR04", "ist");
    await beleg("2026-12-01");
    expect(await buero.lohnbuchungBuchen(actor, november())).toMatchObject({ ok: false, hinweise: [{ art: "direkt" }] });
    await buchen(november({ gesehen: ["direkt"] }));
    await expect(beleg("2026-12-02")).rejects.toThrow("Für November 2026 gibt es eine Lohnbuchung.");
    await firma("gmbh", "SKR04");
    await expect(beleg("2026-12-03")).rejects.toThrow(/Mit Bilanz zählt Lohn im Monat der Arbeit/);
  });

  it("bucht als Kleinunternehmer keinen Sachbezug mit Umsatzsteuer", async () => {
    await firma("einzelunternehmen", "SKR04", "ist", true);
    await expect(buchen(november())).rejects.toThrow(/Kleinunternehmer/);
    const eingabe = november();
    // Der Gutschein ist kein Umsatz, der Firmenwagen zählt zur Umsatzgrenze (§ 19 Abs. 2 UStG)
    eingabe.zeilen = eingabe.zeilen.flatMap((z) =>
      z.art === "sachbezugKfz"
        ? [
            { ...z, art: "sachbezugKleinunternehmer" as const, betrag: 530_00 },
            { ...z, art: "sachbezugFrei" as const, betrag: 50_00 },
          ]
        : [z],
    );
    const id = await buchen(eingabe);
    const euer = await reports.euerForYear(2026);
    expect(euer.totalEinnahmen).toBe(580_00);
    expect(euer.totalEinnahmen - euer.totalAusgaben).toBe(0);
    const { gesamtumsatzForYear } = await import("../auswertungen/gesamtumsatz.ts");
    expect(await gesamtumsatzForYear(2026)).toMatchObject({ items: [{ net: 530_00, decision: "included" }] });
    expect(await abweichungen("2026-12-15")).toEqual([]);
    await buero.lohnbuchungStornieren(actor, { id, grund: "falscher Monat" });
    expect((await gesamtumsatzForYear(2026)).items.reduce((s, i) => s + i.net!, 0)).toBe(0);
  });

  it("schlägt den nächsten Monat mit den letzten Zeilen vor", async () => {
    await firma("gmbh", "SKR04");
    expect(await buero.lohnbuchungsvorlage("2026-12-05")).toEqual({ monat: "2026-11", zahltag: "2026-11-30", letzte: null });
    await buchen(november());
    const vorlage = await buero.lohnbuchungsvorlage("2026-12-05");
    expect(vorlage).toMatchObject({ monat: "2026-12", zahltag: "2026-12-31", letzte: { monat: "2026-11" } });
    expect(vorlage.letzte!.zeilen).toHaveLength(7);
    expect(vorlage.letzte!.zeilen[3]).toMatchObject({ art: "sozialversicherung", betrag: 1000_00, text: "AOK Bremen" });
  });

  it("nennt Zahlungen als Frist und in der Liquiditätsvorschau und schreibt den nächsten Monat fort", async () => {
    await firma("gmbh", "SKR04");
    const id = await buchen(november());
    const lohnFristen = (await fristen.listFristen("2026-12-01")).filter((f) => f.id.startsWith("lohnbuero"));
    expect(lohnFristen).toEqual([
      expect.objectContaining({ id: "lohnbuero-sv-2026-11", datum: "2026-11-26", status: "offen", link: `/lohn/buchungen/${id}` }),
      expect.objectContaining({ id: "lohnbuero-lst-2026-11", datum: "2026-12-10", titel: "Lohnsteuer November 2026 zahlen", status: "offen" }),
    ]);
    const { vorschau } = await liquiditaet.liquiditaetsvorschau("2026-12-01", "13w");
    const lohn = vorschau.zeitraeume.flatMap((z) => z.posten).filter((p) => p.quelle.art === "lohnbuchung");
    expect(lohn).toContainEqual(expect.objectContaining({ datum: "2026-12-10", betrag: 612_00, text: "Lohnsteuer November 2026" }));
    expect(lohn).toContainEqual(expect.objectContaining({ datum: "2026-12-31", betrag: 2034_00, text: "Löhne Dezember 2026", sicherheit: "geschaetzt" }));
    expect(lohn).toContainEqual(expect.objectContaining({ datum: "2026-12-28", betrag: 718_00, text: "Sozialversicherung Dezember 2026 an Barmer" }));
  });

  it("merkt sich Konten und Spalten einer CSV-Datei", async () => {
    await firma("gmbh", "SKR04");
    const csv = new TextEncoder().encode("Konto;Bezeichnung;Soll;Haben\n6020;Gehälter;100,00;\n4711;Sonderposten;5,00;\n3720;Netto;;105,00\n");
    const gelesen = await buero.lohnbueroDateiLesen(csv);
    expect(gelesen).toMatchObject({ art: "csv", fehlt: null, posten: [{ konto: "6020" }, { konto: "4711" }, { konto: "3720", saldo: -105_00 }] });
    if (gelesen.art !== "csv") throw new Error("CSV erwartet");
    await buero.zuordnungMerken(actor, { konten: { "4711": "reisekosten" }, header: gelesen.header, spalten: { ...gelesen.spalten, kost1: null } });
    await buero.zuordnungMerken(actor, { konten: { "4712": "weglassen" } });
    expect(await buero.gemerkteZuordnung()).toEqual({ "4711": "reisekosten", "4712": "weglassen" });
    await expect(buero.lohnbueroDateiLesen(new TextEncoder().encode("leer"))).rejects.toThrow(/nur eine Kopfzeile/);
  });
});
