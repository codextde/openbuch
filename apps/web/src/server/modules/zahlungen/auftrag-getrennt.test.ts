import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, ANNA, type Auftragsumgebung, auftragsumgebung, CARL, CHIPTAN, KOLLEGIN } from "./test-auftraege.ts";

/** Jemand trennt die Bank oder schaltet das Senden aus, während ein Auftrag auf eine andere Person wartet */
describe.skipIf(!testDatabaseUrl)("Die Bank ist getrennt, während ein Auftrag wartet (Postgres, nachgebaute Bank)", () => {
  let u: Auftragsumgebung;
  beforeAll(async () => {
    u = await auftragsumgebung();
  }, 120_000);
  afterAll(() => u?.schliessen());
  beforeEach(async () => {
    if ((await u.sql`select 1 from fints_connections`).length === 0) await u.verbinden();
    await u.zuruecksetzen();
  });

  const trennen = async () => u.bankmodul.removeFintsConnection(KOLLEGIN, (await u.sql`select id from fints_connections`)[0]!.id);
  const vorbei = /abgelaufen oder unbekannt/;
  /** Vorgänge, die Sitzung und PIN im Speicher halten (bank/fints-vorgang.ts) */
  const wartend = () => (globalThis as unknown as Record<symbol, { vorgaenge: Map<string, unknown> }>)[Symbol.for("haben.fintsVorgaenge")]!.vorgaenge.size;

  it("abweichender Name: Die Bestätigung der anderen Person führt nichts mehr aus", async () => {
    const id = await u.anlegen("Carl Beispiel", CARL);
    const abgleich = await u.z.auftragSenden(ACTOR, id);
    expect([abgleich.art, wartend()]).toEqual(["abgleich", 1]);
    await trennen();
    expect(wartend()).toBe(0);
    expect(await u.stand(id)).toMatchObject({
      stand: "abgebrochen",
      meldung: "Die Verbindung zur Bank wurde getrennt. Nicht freigegeben, die Bank führt nichts aus.",
    });
    await expect(u.weiter(abgleich, { bestaetigt: true })).rejects.toThrow(vorbei);
    expect(u.ausgefuehrt()).toEqual([]);
    expect(await u.offen("Carl Beispiel")).toBe(1);
  });

  it("Freigabe in der App bleibt unklar und gesperrt, eine TAN zum Eintippen ist abgebrochen", async () => {
    const app = await u.anlegen("Anna Meier", ANNA);
    const freigabe = await u.z.auftragSenden(ACTOR, app);
    expect(freigabe).toMatchObject({ art: "tan", entkoppelt: true });
    await trennen();
    expect(await u.stand(app)).toMatchObject({ stand: "unklar", meldung: expect.stringContaining("wartete auf die Freigabe in der App") });
    await expect(u.weiter(freigabe)).rejects.toThrow(vorbei);
    expect(await u.offen("Anna Meier")).toBe(0);

    await u.verbinden();
    await u.sql`update fints_connections set tan_method = ${CHIPTAN}`;
    const getippt = await u.anlegen("Dora Muster", ANNA, {}, 4_200);
    const tan = await u.z.auftragSenden(ACTOR, getippt);
    expect(tan).toMatchObject({ art: "tan", entkoppelt: false });
    await trennen();
    expect(await u.stand(getippt)).toMatchObject({ stand: "abgebrochen" });
    await expect(u.weiter(tan, { tan: "123456" })).rejects.toThrow(vorbei);
    expect(u.ausgefuehrt()).toEqual([]);
  });

  it("bei der Frage nach der PIN ist nichts gesendet: Der Auftrag bleibt vorbereitet", async () => {
    await u.sql`update fints_connections set openbuch_pin_stored = false`;
    const id = await u.anlegen("Anna Meier", ANNA, { trotzdem: true }, 5_100);
    const pin = await u.z.auftragSenden(ACTOR, id);
    expect(pin.art).toBe("pin");
    await trennen();
    await expect(u.weiter(pin, { pin: "12345" })).rejects.toThrow(vorbei);
    expect(await u.stand(id)).toMatchObject({ stand: "vorbereitet" });
    await u.z.auftragAbbrechen(ACTOR, { id });
  });

  it("prüft vor jeder Nachricht selbst, ob es die Verbindung noch gibt", async () => {
    // Nicht über „Trennen“: Der Vorgang wartet noch
    const id = await u.anlegen("Carl Beispiel", CARL, { trotzdem: true }, 6_300);
    const abgleich = await u.z.auftragSenden(ACTOR, id);
    await u.sql`delete from fints_connections`;
    expect(await u.weiter(abgleich, { bestaetigt: true })).toMatchObject({ art: "fertig", stand: "abgelehnt", meldung: expect.stringContaining("getrennt") });
    expect(await u.stand(id)).toMatchObject({ stand: "abgebrochen" });

    await u.verbinden();
    const zweiter = await u.anlegen("Anna Meier", ANNA, { trotzdem: true }, 6_400);
    const freigabe = await u.z.auftragSenden(ACTOR, zweiter);
    await u.sql`delete from fints_connections`;
    expect(await u.weiter(freigabe)).toMatchObject({ art: "fertig", stand: "unklar" });
    expect(u.ausgefuehrt()).toEqual([]);
  });

  it("getrennt, während die Bank antwortet: Nichts wartet danach noch im Speicher", async () => {
    // Trennt, sobald „gesendet“ festgehalten ist, also vor der Antwort der Bank
    await u.sql`create function test_trennen() returns trigger language plpgsql as $$ begin delete from fints_connections; return null; end $$`;
    await u.sql`create trigger test_trennen after insert on openbuch_zahlungsauftrag_schritte for each row when (new.stand = 'gesendet') execute function test_trennen()`;
    try {
      const id = await u.anlegen("Carl Beispiel", CARL, { trotzdem: true }, 7_700);
      const vorher = wartend();
      expect(await u.z.auftragSenden(ACTOR, id)).toMatchObject({ art: "fertig", stand: "abgelehnt", meldung: expect.stringContaining("getrennt") });
      expect(await u.stand(id)).toMatchObject({ stand: "abgebrochen" });
      expect(wartend()).toBe(vorher);
    } finally {
      await u.sql`drop function test_trennen cascade`;
    }
    expect(u.ausgefuehrt()).toEqual([]);
  });

  it("auch wer das Senden ausschaltet, hält einen wartenden Auftrag an", async () => {
    const id = await u.anlegen("Carl Beispiel", CARL, { trotzdem: true }, 8_800);
    const abgleich = await u.z.auftragSenden(ACTOR, id);
    await u.z.sendeneinstellungSpeichern(KOLLEGIN, { aktiv: false, selbstBetrieben: true, zweitePersonAb: null });
    expect(await u.weiter(abgleich, { bestaetigt: true })).toMatchObject({
      art: "fertig",
      stand: "abgelehnt",
      meldung: expect.stringContaining("ausgeschaltet"),
    });
    expect(u.ausgefuehrt()).toEqual([]);
  });
});
