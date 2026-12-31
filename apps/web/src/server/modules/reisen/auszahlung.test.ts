import { beforeEach, describe, expect, it } from "vitest";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung, umsatz } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { berlin, HEUTE, reiseumgebung } from "./test-reise.ts";

/* Erstattung einer Reise per Überweisung: Rückgabe der Bank, Korrektur nach der Zahlung, geänderte Beträge. Alle Daten sind erfunden */

const IBAN = "DE02120300000000202051";
const BETRAG = 230_00;

describe.skipIf(!testDatabaseUrl)("Reisekosten überweisen (Postgres)", { timeout: 180_000 }, () => {
  const u = reiseumgebung(umgebung());
  beforeEach(async () => {
    await leeren(u.sql)`truncate openbuch_ueberweisung_posten, openbuch_ueberweisung_vermerke, openbuch_zahlung_erledigt, sepa_transfers cascade`;
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
  });

  /** Gebuchte Reise einer beschäftigten Person über 230,00 € */
  async function reise() {
    const { id } = await u.r.reiseBuchen(actor, berlin({ reisender: "mitarbeiter", employeeId: u.employeeId, name: "" }), HEUTE);
    return { id, postenId: (await u.r.reiseDetail(id))!.postenId! };
  }
  const stand = async (id: string) => {
    const d = (await u.r.reiseDetail(id))!;
    return { offen: d.offen, ueberweisung: d.ueberweisung?.stand ?? null };
  };
  /** Setzt die vorbereitete Überweisung in eine Datei und liefert ihre Referenz */
  async function datei(ueberweisungId: string, trotzdem = false): Promise<string> {
    const z = await import("../zahlungen/index.ts");
    const zeile = (await z.vorbereiteteZahlungen()).find((x) => x.key === `frei:${ueberweisungId}`)!;
    const { today } = await import("../../today.ts");
    const { auswahlAus } = await import("../zahlungen/test-auswahl.ts");
    const auswahl = { bankAccountId: u.kontoId, executionDate: today(), items: auswahlAus([zeile], [zeile.key]), trotzdem };
    await z.ueberweisungsdateiErzeugen(actor, z.auswahlSchema.parse(auswahl));
    const [posten] = await z.erzeugteUeberweisungen(z.erzeugtFilterSchema.parse({}));
    return posten!.endToEndId;
  }
  /** Umsatz mit Verwendungszweck, heute gebucht wie die Datei; bank_transactions wird nur ergänzt */
  async function buchung(betrag: number, zweck: string): Promise<string> {
    const { today } = await import("../../today.ts");
    const [zeile] = await u.sql`
      insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
      select bank_account_id, import_id, ${today()}, ${betrag}, 'Alex Beispiel', ${IBAN}, ${zweck}, ${crypto.randomUUID()}
        from bank_transactions where id = ${await umsatz(u, 1)} returning id`;
    return (zeile as { id: string }).id;
  }
  const zuordnen = (transactionId: string, amount: number, postenId: string) =>
    u.bank.allocate(actor, { kind: "posten", transactionId, amount, posten: { postenId, teil: "kapital" } });
  const ueberwiesen = async () => {
    const r = await reise();
    const ref = await datei((await u.r.reiseUeberweisen(actor, r.id)).id);
    return { ...r, ref };
  };

  it("nimmt eine Rückgabe der Bank an, höchstens in Höhe der Auszahlung, und zahlt danach noch einmal", async () => {
    const { id, postenId, ref } = await ueberwiesen();
    expect(await stand(id)).toEqual({ offen: BETRAG, ueberweisung: "erzeugt" });
    await expect(u.r.reiseUeberweisen(actor, id)).rejects.toThrow(/schon eine Überweisung über 230,00/);
    await expect(zuordnen(await buchung(BETRAG, "Rückgabe"), BETRAG, postenId)).rejects.toThrow();

    const abbuchung = await buchung(-BETRAG, `Reisekosten ${ref}`);
    expect(await stand(id)).toEqual({ offen: BETRAG, ueberweisung: "gefunden" });
    await expect(u.r.reiseUeberweisen(actor, id)).rejects.toThrow(/schon 230,00.*überwiesen/);
    await zuordnen(abbuchung, -BETRAG, postenId);
    expect(await stand(id)).toEqual({ offen: 0, ueberweisung: null });
    await expect(u.r.reiseUeberweisen(actor, id)).rejects.toThrow(/schon ausgezahlt/);

    await expect(zuordnen(await buchung(BETRAG + 1, `Rückgabe ${ref}`), BETRAG + 1, postenId)).rejects.toThrow();
    await zuordnen(await buchung(BETRAG, `Rückgabe Konto erloschen ${ref}`), BETRAG, postenId);
    expect(await stand(id)).toEqual({ offen: BETRAG, ueberweisung: null });
    const z = await import("../zahlungen/index.ts");
    expect((await z.erzeugteUeberweisungen(z.erzeugtFilterSchema.parse({})))[0]).toMatchObject({ stand: "zurueck", reiseId: id });
    await u.r.reiseUeberweisen(actor, id);
    expect(await stand(id)).toEqual({ offen: BETRAG, ueberweisung: "vorbereitet" });
  });

  it("rechnet nach einer Rückgabe ohne Referenz nur die neue Überweisung an", async () => {
    const { id, postenId } = await reise();
    await zuordnen(await buchung(-BETRAG, "Reisekosten"), -BETRAG, postenId);
    await zuordnen(await buchung(BETRAG, "Rückgabe"), BETRAG, postenId);
    const zweite = await u.r.reiseUeberweisen(actor, id);
    expect(await stand(id)).toEqual({ offen: BETRAG, ueberweisung: "vorbereitet" });
    await expect(u.r.reiseBarAuszahlen(actor, { id, date: HEUTE }, HEUTE)).rejects.toThrow(/schon eine Überweisung/);
    // Auch die zweite nennt der Kontoauszug nicht; zugeordnet und zurückgekommen steht eine dritte an
    await expect(datei(zweite.id)).rejects.toThrow(/schon 230,00.*an diese IBAN abgegangen/);
    await datei(zweite.id, true);
    await zuordnen(await buchung(-BETRAG, "Reisekosten"), -BETRAG, postenId);
    expect(await stand(id)).toEqual({ offen: 0, ueberweisung: null });
    await zuordnen(await buchung(BETRAG, "Rückgabe"), BETRAG, postenId);
    await u.r.reiseUeberweisen(actor, id);
    expect(await stand(id)).toEqual({ offen: BETRAG, ueberweisung: "vorbereitet" });
  });

  it("zahlt noch einmal, wenn Abbuchung und Rückgabe miteinander verrechnet sind", async () => {
    const { id, ref } = await ueberwiesen();
    const abbuchung = await buchung(-BETRAG, `Reisekosten ${ref}`);
    const rueckgabe = await buchung(BETRAG, "Rückgabe Konto erloschen");
    await u.bank.neutralizeTransactions(actor, u.bank.neutralizeSchema.parse({ transactionId: abbuchung, counterTransactionId: rueckgabe, note: "Rückgabe" }));
    expect(await stand(id)).toEqual({ offen: BETRAG, ueberweisung: null });
    await u.r.reiseUeberweisen(actor, id);
    expect(await stand(id)).toEqual({ offen: BETRAG, ueberweisung: "vorbereitet" });
  });

  it("die korrigierte Reise zahlt nicht noch einmal, solange die erste Überweisung nicht geklärt ist", async () => {
    const { id, postenId, ref } = await ueberwiesen();
    await expect(u.r.reiseKorrigieren(actor, { id, grund: "Falscher Ort" }, HEUTE)).rejects.toThrow(/Vermerke unter „Überweisungen“/);
    const abbuchung = await buchung(-BETRAG, `Reisekosten ${ref}`);
    const { id: neu } = await u.r.reiseKorrigieren(actor, { id, grund: "Falscher Ort" }, HEUTE);
    await u.r.reiseBuchen(actor, (await u.r.reiseAlsEingabe(neu))!.eingabe, HEUTE);
    // Die Abbuchung nennt die Überweisung der ersten Reise und gehört jetzt zur zweiten
    expect(await stand(neu)).toEqual({ offen: BETRAG, ueberweisung: "gefunden" });
    await expect(u.r.reiseUeberweisen(actor, neu)).rejects.toThrow(/Für RK-2026-0001 sind schon 230,00.*Ordne die Abbuchung/);
    await expect(u.r.reiseBarAuszahlen(actor, { id: neu, date: HEUTE }, HEUTE)).rejects.toThrow(/schon 230,00/);
    await expect(zuordnen(abbuchung, -BETRAG, postenId)).rejects.toThrow();
    await zuordnen(abbuchung, -BETRAG, (await u.r.reiseDetail(neu))!.postenId!);
    expect(await stand(neu)).toEqual({ offen: 0, ueberweisung: null });
  });

  it("nicht hochgeladen: Vermerkt als nicht ausgeführt lässt sie sich stornieren und neu überweisen", async () => {
    const { id, ref } = await ueberwiesen();
    const z = await import("../zahlungen/index.ts");
    await z.ausfuehrungVermerken(actor, { endToEndId: ref, vermerk: "nicht_ausgefuehrt" });
    await u.r.reiseUeberweisen(actor, id);
    expect(await stand(id)).toEqual({ offen: BETRAG, ueberweisung: "vorbereitet" });
    await u.r.reiseStornieren(actor, { id, grund: "Doppelt erfasst" }, HEUTE);
    expect((await z.vorbereiteteZahlungen()).filter((x) => x.art === "frei")).toEqual([]);
  });

  it("sagt an der Reise und unter „Überweisungen“, wenn die vorbereitete Überweisung nicht mehr passt", async () => {
    const r = await reise();
    const { id: ueberweisungId } = await u.r.reiseUeberweisen(actor, r.id);
    const z = await import("../zahlungen/index.ts");
    const zeile = async () => (await z.vorbereiteteZahlungen()).find((x) => x.key === `frei:${ueberweisungId}`)!;
    const hinweise = async () => (await u.r.reiseDetail(r.id))!.ueberweisung!.hinweise;
    expect(await hinweise()).toEqual([]);
    expect(await zeile()).toMatchObject({ problem: null, hinweise: [] });

    const vorbereitet = (betrag: number, iban = IBAN) =>
      z.freieUeberweisungSpeichern(
        actor,
        z.freieUeberweisungSchema.parse({ id: ueberweisungId, empfaenger: "Alex Beispiel", iban, betrag, zweck: "Reisekosten RK-2026-0001", faellig: null }),
      );
    await vorbereitet(200_00, "DE89370400440532013000");
    const geaendert = [
      "Für die Reise RK-2026-0001 sind 230,00 € offen, die Überweisung lautet auf weniger",
      "In den Angaben zur Person steht eine andere IBAN",
    ];
    expect((await hinweise()).map((h) => h.replace(/\s/g, " "))).toEqual(geaendert);
    expect((await zeile()).hinweise.map((h) => h.text.replace(/\s/g, " "))).toEqual(expect.arrayContaining(geaendert));

    await vorbereitet(BETRAG);
    await zuordnen(await buchung(-100_00, "Vorschuss"), -100_00, r.postenId);
    const text = /Für die Reise RK-2026-0001 sind nur noch 130,00\s€ offen/;
    expect((await zeile()).problem).toMatch(text);
    expect((await hinweise())[0]).toMatch(text);
    await expect(datei(ueberweisungId)).rejects.toThrow(/nur noch 130,00/);
  });
});
