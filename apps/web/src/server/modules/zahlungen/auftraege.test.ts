import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, ANNA, type Auftragsumgebung, auftragsumgebung, BERTA, CARL, CHIPTAN, GIRO, KOLLEGIN } from "./test-auftraege.ts";

const MINUTE = 60_000;

describe.skipIf(!testDatabaseUrl)("Überweisungen an die Bank senden (Postgres, nachgebaute Bank)", () => {
  let u: Auftragsumgebung;
  beforeAll(async () => {
    u = await auftragsumgebung();
  }, 120_000);
  afterAll(() => u?.schliessen());
  beforeEach(() => u.zuruecksetzen());

  it("ist aus, bis der Inhaber es einschaltet und den eigenen Betrieb bestätigt", async () => {
    expect(u.z.sendeneinstellungSchema.safeParse({ aktiv: true, zweitePersonAb: null }).success).toBe(false);
    await u.sql`delete from openbuch_zahlungsverkehr`;
    expect(await u.z.sendeneinstellung()).toEqual({ aktiv: false, zweitePersonAb: null });
    const key = await u.vorbereiten("Anna Meier", ANNA);
    await expect(u.z.auftraegeAnlegen(ACTOR, await u.eingabe([key]))).rejects.toThrow("ausgeschaltet");
    await u.z.sendeneinstellungSpeichern(ACTOR, { aktiv: true, selbstBetrieben: true, zweitePersonAb: null });
    const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([key]));
    await u.sql`delete from openbuch_zahlungsverkehr`;
    await expect(u.z.auftragSenden(ACTOR, id!)).rejects.toThrow("ausgeschaltet");
    expect(u.ausgefuehrt()).toEqual([]);
  });

  it("sendet einen Auftrag nach der Freigabe genau einmal, auch bei doppeltem Klick", async () => {
    const werte = await u.eingabe([await u.vorbereiten("Anna Meier", ANNA)]);
    const [a, b] = await Promise.all([u.z.auftraegeAnlegen(ACTOR, werte), u.z.auftraegeAnlegen(ACTOR, werte)]);
    const id = a[0]!;
    expect(b).toEqual(a);
    expect(await u.z.auftraegeAnlegen(ACTOR, werte)).toEqual([id]);
    expect(await u.sql`select 1 from openbuch_zahlungsauftraege where schluessel = ${werte.schluessel}`).toHaveLength(1);
    expect(await u.offen("Anna Meier")).toBe(0);

    const klicks = await Promise.allSettled([u.z.auftragSenden(ACTOR, id), u.z.auftragSenden(ACTOR, id)]);
    const [schritt, ...rest] = klicks.flatMap((k) => (k.status === "fulfilled" ? [k.value] : []));
    expect(rest.filter((r) => r.art === "tan")).toEqual([]);
    if (schritt?.art !== "tan") throw new Error(JSON.stringify(klicks));
    expect(schritt.entkoppelt).toBe(true);
    expect(u.ausgefuehrt()).toEqual([]);
    const wartet = await u.weiter(schritt, {}, { frei: false });
    expect(wartet).toMatchObject({ art: "tan", hinweis: expect.stringContaining("Noch nicht freigegeben") });
    expect(await u.weiter(wartet)).toMatchObject({ art: "fertig", stand: "angenommen" });

    expect(u.ausgefuehrt()).toMatchObject([{ segment: "HKCCS", iban: GIRO, zahlungen: [{ iban: ANNA, betrag: "119.00", name: "Anna Meier" }] }]);
    await expect(u.z.auftragSenden(ACTOR, id)).rejects.toThrow("schon gesendet");
    // Auch an der Anwendung vorbei geht nichts noch einmal hinaus
    const nochmal = (nr: number) =>
      u.sql`insert into openbuch_zahlungsauftrag_schritte (auftrag_id, nr, stand, nachricht, created_by) values (${id}, ${nr}, 'gesendet', 'auftrag', 'x')`;
    await expect(nochmal(7)).rejects.toThrow("Zahlungsauftrag");
    await expect(u.sql`update openbuch_zahlungsauftrag_schritte set stand = 'vorbereitet' where auftrag_id = ${id}`).rejects.toThrow();
    expect(u.ausgefuehrt()).toHaveLength(1);
  });

  it("gibt die Datei eines gesendeten Auftrags nicht zum Hochladen heraus", async () => {
    const id = await u.anlegen("Anna Meier", ANNA);
    const [{ transfer_id: datei }] = (await u.sql`select transfer_id from openbuch_zahlungsauftraege where id = ${id}`) as unknown as [{ transfer_id: string }];
    expect(await u.bankmodul.sepaTransferFile(datei)).toMatchObject({ gesendet: true });
    expect((await u.bankmodul.listSepaTransfers()).some((t) => t.id === datei)).toBe(false);
    const posten = (await u.z.erzeugteUeberweisungen(u.z.erzeugtFilterSchema.parse({}))).find((p) => p.transferId === datei)!;
    expect(posten.auftrag).toBe("vorbereitet");
    await expect(u.z.ausfuehrungVermerken(ACTOR, { endToEndId: posten.endToEndId, vermerk: "nicht_ausgefuehrt" })).rejects.toThrow();
  });

  it("ein Auftrag ohne Antwort ist unklar, bleibt gesperrt und geht nie von selbst noch einmal hinaus", async () => {
    const id = await u.anlegen("Anna Meier", ANNA);
    u.bank.zustand.zahlungen.naechsteAntwortVerlieren = "auftrag";
    expect(await u.z.auftragSenden(ACTOR, id)).toMatchObject({ art: "fertig", stand: "unklar" });
    expect(u.ausgefuehrt()).toHaveLength(1);
    expect(await u.stand(id)).toMatchObject({ stand: "unklar" });
    await expect(u.z.auftragSenden(ACTOR, id)).rejects.toThrow("schon gesendet");
    await expect(u.z.auftragAbbrechen(ACTOR, { id })).rejects.toThrow();
    expect(await u.z.liegengebliebeneAuftraege(new Date(Date.now() + 60 * MINUTE))).toBe(0);
    expect(await u.offen("Anna Meier")).toBe(0);

    const klaeren = (ausgefuehrt: boolean, now: Date) => u.z.auftragKlaeren(ACTOR, { id, ausgefuehrt }, now);
    await expect(klaeren(false, u.spaeter)).rejects.toThrow("Rufe zuerst die Umsätze");
    await u.umsaetzeBis(u.klaerbar);
    // Steht die Abbuchung im Auszug, ist „nicht ausgeführt“ falsch
    const { endToEndId } = u.ausgefuehrt()[0]!.zahlungen[0]!;
    await u.sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, purpose, end_to_end_id, dedup_hash)
      values (${u.konto}, (select id from bank_imports limit 1), ${u.heute}, -11900, 'Anna Meier', 'Rechnung 17', ${endToEndId}, ${endToEndId})`;
    await expect(klaeren(false, u.spaeter)).rejects.toThrow("steht im Kontoauszug");
    expect(await u.stand(id)).toMatchObject({ imKontoauszug: true });
    await klaeren(true, u.spaeter);
    expect(await u.stand(id)).toMatchObject({ stand: "ausgefuehrt" });
    expect(await u.offen("Anna Meier")).toBe(0);
    expect(u.ausgefuehrt()).toHaveLength(1);
  });

  it("auch eine Freigabe ohne Antwort ist unklar; zeigen die Umsätze keine Abbuchung, lässt sich „nicht ausgeführt“ sagen", async () => {
    const id = await u.anlegen("Anna Meier", ANNA);
    const schritt = await u.z.auftragSenden(ACTOR, id);
    u.bank.zustand.zahlungen.naechsteAntwortVerlieren = "freigabe";
    expect(await u.weiter(schritt)).toMatchObject({ art: "fertig", stand: "unklar" });
    await u.umsaetzeBis(u.klaerbar);
    await u.z.auftragKlaeren(ACTOR, { id, ausgefuehrt: false }, u.spaeter);
    expect(await u.stand(id)).toMatchObject({ stand: "nicht_ausgefuehrt" });
    expect(await u.offen("Anna Meier")).toBe(1);
  });

  it("ein Beleg geht nicht zweimal an die Bank, auch nicht mit „trotzdem“ oder als Datei, solange der Auftrag gilt", async () => {
    const { id } = await u.gebuchterBeleg();
    let aktuell = id; // let: Neu erfasst tritt ein anderer Beleg an seine Stelle
    const zeile = async () => (await u.z.vorbereiteteZahlungen()).find((x) => x.beleg?.documentId === aktuell)!;
    const [auftrag] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([(await zeile()).key]));
    const nochEinmal = async () => {
      const { key } = await zeile();
      expect((await zeile()).problem).toContain("schon einen Auftrag an die Bank");
      await expect(u.z.auftraegeAnlegen(ACTOR, await u.eingabe([key], { trotzdem: true }))).rejects.toThrow("schon einen Auftrag an die Bank");
      await expect(u.z.ueberweisungsdateiErzeugen(ACTOR, u.z.auswahlSchema.parse(await u.eingabe([key], { trotzdem: true })))).rejects.toThrow(
        "schon einen Auftrag an die Bank",
      );
    };
    await nochEinmal();
    u.bank.zustand.zahlungen.naechsteAntwortVerlieren = "auftrag";
    expect(await u.z.auftragSenden(ACTOR, auftrag!)).toMatchObject({ art: "fertig", stand: "unklar" });
    await nochEinmal();
    await u.z.auftragKlaeren(ACTOR, { id: auftrag!, ausgefuehrt: true });
    await nochEinmal();

    // Storniert und neu erfasst ist es dieselbe Rechnung
    const belege = await import("../belege/index.ts");
    await belege.cancelDocument(ACTOR, id, { reason: "Falsche Kategorie", allocationIds: [] }, u.heute);
    aktuell = await belege.reenterDocument(ACTOR, id);
    await belege.bookDocument(ACTOR, aktuell);
    await nochEinmal();

    // Erst wenn feststeht, dass die Bank nicht ausgeführt hat, geht derselbe Betrag wieder hinaus
    const { endToEndId } = (await u.z.erzeugteUeberweisungen(u.z.erzeugtFilterSchema.parse({}))).find((p) => p.documentId === id)!;
    const nichtAusgefuehrt = () => u.z.ausfuehrungVermerken(ACTOR, { endToEndId, vermerk: "nicht_ausgefuehrt" }, u.spaeter);
    await expect(nichtAusgefuehrt()).rejects.toThrow("Rufe zuerst die Umsätze");
    await u.umsaetzeBis(u.klaerbar);
    await nichtAusgefuehrt();
    expect((await zeile()).problem).toBeNull();
    expect(await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([(await zeile()).key]))).toHaveLength(1);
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
      const [entwurf] = await u.sql<{ id: string }[]>`select id from payslips where locked_at is null`;
      await lohn.festschreiben(ACTOR, { id: entwurf!.id }, "2026-10-28");
      return entwurf!.id;
    };
    const zeile = async () => (await u.z.vorbereiteteZahlungen(now)).find((x) => x.art === "lohn");
    const erste = await abrechnen();
    expect(await zeile()).toMatchObject({ key: `lohn:${erste}`, betrag: 500_00, problem: null });
    const datei = (payslipId: string) => u.z.lohndateiErzeugen(ACTOR, { payslipIds: [payslipId], bankAccountId: u.konto, executionDate: "2026-10-28" }, now);
    const senden = async (payslipId: string) =>
      u.z.auftraegeAnlegen(ACTOR, await u.eingabe([`lohn:${payslipId}`], { executionDate: "2026-10-28", trotzdem: true }, now), now);
    await senden(erste);
    expect(await zeile()).toBeUndefined();
    await expect(datei(erste)).rejects.toThrow("schon einen Auftrag an die Bank");

    await lohn.stornieren(ACTOR, { id: erste, grund: "Test" }, "2026-10-28");
    const zweite = await abrechnen();
    expect((await zeile())!.problem).toMatch(/Zur stornierten Abrechnung des Monats sind schon 500,00\s€ überwiesen/);
    await expect(senden(zweite)).rejects.toThrow("schon 500,00");
    await expect(datei(zweite)).rejects.toThrow("schon einen Auftrag an die Bank");
  });

  it("eine Ablehnung nennt die Antwort der Bank und öffnet die Überweisung wieder", async () => {
    const id = await u.anlegen("Anna Meier", ANNA);
    u.bank.zustand.zahlungen.naechsterAuftrag = { code: 9110, text: "Limit überschritten" };
    const ende = await u.z.auftragSenden(ACTOR, id);
    expect(ende).toMatchObject({ art: "fertig", stand: "abgelehnt" });
    expect((await u.stand(id)).antworten).toContainEqual({ code: 9110, text: "Limit überschritten" });
    expect(await u.offen("Anna Meier")).toBe(1);
    expect(u.ausgefuehrt()).toEqual([]);
  });

  it("zeigt bei abweichendem Namen den der Bank, übernimmt ihn in Überweisung und Kontakt oder sendet nach dem Hinweis", async () => {
    const { createContact } = await import("../stammdaten/index.ts");
    const leer = { kundennummer: "", strasse: "", plz: "", ort: "", land: "DE", email: "", ustId: "", leitwegId: "", defaultFormat: null };
    const kontakt = await createContact(ACTOR, { ...leer, name: "Berta", iban: BERTA, isCustomer: false, isSupplier: true });
    await u.z.freieUeberweisungSpeichern(
      ACTOR,
      u.z.freieUeberweisungSchema.parse({ id: null, empfaenger: "Berta", contactId: kontakt.id, iban: BERTA, betrag: 5_000, zweck: "", faellig: null }),
    );
    const key = (await u.z.vorbereiteteZahlungen()).find((x) => x.empfaenger === "Berta")!.key;
    const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([key]));
    const schritt = await u.z.auftragSenden(ACTOR, id!);
    if (schritt.art !== "abgleich") throw new Error(JSON.stringify(schritt));
    expect(schritt.abgleich.posten).toMatchObject([{ empfaenger: "Berta", ergebnis: "aehnlich", nameLautBank: "Berta Handels GmbH" }]);
    expect(schritt.abgleich.hinweis).toContain("haftet");
    await u.z.bankNamenUebernehmen(ACTOR, { id: id!, endToEndId: schritt.abgleich.posten[0]!.endToEndId, vorgang: schritt.vorgang });
    expect(await u.stand(id!)).toMatchObject({ stand: "abgebrochen" });
    expect(await u.offen("Berta")).toBe(0);
    const neu = (await u.z.vorbereiteteZahlungen()).find((x) => x.empfaenger === "Berta Handels GmbH")!;
    expect(neu).toMatchObject({ iban: BERTA, betrag: 5_000 });
    expect((await u.z.kontaktZahlungsziele(kontakt.id))!.ziele).toMatchObject([{ iban: BERTA, empfaenger: "Berta Handels GmbH" }]);
    expect(u.ausgefuehrt()).toEqual([]);

    const carl = await u.anlegen("Carl Beispiel", CARL);
    const abgleich = await u.z.auftragSenden(ACTOR, carl);
    expect(abgleich).toMatchObject({ art: "abgleich", abgleich: { posten: [{ ergebnis: "anders", nameLautBank: null }] } });
    const tan = await u.weiter(abgleich, { bestaetigt: true });
    expect(await u.weiter(tan)).toMatchObject({ art: "fertig", stand: "angenommen" });
    expect(u.ausgefuehrt()).toMatchObject([{ zahlungen: [{ iban: CARL }] }]);
  });

  it("sendet mehrere als Sammler, auf Wunsch ohne Namensabgleich, und in Echtzeit nur, was die Bank annimmt", async () => {
    const keys = [await u.vorbereiten("Anna Meier", ANNA), await u.vorbereiten("Carl Beispiel", CARL)];
    await expect(u.z.auftraegeAnlegen(ACTOR, await u.eingabe(keys, { echtzeit: true }))).rejects.toThrow("Sammelüberweisungen in Echtzeit");
    const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe(keys, { ohneAbgleich: true }));
    const tan = await u.z.auftragSenden(ACTOR, id!);
    expect(await u.weiter(tan)).toMatchObject({ art: "fertig", stand: "angenommen" });
    const echtzeit = await u.anlegen("Anna Meier", ANNA, { echtzeit: true });
    expect(await u.weiter(await u.z.auftragSenden(ACTOR, echtzeit))).toMatchObject({ stand: "angenommen" });
    expect(u.ausgefuehrt().map((a) => [a.segment, a.zahlungen.length])).toEqual([
      ["HKCCM", 2],
      ["HKIPZ", 1],
    ]);
    expect(await u.stand(echtzeit)).toMatchObject({ auftragsnummer: "A2" });
  });

  it("ab der Grenze sendet eine zweite Person", async () => {
    await u.z.sendeneinstellungSpeichern(ACTOR, { aktiv: true, selbstBetrieben: true, zweitePersonAb: 10_000 });
    const id = await u.anlegen("Anna Meier", ANNA);
    await expect(u.z.auftragSenden(ACTOR, id)).rejects.toThrow("zweite Person");
    expect(await u.weiter(await u.z.auftragSenden(KOLLEGIN, id), {}, { wer: KOLLEGIN })).toMatchObject({ stand: "angenommen" });
    expect(u.ausgefuehrt()).toHaveLength(1);
    await u.sql`update "user" set locked_at = now() where id = ${KOLLEGIN}`;
    await expect(u.z.sendeneinstellungSpeichern(ACTOR, { aktiv: true, selbstBetrieben: true, zweitePersonAb: 10_000 })).rejects.toThrow("zweiten Zugang");
  });

  it("schließt liegengebliebene Aufträge: ohne TAN abgebrochen, mit Freigabe in der App unklar", async () => {
    const inZwoelf = new Date(Date.now() + 12 * MINUTE);
    const app = await u.anlegen("Anna Meier", ANNA);
    await u.z.auftragSenden(ACTOR, app);
    expect(await u.z.liegengebliebeneAuftraege()).toBe(0);
    expect(await u.z.liegengebliebeneAuftraege(inZwoelf)).toBe(1);
    expect(await u.stand(app)).toMatchObject({ stand: "unklar" });
    await u.z.auftragKlaeren(ACTOR, { id: app, ausgefuehrt: true });

    await u.sql`update fints_connections set tan_method = ${CHIPTAN}`;
    const getippt = await u.anlegen("Carl Beispiel", ANNA);
    const tan = await u.z.auftragSenden(ACTOR, getippt);
    expect(tan).toMatchObject({ art: "tan", entkoppelt: false });
    expect(await u.weiter(tan)).toMatchObject({ art: "tan", hinweis: "Bitte die TAN eingeben." });
    expect(await u.z.liegengebliebeneAuftraege(inZwoelf)).toBe(1);
    expect(await u.stand(getippt)).toMatchObject({ stand: "abgebrochen" });
    expect(await u.offen("Carl Beispiel")).toBe(1);
    expect(u.ausgefuehrt()).toEqual([]);
  });

  it("fragt eine nicht gespeicherte PIN ab; mit falscher PIN ist nichts gesendet und der Auftrag bleibt bereit", async () => {
    await u.sql`update fints_connections set openbuch_pin_stored = false`;
    const id = await u.anlegen("Anna Meier", ANNA);
    const pin = await u.z.auftragSenden(ACTOR, id);
    expect(pin).toMatchObject({ art: "pin", login: "max" });
    expect(await u.weiter(pin, { pin: "99999" })).toMatchObject({
      art: "fertig",
      stand: "vorbereitet",
      meldung: expect.stringContaining("Gesendet ist nichts."),
    });
    expect(await u.stand(id)).toMatchObject({ stand: "vorbereitet" });
    const tan = await u.weiter(await u.z.auftragSenden(ACTOR, id), { pin: "12345" });
    expect(await u.weiter(tan)).toMatchObject({ stand: "angenommen" });
    expect(u.ausgefuehrt()).toHaveLength(1);
    await u.sql`update fints_connections set openbuch_pin_stored = true`;
  });

  it("richtet einen Dauerauftrag ein, holt ihn von der Bank und löscht ihn", async () => {
    const ab = `${Number(u.heute.slice(0, 4)) + 1}-02-01`;
    const neu = {
      schluessel: crypto.randomUUID(),
      bankAccountId: u.konto,
      empfaenger: "Vermieterin",
      iban: ANNA,
      bic: "",
      betrag: 80_000,
      zweck: "Miete",
      ab,
      bis: null,
    };
    const id = await u.z.dauerauftragEinrichten(ACTOR, u.z.dauerauftragSchema.parse({ ...neu, rhythmus: "monatlich" }));
    expect(await u.weiter(await u.z.auftragSenden(ACTOR, id))).toMatchObject({ stand: "angenommen" });
    const liste = await u.z.dauerauftraegeAbrufen(ACTOR, u.konto);
    if (liste.art !== "liste") throw new Error(JSON.stringify(liste));
    expect(liste.dauerauftraege).toMatchObject([
      { empfaenger: "Vermieterin", iban: ANNA, betrag: 80_000, zweck: "Miete", plan: { ab, einheit: "M", turnus: 1, tag: 1 } },
    ]);
    const { referenz } = liste.dauerauftraege[0]!;
    const weg = await u.z.dauerauftragLoeschen(
      ACTOR,
      u.z.dauerauftragLoeschenSchema.parse({ referenz, schluessel: crypto.randomUUID(), bankAccountId: u.konto }),
    );
    expect(await u.weiter(await u.z.auftragSenden(ACTOR, weg))).toMatchObject({ stand: "angenommen" });
    expect(await u.z.dauerauftraegeAbrufen(ACTOR, u.konto)).toEqual({ art: "liste", dauerauftraege: [] });
    expect(u.ausgefuehrt().map((a) => a.segment)).toEqual(["HKCDE", "HKCDL"]);
  });
});
