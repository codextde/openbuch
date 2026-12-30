import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("CSV-Import Mitarbeiter (Postgres)", () => {
  let csv: typeof import("./csv-import.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const bytes = (text: string) => new TextEncoder().encode(text);

  const DATEI = [
    "Personalnummer;Vorname;Nachname;Geburtsdatum;Straße;PLZ;Ort;Eintritt;Beschäftigungsart;Bruttogehalt;Stundenlohn;Wochenstunden;Steuer-ID;Steuerklasse;SV-Nummer;Krankenkasse",
    ";Omar;Beispiel;03.07.1995;Am Deich 4;28195;Bremen;01.02.2023;;;18,50;40;;1;;techniker krankenkasse",
    "1;Nele;Muster;12.04.1988;Gartenweg 5;28195;Bremen;01.03.2021;;3.450,00;;40;47291830467;III;;Techniker Krankenkasse",
    "7;Mia;Muster;01.01.2001;Gartenweg 5;28195;Bremen;01.05.2025;Minijob;520,00;;10;;;;",
    "8;Paul;Muster;01.01.1990;Gartenweg 5;28195;Bremen;01.05.2025;;2.900,00;;40;;1;;Unbekannte Kasse",
    "9;Rita;Muster;01.01.1990;Gartenweg 5;28195;Bremen;31.02.2025;;2.900,00;;40;;1;;Techniker Krankenkasse",
  ].join("\r\n");

  beforeAll(async () => {
    sql = await setupTestDb();
    csv = await import("./csv-import.ts");
    const { saveKasse, saveKassensatz } = await import("../lohn/index.ts");
    await leeren(sql)`truncate payslips, payroll_runs, employees, company, openbuch_krankenkassen cascade`;
    await sql`insert into company (id, name, versteuerung, kontenrahmen, bundesland, rechtsform) values (1, 'Testfirma', 'ist', 'SKR03', 'HB', 'gmbh')`;
    const kasseId = await saveKasse(actor, { id: null, name: "Techniker Krankenkasse", betriebsnummer: "15027365" });
    await saveKassensatz(actor, {
      kasseId,
      gueltigAb: "2026-01-01",
      zusatzbeitrag: 269,
      u1Tarife: [{ erstattung: 7000, satz: 160 }],
      u1Erstattung: 7000,
      u2: 44,
    });
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("legt Personen mit den Sätzen ihrer Kasse an, nennt Fehler je Zeile und legt beim zweiten Mal niemanden doppelt an", async () => {
    const config = csv.csvImportOptionsSchema.parse({ kind: "mitarbeiter" });
    const vorschau = await csv.previewCsvImport(bytes(DATEI), config);
    expect(vorschau).toMatchObject({ problem: null, counts: { neu: 3, dublette: 0, fehler: 2 } });
    expect(vorschau.rows[3]!.message).toContain("Die Krankenkasse Unbekannte Kasse ist noch nicht");
    expect(vorschau.rows[4]!.message).toContain("Eintritt");

    expect(await csv.runCsvImport(actor, bytes(DATEI), config)).toEqual({ created: 3, duplicates: 0, failed: 2 });
    const personen = await sql`select personalnummer, vorname, art, monatsgehalt, steuerklasse, zusatzbeitrag, u2_satz
      from employees order by personalnummer`;
    expect(personen.map((p) => ({ ...p }))).toMatchObject([
      { personalnummer: 1, vorname: "Nele", art: "beschaeftigt", monatsgehalt: 3450_00, steuerklasse: 3, zusatzbeitrag: 269, u2_satz: 44 },
      { personalnummer: 7, vorname: "Mia", art: "minijob", monatsgehalt: 520_00 },
      // Ohne eigene Nummer die nächste freie; der übliche Monatslohn folgt aus der Arbeitszeit
      { personalnummer: 8, vorname: "Omar", monatsgehalt: 3206_67 },
    ]);
    const [omar] = await sql`select werte ->> 'stundenlohn' as stundenlohn from openbuch_mitarbeiter_versionen v join employees e on e.id = v.employee_id
      where e.personalnummer = 8`;
    expect(omar).toMatchObject({ stundenlohn: "1850" });
    await expect(csv.runCsvImport(actor, bytes(DATEI), config)).rejects.toThrow("Nichts zu übernehmen");
  });
});
