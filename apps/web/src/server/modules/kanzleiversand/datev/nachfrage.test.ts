import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runReadOnly } from "../../../db/actor.ts";
import { testDatabaseUrl } from "../../../test-db.ts";
import { mitKontierung } from "../../belege/test-kontierung.ts";
import { datevAufbau, LISTE, MAERZ, POST, TAG, WER } from "./test-datev-aufbau.ts";
import { ACTOR } from "./test-datev-daten.ts";

// Keine KI-Auslesung im Test
vi.mock("../../belege/extraction.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../belege/extraction.ts")>()),
  extractionAvailable: () => false,
}));

const FRAGT = "kann die Kanzlei schon etwas haben";

/* Bewiesen, offen oder von einem Menschen bestätigt: wann OpenBuch fragt, was es weiter beobachtet und was nie grün wird */
describe.skipIf(!testDatabaseUrl)("Was die Kanzlei schon haben kann (Postgres)", { timeout: 60_000 }, () => {
  let t: Awaited<ReturnType<typeof datevAufbau>>;
  let auswertungen: typeof import("../../auswertungen/index.ts");
  beforeAll(async () => {
    t = await datevAufbau(mitKontierung);
    auswertungen = await import("../../auswertungen/index.ts");
    await t.sql`insert into "user" (id, name, email, role) values ('beraterin', 'Erika Beispiel', 'erika@example.com', 'steuerberatung')`;
  }, 300_000);
  afterAll(() => t?.schliessen());
  beforeEach(() => t.beginne());

  /** Als hätte ein Backup sie nie gekannt */
  const vergiss = (id: string) =>
    t.sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`delete from journal_lines where entry_id = ${id}`;
      await tx`delete from journal_entries where id = ${id}`;
    });
  const lade = (zeitraum?: string) => auswertungen.datevExport(2026, new Date(), { ...WER, festhalten: false }, zeitraum);
  /** DATEV hat genau diese Aufträge nicht mehr in seiner Liste */
  const verschwunden = () => {
    t.datev.auftraege.length = 0;
  };

  describe("fragt vor dem Senden, wenn der Monat schon einmal hinausging:", () => {
    it.each<[string, () => Promise<unknown>, RegExp]>([
      ["direkt", () => t.gesendet().then(() => t.buche("Nachbuchung", "2026-03-30")), /3 Buchungen an DATEV gesendet.*dort angekommen/],
      ["nur ein Beleg", () => t.gesendet({ art: "belege", quellen: [t.beleg] }), /1 Beleg an DATEV gesendet/],
      ["als Datei, von einem Mitarbeiter", () => lade("m3"), /Stapel als Datei heruntergeladen \(Max Mustermann\)/],
      ["als Datei für das ganze Jahr", () => lade(), /Stapel als Datei/],
      [
        "als Datei, von der Steuerberatung selbst",
        () => runReadOnly(() => auswertungen.datevExport(2026, new Date(), { id: "beraterin", role: "steuerberatung", festhalten: false }, "m3")),
        /Stapel als Datei heruntergeladen \(Erika Beispiel\)/,
      ],
      ["als Belegpaket", () => runReadOnly(() => auswertungen.merkeBelegabruf("beraterin", 2026, "m3")), /Belegpaket als Datei heruntergeladen \(Erika/],
      [
        "per E-Mail",
        () =>
          t.sql`insert into openbuch_kanzleisendungen (art, quelle_id, adresse, status, gesendet_am) values ('beleg', ${t.beleg}, 'k@example.com', 'gesendet', now())`,
        /1 Beleg per E-Mail an die Kanzlei/,
      ],
      [
        "mit einem Vermerk",
        () => t.m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "monat", buchungen: 3 }).then(() => t.buche("Nachbuchung", "2026-03-30")),
        /3 Buchungen als anders übergeben vermerkt \(Max Mustermann\)/,
      ],
    ])("%s", async (_, hinaus, text) => {
      expect(await t.frueheres()).toEqual([]);
      const ergebnis = await hinaus();
      expect((await t.frueheres()).join("\n")).toMatch(text);
      await expect(t.sende()).rejects.toThrow(FRAGT);
      await expect(t.sende({ art: "erneut" })).rejects.toThrow(FRAGT);
      await expect(t.sende({ bestaetigt: true })).resolves.toMatchObject({ id: expect.any(String) });
      if (typeof ergebnis === "string") await vergiss(ergebnis);
      await t.sql`delete from openbuch_kanzleisendungen`;
    });

    it("als Datei, bevor es dieses Protokoll gab: Die Migration übernimmt die Exporte des Inhabers mit ihren Buchungen", async () => {
      await auswertungen.datevExport(2026, new Date(), WER, "m3");
      const spaet = await t.buche("Nachbuchung", "2026-03-30");
      const [gemerkt] = await t.sql`select buchungen from openbuch_datev_abrufe`;
      await t.sql`delete from openbuch_datev_abrufe`;
      const migration = await readFile(new URL("../../../../../drizzle-openbuch/datev_0001_verbindung.sql", import.meta.url), "utf8");
      await t.sql.unsafe(/WITH gebucht[\s\S]*?FROM datev_exports x;/.exec(migration)![0]);
      const [uebernommen] = await t.sql`select person, von::text, bis::text, buchungen from openbuch_datev_abrufe`;
      expect(uebernommen).toMatchObject({ person: ACTOR, von: "2026-03-01", bis: "2026-03-31" });
      expect(uebernommen!.buchungen.toSorted()).toEqual(gemerkt!.buchungen.toSorted());
      expect((await t.protokoll()).vermerk).toMatchObject({ buchungen: 3, spaeter: 1 });
      await vergiss(spaet);
    });

    it("aber nicht nach einer Datei ohne Buchungen dieses Monats und nicht nach einer Ablehnung", async () => {
      await lade("m1");
      t.datev.mandanten.get("29098-55003")!.stapel = "fehler";
      await t.gesendet({ bestaetigt: false });
      expect((await t.maerz()).stand).toBe("fehler");
      expect(await t.frueheres()).toEqual([]);
    });
  });

  it("lässt nach einer abgelehnten zweiten Übertragung nichts weg und zeigt „anders übergeben“ nie grün", async () => {
    await t.gesendet();
    verschwunden();
    t.datev.mandanten.get("29098-55003")!.stapel = "fehler";
    await t.gesendet({ art: "erneut" });
    expect((await t.m.datevStoerungen()).map((x) => x.titel)).toEqual(["März 2026 ging nicht an DATEV"]);
    // Was hinausginge, ist der ganze Rest; einen Weg, ihn still auszulassen, gibt es nicht
    expect(await t.vorschau()).toMatchObject({ buchungen: 3, frueheres: [{ text: expect.stringContaining("ersetzt") }] });
    await expect(t.sende()).rejects.toThrow(FRAGT);
    expect(await t.maerz()).toMatchObject({ stand: "fehler", buchungenOffen: 3 });

    const spaet = await t.buche("Nachbuchung", "2026-03-30");
    expect((await t.protokoll()).vermerk).toMatchObject({ buchungen: 3, spaeter: 1 });
    await expect(t.m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "monat", buchungen: 4 })).rejects.toThrow("hat sich geändert");
    await t.m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "monat", buchungen: 3 });
    expect(await t.maerz()).toMatchObject({ buchungenOffen: 1, buchungenBestaetigt: 3 });
    await vergiss(spaet);
    // Der Beleg liegt seit der ersten Übertragung bei DATEV; ob die Buchungen der Kanzlei auf ihn verweisen, weiß nur sie
    expect(await t.maerz()).toMatchObject({ stand: "unvollstaendig", belegeOhneVerweis: 1 });
    await t.m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "verknuepft", quelle: t.beleg });
    expect(await t.maerz()).toMatchObject({ stand: "bestaetigt", bestaetigt: { name: "Max Mustermann", vonDir: true, am: expect.any(Date) } });
    expect((await t.maerz("beraterin")).bestaetigt).toMatchObject({ name: "Max Mustermann", vonDir: false });
    expect(await t.m.datevStoerungen()).toEqual([]);

    // Der ganze Monat noch einmal: Erst was DATEV beweist, ist vollständig
    t.datev.mandanten.get("29098-55003")!.stapel = "ok";
    await t.gesendet({ art: "erneut" });
    expect(await t.maerz()).toMatchObject({ stand: "vollstaendig", bestaetigt: null });
  });

  describe("sieht nach einer verlorenen Antwort einige Tage weiter nach", () => {
    it("und meldet sofort, wenn DATEV beide hat", async () => {
      const erste = await t.unklar(true);
      await t.entscheide(erste, "nicht_angekommen");
      const zweite = await t.gesendet();
      expect((await t.maerz()).stand).toBe("vollstaendig");
      await t.vergehen(2 * TAG);
      t.datev.auftraege[0]!.versteckt = false;
      await t.lauf();
      expect(t.datev.auftraege).toHaveLength(2);
      expect([(await t.zeile(erste)).status, (await t.zeile(zweite)).status]).toEqual(["doppelt", "uebertragen"]);
      expect((await t.maerz()).stand).toBe("doppelt");
      const [meldung] = await t.m.datevStoerungen();
      expect(meldung).toMatchObject({ id: `${erste}:doppelt`, titel: "März 2026 steht doppelt bei DATEV" });
      for (const id of [erste, zweite]) {
        const { saetze } = await t.zeile(id);
        expect(meldung!.text).toMatch(new RegExp(`EXTF_Buchungsstapel_2026-03.csv vom [^,]+, [^,]+, ${saetze} Buchungssätze, Reference-Id ${id}`));
      }
      expect(meldung!.text).toContain("Welcher bleibt, entscheidet die Kanzlei. OpenBuch empfiehlt den zweiten");
      const { meldeDatev } = await import("../../benachrichtigung/index.ts");
      await meldeDatev();
      await meldeDatev();
      expect(await t.sql`select titel from openbuch_benachrichtigungen where schluessel = ${`datev:${erste}:doppelt`}`).toHaveLength(1);
      // Dass er gelöscht ist, sagt ein Mensch: Grün wird der Monat davon nicht
      await t.entscheide(erste, "geloescht");
      expect(await t.maerz()).toMatchObject({ stand: "bestaetigt", bestaetigt: { name: "Max Mustermann" } });
      expect(await t.m.datevStoerungen()).toEqual([]);
    });

    it("und merkt auch nach „Ganzen Monat noch einmal senden“, dass der erste doch da ist", async () => {
      const erste = await t.unklar(true);
      await t.gesendet({ art: "erneut" });
      t.datev.auftraege[0]!.versteckt = false;
      await t.lauf();
      expect((await t.zeile(erste)).status).toBe("doppelt");
    });

    it.each([
      ["beim Nachsehen", "now()"],
      ["erst in der Liste vor dem Stapel", "now() + interval '1 hour'"],
    ])("und sendet kein zweites Mal, wenn der erste vorher auftaucht, %s", async (_, naechstesNachsehen) => {
      const erste = await t.unklar(true);
      await t.entscheide(erste, "nicht_angekommen");
      const { id: zweite } = await t.sende({ bestaetigt: true });
      await t.sql`update openbuch_datev_uebertragungen set naechster_lauf = ${t.sql.unsafe(naechstesNachsehen)} where id = ${erste}`;
      t.datev.auftraege[0]!.versteckt = false;
      await t.m.runDueDatev();
      await t.lauf();
      expect(t.anzahl(POST)).toBe(1);
      expect([(await t.zeile(erste)).status, (await t.zeile(zweite)).status]).toEqual(["uebertragen", "fehler"]);
      expect((await t.maerz()).stand).toBe("vollstaendig");
      expect(await t.m.datevStoerungen()).toEqual([]);
    });

    it("und glaubt DATEV mehr als der Entscheidung", async () => {
      const id = await t.unklar(true);
      await t.entscheide(id, "angekommen");
      expect(await t.maerz()).toMatchObject({ stand: "bestaetigt", buchungenBestaetigt: 3, bestaetigt: { vonDir: true } });
      t.datev.auftraege[0]!.versteckt = false;
      await t.lauf();
      expect(await t.maerz()).toMatchObject({ stand: "vollstaendig", buchungenBestaetigt: 0, bestaetigt: null });

      await t.beginne();
      const zweite = await t.unklar(true);
      await t.entscheide(zweite, "angekommen");
      Object.assign(t.datev.auftraege[0]!, { versteckt: false, ergebnis: "failed", saetze: 0 });
      await t.lauf();
      expect(await t.maerz()).toMatchObject({ stand: "fehler", buchungenOffen: 3 });
    });

    it("und hört nach einer Woche auf", async () => {
      const id = await t.unklar();
      await t.vergehen(8 * TAG);
      const vorher = t.anzahl(LISTE);
      await t.lauf();
      expect(t.anzahl(LISTE)).toBe(vorher);
      await t.entscheide(id, "nicht_angekommen");
      await t.lauf();
      expect(t.anzahl(LISTE)).toBe(vorher + 1);
    });
  });

  it("nennt einen Monat nach „Ja, alle Buchungen sind da“ nicht vollständig, wenn DATEV nur einen Teil nahm", async () => {
    t.datev.mandanten.get("29098-55003")!.stapel = "teil";
    const id = await t.gesendet();
    expect(await t.zeile(id)).toMatchObject({ status: "ungewiss", meldung: expect.stringMatching(/DATEV hat \d+ statt \d+ Buchungssätze/) });
    expect((await t.maerz()).stand).toBe("ungewiss");
    // Das Ergebnis ist bekannt: Noch einmal zu fragen hilft nicht, und OpenBuch tut es nicht
    expect((await t.protokoll()).uebertragungen[0]!.fragbar).toBe(false);
    await t.entscheide(id, "angekommen");
    expect((await t.maerz()).stand).toBe("bestaetigt");
  });

  it.each([
    ["keine Zahl", { saetze: null }, "nennt aber keine Zahl"],
    ["mehr Sätze", { saetze: 99 }, "99 statt"],
    ["eine fremde Kennung", { referenz: "00000000-0000-4000-8000-000000000000" }, "andere Kennung"],
  ])("glaubt einem fertigen Auftrag nicht, wenn DATEV %s nennt", async (_, werte, text) => {
    t.datev.warten = 1;
    const { id } = await t.sende();
    await t.lauf();
    Object.assign(t.datev.auftraege[0]!, { warten: 0, ...werte });
    await t.lauf();
    expect(await t.zeile(id)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining(text) });
  });

  describe("nach einem eingespielten Backup oder auf einem anderen Server", () => {
    it.each(["belege", "stapel"])("sendet nichts von selbst, wenn die Übertragung darin „%s“ war", async (stand) => {
      const ohneStapel = stand === "belege" ? t.sql`, sha256 = null, dateiname = null, saetze = null` : t.sql``;
      const einspielen = () =>
        Promise.all([
          t.sql`update openbuch_datev_uebertragungen set status = ${stand}, fertig_am = null, nachsehen_bis = null, auftrag = null, uebergeben_am = null ${ohneStapel}`,
          t.andererServer(),
        ]);
      const id = await t.gesendet();
      await einspielen();
      await t.lauf();
      expect(t.anzahl(POST)).toBe(1);
      // Aus dem Stand „belege“ fehlt die Zahl der Buchungssätze: OpenBuch rät sie nicht
      const erwartet =
        stand === "stapel" ? { status: "uebertragen" } : { status: "ungewiss", meldung: expect.stringContaining("nicht prüfen, ob alle da sind") };
      expect(await t.zeile(id)).toMatchObject(erwartet);

      // DATEV nennt den Auftrag nicht mehr: Ein Mensch entscheidet, und auch danach geht der Monat nur mit Bestätigung hinaus
      verschwunden();
      await einspielen();
      await t.lauf();
      expect(await t.zeile(id)).toMatchObject({ status: "ungewiss", meldung: expect.stringContaining("anderen Server oder mit einem eingespielten Backup") });
      expect(t.anzahl(POST)).toBe(1);
      await t.entscheide(id, "nicht_angekommen");
      await expect(t.sende()).rejects.toThrow(FRAGT);
      await t.gesendet();
      expect(t.datev.auftraege).toHaveLength(1);
      expect((await t.maerz()).stand).toBe("vollstaendig");
    });

    it.each<[string, () => Promise<unknown>]>([
      ["das die Übertragung nicht kennt", () => t.leereStand().then(() => t.verbinde())],
      // Ohne Zeile: Das Backup ist älter als die erste Aufzeichnung
      [
        "das älter ist als die Verbindung",
        () =>
          t
            .leereStand()
            .then(() => t.sql`delete from openbuch_datev_instanz`)
            .then(() => t.m.runDueDatev())
            .then(() => t.verbinde()),
      ],
      [
        "nach dem jemand die Verbindung samt Client neu eingerichtet hat",
        async () => {
          await t.leereStand();
          await t.verbinde();
          await t.m.trenneDatev(ACTOR, "produktion");
          await t.m.vergissDatevClient(ACTOR, "produktion");
          await t.verbinde();
        },
      ],
    ])("fragt nach einem, %s", async (_, danach) => {
      const verloren = await t.buche("Bankimport", "2026-03-20");
      await t.gesendet();
      await t.andererServer();
      await danach();
      verschwunden();
      // Der Bankimport holt Verlorenes wieder: eine neue Buchung, jünger als das Backup, aber im alten Monat
      await vergiss(verloren);
      const wieder = await t.buche("Bankimport", "2026-03-20");
      expect(await t.frueheres()).toEqual([expect.stringContaining("OpenBuch kann nicht prüfen, ob die Kanzlei vorher schon etwas bekam")]);
      await expect(t.sende()).rejects.toThrow(FRAGT);
      expect(t.anzahl(POST)).toBe(1);
      await vergiss(wieder);
    });

    it("fragt nicht nach Monaten, die erst danach beginnen", async () => {
      await t.sql`update openbuch_datev_instanz set seit = '2026-02-20'`;
      expect(await t.frueheres()).toEqual([]);
      // Außer wenn eine Buchung vordatiert und damals schon da war
      const gebucht = (am: string) =>
        t.sql.begin(async (tx) => {
          await tx`set local session_replication_role = replica`;
          await tx`update journal_entries set created_at = ${am} where date between '2026-03-01' and '2026-03-31'`;
        });
      await gebucht("2026-02-10");
      expect(await t.frueheres()).toEqual([expect.stringContaining("OpenBuch kann nicht prüfen")]);
      await expect(t.sende()).rejects.toThrow(FRAGT);
      await gebucht(new Date().toISOString());
    });
  });

  describe("sieht vor dem Senden in DATEVs Liste nach", () => {
    it("und sendet nicht, wenn dort ein unbekannter Stapel für den Monat liegt, bis ein Mensch gerade ihn bestätigt", async () => {
      await t.gesendet();
      await t.leereStand();
      await t.verbinde();
      const zweite = await t.gesendet();
      expect(await t.zeile(zweite)).toMatchObject({ status: "fehler", meldung: expect.stringContaining("schon ein Stapel vom") });
      expect(t.anzahl(POST)).toBe(1);
      expect(await t.frueheres()).toEqual([expect.stringContaining("schon ein Stapel vom")]);
      await expect(t.sende()).rejects.toThrow(FRAGT);
      const dritte = await t.gesendet();
      expect((await t.zeile(dritte)).status).toBe("uebertragen");
      // Die Bestätigung galt dem einen; ein weiterer hält wieder an
      t.datev.auftraege.push({ ...t.datev.auftraege[0]!, id: "fremd-2", referenz: "" });
      const vierte = await t.gesendet({ art: "erneut" });
      expect(await t.zeile(vierte)).toMatchObject({ status: "fehler", fremde: expect.arrayContaining(["fremd-2"]) });
      expect(t.anzahl(POST)).toBe(2);
    });

    it("und behandelt einen Stapel ohne Dateinamen, als könnte er zu diesem Monat gehören", async () => {
      await t.gesendet();
      await t.leereStand();
      await t.verbinde();
      Object.assign(t.datev.auftraege[0]!, { dateiname: "", referenz: "" });
      const id = await t.gesendet();
      expect(await t.zeile(id)).toMatchObject({ status: "fehler", meldung: expect.stringContaining("nicht prüfen, ob er zu diesem Monat gehört") });
      expect(t.anzahl(POST)).toBe(1);
    });

    it("und sendet nicht, wenn DATEV nicht alle Aufträge nennt", async () => {
      t.stoere(LISTE, "antwort", [200, [], { "total-items": "500" }]);
      const id = await t.gesendet();
      expect(await t.zeile(id)).toMatchObject({ status: "fehler", meldung: expect.stringContaining("nicht alle Aufträge") });
      expect(t.anzahl(POST)).toBe(0);
    });

    it("und sagt ohne das Recht dafür sofort, woran es liegt", async () => {
      t.stoere(LISTE, "antwort", [403, { type: "https://wissensplattform.apps.datev.de/help/document/1008829" }]);
      const { id } = await t.sende();
      await t.lauf();
      expect(await t.zeile(id)).toMatchObject({ status: "fehler", meldung: expect.stringContaining("fehlt dir das Recht") });
      expect(t.anzahl(POST)).toBe(0);

      t.stoere(POST, "stumm");
      const { id: zweite } = await t.sende();
      await t.lauf();
      t.stoere(LISTE, "antwort", [403, { type: "https://wissensplattform.apps.datev.de/help/document/1008829" }], 2);
      await t.lauf();
      const { status, meldung } = await t.zeile(zweite);
      expect([status, meldung]).toEqual(["ungewiss", expect.stringMatching(/fehlt dir das Recht.*kann nicht prüfen, ob der Stapel angekommen ist/)]);
    });
  });

  it("nennt Belege nicht verknüpft, die direkt ankamen, während die Kanzlei die Buchungen als Datei hat", async () => {
    await lade("m3");
    await t.gesendet({ art: "belege", quellen: [t.beleg] });
    await t.m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "monat", buchungen: 3 });
    expect(await t.maerz()).toMatchObject({ stand: "unvollstaendig", belegeOhneVerweis: 1, buchungenBestaetigt: 3 });
    await t.m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "verknuepft", quelle: t.beleg });
    expect((await t.maerz()).stand).toBe("bestaetigt");
  });
});
