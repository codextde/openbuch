import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";
import { kuerzeKorrektur } from "../test-korrektur.ts";

const ACTOR = "test-user";
const RK = "RK-{JJJJ}-{NNN}";
const HEUTE = "2026-03-10";

describe.skipIf(!testDatabaseUrl)("Eigener Nummernkreis für Stornos und Korrekturen (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let m: typeof import("../index.ts");
  let formats: typeof import("../number-formats.ts");
  let seeds: typeof import("../number-counter-seeds.ts");
  let zaehler: typeof import("../number-counter.ts");
  let fremd: typeof import("../fremdnummer-kreis.ts");
  let withActor: typeof import("../../../db/actor.ts").withActor;
  let kunde: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    [m, formats, seeds, zaehler, fremd, { withActor }] = await Promise.all([
      import("../index.ts"),
      import("../number-formats.ts"),
      import("../number-counter-seeds.ts"),
      import("../number-counter.ts"),
      import("../fremdnummer-kreis.ts"),
      import("../../../db/actor.ts"),
    ]);
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate invoices, invoice_number_counters, contacts, company, openbuch_korrekturnummern, "user" cascade`;
    await sql`insert into "user" (id, name, email, email_verified, role) values (${ACTOR}, 'Test', 'test@example.com', true, 'inhaber')`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, iban) values
      (1, 'Testfirma', 'Weg 1', '20095', 'Hamburg', 'post@example.com', '27/123/45678', 'DE02120300000000202051')`;
    const [row] = await sql`insert into contacts (name, is_customer, strasse, plz, ort, land, email, kundennummer)
      values ('Beispiel AG', true, 'Allee 2', '10115', 'Berlin', 'DE', 'kunde@example.com', 'K-0001') returning id`;
    kunde = row!.id as string;
  });

  const rechnung = async (issueDate = "2026-03-02") => {
    const { id } = await m.createDraft(ACTOR, {
      ...{ contactId: kunde, issueDate, serviceFrom: null, serviceTo: null, paymentTermDays: 14, format: "zugferd", note: "" },
      lines: [{ description: "Beratung", quantity: 1000, unit: "Std.", unitPrice: 10_000, taxRate: 1900 }],
    });
    return m.finalizeInvoice(ACTOR, id, kleinunternehmerStand);
  };
  const storno = async (id: string) => (await m.cancelInvoice(ACTOR, id, HEUTE)).number;
  const eigene = (format: string | null = RK, naechste = 1) => m.speichereKorrekturNummern(ACTOR, { format, naechste }, HEUTE);
  const kreise = async () => Object.fromEntries((await sql`select year, last from invoice_number_counters`).map((r) => [r.year, r.last]));

  it("ab Werk zählen Stornos mit den Rechnungen, eingeschaltet für sich, ausgeschaltet wieder mit ihnen", async () => {
    const [a, b, c] = [await rechnung(), await rechnung(), await rechnung()];
    expect(await storno(a.id)).toBe("2026-004");
    await eigene();
    expect(await storno(b.id)).toBe("RK-2026-001");
    expect((await rechnung()).number).toBe("2026-005");
    await eigene(null);
    expect(await storno(c.id)).toBe("2026-006");
    expect(await kreise()).toEqual({ 2026: 6, "-2026": 1 });
    // Wieder eingeschaltet geht es hinter der letzten weiter
    expect(await m.korrekturNummern(HEUTE)).toMatchObject({ format: null, naechste: 2 });
  });

  it("zählt auch eine Korrektur ohne Rechnung in OpenBuch und deren Storno im eigenen Kreis", async () => {
    await eigene();
    const { id } = await m.freieKorrekturAnlegen(ACTOR, {
      contactId: kunde,
      issueDate: HEUTE,
      serviceFrom: "2025-01-01",
      serviceTo: "2025-12-31",
      priceMode: "netto",
      taxTreatment: "regulaer",
      concerns: null,
      reason: "Jahresbonus 2025",
      reasonPrinted: false,
      lines: [{ description: "Bonus", amount: 10_000, taxRate: 1900 }],
    });
    expect((await m.finalizeInvoice(ACTOR, id, kleinunternehmerStand)).number).toBe("RK-2026-001");
    expect(await storno(id)).toBe("RK-2026-002");
    expect((await rechnung()).number).toBe("2026-001");
  });

  it("nummeriert Rechnung mit Korrektur beim Storno lückenlos im eigenen Kreis, auch beim Zähler je Kunde", async () => {
    await formats.saveNumberFormats(ACTOR, { invoice: "RE-{KUNDENNR}-{JJJJ}-{NNN}", quote: "AN-{JJJJ}-{NNN}", invoicePerCustomer: true });
    await eigene();
    const original = await rechnung();
    expect(original.number).toBe("RE-K-0001-2026-001");
    const entwurf = await m.createCorrection(ACTOR, original.id, HEUTE);
    await kuerzeKorrektur(m, ACTOR, entwurf.id);
    const korrektur = await m.finalizeInvoice(ACTOR, entwurf.id, kleinunternehmerStand);
    expect(korrektur.number).toBe("RK-2026-001");
    await storno(original.id);
    const nummern = await sql`select number, number_contact_id as kreis from invoices where kind <> 'rechnung' order by number`;
    expect(nummern).toEqual(["RK-2026-001", "RK-2026-002", "RK-2026-003"].map((number) => ({ number, kreis: null })));
  });

  it("zwei Stornos zugleich bekommen zwei Nummern hintereinander", async () => {
    await eigene();
    const [a, b] = [await rechnung(), await rechnung()];
    const nummern = await Promise.all([storno(a.id), storno(b.id)]);
    expect(nummern.sort()).toEqual(["RK-2026-001", "RK-2026-002"]);
  });

  it("setzt die nächste Nummer nur vorwärts und lehnt Formate ab, die Rechnungsnummern ergäben", async () => {
    await eigene(RK, 12);
    expect(await storno((await rechnung()).id)).toBe("RK-2026-012");
    await expect(eigene(RK, 5)).rejects.toThrow("Die nächste Nummer muss größer als RK-2026-012 sein.");
    await expect(eigene("{JJJJ}-{NNNN}")).rejects.toThrow("So heißen auch die Rechnungen.");
    await expect(eigene("RK-{NNN}")).rejects.toThrow("Jahr");
    await expect(eigene("RK-{KUNDENNR}-{JJJJ}-{NNN}")).rejects.toThrow("{KUNDENNR}");
    // Umgekehrt darf auch das Format der Rechnungen nicht auf das der Stornos wechseln
    await expect(formats.saveNumberFormats(ACTOR, { invoice: "RK-{JJJJ}-{NNNN}", quote: "AN-{JJJJ}-{NNN}" })).rejects.toThrow("So heißen auch die Rechnungen.");
    expect((await sql`select format from openbuch_korrekturnummern`)[0]!.format).toBe(RK);
  });

  it("eine Rechnung aus einem anderen Programm im Format der Stornos rückt deren Zähler vor", async () => {
    await eigene();
    await withActor(ACTOR, (tx) => fremd.raiseCounterForForeignNumber(tx, "RK-2026-041", HEUTE));
    expect(await kreise()).toEqual({ "-2026": 41 });
    expect(await storno((await rechnung()).id)).toBe("RK-2026-042");
  });

  it("ein Wechsel des Zählers der Rechnungen lässt die Stornos außen vor", async () => {
    await eigene(RK, 50);
    await storno((await rechnung()).id);
    await withActor(ACTOR, (tx) => zaehler.seedCustomerCircles(tx, "rechnung", false));
    await withActor(ACTOR, (tx) => seeds.seedYearlyCounters(tx, "rechnung", false));
    await withActor(ACTOR, (tx) => zaehler.startRunning(tx, "rechnung", null));
    const stand = await sql`select year, last, contact_id is not null as je_kunde from invoice_number_counters order by year, je_kunde`;
    expect(stand).toEqual([
      { year: -2026, last: 50, je_kunde: false },
      { year: 0, last: 1, je_kunde: false },
      { year: 2026, last: 1, je_kunde: false },
      { year: 2026, last: 1, je_kunde: true },
    ]);
  });

  it("schreibt nicht fest, wenn der Kreis zwischen Lesen und Schreiben der Nummer umgestellt wurde", async () => {
    const { pruefeRechnungskreis, rechnungskreis } = await import("./korrektur-nummern.ts");
    const beleg = { kind: "storno" as const, issueDate: HEUTE, contactId: kunde };
    const firma = { invoiceNumberFormat: "{JJJJ}-{NNN}", invoiceCounterPerCustomer: false };
    const kreis = () => withActor(ACTOR, (tx) => rechnungskreis(tx, beleg, firma));
    const pruefen = (k: Awaited<ReturnType<typeof kreis>>) => withActor(ACTOR, (tx) => pruefeRechnungskreis(tx, beleg, k));
    const vorher = await kreis();
    await pruefen(vorher);
    await eigene();
    await expect(pruefen(vorher)).rejects.toThrow("noch einmal festschreiben");
    const eigener = await kreis();
    await pruefen(eigener);
    await eigene(null);
    await expect(pruefen(eigener)).rejects.toThrow("noch einmal festschreiben");
  });
});
