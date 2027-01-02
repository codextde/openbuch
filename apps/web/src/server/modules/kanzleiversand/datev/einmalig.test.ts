import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mitSicht, type Sicht } from "../../../rechte/sicht.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { mitKontierung } from "../../belege/test-kontierung.ts";
import { ACTOR, jpeg, legeFirmaAn } from "./test-datev-daten.ts";
import { starteDatevServer, type Stoerung, TESTCLIENT, type Testdatev } from "./test-datev.ts";

// Keine KI-Auslesung im Test
vi.mock("../../belege/extraction.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../belege/extraction.ts")>()),
  extractionAvailable: () => false,
}));

const MAERZ = { umgebung: "produktion", jahr: 2026, zeitraum: "m3" } as const;
const WER = { id: ACTOR, role: "inhaber", festhalten: true } as const;
const PUT = /^PUT .*\/documents\//;
const POST = /^POST .*\/extf-files\/import$/;
const LISTE = /^GET .*\/extf-files\/jobs$/;
const AUFTRAG = /^GET .*\/extf-files\/jobs\//;
const TAG = 24 * 60;
/** Exporte ja, Lohn nein */
const OHNE_LOHN: Sicht = (was) => was === "exporte";

/* Keine Buchung doppelt bei DATEV, keine fehlt dort unbemerkt, und wer die Namen aus dem Lohn sieht */
describe.skipIf(!testDatabaseUrl)("Jede Buchung genau einmal bei DATEV (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let m: typeof import("../index.ts");
  let datev: Testdatev;
  let beleg: string;

  const buche = (text: string, tag = "2026-03-15") =>
    sql.begin(async (tx) => {
      const [e] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values (${tag}, ${text}, 'manuell', gen_random_uuid(), 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${e!.id}, '4120', 300000, 0), (${e!.id}, '1740', 0, 300000)`;
      await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
      return e!.id as string;
    });

  beforeAll(async () => {
    sql = await setupTestDb();
    datev = await starteDatevServer();
    const e = (await import("../../../env.ts")).env();
    e.DATEV_API_URL = datev.url;
    e.BETTER_AUTH_URL = "https://buch.beispiel.de";
    m = await import("../index.ts");
    await legeFirmaAn(sql);
    const documents = await import("../../belege/documents.ts");
    beleg = (await documents.uploadDocument(ACTOR, { bytes: jpeg(1), filename: "quittung.jpg" })).id;
    const angaben = { supplierName: "Müller GmbH", supplierUstId: "", invoiceNumber: "RE-1", documentDate: "2026-03-12", dueDate: null, note: "" };
    await documents.updateDocument(
      ACTOR,
      beleg,
      mitKontierung({ ...angaben, category: "telefon", payment: "bank", amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }] }),
    );
    await documents.bookDocument(ACTOR, beleg);
    await buche("Lohn März 2026 · Jan Muster");
    await buche("Lohn März 2026 · Eva Beispiel");
  }, 300_000);
  afterAll(async () => {
    await datev?.schliessen();
    await sql?.end();
  });
  beforeEach(async () => {
    datev.leeren();
    await sql`update company set datev_mandant_nr = '55003'`;
    await leeren(
      sql,
    )`truncate openbuch_datev_anfragen, openbuch_datev_stapelbuchungen, openbuch_datev_belege, openbuch_datev_uebertragungen, openbuch_datev_verbindungen, datev_exports`;
    await verbinde();
  });

  async function verbinde(werte: Partial<Parameters<typeof m.starteDatev>[1]> = {}) {
    const { url } = await m.starteDatev(ACTOR, { umgebung: "produktion", ...TESTCLIENT, dienst: "buchungen", steuer: "getrennt", ...werte });
    const ort = new URL((await fetch(url, { redirect: "manual" })).headers.get("location")!);
    const wert = (name: string) => ort.searchParams.get(name) ?? "";
    await m.beendeDatev(ACTOR, { state: wert("state"), code: wert("code"), error: wert("error"), beschreibung: wert("error_description") });
  }
  const sende = (werte: object = {}) => m.starteUebertragung(WER, { ...MAERZ, art: "monat", ...werte });
  const lauf = async () => {
    await sql`update openbuch_datev_uebertragungen set naechster_lauf = now(), arbeitet_bis = null where fertig_am is null`;
    return m.runDueDatev();
  };
  const gesendet = async (werte: object = {}) => {
    const { id } = await sende(werte);
    await lauf();
    await lauf();
    return id!;
  };
  const vergehen = (minuten: number) => sql`update openbuch_datev_uebertragungen
    set uebergeben_am = uebergeben_am - ${`${minuten} minutes`}::interval, erstellt_am = erstellt_am - ${`${minuten} minutes`}::interval`;
  const zeile = async (id: string) => (await sql`select * from openbuch_datev_uebertragungen where id = ${id}`)[0]!;
  const maerz = async () => (await m.datevMonate("produktion", 2026))!.monate.find((x) => x.zeitraum === "m3")!;
  const stoere = (passt: RegExp, art: Stoerung["art"], antwort?: Stoerung["antwort"], mal = 1) =>
    datev.stoerungen.push({ passt, art, mal, ...(antwort ? { antwort } : {}) });
  const anzahl = (muster: RegExp) => datev.anfragen.filter((a) => muster.test(a)).length;
  const entscheide = (id: string, was: "angekommen" | "nicht_angekommen" | "nachsehen") => m.entscheideUebertragung(ACTOR, { id, was });
  /** Ging hinaus, DATEV hat ihn nicht bekommen, und OpenBuch weiß es nicht */
  async function unklar(): Promise<string> {
    stoere(POST, "stumm");
    const { id } = await sende();
    await lauf();
    await vergehen(TAG + 60);
    await lauf();
    expect(await zeile(id!)).toMatchObject({ status: "ungewiss", sendungen: 1 });
    return id!;
  }
  /** Nach dem Einspielen läuft dieselbe Datenbank auf einem anderen Server; `sicherung` setzt zurück, was seither geschah */
  const backup = (sicherung: postgres.PendingQuery<postgres.Row[]>) =>
    Promise.all([sicherung, sql`update openbuch_datev_verbindungen set instanz = 'vor dem Einspielen'`]);

  it("gibt beim Senden des ganzen Monats die Buchungen der unklaren Übertragung weiter, und niemand entscheidet mehr über sie", async () => {
    const erste = await unklar();
    const zweite = await gesendet({ art: "erneut" });
    expect([(await zeile(erste)).status, (await zeile(zweite)).status]).toEqual(["ersetzt", "uebertragen"]);
    expect((await maerz()).stand).toBe("vollstaendig");
    const vergeben = await sql`select distinct uebertragung_id from openbuch_datev_stapelbuchungen`;
    expect(vergeben.map((v) => v.uebertragung_id)).toEqual([zweite]);
    for (const was of ["nicht_angekommen", "angekommen", "nachsehen"] as const) await expect(entscheide(erste, was)).rejects.toThrow("hat sich geändert");
    await lauf();
    await expect(sende()).rejects.toThrow("fehlt DATEV nichts");
    expect(datev.auftraege).toHaveLength(1);
  });

  it("fragt auf Wunsch noch einmal nach und sendet dabei nie", async () => {
    const id = await unklar();
    const posts = anzahl(POST);
    await entscheide(id, "nachsehen");
    expect((await maerz()).stand).toBe("laeuft");
    await lauf();
    expect(await zeile(id)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("nennt keinen Auftrag") });
    expect(anzahl(POST)).toBe(posts);
    // Auch ein Abbruch beim Fragen endet bald wieder beim Menschen
    await entscheide(id, "nachsehen");
    stoere(LISTE, "antwort", [503, ""], 9);
    for (let i = 0; i < 5; i++) await lauf();
    expect((await zeile(id)).status).toBe("ungewiss");
    expect(anzahl(POST)).toBe(posts);
  });

  it("zeigt nach einer abgelehnten zweiten Übertragung nicht grün, sondern offene Buchungen", async () => {
    const erste = await gesendet();
    expect((await maerz()).stand).toBe("vollstaendig");
    datev.mandanten.get("29098-55003")!.stapel = "fehler";
    const zweite = await gesendet({ art: "erneut" });
    expect([(await zeile(erste)).status, (await zeile(zweite)).status]).toEqual(["ersetzt", "fehler"]);
    expect(await maerz()).toMatchObject({ stand: "fehler", buchungenOffen: 3 });
    datev.mandanten.get("29098-55003")!.stapel = "ok";
    // Den ersten Stapel hatte die Kanzlei, darum fragt OpenBuch vor dem dritten
    expect((await m.datevVorschau(MAERZ)).datei).toMatchObject({ buchungen: 3 });
    await gesendet({ datei: "mitsenden" });
    expect((await maerz()).stand).toBe("vollstaendig");
  });

  it("zeigt die Namen aus dem Lohn nur mit dem Recht dafür", async () => {
    const id = await gesendet();
    expect(datev.auftraege[0]!.bytes.toString("latin1")).toContain("Jan Muster");
    await expect(mitSicht(OHNE_LOHN, () => m.gesendeterStapel(id))).rejects.toThrow("Namen aus dem Lohn");
    expect((await mitSicht(OHNE_LOHN, () => m.datevMonat(MAERZ)))!.stapelGesperrt).toBe(true);
    expect((await m.datevMonat(MAERZ))!.stapelGesperrt).toBe(false);
    expect(Buffer.from((await m.gesendeterStapel(id)).bytes)).toEqual(datev.auftraege[0]!.bytes);
  });

  it("sendet dieselben Texte wie die Datei eines Inhabers, egal wer geklickt hat", async () => {
    const { datevExport } = await import("../../auswertungen/index.ts");
    const datei = await datevExport(2026, new Date(), { ...WER, festhalten: false }, "m3");
    await mitSicht(OHNE_LOHN, async () => {
      await sende();
      await m.runDueDatev();
    });
    const ohneKopf = (bytes: Uint8Array) =>
      Buffer.from(bytes)
        .toString("latin1")
        .replaceAll(/"BEDI [^;]*/g, "")
        .split("\r\n")
        .slice(1);
    expect(ohneKopf(datev.auftraege[0]!.bytes)).toEqual(ohneKopf(datei.bytes));
  });

  it("löscht das Protokoll nach 30 Tagen, auch wenn nichts hinausgeht", async () => {
    await sql`update openbuch_datev_anfragen set am = now() - interval '200 days'`;
    expect(await m.protokollDatei("produktion")).toBe("");
    await m.runDueDatev();
    expect(await sql`select 1 from openbuch_datev_anfragen`).toHaveLength(0);
  });

  it("vermerkt als anders übergeben nur, was in der Datei stand, und lässt Nachgebuchtes offen", async () => {
    const { datevExport } = await import("../../auswertungen/index.ts");
    await datevExport(2026, new Date(), WER, "m3");
    const spaet = await buche("Nachbuchung", "2026-03-30");
    const { vermerk } = (await m.datevMonat(MAERZ))!;
    expect(vermerk).toMatchObject({ buchungen: 3, spaeter: 1 });
    await expect(m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "monat", buchungen: 4 })).rejects.toThrow("hat sich geändert");
    await m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "monat", buchungen: 3 });
    expect(await maerz()).toMatchObject({ stand: "neu", buchungenOffen: 1, belegeOffen: 0 });
    await gesendet();
    expect(datev.auftraege[0]!.saetze).toBe(1);
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`delete from journal_lines where entry_id = ${spaet}`;
      await tx`delete from journal_entries where id = ${spaet}`;
    });
  });

  it("schließt beim Wechsel der Mandantennummer, was offen ist, und zeigt es unter der alten Nummer", async () => {
    datev.warten = 9;
    const { id } = await sende();
    await lauf();
    expect((await zeile(id!)).status).toBe("pruefung");
    datev.mandanten.set("29098-55004", datev.mandanten.get("29098-55003")!);
    await sql`update company set datev_mandant_nr = '55004'`;
    await verbinde({ clientSecret: "" });
    expect(await zeile(id!)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("anderen Mandanten") });
    expect(await m.datevUngeklaert()).toMatchObject([{ id, titel: "März 2026", mandant: "29098-55003", status: "ungewiss" }]);
    expect((await m.datevStoerungen()).map((x) => x.titel)).toEqual(["März 2026 ist vielleicht nicht bei DATEV (Mandant 29098 / 55003)"]);
    // Auch ohne jede Verbindung bleibt es sichtbar
    await m.trenneDatev(ACTOR, "produktion");
    expect(await m.datevStoerungen()).toHaveLength(1);
    await expect(entscheide(id!, "nachsehen")).rejects.toThrow("demselben Mandanten");
    await entscheide(id!, "angekommen");
    expect(await m.datevUngeklaert()).toEqual([]);
  });

  it.each(["belege", "stapel"])("sendet nach einem eingespielten Backup nichts von selbst, wenn die Übertragung darin „%s“ war", async (stand) => {
    const { id } = await sende();
    await lauf();
    await lauf();
    await backup(sql`update openbuch_datev_uebertragungen set status = ${stand}, fertig_am = null, auftrag = null, uebergeben_am = null, sendungen = 0`);
    await lauf();
    expect(anzahl(POST)).toBe(1);
    expect((await zeile(id!)).status).toBe("uebertragen");

    // DATEV nennt den Auftrag nicht mehr: Ein Mensch entscheidet, und auch danach geht der Monat nur mit Bestätigung hinaus
    datev.auftraege.length = 0;
    await backup(sql`update openbuch_datev_uebertragungen set status = ${stand}, fertig_am = null, auftrag = null, uebergeben_am = null, sendungen = 0`);
    await lauf();
    expect(await zeile(id!)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("aus einem Backup wiederhergestellt") });
    expect(anzahl(POST)).toBe(1);
    await entscheide(id!, "nicht_angekommen");
    expect((await m.datevVorschau(MAERZ)).rueckfrage).toMatchObject({ grund: "backup" });
    await expect(sende({ datei: "mitsenden" })).rejects.toThrow("kann diesen Monat schon haben");
    await gesendet({ datei: "mitsenden", bestaetigt: true });
    expect(datev.auftraege).toHaveLength(1);
    expect((await maerz()).stand).toBe("vollstaendig");
  });

  it("fragt nach einem Backup von vor dem Auftrag nach, bevor der Monat ein zweites Mal hinausgeht", async () => {
    await gesendet();
    await leeren(sql)`truncate openbuch_datev_stapelbuchungen, openbuch_datev_belege, openbuch_datev_uebertragungen, datev_exports`;
    await backup(sql`select 1`);
    await expect(sende()).rejects.toThrow("kann diesen Monat schon haben");
    expect((await m.datevVorschau(MAERZ)).rueckfrage).toMatchObject({ grund: "backup", am: expect.any(Date) });
    // Was seit dem Einspielen gebucht wird, braucht keine Rückfrage
    await sql`update openbuch_datev_verbindungen set wiederhergestellt_am = now() - interval '2 years'`;
    expect((await m.datevVorschau(MAERZ)).rueckfrage).toBeNull();
  });

  it("erkennt an DATEVs Liste auch einen zurückgesetzten Server, dessen Kennung gleich blieb", async () => {
    await gesendet();
    await leeren(sql)`truncate openbuch_datev_stapelbuchungen, openbuch_datev_belege, openbuch_datev_uebertragungen, datev_exports`;
    const zweite = await gesendet();
    expect(await zeile(zweite)).toMatchObject({ status: "fehler", meldung: expect.stringContaining("schon ein Stapel von OpenBuch") });
    expect(anzahl(POST)).toBe(1);
    expect((await m.datevVorschau(MAERZ)).rueckfrage).toEqual({ grund: "schon_da" });
    await expect(sende()).rejects.toThrow("kann diesen Monat schon haben");
    await gesendet({ bestaetigt: true });
    expect(anzahl(POST)).toBe(2);
    // Die Bestätigung gilt auch für das, was danach dazukommt, und für eine falsche Antwort nicht
    const spaet = await buche("Spät", "2026-03-31");
    await gesendet();
    expect(datev.auftraege).toHaveLength(3);
    await sql`update openbuch_datev_uebertragungen set status = 'ungewiss'`;
    const [letzte] = await sql`select id from openbuch_datev_uebertragungen order by erstellt_am desc limit 1`;
    await entscheide(letzte!.id, "nicht_angekommen");
    await gesendet({ datei: "mitsenden" });
    expect(datev.auftraege).toHaveLength(3);
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`delete from journal_lines where entry_id = ${spaet}`;
      await tx`delete from journal_entries where id = ${spaet}`;
    });
  });

  it("sendet nach langer Pause nicht von selbst, auch wenn DATEV den Auftrag nicht mehr nennt", async () => {
    stoere(POST, "verloren");
    const { id } = await sende();
    await lauf();
    datev.auftraege.length = 0;
    await vergehen(60 * TAG);
    await lauf();
    expect(await zeile(id!)).toMatchObject({ status: "ungewiss", sendungen: 1 });
    expect(anzahl(POST)).toBe(1);
  });

  it("sendet einen Auftrag, der länger als drei Tage wartet, nicht mehr von selbst", async () => {
    const { id } = await sende();
    await vergehen(4 * TAG);
    await lauf();
    expect(await zeile(id!)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("lag zu lange") });
    expect([anzahl(POST), anzahl(PUT)]).toEqual([0, 0]);
  });

  it("macht aus einer einzelnen fehlenden Antwort nach einem Tag keinen unklaren Monat", async () => {
    datev.warten = 1;
    const { id } = await sende();
    await lauf();
    await vergehen(3 * TAG);
    datev.auftraege[0]!.warten = 0;
    stoere(AUFTRAG, "stumm");
    await lauf();
    expect(await zeile(id!)).toMatchObject({ status: "pruefung", versuche: 1 });
    await lauf();
    expect((await zeile(id!)).status).toBe("uebertragen");
  });

  it("sagt nach vielen Versuchen, dass DATEV sich nicht fragen lässt, und sonst nur, was stimmt", async () => {
    datev.warten = 99;
    const { id } = await sende();
    await lauf();
    stoere(AUFTRAG, "antwort", [500, ""], 24);
    for (let i = 0; i < 24; i++) await lauf();
    expect(await zeile(id!)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("lässt sich nicht nach dem Stapel fragen") });
    await entscheide(id!, "nachsehen");
    await vergehen(2 * TAG);
    await lauf();
    expect((await zeile(id!)).meldung).toContain("nach mehr als einem Tag nicht fertig");
  });

  it("sieht bei einem Konflikt nach, statt die Buchungen freizugeben", async () => {
    stoere(POST, "antwort", [409, ""]);
    const { id } = await sende();
    await lauf();
    expect(await zeile(id!)).toMatchObject({ status: "suche", meldung: "DATEV meldet, dass es diesen Stapel schon hat." });
    await vergehen(31);
    await lauf();
    expect((await zeile(id!)).status).toBe("ungewiss");
    expect(await maerz()).toMatchObject({ stand: "ungewiss", buchungenOffen: 0 });
    expect(anzahl(POST)).toBe(1);
  });

  it("gibt nach einer Ablehnung nichts frei, wenn DATEV trotzdem übernommene Sätze nennt", async () => {
    datev.warten = 1;
    const { id } = await sende();
    await lauf();
    Object.assign(datev.auftraege[0]!, { warten: 0, ergebnis: "failed", saetze: 2 });
    await lauf();
    expect(await zeile(id!)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("2 übernommene Buchungssätze") });
  });

  it("verweist auf keinen Beleg, den DATEV unter einer anderen Kennung hat", async () => {
    stoere(PUT, "antwort", [409, { error: "#DCO01253" }]);
    await gesendet();
    expect(datev.auftraege[0]!.bytes.toString("latin1")).not.toContain("BEDI");
    const [b] = (await m.datevMonat(MAERZ))!.belege;
    expect(b).toMatchObject({ status: "geht_nicht", fertig: false, fehler: expect.stringContaining("anderen Kennung") });
    expect((await maerz()).stand).toBe("unvollstaendig");
  });

  it("nennt einen nachgereichten Beleg nicht verknüpft, bis die Kanzlei es getan hat oder der Monat neu hinausgeht", async () => {
    stoere(PUT, "antwort", [400, { error: "#DCO01245" }]);
    await gesendet();
    await gesendet({ art: "belege", quellen: [beleg] });
    expect(await maerz()).toMatchObject({ stand: "unvollstaendig", belegeOffen: 0, belegeOhneVerweis: 1 });
    expect((await m.datevMonat(MAERZ))!.belege[0]).toMatchObject({ status: "gesendet", ohneVerweis: true });
    await m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "verknuepft", quelle: beleg });
    expect((await maerz()).stand).toBe("vollstaendig");

    await sql`update openbuch_datev_stapelbuchungen set mit_verweis = false`;
    expect((await maerz()).stand).toBe("unvollstaendig");
    await gesendet({ art: "erneut" });
    expect(datev.auftraege[1]!.bytes.toString("latin1")).toContain(`"BEDI ""${beleg.toUpperCase()}"""`);
    expect((await maerz()).stand).toBe("vollstaendig");
  });

  it("widerruft die Anmeldung auch, wenn OpenBuch sie nicht speichern konnte", async () => {
    await m.trenneDatev(ACTOR, "produktion");
    datev.widerrufen = [];
    await sql`alter table openbuch_datev_verbindungen add constraint kaputt check (mandant is null) not valid`;
    await expect(verbinde({ clientSecret: "" })).rejects.toThrow();
    await sql`alter table openbuch_datev_verbindungen drop constraint kaputt`;
    expect(datev.widerrufen).toEqual(["refresh_token", "access_token"]);
  });
});
