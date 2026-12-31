import { addDays, datumText, targetTagAb } from "@haben/core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nochmalUeber, vermerke } from "../../../openbuch/zahlungen/art.ts";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, ANNA, type Auftragsumgebung, auftragsumgebung, BERTA, CARL, GIRO, KOLLEGIN } from "./test-auftraege.ts";

const NEUE_IBAN = "AT611904300234573201";
const MINUTE = 60_000;

/** Aus der Prüfung vor dem Senden: Klären, Prüfen vor dem Senden, Freigabe durch zwei Personen */
describe.skipIf(!testDatabaseUrl)("Aufträge an die Bank: nichts doppelt, nichts ungesehen (Postgres, nachgebaute Bank)", () => {
  let u: Auftragsumgebung;
  beforeAll(async () => {
    u = await auftragsumgebung();
  }, 120_000);
  afterAll(() => u?.schliessen());
  beforeEach(() => u.zuruecksetzen());
  afterEach(() => {
    vi.useRealTimers();
    delete u.zahlungen.bericht;
  });

  /** Sendet, die Bank führt aus, ihre Antwort geht verloren */
  const unklar = async (id: string) => {
    u.bank.zustand.zahlungen.naechsteAntwortVerlieren = "auftrag";
    const schritt = await u.z.auftragSenden(ACTOR, id);
    expect(schritt).toMatchObject({ art: "fertig", stand: "unklar" });
    return id;
  };
  const klaeren = (id: string, now: Date, ausgefuehrt = false) => u.z.auftragKlaeren(ACTOR, { id, ausgefuehrt }, now);
  const abbuchung = (betrag: number, iban: string | null, tag = u.heute) => u.sql`
    insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
    values (${u.konto}, (select id from bank_imports limit 1), ${tag}, ${-betrag}, 'Bank', ${iban}, 'ohne Referenz', ${crypto.randomUUID()}) returning id`;
  const nichtGesendet = { art: "fertig", stand: "vorbereitet" };

  describe("„Nicht ausgeführt“", () => {
    it("geht bei einem Termin erst mit einem Abruf nach dem Bankarbeitstag, der auf die Ausführung folgt", async () => {
      const termin = targetTagAb(addDays(u.heute, 7));
      const id = await unklar(await u.anlegen("Anna Meier", ANNA, { executionDate: termin }));
      const buchungstag = targetTagAb(addDays(termin, 1));
      const ab = addDays(buchungstag, 1);
      expect(await u.stand(id)).toMatchObject({ klaerbarAb: ab });
      // Kurz nach dem Senden steht noch nichts im Auszug, die Bank führt aber noch aus
      await u.umsaetzeBis(u.klaerbar);
      await expect(klaeren(id, new Date(Date.now() + 60 * MINUTE))).rejects.toThrow("Die Bank führt erst am");
      // Am Buchungstag selbst kann die Bank noch später buchen
      for (const tag of [termin, buchungstag]) {
        await u.umsaetzeBis(tag);
        await expect(klaeren(id, new Date(`${ab}T10:00:00Z`))).rejects.toThrow(`Rufe zuerst am ${datumText(ab)} oder danach`);
      }
      await u.umsaetzeBis(ab);
      await klaeren(id, new Date(`${ab}T10:00:00Z`));
      expect(await u.stand(id)).toMatchObject({ stand: "nicht_ausgefuehrt" });
    });

    it("geht nicht, wenn die Bank den Sammler ohne Referenz als eine Summe oder einzeln gebucht hat", async () => {
      const sammler = async (anna: number, carl: number) => {
        const keys = [await u.vorbereiten("Anna Meier", ANNA, anna), await u.vorbereiten("Carl Beispiel", CARL, carl)];
        const [auftrag] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe(keys, { ohneAbgleich: true }));
        return unklar(auftrag!);
      };
      await u.umsaetzeBis(u.klaerbar);
      const alsSumme = await sammler(1_234, 4_321);
      await abbuchung(5_555, null);
      await expect(klaeren(alsSumme, u.spaeter)).rejects.toThrow(/55,55\s€ abgegangen, das passt dazu/);
      const einzeln = await sammler(1_111, 3_333);
      await abbuchung(3_333, CARL);
      await expect(klaeren(einzeln, u.spaeter)).rejects.toThrow(/33,33\s€ abgegangen/);
      // Derselbe Betrag an jemand anderen gehört nicht dazu
      const andere = await sammler(1_222, 3_444);
      await abbuchung(3_444, BERTA);
      await klaeren(andere, u.spaeter);
    });

    it("geht nicht, solange die Bank eine passende Abbuchung vorgemerkt hat", async () => {
      const id = await unklar(await u.anlegen("Anna Meier", ANNA, {}, 7_321));
      await u.umsaetzeBis(u.klaerbar);
      const vormerken = (betrag: number, iban: string | null) => u.sql`
        insert into bank_pending_transactions (bank_account_id, booking_date, amount, pending_counterparty_name, pending_counterparty_iban, pending_purpose)
        values (${u.konto}, ${u.heute}, ${-betrag}, 'Anna Meier', ${iban}, 'Rechnung')`;
      await vormerken(7_321, null);
      await expect(klaeren(id, u.spaeter)).rejects.toThrow(/73,21\s€ vorgemerkt/);
      // Eine andere Vormerkung hindert nicht
      await u.sql`delete from bank_pending_transactions`;
      await vormerken(7_321, BERTA);
      await klaeren(id, u.spaeter);
      await u.sql`delete from bank_pending_transactions`;
    });

    it("richtet sich bei einem Dauerauftrag nach der Liste der Bank", async () => {
      const ab = `${Number(u.heute.slice(0, 4)) + 1}-02-01`;
      const neu = { schluessel: crypto.randomUUID(), bankAccountId: u.konto, empfaenger: "Vermieterin", iban: ANNA, bic: "", betrag: 80_000, zweck: "" };
      const id = await u.z.dauerauftragEinrichten(ACTOR, u.z.dauerauftragSchema.parse({ ...neu, ab, bis: null, rhythmus: "monatlich" }));
      const tan = await u.z.auftragSenden(ACTOR, id);
      u.bank.zustand.zahlungen.naechsteAntwortVerlieren = "freigabe";
      expect(await u.weiter(tan)).toMatchObject({ stand: "unklar" });
      await u.umsaetzeBis(u.klaerbar);
      await expect(klaeren(id, u.spaeter)).rejects.toThrow("Hole zuerst die Daueraufträge");
      await u.z.dauerauftraegeAbrufen(ACTOR, u.konto);
      await expect(klaeren(id, u.spaeter)).rejects.toThrow("frühestens 15 Minuten nach dem Senden");
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 20 * MINUTE });
      await u.z.dauerauftraegeAbrufen(ACTOR, u.konto);
      await expect(klaeren(id, u.spaeter)).rejects.toThrow("In der Liste der Bank steht ein Dauerauftrag an diese IBAN");
      u.zahlungen.dauerauftraege![GIRO]!.length = 0;
      await u.z.dauerauftraegeAbrufen(ACTOR, u.konto);
      await klaeren(id, u.spaeter);
      expect(await u.stand(id)).toMatchObject({ stand: "nicht_ausgefuehrt" });
    });
  });

  describe("prüft einen wartenden Auftrag vor dem Senden noch einmal", () => {
    const senden = async (id: string, now = new Date()) => {
      const schritt = await u.z.auftragSenden(ACTOR, id, now);
      expect(u.ausgefuehrt()).toEqual([]);
      expect(schritt).toMatchObject({ ...nichtGesendet, meldung: expect.stringContaining("Verwirf den Auftrag und lege ihn neu an.") });
      expect(await u.stand(id)).toMatchObject({ stand: "vorbereitet" });
      const { meldung } = schritt as { meldung: string };
      await u.z.auftragAbbrechen(ACTOR, { id });
      return meldung;
    };
    const zumBeleg = async (documentId: string) => {
      const key = `beleg:${documentId}`;
      return (await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([key])))[0]!;
    };

    it("Beleg storniert, bezahlt oder mit neuer IBAN", async () => {
      const belege = await import("../belege/index.ts");
      const { id, kontakt } = await u.gebuchterBeleg("P-1");
      const ersterAuftrag = await zumBeleg(id);
      await u.sql`update contacts set iban = ${NEUE_IBAN}, bankverbindungen = '[]' where id = ${kontakt}`;
      expect(await senden(ersterAuftrag)).toContain("Druckerei Lohse");
      const zweiter = await zumBeleg(id);
      const [zahlung] = await abbuchung(11_900, NEUE_IBAN);
      await u.bankmodul.allocate(ACTOR, { transactionId: zahlung!.id, offen: -11_900, kind: "document", documentId: id, amount: -11_900 });
      expect(await senden(zweiter)).toContain("nicht mehr offen: inzwischen bezahlt");

      const { id: anderer } = await u.gebuchterBeleg("P-2");
      const dritter = await zumBeleg(anderer);
      await belege.cancelDocument(ACTOR, anderer, { reason: "Doppelt", allocationIds: [] }, u.heute);
      expect(await senden(dritter)).toContain("nicht mehr offen");
    });

    it("IBAN gesperrt oder im Kontakt deaktiviert", async () => {
      const gesperrt = await u.anlegen("Anna Meier", ANNA);
      await u.z.sperren(ACTOR, { iban: ANNA, grund: "Gefälscht" });
      expect(await senden(gesperrt)).toContain("Sperrliste (Gefälscht)");
      await u.sql`delete from openbuch_iban_sperren`;

      const { kontakt } = await u.gebuchterBeleg("P-3");
      const key = await u.vorbereiten("Druckerei Lohse", ANNA, 7_700, { contactId: kontakt });
      const [frei] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([key]));
      const verbindung = { iban: ANNA, bic: "", bezeichnung: "", kontoinhaber: "", inaktiv: true };
      await u.sql`update contacts set iban = '', bankverbindungen = ${JSON.stringify([verbindung])}::text::jsonb where id = ${kontakt}`;
      expect(await senden(frei!)).toContain("im Kontakt deaktiviert");
    });

    it("Steuer: neue IBAN des Finanzamts oder die Voranmeldung ist ersetzt", async () => {
      const weg = { steuer: "ust", ueberweisung: true, ab: "2026-01-01", empfaenger: "Finanzamt", iban: BERTA, kennung: "198/113/10010" };
      await u.z.steuerwegSpeichern(ACTOR, u.z.steuerwegSchema.parse(weg));
      const [meldung] = await u.sql`insert into vat_returns (year, month, kz81, kz83, status, source, sent_at, locked_at)
        values (2026, 9, 95000, 19000, 'sent', 'manuell', now(), now()) returning id`;
      const anlegen = async () => (await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([`steuer:ust:${meldung!.id}`])))[0]!;
      const erster = await anlegen();
      await u.z.steuerwegSpeichern(ACTOR, u.z.steuerwegSchema.parse({ ...weg, iban: NEUE_IBAN }));
      expect(await senden(erster)).toContain(`Die IBAN hat sich geändert, sie ist jetzt ${NEUE_IBAN}`);
      const zweiter = await anlegen();
      await u.sql`insert into openbuch_ust_ersetzt (vat_return_id, ersetzt, created_by) values (${meldung!.id}, true, ${ACTOR})`;
      expect(await senden(zweiter)).toContain("nicht mehr offen");
      await u.sql`delete from openbuch_steuerwege`;
    });

    it("Lohn an eine geänderte IBAN und Umbuchung auf ein geschlossenes Konto", async () => {
      const now = new Date("2026-10-28T08:00:00Z");
      const lohn = `lohn:${await u.lohnabrechnung()}`;
      const [auftrag] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([lohn], { executionDate: "2026-10-28" }, now), now);
      await u.sql`update employees set iban = ${NEUE_IBAN}`;
      expect(await senden(auftrag!, now)).toContain(`Die IBAN hat sich geändert, sie ist jetzt ${NEUE_IBAN}`);
      await u.sql`update employees set iban = ${ANNA}`;

      const { id: nachKontoId } = await u.bankmodul.createAccount(ACTOR, { name: "Rücklage", iban: "DE75512108001245126199" });
      const umbuchung = { id: null, vonKontoId: u.konto, nachKontoId, betrag: 700, faellig: null, zweck: "", notiz: "" };
      const key = `eigen:${await u.z.umbuchungSpeichern(ACTOR, umbuchung)}`;
      const [um] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([key]));
      await u.sql`update bank_accounts set closed_on = ${u.heute} where id = ${nachKontoId}`;
      expect(await senden(um!)).toContain("Das Zielkonto wird nicht mehr geführt");
    });
  });

  describe("sieht beim Senden dieselbe Liste wie beim Anlegen", () => {
    const EST = "2026-11-20";
    const zuordnen = async (betrag: number, wozu: object, tag = u.heute) => {
      const [zahlung] = await abbuchung(betrag, ANNA, tag);
      await u.bankmodul.allocate(ACTOR, { ...wozu, transactionId: zahlung!.id, amount: -betrag } as never);
    };
    const senden = async (id: string) => {
      const schritt = await u.z.auftragSenden(ACTOR, id);
      return "vorgang" in schritt ? u.weiter(schritt) : schritt;
    };
    const estWeg = (betrag: number) =>
      u.z.steuerwegSpeichern(
        ACTOR,
        u.z.steuerwegSchema.parse({ steuer: "est", ueberweisung: true, ab: "2026-01-01", empfaenger: "Finanzamt", iban: ANNA, kennung: "198/113", betrag }),
      );

    it.each([
      [
        "schon bezahlt und zugeordnet",
        () => zuordnen(120_000, { kind: "steuer", steuer: { art: "est", jahr: 2026, posten: "steuer" } }, EST),
        /nicht mehr offen/,
      ],
      ["ein anderer Betrag im Bescheid", () => estWeg(80_000), /Der Betrag ist jetzt 800,00\s€ statt 1\.200,00\s€/],
      ["schon abgebucht, aber nicht zugeordnet", () => abbuchung(120_000, ANNA, EST), /sind schon 1\.200,00\s€ an diese IBAN abgegangen/],
    ] as const)("Vorauszahlung: %s", async (_, inzwischen, meldung) => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${EST}T08:00:00Z`) });
      await leeren(u.sql)`truncate allocations, bank_transactions cascade`;
      await estWeg(120_000);
      const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe(["steuer:est:2026-12-10"], { executionDate: EST }));
      await inzwischen();
      expect(await senden(id!)).toMatchObject({ ...nichtGesendet, meldung: expect.stringMatching(meldung) });
      expect(u.ausgefuehrt()).toEqual([]);
      await u.sql`delete from openbuch_steuerwege`;
      await u.z.auftragAbbrechen(ACTOR, { id: id! });
    });

    it("ein Beleg, der inzwischen per Lastschrift abgebucht wird", async () => {
      const { id: beleg } = await u.gebuchterBeleg("W-1");
      const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([`beleg:${beleg}`]));
      await u.bankmodul.setzeAbbuchung(ACTOR, beleg, true);
      expect(await senden(id!)).toMatchObject({ ...nichtGesendet, meldung: expect.stringContaining("nicht mehr offen") });
      expect(u.ausgefuehrt()).toEqual([]);
    });

    it("zwei Raten, die nach einer anderen Zahlung zusammen zu viel wären: nur eine geht hinaus", async () => {
      const { id: beleg } = await u.gebuchterBeleg("W-2");
      await u.z.belegzahlungSpeichern(ACTOR, { documentId: beleg, betrag: 5_000, zweck: "Rate", faellig: null, notiz: "" });
      const rate = async () => (await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([`beleg:${beleg}`])))[0]!;
      const [erste, zweite] = [await rate(), await rate()];
      await zuordnen(4_000, { kind: "document", documentId: beleg });
      expect(await senden(erste)).toMatchObject({ ...nichtGesendet, meldung: expect.stringContaining("schon einen Auftrag an die Bank") });
      await u.z.auftragAbbrechen(ACTOR, { id: erste });
      expect(await senden(zweite)).toMatchObject({ art: "fertig", stand: "angenommen" });
      expect(u.ausgefuehrt().flatMap((a) => a.zahlungen.map((z) => z.betrag))).toEqual(["69.00"]);
    });

    it("ein Termin, der noch kommt, ist nicht schon bezahlt, wenn vorher eine gleich hohe Rate abging", async () => {
      const { id: beleg } = await u.gebuchterBeleg("W-3");
      const key = `beleg:${beleg}`;
      await u.z.belegzahlungSpeichern(ACTOR, { documentId: beleg, betrag: 5_950, zweck: "Rate 2", faellig: null, notiz: "" });
      const termin = targetTagAb(addDays(u.heute, 20));
      const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([key], { executionDate: termin }));
      expect(await senden(id!)).toMatchObject({ stand: "angenommen" });
      await zuordnen(5_950, { kind: "document", documentId: beleg });
      const zeile = (await u.z.vorbereiteteZahlungen()).find((z) => z.key === key)!;
      expect(zeile).toMatchObject({ beleg: { offen: 5_950, unterwegs: 5_950 }, problem: expect.stringContaining("schon einen Auftrag") });
      // Auch auf den anderen Wegen nicht, solange der Termin läuft
      const bar = (weg: "kasse" | "privat", amount: number) => u.z.belegzahlungErfassen(ACTOR, { documentId: beleg, weg, date: u.heute, amount }, u.heute);
      for (const weg of ["kasse", "privat"] as const) await expect(bar(weg, 100)).rejects.toThrow(/läuft schon ein Auftrag an die Bank über 59,50\s€/);
      const darlehen = { loanId: crypto.randomUUID(), documentId: beleg, date: u.heute, amount: 100 };
      await expect(u.z.belegUeberErfassen(ACTOR, darlehen, u.heute)).rejects.toThrow(/läuft schon ein Auftrag an die Bank über 59,50\s€/);
      expect(await u.z.belegGirocodeZuZahlen("inhaber", beleg, u.heute)).toMatchObject({
        problem: expect.stringContaining("Verwirf ihn oder kläre ihn"),
        varianten: [],
      });
    });

    it("sagt am Auftrag, wenn am Beleg inzwischen weniger offen ist, als er zahlt", async () => {
      const { id: beleg } = await u.gebuchterBeleg("W-4");
      const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([`beleg:${beleg}`]));
      expect((await u.stand(id!)).posten[0]!.anders).toBeUndefined();
      await zuordnen(4_000, { kind: "document", documentId: beleg });
      expect((await u.stand(id!)).posten[0]!.anders).toMatch(/nur noch 79,00\s€ offen\. Verwirf den Auftrag/);
    });
  });

  it("ohne Termin gilt der Tag der Freigabe: Die zweite Person sendet auch am nächsten Tag, und der neue Tag steht dabei", async () => {
    const id = await u.anlegen("Anna Meier", ANNA, {}, 8_765);
    const morgen = addDays(u.heute, 1);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${morgen}T09:00:00Z`) });
    expect(await u.stand(id)).toMatchObject({ ausfuehrung: morgen, verschobenVon: u.heute });
    u.bank.zustand.zahlungen.naechsteAntwortVerlieren = "auftrag";
    expect(await u.z.auftragSenden(KOLLEGIN, id)).toMatchObject({ stand: "unklar" });
    // Auch die Frist zum Klären zählt ab der Freigabe
    const ab = addDays(targetTagAb(addDays(targetTagAb(morgen), 1)), 1);
    expect(await u.stand(id)).toMatchObject({ ausfuehrung: morgen, verschobenVon: u.heute, klaerbarAb: ab });
    await u.umsaetzeBis(addDays(ab, -1));
    await expect(klaeren(id, new Date(`${ab}T10:00:00Z`))).rejects.toThrow(`Rufe zuerst am ${datumText(ab)}`);
    await u.umsaetzeBis(ab);
    await klaeren(id, new Date(`${ab}T10:00:00Z`));
  });

  it("ein Termin, der vorbei ist, geht nicht mehr hinaus", async () => {
    const termin = targetTagAb(addDays(u.heute, 3));
    const id = await u.anlegen("Anna Meier", ANNA, { executionDate: termin }, 8_766);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${addDays(termin, 1)}T09:00:00Z`) });
    await expect(u.z.auftragSenden(KOLLEGIN, id)).rejects.toThrow("Der Ausführungstag ist vorbei");
  });

  it.each(["abgelehnt", "abgebrochen"] as const)("eine Umbuchung steht nach „%s“ genau einmal wieder da und hat nur diesen Weg zurück", async (stand) => {
    const { id: nachKontoId } = await u.bankmodul.createAccount(ACTOR, {
      name: `Ziel ${stand}`,
      iban: { abgelehnt: "DE27100777770209299700", abgebrochen: "DE12500105170648489890" }[stand],
    });
    const umbuchung = { id: null, vonKontoId: u.konto, nachKontoId, betrag: 700, faellig: null, zweck: "", notiz: "" };
    const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([`eigen:${await u.z.umbuchungSpeichern(ACTOR, umbuchung)}`]));
    if (stand === "abgelehnt") {
      u.bank.zustand.zahlungen.naechsterAuftrag = { code: 9110, text: "Limit überschritten" };
      await u.z.auftragSenden(ACTOR, id!);
    } else await u.z.auftragAbbrechen(ACTOR, { id: id! });
    const posten = (await u.z.erzeugteUeberweisungen(u.z.erzeugtFilterSchema.parse({}))).find((p) => p.nachKontoId === nachKontoId)!;
    expect(posten.auftrag).toBe(stand);
    expect([nochmalUeber(posten), vermerke(posten)]).toEqual(["vorbereitet", []]);
    expect((await u.z.vorbereiteteZahlungen()).filter((z) => z.nachKontoId === nachKontoId)).toHaveLength(1);
  });

  it("legt mehrere Ausführungstage zusammen an oder gar nicht", async () => {
    const morgen = targetTagAb(addDays(u.heute, 5));
    const keys = [await u.vorbereiten("Anna Meier", ANNA, 100), await u.vorbereiten("Carl Beispiel", CARL, 200, { faellig: morgen })];
    const eingabe = await u.eingabe(keys, { terminJeZahlung: true });
    await u.sql.unsafe(`create function test_termin_scheitert() returns trigger language plpgsql as $$ begin raise exception 'zweiter Tag'; end $$;
      create trigger test_termin before insert on openbuch_zahlungsauftraege for each row when (new.art = 'termin') execute function test_termin_scheitert()`);
    await expect(u.z.auftraegeAnlegen(ACTOR, eingabe)).rejects.toThrow();
    await u.sql.unsafe("drop trigger test_termin on openbuch_zahlungsauftraege; drop function test_termin_scheitert()");
    expect(await u.sql`select 1 from openbuch_zahlungsauftraege where schluessel = ${eingabe.schluessel}`).toHaveLength(0);
    expect((await u.z.vorbereiteteZahlungen()).filter((z) => keys.includes(z.key))).toHaveLength(2);
    expect(await u.z.auftraegeAnlegen(ACTOR, eingabe)).toHaveLength(2);
  });

  it("fragt nach, wenn der Bericht der Bank eine Überweisung nicht nennt, statt „Name passt“ zu sagen", async () => {
    const keys = [await u.vorbereiten("Anna Meier", ANNA, 100), await u.vorbereiten("Dora Muster", NEUE_IBAN, 200)];
    u.zahlungen.bericht = ([erste]) =>
      `<Document><CstmrPmtStsRpt><OrgnlGrpInfAndSts><GrpSts>RVCM</GrpSts></OrgnlGrpInfAndSts><OrgnlPmtInfAndSts><TxInfAndSts><OrgnlEndToEndId>${erste!.endToEndId}</OrgnlEndToEndId><TxSts>RCVC</TxSts></TxInfAndSts></OrgnlPmtInfAndSts></CstmrPmtStsRpt></Document>`;
    const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe(keys));
    const schritt = await u.z.auftragSenden(ACTOR, id!);
    if (schritt.art !== "abgleich") throw new Error(JSON.stringify(schritt));
    expect(schritt.abgleich.posten.map((p) => p.ergebnis).sort()).toEqual(["gleich", "nicht_moeglich"]);
    expect(u.ausgefuehrt()).toEqual([]);
    await u.z.auftragAbbrechen(ACTOR, { id: id!, vorgang: schritt.vorgang });
  });

  describe("„Diesen Namen übernehmen“", () => {
    it("ändert bei einer Steuer den Empfänger im Zahlungsweg", async () => {
      const weg = { steuer: "est", ueberweisung: true, ab: "2026-01-01", empfaenger: "Berta", iban: BERTA, kennung: "198", betrag: 5_000, soli: 0 };
      await u.z.steuerwegSpeichern(ACTOR, u.z.steuerwegSchema.parse(weg));
      const zeile = async () => (await u.z.vorbereiteteZahlungen()).find((x) => x.key.startsWith("steuer:est:"));
      const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([(await zeile())!.key]));
      const schritt = await u.z.auftragSenden(ACTOR, id!);
      if (schritt.art !== "abgleich") throw new Error(JSON.stringify(schritt));
      const [posten] = schritt.abgleich.posten;
      expect(posten).toMatchObject({ nameLautBank: "Berta Handels GmbH", uebernehmbar: true });
      await u.z.bankNamenUebernehmen(ACTOR, { id: id!, endToEndId: posten!.endToEndId, vorgang: schritt.vorgang });
      expect(await zeile()).toMatchObject({ empfaenger: "Berta Handels GmbH", iban: BERTA });
      await u.sql`delete from openbuch_steuerwege`;
    });

    it("bietet es nicht an, wo es nicht geht, und beendet den laufenden Dialog dann nicht", async () => {
      const { createAccount } = u.bankmodul;
      const ziel = await createAccount(ACTOR, { name: "Tagesgeld", iban: BERTA });
      const umbuchung = { id: null, vonKontoId: u.konto, nachKontoId: ziel.id, betrag: 700, faellig: null, zweck: "", notiz: "" };
      const key = `eigen:${await u.z.umbuchungSpeichern(ACTOR, umbuchung)}`;
      const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([key]));
      const schritt = await u.z.auftragSenden(ACTOR, id!);
      if (schritt.art !== "abgleich") throw new Error(JSON.stringify(schritt));
      const [posten] = schritt.abgleich.posten;
      expect(posten).toMatchObject({ uebernehmbar: false });
      await expect(u.z.bankNamenUebernehmen(ACTOR, { id: id!, endToEndId: posten!.endToEndId, vorgang: schritt.vorgang })).rejects.toThrow("nicht ändern");
      expect(await u.weiter(await u.weiter(schritt, { bestaetigt: true }))).toMatchObject({ stand: "angenommen" });
    });
  });

  it("zeigt der freigebenden Person jeden Empfänger mit Hinweisen, den Verzicht auf den Namensabgleich und den Plan", async () => {
    const { kontakt } = await u.gebuchterBeleg("P-4");
    await u.sql`update contacts set iban = ${NEUE_IBAN}, bankverbindungen = '[]' where id = ${kontakt}`;
    const keys = [await u.vorbereiten("Druckerei Lohse", NEUE_IBAN, 300, { contactId: kontakt }), await u.vorbereiten("Anna Meier", ANNA, 200)];
    const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe(keys, { ohneAbgleich: true }));
    expect(await u.stand(id!)).toMatchObject({
      ohneAbgleich: true,
      plan: null,
      posten: [
        { empfaenger: "Anna Meier", iban: ANNA, betrag: 200, hinweise: [] },
        { empfaenger: "Druckerei Lohse", iban: NEUE_IBAN, betrag: 300, hinweise: [expect.stringContaining("davor eine andere")] },
      ],
    });
    const ab = `${Number(u.heute.slice(0, 4)) + 1}-02-01`;
    const { createContact } = await import("../stammdaten/index.ts");
    const leer = { kundennummer: "", strasse: "", plz: "", ort: "", land: "DE", email: "", ustId: "", leitwegId: "", defaultFormat: null };
    await createContact(ACTOR, { ...leer, name: "Stadtwerke Muster", iban: NEUE_IBAN, isCustomer: false, isSupplier: true });
    const neu = { schluessel: crypto.randomUUID(), bankAccountId: u.konto, empfaenger: "Stadtwerke Muster", iban: ANNA, bic: "", betrag: 900, zweck: "Abo" };
    const dauer = await u.z.dauerauftragEinrichten(ACTOR, u.z.dauerauftragSchema.parse({ ...neu, ab, bis: null, rhythmus: "monatlich" }));
    expect(await u.stand(dauer)).toMatchObject({
      plan: { ab, einheit: "M", turnus: 1, tag: 1 },
      posten: [{ empfaenger: "Stadtwerke Muster", iban: ANNA, betrag: 900, zweck: "Abo", hinweise: [expect.stringContaining("steht eine andere IBAN")] }],
    });
  });

  describe("Freigabe durch eine zweite Person", () => {
    const grenze = (zweitePersonAb: number | null, wer = ACTOR) => u.z.sendeneinstellungSpeichern(wer, { aktiv: true, selbstBetrieben: true, zweitePersonAb });
    const gilt = async () => (await u.z.sendeneinstellung()).zweitePersonAb;

    it("lockert ein zweiter Inhaber, nie einer allein; strenger wird es sofort", async () => {
      expect(await grenze(10_000)).toEqual({ beantragt: false });
      for (const neu of [50_000, null]) {
        expect(await grenze(neu)).toEqual({ beantragt: true });
        expect(await gilt()).toBe(10_000);
        expect((await u.z.sendeneinstellungLaden()).antrag).toMatchObject({ von: ACTOR, zweitePersonAb: neu });
        await expect(u.z.grenzeEntscheiden(ACTOR, { zustimmen: true, zweitePersonAb: neu })).rejects.toThrow("anderer Inhaber");
        await u.z.grenzeEntscheiden(KOLLEGIN, { zustimmen: false, zweitePersonAb: neu });
        await expect(u.z.grenzeEntscheiden(KOLLEGIN, { zustimmen: true, zweitePersonAb: neu })).rejects.toThrow("keinen Antrag");
        expect(await gilt()).toBe(10_000);
      }
      await grenze(50_000);
      // Zugestimmt ist der Grenze, die dasteht, nicht einer, die inzwischen an ihre Stelle trat
      const gesehen = (await u.z.sendeneinstellungLaden()).antrag!.zweitePersonAb;
      await grenze(90_000);
      await expect(u.z.grenzeEntscheiden(KOLLEGIN, { zustimmen: true, zweitePersonAb: gesehen })).rejects.toThrow("hat sich gerade geändert");
      expect(await gilt()).toBe(10_000);
      await grenze(50_000);
      await u.z.grenzeEntscheiden(KOLLEGIN, { zustimmen: true, zweitePersonAb: 50_000 });
      expect(await gilt()).toBe(50_000);
      expect(await grenze(20_000)).toEqual({ beantragt: false });
      expect(await gilt()).toBe(20_000);
    });

    it("zählt zusammen, was eine Person in 24 Stunden anlegt", async () => {
      await u.sql`update "user" set locked_at = null`;
      const vorher = Number(
        (
          await u.sql`select coalesce(sum(summe), 0) as n from openbuch_zahlungsauftraege a where created_by = ${ACTOR}
        and art not in ('dauerauftrag', 'dauerauftrag_loeschen') and created_at > now() - interval '24 hours'
        and (select stand from openbuch_zahlungsauftrag_schritte s where s.auftrag_id = a.id order by nr desc limit 1)
          not in ('abgebrochen', 'abgelehnt', 'nicht_ausgefuehrt')`
        )[0]!.n,
      );
      await grenze(vorher + 10_000);
      const klein = await u.anlegen("Anna Meier", ANNA, {}, 6_000);
      expect(await u.stand(klein)).toMatchObject({ zweitePerson: false });
      const zweiter = await u.anlegen("Anna Meier", ANNA, {}, 6_001);
      expect(await u.stand(zweiter)).toMatchObject({ zweitePerson: true });
      await expect(u.z.auftragSenden(ACTOR, zweiter)).rejects.toThrow("zweite Person");
      // Verworfen zählt nicht mehr
      await u.z.auftragAbbrechen(ACTOR, { id: zweiter });
      await u.z.auftragAbbrechen(ACTOR, { id: klein });
      expect(await u.stand(await u.anlegen("Anna Meier", ANNA, {}, 6_002))).toMatchObject({ zweitePerson: false });
    });

    it("braucht ein neuer Dauerauftrag immer, auch unter der Grenze, und gilt auch für Aufträge von vor der Regel", async () => {
      const alt = await u.anlegen("Anna Meier", ANNA, {}, 99_000);
      await grenze(50_000);
      await expect(u.z.auftragSenden(ACTOR, alt)).rejects.toThrow("zweite Person");
      const ab = `${Number(u.heute.slice(0, 4)) + 1}-02-01`;
      const neu = { schluessel: crypto.randomUUID(), bankAccountId: u.konto, empfaenger: "Miete", iban: ANNA, bic: "", betrag: 100, zweck: "" };
      // Die Kollegin hat sonst nichts angelegt, unter der Grenze liegt sie also
      const dauer = await u.z.dauerauftragEinrichten(KOLLEGIN, u.z.dauerauftragSchema.parse({ ...neu, ab, bis: null, rhythmus: "monatlich" }));
      expect(await u.stand(dauer)).toMatchObject({ zweitePerson: true });
      await expect(u.z.auftragSenden(KOLLEGIN, dauer)).rejects.toThrow("zweite Person");
    });
  });

  it("meldet allen Inhabern, wenn jemand das Senden einschaltet oder die Grenze lockert, bis jeder es gelesen hat", async () => {
    const speichern = (aktiv: boolean, zweitePersonAb: number | null) =>
      u.z.sendeneinstellungSpeichern(ACTOR, { aktiv, selbstBetrieben: true, zweitePersonAb });
    const titel = async (wer: string) => (await u.bankmodul.offeneSicherheitsmeldungen(wer)).map((m) => m.titel);
    await u.sql`insert into openbuch_sicherheitsmeldungen_gelesen (meldung_id, user_id)
      select m.id, w from openbuch_sicherheitsmeldungen m, unnest(${[ACTOR, KOLLEGIN]}::text[]) w on conflict do nothing`;
    await speichern(true, null);
    expect(await titel(KOLLEGIN)).toEqual([]);
    await speichern(false, null);
    expect(await titel(KOLLEGIN)).toEqual([]);
    await speichern(true, 10_000);
    expect(await titel(KOLLEGIN)).toEqual(["Senden an die Bank eingeschaltet"]);
    await speichern(true, null);
    expect(await titel(KOLLEGIN)).toEqual(["Grenze für die zweite Person: Zustimmung nötig", "Senden an die Bank eingeschaltet"]);
    const [neueste] = await u.bankmodul.offeneSicherheitsmeldungen(KOLLEGIN);
    await u.bankmodul.sicherheitGelesen(KOLLEGIN, neueste!.id);
    expect(await titel(KOLLEGIN)).toHaveLength(1);
    expect(await titel(ACTOR)).toHaveLength(2);
  });

  it("löscht einen Dauerauftrag nur aus der Liste, die diese Person geholt hat", async () => {
    const angaben = { schluessel: crypto.randomUUID(), bankAccountId: u.konto };
    // Was die Bank zurückbekommt, nennt der Browser nicht mehr
    expect(Object.keys(u.z.dauerauftragLoeschenSchema.shape).sort()).toEqual(["bankAccountId", "referenz", "schluessel"]);
    await expect(u.z.dauerauftragLoeschen(ACTOR, { ...angaben, referenz: "1'HKEND:9:1+0'" })).rejects.toThrow("Die Liste ist veraltet");
    const ab = `${Number(u.heute.slice(0, 4)) + 1}-02-01`;
    const neu = { ...angaben, empfaenger: "Vermieterin", iban: ANNA, bic: "", betrag: 100, zweck: "", ab, bis: null, rhythmus: "monatlich" };
    await u.weiter(await u.z.auftragSenden(ACTOR, await u.z.dauerauftragEinrichten(ACTOR, u.z.dauerauftragSchema.parse(neu))));
    const liste = await u.z.dauerauftraegeAbrufen(ACTOR, u.konto);
    if (liste.art !== "liste") throw new Error(JSON.stringify(liste));
    const { referenz } = liste.dauerauftraege[0]!;
    expect(JSON.stringify(liste)).not.toContain("<Document");
    await expect(u.z.dauerauftragLoeschen(KOLLEGIN, { ...angaben, schluessel: crypto.randomUUID(), referenz })).rejects.toThrow("Die Liste ist veraltet");
  });

  it("eine Lohndatei geht nicht an eine gesperrte IBAN und nicht neben einem Auftrag her, auch nicht zugleich", async () => {
    const now = new Date("2026-10-28T08:00:00Z");
    const lohn = await u.lohnabrechnung();
    const datei = () =>
      u.z.lohndateiErzeugen(ACTOR, { abrechnungen: [{ payslipId: lohn, iban: ANNA }], bankAccountId: u.konto, executionDate: "2026-10-28" }, now);
    const eingabe = await u.eingabe([`lohn:${lohn}`], { executionDate: "2026-10-28" }, now);
    await u.z.sperren(ACTOR, { iban: ANNA, grund: "" });
    await expect(datei()).rejects.toThrow("Sperrliste");
    await u.sql`delete from openbuch_iban_sperren`;

    const ergebnis = await Promise.allSettled([u.z.auftraegeAnlegen(ACTOR, eingabe, now), datei()]);
    expect(ergebnis.map((e) => e.status).sort()).toEqual(["fulfilled", "rejected"]);

    // Legt gerade jemand einen Auftrag an, wartet die Datei auf dessen Ende, bevor sie prüft, was schon überwiesen ist
    const spaeter = await u.sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext('openbuch_ueberweisungen'))`;
      const lauf = datei().catch(() => undefined);
      const wartet = () => tx`select 1 from pg_locks l join pg_database d on d.oid = l.database
        where d.datname = current_database() and l.locktype = 'advisory' and not l.granted`;
      await vi.waitFor(async () => expect(await wartet()).toHaveLength(1), { timeout: 10_000 });
      return { lauf };
    });
    await spaeter.lauf;
  });
});
