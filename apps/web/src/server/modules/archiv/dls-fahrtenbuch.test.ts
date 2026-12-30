import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Fahrtenbuch für die Lohnsteuer-Prüfung mit Postgres: Angaben zum Firmenwagen und die Datei je Jahr. Alle Angaben sind erfunden. */

describe.skipIf(!testDatabaseUrl)("Fahrtenbuch nach der Digitalen LohnSchnittstelle (Postgres)", () => {
  let archiv: typeof import("./dls-fahrtenbuch.ts");
  let buch: typeof import("../fahrtenbuch/index.ts");
  let loescheMitarbeiter: typeof import("../lohn/index.ts").loescheMitarbeiter;
  let sql: postgres.Sql;
  let fahrerId: string;
  const actor = "test-user";
  const HEUTE = "2028-01-20";

  beforeAll(async () => {
    sql = await setupTestDb();
    archiv = await import("./dls-fahrtenbuch.ts");
    buch = await import("../fahrtenbuch/index.ts");
    ({ loescheMitarbeiter } = await import("../lohn/index.ts"));
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_fahrzeugfahrer, openbuch_fahrzeugangaben, trips, vehicles, leased_vehicles, employees, company, seals, audit_log, audit_chain cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, bundesland, steuernummer, versteuerung, kontenrahmen)
      values (1, 'Testfirma GmbH', 'Hauptstr. 1', '12345', 'Musterstadt', 'BE', '30/123/45678', 'soll', 'SKR04')`;
    const [e] = await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt)
      values (7, 'Erika', 'Beispiel', '1990-05-04', 'beschaeftigt', 300000, '2026-01-01') returning id`;
    fahrerId = String(e?.id);
  });

  const zweiter = async () => {
    const [e] = await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt)
      values (8, 'Jonas', 'Muster', '1988-02-01', 'beschaeftigt', 300000, '2027-01-01') returning id`;
    return String(e?.id);
  };
  const wagen = async (assignment: "betrieblich" | "privat" = "betrieblich", licensePlate = "XX-HB 123", leasedVehicleId: string | null = null) =>
    (await buch.createVehicle(actor, { name: "Kombi", licensePlate, assignment, assetId: null, leasedVehicleId })).id;
  const angaben = (vehicleId: string) => ({
    vehicleId,
    fahrer: [{ fahrerId, von: "2026-01-01", bis: null as string | null }],
    fin: "wxx00000000000001",
    fahrzeugart: "",
    kraftstoffcode: "",
    erstzulassung: null,
    besitzAb: null,
    anschaffung: "kauf" as const,
    listenpreis: null,
    akku: "",
    reichweite: null,
    co2: null,
  });
  const fahrt = async (vehicleId: string, tag: string, startKm: number, endKm: number) =>
    (
      await buch.createTrip(
        actor,
        {
          ...{ kind: "betrieblich", vehicleId, startDate: tag, endDate: tag, startKm, endKm },
          ...{ destination: "Beispielstadt", detour: "", purpose: "Workshop", partner: "Kunde A" },
        },
        HEUTE,
      )
    ).id;

  async function dateien(jahr: number): Promise<Record<string, string>> {
    const { strom } = await archiv.dlsFahrtenbuchZip(jahr, new Date("2028-01-20T10:00:00Z"));
    const teile: Uint8Array[] = [];
    for await (const teil of strom) teile.push(teil);
    return Object.fromEntries(Object.entries(unzipSync(Buffer.concat(teile))).map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]));
  }
  const saetze = (csv: string | undefined) => (csv ?? "").trimEnd().split("\r\n").slice(1);

  it("packt die Fahrten des Jahres mit Fahrer, Fahrzeug, Beschreibung und DTD in einen Ordner je Jahr", async () => {
    const id = await wagen();
    await archiv.speichereDlsAngaben(actor, angaben(id));
    await fahrt(id, "2026-12-30", 10_000, 10_050);
    const alt = await fahrt(id, "2027-03-01", 10_050, 10_130);
    await buch.reverseTrip(actor, alt);
    await fahrt(id, "2028-01-10", 10_130, 10_200);

    const zip = await dateien(2027);
    expect(Object.keys(zip)).toEqual([
      "2027/FB_Programminfo.csv",
      "2027/FB_Firmenstammdaten.csv",
      "2027/FB_Fahrerstammdaten.csv",
      "2027/FB_Fahrzeugstammdaten.csv",
      "2027/FB_Bewegungsdaten.csv",
      "2027/FB_Fahrzeugkosten.csv",
      "2027/FB_Tankdaten.csv",
      "2027/gdpdu-01-03-2019.dtd",
      "2027/index.xml",
    ]);
    // Steuernummer im 13-stelligen ELSTER-Format, wie es die Beschreibung für FB_AG_St_Nr verlangt
    expect(saetze(zip["2027/FB_Firmenstammdaten.csv"])).toEqual(["1130012345678;;Testfirma GmbH;Hauptstr. 1;12345;Musterstadt;2027"]);
    expect(saetze(zip["2027/FB_Fahrerstammdaten.csv"])[0]).toContain("7;7;;2027;01.01.2027;Erika;Beispiel;;04.05.1990;");
    expect(saetze(zip["2027/FB_Fahrzeugstammdaten.csv"])[0]).toContain("7;7;WXX00000000000001;XX-HB 123;");
    const fahrten = saetze(zip["2027/FB_Bewegungsdaten.csv"]);
    expect(fahrten).toHaveLength(2);
    for (const zeile of fahrten) expect(zeile).toContain(`;${alt};`);
    expect(fahrten.map((z) => z.split(";")[22])).toEqual(["80,000", "0,000"]);
    const index = zip["2027/index.xml"] ?? "";
    expect(index).toContain("<URL>FB_Bewegungsdaten.csv</URL>");
    expect(index).toContain("<Format>DD.MM.YYYY</Format>");
    expect(index).not.toContain("YYYY-MM-DD");
  });

  it("nimmt nur Wagen mit eingetragenem Fahrer und erst Jahre ab 2027", async () => {
    const mit = await wagen();
    const ohne = await wagen("betrieblich", "XX-HB 124");
    await fahrt(ohne, "2027-03-01", 100, 200);
    await expect(archiv.dlsFahrtenbuchZip(2027, new Date())).rejects.toThrow("bei dem ein Fahrer eingetragen ist");
    await archiv.speichereDlsAngaben(actor, angaben(mit));
    await fahrt(mit, "2027-03-01", 100, 200);
    expect(saetze((await dateien(2027))["2027/FB_Fahrzeugstammdaten.csv"])).toHaveLength(1);
    await expect(archiv.dlsFahrtenbuchZip(2026, new Date())).rejects.toThrow("ab 2027");
  });

  it("speichert die Angaben nur am betrieblichen Fahrzeug, ändert sie beim zweiten Mal und schreibt beides ins Protokoll", async () => {
    await expect(archiv.speichereDlsAngaben(actor, angaben(await wagen("privat", "XX-HB 125")))).rejects.toThrow("betrieblichen Fahrzeug");
    const id = await wagen();
    await archiv.speichereDlsAngaben(actor, angaben(id));
    await archiv.speichereDlsAngaben(actor, { ...angaben(id), kraftstoffcode: "0004" });
    const stand = await archiv.dlsAngaben(id);
    expect(stand.angaben).toMatchObject({ fin: "WXX00000000000001", kraftstoffcode: "0004" });
    expect(stand.fahrer).toMatchObject([{ fahrerId, von: "2026-01-01", bis: null }]);
    expect(stand.mitarbeiter).toMatchObject([{ id: fahrerId, nachname: "Beispiel" }]);
    const protokoll = await sql`select table_name, count(*)::int as n from audit_log where table_name like 'openbuch_fahrzeug%' group by 1 order by 1`;
    // Der Fahrer steht nur einmal darin: Er hat sich nicht geändert
    expect(protokoll).toEqual([
      { table_name: "openbuch_fahrzeugangaben", n: 2 },
      { table_name: "openbuch_fahrzeugfahrer", n: 1 },
    ]);
    await expect(archiv.speichereDlsAngaben(actor, { ...angaben(id), fin: "WXX 1" })).rejects.toThrow("Fahrzeug-Identifizierungsnummer");
  });

  it("führt jede Fahrt bei dem, der an ihrem Tag fährt, und lässt die Datei früherer Jahre nach einem Fahrerwechsel, wie sie ist", async () => {
    const id = await wagen();
    const jonas = await zweiter();
    await archiv.speichereDlsAngaben(actor, angaben(id));
    await fahrt(id, "2027-03-01", 100, 200);
    const alt = await fahrt(id, "2027-12-31", 200, 230);
    await buch.reverseTrip(actor, alt);
    await fahrt(id, "2028-01-10", 230, 300);
    await fahrt(id, "2028-01-15", 300, 420);
    const vorher = await dateien(2027);

    const wechsel = [
      { fahrerId, von: "2026-01-01", bis: "2028-01-14" },
      { fahrerId: jonas, von: "2028-01-15", bis: null },
    ];
    await archiv.speichereDlsAngaben(actor, { ...angaben(id), fahrer: wechsel });
    expect(await dateien(2027)).toEqual(vorher);

    const zip = await dateien(2028);
    const spalten = (datei: string, ...n: number[]) => saetze(zip[`2028/${datei}.csv`]).map((z) => n.map((i) => z.split(";")[i]));
    expect(spalten("FB_Fahrerstammdaten", 0, 5)).toEqual([
      ["7", "Erika"],
      ["8", "Jonas"],
    ]);
    expect(spalten("FB_Fahrzeugstammdaten", 0, 2)).toEqual([
      ["7", "WXX00000000000001"],
      ["8", "WXX00000000000001"],
    ]);
    // Personalnummer und gefahrene Kilometer
    expect(spalten("FB_Bewegungsdaten", 0, 22)).toEqual([
      ["7", "70,000"],
      ["8", "120,000"],
    ]);
  });

  it("führt denselben Fahrer mit zwei Zeiträumen einmal und nennt Fahrten, an deren Tag niemand eingetragen ist", async () => {
    const id = await wagen();
    const fahrer = [
      { fahrerId, von: "2027-07-01", bis: null },
      { fahrerId, von: "2027-01-01", bis: "2027-03-31" },
    ];
    await archiv.speichereDlsAngaben(actor, { ...angaben(id), fahrer });
    await fahrt(id, "2027-02-01", 100, 200);
    await fahrt(id, "2027-05-03", 200, 250);
    await buch.reverseTrip(actor, await fahrt(id, "2027-05-04", 250, 260));
    await fahrt(id, "2027-08-01", 250, 300);
    const zip = await dateien(2027);
    expect(saetze(zip["2027/FB_Fahrzeugstammdaten.csv"])).toHaveLength(1);
    expect(saetze(zip["2027/FB_Bewegungsdaten.csv"])).toHaveLength(2);
    const hinweis = "XX-HB 123: 1 Fahrt steht nicht in der Datei, weil an dem Tag kein Fahrer eingetragen ist, zuerst am 03.05.2027.";
    expect((await archiv.dlsFahrtenbuchZip(2027, new Date())).hinweise).toEqual([hinweis]);
  });

  it("lehnt überlappende Zeiträume ab und behält einen Mitarbeiter, der einen Firmenwagen fährt", async () => {
    const id = await wagen();
    const fahrer = [
      { fahrerId, von: "2027-01-01", bis: null },
      { fahrerId: await zweiter(), von: "2027-06-01", bis: null },
    ];
    await expect(archiv.speichereDlsAngaben(actor, { ...angaben(id), fahrer })).rejects.toThrow("Je Tag gibt es einen Fahrer");
    expect((await archiv.dlsAngaben(id)).angaben).toBeNull();
    await archiv.speichereDlsAngaben(actor, angaben(id));
    await expect(loescheMitarbeiter(actor, fahrerId)).rejects.toThrow("er bleibt erhalten");
  });

  it("schlägt Leasingbeginn und Listenpreis aus dem Leasingfahrzeug vor", async () => {
    const [leasing] = await sql`insert into leased_vehicles (name, list_price, drive, rate, vat, lease_start)
      values ('Kombi', 4250000, 'verbrenner', 100, true, '2026-03-01') returning id`;
    const stand = await archiv.dlsAngaben(await wagen("betrieblich", "XX-HB 123", String(leasing?.id)));
    expect(stand).toMatchObject({ angaben: null, vorschlag: { anschaffung: "leasing", besitzAb: "2026-03-01", listenpreis: 42_500_00 } });
    expect((await archiv.dlsAngaben(await wagen("betrieblich", "XX-HB 124"))).vorschlag).toBeNull();
  });
});
