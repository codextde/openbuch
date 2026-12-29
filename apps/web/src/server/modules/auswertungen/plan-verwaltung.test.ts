import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { PlanEingabe } from "./plan-speicher.ts";

vi.mock("../../today.ts", () => ({ today: () => "2026-12-24" }));

/* Mehrere Pläne je Jahr, einer aktiv; Beträge von Hand, Kopie und Datei. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Pläne verwalten (Postgres)", () => {
  let plan: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const VORGABEN = { verteilung: "saisonal", regler: 0, reglerJeKostenart: {} } as const;
  const jeMonat = (betrag: number) => Array<number>(12).fill(betrag);

  beforeAll(async () => {
    sql = await setupTestDb();
    plan = await import("./index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate business_plan_values, business_plans, company, journal_lines, journal_entries, audit_log, seals cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, rechtsform)
      values (1, 'Hafenwerft', 'Kai 1', '20457', 'Hamburg', 'post@example.com', '198/113/10010', 'HH', 'ist', 'SKR03', 'einzelunternehmen')`;
  });

  const eingabe = (zeilen: PlanEingabe["zeilen"]): PlanEingabe => ({ ...VORGABEN, basis: { von: "2026-01-01", bis: "2026-12-31" }, zeilen });
  const miete = {
    kostenart: "raum",
    herkunft: "position",
    herkunftId: "38760000-0000-4000-8000-000000000009",
    bezeichnung: "4210 Miete",
    basis: null,
    betraege: jeMonat(50_000),
    ausgenommen: null,
  } satisfies PlanEingabe["zeilen"][number];
  const summe = (werte: readonly { betrag: number }[]) => werte.reduce((s, w) => s + w.betrag, 0);

  it("der aktive Plan gilt in BWA und Vorschau, ein weiterer erst, wenn er aktiv gesetzt ist", async () => {
    const erster = await plan.planAnlegen(actor, 2027, eingabe([miete]));
    await expect(plan.planAnlegen(actor, 2027, eingabe([]))).rejects.toThrow("schon einen Plan");
    const { id } = await plan.planKopieren(actor, erster.id, { jahr: 2027, name: "Vorsichtig", veraenderung: 1_000 });
    await expect(plan.planKopieren(actor, erster.id, { jahr: 2027, name: "Vorsichtig", veraenderung: 0 })).rejects.toThrow("Nimm einen anderen Namen");

    expect(await plan.planLaden(2027)).toMatchObject({ id: erster.id, aktiv: true });
    expect((await plan.plaeneImZeitraum("2027-01-01", "2027-12-31")).map((p) => p.id)).toEqual([erster.id]);
    const seite = await plan.planSeite(2027, { ...VORGABEN, plan: id }, true);
    expect(seite.plaene.map((p) => [p.name, p.aktiv])).toEqual([
      ["Plan", true],
      ["Vorsichtig", false],
    ]);
    expect(seite.plan).toMatchObject({ id, vorlage: "Kopie von „Plan“ 2027, Veränderung 10\u00a0%" });
    expect(summe(seite.plan!.werte)).toBe(12 * 55_000);
    // Eine fremde oder gelöschte ID öffnet den aktiven
    expect((await plan.planSeite(2027, { ...VORGABEN, plan: "38760000-0000-4000-8000-0000000000ff" }, true)).plan?.id).toBe(erster.id);

    await expect(plan.planLoeschen(actor, erster.id, erster.version)).rejects.toThrow("zuerst einen anderen Plan");
    await plan.planAktivieren(actor, id, 1);
    expect(await plan.planLaden(2027)).toMatchObject({ id, aktiv: true });
    await expect(plan.planAktivieren(actor, id, 7)).rejects.toThrow("zwischenzeitlich geändert");
    await plan.planLoeschen(actor, erster.id, erster.version);
    expect((await plan.planSeite(2027, VORGABEN, false)).plaene.map((p) => p.name)).toEqual(["Vorsichtig"]);
  }, 60_000);

  it("kopiert ins nächste Jahr und benennt um; nicht in ein Jahr, das sich nicht planen lässt", async () => {
    const { id, version } = await plan.planAnlegen(actor, 2026, eingabe([miete]));
    await expect(plan.planKopieren(actor, id, { jahr: 2030, name: "Plan", veraenderung: 0 })).rejects.toThrow("nächste Wirtschaftsjahr");
    const kopie = await plan.planKopieren(actor, id, { jahr: 2027, name: "Plan", veraenderung: 0 });
    // Der erste Plan eines Jahres ist aktiv
    expect(await plan.planLaden(2027)).toMatchObject({ id: kopie.id, aktiv: true, vorlage: "Kopie von „Plan“ 2026", zeilen: [{ bezeichnung: "4210 Miete" }] });

    await plan.planUmbenennen(actor, id, version, "Alt");
    expect((await plan.planLaden(2026))?.name).toBe("Alt");
    const log = await sql`select action from audit_log where table_name = 'business_plans' and row_id = ${id} order by id`;
    expect(log.map((r) => r.action)).toEqual(["INSERT", "UPDATE"]);
  }, 60_000);

  it("eine Position braucht einen Namen, Datei mit Monaten und Bestandteilen als CSV und PDF", async () => {
    await expect(plan.planAnlegen(actor, 2027, eingabe([{ ...miete, bezeichnung: " " }]))).rejects.toThrow("Bezeichnung");
    const { id } = await plan.planAnlegen(actor, 2027, eingabe([miete]), { vorlage: "Leer begonnen" });
    const csv = await plan.planDatei(id, "csv", "2026-12-24");
    expect(csv).toMatchObject({ format: "csv", filename: "Planung-2027-Plan-Hafenwerft.csv" });
    const text = csv?.format === "csv" ? csv.csv : "";
    expect(text).toContain(`Raumkosten;6000,00;${Array(12).fill("500,00").join(";")}`);
    expect(text).toContain("4210 Miete;Raumkosten;Eigene Positionen;6000,00");
    const pdf = await plan.planDatei(id, "pdf", "2026-12-24");
    expect(pdf?.format === "pdf" && new TextDecoder().decode(pdf.pdf.slice(0, 5))).toBe("%PDF-");
    expect(await plan.planDatei("38760000-0000-4000-8000-0000000000ff", "csv", "2026-12-24")).toBeNull();
  }, 60_000);

  it("schlägt die Veränderung je Kostenart aus zwei Jahren vor und rechnet mit ihr", async () => {
    const { createManualEntry } = await import("../buchhaltung/manual.ts");
    const buchen = async (date: string, betrag: number, account = "4210") =>
      createManualEntry(
        actor,
        {
          date,
          description: "Miete",
          lines: [
            { account, debit: betrag, credit: 0 },
            { account: "1890", debit: 0, credit: betrag },
          ],
        },
        "2026-12-24",
      );
    await buchen("2024-12-10", 10_000);
    for (const monat of ["02", "08"]) {
      await buchen(`2025-${monat}-10`, 100_000);
      await buchen(`2026-${monat}-10`, 110_000);
    }
    const { vorschlag } = await plan.planSeite(2027, VORGABEN, true);
    expect(vorschlag?.veraenderung).toEqual([{ kostenart: "raum", zuletzt: 220_000, davor: 210_000, rate: 480 }]);
    const mitRate = await plan.planSeite(2027, { ...VORGABEN, reglerJeKostenart: { raum: 1_000 } }, true);
    expect(mitRate.vorschlag!.zeilen.map((z) => z.betraege.reduce<number>((s, b) => s + b!, 0))).toEqual([242_000]);
  }, 60_000);
});
