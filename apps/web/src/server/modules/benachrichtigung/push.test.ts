import { createECDH, randomBytes } from "node:crypto";
import { berlinInstant } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { Senden } from "./push.ts";

/* Mitteilungen auf Geräten: wer sie bekommt, wann sie warten und was mit toten Geräten geschieht (Postgres). Alle Daten sind erfunden */

const LENA = "nutzer-lena";
const OLE = "nutzer-ole";
const TELEFON = "https://fcm.googleapis.com/fcm/send/telefon-eins";
const RECHNER = "https://updates.push.services.mozilla.com/wpush/v2/rechner-zwei";

function abo(adresse: string, geraet = "Chrome auf Android") {
  const ecdh = createECDH("prime256v1");
  return { adresse, p256dh: ecdh.generateKeys("base64url"), auth: randomBytes(16).toString("base64url"), geraet };
}

describe.skipIf(!testDatabaseUrl)("Mitteilungen auf Geräten (Postgres)", () => {
  let sql: postgres.Sql;
  let b: typeof import("./index.ts");
  let db: typeof import("../../db/index.ts").db;
  // let: beforeEach legt sie je Test neu an
  let gesendet: { adresse: string; init: RequestInit }[];

  const antwortet =
    (status: number): Senden =>
    async (adresse, init) => {
      gesendet.push({ adresse, init });
      return { status };
    };
  const melde = (schluessel: string, an = [LENA]) =>
    b.benachrichtige(db, an, { art: "aufgabe", schluessel, titel: `Neues ${schluessel}`, text: "Geheimer Text", pfad: "/aufgaben" });
  const um = (hour: number) => berlinInstant("2026-12-29", hour)!;
  const geraete = async (person: string) => (await b.ladeGeraete(person)).geraete.map(({ geraet }) => geraet);

  beforeAll(async () => {
    sql = await setupTestDb();
    b = await import("./index.ts");
    ({ db } = await import("../../db/index.ts"));
  });

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_benachrichtigungen, openbuch_benachrichtigung_wahl, openbuch_push_abos, openbuch_push_schluessel, invitations, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values (${LENA}, 'Lena Beispiel', 'lena@example.invalid', 'inhaber')`;
    // Einen zweiten Inhaber gibt es nur mit eingelöster Einladung (0612)
    await sql`insert into invitations (label, role, token_hash, expires_at, created_by, accepted_at, accepted_email)
      values ('Ole', 'inhaber', 'hash-ole', now() + interval '1 day', ${LENA}, now(), 'ole@example.invalid')`;
    await sql`insert into "user" (id, name, email, role) values (${OLE}, 'Ole Muster', 'ole@example.invalid', 'inhaber')`;
    gesendet = [];
  });

  it("schickt jede Benachrichtigung einmal an alle Geräte der Person, verschlüsselt", async () => {
    await b.schalteEin(LENA, abo(TELEFON));
    await b.schalteEin(LENA, abo(RECHNER, "Firefox auf dem Mac"));
    await b.schalteEin(OLE, abo(`${TELEFON}-ole`));
    await melde("a");
    expect(await b.versendePush(um(12), antwortet(201))).toBe(2);
    expect(await b.versendePush(um(12), antwortet(201))).toBe(0);
    expect(gesendet.map(({ adresse }) => adresse).sort()).toEqual([TELEFON, RECHNER]);
    const { headers, body } = gesendet[0]!.init;
    expect(headers).toMatchObject({ "Content-Encoding": "aes128gcm" });
    expect(Buffer.from(body as Uint8Array).toString("latin1")).not.toContain("Geheimer Text");
  });

  it("wartet in der Ruhezeit und fasst danach vieles zusammen", async () => {
    await b.schalteEin(LENA, abo(TELEFON));
    await b.speichereWahl(LENA, { ...(await b.wahlFuerFormular(LENA)), ruheVon: 20, ruheBis: 7 });
    for (const nr of ["a", "b", "c", "d"]) await melde(nr);
    expect(await b.versendePush(um(22), antwortet(201))).toBe(0);
    expect(gesendet).toEqual([]);
    expect(await b.versendePush(um(8), antwortet(201))).toBe(1);
    expect(gesendet).toHaveLength(1);
  });

  it("vergisst ein Gerät, das der Dienst nicht mehr kennt, und behält es bei einer Störung", async () => {
    await b.schalteEin(LENA, abo(TELEFON));
    await melde("a");
    expect(await b.versendePush(um(12), antwortet(503))).toBe(0);
    expect(await geraete(LENA)).toEqual(["Chrome auf Android"]);
    await melde("b");
    await b.versendePush(um(12), antwortet(410));
    expect(await geraete(LENA)).toEqual([]);
  });

  it("gibt ein Gerät dem, der sich dort zuletzt angemeldet hat", async () => {
    await b.schalteEin(LENA, abo(TELEFON));
    await b.schalteEin(OLE, abo(TELEFON));
    expect(await geraete(LENA)).toEqual([]);
    const { id } = (await b.ladeGeraete(OLE)).geraete[0]!;
    await b.schalteAus(LENA, id);
    expect(await geraete(OLE)).toHaveLength(1);
    await b.schalteAus(OLE, id);
    expect(await geraete(OLE)).toEqual([]);
  });

  it("schickt nur an die Dienste der Browser, nie an andere Adressen", async () => {
    for (const adresse of [
      "https://example.com/push",
      "http://fcm.googleapis.com/fcm/send/x",
      "https://fcm.googleapis.com:8443/x",
      "https://fcm.googleapis.com.example.com/x",
      "https://nutzer@fcm.googleapis.com/x",
      "https://127.0.0.1/x",
      "keine Adresse",
    ])
      await expect(b.schalteEin(LENA, abo(adresse)), adresse).rejects.toThrow();
    expect(await geraete(LENA)).toEqual([]);
  });

  it("hält höchstens zehn Geräte je Person", async () => {
    for (const nr of Array(12).keys()) await b.schalteEin(LENA, abo(`${TELEFON}-${nr}`, `Gerät ${nr}`));
    expect(await geraete(LENA)).toEqual(Array.from({ length: 10 }, (_, i) => `Gerät ${i + 2}`));
  });

  it("schickt gesperrten Personen nichts", async () => {
    await b.schalteEin(LENA, abo(TELEFON));
    await melde("a");
    await sql`update "user" set locked_at = now() where id = ${LENA}`;
    expect(await b.versendePush(um(12), antwortet(201))).toBe(0);
    expect(gesendet).toEqual([]);
  });

  it("sagt beim Ausprobieren, wenn kein Gerät da oder erreichbar ist", async () => {
    await expect(b.sendeProbe(LENA, antwortet(201))).rejects.toThrow("Auf keinem Gerät sind Mitteilungen eingeschaltet.");
    await b.schalteEin(LENA, abo(TELEFON));
    await expect(b.sendeProbe(LENA, antwortet(500))).rejects.toThrow("Kein Gerät war erreichbar.");
    await b.sendeProbe(LENA, antwortet(201));
  });
});
