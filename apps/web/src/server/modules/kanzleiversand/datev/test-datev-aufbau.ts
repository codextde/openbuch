import type postgres from "postgres";
import { leeren, setupTestDb } from "../../../test-db.ts";
import type { updateDocument } from "../../belege/index.ts";
import { ACTOR, jpeg, legeFirmaAn } from "./test-datev-daten.ts";
import { starteDatevServer, type Stoerung, TESTCLIENT } from "./test-datev.ts";

/* Ein März mit drei Buchungen und einem Beleg, verbunden mit dem nachgebauten DATEV, und die Handgriffe der Tests dazu */

export const MAERZ = { umgebung: "produktion", jahr: 2026, zeitraum: "m3" } as const;
export const WER = { id: ACTOR, role: "inhaber", festhalten: true } as const;
export const PUT = /^PUT .*\/documents\//;
export const POST = /^POST .*\/extf-files\/import$/;
export const LISTE = /^GET .*\/extf-files\/jobs$/;
export const AUFTRAG = /^GET .*\/extf-files\/jobs\//;
export const TAG = 24 * 60;

const BELEG = {
  ...{ supplierName: "Müller GmbH", supplierUstId: "", invoiceNumber: "RE-1", documentDate: "2026-03-12", dueDate: null, note: "" },
  ...({ category: "telefon", payment: "bank" } as const),
  amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
};

/** `kontiere`: `mitKontierung` aus belege/test-kontierung.ts */
export async function datevAufbau(kontiere: (angaben: typeof BELEG) => Parameters<typeof updateDocument>[2]) {
  const sql: postgres.Sql = await setupTestDb();
  const datev = await starteDatevServer();
  const e = (await import("../../../env.ts")).env();
  e.DATEV_API_URL = datev.url;
  e.BETTER_AUTH_URL = "https://buch.beispiel.de";
  const m = await import("../index.ts");
  await legeFirmaAn(sql);

  const buche = (text: string, tag = "2026-03-15") =>
    sql.begin(async (tx) => {
      const [eintrag] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values (${tag}, ${text}, 'manuell', gen_random_uuid(), 'SKR03') returning id`;
      const id = eintrag!.id as string;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${id}, '4120', 300000, 0), (${id}, '1740', 0, 300000)`;
      await tx`update journal_entries set locked_at = now() where id = ${id}`;
      return id;
    });
  /** Als hätte ein Backup sie nie gekannt */
  const vergiss = (id: string) =>
    sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`delete from journal_lines where entry_id = ${id}`;
      await tx`delete from journal_entries where id = ${id}`;
    });

  const belege = await import("../../belege/index.ts");
  const beleg = (await belege.uploadDocument(ACTOR, { bytes: jpeg(1), filename: "quittung.jpg" })).id;
  await belege.updateDocument(ACTOR, beleg, kontiere(BELEG));
  await belege.bookDocument(ACTOR, beleg);
  await buche("Lohn März 2026 · Jan Muster");
  await buche("Lohn März 2026 · Eva Beispiel");

  async function verbinde(werte: Partial<Parameters<typeof m.starteDatev>[1]> = {}) {
    const { url } = await m.starteDatev(ACTOR, { umgebung: "produktion", ...TESTCLIENT, dienst: "buchungen", steuer: "getrennt", ...werte });
    const ort = new URL((await fetch(url, { redirect: "manual" })).headers.get("location")!);
    const wert = (name: string) => ort.searchParams.get(name) ?? "";
    await m.beendeDatev(ACTOR, { state: wert("state"), code: wert("code"), error: wert("error"), beschreibung: wert("error_description") });
  }
  /** Vergessen, was hinausging und wovon OpenBuch weiß, aber nicht, was DATEV hat */
  const leereStand = () =>
    leeren(
      sql,
    )`truncate openbuch_datev_anfragen, openbuch_datev_abrufe, openbuch_datev_stapelbuchungen, openbuch_datev_belege, openbuch_datev_uebertragungen, openbuch_datev_verbindungen, datev_exports`;
  /** Jeder Test beginnt verbunden, und OpenBuch führt hier schon immer Buch */
  async function beginne() {
    datev.leeren();
    await sql`update company set datev_mandant_nr = '55003'`;
    await leereStand();
    await verbinde();
    await sql`update openbuch_datev_instanz set seit = '2020-01-01'`;
  }

  const sende = (werte: object = {}) => m.starteUebertragung(WER, { ...MAERZ, art: "monat", ...werte });
  /** Der nächste Minutenlauf, ohne die Wartezeit */
  const lauf = async () => {
    await sql`update openbuch_datev_uebertragungen set naechster_lauf = now(), arbeitet_bis = null where fertig_am is null or nachsehen_bis is not null`;
    return m.runDueDatev();
  };
  /** Bestätigt und gesendet, und beim Auftrag nachgefragt */
  const gesendet = async (werte: object = {}) => {
    const { id } = await sende({ bestaetigt: true, ...werte });
    await lauf();
    await lauf();
    return id;
  };
  const vergehen = (minuten: number) => sql`update openbuch_datev_uebertragungen set
    uebergeben_am = uebergeben_am - ${`${minuten} minutes`}::interval, erstellt_am = erstellt_am - ${`${minuten} minutes`}::interval,
    fertig_am = fertig_am - ${`${minuten} minutes`}::interval, nachsehen_bis = nachsehen_bis - ${`${minuten} minutes`}::interval`;
  const zeile = async (id: string) => (await sql`select * from openbuch_datev_uebertragungen where id = ${id}`)[0]!;
  const maerz = async (leser = ACTOR) => (await m.datevMonate("produktion", 2026, leser))!.monate.find((x) => x.zeitraum === "m3")!;
  const protokoll = async () => (await m.datevMonat(MAERZ, ACTOR))!;
  const vorschau = (werte: object = {}) => m.datevVorschau({ ...MAERZ, art: "monat", ...werte });
  const frueheres = async (werte: object = {}) => (await vorschau(werte)).frueheres.map((f) => f.text);
  const stoere = (passt: RegExp, art: Stoerung["art"], antwort?: Stoerung["antwort"], mal = 1) =>
    datev.stoerungen.push({ passt, art, mal, ...(antwort ? { antwort } : {}) });
  const anzahl = (muster: RegExp) => datev.anfragen.filter((a) => muster.test(a)).length;
  const entscheide = (id: string, was: Parameters<typeof m.entscheideUebertragung>[1]["was"]) => m.entscheideUebertragung(ACTOR, { id, was });
  /** Ging hinaus, ohne dass DATEV antwortete; `da`: DATEV hat ihn, nennt ihn aber noch nicht */
  async function unklar(da = false): Promise<string> {
    stoere(POST, da ? "verloren" : "stumm");
    const { id } = await sende();
    await lauf();
    if (da) datev.auftraege[0]!.versteckt = true;
    await vergehen(31);
    await lauf();
    return id;
  }
  /** Dieselbe Datenbank läuft auf einem anderen Server weiter */
  const andererServer = () => sql`update openbuch_datev_instanz set instanz = 'vor dem Einspielen'`;
  const schliessen = async () => {
    await datev.schliessen();
    await sql.end();
  };
  return {
    ...{ sql, m, datev, beleg, buche, vergiss, verbinde, leereStand, beginne, sende, lauf, gesendet, vergehen, zeile, maerz, protokoll },
    ...{ vorschau, frueheres, stoere, anzahl, entscheide, unklar, andererServer, schliessen },
  };
}
