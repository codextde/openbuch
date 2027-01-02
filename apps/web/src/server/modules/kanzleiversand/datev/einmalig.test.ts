import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mitSicht, type Sicht } from "../../../rechte/sicht.ts";
import { testDatabaseUrl } from "../../../test-db.ts";
import { mitKontierung } from "../../belege/test-kontierung.ts";
import { AUFTRAG, datevAufbau, LISTE, MAERZ, POST, PUT, TAG, WER } from "./test-datev-aufbau.ts";
import { ACTOR } from "./test-datev-daten.ts";

// Keine KI-Auslesung im Test
vi.mock("../../belege/extraction.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../belege/extraction.ts")>()),
  extractionAvailable: () => false,
}));

/** Exporte ja, Lohn nein */
const OHNE_LOHN: Sicht = (was) => was === "exporte";

/* Jeder Stapel geht einmal hinaus, nichts davon fehlt unbemerkt, und wer die Namen aus dem Lohn sieht */
describe.skipIf(!testDatabaseUrl)("Jede Buchung genau einmal bei DATEV (Postgres)", { timeout: 60_000 }, () => {
  let t: Awaited<ReturnType<typeof datevAufbau>>;
  beforeAll(async () => {
    t = await datevAufbau(mitKontierung);
  }, 300_000);
  afterAll(() => t?.schliessen());
  beforeEach(() => t.beginne());

  it("ersetzt mit dem ganzen Monat die unklare Übertragung, und niemand entscheidet mehr über sie", async () => {
    const erste = await t.unklar();
    const zweite = await t.gesendet({ art: "erneut" });
    expect([(await t.zeile(erste)).status, (await t.zeile(zweite)).status]).toEqual(["ersetzt", "uebertragen"]);
    expect((await t.maerz()).stand).toBe("vollstaendig");
    for (const was of ["nicht_angekommen", "angekommen", "nachsehen"] as const) await expect(t.entscheide(erste, was)).rejects.toThrow("hat sich geändert");
    await expect(t.sende({ bestaetigt: true })).rejects.toThrow("fehlt DATEV nichts");
    expect(t.datev.auftraege).toHaveLength(1);
  });

  it("fragt auf Wunsch noch einmal nach und sendet dabei nie", async () => {
    const id = await t.unklar();
    expect(await t.entscheide(id, "nachsehen")).toEqual({ antwort: "DATEV nennt zu diesem Stapel weiter keinen Auftrag." });
    t.stoere(LISTE, "antwort", [503, ""]);
    expect((await t.entscheide(id, "nachsehen")).antwort).toContain("lässt sich gerade nicht fragen");
    expect(await t.zeile(id)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("nennt keinen Auftrag") });
    expect([t.anzahl(POST), (await t.maerz()).buchungenOffen]).toEqual([1, 0]);
  });

  it("zeigt nach einer abgelehnten zweiten Übertragung nicht grün, sondern offene Buchungen", async () => {
    const erste = await t.gesendet();
    expect((await t.maerz()).stand).toBe("vollstaendig");
    t.datev.mandanten.get("29098-55003")!.stapel = "fehler";
    const zweite = await t.gesendet({ art: "erneut" });
    expect([(await t.zeile(erste)).status, (await t.zeile(zweite)).status]).toEqual(["ersetzt", "fehler"]);
    expect(await t.maerz()).toMatchObject({ stand: "fehler", buchungenOffen: 3 });
    t.datev.mandanten.get("29098-55003")!.stapel = "ok";
    await t.gesendet();
    expect((await t.maerz()).stand).toBe("vollstaendig");
  });

  it("zeigt die Namen aus dem Lohn nur mit dem Recht dafür", async () => {
    const id = await t.gesendet();
    expect(t.datev.auftraege[0]!.bytes.toString("latin1")).toContain("Jan Muster");
    await expect(mitSicht(OHNE_LOHN, () => t.m.gesendeterStapel(id))).rejects.toThrow("Namen aus dem Lohn");
    expect((await mitSicht(OHNE_LOHN, () => t.protokoll())).stapelGesperrt).toBe(true);
    expect((await t.protokoll()).stapelGesperrt).toBe(false);
    expect(Buffer.from((await t.m.gesendeterStapel(id)).bytes)).toEqual(t.datev.auftraege[0]!.bytes);
  });

  it("sendet dieselben Texte wie die Datei eines Inhabers, egal wer geklickt hat", async () => {
    const { datevExport } = await import("../../auswertungen/index.ts");
    const datei = await datevExport(2026, new Date(), { ...WER, festhalten: false }, "m3");
    await mitSicht(OHNE_LOHN, async () => {
      await t.sende({ bestaetigt: true });
      await t.m.runDueDatev();
    });
    const ohneKopf = (bytes: Uint8Array) =>
      Buffer.from(bytes)
        .toString("latin1")
        .replaceAll(/"BEDI [^;]*/g, "")
        .split("\r\n")
        .slice(1);
    expect(ohneKopf(t.datev.auftraege[0]!.bytes)).toEqual(ohneKopf(datei.bytes));
  });

  it("löscht das Protokoll nach 30 Tagen, auch wenn nichts hinausgeht", async () => {
    await t.sql`update openbuch_datev_anfragen set am = now() - interval '200 days'`;
    expect(await t.m.protokollDatei("produktion")).toBe("");
    await t.m.runDueDatev();
    expect(await t.sql`select 1 from openbuch_datev_anfragen`).toHaveLength(0);
  });

  it("schließt beim Wechsel der Mandantennummer, was offen ist, zeigt es unter der alten Nummer und fragt unter der neuen danach", async () => {
    t.datev.warten = 9;
    const { id } = await t.sende();
    await t.lauf();
    expect((await t.zeile(id)).status).toBe("pruefung");
    t.datev.mandanten.set("29098-55004", t.datev.mandanten.get("29098-55003")!);
    await t.sql`update company set datev_mandant_nr = '55004'`;
    await t.verbinde({ clientSecret: "" });
    expect(await t.zeile(id)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("anderen Mandanten") });
    expect(await t.m.datevUngeklaert()).toMatchObject([{ id, titel: "März 2026", mandant: "29098-55003", status: "ungewiss" }]);
    expect((await t.m.datevStoerungen()).map((x) => x.titel)).toEqual(["März 2026 ist vielleicht nicht ganz bei DATEV (Mandant 29098 / 55003)"]);
    await expect(t.entscheide(id, "nachsehen")).rejects.toThrow("demselben Mandanten");
    // Der unsichere Fall warnt so deutlich wie der sichere
    expect(await t.frueheres()).toEqual([expect.stringMatching(/Mandant 29098 \/ 55003, Ausgang offen$/)]);
    await expect(t.sende()).rejects.toThrow("kann die Kanzlei schon etwas haben");
    // Auch ohne jede Verbindung bleibt es sichtbar
    await t.m.trenneDatev(ACTOR, "produktion");
    expect(await t.m.datevStoerungen()).toHaveLength(1);
    await t.entscheide(id, "angekommen");
    expect(await t.m.datevUngeklaert()).toEqual([]);
  });

  it("sendet nach langer Pause nicht von selbst, auch wenn DATEV den Auftrag nicht mehr nennt", async () => {
    t.stoere(POST, "verloren");
    const { id } = await t.sende();
    await t.lauf();
    t.datev.auftraege.length = 0;
    await t.vergehen(60 * TAG);
    await t.lauf();
    expect((await t.zeile(id)).status).toBe("ungewiss");
    expect(t.anzahl(POST)).toBe(1);
  });

  it("sendet einen Auftrag, der länger als drei Tage wartet, nicht mehr von selbst", async () => {
    const { id } = await t.sende();
    await t.vergehen(4 * TAG);
    await t.lauf();
    expect(await t.zeile(id)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("länger als drei Tage") });
    expect([t.anzahl(POST), t.anzahl(PUT)]).toEqual([0, 0]);
  });

  it("macht aus einer einzelnen fehlenden Antwort nach einem Tag keinen unklaren Monat", async () => {
    t.datev.warten = 1;
    const { id } = await t.sende();
    await t.lauf();
    await t.vergehen(3 * TAG);
    t.datev.auftraege[0]!.warten = 0;
    t.stoere(AUFTRAG, "stumm");
    await t.lauf();
    expect(await t.zeile(id)).toMatchObject({ status: "pruefung", versuche: 1 });
    await t.lauf();
    expect((await t.zeile(id)).status).toBe("uebertragen");
  });

  it("sagt nach vielen Versuchen, dass DATEV sich nicht fragen lässt, und nach einem Tag, dass es nicht fertig wird", async () => {
    t.datev.warten = 99;
    const { id } = await t.sende();
    await t.lauf();
    t.stoere(AUFTRAG, "antwort", [500, ""], 24);
    for (let i = 0; i < 24; i++) await t.lauf();
    expect(await t.zeile(id)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("lässt sich nicht nach dem Stapel fragen") });
    expect(await t.entscheide(id, "nachsehen")).toEqual({ antwort: "DATEV hat den Stapel und verarbeitet ihn noch." });

    const { id: zweite } = await t.sende({ art: "erneut", bestaetigt: true });
    await t.sql`update openbuch_datev_uebertragungen set fremde = ${t.datev.auftraege.map((a) => a.id)} where id = ${id}`;
    await t.lauf();
    await t.vergehen(2 * TAG);
    await t.lauf();
    expect((await t.zeile(zweite)).meldung).toContain("nach mehr als einem Tag nicht fertig");
  });

  it("sieht bei einem Konflikt nach, statt die Buchungen freizugeben", async () => {
    t.stoere(POST, "antwort", [409, ""]);
    const { id } = await t.sende();
    await t.lauf();
    expect(await t.zeile(id)).toMatchObject({ status: "uebergabe", meldung: "DATEV meldet, dass es diesen Stapel schon hat." });
    await t.vergehen(31);
    await t.lauf();
    expect(await t.maerz()).toMatchObject({ stand: "ungewiss", buchungenOffen: 0 });
    expect(t.anzahl(POST)).toBe(1);
  });

  it("gibt nach einer Ablehnung nichts frei, wenn DATEV trotzdem übernommene Sätze nennt", async () => {
    t.datev.warten = 1;
    const { id } = await t.sende();
    await t.lauf();
    Object.assign(t.datev.auftraege[0]!, { warten: 0, ergebnis: "failed", saetze: 2 });
    await t.lauf();
    expect(await t.zeile(id)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("2 übernommene Buchungssätze") });
  });

  it("verweist auf keinen Beleg, den DATEV unter einer anderen Kennung hat", async () => {
    t.stoere(PUT, "antwort", [409, { error: "#DCO01253" }]);
    await t.gesendet();
    expect(t.datev.auftraege[0]!.bytes.toString("latin1")).not.toContain("BEDI");
    const [b] = (await t.protokoll()).belege;
    expect(b).toMatchObject({ status: "geht_nicht", fertig: false, fehler: expect.stringContaining("anderen Kennung") });
    expect((await t.maerz()).stand).toBe("unvollstaendig");
  });

  it("nennt einen nachgereichten Beleg nicht verknüpft, bis die Kanzlei es getan hat oder der Monat neu hinausgeht", async () => {
    t.stoere(PUT, "antwort", [400, { error: "#DCO01245" }]);
    await t.gesendet();
    await t.gesendet({ art: "belege", quellen: [t.beleg] });
    expect(await t.maerz()).toMatchObject({ stand: "unvollstaendig", belegeOffen: 0, belegeOhneVerweis: 1 });
    expect((await t.protokoll()).belege[0]).toMatchObject({ status: "gesendet", ohneVerweis: true });
    await t.m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "verknuepft", quelle: t.beleg });
    expect(await t.maerz()).toMatchObject({ stand: "bestaetigt", bestaetigt: { name: "Max Mustermann", vonDir: true, am: expect.any(Date) } });
    expect((await t.protokoll()).belege[0]).toMatchObject({ ohneVerweis: false, verknuepft: { name: "Max Mustermann" } });

    await t.gesendet({ art: "erneut" });
    expect(t.datev.auftraege[1]!.bytes.toString("latin1")).toContain(`"BEDI ""${t.beleg.toUpperCase()}"""`);
    expect(await t.maerz()).toMatchObject({ stand: "vollstaendig", bestaetigt: null });
  });

  it("widerruft die Anmeldung auch, wenn OpenBuch sie nicht speichern konnte", async () => {
    await t.m.trenneDatev(ACTOR, "produktion");
    t.datev.widerrufen = [];
    await t.sql`alter table openbuch_datev_verbindungen add constraint kaputt check (mandant is null) not valid`;
    await expect(t.verbinde({ clientSecret: "" })).rejects.toThrow();
    await t.sql`alter table openbuch_datev_verbindungen drop constraint kaputt`;
    expect(t.datev.widerrufen).toEqual(["refresh_token", "access_token"]);
  });
});
