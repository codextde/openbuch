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
      posten: [{ empfaenger: "Anna Meier", iban: ANNA, betrag: 11_900, zweck: "Rechnung 17" }],
    });
    await u.weiter(await ruft<Zahlungsschritt>(kim, "sendeAuftragFn", { id }), {}, { wer: kim.id });
    expect(await u.stand(id)).toMatchObject({ stand: "angenommen", erstelltVon: ACTOR, freigegebenVon: "Kim" });
    // Bankzugang, Schalter und Grenze bleiben bei den Inhabern
    for (const [fn, data] of [
      ["speichereSendeneinstellungFn", { aktiv: false, selbstBetrieben: false, zweitePersonAb: null }],
      ["entscheideGrenzeFn", { zustimmen: true }],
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

  it("die zweite Person braucht einen offenen Zugang, der senden darf: ein Mitarbeiter mit dem Recht reicht, einer ohne nicht", async () => {
    for (const id of [KOLLEGIN, erika.id]) await zugang.lockAccount(ACTOR, id);
    const mitGrenze = () => u.z.sendeneinstellungSpeichern(ACTOR, { aktiv: true, selbstBetrieben: true, zweitePersonAb: 10_000 });
    await expect(mitGrenze()).resolves.toEqual({ beantragt: false });
    await u.sql`delete from openbuch_rechte where user_id = ${kim.id}`;
    await expect(mitGrenze()).rejects.toThrow("zweiten Zugang, der senden darf");
  });
});
