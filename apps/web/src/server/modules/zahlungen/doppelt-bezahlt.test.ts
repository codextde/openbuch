import { addDays, targetTagAb } from "@haben/core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nochmalUeber } from "../../../openbuch/zahlungen/art.ts";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, ANNA, type Auftragsumgebung, auftragsumgebung, BERTA } from "./test-auftraege.ts";

/*
 * Jede Schuld wird auf jedem Weg bezahlt, dann passiert etwas, dann versucht jemand, sie noch einmal zu bezahlen. Die Tabellen
 * nennen, was OpenBuch dann tut:
 *   weg        steht nicht mehr in der Liste und geht auf keinem Weg hinaus
 *   sperre     geht nicht hinaus, auch nicht mit Bestätigung
 *   frage      geht nur hinaus, wenn die Person den Grund bestätigt
 *   hinweis    geht hinaus, der Grund steht dabei
 *   offen n    n Cent sind zu überweisen, und das genau einmal
 *   zu         schon das Ereignis lehnt OpenBuch ab: Bar oder privat Bezahltes muss erst zurück
 *   -          gibt es nicht:
 *              unklar bleibt nur, was OpenBuch selbst an die Bank sendet, und was am Handy scheitert, erfährt es nicht;
 *              eine andere Nummer hat nur ein Beleg, eine Berichtigung nur die Voranmeldung, ein neuer Lohn heißt „neu“;
 *              den Betrag geben Abrechnung und Voranmeldung vor; eine freie Überweisung wird gelöscht statt storniert und
 *              keiner Schuld zugeordnet; zurück kommt nur, was OpenBuch überwiesen hat
 * zurueck: Die Bank hat ausgeführt, das Geld kam zurück, und Abbuchung und Rückgabe sind miteinander verrechnet.
 * Die letzten Spalten korrigieren einen festgeschriebenen Lohn: naechster verrechnet 40 € mehr mit dem nächsten Lohn, getrennt
 * zahlt sie gleich nach, zweimal tut das zweimal, gleich trägt einen Sachbezug nach und zahlt dasselbe aus. Bei den letzten zwei
 * geht es danach um einen späteren Lohn: pfaendung trägt eine monatliche Pfändung von 40 € nach, die auch der November abzieht;
 * vorschuss zahlt 700 € extra aus, die November und Dezember zurückzahlen, und korrigiert dann den November.
 */

const EREIGNISSE = ["nichts", "storniert", "neu", "berichtigt", "teil", "betrag", "abgebucht", "zugeordnet", "unklar", "abgelehnt", "zurueck"] as const;
const KORREKTUREN = ["naechster", "getrennt", "zweimal", "gleich", "pfaendung", "vorschuss"] as const;
type Korrektur = (typeof KORREKTUREN)[number];
type Angabe = { lohnart: string; betrag: number };
type Ereignis = (typeof EREIGNISSE)[number] | Korrektur;
type Weg = "Datei" | "Lohnseite" | "Auftrag" | "Termin" | "Dauerauftrag" | "GiroCode" | "Kasse" | "Privat" | "Vermerk";
type Art = "beleg" | "lohn" | "ust" | "est" | "frei";

const TEIL = 4_000;
const VORSCHUSS = 70_000;

const TABELLEN: Record<Art, string> = {
  // Rechnung über 119,00 €. neu: storniert und noch einmal hochgeladen; berichtigt: dabei mit anderer Rechnungsnummer
  beleg: `
                  nichts       storniert  neu          berichtigt   teil        betrag      abgebucht  zugeordnet  unklar   abgelehnt    zurueck
    Datei         frage        weg        frage        frage        frage       frage       frage      weg         -        offen_11900  offen_11900
    Auftrag       sperre       weg        sperre       frage        sperre      sperre      sperre     weg         sperre   offen_11900  offen_11900
    Termin        sperre       weg        sperre       frage        sperre      sperre      sperre     weg         sperre   offen_11900  offen_11900
    Dauerauftrag  hinweis      weg        hinweis      hinweis      offen_7900  offen_5000  frage      weg         hinweis  offen_11900  -
    GiroCode      offen_11900  weg        offen_11900  offen_11900  offen_7900  offen_5000  frage      weg         -        -            -
    Kasse         weg          zu         zu           zu           zu          weg         weg        zu          -        offen_11900  -
    Privat        weg          zu         zu           zu           zu          weg         weg        zu          -        offen_11900  -
  `,
  lohn: `
                  nichts       storniert  neu          berichtigt  teil         betrag  abgebucht  zugeordnet  unklar   abgelehnt    zurueck      naechster  getrennt    zweimal     gleich       pfaendung    vorschuss
    Datei         weg          weg        weg          -           weg          -       weg        weg         -        offen_50000  offen_50000  weg        offen_4000  offen_8000  weg          offen_42000  offen_34000
    Lohnseite     weg          weg        weg          -           weg          -       weg        weg         -        offen_50000  offen_50000  weg        offen_4000  offen_8000  weg          offen_42000  offen_34000
    Auftrag       weg          weg        weg          -           weg          -       weg        weg         weg      offen_50000  offen_50000  weg        offen_4000  offen_8000  weg          offen_42000  offen_34000
    Termin        weg          weg        weg          -           weg          -       weg        weg         weg      offen_50000  offen_50000  weg        offen_4000  offen_8000  weg          offen_42000  offen_34000
    Dauerauftrag  hinweis      weg        hinweis      -           offen_46000  -       frage      weg         hinweis  offen_50000  -            weg        offen_4000  offen_8000  hinweis      offen_42000  offen_34000
    GiroCode      offen_50000  weg        offen_50000  -           offen_46000  -       frage      weg         -        -            -            weg        offen_4000  offen_8000  offen_50000  offen_42000  offen_34000
    Kasse         weg          weg        weg          -           zu           -       weg        zu          -        offen_50000  -            weg        offen_4000  offen_8000  weg          offen_42000  offen_34000
    Vermerk       weg          weg        weg          -           weg          -       weg        weg         -        offen_50000  -            weg        offen_4000  offen_8000  weg          offen_42000  offen_34000
  `,
  ust: `
                  nichts       storniert  neu          berichtigt  teil         betrag  abgebucht  zugeordnet  unklar   abgelehnt    zurueck
    Datei         weg          weg        weg          offen_4000  weg          -       weg        weg         -        offen_19000  offen_19000
    Auftrag       weg          weg        weg          offen_4000  weg          -       weg        weg         weg      offen_19000  offen_19000
    Termin        weg          weg        weg          offen_4000  weg          -       weg        weg         weg      offen_19000  offen_19000
    Dauerauftrag  hinweis      weg        hinweis      offen_4000  offen_15000  -       frage      weg         hinweis  offen_19000  -
    GiroCode      offen_19000  weg        offen_19000  offen_4000  offen_15000  -       frage      weg         -        -            -
    Vermerk       weg          weg        weg          offen_4000  weg          -       weg        weg         -        offen_19000  -
  `,
  est: `
                  nichts       storniert  neu          berichtigt  teil         betrag       abgebucht  zugeordnet  unklar   abgelehnt    zurueck
    Datei         weg          weg        weg          -           weg          weg          weg        weg         -        offen_30000  offen_30000
    Auftrag       weg          weg        weg          -           weg          weg          weg        weg         weg      offen_30000  offen_30000
    Termin        weg          weg        weg          -           weg          weg          weg        weg         weg      offen_30000  offen_30000
    Dauerauftrag  hinweis      weg        hinweis      -           offen_26000  offen_20000  frage      weg         hinweis  offen_30000  -
    GiroCode      offen_30000  weg        offen_30000  -           offen_26000  offen_20000  frage      weg         -        -            -
    Vermerk       weg          weg        weg          -           weg          weg          weg        weg         -        offen_30000  -
  `,
  // neu: dieselbe Überweisung noch einmal vorbereitet; berichtigt: mit anderem Zweck; betrag: mit anderem Betrag
  frei: `
                  nichts      storniert  neu    berichtigt  teil  betrag      abgebucht  zugeordnet  unklar   abgelehnt    zurueck
    Datei         weg         -          frage  hinweis     -     offen_7000  weg        weg         -        offen_9000   offen_9000
    Auftrag       weg         -          frage  hinweis     -     offen_7000  weg        weg         weg      offen_9000   offen_9000
    Termin        weg         -          frage  hinweis     -     offen_7000  weg        weg         weg      offen_9000   offen_9000
    Dauerauftrag  hinweis     -          frage  hinweis     -     offen_7000  frage      frage       hinweis  offen_9000   -
    GiroCode      offen_9000  -          frage  offen_9000  -     offen_7000  frage      frage       -        -            -
    Vermerk       weg         -          frage  hinweis     -     offen_7000  weg        weg         -        offen_9000   -
  `,
};

/** Was der Weg an der Bank vorbei bezahlt, erfährt OpenBuch erst aus dem Kontoauszug: Nur hier geht etwas ohne Frage doppelt hinaus */
const UNBEMERKT: readonly Weg[] = ["GiroCode", "Dauerauftrag"];

interface Zelle {
  art: Art;
  weg: Weg;
  ereignis: Ereignis;
  erwartet: string;
}

const zellen: Zelle[] = Object.entries(TABELLEN).flatMap(([art, tabelle]) =>
  tabelle
    .trim()
    .split("\n")
    .slice(1)
    .flatMap((zeile) => {
      const [weg, ...felder] = zeile.trim().split(/\s+/);
      return felder.map((erwartet, i) => ({ art: art as Art, weg: weg as Weg, ereignis: [...EREIGNISSE, ...KORREKTUREN][i]!, erwartet }));
    }),
);

interface Schuld {
  key: string;
  iban: string;
  betrag: number;
  /** Kennung der Quelle: Beleg, Abrechnung, Voranmeldung */
  id: string;
}

const LOHN_AM = "2026-10-28";
const EST_AM = "2026-11-20";

describe.skipIf(!testDatabaseUrl)("Nichts geht zweimal hinaus: jeder Weg, jedes Ereignis, jede Schuld (Postgres, nachgebaute Bank)", () => {
  let u: Auftragsumgebung;
  let belege: typeof import("../belege/index.ts");
  let lohn: typeof import("../lohn/index.ts");
  beforeAll(async () => {
    u = await auftragsumgebung();
    belege = await import("../belege/index.ts");
    lohn = await import("../lohn/index.ts");
  }, 120_000);
  afterAll(() => u?.schliessen());
  afterEach(() => void vi.useRealTimers());
  beforeEach(async () => {
    lohnTag = LOHN_AM;
    await leeren(u.sql)`truncate openbuch_zahlungsauftrag_schritte, openbuch_zahlungsauftraege, openbuch_ueberweisung_posten, openbuch_ueberweisung_vermerke,
      openbuch_ueberweisungen, openbuch_zahlung_erledigt, openbuch_lohn_korrekturen, openbuch_lohnangaben, openbuch_mitarbeiter_versionen, openbuch_steuerwege, openbuch_ust_ersetzt, openbuch_belegzahlungen, openbuch_lohn_barzahlungen,
      sepa_transfer_items, sepa_payslip_items, sepa_transfers, allocations, bank_transactions, bank_pending_transactions, cash_entries, write_offs, vat_returns, vat_items_since,
      payslip_cancellations, payslips, journal_lines, journal_entries, document_cancellations, document_amounts, documents, contact_versions, contacts cascade`;
    await u.zuruecksetzen();
    await u.sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      select ${u.konto}, 'umsaetze.csv', 'matrix', 'csv', 0, 0 where not exists (select 1 from bank_imports)`;
  });

  /** Lohn und Vorauszahlung hängen am Kalender und laufen deshalb an einem festen Tag */
  let lohnTag = LOHN_AM; // let: Bei einem späteren Lohn ist es schon Dezember
  const tagFuer = (art: Art) => (art === "lohn" ? lohnTag : art === "est" ? EST_AM : u.heute);
  const zeitpunkt = (art: Art) => (tagFuer(art) === u.heute ? new Date() : new Date(`${tagFuer(art)}T08:00:00Z`));
  const liste = (art: Art) => u.z.vorbereiteteZahlungen(zeitpunkt(art));

  const freie = async (teil: object = {}): Promise<Schuld> => {
    const felder = { id: null, empfaenger: "Vermieterin", iban: BERTA, betrag: 9_000, zweck: "Miete", faellig: null, ...teil };
    const id = await u.z.freieUeberweisungSpeichern(ACTOR, u.z.freieUeberweisungSchema.parse(felder));
    return { key: `frei:${id}`, iban: BERTA, betrag: felder.betrag, id };
  };
  const voranmeldung = async (month: number, kz83: number, berichtigt: string | null = null): Promise<string> =>
    (
      await u.sql`insert into vat_returns (year, month, kz81, kz83, status, source, berichtigt, corrects_id, sent_at, locked_at)
      values (2026, ${month}, ${kz83 * 5}, ${kz83}, 'sent', 'manuell', ${berichtigt !== null}, ${berichtigt}, now(), now()) returning id`
    )[0]!.id;
  const estWeg = (betrag: number, ueberweisung = true) =>
    u.z.steuerwegSpeichern(
      ACTOR,
      u.z.steuerwegSchema.parse({ steuer: "est", ueberweisung, ab: "2026-01-01", empfaenger: "Finanzamt", iban: BERTA, kennung: "198/113", betrag }),
    );

  const anlegen: Record<Art, () => Promise<Schuld>> = {
    beleg: async () => {
      const { id } = await u.gebuchterBeleg("RE-4711");
      return { key: `beleg:${id}`, iban: ANNA, betrag: 11_900, id };
    },
    lohn: async () => {
      const id = await u.lohnabrechnung();
      return { key: `lohn:${id}`, iban: ANNA, betrag: 50_000, id };
    },
    ust: async () => {
      const weg = { steuer: "ust", ueberweisung: true, ab: "2026-01-01", empfaenger: "Finanzamt", iban: BERTA, kennung: "198/113" };
      await u.z.steuerwegSpeichern(ACTOR, u.z.steuerwegSchema.parse(weg));
      const id = await voranmeldung(9, 19_000);
      return { key: `steuer:ust:${id}`, iban: BERTA, betrag: 19_000, id };
    },
    est: async () => {
      await estWeg(30_000);
      return { key: "steuer:est:2026-12-10", iban: BERTA, betrag: 30_000, id: "" };
    },
    frei: () => freie(),
  };

  const auswahl = async (art: Art, key: string, teil: object = {}) => u.eingabe([key], { executionDate: tagFuer(art), ...teil }, zeitpunkt(art));
  const datei = async (art: Art, key: string, teil: object = {}) =>
    u.z.ueberweisungsdateiErzeugen(ACTOR, u.z.auswahlSchema.parse(await auswahl(art, key, teil)), zeitpunkt(art));

  async function senden(id: string, art: Art, ereignis: Ereignis) {
    if (ereignis === "abgelehnt") u.bank.zustand.zahlungen.naechsterAuftrag = { code: 9110, text: "Limit überschritten" };
    if (ereignis === "unklar") u.bank.zustand.zahlungen.naechsteAntwortVerlieren = "auftrag";
    let schritt = await u.z.auftragSenden(ACTOR, id, zeitpunkt(art)); // let: Die Bank fragt nach dem Namen und nach der Freigabe
    if (schritt.art === "abgleich") schritt = await u.weiter(schritt, { bestaetigt: true });
    if (schritt.art === "tan") schritt = await u.weiter(schritt);
    expect(schritt).toMatchObject({ art: "fertig", stand: { abgelehnt: "abgelehnt", unklar: "unklar" }[ereignis as string] ?? "angenommen" });
  }
  const auftrag = async (art: Art, key: string, ereignis: Ereignis = "nichts", teil: object = {}) => {
    const [id] = await u.z.auftraegeAnlegen(ACTOR, await auswahl(art, key, teil), zeitpunkt(art));
    await senden(id!, art, ereignis);
  };

  /** Was der erzeugten Datei widerfährt, sagt die Person selbst */
  const nichtHochgeladen = async (art: Art) => {
    const [posten] = await u.z.erzeugteUeberweisungen(u.z.erzeugtFilterSchema.parse({}));
    await u.z.ausfuehrungVermerken(ACTOR, { endToEndId: posten!.endToEndId, vermerk: "nicht_ausgefuehrt" }, zeitpunkt(art));
  };
  const kasseFuellen = () => u.bankmodul.eroeffneKasse(ACTOR, { date: "2026-01-02", amount: 100_000 }, u.heute);

  const zahlen: Record<Weg, (art: Art, s: Schuld, ereignis: Ereignis) => Promise<void>> = {
    Datei: async (art, s, ereignis) => {
      await datei(art, s.key);
      if (ereignis === "abgelehnt") await nichtHochgeladen(art);
    },
    Lohnseite: async (art, s, ereignis) => {
      await u.z.lohndateiErzeugen(ACTOR, { abrechnungen: [{ payslipId: s.id, iban: s.iban }], bankAccountId: u.konto, executionDate: LOHN_AM }, zeitpunkt(art));
      if (ereignis === "abgelehnt") await nichtHochgeladen(art);
    },
    Auftrag: (art, s, ereignis) => auftrag(art, s.key, ereignis),
    Termin: (art, s, ereignis) => auftrag(art, s.key, ereignis, { executionDate: targetTagAb(addDays(tagFuer(art), 9)) }),
    Dauerauftrag: async (art, s, ereignis) => {
      const plan = { ab: addDays(u.heute, 5), bis: null, rhythmus: "monatlich", schluessel: crypto.randomUUID(), bankAccountId: u.konto };
      const neu = u.z.dauerauftragSchema.parse({ ...plan, empfaenger: "Empfänger", iban: s.iban, bic: "", betrag: s.betrag, zweck: "" });
      await senden(await u.z.dauerauftragEinrichten(ACTOR, neu), art, ereignis);
    },
    // Das Handy bezahlt, was der Code nennt; OpenBuch erfährt es nicht
    GiroCode: async (art, s) => {
      if (tagFuer(art) === u.heute) expect(await u.z.zahlungGirocode(s.key)).toMatchObject({ iban: s.iban, betrag: s.betrag, warnung: null });
    },
    Kasse: async (art, s, ereignis) => {
      await kasseFuellen();
      if (art === "lohn") {
        const { cashEntryId } = await u.z.lohnBarAuszahlen(ACTOR, { payslipId: s.id, date: LOHN_AM }, LOHN_AM);
        if (ereignis === "abgelehnt") await u.bankmodul.reverseCashEntry(ACTOR, cashEntryId, u.heute);
        return;
      }
      const { id } = await u.z.belegzahlungErfassen(ACTOR, { documentId: s.id, weg: "kasse", date: u.heute, amount: s.betrag }, u.heute);
      if (ereignis === "abgelehnt") await u.bankmodul.storniereBelegzahlung(ACTOR, id, u.heute);
    },
    Privat: async (_, s, ereignis) => {
      const { id } = await u.z.belegzahlungErfassen(ACTOR, { documentId: s.id, weg: "privat", date: u.heute, amount: s.betrag }, u.heute);
      if (ereignis === "abgelehnt") await u.bankmodul.storniereBelegzahlung(ACTOR, id, u.heute);
    },
    Vermerk: async (art, s, ereignis) => {
      await u.z.alsUeberwiesenVermerken(ACTOR, { key: s.key, betrag: s.betrag }, zeitpunkt(art));
      if (ereignis === "abgelehnt") await u.z.erledigtZuruecknehmen(ACTOR, s.key);
    },
  };

  /** Abbuchung ohne Referenz, wie sie manche Bank meldet */
  const abbuchung = async (art: Art, s: Schuld, betrag = s.betrag): Promise<string> =>
    (
      await u.sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
      values (${u.konto}, (select id from bank_imports limit 1), ${tagFuer(art)}, ${-betrag}, 'Empfänger', ${s.iban}, 'ohne Referenz', ${crypto.randomUUID()}) returning id`
    )[0]!.id;
  const zuordnen = async (art: Art, s: Schuld, betrag = s.betrag) => {
    const wozu = {
      beleg: { kind: "document", documentId: s.id },
      lohn: { kind: "lohn" },
      ust: { kind: "ustva", vatReturnId: s.id },
      est: { kind: "steuer", steuer: { art: "est", jahr: 2026, posten: "steuer" } },
      frei: { kind: "privat" },
    }[art];
    await u.bankmodul.allocate(ACTOR, { ...wozu, transactionId: await abbuchung(art, s, betrag), amount: -betrag } as never);
  };

  const storno = async (art: Art, s: Schuld) => {
    if (art === "beleg") await belege.cancelDocument(ACTOR, s.id, { reason: "Falsch", allocationIds: [] }, u.heute);
    if (art === "lohn") await lohn.stornieren(ACTOR, { id: s.id, grund: "Falsch" }, LOHN_AM);
    if (art === "ust") await u.sql`insert into openbuch_ust_ersetzt (vat_return_id, ersetzt, created_by) values (${s.id}, true, ${ACTOR})`;
    if (art === "est") await estWeg(30_000, false);
  };

  /** Korrigiert den Lohn; was an OpenBuch vorbei bezahlt ist, sagt die Person dazu */
  const korrigieren = async (s: Schuld, verrechnung: "naechster_lohn" | "getrennt", neu: Angabe[], altBezahlt: boolean): Promise<Schuld> => {
    await lohn.korrigieren(ACTOR, { id: s.id, neu, grund: "Auslagen vergessen", verrechnung, gegengeprueft: true, altBezahlt }, LOHN_AM);
    const id = await u.lohnabrechnung();
    expect(id).not.toBe(s.id);
    return { ...s, id, key: `lohn:${id}` };
  };
  const auslagen: Angabe = { lohnart: "auslagen", betrag: TEIL };

  /** Schreibt den Lohn eines späteren Monats fest; ab da ist es dessen Zahltag */
  const spaetererLohn = async (month: 11 | 12): Promise<Schuld> => {
    lohnTag = `2026-${month}-28`;
    vi.setSystemTime(zeitpunkt("lohn"));
    await lohn.abrechnen(ACTOR, { year: 2026, month, zahltag: lohnTag });
    const [entwurf] = await u.sql<{ id: string }[]>`select id from payslips where locked_at is null`;
    await lohn.festschreiben(ACTOR, { id: entwurf!.id }, lohnTag);
    return gueltiger(month);
  };
  const gueltiger = async (month: number): Promise<Schuld> => {
    const [p] = await u.sql<{ id: string; betrag: number }[]>`select id, auszahlung::int as betrag from payslips p
      where month = ${month} and locked_at is not null and not exists (select 1 from payslip_cancellations c where c.payslip_id = p.id)`;
    return { ...p!, key: `lohn:${p!.id}`, iban: ANNA };
  };

  /** Gibt die Schuld zurück, wenn danach eine andere dasteht */
  const passieren: Partial<Record<Ereignis, (art: Art, s: Schuld) => Promise<Schuld | undefined>>> = {
    // Eine freie Überweisung steht danach unter neuem Schlüssel da, mit „Noch einmal überweisen“ oder von selbst, aber nur einmal
    abgelehnt: async (art, s) => {
      if (art !== "frei") return;
      const [posten] = await u.z.erzeugteUeberweisungen(u.z.erzeugtFilterSchema.parse({}));
      if (posten && nochmalUeber(posten) === "frei") await freie();
      const zeilen = await liste(art);
      expect(zeilen).toHaveLength(1);
      return { ...s, key: zeilen[0]!.key };
    },
    zurueck: async (art, s) => {
      const [posten] = await u.z.erzeugteUeberweisungen(u.z.erzeugtFilterSchema.parse({}));
      const umsatz = async (betrag: number, zweck: string): Promise<string> =>
        (
          await u.sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
          values (${u.konto}, (select id from bank_imports limit 1), ${u.heute}, ${betrag}, 'Empfänger', ${s.iban}, ${zweck}, ${crypto.randomUUID()}) returning id`
        )[0]!.id;
      const transactionId = await umsatz(-posten!.betrag, `Zahlung ${posten!.endToEndId}`);
      const counterTransactionId = await umsatz(posten!.betrag, "Rückgabe, Konto erloschen");
      await u.bankmodul.neutralizeTransactions(ACTOR, { transactionId, counterTransactionId, note: "Zurückgekommen" });
      return passieren.abgelehnt!(art, s);
    },
    storniert: (art, s) => storno(art, s).then(() => undefined),
    neu: async (art, s) => {
      if (art === "frei") return freie();
      await storno(art, s);
      if (art !== "ust") return anlegen[art]();
      // Als Monat angemeldet war falsch, es gilt das Quartal mit derselben Zahllast
      const id = await voranmeldung(43, 19_000);
      return { ...s, id, key: `steuer:ust:${id}` };
    },
    berichtigt: async (art, s) => {
      if (art === "frei") return freie({ zweck: "Kaution" });
      if (art === "ust") {
        const id = await voranmeldung(9, 19_000 + TEIL, s.id);
        return { ...s, id, key: `steuer:ust:${id}`, betrag: TEIL };
      }
      await storno(art, s);
      const { id } = await u.gebuchterBeleg("RE-4717");
      return { ...s, id, key: `beleg:${id}` };
    },
    teil: (art, s) => zuordnen(art, s, TEIL).then(() => undefined),
    betrag: async (art, s) => {
      if (art === "frei") return freie({ betrag: 7_000 });
      if (art === "est") await estWeg(20_000);
      else await u.z.belegzahlungSpeichern(ACTOR, { documentId: s.id, betrag: 5_000, zweck: "", faellig: null, notiz: "" });
    },
    abgebucht: (art, s) => abbuchung(art, s).then(() => undefined),
    zugeordnet: (art, s) => zuordnen(art, s).then(() => undefined),
    naechster: (_, s) => korrigieren(s, "naechster_lohn", [auslagen], true),
    getrennt: (_, s) => korrigieren(s, "getrennt", [auslagen], true),
    zweimal: async (_, s) => korrigieren(await korrigieren(s, "getrennt", [auslagen], true), "getrennt", [auslagen], false),
    gleich: (_, s) => korrigieren(s, "getrennt", [{ lohnart: "sachbezug", betrag: TEIL }], true),
    pfaendung: async (_, s) => {
      const [{ id: employeeId }] = (await u.sql`select employee_id as id from payslips where id = ${s.id}`) as unknown as [{ id: string }];
      await lohn.saveLohnangabe(ACTOR, { employeeId, lohnart: "nettoabzug", bezeichnung: "Pfändung", betrag: TEIL, von: "2026-11", intervall: "monatlich" });
      await korrigieren(s, "naechster_lohn", [{ lohnart: "nettoabzug", betrag: TEIL }], true);
      return spaetererLohn(11);
    },
    vorschuss: async (art, s) => {
      const oktober = await korrigieren(s, "getrennt", [{ lohnart: "vorschuss", betrag: VORSCHUSS }], true);
      await datei(art, oktober.key);
      const november = await spaetererLohn(11);
      const dezember = await spaetererLohn(12);
      expect([november.betrag, dezember.betrag]).toEqual([0, 2 * s.betrag - VORSCHUSS]);
      // Die Auslagen tilgen den Vorschuss schneller, ausgezahlt wird im November weiter nichts: Dem Dezember steht das Geld zu
      const korrektur = { verrechnung: "getrennt", gegengeprueft: true } as const;
      await lohn.korrigieren(ACTOR, { id: november.id, neu: [auslagen], grund: "Auslagen vergessen", ...korrektur }, lohnTag);
      const offen = await lohn.neuZuRechnen(lohnTag);
      expect(offen).toMatchObject([{ payslipId: dezember.id, ursache: "vormonat", differenz: { auszahlung: TEIL } }]);
      await lohn.korrigieren(ACTOR, { id: dezember.id, grund: "November korrigiert", ...korrektur, altBezahlt: false }, lohnTag);
      return gueltiger(12);
    },
  };

  /** Was bei einem zweiten Versuch geschieht; „offen“ und „hinweis“ sind hier noch nicht bezahlt */
  async function zweiterVersuch(art: Art, { key }: Schuld): Promise<string> {
    const zeile = (await liste(art)).find((z) => z.key === key);
    const versuche = (trotzdem: boolean) =>
      Promise.allSettled([datei(art, key, { trotzdem }), auswahl(art, key, { trotzdem }).then((a) => u.z.auftraegeAnlegen(ACTOR, a, zeitpunkt(art)))]);
    const scheitert = async (trotzdem: boolean) => {
      const ergebnis = await versuche(trotzdem);
      expect(ergebnis.map((e) => e.status)).toEqual(["rejected", "rejected"]);
    };
    if (!zeile) {
      await scheitert(true);
      return "weg";
    }
    if (zeile.problem !== null || zeile.hinweise.some((h) => h.text.includes("nur noch"))) {
      await scheitert(true);
      return "sperre";
    }
    if (zeile.rueckfragen.length > 0) {
      await scheitert(false);
      return "frage";
    }
    const grund = zeile.hinweise.some((h) => h.text.includes("Dauerauftrag") || h.text.includes("gab es schon eine Überweisung"));
    return grund ? "hinweis" : `offen_${zeile.betrag}`;
  }

  /** Alle übrigen Wege sagen dasselbe wie die Liste */
  async function andereWege({ art, weg }: Zelle, s: Schuld, ausgang: string) {
    const geht = !["weg", "sperre", "frage"].includes(ausgang);
    if (art === "beleg") {
      const code = await u.z.belegGirocodeZuZahlen("inhaber", s.id, u.heute);
      if (ausgang === "weg") expect(code).toBeNull();
      if (ausgang === "sperre") expect(code).toMatchObject({ problem: expect.stringContaining("Auftrag an die Bank"), varianten: [] });
      if (ausgang === "frage" || ausgang === "hinweis") expect(code).toMatchObject({ problem: null, warning: expect.any(String) });
      // Der Code am Beleg lautet über alles, was offen ist, der Hinweis auf den Dauerauftrag bleibt bei einer Teilzahlung also stehen
      if (geht && weg !== "Dauerauftrag") expect(code).toMatchObject({ problem: null, warning: null });
      if (ausgang === "weg" || ausgang === "sperre")
        for (const bar of ["kasse", "privat"] as const)
          await expect(u.z.belegzahlungErfassen(ACTOR, { documentId: s.id, weg: bar, date: u.heute, amount: 10_000 }, u.heute)).rejects.toThrow();
    }
    if (art === "lohn" && !geht && ausgang !== "frage") {
      // Gegen eine Datei hilft die Bestätigung, gegen Auftrag und Vermerk nicht
      const trotzdem = ["Auftrag", "Termin", "Vermerk"].includes(weg);
      const eingabe = { abrechnungen: [{ payslipId: s.id, iban: s.iban }], bankAccountId: u.konto, executionDate: LOHN_AM, trotzdem };
      await expect(u.z.lohndateiErzeugen(ACTOR, eingabe, zeitpunkt(art))).rejects.toThrow();
      await expect(u.z.lohnBarAuszahlen(ACTOR, { payslipId: s.id, date: LOHN_AM, trotzdem }, LOHN_AM)).rejects.toThrow();
    }
    if (tagFuer(art) === u.heute && ausgang !== "weg") {
      const code = u.z.zahlungGirocode(s.key);
      if (ausgang === "sperre") await expect(code).rejects.toThrow();
      else expect((await code).warnung).toEqual(ausgang === "frage" ? expect.any(String) : null);
    }
  }

  /** Was nach dem Ereignis insgesamt zu zahlen ist und was davon schon abgeflossen ist */
  function rechnung({ art, weg, ereignis }: Zelle, vorher: Schuld, danach: Schuld) {
    // Ein anderer Zweck oder Betrag ist eine andere freie Überweisung, eine Berichtigung schuldet den Unterschied zusätzlich
    const dazu = (art === "frei" && ["berichtigt", "betrag"].includes(ereignis)) || (art === "ust" && ereignis === "berichtigt");
    const mehr = { getrennt: TEIL, zweimal: 2 * TEIL, pfaendung: vorher.betrag, vorschuss: vorher.betrag + VORSCHUSS }[ereignis as string] ?? 0;
    const schuld = ereignis === "storniert" ? 0 : dazu ? vorher.betrag + danach.betrag : danach.betrag + mehr;
    const geflossen =
      (ereignis === "abgelehnt" || ereignis === "zurueck" ? 0 : vorher.betrag) + (ereignis === "teil" ? TEIL : ereignis === "vorschuss" ? VORSCHUSS : 0);
    return { schuld, geflossen, unbemerkt: UNBEMERKT.includes(weg) };
  }

  it.each(zellen.filter((z) => z.erwartet !== "-"))("$art, $weg, $ereignis: $erwartet", async (zelle) => {
    const { art, weg, ereignis, erwartet } = zelle;
    if (tagFuer(art) !== u.heute) vi.useFakeTimers({ toFake: ["Date"], now: zeitpunkt(art) });
    const vorher = await anlegen[art]();
    await zahlen[weg](art, vorher, ereignis);
    if (erwartet === "zu") return expect(passieren[ereignis]!(art, vorher)).rejects.toThrow(/Storniere erst die Zahlung|nur noch über 0,00|nichts offen/);
    const danach = (await passieren[ereignis]?.(art, vorher)) ?? vorher;

    const ausgang = await zweiterVersuch(art, danach);
    expect(ausgang).toBe(erwartet);
    await andereWege(zelle, danach, ausgang);
    if (["weg", "sperre", "frage"].includes(ausgang)) return;

    // Was hinausdarf, geht genau einmal hinaus, und ohne Frage nie mehr, als zu zahlen ist
    const { betrag } = (await liste(art)).find((z) => z.key === danach.key)!;
    const { schuld, geflossen, unbemerkt } = rechnung(zelle, vorher, danach);
    if (!unbemerkt) expect(geflossen + betrag).toBeLessThanOrEqual(schuld);
    await auftrag(art, danach.key);
    // Nur der andere Teil einer Rechnung, die in Raten bezahlt wird, bleibt offen
    const rest = art === "beleg" && ereignis === "betrag" ? [`offen_${danach.betrag - betrag}`] : ["weg", "sperre"];
    expect(rest).toContain(await zweiterVersuch(art, danach));
  });

  it("die Tabellen nennen jeden Weg und jedes Ereignis zu jeder Schuld", () => {
    expect(zellen.filter((z) => !/^(weg|sperre|frage|hinweis|offen_\d+|zu|-)$/.test(z.erwartet))).toEqual([]);
    expect(zellen).toHaveLength((7 + 8 + 6 + 6 + 6) * EREIGNISSE.length + 8 * KORREKTUREN.length);
  });
});
