import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { mitKontierung } from "../../belege/test-kontierung.ts";
import { datevAufbau, MAERZ, POST } from "./test-datev-aufbau.ts";
import { ACTOR } from "./test-datev-daten.ts";

// Keine KI-Auslesung im Test
vi.mock("../../belege/extraction.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../belege/extraction.ts")>()),
  extractionAvailable: () => false,
}));

/* „Zweimal“ nur, wenn DATEV beide beweist. Steht daneben bloß das Wort eines Menschen, rät OpenBuch niemandem, etwas zu löschen */
describe.skipIf(!testDatabaseUrl)("Bewiesen und daneben bestätigt (Postgres)", { timeout: 60_000 }, () => {
  let t: Awaited<ReturnType<typeof datevAufbau>>;
  let benachrichtigung: typeof import("../../benachrichtigung/index.ts");
  beforeAll(async () => {
    t = await datevAufbau(mitKontierung);
    benachrichtigung = await import("../../benachrichtigung/index.ts");
  }, 300_000);
  afterAll(() => t?.schliessen());
  beforeEach(() => t.beginne());

  const mandant = () => t.datev.mandanten.get("29098-55003")!;
  const tauchtAuf = async () => {
    t.datev.auftraege[0]!.versteckt = false;
    await t.lauf();
  };
  /** Die zweite Anfrage kommt nie bei DATEV an */
  const zweiteVerloren = async (art: "monat" | "erneut") => {
    t.stoere(POST, "stumm");
    const { id } = await t.sende({ art, bestaetigt: true });
    await t.lauf();
    await t.vergehen(31);
    await t.lauf();
    expect((await t.zeile(id)).status).toBe("ungewiss");
    return id;
  };
  const stand = async (...ids: string[]) => Promise.all(ids.map(async (id) => (await t.zeile(id)).status));
  /** Was irgendwo zu lesen ist: im Protokoll und in den Benachrichtigungen */
  const allesGesagte = async () =>
    [...(await t.protokoll()).uebertragungen.map((u) => u.meldung), ...(await t.m.datevStoerungen()).map((s) => `${s.titel} ${s.text}`)].join("\n");

  /** Nicht grün, einmal gemeldet, und nirgends steht, dass etwas gelöscht werden soll */
  const gemischt = async (bewiesen: string, nurGesagt: RegExp) => {
    expect(t.datev.auftraege).toHaveLength(1);
    expect(await t.maerz()).toMatchObject({ stand: "bestaetigt", buchungenOffen: 0, buchungenBestaetigt: 0, bestaetigt: { vonDir: true } });
    const schluessel = `${bewiesen}:uebertragen`;
    const [meldung, ...rest] = await t.m.datevStoerungen();
    expect(rest).toEqual([]);
    expect(meldung).toMatchObject({ id: schluessel, titel: "März 2026 ist bei DATEV und außerdem von Hand bestätigt" });
    expect(meldung!.text).toMatch(new RegExp(`^Bewiesen: DATEV hat EXTF_Buchungsstapel_2026-03.csv vom .*Buchungssätze, Reference-Id ${bewiesen}`));
    expect(meldung!.text).toMatch(nurGesagt);
    expect(await allesGesagte()).not.toMatch(/lösch|zweimal bei DATEV|dieselben Buchungen zweimal/);
    await benachrichtigung.meldeDatev();
    await benachrichtigung.meldeDatev();
    expect(await t.sql`select id from openbuch_benachrichtigungen where schluessel = ${`datev:${schluessel}`}`).toHaveLength(1);
    await t.sql`update openbuch_datev_uebertragungen set auch_bestaetigt_am = auch_bestaetigt_am - interval '2 days'`;
    expect(await t.m.datevStoerungen()).toEqual([]);
    expect((await t.maerz()).stand).toBe("bestaetigt");
  };

  describe.each(["monat", "erneut"] as const)("der erste taucht auf, der zweite (%s) kam nie an", (art) => {
    const beide = async () => {
      const erste = await t.unklar(true);
      if (art === "monat") await t.entscheide(erste, "nicht_angekommen");
      return [erste, await zweiteVerloren(art)] as const;
    };

    it("und danach sagt jemand, er sei da", async () => {
      const [erste, zweite] = await beide();
      await tauchtAuf();
      expect(await stand(erste, zweite)).toEqual(["uebertragen", "ungewiss"]);
      // Die Frage nennt den, um den es geht, und den, der schon da ist
      const { meldung } = await t.zeile(zweite);
      expect(meldung).toMatch(new RegExp(`in einem anderen Stapel: .*Reference-Id ${erste}. Offen ist nur der vom .*Reference-Id ${zweite}`));
      expect((await t.maerz()).stand).toBe("ungewiss");
      await t.entscheide(zweite, "angekommen");
      expect(await stand(erste, zweite)).toEqual(["uebertragen", "bestaetigt"]);
      await gemischt(erste, new RegExp(`Nur von Hand bestätigt: auch der Stapel vom .*Reference-Id ${zweite}`));
    });

    it("und jemand hat schon vorher gesagt, er sei da", async () => {
      const [erste, zweite] = await beide();
      await t.entscheide(zweite, "angekommen");
      await tauchtAuf();
      expect(await stand(erste, zweite)).toEqual(["uebertragen", "bestaetigt"]);
      await gemischt(erste, new RegExp(`Nur von Hand bestätigt: auch der Stapel vom .*Reference-Id ${zweite}`));
    });

    it("und die Kanzlei findet ihn auch nicht", async () => {
      const [erste, zweite] = await beide();
      await tauchtAuf();
      await t.entscheide(zweite, "nicht_angekommen");
      expect(await stand(erste, zweite)).toEqual(["uebertragen", "fehler"]);
      expect((await t.maerz()).stand).toBe("vollstaendig");
      expect(await t.m.datevStoerungen()).toEqual([]);
    });
  });

  it("rät nicht zum Löschen des vollständigen Stapels, wenn DATEV vom zweiten nur einen Teil nahm", async () => {
    const erste = await t.unklar(true);
    await t.entscheide(erste, "nicht_angekommen");
    mandant().stapel = "teil";
    const zweite = await t.gesendet();
    await tauchtAuf();
    expect(t.datev.auftraege).toHaveLength(2);
    expect(await stand(erste, zweite)).toEqual(["uebertragen", "ungewiss"]);
    expect((await t.zeile(zweite)).meldung).toMatch(new RegExp(`^DATEV hat \\d+ statt \\d+ Buchungssätze.*in einem anderen Stapel: .*${erste}`));
    expect((await t.maerz()).stand).toBe("ungewiss");
    expect(await allesGesagte()).not.toMatch(/lösch/);
  });

  it("wird nach „Schon anders übergeben“ nicht still grün, wenn der verlorene Stapel doch auftaucht", async () => {
    const erste = await t.unklar(true);
    await t.entscheide(erste, "nicht_angekommen");
    await t.m.vermerkeUebergeben(ACTOR, { ...MAERZ, was: "monat", buchungen: 3 });
    expect(await t.maerz()).toMatchObject({ buchungenOffen: 0, buchungenBestaetigt: 3 });
    await tauchtAuf();
    expect(await stand(erste)).toEqual(["uebertragen"]);
    await gemischt(erste, /Nur von Hand bestätigt: 3 der Buchungen seien anders übergeben \(vermerkt am /);
    // Noch einmal ganz gesendet, gilt der Vermerk nicht mehr
    await t.gesendet({ art: "erneut" });
    expect((await t.maerz()).stand).toBe("vollstaendig");
  });

  it("lässt die Kanzlei entscheiden, welcher von zweien bleibt", async () => {
    const erste = await t.unklar(true);
    await t.entscheide(erste, "nicht_angekommen");
    await t.buche("Nachbuchung", "2026-03-30");
    const zweite = await t.gesendet();
    await tauchtAuf();
    expect(await stand(erste, zweite)).toEqual(["doppelt", "uebertragen"]);
    await t.entscheide(erste, "anderer_geloescht");
    expect(await stand(erste, zweite)).toEqual(["uebertragen", "doppelt"]);
    // Was nur im gelöschten stand, fehlt der Kanzlei und ist wieder offen; gefragt wird trotzdem
    expect(await t.maerz()).toMatchObject({ stand: "neu", buchungen: 4, buchungenOffen: 1 });
    expect(await t.frueheres()).toEqual(expect.arrayContaining([expect.stringContaining("dort gelöscht laut Max Mustermann")]));
    expect(await t.m.datevStoerungen()).toEqual([]);
    await expect(t.entscheide(erste, "anderer_geloescht")).rejects.toThrow("hat sich geändert");
  });
});
