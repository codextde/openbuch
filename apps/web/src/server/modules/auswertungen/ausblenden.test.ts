import { beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { ausblendenSchema } from "../bank/index.ts";
import { actor, firma, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

/** Umsätze ausblenden und „Buchhaltung ab“. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Umsätze ausblenden (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();
  const sortierung = { feld: "datum", richtung: "ab" } as const;
  const liste = async (filter: "offen" | "ausgeblendet" | "alle") => {
    const { listAccounts, umsatzauswahl } = await import("../bank/index.ts");
    return (await umsatzauswahl(await listAccounts(), filter, "", sortierung)).map((z) => ({ id: z.id, hint: z.hint, grund: z.ausgeblendet }));
  };
  const offenAmKonto = async () => {
    const { listAccounts } = await import("../bank/index.ts");
    return (await listAccounts()).map((a) => a.openCount);
  };
  const hinweise = async () => {
    const { monatsVorpruefung } = await import("./vorpruefung.ts");
    return (await monatsVorpruefung({ year: 2026, month: 10 }, "2026-11-05")).hinweise.filter((i) => i.ausgeblendet).map((i) => i.text);
  };

  beforeEach(() => firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" }));

  it("nimmt mit Grund aus „Offen“, zählt nicht mehr und kommt mit einem Klick zurück", async () => {
    const id = await umsatz(u, -4_999, "2026-10-02", "Telekom");
    const bleibt = await umsatz(u, -1_000, "2026-10-03", "Kiosk");
    expect(await u.bank.blendeAus(actor, { transactionIds: [id], grund: "Doppelt vorhanden" })).toEqual({ erledigt: 1, fehler: [] });
    // Der zweite Klick schreibt nichts
    await u.bank.blendeAus(actor, { transactionIds: [id], grund: "Noch einmal" });
    expect(await liste("offen")).toEqual([{ id: bleibt, hint: "belegFehlt", grund: null }]);
    expect(await liste("ausgeblendet")).toEqual([{ id, hint: "ausgeblendet", grund: "Doppelt vorhanden" }]);
    expect(await offenAmKonto()).toEqual([1]);
    expect(await u.bank.ausgeblendetSumme([u.kontoId])).toEqual({ anzahl: 1, summe: -4_999 });
    expect((await u.bank.transactionDetail(id))?.ausgeblendet).toMatchObject({ grund: "Doppelt vorhanden", am: expect.any(Date) });
    await u.bank.blendeEin(actor, { transactionIds: [id] });
    expect((await liste("offen")).map((z) => z.id)).toEqual([bleibt, id]);
    expect(await u.sql`select ausgeblendet, grund from openbuch_umsatz_ausgeblendet order by lfd`).toEqual([
      { ausgeblendet: true, grund: "Doppelt vorhanden" },
      { ausgeblendet: false, grund: "" },
    ]);
    await expect(u.sql`delete from openbuch_umsatz_ausgeblendet`).rejects.toThrow();
  });

  it("verlangt einen Grund und lässt Zugeordnetes stehen; zugeordnet zählt ein ausgeblendeter Umsatz nicht mehr als ausgeblendet", async () => {
    expect(ausblendenSchema.safeParse({ transactionIds: [crypto.randomUUID()], grund: "  " }).success).toBe(false);
    const id = await umsatz(u, -590, "2026-10-02", "Musterbank");
    await u.bank.blendeAus(actor, { transactionIds: [id], grund: "Später" });
    await u.bank.allocate(actor, { kind: "gebuehren", transactionId: id, amount: -590 });
    expect(await liste("ausgeblendet")).toEqual([]);
    expect(await liste("alle")).toEqual([{ id, hint: "zugeordnet", grund: null }]);
    const { fehler } = await u.bank.blendeAus(actor, { transactionIds: [id], grund: "Nochmal" });
    expect(fehler[0]?.grund).toMatch(/zugeordnet/);
  });

  it("„Buchhaltung ab“ nimmt Älteres aus „Offen“; einzelne Umsätze holt „Wieder einblenden“ zurück", async () => {
    const alt = await umsatz(u, -100, "2026-09-30", "Früher");
    const gewollt = await umsatz(u, -200, "2026-09-29", "Doch hier");
    const neu = await umsatz(u, -300, "2026-10-01", "Neu");
    expect(await u.bank.buchhaltungAb(u.kontoId, "2026-10-01")).toEqual({ ab: null, davor: 2 });
    await u.bank.setzeBuchhaltungAb(actor, { bankAccountId: u.kontoId, ab: "2026-10-01" });
    expect((await liste("offen")).map((z) => z.id)).toEqual([neu]);
    expect(await liste("ausgeblendet")).toEqual([
      { id: alt, hint: "ausgeblendet", grund: "Vor Beginn der Buchhaltung" },
      { id: gewollt, hint: "ausgeblendet", grund: "Vor Beginn der Buchhaltung" },
    ]);
    await u.bank.blendeEin(actor, { transactionIds: [gewollt] });
    expect((await liste("offen")).map((z) => z.id)).toEqual([neu, gewollt]);
    await u.bank.setzeBuchhaltungAb(actor, { bankAccountId: u.kontoId, ab: null });
    expect((await liste("offen")).map((z) => z.id)).toEqual([neu, alt, gewollt]);
  });

  it("der Beginn liegt weder in der Zukunft noch nach der ersten Buchung am Konto", async () => {
    const setze = (ab: string | null) => u.bank.setzeBuchhaltungAb(actor, { bankAccountId: u.kontoId, ab }, "2026-11-05");
    await expect(setze("2026-11-06")).rejects.toThrow("Zukunft");
    const id = await umsatz(u, -590, "2026-10-02", "Musterbank");
    await u.bank.allocate(actor, { kind: "gebuehren", transactionId: id, amount: -590 });
    await expect(setze("2026-10-03")).rejects.toThrow("vom 02.10.2026 gebucht");
    await setze("2026-10-02");
    const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations`;
    await u.bank.reverseAllocation(actor, zuordnung!.id, "2026-10-02");
    await setze("2026-10-03");
  });

  it("die Vorprüfung nennt Ausgeblendetes mit Summe und Grund, auch das vor dem Beginn", async () => {
    const [a, b] = [await umsatz(u, -100, "2026-10-02", "Eins"), await umsatz(u, -250, "2026-10-03", "Zwei")];
    await umsatz(u, -999, "2026-10-01", "Vorher");
    await u.bank.setzeBuchhaltungAb(actor, { bankAccountId: u.kontoId, ab: "2026-10-02" });
    expect(await hinweise()).toEqual([expect.stringMatching(/^1 Bankumsatz ist ausgeblendet .* -9,99\s€: Vor Beginn der Buchhaltung\.$/)]);
    await u.bank.blendeAus(actor, { transactionIds: [a, b], grund: "Doppelt vorhanden" });
    expect(await hinweise()).toEqual([
      expect.stringMatching(/^3 Bankumsätze sind ausgeblendet und nicht gebucht, zusammen -13,49\s€: Doppelt vorhanden \(2\), Vor Beginn der Buchhaltung\.$/),
    ]);
  });
});
