import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

/* Ohne eigene Hersteller-ID: Ausfüllliste und Vermerk der Kapitalertragsteuer-Anmeldung, E-Bilanz als Datei */
describe.skipIf(!testDatabaseUrl)("GmbH ohne Hersteller-ID (Postgres)", () => {
  let sql: postgres.Sql;
  let a: typeof import("../index.ts");
  let erklaerung: typeof import("../../jahreserklaerung/index.ts");
  const actor = "test-user";
  let id: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    a = await import("../index.ts");
    erklaerung = await import("../../jahreserklaerung/index.ts");
    const { saveKapgErklaerungAngaben } = await import("../../koerperschaft/index.ts");
    const { createManualEntry } = await import("../../buchhaltung/manual.ts");
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht GmbH', 'Hafenallee 3', '93047', 'Regensburg', 'rechnung@example.com', '0941 12345', '198/113/10010', 'BY', 'SKR03', 'soll', 'gmbh')
      on conflict (id) do update set name = excluded.name, strasse = excluded.strasse, plz = excluded.plz, ort = excluded.ort,
        steuernummer = excluded.steuernummer, bundesland = excluded.bundesland, rechtsform = excluded.rechtsform`;
    const lines = (vortrag: number) => [
      { account: "1200", debit: 2_500_000 + vortrag, credit: 0 },
      { account: "0800", debit: 0, credit: 2_500_000 },
      ...(vortrag ? [{ account: "0860", debit: 0, credit: vortrag }] : []),
    ];
    await createManualEntry(
      actor,
      { kind: "eroeffnung", date: "2025-01-01", description: "Eröffnungsbilanz", lines: lines(2_500_000) },
      "2026-07-15",
    );
    await saveKapgErklaerungAngaben(actor, 2026, {
      anteilseigner: [{ name: "Erika", strasse: "Weg 1", plzOrt: "93047 Regensburg", idnr: "86095742719", beteiligung: 2_500_000, anteil: 10_000, kirchensteuer: 0 }],
    });
    id = await a.createAusschuettung(actor, { geschaeftsjahr: 2025, beschluss: "2026-06-15", auszahlungstag: "2026-06-30", brutto: 1_000_000 }, "2026-07-15");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("Ausfüllliste mit den Werten der Ausschüttung", async () => {
    const { [id]: portal } = await a.kapestPortal(2026);
    expect(portal?.vermerk).toBeNull();
    const werte = Object.fromEntries(portal!.liste![0]!.felder.map((f) => [f.name, f.wert]));
    expect(werte["Zeile 8: Zeitpunkt der Anmeldung (Zufluss)"]).toBe("30.06.2026");
    expect(werte["Zeile 22: Kapitalertragsteuer"]).toBe("2500,00");
    expect(werte["Zeile 34: Solidaritätszuschlag gesamt"]).toBe("137,50");
  });

  it("Vermerk erledigt die Frist, sperrt Storno und zweiten Vermerk, und lässt sich zurücknehmen", async () => {
    await expect(a.vermerkeKapest(actor, { id, abgegebenAm: "2999-01-01" })).rejects.toThrow("Zukunft");
    await expect(a.vermerkeKapest(actor, { id, abgegebenAm: "2026-06-01" })).rejects.toThrow("vor dem Beschluss");
    await a.vermerkeKapest(actor, { id, abgegebenAm: "2026-07-01" });
    expect(await a.kapestAnmeldungen()).toEqual([{ id, zufluss: "2026-06-30", angemeldet: true }]);
    expect((await a.kapestPortal(2026))[id]?.vermerk).toEqual({ abgegebenAm: "2026-07-01", transferticket: null });
    await expect(a.vermerkeKapest(actor, { id, abgegebenAm: "2026-07-01" })).rejects.toThrow("schon abgegeben");
    await expect(a.reverseAusschuettung(actor, id)).rejects.toThrow("schon angemeldet");
    await a.nimmKapestVermerkZurueck(actor, id);
    expect(await a.kapestAnmeldungen()).toEqual([{ id, zufluss: "2026-06-30", angemeldet: false }]);
  });

  it("E-Bilanz als XBRL ohne ELSTER-Umschlag und als Liste der Konten", async () => {
    const xbrl = await erklaerung.ebilanzDatei(2025, "xbrl", "2026-07-15");
    expect(xbrl.filename).toBe("E-Bilanz-2025-vorlaeufig.xbrl");
    expect(xbrl.inhalt).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<xbrli:xbrl [\s\S]*<\/xbrli:xbrl>\n$/);
    expect(xbrl.inhalt).toContain("Nordlicht GmbH");
    expect(xbrl.inhalt).not.toContain("HerstellerID");
    const csv = await erklaerung.ebilanzDatei(2025, "csv", "2026-07-15");
    expect(csv.inhalt).toContain("1200;Bank;bs.ass.currAss.cashEquiv.bank;50000,00");
    expect(csv.inhalt).toContain("0800;");
  });
});
