import { beforeEach, describe, expect, it } from "vitest";
import { actor, firma, rechnung, umgebung, umsatz } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { testDatabaseUrl } from "../../test-db.ts";
import { automatischZuordnen } from "./auto-zuordnung.ts";
import { regelAngebot } from "./regel-vorgabe.ts";
import { eigeneRegeln, listRegeln, loescheRegel, type RegelInput, regelSchema, regelTreffer, speichereRegel } from "./eigene-regeln.ts";
import { umsatzMit } from "../auswertungen/test-umsatz.ts";
import { lehneVorschlagAb } from "./vorschlag-ablehnen.ts";

/** Eigene Regeln und abgelehnte Vorschläge im Bankabgleich. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Eigene Regeln und abgelehnte Vorschläge (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();
  const regel = (mehr: Partial<RegelInput>) =>
    speichereRegel(
      actor,
      regelSchema.parse({ name: "Telefon", richtung: "ausgang", gegenpartei: "Telekom", art: "kategorie", kategorie: "telefon", steuersatz: 0, ...mehr }),
    );
  const liste = async (id: string) => {
    const { umsatzauswahl } = await import("./umsatzauswahl.ts");
    const { listAccounts } = await import("./accounts.ts");
    return (await umsatzauswahl(await listAccounts(), "alle", "", { feld: "datum", richtung: "ab" })).find((z) => z.id === id)!;
  };
  const zuordnungen = () => u.sql<{ kind: string; category: string | null; amount: number }[]>`select kind, category, amount::int as amount from allocations`;

  beforeEach(() => firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" }));

  it("schlägt in Liste und Detail dasselbe vor und bucht es mit „Bestätigen“ samt Kostenstelle", async () => {
    const [stelle] = await u.sql<
      { id: string }[]
    >`insert into cost_centers (dimension, code, name, created_by) values ('kost1', 'R10', 'Regelbüro', 'test') returning id`;
    await regel({ kost1Id: stelle!.id });
    const id = await umsatz(u, -4_999, "2026-10-01", "Telekom Deutschland GmbH");
    expect(await liste(id)).toMatchObject({ hint: "vorschlag", bestaetigung: { text: expect.stringContaining("Telefon") } });
    expect((await u.bank.transactionDetail(id))?.direct).toMatchObject({ kind: "kategorie", reasons: ["Regel „Telefon“"] });
    expect(await automatischZuordnen()).toEqual({ gebucht: 0, fehler: [] });
    const { bestaetigeVorschlaege } = await import("./bestaetigen.ts");
    await bestaetigeVorschlaege(actor, [id]);
    expect(await zuordnungen()).toEqual([{ kind: "kategorie", category: "telefon", amount: -4_999 }]);
    expect(await u.sql`select distinct kost1 from journal_lines where kost1 is not null`).toEqual([{ kost1: "R10" }]);
  });

  it("bucht mit „Automatisch buchen“ ohne Klick, aber nicht noch einmal nach dem Aufheben", async () => {
    await regel({ automatisch: true, art: "gebuehren", kategorie: null, steuersatz: null, gegenpartei: "", zweck: "Kontoführung", name: "Bank" });
    const id = await umsatzMit(u, { betrag: -590, zweck: "Kontoführung 09/2026" });
    const fremd = await umsatz(u, -590, "2026-10-01", "Kiosk");
    expect(await automatischZuordnen()).toEqual({ gebucht: 1, fehler: [] });
    expect(await zuordnungen()).toEqual([{ kind: "gebuehren", category: null, amount: -590 }]);
    expect(await liste(id)).toMatchObject({ automatisch: true, open: 0 });
    expect((await liste(fremd)).open).toBe(-590);
    const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations`;
    await u.bank.reverseAllocation(actor, zuordnung!.id, "2026-10-01");
    expect((await automatischZuordnen()).gebucht).toBe(0);
  });

  it("was eine Regel bucht, lehrt nichts und zählt nicht für das Angebot einer neuen Regel (#4497)", async () => {
    const id = await regel({ automatisch: true });
    const [erster] = [
      await umsatz(u, -500, "2026-09-01", "Telekom"),
      await umsatz(u, -500, "2026-09-02", "Telekom"),
      await umsatz(u, -500, "2026-09-03", "Telekom"),
    ];
    expect((await automatischZuordnen()).gebucht).toBe(3);
    expect(await u.sql`select distinct from_rule from allocations`).toEqual([{ from_rule: true }]);
    await loescheRegel(actor, id);
    expect((await liste(await umsatz(u, -500, "2026-10-01", "Telekom"))).hint).toBe("belegFehlt");
    expect(await regelAngebot((await u.bank.transactionDetail(erster))!)).toBeNull();
  });

  it("mit archivierter Kostenstelle schlägt sie nichts vor, statt ohne sie zu buchen (#4522)", async () => {
    const [stelle] = await u.sql<
      { id: string }[]
    >`insert into cost_centers (dimension, code, name, created_by) values ('kost1', 'R11', 'Altes Büro', 'test') returning id`;
    await regel({ kost1Id: stelle!.id, automatisch: true });
    const id = await umsatz(u, -500, "2026-10-01", "Telekom");
    expect((await liste(id)).hint).toBe("vorschlag");
    await u.sql`update cost_centers set archived_at = now()`;
    expect((await liste(id)).hint).toBe("belegFehlt");
    expect((await automatischZuordnen()).gebucht).toBe(0);
  });

  it("lässt liegen, was schon offen stand, als die Regel gespeichert wurde", async () => {
    const alt = await umsatz(u, -1_000, "2026-09-01", "Telekom");
    const id = await regel({ automatisch: true });
    expect((await automatischZuordnen()).gebucht).toBe(0);
    expect((await liste(alt)).bestaetigung?.text).toContain("Telefon");
    await umsatz(u, -2_000, "2026-10-01", "Telekom");
    expect((await automatischZuordnen()).gebucht).toBe(1);
    // Weiter gefasst gilt sie wieder nur für das, was danach kommt
    const kiosk = await umsatz(u, -300, "2026-10-02", "Kiosk");
    await regel({ id, automatisch: true, gegenpartei: "Telekom, Kiosk" });
    expect((await automatischZuordnen()).gebucht).toBe(0);
    expect((await liste(kiosk)).open).toBe(-300);
  });

  it("bucht nicht ohne Klick in ein abgeschlossenes Jahr", async () => {
    await regel({ automatisch: true });
    await umsatz(u, -1_000, "2025-03-01", "Telekom");
    await u.sql`insert into year_closings (year) values (2025)`;
    const { gebucht, fehler } = await automatischZuordnen();
    expect(gebucht).toBe(0);
    expect(fehler[0]).toMatch(/Zeitraum ist schon gemeldet/);
  });

  it("eine passende Rechnung geht vor", async () => {
    const r = await rechnung(u, [{ netto: 10_000, satz: 1900 }]);
    await regel({ name: "Kunde", richtung: "eingang", gegenpartei: "Nordwerk", kategorie: "erloese", steuersatz: 1900, automatisch: true });
    const id = await umsatz(u, 11_900);
    expect((await liste(id)).suggestion).toMatchObject({ type: "invoice", number: r.number });
    expect((await automatischZuordnen()).gebucht).toBe(0);
  });

  it("die engere Regel gilt, eine abgeschaltete nicht; ein archiviertes Konto fällt nicht auf ein anderes zurück", async () => {
    await regel({ name: "Allgemein" });
    const eng = await regel({ name: "Internet", zweck: "DSL", kategorie: "internet" });
    const umsatzDaten = { bankAccountId: u.kontoId, amount: -100, counterpartyName: "Telekom", purpose: "DSL", bookingDate: "2026-10-01" };
    const konto = { purpose: "geschaeft" as const };
    expect((await eigeneRegeln())(umsatzDaten, konto)?.reasons).toEqual(["Regel „Internet“"]);
    const [gespeichert] = (await listRegeln()).filter((r) => r.id === eng);
    await speichereRegel(actor, regelSchema.parse({ ...gespeichert, aktiv: false }));
    expect((await eigeneRegeln())(umsatzDaten, konto)?.reasons).toEqual(["Regel „Allgemein“"]);
    await loescheRegel(actor, eng);
    expect(await listRegeln()).toHaveLength(1);
  });

  it("nimmt nur, was sich so buchen lässt", async () => {
    await expect(regel({ kategorie: "erloese", steuersatz: 1900 })).rejects.toThrow(/passt nicht zur Richtung/);
    await expect(regel({ kategorie: "software", steuersatz: 1900 })).rejects.toThrow(/keine Vorsteuer/);
    await expect(regel({ richtung: "eingang", kategorie: "steuerfrei" })).rejects.toThrow(/geht nicht als Regel/);
    expect(regelSchema.safeParse({ name: "x", richtung: "ausgang", gegenpartei: " , ", art: "gebuehren" }).success).toBe(false);
  });

  it("zeigt vor dem Speichern, welche offenen Umsätze die Regel träfe", async () => {
    const id = await umsatz(u, -4_999, "2026-10-01", "Telekom Deutschland GmbH");
    await umsatz(u, -100, "2026-10-01", "Kiosk");
    const treffer = await regelTreffer({ richtung: "ausgang", gegenpartei: "Telekom", zweck: "", betragVon: null, betragBis: null, bankAccountId: null });
    expect(treffer).toMatchObject({ anzahl: 1, neueste: [{ id }] });
  });

  it("ein abgelehnter Posten kommt für diesen Umsatz nicht wieder, für andere schon", async () => {
    const r = await rechnung(u, [{ netto: 10_000, satz: 1900 }]);
    const [a, b] = [await umsatz(u, 11_900), await umsatz(u, 11_900, "2026-10-02")];
    expect((await liste(a)).suggestion).not.toBeNull();
    await lehneVorschlagAb(actor, { art: "posten", transactionId: a, ziel: r.id });
    await lehneVorschlagAb(actor, { art: "posten", transactionId: a, ziel: r.id });
    expect((await liste(a)).suggestion).toBeNull();
    expect((await liste(b)).suggestion).toMatchObject({ number: r.number });
    const detail = await u.bank.transactionDetail(a);
    expect(detail?.suggestions).toEqual([]);
    // Von Hand bleibt sie wählbar
    expect(detail?.candidates.map((c) => c.id)).toContain(r.id);
  });

  it("zweimal dieselbe Buchungsart abgelehnt: Gelerntes kommt bei dieser Gegenpartei nicht mehr", async () => {
    const buche = async (id: string) =>
      u.bank.allocate(actor, { kind: "kategorie", transactionId: id, amount: -500, kategorie: { kategorie: "buero", steuersatz: 0 } });
    for (const tag of ["2026-09-01", "2026-09-02", "2026-09-03"]) await buche(await umsatz(u, -500, tag, "Schreibwaren Beispiel"));
    const [a, b, c] = [
      await umsatz(u, -500, "2026-10-01", "Schreibwaren Beispiel"),
      await umsatz(u, -500, "2026-10-02", "Schreibwaren Beispiel"),
      await umsatz(u, -500, "2026-10-03", "Schreibwaren Beispiel"),
    ];
    expect((await liste(a)).hint).toBe("vorschlag");
    await lehneVorschlagAb(actor, { art: "buchung", transactionId: a, ziel: "kategorie:buero:0" });
    expect((await liste(a)).hint).toBe("belegFehlt");
    expect((await liste(c)).hint).toBe("vorschlag");
    await lehneVorschlagAb(actor, { art: "buchung", transactionId: b, ziel: "kategorie:buero:0" });
    expect((await liste(c)).hint).toBe("belegFehlt");
    expect((await u.bank.transactionDetail(c))?.direct).toBeNull();
  });
});
