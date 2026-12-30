import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Rechte } from "../../openbuch/rechte/bereiche.ts";
import type { AuftragZeile, Zahlungsschritt } from "../modules/zahlungen/index.ts";
import { ACTOR, ANNA, type Auftragsumgebung, auftragsumgebung, BERTA, KOLLEGIN, PUSH } from "../modules/zahlungen/test-auftraege.ts";
import { cookieOf } from "../sso-test-provider.ts";
import { testDatabaseUrl } from "../test-db.ts";
import { mitNamen, mitRumpf, type ServerFn, serverFnAufrufen } from "../test-server-fn.ts";

/*
 * Überweisungen über die echten Server Functions und mit echten Sitzungen: Eine fremde offene Sitzung lenkt keinen Bankzugang um,
 * schaltet das Senden nicht ein und sendet nichts; ohne Recht „Lohn“ sieht niemand Löhne. Die Bank ist nachgebaut.
 */

vi.mock("@tanstack/react-start", async (original) => {
  const echt = await original<typeof import("@tanstack/react-start")>();
  return { ...echt, createServerFn: mitRumpf(echt.createServerFn) };
});

const NEU_ANMELDEN = /Minuten nach der Anmeldung/;
type Konto = { id: string; cookie: string };
type Funktionen = typeof import("./zahlungsauftraege.ts") &
  typeof import("./zahlungen.ts") &
  typeof import("./fints.ts") &
  typeof import("./sicherheitsmeldungen.ts");

describe.skipIf(!testDatabaseUrl)("Bankzugang und Senden mit echten Sitzungen (Postgres)", () => {
  let u: Auftragsumgebung;
  let handleAuth: typeof import("../auth.ts").handleAuth;
  let zugang: typeof import("../modules/zugang/index.ts");
  let fns: Record<keyof Funktionen, ServerFn>;
  let startOptions: unknown;
  let erika: Konto;
  let kim: Konto;

  async function einladen(name: string, role: "inhaber" | "mitarbeiter", rechte?: Rechte): Promise<Konto> {
    const { token } = await zugang.createInvitation(ACTOR, { label: name, role, rechte });
    const response = await handleAuth(
      new Request("http://localhost:3000/api/auth/sign-up/email", {
        method: "POST",
        headers: { origin: "http://localhost:3000", "x-forwarded-for": "127.0.8.1", "content-type": "application/json", "x-haben-einladung": token },
        body: JSON.stringify({ name, email: `${name.toLowerCase()}@example.de`, password: "ein-langes-testpasswort" }),
      }),
    );
    expect(response.status).toBe(200);
    return { id: (await response.json()).user.id, cookie: cookieOf(response.headers) };
  }
  const antwort = (konto: Konto, fn: keyof Funktionen, data?: unknown, method: "GET" | "POST" = "POST") =>
    serverFnAufrufen(fns[fn], { method, headers: { cookie: konto.cookie }, data, startOptions });
  async function ruft<T>(...angaben: Parameters<typeof antwort>): Promise<T> {
    const { error, result } = await antwort(...angaben);
    if (error) throw error;
    return result as T;
  }
  const liest = <T>(konto: Konto, fn: keyof Funktionen, data?: unknown) => ruft<T>(konto, fn, data, "GET");
  const angemeldetVor = (konto: Konto, minuten: number) =>
    u.sql`update session set created_at = now() - make_interval(mins => ${minuten}) where user_id = ${konto.id}`;
  const meldungen = async (konto: Konto) => (await liest<{ meldungen: { titel: string }[] }>(konto, "getSicherheitsmeldungen")).meldungen.map((m) => m.titel);

  beforeAll(async () => {
    u = await auftragsumgebung();
    ({ handleAuth } = await import("../auth.ts"));
    zugang = await import("../modules/zugang/index.ts");
    fns = {
      ...mitNamen("zahlungsauftraege", await import("./zahlungsauftraege.ts")),
      ...mitNamen("zahlungen", await import("./zahlungen.ts")),
      ...mitNamen("fints", await import("./fints.ts")),
      ...mitNamen("sicherheitsmeldungen", await import("./sicherheitsmeldungen.ts")),
    };
    // Die Startprüfung verlangt einen Inhaber mit Passwort
    await u.sql`insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at)
      values ('a', ${ACTOR}, 'credential', ${ACTOR}, 'x', now(), now())`;
    startOptions = await (await import("../../start.ts")).startInstance.getOptions();
    await import("@tanstack/react-start/server");
    erika = await einladen("Erika", "inhaber");
    kim = await einladen("Kim", "mitarbeiter", { zahlungen: "bearbeiten" });
  }, 180_000);
  beforeEach(async () => {
    await u.zuruecksetzen();
    await angemeldetVor(erika, 0);
    await angemeldetVor(kim, 0);
  });
  afterEach(() => void vi.useRealTimers());
  afterAll(async () => {
    await u?.schliessen();
    await (await import("../db/index.ts")).closeDatabase();
  });

  it("eine alte Sitzung ändert weder Adresse noch Anmeldenamen der Bank; dieselben Angaben mit neuer PIN gehen", async () => {
    const angaben = { blz: "12030000", url: u.bank.url, benutzer: "max", pin: "12345", pinSpeichern: true };
    await angemeldetVor(erika, 6);
    const fremd = { ...angaben, url: u.bank.url.replace("127.0.0.1", "localhost") };
    for (const neu of [fremd, { ...angaben, benutzer: "mallory" }]) expect((await antwort(erika, "connectFints", neu)).error?.message).toMatch(NEU_ANMELDEN);
    expect(await u.sql`select login, url from fints_connections`).toEqual([{ login: "max", url: u.bank.url }]);
    await expect(ruft(erika, "connectFints", angaben)).resolves.toMatchObject({ art: "verfahren" });

    await angemeldetVor(erika, 4);
    const verbinden = async (data: object) => {
      const { vorgang } = await ruft<{ vorgang: string }>(erika, "connectFints", data);
      await ruft(erika, "continueFints", { vorgang, verfahren: PUSH });
    };
    await verbinden(fremd);
    // Jeder Inhaber erfährt es, nicht nur, wer es war
    expect(await meldungen(erika)).toContain("Adresse der Bank geändert");
    const { offeneSicherheitsmeldungen } = await import("../modules/bank/index.ts");
    expect((await offeneSicherheitsmeldungen(KOLLEGIN))[0]).toMatchObject({ titel: "Adresse der Bank geändert", von: "Erika" });
    await verbinden(angaben);
  });

  it("eine alte Sitzung schaltet das Senden nicht ein und lockert keine Grenze; ausschalten geht immer", async () => {
    const an = { aktiv: true, selbstBetrieben: true, zweitePersonAb: null };
    const speichern = (data: object) => antwort(erika, "speichereSendeneinstellungFn", data);
    await angemeldetVor(erika, 6);
    expect((await speichern({ ...an, aktiv: false })).error).toBeUndefined();
    expect((await speichern(an)).error?.message).toMatch(NEU_ANMELDEN);
    expect((await liest<{ aktiv: boolean }>(erika, "getSendeneinstellung")).aktiv).toBe(false);
    await angemeldetVor(erika, 4);
    expect((await speichern(an)).error).toBeUndefined();
    expect(await meldungen(erika)).toContain("Senden an die Bank eingeschaltet");

    await angemeldetVor(erika, 6);
    expect((await speichern({ ...an, zweitePersonAb: 50_000 })).error).toBeUndefined();
    expect((await speichern({ ...an, zweitePersonAb: 90_000 })).error?.message).toMatch(NEU_ANMELDEN);
    expect((await speichern(an)).error?.message).toMatch(NEU_ANMELDEN);
  });

  it("sendet nur in den ersten 15 Minuten nach der Anmeldung, dann aber mehrere Aufträge", async () => {
    const ids = [await u.anlegen("Anna Meier", ANNA), await u.anlegen("Berta Handels GmbH", BERTA)];
    await angemeldetVor(erika, 16);
    expect((await antwort(erika, "sendeAuftragFn", { id: ids[0] })).error?.message).toMatch(/ersten 15 Minuten nach der Anmeldung/);
    expect((await u.stand(ids[0]!)).stand).toBe("vorbereitet");
    await angemeldetVor(erika, 14);
    for (const id of ids) expect(await ruft<Zahlungsschritt>(erika, "sendeAuftragFn", { id })).not.toMatchObject({ art: "fertig" });
  });

  it("legt ohne frische Anmeldung keinen Auftrag an und sagt dem Browser rechtzeitig, dass er sie braucht", async () => {
    const anmeldung = () => liest<{ frisch: boolean }>(erika, "getSendeanmeldung");
    expect(await anmeldung()).toEqual({ frisch: true, ich: erika.id, email: "erika@example.de", nurPasskey: false, sso: null });
    const eingabe = await u.eingabe([await u.vorbereiten("Anna Meier", ANNA)]);
    // Drei Minuten vor dem Ende blieben sonst keine mehr für PIN und TAN
    await angemeldetVor(erika, 13);
    expect(await anmeldung()).toMatchObject({ frisch: false });
    await angemeldetVor(erika, 16);
    expect((await antwort(erika, "legeAuftraegeAnFn", eingabe)).error?.message).toMatch(/ersten 15 Minuten nach der Anmeldung/);
    expect(await u.sql`select 1 from openbuch_zahlungsauftraege where schluessel = ${eingabe.schluessel}`).toHaveLength(0);
    expect(await u.offen("Anna Meier")).toBe(1);

    // Noch einmal anmelden, ohne die Seite zu verlassen, und derselbe Schritt geht
    const neu = await handleAuth(
      new Request("http://localhost:3000/api/auth/sign-in/email", {
        method: "POST",
        headers: { origin: "http://localhost:3000", "x-forwarded-for": "127.0.8.2", "content-type": "application/json", cookie: erika.cookie },
        body: JSON.stringify({ email: "erika@example.de", password: "ein-langes-testpasswort" }),
      }),
    );
    expect(neu.status).toBe(200);
    const frisch = { ...erika, cookie: cookieOf(neu.headers) };
    expect(await liest(frisch, "getSendeanmeldung")).toMatchObject({ frisch: true, ich: erika.id });
    expect(await ruft<AuftragZeile[]>(frisch, "legeAuftraegeAnFn", eingabe)).toHaveLength(1);
  });

  it("nennt bei der Frage nach der PIN Bank und Server", async () => {
    await u.sql`update fints_connections set openbuch_pin_stored = false`;
    const schritt = await ruft<Zahlungsschritt>(erika, "sendeAuftragFn", { id: await u.anlegen("Anna Meier", ANNA) });
    expect(schritt).toMatchObject({ art: "pin", bank: "Testbank", host: new URL(u.bank.url).host });
  });

  it("wer Überweisungen bearbeiten darf, zählt als zweite Person und steht als Freigabe am Auftrag", async () => {
    await u.z.sendeneinstellungSpeichern(ACTOR, { aktiv: true, selbstBetrieben: true, zweitePersonAb: 10_000 });
    const id = await u.anlegen("Anna Meier", ANNA);
    await expect(u.z.auftragSenden(ACTOR, id)).rejects.toThrow("zweite Person");
    // Kim sieht vor dem Senden, wohin das Geld geht und wer es vorbereitet hat
    const { auftraege } = await liest<{ auftraege: AuftragZeile[] }>(kim, "getAuftraege");
    expect(auftraege.find((a) => a.id === id)).toMatchObject({
      ...{ summe: 11_900, erstelltVon: ACTOR, freigegebenVon: "", ohneAbgleich: false },
      posten: [{ empfaenger: "Anna Meier", iban: ANNA, betrag: 11_900, zweck: expect.stringContaining("Rechnung") }],
    });
    await u.weiter(await ruft<Zahlungsschritt>(kim, "sendeAuftragFn", { id }), {}, { wer: kim.id });
    expect(await u.stand(id)).toMatchObject({ stand: "angenommen", erstelltVon: ACTOR, freigegebenVon: "Kim" });
    // Bankzugang, Schalter und Grenze bleiben bei den Inhabern
    for (const [fn, data] of [
      ["speichereSendeneinstellungFn", { aktiv: false, selbstBetrieben: false, zweitePersonAb: null }],
      ["entscheideGrenzeFn", { zustimmen: true, zweitePersonAb: null }],
    ] as const)
      expect((await antwort(kim, fn, data)).status, fn).toBe(403);
  });

  it("zeigt ohne Recht „Lohn“ keinen Lohn: nicht vorbereitet, nicht erzeugt, nicht im Auftrag; auch gesendet wird er nicht", async () => {
    const now = new Date("2026-10-28T08:00:00Z");
    vi.useFakeTimers({ toFake: ["Date"], now });
    const lohn = `lohn:${await u.lohnabrechnung()}`;
    const arten = async (konto: Konto) => (await liest<{ zeilen: { art: string }[] }>(konto, "getVorbereitet")).zeilen.map((z) => z.art);
    expect(await arten(erika)).toContain("lohn");
    expect(await arten(kim)).not.toContain("lohn");
    const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([lohn], { executionDate: "2026-10-28" }, now), now);

    const sicht = async (konto: Konto) => ({
      erzeugt: JSON.stringify(await liest(konto, "getErzeugt", {})).includes("Mia Aushilfe"),
      auftraege: (await liest<{ auftraege: AuftragZeile[] }>(konto, "getAuftraege")).auftraege.some((a) => a.id === id),
      offen: (await liest<{ offen: number }>(konto, "getSenden")).offen,
    });
    const alle = await sicht(erika);
    expect(alle).toMatchObject({ erzeugt: true, auftraege: true });
    expect(await sicht(kim)).toEqual({ erzeugt: false, auftraege: false, offen: alle.offen - 1 });
    expect((await antwort(kim, "sendeAuftragFn", { id })).error?.message).toMatch(/gibt es nicht|nicht gefunden/);
    expect((await u.stand(id!)).stand).toBe("vorbereitet");
  });

  describe("was zum Lohn gehört, obwohl es keine Abrechnung nennt", () => {
    const nachzahlung = { id: null, empfaenger: "Mia Aushilfe", iban: BERTA, betrag: 98_761, zweck: "Nachzahlung", faellig: null };
    const zeilen = async (konto: Konto) => JSON.stringify(await liest(konto, "getVorbereitet"));
    const alles = async (konto: Konto) =>
      (
        await Promise.all(
          (["getVorbereitet", "getErzeugt", "getAuftraege", "getVorlagen", "getZahlungsformular"] as const).map((fn) =>
            antwort(konto, fn, fn === "getErzeugt" ? {} : undefined, "GET"),
          ),
        )
      )
        .map((r) => JSON.stringify(r.result))
        .join("\n");

    it("eine so gekennzeichnete Überweisung sieht, ändert und löscht nur, wer das Recht „Lohn“ hat, auf ihrem ganzen Weg", async () => {
      await ruft(erika, "speichereFreieUeberweisungFn", { ...nachzahlung, lohn: true });
      const zeile = (await u.z.vorbereiteteZahlungen()).find((z) => z.empfaenger === "Mia Aushilfe")!;
      expect(zeile).toMatchObject({ lohn: true, art: "frei" });
      expect(await zeilen(erika)).toContain("Mia Aushilfe");
      expect(await alles(kim)).not.toMatch(/Mia Aushilfe|98761/);
      expect((await antwort(kim, "getGirocode", { key: zeile.key }, "GET")).error?.message).toContain("nicht mehr offen");
      expect((await antwort(kim, "loescheVorbereiteteFn", { ids: [zeile.id] })).error?.message).toContain("nicht mehr vorbereitet");
      expect((await antwort(kim, "speichereFreieUeberweisungFn", { ...nachzahlung, id: zeile.id })).error?.message).toContain("nicht mehr vorbereitet");
      expect((await antwort(kim, "speichereFreieUeberweisungFn", { ...nachzahlung, lohn: true })).error?.message).toContain("Recht „Lohn“");

      // Vermerkt, im Auftrag und erzeugt ebenso
      await u.z.alsUeberwiesenVermerken(ACTOR, { key: zeile.key, betrag: 98_761 });
      expect(await zeilen(erika)).toContain("Mia Aushilfe");
      expect(await alles(kim)).not.toMatch(/Mia Aushilfe|98761/);
      expect((await antwort(kim, "nimmUeberwiesenZurueckFn", { schluessel: zeile.key })).error?.message).toContain("keinen Vermerk");
      // Dieselbe noch einmal: Die Frage danach verrät ohne das Recht nichts
      const gleiche = { ...nachzahlung, empfaenger: "Agentur" };
      await ruft(kim, "speichereFreieUeberweisungFn", gleiche);
      expect(await zeilen(erika)).toContain("gab es schon eine Überweisung");
      expect(await zeilen(kim)).toContain("Agentur");
      expect(await zeilen(kim)).not.toContain("gab es schon");
      await u.sql`delete from openbuch_ueberweisungen where empfaenger = 'Agentur'`;
      await u.z.erledigtZuruecknehmen(ACTOR, zeile.key);
      const [id] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([zeile.key]));
      expect(await alles(erika)).toContain("Mia Aushilfe");
      expect(await alles(kim)).not.toMatch(/Mia Aushilfe|98761/);
      expect((await antwort(kim, "sendeAuftragFn", { id })).error?.message).toContain("gibt es nicht");
      const { istLohnUeberweisung } = await import("../rechte/lohn-ueberweisung.ts");
      const [auftrag] = await u.sql`select transfer_id from openbuch_zahlungsauftraege where id = ${id!}`;
      expect(await istLohnUeberweisung(auftrag!.transfer_id)).toBe(true);
    });

    it("OpenBuch kennzeichnet selbst, was an das Konto einer angestellten Person geht oder „Gehalt“ heißt", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-28T08:00:00Z") });
      await u.lohnabrechnung();
      vi.useRealTimers();
      await ruft(erika, "speichereFreieUeberweisungFn", { ...nachzahlung, empfaenger: "M. A.", iban: ANNA });
      await ruft(erika, "speichereFreieUeberweisungFn", { ...nachzahlung, empfaenger: "N. N.", zweck: "Ge\u00adhalt Oktober" });
      await ruft(erika, "speichereFreieUeberweisungFn", { ...nachzahlung, empfaenger: "Belohnungsladen", zweck: "Belohnung" });
      const lohn = new Map((await u.z.vorbereiteteZahlungen()).map((z) => [z.empfaenger, z.lohn]));
      expect([lohn.get("M. A."), lohn.get("N. N."), lohn.get("Belohnungsladen")]).toEqual([true, true, false]);
      // Was Kim selbst vorbereitet, sieht Kim auch
      await ruft(kim, "speichereFreieUeberweisungFn", { ...nachzahlung, empfaenger: "Auslagen", iban: ANNA });
      expect(await zeilen(kim)).toContain("Auslagen");
    });

    it("Vorlagen anderer, die nach Lohn aussehen, fehlen ohne das Recht", async () => {
      const vorlage = { id: null, name: "Gehalt Mia", empfaenger: "Mia Aushilfe", iban: BERTA, bic: "", contactId: null, betrag: 98_761, zweck: "" };
      await ruft(erika, "speichereVorlageFn", vorlage);
      await ruft(kim, "speichereVorlageFn", { ...vorlage, name: "Aushilfe Messe", empfaenger: "Agentur" });
      expect(await alles(erika)).toContain("Mia Aushilfe");
      expect(await alles(kim)).not.toContain("Mia Aushilfe");
      expect(await alles(kim)).toContain("Agentur");
      await u.sql`delete from openbuch_ueberweisungsvorlagen`;
    });

    it("geholte Daueraufträge, die nach Lohn aussehen, fehlen ohne das Recht, und wie viele es sind, steht da", async () => {
      const einrichten = async (empfaenger: string, zweck: string) => {
        const ab = `${Number(u.heute.slice(0, 4)) + 1}-02-01`;
        const neu = {
          schluessel: crypto.randomUUID(),
          bankAccountId: u.konto,
          empfaenger,
          iban: BERTA,
          bic: "",
          betrag: 45_600,
          zweck,
          ab,
          bis: null,
          rhythmus: "monatlich",
        };
        const id = await u.z.dauerauftragEinrichten(ACTOR, u.z.dauerauftragSchema.parse(neu));
        await u.weiter(await u.weiter(await u.z.auftragSenden(ACTOR, id), { bestaetigt: true }));
        return id;
      };
      const gehalt = await einrichten("Mia Aushilfe", "Gehalt");
      await einrichten("Vermieterin", "Miete");
      const holen = (konto: Konto) =>
        ruft<{ dauerauftraege: { empfaenger: string; referenz: string }[]; ohneLohn: number }>(konto, "rufeDauerauftraegeAbFn", { bankAccountId: u.konto });
      const alle = await holen(erika);
      expect([alle.dauerauftraege.map((d) => d.empfaenger).sort(), alle.ohneLohn]).toEqual([["Mia Aushilfe", "Vermieterin"], 0]);
      const ohne = await holen(kim);
      expect([ohne.dauerauftraege.map((d) => d.empfaenger), ohne.ohneLohn]).toEqual([["Vermieterin"], 1]);
      const { auftraege } = await liest<{ auftraege: AuftragZeile[] }>(kim, "getAuftraege");
      expect(auftraege.some((a) => a.id === gehalt)).toBe(false);
    });
  });

  it("die zweite Person braucht einen offenen Zugang, der senden darf: ein Mitarbeiter mit dem Recht reicht, einer ohne nicht", async () => {
    for (const id of [KOLLEGIN, erika.id]) await zugang.lockAccount(ACTOR, id);
    const mitGrenze = () => u.z.sendeneinstellungSpeichern(ACTOR, { aktiv: true, selbstBetrieben: true, zweitePersonAb: 10_000 });
    await expect(mitGrenze()).resolves.toEqual({ beantragt: false });
    await u.sql`delete from openbuch_rechte where user_id = ${kim.id}`;
    await expect(mitGrenze()).rejects.toThrow("zweiten Zugang, der senden darf");
  });
});
