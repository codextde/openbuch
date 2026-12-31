import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../test-db.ts";

/* Lohnjournal im Protokoll der Zugriffe (docs/lohn-personalakte.md): Seite, PDF und CSV mit Postgres. Alle Personen sind erfunden. */

vi.mock("@tanstack/react-start", async (o) => ({
  ...(await o<object>()),
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));
vi.mock("@tanstack/react-router", async (o) => ({ ...(await o<object>()), createFileRoute: () => (options: unknown) => ({ options }) }));
vi.mock("../rollen.ts", async (o) => ({ ...(await o<object>()), requireUser: async () => ({ id: "buero", role: "inhaber" }) }));

const PERSON = {
  ...{ vorname: "Max", nachname: "Beispiel", strasse: "Lindenweg 1", plz: "28195", ort: "Bremen", geburtsdatum: "1980-04-12", steuerId: "47291830467" },
  ...{ steuerklasse: 1, art: "beschaeftigt" as const, monatsgehalt: 4000_00, krankenkasse: "Techniker Krankenkasse", krankenkasseBetriebsnummer: "15027365" },
  ...{ zusatzbeitrag: 290, kinderlosenzuschlag: true, u1Satz: 160, u2Satz: 44, eintritt: "2026-01-01", iban: "DE89 3704 0044 0532 0130 00" },
};

describe.skipIf(!testDatabaseUrl)("Lohnjournal im Protokoll der Zugriffe (Postgres)", { timeout: 120_000 }, () => {
  let sql: postgres.Sql;
  let max: string;

  beforeAll(async () => {
    sql = await setupTestDb();
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_personalakte_zugriffe, journal_lines, journal_entries, payslip_cancellations, payslips, payroll_runs, employees,
      company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
    const lohn = await import("../modules/lohn/index.ts");
    max = await lohn.saveEmployee("buero", null, PERSON);
    await lohn.abrechnen("buero", { year: 2026, month: 1, zahltag: "2026-01-28" });
    const [p] = await sql<{ id: string }[]>`select id from payslips`;
    await lohn.festschreiben("buero", { id: p!.id, gegengeprueft: true }, "2026-01-31");
    // Mia hat nur einen Entwurf: Im Journal steht ihr Name, aber kein Lohn
    await lohn.saveEmployee("buero", null, { ...PERSON, vorname: "Mia", steuerId: "57549285017" });
    await lohn.abrechnen("buero", { year: 2026, month: 1, zahltag: "2026-01-28" });
  });

  const zugriffe = async () =>
    (await sql`select employee_id, gegenstand, art, user_id from openbuch_personalakte_zugriffe order by zugriff_at`).map((z) => Object.values(z));
  const seite = async (monat: number | null) => {
    const { getLohnjournal } = await import("./lohn-journal.ts");
    const aufruf = getLohnjournal as unknown as (a: unknown) => Promise<Record<string, unknown>>;
    return aufruf({ data: { jahr: 2026, monat }, context: { user: { id: "buero" } } });
  };
  const datei = async (monat: string, format: string): Promise<Response> => {
    const { Route } = await import("../../routes/api/lohn/journal.$jahr.$monat.$format.ts");
    const { GET } = (Route as unknown as { options: { server: { handlers: { GET: (a: unknown) => Promise<Response> } } } }).options.server.handlers;
    return GET({ request: new Request("http://x/"), params: { jahr: "2026", monat, format } });
  };

  it("hält Seite, PDF und CSV je Person mit Lohn darin fest", async () => {
    expect(await seite(1)).not.toHaveProperty("employeeIds");
    expect((await datei("1", "pdf")).headers.get("content-type")).toBe("application/pdf");
    expect(await (await datei("jahr", "csv")).text()).toContain("4000,00");
    expect(await zugriffe()).toEqual([
      [max, "Lohnjournal Januar 2026", "angesehen", "buero"],
      [max, "Lohnjournal Januar 2026", "heruntergeladen", "buero"],
      [max, "Lohnjournal 2026", "heruntergeladen", "buero"],
    ]);
    const [log] = await sql`select actor from audit_log where table_name = 'openbuch_personalakte_zugriffe' order by id desc limit 1`;
    expect(log!.actor).toBe("buero");
  });

  it("hält auch fest, was ein Zugang nur mit Leserecht ansieht", async () => {
    const { runReadOnly } = await import("../db/actor.ts");
    await runReadOnly(() => seite(null));
    expect(await zugriffe()).toEqual([[max, "Lohnjournal 2026", "angesehen", "buero"]]);
  });

  it("gibt ohne Eintrag im Protokoll nichts heraus", async () => {
    await sql`alter table openbuch_personalakte_zugriffe rename to openbuch_zugriffe_weg`;
    try {
      await expect(seite(1)).rejects.toThrow();
      await expect(datei("1", "csv")).rejects.toThrow();
    } finally {
      await sql`alter table openbuch_zugriffe_weg rename to openbuch_personalakte_zugriffe`;
    }
  });
});
