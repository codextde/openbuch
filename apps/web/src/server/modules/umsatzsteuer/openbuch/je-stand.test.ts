import { randomUUID } from "node:crypto";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";
import { ACTOR, firma, kunde } from "../../liquiditaet/test-liquiditaet.ts";

const gerechnet = vi.hoisted(() => [] as string[]);
vi.mock("../umsaetze-nach-leistung.ts", async (original) => {
  const modul = await original<typeof import("../umsaetze-nach-leistung.ts")>();
  const kennzahlenDerVoranmeldung: typeof modul.kennzahlenDerVoranmeldung = (...werte) => {
    gerechnet.push(JSON.stringify(werte[0]));
    return modul.kennzahlenDerVoranmeldung(...werte);
  };
  return { ...modul, kennzahlenDerVoranmeldung };
});

describe.skipIf(!testDatabaseUrl)("Dieselbe Voranmeldung nur einmal rechnen (Postgres)", () => {
  let sql: postgres.Sql;
  let db: typeof import("../../../db/index.ts").db;
  let jeStand: typeof import("./je-stand.ts").jeStand;
  let vat: typeof import("../index.ts");
  let rechnungen: typeof import("../../rechnungen/index.ts");
  let kontakte: typeof import("../../stammdaten/contacts.ts");
  let liquiditaet: typeof import("../../liquiditaet/index.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ db } = await import("../../../db/index.ts"));
    ({ jeStand } = await import("./je-stand.ts"));
    vat = await import("../index.ts");
    rechnungen = await import("../../rechnungen/index.ts");
    kontakte = await import("../../stammdaten/contacts.ts");
    liquiditaet = await import("../../liquiditaet/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await firma(sql, { kontenrahmen: "SKR03", versteuerung: "soll" });
    await sql`insert into vat_frequencies (year, from_month, frequency) values (2025, 1, 'monatlich'), (2026, 1, 'monatlich')`;
    gerechnet.length = 0;
  });

  afterEach(() => vi.restoreAllMocks());

  /** Die Transaktionen zählen für den ganzen Server: Ohne dies rechnete ein Test neu, sobald ein anderer in seiner Datenbank schreibt */
  function niemandSpeichert() {
    const frage = db.execute.bind(db);
    const stand = [{ stand: randomUUID() }];
    vi.spyOn(db, "execute").mockImplementation((q) =>
      new PgDialect().sqlToQuery(q as SQL).sql.includes("pg_current_snapshot") ? (Promise.resolve(stand) as never) : frage(q),
    );
  }

  it("rechnet für die Seite Liquidität jeden Zeitraum höchstens einmal", async () => {
    await sql`update company set erste_voranmeldung = '2025-01'`;
    const { id } = await rechnungen.createDraft(ACTOR, {
      contactId: await kunde(kontakte),
      issueDate: "2025-11-16",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Beratung", quantity: 1000, unit: "Std.", unitPrice: 100_000, taxRate: 1900 }],
    });
    await rechnungen.finalizeInvoice(ACTOR, id, kleinunternehmerStand);
    gerechnet.length = 0;
    niemandSpeichert();
    await liquiditaet.liquiditaetsvorschau("2026-11-20", "13w");
    await liquiditaet.steuerRuecklageBericht("2026-11-20");
    expect(gerechnet.length).toBeGreaterThan(22);
    expect(gerechnet.toSorted()).toEqual([...new Set(gerechnet)].toSorted());
  });

  it("rechnet nach jedem Speichern neu, gleich in welcher Tabelle", async () => {
    const zeitraum = { year: 2026, month: 3 };
    expect((await vat.computeVatFigures(zeitraum)).versteuerung).toBe("soll");
    await sql`update company set versteuerung = 'ist'`;
    expect((await vat.computeVatFigures(zeitraum)).versteuerung).toBe("ist");
  });

  it("gibt nicht weiter, was während des Rechnens veraltet ist", async () => {
    const alt = await jeStand("langsam", async () => {
      await sql`update company set name = 'Testfirma 2'`;
      return "alt";
    });
    expect(alt).toBe("alt");
    expect(await jeStand("langsam", async () => "neu")).toBe("neu");
  });

  it("gibt jedem seine eigene Kopie und merkt sich keinen Fehler", async () => {
    niemandSpeichert();
    const rechne = vi.fn(async () => ({ zeilen: [1] }));
    const [eine, andere] = await Promise.all([jeStand("liste", rechne), jeStand("liste", rechne)]);
    eine.zeilen.push(2);
    expect(andere.zeilen).toEqual([1]);
    expect(await jeStand("liste", rechne)).toEqual({ zeilen: [1] });
    expect(rechne).toHaveBeenCalledTimes(1);
    await expect(jeStand("fehler", () => Promise.reject(new Error("Datenbank weg")))).rejects.toThrow("Datenbank weg");
    expect(await jeStand("fehler", async () => "wieder da")).toBe("wieder da");
  });
});
