import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

/* Wie oft verbundene Konten von selbst abgerufen werden (Postgres). Alle Daten sind erfunden */

const STUNDE = 60 * 60 * 1000;

describe.skipIf(!testDatabaseUrl)("Abruftakt (Postgres)", () => {
  let sql: postgres.Sql;
  let takt: typeof import("./abruftakt.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    takt = await import("./abruftakt.ts");
    await leeren(sql)`truncate abruf_laeufe, openbuch_bankabruf`;
  });
  afterAll(async () => {
    await leeren(sql)`truncate abruf_laeufe, openbuch_bankabruf`;
    await sql?.end();
  });

  /** Spielt den stündlichen Zeitplan zwei Tage durch: Beginnt jeder Abruf etwas anders in der Stunde und dauert er so lange, wie viele sind es? */
  async function abrufe(id: string, minuten = 2): Promise<Date[]> {
    const start = new Date("2026-12-28T00:00:00Z").getTime();
    const gelaufen: Date[] = [];
    // let: wandert mit jedem Abruf weiter
    let lastSyncAt: Date | null = null;
    for (const stunde of Array(48).keys()) {
      const now = new Date(start + stunde * STUNDE + ((stunde * 7) % 11) * 30_000);
      if (!(await takt.abrufplan(now))({ id, lastSyncAt })) continue;
      gelaufen.push(now);
      lastSyncAt = new Date(now.getTime() + minuten * 60_000);
      await sql`insert into abruf_laeufe (anbieter, verbindung_id, verbindung_name, ausloeser, gestartet_am, beendet_am, ergebnis)
        values ('bank', ${id}, 'Testbank', 'zeitplan', ${now.toISOString()}, ${lastSyncAt.toISOString()}, 'ok')`;
    }
    return gelaufen;
  }
  /** Die meisten Abrufe in irgendwelchen 24 Stunden */
  const dichteste = (am: readonly Date[]) => Math.max(...am.map((von) => am.filter((bis) => bis >= von && bis.getTime() - von.getTime() < 24 * STUNDE).length));

  it("ruft ab Werk einmal am Tag ab und auf Wunsch zwei- oder viermal", async () => {
    expect(await abrufe("einmal")).toHaveLength(3);
    await takt.speichereAbruftakt("nutzer-lena", 2);
    expect(await abrufe("zweimal")).toHaveLength(4);
    await takt.speichereAbruftakt("nutzer-lena", 4);
    expect(await takt.ladeAbruftakt()).toBe(4);
    // Auch ein langsamer Abruf schiebt den nächsten nicht hinaus
    for (const viermal of [await abrufe("viermal"), await abrufe("viermal-langsam", 45)]) {
      expect(viermal.length).toBeGreaterThanOrEqual(7);
      expect(viermal.filter((am) => am.getTime() < viermal[0]!.getTime() + 20 * STUNDE)).toHaveLength(4);
      expect(dichteste(viermal)).toBeLessThanOrEqual(4);
    }
    await expect(sql`update openbuch_bankabruf set je_tag = 6`).rejects.toThrow();
  });

  it("hält die Grenze der Bank auch, wenn der Abstand es erlaubte, und zählt Abrufe von Hand dafür nicht mit", async () => {
    await takt.speichereAbruftakt("nutzer-lena", 4);
    const now = new Date("2026-12-29T12:00:00Z");
    const lauf = (vorStunden: number, ausloeser: string) => {
      const am = new Date(now.getTime() - vorStunden * STUNDE).toISOString();
      return sql`insert into abruf_laeufe (anbieter, verbindung_id, verbindung_name, ausloeser, gestartet_am, beendet_am, ergebnis)
        values ('bank', 'verbindung-1', 'Testbank', ${ausloeser}, ${am}, ${am}, 'ok')`;
    };
    for (const vor of [23, 18, 12, 7]) await lauf(vor, "hand");
    const verbindung = { id: "verbindung-1", lastSyncAt: new Date(now.getTime() - 7 * STUNDE) };
    expect((await takt.abrufplan(now))(verbindung)).toBe(true);
    for (const vor of [23, 18, 12, 7]) await lauf(vor, "zeitplan");
    expect((await takt.abrufplan(now))(verbindung)).toBe(false);
    expect((await takt.abrufplan(now))({ ...verbindung, id: "verbindung-2" })).toBe(true);
    expect((await takt.abrufplan(new Date(now.getTime() + STUNDE + 1)))(verbindung)).toBe(true);
  });
});
