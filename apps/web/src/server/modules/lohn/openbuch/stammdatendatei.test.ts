import { stammdatendateiXml, type TestKasse } from "@haben/import/stammdatendatei-testdatei";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import type { EmployeeInput } from "../employees.ts";

/* Sätze der Krankenkassen aus der Stammdatendatei mit Postgres (docs/lohn-krankenkassen.md), mit erfundenen Kassen */

const ANNA: EmployeeInput = {
  vorname: "Anna",
  nachname: "Beispiel",
  geburtsdatum: "1990-04-12",
  steuerklasse: 1,
  art: "beschaeftigt",
  monatsgehalt: 3500_00,
  krankenkasse: "Muster BKK",
  krankenkasseBetriebsnummer: "10000001",
  zusatzbeitrag: 245,
  kinderUnter25: 1,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2026-01-01",
};
const MUSTER: TestKasse = {
  nummer: "10000001",
  name: "Muster BKK",
  zusatz: [
    ["2026-01-01", "2.45"],
    ["2027-01-01", "2.69"],
  ],
  umlagen: [
    [
      "2026-01-01",
      [
        ["70.00", "1.60"],
        ["80.00", "2.40"],
      ],
      "0.44",
    ],
    [
      "2027-01-01",
      [
        ["70.00", "1.50"],
        ["80.00", "2.20"],
      ],
      "0.49",
    ],
  ],
};
const datei = (...kassen: TestKasse[]) => new TextEncoder().encode(stammdatendateiXml(kassen));

describe("Stammdatendatei herunterladen", () => {
  afterEach(() => void vi.unstubAllGlobals());

  /** Antwort ohne Content-Length in Teilen zu 1 MB; `gelesen` zählt, was abgeholt ist */
  function antwort(teile: number) {
    const stand = { gelesen: 0, beendet: false };
    const strom = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          if (stand.gelesen === teile) return c.close();
          stand.gelesen++;
          c.enqueue(new Uint8Array(1024 * 1024));
        },
        cancel() {
          stand.beendet = true;
        },
      },
      { highWaterMark: 0 },
    );
    vi.stubGlobal("fetch", async () => new Response(strom));
    return stand;
  }

  it("bricht beim Lesen ab, sobald mehr als 20 MB kommen, auch wenn der Server keine Länge nennt", async () => {
    const { holeStammdatendatei } = await import("./stammdatendatei.ts");
    const laenge = async () => (await holeStammdatendatei()).length;
    const stand = antwort(30);
    await expect(laenge()).rejects.toThrow("Die Stammdatendatei war nicht erreichbar.");
    expect(stand).toEqual({ gelesen: 21, beendet: true });
    antwort(20);
    expect(await laenge()).toBe(20 * 1024 * 1024);
  }, 60_000);
});

describe.skipIf(!testDatabaseUrl)("Stammdatendatei (Postgres)", () => {
  let lohn: typeof import("../index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("../index.ts");
  }, 600_000);
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_krankenkassen, openbuch_einstellungen, payslip_cancellations, payslips, payroll_runs, employees, journal_lines,
      journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });
  afterAll(async () => {
    await sql.end();
  });

  const uebernimm = async (a: Awaited<ReturnType<typeof lohn.stammdatenAbgleich>>) =>
    lohn.uebernehmeStammdaten(
      actor,
      a.vorschlaege.map(({ kasseId, name, betriebsnummer, saetze }) => ({ kasseId, name, betriebsnummer, saetze: saetze.map((s) => s.neu) })),
    );

  it("erkennt den gewählten U1-Tarif am Satz, übernimmt ihn ins neue Jahr und schlägt danach nichts mehr vor", async () => {
    await lohn.saveEmployee(actor, null, ANNA);
    const a = await lohn.stammdatenAbgleich(datei(MUSTER), "2026-12-31");
    // Aus den Lohndaten kam nur der Satz 1,60 %; seine Erstattung nennt die Datei: 70 %
    expect(a).toMatchObject({ stand: "2026-12-30", fusionen: [], unbekannt: [] });
    expect(a.vorschlaege.map((v) => v.saetze.map((s) => s.neu))).toEqual([
      [
        {
          gueltigAb: "2026-01-01",
          zusatzbeitrag: 245,
          u1Tarife: [
            { erstattung: 7000, satz: 160 },
            { erstattung: 8000, satz: 240 },
          ],
          u1Erstattung: 7000,
          u2: 44,
        },
        {
          gueltigAb: "2027-01-01",
          zusatzbeitrag: 269,
          u1Tarife: [
            { erstattung: 7000, satz: 150 },
            { erstattung: 8000, satz: 220 },
          ],
          u1Erstattung: 7000,
          u2: 49,
        },
      ],
    ]);
    expect(await lohn.kassenFristen("2026-12-31")).toMatchObject([{ datum: "2027-01-15", detail: "Muster BKK", erledigt: false }]);
    await uebernimm(a);
    expect((await lohn.stammdatenAbgleich(datei(MUSTER), "2026-12-31")).vorschlaege).toEqual([]);
    expect(await lohn.kassenFristen("2027-01-02")).toMatchObject([{ erledigt: true }]);
    expect((await lohn.jahreswechsel(2027)).some((p) => p.text.includes("Gelten 2027 noch"))).toBe(false);
    const kassen = await (await import("../krankenkassen.ts")).ladeKassen();
    expect(kassen.saetzeAm("10000001", "2027-01-31")).toEqual({ zusatzbeitrag: 269, u1Satz: 150, u2Satz: 49 });
  });

  it("stellt fest, dass unveränderte Sätze auch im neuen Jahr gelten, und erinnert von April bis November nicht", async () => {
    await lohn.saveEmployee(actor, null, ANNA);
    const gleich: TestKasse = { ...MUSTER, zusatz: [["2026-01-01", "2.45"]], umlagen: [MUSTER.umlagen![0]!, ["2027-01-01", MUSTER.umlagen![0]![1], "0.44"]] };
    const a = await lohn.stammdatenAbgleich(datei(gleich), "2027-01-02");
    expect(a.vorschlaege[0]!.saetze.map((s) => s.neu.gueltigAb)).toEqual(["2027-01-01"]);
    await uebernimm(a);
    expect((await lohn.stammdatenAbgleich(datei(gleich), "2027-01-02")).vorschlaege).toEqual([]);
    expect(await lohn.kassenFristen("2027-04-01")).toEqual([]);
  });

  it("schlägt einen Satz erst ab dem Tag vor, ab dem ihn die Datei nennt", async () => {
    await lohn.saveEmployee(actor, null, ANNA);
    const abJanuar = { ...MUSTER, zusatz: MUSTER.zusatz!.slice(1), umlagen: MUSTER.umlagen!.slice(1) };
    const a = await lohn.stammdatenAbgleich(datei(abJanuar), "2026-12-31");
    expect(a.vorschlaege.map((v) => v.saetze.map((s) => [s.neu.gueltigAb, s.neu.zusatzbeitrag]))).toEqual([[["2027-01-01", 269]]]);
  });

  it("nimmt den allgemeinen Tarif, wenn der gewählte entfällt, für alle Sätze des Jahres", async () => {
    await lohn.saveEmployee(actor, null, ANNA);
    const [kasse] = await lohn.listKassen();
    for (const gueltigAb of ["2026-01-01", "2026-04-01"]) {
      await lohn.saveKassensatz(actor, {
        kasseId: kasse!.id,
        gueltigAb,
        zusatzbeitrag: 245,
        u1Tarife: [{ erstattung: 6500, satz: 190 }],
        u1Erstattung: 6500,
        u2: 44,
      });
    }
    const a = await lohn.stammdatenAbgleich(datei(MUSTER), "2026-05-10");
    expect(a.vorschlaege[0]).toMatchObject({ tarifEntfallen: [2026, 2027] });
    expect(a.vorschlaege[0]!.saetze.map((s) => [s.neu.gueltigAb, s.neu.u1Erstattung])).toEqual([
      ["2026-01-01", 7000],
      ["2026-04-01", 7000],
      ["2027-01-01", 7000],
    ]);
    await uebernimm(a);
    expect((await lohn.listKassen())[0]!.saetze.map((s) => s.u1Erstattung)).toEqual([7000, 7000, 7000]);
  });

  it("vergleicht Kassen mit Umlauten aus der amtlichen Kodierung ISO-8859-1", async () => {
    await lohn.saveEmployee(actor, null, { ...ANNA, krankenkasse: "Müster BKK" });
    const alt: TestKasse = { ...MUSTER, name: "Müster BKK", ende: { bis: "2026-12-31", nachfolger: "10000002" } };
    const xml = stammdatendateiXml([alt, { ...MUSTER, nummer: "10000002", name: "BKK Größe &amp; Süd" }]).replace("UTF-8", "ISO-8859-1");
    const { fusionen, unbekannt } = await lohn.stammdatenAbgleich(Uint8Array.from(Buffer.from(xml, "latin1")), "2026-12-31");
    expect(fusionen).toEqual([{ name: "Müster BKK", bis: "2026-12-31", nachfolger: { name: "BKK Größe & Süd", betriebsnummer: "10000002" } }]);
    expect(unbekannt).toEqual([]);
  });

  it("nennt eine Fusion mit der Nachfolgerin und eine Betriebsnummer, die es nicht gibt", async () => {
    await lohn.saveEmployee(actor, null, ANNA);
    await lohn.saveKasse(actor, { id: null, name: "Vertippt", betriebsnummer: "10000009" });
    const [vertippt] = (await lohn.listKassen()).filter((k) => k.name === "Vertippt");
    await lohn.saveKassensatz(actor, { kasseId: vertippt!.id, gueltigAb: "2026-01-01", zusatzbeitrag: 300, u1Tarife: [], u1Erstattung: null, u2: 40 });
    const neu: TestKasse = { ...MUSTER, nummer: "10000002", name: "Neue BKK" };
    expect(await lohn.stammdatenAbgleich(datei({ ...MUSTER, ende: { bis: "2026-12-31", nachfolger: "10000002" } }, neu), "2026-12-31")).toEqual({
      stand: "2026-12-30",
      vorschlaege: [],
      fusionen: [{ name: "Muster BKK", bis: "2026-12-31", nachfolger: { name: "Neue BKK", betriebsnummer: "10000002" } }],
      unbekannt: [{ name: "Vertippt", betriebsnummer: "10000009" }],
    });
    await expect(lohn.stammdatenAbgleich(new TextEncoder().encode("<x/>"))).rejects.toThrow("keine Stammdatendatei");
  });
});
