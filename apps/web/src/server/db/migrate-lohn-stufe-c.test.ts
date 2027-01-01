import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { migrationsDb } from "./test-migrationen.ts";
import { update, vorUpdate } from "./test-openbuch.ts";

// Haben hat Stufe C mit 0507 gesperrt (#2833), OpenBuch gibt sie mit einer eigenen Migration wieder frei. Vor dem Update
// die damaligen Monatswerte einspielen, über die echten Trigger festschreiben und über das Journal buchen: Der Bestand
// übersteht beide Migrationen, und die alten Entwürfe sind danach gewöhnliche Entwürfe.
describe.skipIf(!testDatabaseUrl)("Migration: Lohn Stufe C im Bestand (Postgres)", () => {
  let sql: postgres.Sql;
  let lohn: typeof import("../modules/lohn/index.ts");
  let sv: typeof import("../modules/sv-meldungen/index.ts");
  let abschlussModul: typeof import("../modules/jahresabschluss/index.ts");
  let vorher: Awaited<ReturnType<typeof stand>>;
  let employeeId: string;
  let zumMinijob: string;
  let zuC: string;
  let fest: string;
  let entwurf: string;
  const pdf = Buffer.from("%PDF-1.7 Gehalt Oktober 2026");
  const heute = "2026-12-01";

  async function stand() {
    return {
      mitarbeiter: await sql`select * from employees order by id`,
      abrechnungen: await sql`select * from payslips order by month, id`,
      vermerke: await sql`select * from sv_portal_filings order by id`,
      buchungen: await sql`select * from journal_entries order by id`,
      zeilen: await sql`select * from journal_lines order by id`,
      siegel: await sql`select table_name, row_id, digest from seals order by table_name, row_id`,
      kette: await sql`select seq, row_hash from audit_log order by seq`,
      letzte: await sql`select * from audit_chain`,
    };
  }

  /** Frische Datenbank bis vor der Sperre, der Bestand über die Trigger, dann das Update */
  beforeAll(async () => {
    await (await setupTestDb()).end();
    sql = await migrationsDb();
    await vorUpdate(sql, "0507_lohn_stufe_c_bestand");
    lohn = await import("../modules/lohn/index.ts");
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
       values (1, 'Nordlicht', 'Testweg 3', '28217', 'Bremen', 'test@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
    const [e] =
      await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt, krankenkasse, krankenkasse_betriebsnummer, kinder_unter_25)
       values (1, 'Max', 'Beispiel', '1980-04-12', 'beschaeftigt', 400000, '2026-10-01', 'Testkasse', '12345678', 1) returning id`;
    employeeId = e!.id;
    fest = await abrechnung(10);
    entwurf = await abrechnung(11);
    await sql`update payslips set locked_at = now(), gegengeprueft = true, pdf = ${pdf}, sha256 = ${"a".repeat(64)} where id = ${fest}`;
    await lohn.nachbuchen("test", fest);
    await wechselVorUpdate();
    const { storeFile } = await import("../storage.ts");
    const hash = await storeFile(pdf);
    await sql`insert into sv_portal_filings (gegenstand, art, titel, datum, werte, protokoll_sha256, protokoll_dateiname, protokoll_mime_type, protokoll_groesse)
      values ('beitragsnachweis:2026-10:12345678', 'beitragsnachweis', 'Oktober · Testkasse', '2026-10-22', '[]', ${hash}, 'Abgabe.pdf', 'application/pdf', ${pdf.length})`;
    vorher = await stand();
    await update(sql);
    sv = await import("../modules/sv-meldungen/index.ts");
    abschlussModul = await import("../modules/jahresabschluss/index.ts");
  }, 180_000);

  afterAll(async () => {
    await sql?.end();
  });

  // Vor dem Update ließ sich die Beschäftigungsart nach dem Anlegen des Entwurfs noch ändern.
  async function wechselVorUpdate() {
    zuC = await lohn.saveEmployee("test", null, {
      vorname: "Elena",
      nachname: "Muster",
      geburtsdatum: "1990-01-01",
      eintritt: "2026-02-01",
      austritt: "2026-02-28",
      steuerklasse: 1,
      art: "minijob",
      monatsgehalt: 52000,
    });
    await lohn.abrechnen("test", { year: 2026, month: 2, zahltag: "2026-02-26" });
    await sql`update employees set art='beschaeftigt' where id=${zuC}`;
    const [e] = await sql`insert into employees (personalnummer,vorname,nachname,geburtsdatum,art,monatsgehalt,eintritt,austritt)
      values (3,'Jan','Test','1990-01-01','beschaeftigt',400000,'2026-01-01','2026-02-28') returning id`;
    zumMinijob = e!.id;
    const januar = await abrechnung(1, zumMinijob);
    await sql`update payslips set locked_at = now(), gegengeprueft = true, pdf = ${pdf}, sha256 = ${"a".repeat(64)} where id = ${januar}`;
    await abrechnung(2, zumMinijob);
    await sql`update employees set art='minijob', monatsgehalt=52000 where id=${zumMinijob}`;
  }

  async function abrechnung(monat: number, id = employeeId) {
    const { payslipMitarbeiter } = await import("../modules/lohn/employees.ts");
    const person = payslipMitarbeiter((await lohn.getEmployee(id))!);
    const sv = {
      personengruppe: "beschaeftigt",
      bemessung: { kvPv: 400000, rvAv: 400000, arbeitnehmer: null },
      kv: { an: 29200, ag: 29200 },
      kvZusatz: { an: 6200, ag: 6200 },
      pv: { an: 7200, ag: 7200 },
      rv: { an: 37200, ag: 37200 },
      av: { an: 5200, ag: 5200 },
      umlagen: { u1: 6400, u2: 1760, insolvenzgeld: 600 },
      pauschsteuer: 0,
      arbeitnehmer: 85000,
      arbeitgeber: 93760,
    };
    const tag = `2026-${String(monat).padStart(2, "0")}-26`;
    const [lauf] =
      await sql`insert into payroll_runs (year, month, zahltag) values (2026, ${monat}, ${tag}) on conflict (year, month) do update set zahltag=excluded.zahltag returning id`;
    const [p] = await sql`insert into payslips (run_id, employee_id, year, month, zahltag, mitarbeiter, bestandteile, brutto, steuer_brutto,
      sv_brutto, pauschal_brutto, lohnsteuer, soli, kirchensteuer, sv_arbeitnehmer, sv_arbeitgeber, pauschsteuer, sv, netto, auszahlung,
      steuertage, sv_tage, stufe, gegenpruefen)
      values (${lauf!.id}, ${id}, 2026, ${monat}, ${tag}, ${JSON.stringify(person)}::jsonb, '[]', 400000, 400000, 400000, 0,
       53066, 0, 0, 85000, 93760, 0, ${JSON.stringify(sv)}::jsonb, 261934, 261934, 30, 30, 'C', true) returning id`;
    return p!.id as string;
  }

  it("erhält PDF, Lohnkonto, Buchung, Entwurf, Siegel und Audit-Kette ohne Befund", async () => {
    expect(vorher.buchungen).toHaveLength(1);
    expect(vorher.siegel.map((s) => s.table_name)).toEqual(expect.arrayContaining(["payslips", "journal_entries"]));
    // 0519, 0531, 0535, 0541, 0542, 0543, 0554 und 0556 protokollieren jeweils ein neues Siegelformat, 0571, 0574 und 0585
    // je zwei (invoices und quotes, zuletzt documents und assets), 0584 zwei für die Kontoauszüge, 0591 eins
    // für den Zähler der externen Referenz, 0603 eins für die Belegart an Rechnungen und 0610 eins für den Lieferschein an
    // ihren Positionen, 0617 wieder zwei (invoices und quotes), das Fahrtenbuch eins (#1092), 0662 eins für das Artikelbild an Angeboten,
    // 0674 eins für eigene Erlöskonten (#1281), 0675 eins für die Kaution (#1664), der Privatanteil des Fahrtenbuchs eins (#1092)
    // 0688 zwei für die Referenzen (invoices und quotes, #688)
    // 0691 eins für die laufenden Positionen im Angebot (#4218), 0704 eins für das XML-Original an Rechnungen (#4203)
    // und 0719 eins für die Herkunft aus einer Buchungsregel an Zuordnungen (#4497).
    // 0709 eins für das Datum beim Festschreiben (#4545).
    // reste-bank_0005 eins für die Kennzahlen 35, 36, 95 und 98 an der Voranmeldung.
    // Bestand und bisherige Audit-Kette bleiben gleich.
    const nachher = await stand();
    expect(nachher.kette.slice(0, vorher.kette.length)).toEqual(vorher.kette);
    const nachgetragen = await sql`select actor, table_name, action, new_value from audit_log where seq > ${Number(vorher.kette.at(-1)?.seq)} order by seq`;
    expect(nachgetragen).toHaveLength(33);
    expect(nachgetragen).toMatchObject([
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "documents", format: 3 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 4 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "vat_returns", format: 3 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "documents", format: 4 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 5 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "quotes", format: 2 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "documents", format: 5 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "documents", format: 6 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 6 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "quotes", format: 3 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 7 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "quotes", format: 4 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "bank_statements", format: 1 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "bank_statement_cancellations", format: 1 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "documents", format: 7 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "assets", format: 2 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 8 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 9 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 10 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 11 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "quotes", format: 5 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "trips", format: 1 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "quotes", format: 6 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 12 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 13 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "trip_log_postings", format: 1 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 14 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "quotes", format: 7 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "quotes", format: 8 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 15 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "invoices", format: 16 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "allocations", format: 2 } },
      { actor: "system:migration", table_name: "seal_formats", action: "INSERT", new_value: { table_name: "vat_returns", format: 4 } },
    ]);
    expect({ ...nachher, kette: vorher.kette, letzte: vorher.letzte }).toEqual(vorher);
    expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);
    expect(Buffer.from((await lohn.abrechnungDatei(fest, heute))!.data)).toEqual(pdf);
    expect((await lohn.lohnkontoDesJahres(employeeId, 2026))!.konto.zeilen).toMatchObject([{ monat: 10, brutto: 400000, netto: 261934 }]);
    expect((await lohn.monatsuebersicht(2026, 11)).zeilen[0]?.payslips[0]).toMatchObject({ id: entwurf, stufe: "C", lockedAt: null });
    expect((await lohn.lstaOverview({ year: 2026, zeitraum: 10 }, heute)).kennzahlen?.kz42.lfdJahr).toBe(53066);
    const november = await lohn.lstaOverview({ year: 2026, zeitraum: 11 }, heute);
    expect(november.issues.some((i) => i.text.includes("Entwurf"))).toBe(true);
    const abschluss = await abschlussModul.jahresabschluss(2026, "2027-01-10");
    expect(abschluss.issues?.filter((i) => i.tone === "fehler" && i.text.includes("Max Beispiel: Lohn"))).toHaveLength(1);
  });

  it("wertet die Festschreibung aus und nennt den alten Entwurf wie jeden anderen", async () => {
    const bescheinigungen = await lohn.lstbUebersicht(2026, "2027-01-10");
    expect(bescheinigungen.mitarbeiter.find((m) => m.id === employeeId)?.ergebnis).toMatchObject({
      status: "offen",
      meldung: expect.stringContaining("Für November gibt es einen Entwurf"),
    });
    const vorschau = await lohn.lohnVorschau(heute, "2027-01-31");
    const einzugsstelle = { name: "Testkasse", betriebsnummer: "12345678" };
    expect(vorschau.anteile.filter((a) => a.monat >= 10).sort((a, b) => a.monat - b.monat)).toMatchObject([
      { jahr: 2026, monat: 10, herkunft: "gebucht", betrag: 261934, einzugsstelle },
      { jahr: 2026, monat: 11, herkunft: "entwurf", betrag: 261934, einzugsstelle },
      { jahr: 2026, monat: 12, herkunft: "gerechnet", einzugsstelle },
    ]);
  });

  it("zeigt die alte Abgabe mit ihrem Protokoll wieder am Beitragsnachweis der Kasse", async () => {
    const [nachweis] = (await sv.ausfuellliste(2026, 10, heute)).beitragsnachweise;
    expect(nachweis).toMatchObject({ gegenstand: "beitragsnachweis:2026-10:12345678", stand: { abgegeben: true } });
    const [vermerk] = nachweis!.stand.vermerke;
    expect(vermerk).toMatchObject({ protokollDateiname: "Abgabe.pdf" });
    expect((await sv.loadProtokoll(vermerk!.id))?.bytes).toEqual(pdf);
  });

  it("nennt nach dem Wechsel zum Minijob für den früheren C-Monat die Krankenkasse, nicht die Minijob-Zentrale", async () => {
    const januar = await sv.ausfuellliste(2026, 1, heute);
    expect(januar.beitragsnachweise).toMatchObject([{ einzugsstelle: { art: "krankenkasse" }, personen: ["Jan Test"], summe: 178760 }]);
    const fristen = (await sv.svFristen(heute, heute)).map((f) => f.id);
    expect(fristen).not.toContain("svbn-2026-01-98000006");
    expect(fristen).toContain("svbn-2026-02-98000006");
  });

  it("führt den alten Entwurf nach dem Wechsel zum Minijob als veraltet, löscht ihn und rechnet den Minijob ab", async () => {
    const zeile = async () => (await lohn.monatsuebersicht(2026, 2)).zeilen.find((z) => z.employee.id === zumMinijob)!;
    expect((await zeile()).payslips).toMatchObject([{ stufe: "C", lockedAt: null, veraltet: true }]);
    const februar = { year: 2026, month: 2, zahltag: "2026-02-27" };
    // Je Person und Monat gibt es eine Abrechnung, der alte Entwurf steht ihr im Weg
    expect(await lohn.abrechnen("test", februar)).toEqual({ angelegt: 0, fehler: [] });
    await lohn.entwurfLoeschen("test", (await zeile()).payslips[0]!.id);
    expect(await lohn.abrechnen("test", februar)).toEqual({ angelegt: 1, fehler: [] });
    expect((await zeile()).payslips).toMatchObject([{ stufe: "B", lockedAt: null, brutto: 52000 }]);
  });

  it("rechnet einen alten Entwurf neu, schreibt ihn fest und bucht ihn", async () => {
    const person = (await lohn.getEmployee(employeeId))!;
    await lohn.saveEmployee("test", employeeId, { ...person, strasse: "Lindenweg 1", plz: "28195", ort: "Bremen", steuerId: "86095742719", u2Satz: 44 });
    await lohn.entwurfNeuBerechnen("test", { id: entwurf });
    await expect(lohn.festschreiben("test", { id: entwurf }, heute)).rejects.toThrow(/gegen/i);
    await lohn.festschreiben("test", { id: entwurf, gegengeprueft: true }, heute);
    const [november] = (await lohn.monatsuebersicht(2026, 11)).zeilen.find((z) => z.employee.id === employeeId)!.payslips;
    expect(november).toMatchObject({ id: entwurf, stufe: "C", gebucht: true, brutto: 400000 });
    // 7,3 % Kranken-, 1,8 % Pflege-, 9,3 % Renten- und 1,3 % Arbeitslosenversicherung
    expect(november!.svArbeitnehmer).toBe(78800);
  });

  it("storniert eine vor der Sperre festgeschriebene Abrechnung und legt einen neuen Entwurf an", async () => {
    await lohn.stornieren("test", { id: fest, grund: "Gehalt berichtigt" }, heute);
    const { payslips } = (await lohn.monatsuebersicht(2026, 10)).zeilen.find((z) => z.employee.id === employeeId)!;
    expect(payslips.find((p) => p.id === fest)?.storno).toMatchObject({ reason: "Gehalt berichtigt" });
    expect(payslips.filter((p) => !p.storno)).toMatchObject([{ stufe: "C", lockedAt: null, brutto: 400000 }]);
    expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);
  });
});
