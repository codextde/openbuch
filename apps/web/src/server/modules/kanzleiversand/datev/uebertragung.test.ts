import type postgres from "postgres";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";
import { mitKontierung } from "../../belege/test-kontierung.ts";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { ACTOR, jpeg, legeFirmaAn, WEBP } from "./test-datev-daten.ts";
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
const AUFTRAG = /^GET .*\/extf-files\/jobs\//;

/* Ein Monat auf dem Weg zu DATEV, gegen die nachgebauten Schnittstellen in test-datev.ts */
async function legeBelegAn(bytes: Uint8Array, filename: string, supplierName: string, documentDate: string, buchen = true): Promise<string> {
  const documents = await import("../../belege/documents.ts");
  const { id } = await documents.uploadDocument(ACTOR, { bytes, filename });
  const angaben = { supplierName, supplierUstId: "", invoiceNumber: `RE-${documentDate}`, documentDate, dueDate: null, note: "" };
  const betrag = { category: "telefon", payment: "bank", amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }] } as const;
  await documents.updateDocument(ACTOR, id, mitKontierung({ ...angaben, ...betrag, amounts: [...betrag.amounts] }));
  if (buchen) await documents.bookDocument(ACTOR, id);
  return id;
}

async function legeRechnungAn(issueDate: string): Promise<string> {
  const invoices = await import("../../rechnungen/index.ts");
  const contacts = await import("../../stammdaten/contacts.ts");
  const kunde = await contacts.createContact(ACTOR, {
    ...{ kundennummer: "", name: "Nord & Süd GmbH", strasse: "Kai 5", plz: "20457", ort: "Hamburg", land: "DE" },
    ...{ email: "", ustId: "", iban: "", leitwegId: "", defaultFormat: null },
  });
  const entwurf = await invoices.createDraft(ACTOR, {
    ...{ contactId: kunde.id, issueDate, serviceFrom: issueDate, serviceTo: issueDate, paymentTermDays: 14, format: "zugferd", note: "" },
    taxTreatment: "regulaer",
    lines: [{ description: "Beratung", quantity: 1000, unit: "Std.", unitPrice: 500_00, taxRate: 1900 }],
  });
  return (await invoices.finalizeInvoice(ACTOR, entwurf.id, kleinunternehmerStand)).id;
}

describe.skipIf(!testDatabaseUrl)("Übertragung an DATEV (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let m: typeof import("../index.ts");
  let datev: Testdatev;
  const quelle = { rechnung: "", jpeg: "", webp: "", offen: "" };

  beforeAll(async () => {
    sql = await setupTestDb();
    datev = await starteDatevServer();
    const e = (await import("../../../env.ts")).env();
    e.DATEV_API_URL = datev.url;
    e.BETTER_AUTH_URL = "https://buch.beispiel.de";
    m = await import("../index.ts");
    await legeFirmaAn(sql);
    quelle.rechnung = await legeRechnungAn("2026-03-10");
    quelle.jpeg = await legeBelegAn(jpeg(1), "quittung.jpg", "Müller GmbH", "2026-03-12");
    quelle.webp = await legeBelegAn(WEBP, "foto.webp", "Foto Laden", "2026-03-13");
    quelle.offen = await legeBelegAn(jpeg(9), "offen.jpg", "Noch Offen", "2026-03-20", false);
  }, 300_000);
  afterAll(async () => {
    await datev?.schliessen();
    await sql?.end();
  });
  beforeEach(async () => {
    datev.leeren();
    await leeren(
      sql,
    )`truncate openbuch_datev_anfragen, openbuch_datev_stapelbuchungen, openbuch_datev_belege, openbuch_datev_uebertragungen, openbuch_datev_verbindungen, datev_exports`;
  });

  async function verbinde(werte: Partial<Parameters<typeof m.starteDatev>[1]> = {}) {
    const { url } = await m.starteDatev(ACTOR, { umgebung: "produktion", ...TESTCLIENT, dienst: "buchungen", steuer: "getrennt", ...werte });
    const ort = new URL((await fetch(url, { redirect: "manual" })).headers.get("location")!);
    const wert = (name: string) => ort.searchParams.get(name) ?? "";
    await m.beendeDatev(ACTOR, { state: wert("state"), code: wert("code"), error: wert("error"), beschreibung: wert("error_description") });
  }
  const sende = (werte: object = {}) => m.starteUebertragung(WER, { ...MAERZ, art: "monat", ...werte });
  /** Der nächste Minutenlauf, ohne die Wartezeit */
  const lauf = async () => {
    await sql`update openbuch_datev_uebertragungen set naechster_lauf = now(), arbeitet_bis = null where fertig_am is null`;
    return m.runDueDatev();
  };
  const vergehen = (minuten: number) => sql`update openbuch_datev_uebertragungen set uebergeben_am = uebergeben_am - ${`${minuten} minutes`}::interval`;
  const letzte = async () => (await sql`select * from openbuch_datev_uebertragungen order by erstellt_am desc limit 1`)[0]!;
  const maerz = async (umgebung: "produktion" | "sandbox" = "produktion") => (await m.datevMonate(umgebung, 2026))!.monate.find((x) => x.zeitraum === "m3")!;
  const stoere = (passt: RegExp, art: Stoerung["art"], antwort?: Stoerung["antwort"], mal = 1) =>
    datev.stoerungen.push({ passt, art, mal, ...(antwort ? { antwort } : {}) });
  const anzahl = (muster: RegExp) => datev.anfragen.filter((a) => muster.test(a)).length;
  const exporte = async () => (await sql`select * from datev_exports`).length;
  const vergeben = async () => (await sql`select * from openbuch_datev_stapelbuchungen`).length;
  const zeilen = (bytes: Buffer) => bytes.toString("latin1").trimEnd().split("\r\n");
  /** Übergeben und einmal beim Auftrag nachgefragt */
  const ganzerMonat = async () => {
    await sende();
    await lauf();
    await lauf();
  };

  it("sendet erst die Belege, dann den Stapel mit Verweisen darauf, und grün wird der Monat erst mit dem letzten Beleg", async () => {
    await verbinde();
    expect(await m.datevVorschau(MAERZ)).toMatchObject({ befunde: [], buchungen: 4, belege: 3, datei: null, schonUebertragen: false });
    expect((await maerz()).stand).toBe("offen");
    datev.warten = 1;
    const { id } = await sende();
    await m.runDueDatev();
    expect([...datev.belege.keys()].sort()).toEqual([quelle.rechnung, quelle.jpeg].sort());
    expect(datev.belege.get(quelle.jpeg)).toMatchObject({
      typ: "image/jpeg",
      angaben: { category: "OpenBuch", folder: "Eingangsrechnungen", register: "2026/03", note: "Eingangsbeleg RE-2026-03-12 Müller GmbH" },
    });
    expect(datev.belege.get(quelle.jpeg)!.bytes).toEqual(Buffer.from(jpeg(1)));
    const [auftrag] = datev.auftraege;
    expect(auftrag).toMatchObject({ referenz: id, dateiname: "EXTF_Buchungsstapel_2026-03.csv" });
    const stapel = auftrag!.bytes.toString("latin1");
    expect(zeilen(auftrag!.bytes)[0]!.split(";").slice(10, 16)).toEqual(["29098", "55003", "20260101", "4", "20260301", "20260331"]);
    for (const mit of [quelle.rechnung, quelle.jpeg]) expect(stapel).toContain(`"BEDI ""${mit.toUpperCase()}"""`);
    expect(stapel).not.toContain(quelle.webp.toUpperCase());

    expect(await maerz()).toMatchObject({ stand: "laeuft", buchungenOffen: 0, unterwegs: 4 });
    expect(await exporte()).toBe(0);
    await lauf();
    expect((await letzte()).status).toBe("pruefung");
    await lauf();
    expect(await letzte()).toMatchObject({ status: "uebertragen", buchungen: 4, belege: 2, belege_offen: 1, dateiname: "EXTF_Buchungsstapel_2026-03.csv" });
    expect(await maerz()).toMatchObject({ stand: "unvollstaendig", unterwegs: 0, belegeOffen: 1, belegeFehler: 1 });
    expect(await exporte()).toBe(1);
    const foto = (await m.datevMonat(MAERZ))!.belege.find((b) => b.quelleId === quelle.webp)!;
    expect(foto).toMatchObject({ status: "geht_nicht", fertig: false });
    expect(foto.fehler).toBeTruthy();

    await expect(sende()).rejects.toThrow("fehlt DATEV nichts");
    await m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "beleg", quelle: quelle.webp });
    expect((await maerz()).stand).toBe("vollstaendig");
    expect((await m.gesendeterStapel(id!)).bytes).toEqual(new Uint8Array(auftrag!.bytes));
  });

  it("findet den Stapel nach einer verlorenen Antwort in DATEV wieder, statt ihn noch einmal zu senden", async () => {
    await verbinde();
    stoere(POST, "verloren");
    await sende();
    await lauf();
    expect(await letzte()).toMatchObject({ status: "uebergabe", sendungen: 1 });
    await expect(sende()).rejects.toThrow("fehlt DATEV nichts");
    await expect(sende({ art: "erneut" })).rejects.toThrow("läuft schon eine Übertragung");
    await lauf();
    expect(await letzte()).toMatchObject({ status: "uebertragen", sendungen: 1 });
    expect(datev.auftraege).toHaveLength(1);
    expect(anzahl(POST)).toBe(1);
  });

  it("sendet nach einem Abbruch denselben Stapel ein zweites Mal nur, wenn DATEV ihn nach einer halben Stunde nicht kennt", async () => {
    await verbinde();
    stoere(POST, "stumm", undefined, 2);
    await sende();
    await lauf();
    const { sha256 } = await letzte();
    await lauf();
    expect(await letzte()).toMatchObject({ status: "uebergabe", sendungen: 1 });
    expect(anzahl(POST)).toBe(1);
    await vergehen(31);
    await lauf();
    expect(await letzte()).toMatchObject({ status: "uebergabe", sendungen: 2, sha256 });
    await vergehen(31);
    await lauf();
    expect(await letzte()).toMatchObject({ status: "ungewiss" });
    expect(await maerz()).toMatchObject({ stand: "ungewiss", buchungenOffen: 0, unterwegs: 4 });
    expect((await m.datevStoerungen()).map((x) => x.titel)).toEqual(["März 2026 ist vielleicht nicht bei DATEV"]);
    expect(anzahl(POST)).toBe(2);
    expect(datev.auftraege).toHaveLength(0);
    // Nur ein Mensch gibt die Buchungen frei
    await expect(sende()).rejects.toThrow("fehlt DATEV nichts");
    await m.entscheideUebertragung(ACTOR, { id: (await letzte()).id, was: "nicht_angekommen" });
    expect(await maerz()).toMatchObject({ stand: "fehler", buchungenOffen: 4 });
    await ganzerMonat();
    expect((await letzte()).status).toBe("uebertragen");
    expect(datev.auftraege).toHaveLength(1);
    expect(await m.datevStoerungen()).toEqual([]);
  });

  it("nimmt nach einem Neustart mitten im Hochladen und mitten in der Übergabe die Arbeit auf, ohne etwas doppelt zu senden", async () => {
    await verbinde();
    // Der Beleg kam an, seine Bestätigung nicht mehr
    stoere(PUT, "verloren");
    await sende();
    await lauf();
    expect(datev.belege.size).toBe(1);
    expect((await letzte()).status).toBe("belege");
    await lauf();
    expect(datev.belege.size).toBe(2);
    const gesendet = await sql`select code from openbuch_datev_belege where status = 'gesendet' order by code nulls last`;
    expect(gesendet.map((b) => b.code)).toEqual(["DCO01012", null]);
    expect(datev.auftraege).toHaveLength(1);
    // Absturz zwischen dem Senden und dem Merken der Antwort
    await sql`update openbuch_datev_uebertragungen set status = 'uebergabe', auftrag = null`;
    await lauf();
    expect((await letzte()).status).toBe("uebertragen");
    expect(anzahl(POST)).toBe(1);
  });

  it("legt bei zwei Klicks eine Übertragung an und sendet mit drei Läufen zugleich einen Stapel", async () => {
    await verbinde();
    const klicks = await Promise.allSettled([sende(), sende()]);
    expect(klicks.filter((k) => k.status === "fulfilled")).toHaveLength(1);
    await Promise.all([m.runDueDatev(), m.runDueDatev(), m.runDueDatev()]);
    await lauf();
    expect(anzahl(POST)).toBe(1);
    expect(datev.auftraege).toHaveLength(1);
    expect((await letzte()).status).toBe("uebertragen");
  });

  it("zeigt einen abgelehnten Stapel mit dem Grund, gibt die Buchungen frei und fragt DATEV vor dem nächsten Mal neu", async () => {
    await verbinde();
    datev.mandanten.get("29098-55003")!.stapel = "fehler";
    await ganzerMonat();
    expect(await letzte()).toMatchObject({ status: "fehler", code: "1008838", hilfe: "https://wissensplattform.apps.datev.de/help/document/1008838" });
    expect((await letzte()).meldung).toContain("Die Kanzlei gibt es frei");
    expect(await maerz()).toMatchObject({ stand: "fehler", buchungenOffen: 4 });
    expect([await exporte(), await vergeben()]).toEqual([0, 0]);
    datev.mandanten.get("29098-55003")!.jahre = [{ von: "2026-01-01", bis: "2026-12-31", laenge: 6, rahmen: 3 }];
    expect((await m.datevVorschau(MAERZ)).befunde).toEqual([{ schwere: "sperre", text: expect.stringContaining("in DATEV 6 Stellen, im Stapel 4") }]);
    await expect(sende()).rejects.toThrow("6 Stellen");
  });

  it("meldet einen Stapel, den DATEV nur zum Teil übernimmt, und sendet den Rest nicht von selbst", async () => {
    await verbinde();
    datev.mandanten.get("29098-55003")!.stapel = "teil";
    await ganzerMonat();
    expect((await letzte()).status).toBe("teilweise");
    expect((await letzte()).meldung).toMatch(/nur \d+ von \d+ Buchungssätzen/);
    expect((await maerz()).stand).toBe("unvollstaendig");
    await expect(sende()).rejects.toThrow("fehlt DATEV nichts");
    await m.entscheideUebertragung(ACTOR, { id: (await letzte()).id, was: "angekommen" });
    expect((await letzte()).status).toBe("uebertragen");
  });

  it.each([
    [403, { type: "https://wissensplattform.apps.datev.de/help/document/1008829" }, "fehlt dir das Recht"],
    [404, "", "kennt diese Berater- und Mandantennummer nicht"],
    [413, { type: "https://wissensplattform.apps.datev.de/help/document/1008833" }, "zu viele"],
    [415, "", "Dateiformat"],
  ])("beendet die Übertragung bei %i und gibt die Buchungen frei", async (status, inhalt, text) => {
    await verbinde();
    stoere(POST, "antwort", [status, inhalt]);
    await ganzerMonat();
    expect((await letzte()).status).toBe("fehler");
    expect((await letzte()).meldung).toContain(text);
    expect(await vergeben()).toBe(0);
    expect(anzahl(POST)).toBe(1);
  });

  it.each([
    [429, POST],
    [423, POST],
    [429, PUT],
    [503, PUT],
    [500, PUT],
  ])("wartet bei %i und macht danach weiter", async (status, wo) => {
    await verbinde();
    stoere(wo, "antwort", [status, "", { "retry-after": "120" }]);
    await sende();
    await lauf();
    const wartet = await letzte();
    expect(wartet.fertig_am).toBeNull();
    const sekunden = (new Date(wartet.naechster_lauf).getTime() - Date.now()) / 1000;
    expect(sekunden).toBeGreaterThan(status === 500 ? 3500 : 100);
    expect(sekunden).toBeLessThan(status === 500 ? 3700 : 125);
    expect((await maerz()).stand).toBe("laeuft");
    await lauf();
    await lauf();
    expect((await letzte()).status).toBe("uebertragen");
    expect(datev.auftraege).toHaveLength(1);
  });

  it("sucht nach 503 auf den Stapel erst in DATEV und wartet beim Auftrag auf bessere Zeiten", async () => {
    await verbinde();
    stoere(POST, "antwort", [503, ""]);
    await sende();
    await lauf();
    expect((await letzte()).status).toBe("uebergabe");
    await vergehen(31);
    await lauf();
    expect(datev.auftraege).toHaveLength(1);
    stoere(AUFTRAG, "antwort", [500, ""]);
    await lauf();
    expect((await letzte()).status).toBe("pruefung");
    await lauf();
    expect((await letzte()).status).toBe("uebertragen");
  });

  it("hört nach Stunden der Störung auf und sagt es", async () => {
    await verbinde();
    stoere(PUT, "antwort", [503, ""], 50);
    await sende();
    for (let i = 0; i < 9; i++) await lauf();
    expect(await letzte()).toMatchObject({ status: "fehler", meldung: expect.stringContaining("über Stunden gestört") });
    expect(anzahl(PUT)).toBe(8);
    expect(await vergeben()).toBe(0);
  });

  it("erneuert das Token mit mehreren Läufen zugleich nur einmal und wartet nach dem Ende der Anmeldung auf die nächste", async () => {
    await verbinde();
    const { zugriffstoken } = await import("./konto.ts");
    const altes = await zugriffstoken("produktion");
    datev.abgelaufen();
    const neue = await Promise.all([1, 2, 3].map(() => zugriffstoken("produktion", altes)));
    expect(new Set(neue).size).toBe(1);
    expect(datev.erneuerungen).toBe(1);

    await sende();
    datev.abgelaufen();
    await lauf();
    expect(datev.erneuerungen).toBe(2);
    datev.beendet();
    await lauf();
    expect((await m.datevVerbindungStand("produktion")).entzogen).toBe(true);
    expect((await letzte()).status).toBe("pruefung");
    expect((await m.datevStoerungen())[0]!.titel).toBe("Anmeldung bei DATEV abgelaufen");
    await expect(sende()).rejects.toThrow("Verbinde OpenBuch neu");
    await verbinde();
    await lauf();
    expect((await letzte()).status).toBe("uebertragen");
    expect(anzahl(POST)).toBe(1);
  });

  it("sendet später nur, was dazukam, und den ganzen Monat nur ausdrücklich noch einmal", async () => {
    await verbinde();
    await ganzerMonat();
    const spaet = await legeBelegAn(jpeg(2), "spaet.jpg", "Spät AG", "2026-03-28");
    expect(await maerz()).toMatchObject({ stand: "neu", buchungenOffen: 1, belegeOffen: 2 });
    expect(await m.datevVorschau(MAERZ)).toMatchObject({ buchungen: 1, belege: 1, datei: null, schonUebertragen: true });
    await ganzerMonat();
    const [erster, zweiter] = datev.auftraege;
    expect(zweiter!.bytes.toString("latin1")).toContain(spaet.toUpperCase());
    expect(zweiter!.bytes.toString("latin1")).not.toContain(quelle.jpeg.toUpperCase());
    const vorher = await vergeben();

    await sende({ art: "erneut" });
    await lauf();
    await lauf();
    const dritter = datev.auftraege[2]!;
    expect(zeilen(dritter.bytes)).toHaveLength(zeilen(erster!.bytes).length + zeilen(zweiter!.bytes).length - 2);
    expect(await vergeben()).toBe(vorher);
    expect(anzahl(PUT)).toBe(3);
  });

  it("fragt nach, wenn Buchungen schon in einer heruntergeladenen Datei stehen", async () => {
    const { datevExport } = await import("../../auswertungen/index.ts");
    await datevExport(2026, new Date(), WER, "m3");
    await verbinde();
    const vorschau = await m.datevVorschau(MAERZ);
    expect(vorschau.datei).toMatchObject({ person: "Max Mustermann", buchungen: vorschau.buchungen });
    await expect(sende()).rejects.toThrow("schon in einem früheren Stapel");
    await sende({ datei: "vermerken" });
    await lauf();
    expect(anzahl(POST)).toBe(0);
    expect(datev.belege.size).toBeGreaterThan(1);
    expect((await maerz()).buchungenOffen).toBe(0);
  });

  it("sendet ohne Stapel alle Belege mit Belegtyp und ohne Ablage, auch ungebuchte", async () => {
    await verbinde({ dienst: "belege" });
    await ganzerMonat();
    expect(datev.belege.get(quelle.offen)!.angaben).toEqual({ note: "Eingangsbeleg RE-2026-03-20 Noch Offen", document_type: "Rechnungseingang" });
    expect(datev.belege.get(quelle.rechnung)!.angaben.document_type).toBe("Rechnungsausgang");
    expect(anzahl(POST)).toBe(0);
    expect(await letzte()).toMatchObject({ status: "uebertragen", art: "belege", sha256: null });
  });

  it("sendet einen nachgereichten Beleg einzeln", async () => {
    await verbinde();
    await ganzerMonat();
    await expect(sende({ art: "belege" })).rejects.toThrow("Wähl zuerst");
    await sende({ art: "belege", quellen: [quelle.webp] });
    await lauf();
    expect(await letzte()).toMatchObject({ art: "belege", status: "uebertragen", belege_offen: 1 });
    expect(anzahl(POST)).toBe(1);
  });

  it("hält Testumgebung und Produktion getrennt", async () => {
    await verbinde();
    await verbinde({ umgebung: "sandbox", beraterNr: "455148", mandantNr: "1" });
    await m.starteUebertragung(WER, { ...MAERZ, umgebung: "sandbox", art: "monat" });
    await lauf();
    await lauf();
    expect(datev.auftraege.map((a) => a.mandant)).toEqual(["455148-1"]);
    expect(zeilen(datev.auftraege[0]!.bytes)[0]).toContain(";455148;1;");
    expect((await maerz("sandbox")).buchungenOffen).toBe(0);
    expect(await maerz()).toMatchObject({ stand: "offen" });
    expect(await exporte()).toBe(0);
    expect(datev.anfragen.filter((a) => /\/platform\/v\d\/clients\/455148/.test(a))).toEqual([]);
  });

  it("schreibt jede Anfrage ins Protokoll, nie mit Token oder Clientschlüssel, und fragt DATEV sparsam", async () => {
    await verbinde();
    datev.abgelaufen();
    await ganzerMonat();
    const geheim = [TESTCLIENT.clientSecret, ...datev.sitzungen.flatMap((s) => [s.zugriff, s.refresh])];
    const protokoll = await m.protokollDatei("produktion");
    const audit = (
      await sql<
        { zeile: string }[]
      >`select coalesce(new_value::text, '') || coalesce(old_value::text, '') as zeile from audit_log where table_name like 'openbuch_datev_%'`
    )
      .map((z) => z.zeile)
      .join("\n");
    for (const wert of geheim) {
      expect(protokoll).not.toContain(wert);
      expect(audit).not.toContain(wert);
    }
    expect(protokoll).not.toMatch(/Bearer|Basic /);
    expect(protokoll).toContain("/extf-files/import");
    expect(protokoll).toContain("x-global-transaction-id");
    expect(audit).toContain("EXTF_Buchungsstapel_2026-03.csv");
    // Verbinden: Person, Mandant, Belege online, Formate; danach die Liste der Aufträge vor dem Senden und der Auftrag selbst
    expect(anzahl(/^GET (?!.*authorize)/)).toBeLessThanOrEqual(7);
  });

  it("gibt beim Trennen frei, was noch nicht übergeben ist, und lässt Übergebenes offen", async () => {
    await verbinde();
    await sende();
    expect(await m.trenneDatev(ACTOR, "produktion")).toEqual({ widerrufen: true });
    expect(datev.widerrufen).toEqual(["refresh_token", "access_token"]);
    expect(await letzte()).toMatchObject({ status: "fehler" });
    expect(await vergeben()).toBe(0);
    await verbinde();
    datev.warten = 9;
    await sende();
    await lauf();
    await m.trenneDatev(ACTOR, "produktion");
    expect((await letzte()).status).toBe("ungewiss");
    expect(await vergeben()).toBeGreaterThan(0);
    expect((await sql`select mandant, verbunden_am from openbuch_datev_verbindungen`)[0]).toEqual({ mandant: null, verbunden_am: null });
    await verbinde();
    datev.warten = 0;
    datev.auftraege[0]!.warten = 0;
    await m.entscheideUebertragung(ACTOR, { id: (await letzte()).id, was: "nachsehen" });
    await lauf();
    expect((await letzte()).status).toBe("uebertragen");
    expect(anzahl(POST)).toBe(1);
  });
});
