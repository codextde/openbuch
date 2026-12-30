import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type FirmenTest, HAUPT, ZWEITE, zweiteFirma } from "../../firmen/test-firmen.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * „ina“ ist Inhaberin der ersten Firma und liest deren Postausgang. „paul“ arbeitet dort und ist Inhaber der zweiten, „eva“ ist nur in
 * der ersten. Nur die erste hat einen E-Mail-Versand.
 */

describe.skipIf(!testDatabaseUrl)("E-Mails zum Zugang mit mehreren Firmen (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let haupt: postgres.Sql;
  let test: FirmenTest;
  let kontext: typeof import("../../firmen/kontext.ts");
  let zugang: typeof import("../../firmen/zugang.ts");
  let konto: typeof import("./index.ts");
  let sendeLink: typeof import("./passwort-vergessen.ts").sendeLink;
  let umgebung: Record<string, unknown>;
  /** Firma, über die es ging (0 ist die Installation), Empfänger, Betreff, Text */
  const post: { firma: number; to: string; subject: string; text: string }[] = [];

  const in1 = <T>(work: () => T): T => kontext.inFirma(HAUPT, work);
  const in2 = <T>(work: () => T): T => kontext.inFirma(ZWEITE, work);
  const zentral = <T>(work: () => T): T => kontext.inZentrale(work);
  const person = (id: string) => ({ id, name: id, email: `${id}@example.com` });
  const wege = () => post.map(({ firma, to }) => [firma, to]);
  const links = () => test.zentrale<{ art: string; mitlesbar: boolean }[]>`select art, mitlesbar from openbuch_konto_links order by art`;

  beforeAll(async () => {
    haupt = await setupTestDb({ freshDb: true });
    await haupt`insert into "user" (id, name, email, role) values ('ina', 'ina', 'ina@example.com', 'inhaber')`;
    test = await zweiteFirma(haupt);
    kontext = await import("../../firmen/kontext.ts");
    zugang = await import("../../firmen/zugang.ts");
    konto = await import("./index.ts");
    ({ sendeLink } = await import("./passwort-vergessen.ts"));
    umgebung = (await import("../../env.ts")).gesamteUmgebung() as unknown as Record<string, unknown>;
    const mail = await import("../mail/index.ts");
    (await import("../mail/mail.ts")).setMailTransportForTests(() => ({
      sendMail: async ({ to, subject, text }) => {
        post.push({ firma: kontext.aktuelleFirma().nr, to: String(to), subject: String(subject), text: String(text) });
      },
    }));
    for (const id of ["paul", "eva"]) {
      await test.zentrale`insert into "user" (id, name, email, role) values (${id}, ${id}, ${`${id}@example.com`}, 'mitarbeiter')`;
      await in1(() => zugang.personEintragen("ina", person(id), "mitarbeiter"));
    }
    await in2(() => zugang.personEintragen("ina", person("paul"), "inhaber"));
    await in1(() =>
      mail.saveMailSettings("ina", {
        host: "smtp.example.com",
        port: 465,
        secure: true,
        username: "ina",
        password: "geheim",
        fromAddress: "ina@example.com",
        reminderTo: "ina@example.com",
        remindersEnabled: false,
        reminderDays: [],
      }),
    );
  });
  afterAll(async () => {
    await test?.schliessen();
    await haupt?.end();
  });
  beforeEach(async () => {
    await test.zentrale`delete from openbuch_konto_links`;
    // Was der Test davor geändert hat, soll hier keine Hinweise mehr auslösen
    await zentral(() => konto.sicherheitshinweise());
    await test.zentrale`delete from openbuch_sicherheitsmails`;
    post.length = 0;
  });

  async function mitSystemversand(work: () => Promise<void>): Promise<void> {
    Object.assign(umgebung, {
      HABEN_SYSTEM_SMTP_URL: { host: "smtp.betreiber.example", port: 465, security: "tls" },
      HABEN_SYSTEM_MAIL_FROM: "post@example.org",
    });
    try {
      await work();
    } finally {
      for (const name of ["HABEN_SYSTEM_SMTP_URL", "HABEN_SYSTEM_MAIL_FROM"]) delete umgebung[name];
    }
  }

  it("„Passwort vergessen?“ geht nie über eine Firma, wenn die Person noch zu einer anderen gehört", async () => {
    await zentral(() => sendeLink("paul@example.com"));
    expect(post).toEqual([]);
    expect(await links()).toHaveLength(0);
    // Auch eine archivierte Firma ist eine andere
    await test.zentrale`update openbuch_firmen set stand = 'archiviert' where nr = 2`;
    kontext.setzeFirmen([HAUPT]);
    await zentral(() => sendeLink("paul@example.com"));
    kontext.setzeFirmen([HAUPT, ZWEITE]);
    await test.zentrale`update openbuch_firmen set stand = 'aktiv' where nr = 2`;
    expect(post).toEqual([]);

    await zentral(() => sendeLink("eva@example.com"));
    expect(wege()).toEqual([[1, "eva@example.com"]]);
    // Ina kann ihn im Postausgang lesen; das zählt, wenn Eva in eine zweite Firma will
    expect(await links()).toEqual([{ art: "passwort", mitlesbar: true }]);

    await mitSystemversand(async () => {
      await zentral(() => sendeLink("paul@example.com"));
      expect(wege().at(-1)).toEqual([0, "paul@example.com"]);
      expect(post.at(-1)!.text).toMatch(/\/passwort-neu\//);
    });
    // Auf der Anmeldeseite steht für alle dasselbe
    expect(await zentral(konto.postMoeglich)).toBe(true);
    expect([await zentral(() => konto.postBereit("paul")), await zentral(() => konto.postBereit("eva"))]).toEqual([false, true]);
  });

  it("den Rückweg zur alten Adresse und die Bestätigung der neuen bekommt keine Firma zu sehen, die neue Adresse steht gleich in allen", async () => {
    const { beantrageAdresse, loeseKontoLinkEin } = konto;
    await expect(zentral(() => beantrageAdresse(person("paul"), "paul@neu.example"))).rejects.toThrow("gilt in mehreren Firmen");
    expect(await links()).toHaveLength(0);
    expect(await zentral(() => konto.meineAdressen("paul"))).toMatchObject({ post: false, mehrere: true });
    expect(await zentral(() => konto.meineAdressen("eva"))).toMatchObject({ post: true, mehrere: false });

    await mitSystemversand(async () => {
      await zentral(() => beantrageAdresse(person("paul"), "paul@neu.example"));
      await expect.poll(wege).toEqual([
        [0, "paul@neu.example"],
        [0, "paul@example.com"],
      ]);
      const token = /\/konto-link\/([\w-]{43})/.exec(post[0]!.text)![1]!;
      expect(await zentral(() => loeseKontoLinkEin(token))).toEqual({ art: "email" });
    });
    // Ohne den nächsten Besuch: Sonst schickte jede Firma ihre Hinweise weiter an die alte
    for (const sql of [haupt, test.zweite]) expect(await sql`select email from "user" where id = 'paul'`).toEqual([{ email: "paul@neu.example" }]);
    await test.zentrale`update "user" set email = 'paul@example.com' where id = 'paul'`;
    await zugang.ueberallAngleichen("paul");
  });

  it("Sicherheitshinweise warten in der App, statt über eine der Firmen zu gehen", async () => {
    for (const id of ["paul", "eva"]) await test.zentrale`insert into password_changes (user_id) values (${id})`;
    expect(await zentral(() => konto.sicherheitshinweise())).toEqual({ gesendet: 1, fehler: [] });
    expect(wege()).toEqual([[1, "eva@example.com"]]);
    await test.zentrale`update openbuch_sicherheitsmails set erstellt_at = now() - interval '6 minutes', naechster_at = now()`;
    expect((await in1(() => konto.offeneHinweise("paul"))).map(({ betreff }) => betreff)).toEqual(["Passwort geändert"]);
    await mitSystemversand(async () => expect(await zentral(() => konto.sicherheitshinweise())).toMatchObject({ gesendet: 1 }));
    expect(wege().at(-1)).toEqual([0, "paul@example.com"]);
  });
});
