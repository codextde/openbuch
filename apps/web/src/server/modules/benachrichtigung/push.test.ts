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
const TABLET = "https://web.push.apple.com/tablet-drei";
const RECHNER = "https://updates.push.services.mozilla.com/wpush/v2/rechner-zwei";

/** Kennung der Sitzung, in der die Person im Test angemeldet ist */
const sitzung = (person: string) => `sitzung-${person}`;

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
    )`truncate openbuch_benachrichtigungen, openbuch_benachrichtigung_wahl, openbuch_push_abos, session, openbuch_push_schluessel, invitations, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values (${LENA}, 'Lena Beispiel', 'lena@example.invalid', 'inhaber')`;
    // Einen zweiten Inhaber gibt es nur mit eingelöster Einladung (0612)
    await sql`insert into invitations (label, role, token_hash, expires_at, created_by, accepted_at, accepted_email)
      values ('Ole', 'inhaber', 'hash-ole', now() + interval '1 day', ${LENA}, now(), 'ole@example.invalid')`;
    await sql`insert into "user" (id, name, email, role) values (${OLE}, 'Ole Muster', 'ole@example.invalid', 'inhaber')`;
    for (const person of [LENA, OLE])
      await sql`insert into session (id, user_id, token, expires_at) values (${sitzung(person)}, ${person}, ${`token-${person}`}, now() + interval '7 days')`;
    gesendet = [];
  });

  it("schickt jede Benachrichtigung einmal an alle Geräte der Person, verschlüsselt", async () => {
    await b.schalteEin(LENA, sitzung(LENA), abo(TELEFON));
    await b.schalteEin(LENA, sitzung(LENA), abo(RECHNER, "Firefox auf dem Mac"));
    await b.schalteEin(OLE, sitzung(OLE), abo(`${TELEFON}-ole`));
    await melde("a");
    expect(await b.versendePush(um(12), antwortet(201))).toBe(2);
    expect(await b.versendePush(um(12), antwortet(201))).toBe(0);
    expect(gesendet.map(({ adresse }) => adresse).sort()).toEqual([TELEFON, RECHNER]);
    const { headers, body } = gesendet[0]!.init;
    expect(headers).toMatchObject({ "Content-Encoding": "aes128gcm" });
    expect(Buffer.from(body as Uint8Array).toString("latin1")).not.toContain("Geheimer Text");
  });

  it("wartet in der Ruhezeit und fasst danach vieles zusammen", async () => {
    await b.schalteEin(LENA, sitzung(LENA), abo(TELEFON));
    await b.speichereWahl(LENA, { ...(await b.wahlFuerFormular(LENA)), ruheVon: 20, ruheBis: 7 });
    for (const nr of ["a", "b", "c", "d"]) await melde(nr);
    expect(await b.versendePush(um(22), antwortet(201))).toBe(0);
    expect(gesendet).toEqual([]);
    expect(await b.versendePush(um(8), antwortet(201))).toBe(1);
    expect(gesendet).toHaveLength(1);
  });

  it("vergisst ein Gerät, das der Dienst nicht mehr kennt", async () => {
    await b.schalteEin(LENA, sitzung(LENA), abo(TELEFON));
    await melde("a");
    expect(await b.versendePush(um(12), antwortet(410))).toBe(0);
    expect(await geraete(LENA)).toEqual([]);
  });

  it("holt nach einer Störung nach, was nur dieses Gerät noch nicht hat, mit wachsendem Abstand", async () => {
    await b.schalteEin(LENA, sitzung(LENA), abo(TELEFON));
    await b.schalteEin(LENA, sitzung(LENA), abo(RECHNER));
    await melde("a");
    const minute = (n: number) => new Date(um(12).getTime() + n * 60_000);
    const nurRechner: Senden = async (adresse, init) => antwortet(adresse === RECHNER ? 201 : 503)(adresse, init);
    expect(await b.versendePush(um(12), nurRechner)).toBe(1);
    expect((await b.ladeGeraete(LENA)).geraete.map(({ gestoert }) => gestoert)).toEqual([true, false]);
    // Ein Netzfehler ist auch nur eine Störung
    expect(await b.versendePush(minute(1), () => Promise.reject(new Error("kein Netz")))).toBe(0);
    gesendet = [];
    expect(await b.versendePush(minute(2), antwortet(201))).toBe(0);
    expect(gesendet).toEqual([]);
    expect(await b.versendePush(minute(3), antwortet(201))).toBe(1);
    expect(gesendet.map(({ adresse }) => adresse)).toEqual([TELEFON]);
    expect(await b.versendePush(um(14), antwortet(201))).toBe(0);
    expect((await b.ladeGeraete(LENA)).geraete.map(({ gestoert }) => gestoert)).toEqual([false, false]);
  });

  it("holt nicht nach, was inzwischen gelesen ist oder länger als einen Tag wartet", async () => {
    await b.schalteEin(LENA, sitzung(LENA), abo(TELEFON));
    await melde("gelesen");
    await b.versendePush(um(12), antwortet(503));
    await b.setzeGelesen(LENA, null);
    await melde("alt");
    await b.versendePush(um(13), antwortet(503));
    await sql`update openbuch_benachrichtigungen set erstellt_at = now() - interval '25 hours' where schluessel = 'alt'`;
    gesendet = [];
    expect(await b.versendePush(um(15), antwortet(201))).toBe(0);
    expect(gesendet).toEqual([]);
  });

  it("lässt sich von einem kaputten Gerät nicht aufhalten und nimmt keines mit falschem Schlüssel an", async () => {
    // 65 Bytes, aber kein Punkt auf der Kurve
    const falsch = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString("base64url");
    await expect(b.schalteEin(LENA, sitzung(LENA), { ...abo(TELEFON), p256dh: falsch })).rejects.toThrow("ungültig");
    const { encrypt } = await import("../../crypto.ts");
    const kaputt = encrypt(Buffer.from(JSON.stringify({ ...abo(TELEFON), p256dh: falsch })));
    await sql`insert into openbuch_push_abos (user_id, session_id, adresse_hash, geraet, ciphertext) values (${LENA}, ${sitzung(LENA)}, 'kaputt', 'Altes Telefon', ${kaputt})`;
    await b.schalteEin(LENA, sitzung(LENA), abo(RECHNER, "Firefox"));
    await b.schalteEin(OLE, sitzung(OLE), abo(TABLET, "Safari"));
    await melde("a", [LENA, OLE]);
    expect(await b.versendePush(um(12), antwortet(201))).toBe(2);
    expect(gesendet.map(({ adresse }) => adresse).sort()).toEqual([RECHNER, TABLET].sort());
    expect(await geraete(LENA)).toEqual(["Firefox"]);
  });

  it("hört mit der Sitzung auf, gleich wie sie endet, und geht danach nur bei derselben Person weiter", async () => {
    const { db: q } = await import("../../db/index.ts");
    const { ueberallAbmelden } = await import("../../konto-link.ts");
    const { lockAccount } = await import("../zugang/index.ts");
    const { beendeSitzung } = await import("../konto/index.ts");
    const neu = async (person: string) =>
      void (await sql`insert into session (id, user_id, token, expires_at) values (${sitzung(person)}, ${person}, ${`token-${person}`}, now() + interval '7 days')`);
    const ein = () => b.schalteEin(OLE, sitzung(OLE), abo(TELEFON));

    await ein();
    await q.transaction((tx) => ueberallAbmelden(tx, OLE));
    expect(await geraete(OLE)).toEqual([]);
    await melde("a", [OLE]);
    expect(await b.versendePush(um(12), antwortet(201))).toBe(0);

    await neu(OLE);
    await ein();
    await beendeSitzung(OLE, sitzung(OLE));
    expect(await geraete(OLE)).toEqual([]);

    await neu(OLE);
    await ein();
    await sql`update session set expires_at = now() - interval '1 minute' where user_id = ${OLE}`;
    await melde("b", [OLE]);
    expect(await b.versendePush(um(13), antwortet(201))).toBe(0);
    await b.raeumeAuf();
    expect(await sql`select 1 from openbuch_push_abos`).toHaveLength(0);

    await sql`delete from session where user_id = ${OLE}`;
    await neu(OLE);
    await ein();
    await lockAccount(LENA, OLE);
    expect(await geraete(OLE)).toEqual([]);
    expect(gesendet).toEqual([]);
  });

  it("gibt ein Gerät dem, der sich dort zuletzt angemeldet hat", async () => {
    await b.schalteEin(LENA, sitzung(LENA), abo(TELEFON));
    await b.schalteEin(OLE, sitzung(OLE), abo(TELEFON));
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
      await expect(b.schalteEin(LENA, sitzung(LENA), abo(adresse)), adresse).rejects.toThrow();
    expect(await geraete(LENA)).toEqual([]);
  });

  it("hält höchstens zehn Geräte je Person", async () => {
    for (const nr of Array(12).keys()) await b.schalteEin(LENA, sitzung(LENA), abo(`${TELEFON}-${nr}`, `Gerät ${nr}`));
    expect(await geraete(LENA)).toEqual(Array.from({ length: 10 }, (_, i) => `Gerät ${i + 2}`));
  });

  it("schickt gesperrten Personen nichts", async () => {
    await b.schalteEin(LENA, sitzung(LENA), abo(TELEFON));
    await melde("a");
    await sql`update "user" set locked_at = now() where id = ${LENA}`;
    expect(await b.versendePush(um(12), antwortet(201))).toBe(0);
    expect(gesendet).toEqual([]);
  });

  it("sagt beim Ausprobieren, wenn kein Gerät da oder erreichbar ist", async () => {
    await expect(b.sendeProbe(LENA, antwortet(201))).rejects.toThrow("Auf keinem Gerät sind Mitteilungen eingeschaltet.");
    await b.schalteEin(LENA, sitzung(LENA), abo(TELEFON));
    await expect(b.sendeProbe(LENA, antwortet(500))).rejects.toThrow("Kein Gerät war erreichbar.");
    await b.sendeProbe(LENA, antwortet(201));
  });
});
