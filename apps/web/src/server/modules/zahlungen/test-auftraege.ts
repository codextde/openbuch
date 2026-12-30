import { addDays, targetTagAb } from "@haben/core";
import { type FintsTestbankOptionen, startFintsTestbank } from "@haben/import/fints-testbank";
import { setupTestDb } from "../../test-db.ts";
import type { Dauerauftragsliste, Zahlungsschritt } from "./index.ts";
import { auswahlAus } from "./test-auswahl.ts";

/* Umgebung für Tests des Sendens: zwei Inhaber, ein Girokonto und die nachgebaute Bank (packages/import/src/fints/testbank.ts) */

export const ACTOR = "test-user";
export const KOLLEGIN = "kollegin";
export const GIRO = "DE02120300000000202051";
export const ANNA = "DE23750500000000123456";
/** Bei der Bank unter „Berta Handels GmbH“ */
export const BERTA = "DE34200505501234567890";
/** Der Name passt nie, die Bank nennt keinen anderen */
export const CARL = "DE12370502990012345678";
export const PUSH = 921;
export const CHIPTAN = 912;
const PRODUKT = "HABENTESTPRODUKT01";

export type Antwort = Zahlungsschritt | Dauerauftragsliste;
export type Auftragsumgebung = Awaited<ReturnType<typeof auftragsumgebung>>;

export async function auftragsumgebung() {
  const sql = await setupTestDb();
  process.env.FINTS_PRODUKT_ID = PRODUKT;
  const inhaber = (id: string) => sql`insert into "user" (id, name, email, role) values (${id}, ${id}, ${`${id}@example.de`}, 'inhaber')`;
  await inhaber(ACTOR);
  // Einen weiteren Inhaber lässt die Datenbank nur über eine angenommene Einladung zu
  await sql`insert into invitations (token_hash, role, label, created_by, expires_at, accepted_at, accepted_email)
    values ('kollegin', 'inhaber', 'Einladung', ${ACTOR}, now() + interval '1 day', now(), ${`${KOLLEGIN}@example.de`})`;
  await inhaber(KOLLEGIN);
  await sql`insert into company (id, name, strasse, plz, ort, steuernummer, bundesland, versteuerung, kontenrahmen)
    values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', '198/113/10010', 'BY', 'ist', 'SKR03')`;
  const heute = (await import("../../today.ts")).today();
  const klaerbar = addDays(targetTagAb(addDays(targetTagAb(heute), 1)), 1);
  /** Was die Bank annimmt und zum Namen sagt; ein Test darf es ändern */
  const zahlungen: NonNullable<FintsTestbankOptionen["zahlungen"]> = {
    auftraege: ["HKCCS", "HKCSE", "HKIPZ", "HKCCM", "HKCDE", "HKCDL", "HKCDB"],
    abgleich: { [BERTA]: { code: "RVMC", name: "Berta Handels GmbH" }, [CARL]: { code: "RVNM" } },
    dauerauftraege: { [GIRO]: [] },
  };
  const bank = await startFintsTestbank({
    produktId: PRODUKT,
    bankname: "Testbank",
    konten: [{ iban: GIRO, nummer: "0000202051", name: "Girokonto" }],
    umsaetze: { [GIRO]: [{ tag: heute, betrag: "100,00", name: "Muster GmbH", zweck: "Anzahlung", ref: "G1" }] },
    zahlungen,
  });
  const z = await import("./index.ts");
  const bankmodul = await import("../bank/index.ts");
  const verbinden = async () => {
    const wahl = await bankmodul.fintsVerbinden(ACTOR, { blz: "12030000", url: bank.url, benutzer: "max", pin: "12345", pinSpeichern: true }, heute);
    if (wahl.art !== "verfahren") throw new Error(wahl.art);
    const konten = await bankmodul.fintsFortsetzen(ACTOR, wahl.vorgang, { verfahren: PUSH });
    if (konten.art === "konten") await bankmodul.fintsFortsetzen(ACTOR, konten.vorgang, { konten: [GIRO] });
  };
  await verbinden();
  const konto: string = (await sql`select id from bank_accounts`)[0]!.id;

  /** Wie nach einem Abruf, der bis zu diesem Tag reicht */
  const umsaetzeBis = (tag: string) =>
    sql`update fints_connections set accounts = (select jsonb_agg(k || jsonb_build_object('syncedTo', ${tag}::text)) from jsonb_array_elements(accounts) k)`;
  let rechnungen = 16; // let: Jede Überweisung ist für etwas anderes, sonst fragt OpenBuch nach
  const vorbereiten = async (empfaenger: string, iban: string, betrag = 11_900, teil: object = {}) => {
    const felder = { id: null, empfaenger, iban, betrag, zweck: `Rechnung ${++rechnungen}`, faellig: null, ...teil };
    await z.freieUeberweisungSpeichern(ACTOR, z.freieUeberweisungSchema.parse(felder));
    return (await z.vorbereiteteZahlungen()).find((x) => x.empfaenger === empfaenger && x.betrag === betrag)!.key;
  };
  const eingabe = async (keys: string[], teil: object = {}, now = new Date()) =>
    z.auftragSchema.parse({
      bankAccountId: konto,
      executionDate: heute,
      items: auswahlAus(await z.vorbereiteteZahlungen(now), keys),
      schluessel: crypto.randomUUID(),
      ...teil,
    });
  let belege = 0; // let: jede Datei braucht andere Bytes

  return {
    sql,
    bank,
    zahlungen,
    z,
    bankmodul,
    konto,
    heute,
    /** Der Tag nach dem nächsten Bankarbeitstag; sind die Umsätze dann abgerufen, lässt sich ein Auftrag von heute klären */
    klaerbar,
    spaeter: new Date(`${klaerbar}T10:00:00Z`),
    verbinden,
    umsaetzeBis,
    vorbereiten,
    eingabe,
    anlegen: async (empfaenger: string, iban: string, teil: object = {}, betrag?: number) =>
      (await z.auftraegeAnlegen(ACTOR, await eingabe([await vorbereiten(empfaenger, iban, betrag)], teil)))[0]!,
    /** Setzt fort; die Freigabe in der App der Bank gilt dort nur einmal */
    weiter: (schritt: Antwort, antwort: object = {}, { wer = ACTOR, frei = true } = {}) => {
      bank.zustand.freigegeben = frei;
      if (!("vorgang" in schritt)) throw new Error(JSON.stringify(schritt));
      return bankmodul.fintsFortsetzen<Zahlungsschritt>(wer, schritt.vorgang, antwort);
    },
    /** Gebuchter Beleg über 119,00 €, der Lieferant hat eine IBAN */
    gebuchterBeleg: async (invoiceNumber = "DL-17"): Promise<{ id: string; kontakt: string }> => {
      const { createContact } = await import("../stammdaten/index.ts");
      const documents = await import("../belege/index.ts");
      const leer = { kundennummer: "", strasse: "", plz: "", ort: "", land: "DE", email: "", ustId: "", leitwegId: "", defaultFormat: null };
      const kontakt = await createContact(ACTOR, { ...leer, name: "Druckerei Lohse", iban: ANNA, isCustomer: false, isSupplier: true });
      const { id } = await documents.uploadDocument(ACTOR, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ++belege]), filename: "beleg.jpg" });
      const angaben = {
        ...{ supplierName: "Druckerei Lohse", supplierUstId: "", supplierContactId: kontakt.id, invoiceNumber, documentDate: "2026-09-10" },
        ...{ dueDate: "2026-09-24", payment: "bank", note: "", amounts: [] },
        positions: [{ category: "buero", taxRate: 1900, net: 10_000, description: "" }],
      };
      await documents.updateDocument(ACTOR, id, angaben as unknown as Parameters<typeof documents.updateDocument>[2]);
      await documents.bookDocument(ACTOR, id);
      return { id, kontakt: kontakt.id };
    },
    /** Die festgeschriebene Abrechnung über 500,00 € im Oktober 2026, nach einem Storno eine neue */
    lohnabrechnung: async (): Promise<string> => {
      const [vorhanden] = await sql<{ id: string }[]>`
        select id from payslips p where p.locked_at is not null and not exists (select 1 from payslip_cancellations c where c.payslip_id = p.id)`;
      if (vorhanden) return vorhanden.id;
      const lohn = await import("../lohn/index.ts");
      if ((await sql`select 1 from employees`).length === 0)
        await lohn.saveEmployee(ACTOR, null, {
          ...{ vorname: "Mia", nachname: "Aushilfe", strasse: "Lindenweg 1", plz: "93047", ort: "Regensburg", geburtsdatum: "1990-04-12" },
          ...{ steuerId: "57549285017", steuerklasse: 1, art: "minijob", monatsgehalt: 500_00, krankenversicherung: "gesetzlich", zusatzbeitrag: 290 },
          ...{ eintritt: "2024-01-01", iban: ANNA, svNummer: "12120480m123", personengruppe: "109", beitragsgruppen: "6500", u1Satz: 80, u2Satz: 22 },
          rvBefreit: true,
        });
      await lohn.abrechnen(ACTOR, { year: 2026, month: 10, zahltag: "2026-10-28" });
      const [entwurf] = await sql<{ id: string }[]>`select id from payslips where locked_at is null`;
      await lohn.festschreiben(ACTOR, { id: entwurf!.id }, "2026-10-28");
      return entwurf!.id;
    },
    stand: async (id: string) => (await z.auftragszeilen({ ids: [id] }))[0]!,
    offen: async (empfaenger: string) => (await z.vorbereiteteZahlungen()).filter((x) => x.empfaenger === empfaenger).length,
    ausgefuehrt: () => bank.zustand.zahlungen.ausgefuehrt,
    zuruecksetzen: async () => {
      bank.zustand.zahlungen.ausgefuehrt.length = 0;
      await sql`update fints_connections set tan_method = ${PUSH}, status = 'aktiv', last_error = null, openbuch_pin_stored = true`;
      await sql`delete from openbuch_ueberweisungen where status = 'vorbereitet'`;
      await sql`delete from openbuch_iban_sperren`;
      await sql`delete from openbuch_zahlungsverkehr`;
      await umsaetzeBis(addDays(heute, -1));
      await z.sendeneinstellungSpeichern(ACTOR, { aktiv: true, selbstBetrieben: true, zweitePersonAb: null });
    },
    schliessen: async () => {
      await bank.schliessen();
      await sql.end();
    },
  };
}
