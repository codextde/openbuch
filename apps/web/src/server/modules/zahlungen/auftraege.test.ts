import { type FintsTestbank, startFintsTestbank } from "@haben/import/fints-testbank";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import type { Dauerauftragsliste, Zahlungsschritt } from "./index.ts";

const PRODUKT = "HABENTESTPRODUKT01";
const ACTOR = "test-user";
const KOLLEGIN = "kollegin";
const GIRO = "DE02120300000000202051";
const ANNA = "DE23750500000000123456";
const BERTA = "DE34200505501234567890";
const CARL = "DE12370502990012345678";
const PUSH = 921;
const CHIPTAN = 912;
const MINUTE = 60_000;

type Antwort = Zahlungsschritt | Dauerauftragsliste;

describe.skipIf(!testDatabaseUrl)("Überweisungen an die Bank senden (Postgres, nachgebaute Bank)", () => {
  let z: typeof import("./index.ts");
  let bankmodul: typeof import("../bank/index.ts");
  let sql: postgres.Sql;
  let bank: FintsTestbank;
  let konto: string;
  let heute: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    process.env.FINTS_PRODUKT_ID = PRODUKT;
    const inhaber = (id: string) => sql`insert into "user" (id, name, email, role) values (${id}, ${id}, ${`${id}@example.de`}, 'inhaber')`;
    await inhaber(ACTOR);
    // Einen weiteren Inhaber lässt die Datenbank nur über eine angenommene Einladung zu
    await sql`insert into invitations (token_hash, role, label, created_by, expires_at, accepted_at, accepted_email)
      values ('kollegin', 'inhaber', 'Einladung', ${ACTOR}, now() + interval '1 day', now(), ${`${KOLLEGIN}@example.de`})`;
    await inhaber(KOLLEGIN);
    await sql`insert into company (id, name, strasse, plz, ort, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', '198/113/10010', 'BY', 'ist', 'SKR03')`;
    heute = (await import("../../today.ts")).today();
    bank = await startFintsTestbank({
      produktId: PRODUKT,
      bankname: "Testbank",
      konten: [{ iban: GIRO, nummer: "0000202051", name: "Girokonto" }],
      umsaetze: { [GIRO]: [{ tag: heute, betrag: "100,00", name: "Muster GmbH", zweck: "Anzahlung", ref: "G1" }] },
      zahlungen: {
        auftraege: ["HKCCS", "HKCSE", "HKIPZ", "HKCCM", "HKCDE", "HKCDL", "HKCDB"],
        abgleich: { [BERTA]: { code: "RVMC", name: "Berta Handels GmbH" }, [CARL]: { code: "RVNM" } },
        dauerauftraege: { [GIRO]: [] },
      },
    });
    z = await import("./index.ts");
    bankmodul = await import("../bank/index.ts");
    const wahl = await bankmodul.fintsVerbinden(ACTOR, { blz: "12030000", url: bank.url, benutzer: "max", pin: "12345", pinSpeichern: true }, heute);
    if (wahl.art !== "verfahren") throw new Error(wahl.art);
    const konten = await bankmodul.fintsFortsetzen(ACTOR, wahl.vorgang, { verfahren: PUSH });
    if (konten.art === "konten") await bankmodul.fintsFortsetzen(ACTOR, konten.vorgang, { konten: [GIRO] });
    konto = (await sql`select id from bank_accounts`)[0]!.id;
  });

  afterAll(async () => {
    await bank?.schliessen();
    await sql?.end();
  });

  beforeEach(async () => {
    bank.zustand.zahlungen.ausgefuehrt.length = 0;
    await sql`update fints_connections set tan_method = ${PUSH}, status = 'aktiv', last_error = null`;
    await sql`delete from openbuch_ueberweisungen where status = 'vorbereitet'`;
    await z.sendeneinstellungSpeichern(ACTOR, { aktiv: true, selbstBetrieben: true, zweitePersonAb: null });
  });

  const vorbereiten = async (empfaenger: string, iban: string, betrag = 11_900) => {
    await z.freieUeberweisungSpeichern(ACTOR, z.freieUeberweisungSchema.parse({ id: null, empfaenger, iban, betrag, zweck: "Rechnung 17", faellig: null }));
    return (await z.vorbereiteteZahlungen()).find((x) => x.empfaenger === empfaenger && x.betrag === betrag)!.key;
  };
  const eingabe = (keys: string[], teil: object = {}) =>
    z.auftragSchema.parse({ bankAccountId: konto, executionDate: heute, items: keys.map((key) => ({ key })), schluessel: crypto.randomUUID(), ...teil });
  const anlegen = async (empfaenger: string, iban: string, teil: object = {}) =>
    (await z.auftraegeAnlegen(ACTOR, eingabe([await vorbereiten(empfaenger, iban)], teil)))[0]!;
  /** Setzt fort; die Freigabe in der App der Bank gilt dort nur einmal */
  const weiter = (schritt: Antwort, antwort: object = {}, { wer = ACTOR, frei = true } = {}) => {
    bank.zustand.freigegeben = frei;
    if (!("vorgang" in schritt)) throw new Error(JSON.stringify(schritt));
    return bankmodul.fintsFortsetzen<Zahlungsschritt>(wer, schritt.vorgang, antwort);
  };
  /** Gebuchter Beleg über 119,00 €, der Lieferant hat eine IBAN */
  const gebuchterBeleg = async (): Promise<string> => {
    const { createContact } = await import("../stammdaten/contacts.ts");
    const documents = await import("../belege/documents.ts");
    const leer = { kundennummer: "", strasse: "", plz: "", ort: "", land: "DE", email: "", ustId: "", leitwegId: "", defaultFormat: null };
    const kontakt = await createContact(ACTOR, { ...leer, name: "Druckerei Lohse", iban: ANNA, isCustomer: false, isSupplier: true });
    const { id } = await documents.uploadDocument(ACTOR, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]), filename: "beleg.jpg" });
    await documents.updateDocument(
      ACTOR,
      id,
      mitKontierung({
        supplierName: "Druckerei Lohse",
        supplierUstId: "",
        supplierContactId: kontakt.id,
        invoiceNumber: "DL-17",
        documentDate: "2026-09-10",
        dueDate: "2026-09-24",
        category: "buero",
        payment: "bank",
        note: "",
        currency: "EUR",
        exchangeRate: null,
        amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
      }),
    );
    await documents.bookDocument(ACTOR, id);
    return id;
  };
  const stand = async (id: string) => (await z.auftragszeilen({ ids: [id] }))[0]!;
  const offen = async (empfaenger: string) => (await z.vorbereiteteZahlungen()).filter((x) => x.empfaenger === empfaenger).length;
  const ausgefuehrt = () => bank.zustand.zahlungen.ausgefuehrt;

  it("ist aus, bis der Inhaber es einschaltet und den eigenen Betrieb bestätigt", async () => {
    expect(z.sendeneinstellungSchema.safeParse({ aktiv: true, zweitePersonAb: null }).success).toBe(false);
    await sql`delete from openbuch_zahlungsverkehr`;
    expect(await z.sendeneinstellung()).toEqual({ aktiv: false, zweitePersonAb: null });
    const key = await vorbereiten("Anna Meier", ANNA);
    await expect(z.auftraegeAnlegen(ACTOR, eingabe([key]))).rejects.toThrow("ausgeschaltet");
    await z.sendeneinstellungSpeichern(ACTOR, { aktiv: true, selbstBetrieben: true, zweitePersonAb: null });
    const [id] = await z.auftraegeAnlegen(ACTOR, eingabe([key]));
    await sql`delete from openbuch_zahlungsverkehr`;
    await expect(z.auftragSenden(ACTOR, id!)).rejects.toThrow("ausgeschaltet");
    expect(ausgefuehrt()).toEqual([]);
  });

  it("sendet einen Auftrag nach der Freigabe genau einmal, auch bei doppeltem Klick", async () => {
    const werte = eingabe([await vorbereiten("Anna Meier", ANNA)]);
    const [a, b] = await Promise.all([z.auftraegeAnlegen(ACTOR, werte), z.auftraegeAnlegen(ACTOR, werte)]);
    const id = a[0]!;
    expect(b).toEqual(a);
    expect(await z.auftraegeAnlegen(ACTOR, werte)).toEqual([id]);
    expect(await sql`select 1 from openbuch_zahlungsauftraege where schluessel = ${werte.schluessel}`).toHaveLength(1);
    expect(await offen("Anna Meier")).toBe(0);

    const klicks = await Promise.allSettled([z.auftragSenden(ACTOR, id), z.auftragSenden(ACTOR, id)]);
    const [schritt, ...rest] = klicks.flatMap((k) => (k.status === "fulfilled" ? [k.value] : []));
    expect(rest.filter((r) => r.art === "tan")).toEqual([]);
    if (schritt?.art !== "tan") throw new Error(JSON.stringify(klicks));
    expect(schritt.entkoppelt).toBe(true);
    expect(ausgefuehrt()).toEqual([]);
    const wartet = await weiter(schritt, {}, { frei: false });
    expect(wartet).toMatchObject({ art: "tan", hinweis: expect.stringContaining("Noch nicht freigegeben") });
    expect(await weiter(wartet)).toMatchObject({ art: "fertig", stand: "angenommen" });

    expect(ausgefuehrt()).toMatchObject([{ segment: "HKCCS", iban: GIRO, zahlungen: [{ iban: ANNA, betrag: "119.00", name: "Anna Meier" }] }]);
    await expect(z.auftragSenden(ACTOR, id)).rejects.toThrow("schon gesendet");
    // Auch an der Anwendung vorbei geht nichts noch einmal hinaus
    const nochmal = (nr: number) =>
      sql`insert into openbuch_zahlungsauftrag_schritte (auftrag_id, nr, stand, nachricht, created_by) values (${id}, ${nr}, 'gesendet', 'auftrag', 'x')`;
    await expect(nochmal(7)).rejects.toThrow("Zahlungsauftrag");
    await expect(sql`update openbuch_zahlungsauftrag_schritte set stand = 'vorbereitet' where auftrag_id = ${id}`).rejects.toThrow();
    expect(ausgefuehrt()).toHaveLength(1);
  });

  it("gibt die Datei eines gesendeten Auftrags nicht zum Hochladen heraus", async () => {
    const id = await anlegen("Anna Meier", ANNA);
    const [{ transfer_id: datei }] = (await sql`select transfer_id from openbuch_zahlungsauftraege where id = ${id}`) as unknown as [{ transfer_id: string }];
    expect(await bankmodul.sepaTransferFile(datei)).toMatchObject({ gesendet: true });
    expect((await bankmodul.listSepaTransfers()).some((t) => t.id === datei)).toBe(false);
    const posten = (await z.erzeugteUeberweisungen(z.erzeugtFilterSchema.parse({}))).find((p) => p.transferId === datei)!;
    expect(posten.auftrag).toBe("vorbereitet");
    await expect(z.ausfuehrungVermerken(ACTOR, { endToEndId: posten.endToEndId, nichtAusgefuehrt: true })).rejects.toThrow();
  });

  it("ein Auftrag ohne Antwort ist unklar, bleibt gesperrt und geht nie von selbst noch einmal hinaus", async () => {
    const id = await anlegen("Anna Meier", ANNA);
    bank.zustand.zahlungen.naechsteAntwortVerlieren = "auftrag";
    expect(await z.auftragSenden(ACTOR, id)).toMatchObject({ art: "fertig", stand: "unklar" });
    expect(ausgefuehrt()).toHaveLength(1);
    expect(await stand(id)).toMatchObject({ stand: "unklar" });
    await expect(z.auftragSenden(ACTOR, id)).rejects.toThrow("schon gesendet");
    await expect(z.auftragAbbrechen(ACTOR, { id })).rejects.toThrow();
    expect(await z.liegengebliebeneAuftraege(new Date(Date.now() + 60 * MINUTE))).toBe(0);
    expect(await offen("Anna Meier")).toBe(0);

    const klaeren = (ausgefuehrt: boolean, now: Date) => z.auftragKlaeren(ACTOR, { id, ausgefuehrt }, now);
    await expect(klaeren(false, new Date())).rejects.toThrow("15 Minuten");
    const spaeter = new Date(Date.now() + 20 * MINUTE);
    await expect(klaeren(false, spaeter)).rejects.toThrow("Rufe zuerst die Umsätze");
    await sql`update fints_connections set last_sync_at = ${new Date(Date.now() + 18 * MINUTE).toISOString()}, last_error = 'Wartung'`;
    await expect(klaeren(false, spaeter)).rejects.toThrow("Rufe zuerst die Umsätze");
    await sql`update fints_connections set last_error = null`;
    // Steht die Abbuchung im Auszug, ist „nicht ausgeführt“ falsch
    const { endToEndId } = ausgefuehrt()[0]!.zahlungen[0]!;
    await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, purpose, end_to_end_id, dedup_hash)
      values (${konto}, (select id from bank_imports limit 1), ${heute}, -11900, 'Anna Meier', 'Rechnung 17', ${endToEndId}, ${endToEndId})`;
    await expect(klaeren(false, spaeter)).rejects.toThrow("steht im Kontoauszug");
    expect(await stand(id)).toMatchObject({ imKontoauszug: true });
    await klaeren(true, spaeter);
    expect(await stand(id)).toMatchObject({ stand: "ausgefuehrt" });
    expect(await offen("Anna Meier")).toBe(0);
    expect(ausgefuehrt()).toHaveLength(1);
  });

  it("auch eine Freigabe ohne Antwort ist unklar; nach Wartezeit und Abruf lässt sich „nicht ausgeführt“ sagen", async () => {
    const id = await anlegen("Anna Meier", ANNA);
    const schritt = await z.auftragSenden(ACTOR, id);
    bank.zustand.zahlungen.naechsteAntwortVerlieren = "freigabe";
    expect(await weiter(schritt)).toMatchObject({ art: "fertig", stand: "unklar" });
    await sql`update fints_connections set last_sync_at = ${new Date(Date.now() + 18 * MINUTE).toISOString()}`;
    await z.auftragKlaeren(ACTOR, { id, ausgefuehrt: false }, new Date(Date.now() + 20 * MINUTE));
    expect(await stand(id)).toMatchObject({ stand: "nicht_ausgefuehrt" });
    expect(await offen("Anna Meier")).toBe(1);
  });

  it("ein Beleg geht nicht zweimal an die Bank, auch nicht mit „trotzdem“ oder als Datei, solange der Auftrag gilt", async () => {
    const id = await gebuchterBeleg();
    let aktuell = id; // let: Neu erfasst tritt ein anderer Beleg an seine Stelle
    const zeile = async () => (await z.vorbereiteteZahlungen()).find((x) => x.beleg?.documentId === aktuell)!;
    const [auftrag] = await z.auftraegeAnlegen(ACTOR, eingabe([(await zeile()).key]));
    const nochEinmal = async () => {
      const { key } = await zeile();
      expect((await zeile()).problem).toContain("schon einen Auftrag an die Bank");
      await expect(z.auftraegeAnlegen(ACTOR, eingabe([key], { trotzdem: true }))).rejects.toThrow("schon einen Auftrag an die Bank");
      await expect(z.ueberweisungsdateiErzeugen(ACTOR, z.auswahlSchema.parse(eingabe([key], { trotzdem: true })))).rejects.toThrow(
        "schon einen Auftrag an die Bank",
      );
    };
    await nochEinmal();
    bank.zustand.zahlungen.naechsteAntwortVerlieren = "auftrag";
    expect(await z.auftragSenden(ACTOR, auftrag!)).toMatchObject({ art: "fertig", stand: "unklar" });
    await nochEinmal();
    await z.auftragKlaeren(ACTOR, { id: auftrag!, ausgefuehrt: true });
    await nochEinmal();

    // Storniert und neu erfasst ist es dieselbe Rechnung
    const belege = await import("../belege/index.ts");
    await belege.cancelDocument(ACTOR, id, { reason: "Falsche Kategorie", allocationIds: [] }, heute);
    aktuell = await belege.reenterDocument(ACTOR, id);
    await belege.bookDocument(ACTOR, aktuell);
    await nochEinmal();

    // Erst wenn feststeht, dass die Bank nicht ausgeführt hat, geht derselbe Betrag wieder hinaus
    const { endToEndId } = (await z.erzeugteUeberweisungen(z.erzeugtFilterSchema.parse({}))).find((p) => p.documentId === id)!;
    await z.ausfuehrungVermerken(ACTOR, { endToEndId, nichtAusgefuehrt: true });
    expect((await zeile()).problem).toBeNull();
    expect(await z.auftraegeAnlegen(ACTOR, eingabe([(await zeile()).key]))).toHaveLength(1);
  });

  it("Lohn geht nicht zweimal hinaus, auch nicht nach Storno und neuer Abrechnung oder als Datei von der Seite Lohn", async () => {
    const lohn = await import("../lohn/index.ts");
    const now = new Date("2026-10-28T08:00:00Z");
    await lohn.saveEmployee(ACTOR, null, {
      vorname: "Mia",
      nachname: "Aushilfe",
      strasse: "Lindenweg 1",
      plz: "93047",
      ort: "Regensburg",
      geburtsdatum: "1990-04-12",
      steuerId: "57549285017",
      steuerklasse: 1,
      art: "minijob",
      monatsgehalt: 500_00,
      krankenversicherung: "gesetzlich",
      zusatzbeitrag: 290,
      eintritt: "2024-01-01",
      iban: ANNA,
      svNummer: "12120480m123",
      personengruppe: "109",
      beitragsgruppen: "6500",
      u1Satz: 80,
      u2Satz: 22,
      rvBefreit: true,
    });
    const abrechnen = async () => {
      await lohn.abrechnen(ACTOR, { year: 2026, month: 10, zahltag: "2026-10-28" });
      const [entwurf] = await sql<{ id: string }[]>`select id from payslips where locked_at is null`;
      await lohn.festschreiben(ACTOR, { id: entwurf!.id }, "2026-10-28");
      return entwurf!.id;
    };
    const zeile = async () => (await z.vorbereiteteZahlungen(now)).find((x) => x.art === "lohn");
    const erste = await abrechnen();
    expect(await zeile()).toMatchObject({ key: `lohn:${erste}`, betrag: 500_00, problem: null });
    await z.lohnOhneAuftragPruefen([erste]);
    await z.auftraegeAnlegen(ACTOR, eingabe([`lohn:${erste}`], { executionDate: "2026-10-28" }), now);
    expect(await zeile()).toBeUndefined();
    await expect(z.lohnOhneAuftragPruefen([erste])).rejects.toThrow("schon einen Auftrag an die Bank");

    await lohn.stornieren(ACTOR, { id: erste, grund: "Test" }, "2026-10-28");
    const zweite = await abrechnen();
    expect((await zeile())!.problem).toMatch(/Zur stornierten Abrechnung des Monats sind schon 500,00\s€ überwiesen/);
    await expect(z.auftraegeAnlegen(ACTOR, eingabe([`lohn:${zweite}`], { executionDate: "2026-10-28", trotzdem: true }), now)).rejects.toThrow("schon 500,00");
    await expect(z.lohnOhneAuftragPruefen([zweite])).rejects.toThrow("schon einen Auftrag an die Bank");
  });

  it("eine Ablehnung nennt die Antwort der Bank und öffnet die Überweisung wieder", async () => {
    const id = await anlegen("Anna Meier", ANNA);
    bank.zustand.zahlungen.naechsterAuftrag = { code: 9110, text: "Limit überschritten" };
    const ende = await z.auftragSenden(ACTOR, id);
    expect(ende).toMatchObject({ art: "fertig", stand: "abgelehnt" });
    expect((await stand(id)).antworten).toContainEqual({ code: 9110, text: "Limit überschritten" });
    expect(await offen("Anna Meier")).toBe(1);
    expect(ausgefuehrt()).toEqual([]);
  });

  it("zeigt bei abweichendem Namen den der Bank, übernimmt ihn in Überweisung und Kontakt oder sendet nach dem Hinweis", async () => {
    const { createContact } = await import("../stammdaten/index.ts");
    const leer = { kundennummer: "", strasse: "", plz: "", ort: "", land: "DE", email: "", ustId: "", leitwegId: "", defaultFormat: null };
    const kontakt = await createContact(ACTOR, { ...leer, name: "Berta", iban: BERTA, isCustomer: false, isSupplier: true });
    await z.freieUeberweisungSpeichern(
      ACTOR,
      z.freieUeberweisungSchema.parse({ id: null, empfaenger: "Berta", contactId: kontakt.id, iban: BERTA, betrag: 5_000, zweck: "", faellig: null }),
    );
    const key = (await z.vorbereiteteZahlungen()).find((x) => x.empfaenger === "Berta")!.key;
    const [id] = await z.auftraegeAnlegen(ACTOR, eingabe([key]));
    const schritt = await z.auftragSenden(ACTOR, id!);
    if (schritt.art !== "abgleich") throw new Error(JSON.stringify(schritt));
    expect(schritt.abgleich.posten).toMatchObject([{ empfaenger: "Berta", ergebnis: "aehnlich", nameLautBank: "Berta Handels GmbH" }]);
    expect(schritt.abgleich.hinweis).toContain("haftet");
    await z.bankNamenUebernehmen(ACTOR, { id: id!, endToEndId: schritt.abgleich.posten[0]!.endToEndId, vorgang: schritt.vorgang });
    expect(await stand(id!)).toMatchObject({ stand: "abgebrochen" });
    expect(await offen("Berta")).toBe(0);
    const neu = (await z.vorbereiteteZahlungen()).find((x) => x.empfaenger === "Berta Handels GmbH")!;
    expect(neu).toMatchObject({ iban: BERTA, betrag: 5_000 });
    expect((await z.kontaktZahlungsziele(kontakt.id))!.ziele).toMatchObject([{ iban: BERTA, empfaenger: "Berta Handels GmbH" }]);
    expect(ausgefuehrt()).toEqual([]);

    const carl = await anlegen("Carl Beispiel", CARL);
    const abgleich = await z.auftragSenden(ACTOR, carl);
    expect(abgleich).toMatchObject({ art: "abgleich", abgleich: { posten: [{ ergebnis: "anders", nameLautBank: null }] } });
    const tan = await weiter(abgleich, { bestaetigt: true });
    expect(await weiter(tan)).toMatchObject({ art: "fertig", stand: "angenommen" });
    expect(ausgefuehrt()).toMatchObject([{ zahlungen: [{ iban: CARL }] }]);
  });

  it("sendet mehrere als Sammler, auf Wunsch ohne Namensabgleich, und in Echtzeit nur, was die Bank annimmt", async () => {
    const keys = [await vorbereiten("Anna Meier", ANNA), await vorbereiten("Carl Beispiel", CARL)];
    await expect(z.auftraegeAnlegen(ACTOR, eingabe(keys, { echtzeit: true }))).rejects.toThrow("Sammelüberweisungen in Echtzeit");
    const [id] = await z.auftraegeAnlegen(ACTOR, eingabe(keys, { ohneAbgleich: true }));
    const tan = await z.auftragSenden(ACTOR, id!);
    expect(await weiter(tan)).toMatchObject({ art: "fertig", stand: "angenommen" });
    const echtzeit = await anlegen("Anna Meier", ANNA, { echtzeit: true });
    expect(await weiter(await z.auftragSenden(ACTOR, echtzeit))).toMatchObject({ stand: "angenommen" });
    expect(ausgefuehrt().map((a) => [a.segment, a.zahlungen.length])).toEqual([
      ["HKCCM", 2],
      ["HKIPZ", 1],
    ]);
    expect(await stand(echtzeit)).toMatchObject({ auftragsnummer: "A2" });
  });

  it("ab der Grenze sendet eine zweite Person", async () => {
    await z.sendeneinstellungSpeichern(ACTOR, { aktiv: true, selbstBetrieben: true, zweitePersonAb: 10_000 });
    const id = await anlegen("Anna Meier", ANNA);
    await expect(z.auftragSenden(ACTOR, id)).rejects.toThrow("zweite Person");
    expect(await weiter(await z.auftragSenden(KOLLEGIN, id), {}, { wer: KOLLEGIN })).toMatchObject({ stand: "angenommen" });
    expect(ausgefuehrt()).toHaveLength(1);
    await sql`update "user" set locked_at = now() where id = ${KOLLEGIN}`;
    await expect(z.sendeneinstellungSpeichern(ACTOR, { aktiv: true, selbstBetrieben: true, zweitePersonAb: 10_000 })).rejects.toThrow("zweiten Zugang");
  });

  it("schließt liegengebliebene Aufträge: ohne TAN abgebrochen, mit Freigabe in der App unklar", async () => {
    const spaeter = new Date(Date.now() + 12 * MINUTE);
    const app = await anlegen("Anna Meier", ANNA);
    await z.auftragSenden(ACTOR, app);
    expect(await z.liegengebliebeneAuftraege()).toBe(0);
    expect(await z.liegengebliebeneAuftraege(spaeter)).toBe(1);
    expect(await stand(app)).toMatchObject({ stand: "unklar" });
    await z.auftragKlaeren(ACTOR, { id: app, ausgefuehrt: true });

    await sql`update fints_connections set tan_method = ${CHIPTAN}`;
    const getippt = await anlegen("Carl Beispiel", ANNA);
    const tan = await z.auftragSenden(ACTOR, getippt);
    expect(tan).toMatchObject({ art: "tan", entkoppelt: false });
    expect(await weiter(tan)).toMatchObject({ art: "tan", hinweis: "Bitte die TAN eingeben." });
    expect(await z.liegengebliebeneAuftraege(spaeter)).toBe(1);
    expect(await stand(getippt)).toMatchObject({ stand: "abgebrochen" });
    expect(await offen("Carl Beispiel")).toBe(1);
    expect(ausgefuehrt()).toEqual([]);
  });

  it("fragt eine nicht gespeicherte PIN ab; mit falscher PIN ist nichts gesendet und der Auftrag bleibt bereit", async () => {
    await sql`update fints_connections set openbuch_pin_stored = false`;
    const id = await anlegen("Anna Meier", ANNA);
    const pin = await z.auftragSenden(ACTOR, id);
    expect(pin).toMatchObject({ art: "pin", login: "max" });
    expect(await weiter(pin, { pin: "99999" })).toMatchObject({
      art: "fertig",
      stand: "vorbereitet",
      meldung: expect.stringContaining("Gesendet ist nichts."),
    });
    expect(await stand(id)).toMatchObject({ stand: "vorbereitet" });
    const tan = await weiter(await z.auftragSenden(ACTOR, id), { pin: "12345" });
    expect(await weiter(tan)).toMatchObject({ stand: "angenommen" });
    expect(ausgefuehrt()).toHaveLength(1);
    await sql`update fints_connections set openbuch_pin_stored = true`;
  });

  it("richtet einen Dauerauftrag ein, holt ihn von der Bank und löscht ihn", async () => {
    const ab = `${Number(heute.slice(0, 4)) + 1}-02-01`;
    const neu = {
      schluessel: crypto.randomUUID(),
      bankAccountId: konto,
      empfaenger: "Vermieterin",
      iban: ANNA,
      bic: "",
      betrag: 80_000,
      zweck: "Miete",
      ab,
      bis: null,
    };
    const id = await z.dauerauftragEinrichten(ACTOR, z.dauerauftragSchema.parse({ ...neu, rhythmus: "monatlich" }));
    expect(await weiter(await z.auftragSenden(ACTOR, id))).toMatchObject({ stand: "angenommen" });
    const liste = await z.dauerauftraegeAbrufen(ACTOR, konto);
    if (liste.art !== "liste") throw new Error(JSON.stringify(liste));
    expect(liste.dauerauftraege).toMatchObject([
      { empfaenger: "Vermieterin", iban: ANNA, betrag: 80_000, zweck: "Miete", plan: { ab, einheit: "M", turnus: 1, tag: 1 } },
    ]);
    const { loeschbar: _, ...alt } = liste.dauerauftraege[0]!;
    const weg = await z.dauerauftragLoeschen(ACTOR, z.dauerauftragLoeschenSchema.parse({ ...alt, schluessel: crypto.randomUUID(), bankAccountId: konto }));
    expect(await weiter(await z.auftragSenden(ACTOR, weg))).toMatchObject({ stand: "angenommen" });
    expect(await z.dauerauftraegeAbrufen(ACTOR, konto)).toEqual({ art: "liste", dauerauftraege: [] });
    expect(ausgefuehrt().map((a) => a.segment)).toEqual(["HKCDE", "HKCDL"]);
  });
});
