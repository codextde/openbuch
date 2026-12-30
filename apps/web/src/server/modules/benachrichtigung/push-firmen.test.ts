import { createECDH, randomBytes } from "node:crypto";
import { berlinInstant } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, expect, describe, it, vi } from "vitest";
import { type FirmenTest, HAUPT, ZWEITE, zweiteFirma } from "../../firmen/test-firmen.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { type OutgoingMail, setMailTransportForTests } from "../mail/transport.ts";

/* Mitteilungen auf Geräten mit mehreren Firmen: Sitzung und Schlüssel stehen in der Zentrale, Geräte je Firma. Alle Daten sind erfunden */

// Lesbar statt verschlüsselt; das Verschlüsseln prüft push-krypto.test.ts
vi.mock("./push-krypto.ts", async (original) => ({
  ...(await original<typeof import("./push-krypto.ts")>()),
  verschluessele: (inhalt: string) => Buffer.from(inhalt),
}));

const TELEFON = "https://fcm.googleapis.com/fcm/send/telefon-eins";

function abo(adresse: string) {
  const ecdh = createECDH("prime256v1");
  return { adresse, p256dh: ecdh.generateKeys("base64url"), auth: randomBytes(16).toString("base64url"), geraet: "Chrome auf Android" };
}

describe.skipIf(!testDatabaseUrl)("Mitteilungen auf Geräten mit mehreren Firmen (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let haupt: postgres.Sql;
  let test: FirmenTest;
  let kontext: typeof import("../../firmen/kontext.ts");
  let b: typeof import("./index.ts");
  let db: typeof import("../../db/index.ts").db;
  let schluesselVorher: string;

  const in1 = <T>(work: () => T): T => kontext.inFirma(HAUPT, work);
  const in2 = <T>(work: () => T): T => kontext.inFirma(ZWEITE, work);
  const geraete = async () => (await b.ladeGeraete("ina")).geraete.length;
  /** Eine Neuigkeit in dieser Firma und was davon beim Gerät ankommt */
  async function erhalten(schluessel: string): Promise<unknown[]> {
    const gesendet: unknown[] = [];
    await b.benachrichtige(db, ["ina"], { art: "aufgabe", schluessel, titel: "Neue Aufgabe", text: "", pfad: "/aufgaben" });
    await b.versendePush(berlinInstant("2026-12-29", 12)!, async (_adresse, { body }) => {
      gesendet.push(JSON.parse(Buffer.from(body as Uint8Array).toString()));
      return { status: 201 };
    });
    return gesendet;
  }

  beforeAll(async () => {
    haupt = await setupTestDb({ freshDb: true });
    kontext = await import("../../firmen/kontext.ts");
    b = await import("./index.ts");
    ({ db } = await import("../../db/index.ts"));
    await haupt`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.com', 'inhaber')`;
    await haupt`insert into session (id, user_id, token, expires_at) values ('s-ina', 'ina', 'token-ina', now() + interval '7 days')`;
    // Eingeschaltet, als es nur eine Firma gab
    await b.schalteEin("ina", "s-ina", abo(TELEFON));
    schluesselVorher = (await b.ladeGeraete("ina")).schluessel;
    test = await zweiteFirma(haupt);
    const { personEintragen } = await import("../../firmen/zugang.ts");
    await in2(() => personEintragen("ina", { id: "ina", name: "Ina", email: "ina@example.com" }, "inhaber"));
  });
  afterAll(async () => {
    await test?.schliessen();
    await haupt?.end();
  });

  it("läuft nach der zweiten Firma mit Gerät und Schlüssel weiter und nennt Firma und Adresse", async () => {
    expect(await in1(geraete)).toBe(1);
    expect(await in1(() => erhalten("a"))).toEqual([{ titel: "Erste GmbH: Neue Aufgabe", text: "", pfad: "/f/erste/aufgaben" }]);
    // Der Browser kennt nur einen Schlüssel, also haben alle Firmen denselben
    expect([(await in1(() => b.ladeGeraete("ina"))).schluessel, (await in2(() => b.ladeGeraete("ina"))).schluessel]).toEqual([
      schluesselVorher,
      schluesselVorher,
    ]);
  });

  it("schaltet je Firma ein: Die Zweite schickt erst, wenn dort jemand Mitteilungen will", async () => {
    expect(await in2(geraete)).toBe(0);
    expect(await in2(() => erhalten("a"))).toEqual([]);
    expect([in1(() => b.giltHier("frueher")), in2(() => b.giltHier("frueher")), in2(() => b.giltHier("anderswo")), in2(() => b.giltHier("hier"))]).toEqual([
      true,
      false,
      false,
      true,
    ]);
    await in2(() => b.schalteEin("ina", "s-ina", abo(TELEFON)));
    expect(await in2(() => erhalten("b"))).toEqual([{ titel: "Zweite UG: Neue Aufgabe", text: "", pfad: "/f/zweite/aufgaben" }]);
    await in2(b.raeumeAuf);
    expect([await in1(geraete), await in2(geraete)]).toEqual([1, 1]);
  });

  it("nennt auch in der E-Mail die Firma und öffnet sie", async () => {
    const { saveMailSettings } = await import("../mail/index.ts");
    const zugang = { transport: "smtp", host: "smtp.example.com", port: 465, secure: true, username: "x", password: "geheim" } as const;
    const absender = {
      fromAddress: "rechnung@example.com",
      fromName: "",
      replyTo: "",
      reminderTo: "chef@example.com",
      remindersEnabled: false,
      reminderDays: [7],
      pruefwertMail: false,
    };
    const sent: OutgoingMail[] = [];
    setMailTransportForTests(() => ({ sendMail: async (message) => void sent.push(message) }));
    await in2(async () => {
      await saveMailSettings("ina", { ...zugang, ...absender });
      await b.benachrichtige(db, ["ina"], { art: "aufgabe", schluessel: "m", titel: "Angebot angenommen", text: "", pfad: "/angebote" });
      await b.versendeMails(berlinInstant("2026-12-29", 12)!);
    });
    expect(sent[0]!.subject).toBe("Zweite UG: 3 Neuigkeiten");
    expect(sent[0]!.text).toContain("/f/zweite/angebote");
  });

  it("gibt ein Gerät in allen Firmen frei, wenn sich dort jemand anderes anmeldet", async () => {
    await in2(() => b.gibFrei(TELEFON));
    expect([await in1(geraete), await in2(geraete)]).toEqual([0, 0]);
  });

  it("endet in jeder Firma mit der Sitzung in der Zentrale", async () => {
    for (const firma of [in1, in2]) await firma(() => b.schalteEin("ina", "s-ina", abo(TELEFON)));
    await test.zentrale`update session set expires_at = now() - interval '1 minute' where id = 's-ina'`;
    for (const firma of [in1, in2]) {
      expect(await firma(() => erhalten("c"))).toEqual([]);
      expect(await firma(geraete)).toBe(0);
      await firma(b.raeumeAuf);
    }
    expect([...(await haupt`select 1 from openbuch_push_abos`), ...(await test.zweite`select 1 from openbuch_push_abos`)]).toEqual([]);
  });
});
