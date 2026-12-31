import type { Rechte } from "../../../openbuch/rechte/bereiche.ts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { betrachter } from "../../rechte/betrachter.ts";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { AKTEUR, raeumen, testApi, type TestApi, testFirma } from "../api/openbuch/test-zugang.ts";

/* Neue Belege, Überfälliges, gestörtes Postfach und der Überblick: wer was erfährt, und genau einmal (Postgres) */

const BUERO = "buero";
/** Mittwoch, mittags in Berlin */
const MITTAG = new Date("2026-12-30T11:00:00Z");
const um = (tag: string, stunde = "11") => new Date(`${tag}T${stunde}:00:00Z`);

describe.skipIf(!testDatabaseUrl)("Meldungen zu Belegen, Rechnungen und Terminen (Postgres)", () => {
  let t: TestApi;
  let b: typeof import("./index.ts");

  const wer = (id: string) =>
    id === AKTEUR ? betrachter({ id, role: "inhaber" }) : betrachter({ id, role: "mitarbeiter", rechte: { belege: "bearbeiten" } satisfies Rechte });
  const liste = async (id = AKTEUR) =>
    (await b.ladeBenachrichtigungen(wer(id))).map(({ titel, text, pfad }) => [titel, text, pfad].map((s) => s.replaceAll("\u00a0", " ")));
  const neues = async (id = AKTEUR) => {
    const alles = await liste(id);
    await t.sql`delete from openbuch_benachrichtigungen where user_id = ${id}`;
    return alles;
  };
  const wuensche = async (id: string, wege: Parameters<typeof b.speichereWahl>[1]["wege"]) => b.speichereWahl(id, { ...(await b.wahlFuerFormular(id)), wege });
  const beleg = async (lieferant: string, von: string) => {
    const [zeile] = await t.sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', ${von}, true)`;
      return tx`insert into documents (sha256, filename, mime_type, size, supplier_name)
        values (${crypto.randomUUID()}, ${`${lieferant}.pdf`}, 'application/pdf', 1, ${lieferant}) returning id`;
    });
    return zeile!.id as string;
  };

  beforeAll(async () => {
    t = await testApi();
    process.env.HABEN_SCHEDULER = "off";
    b = await import("./index.ts");
  }, 120_000);
  afterAll(async () => {
    await t?.sql.end();
  });

  beforeEach(async () => {
    await raeumen(t.sql);
    await leeren(t.sql)`truncate openbuch_benachrichtigungen, openbuch_benachrichtigung_wahl, openbuch_benachrichtigung_belege, openbuch_abruf_stoerungen,
      openbuch_rechte, openbuch_kanzleiversand, abruf_laeufe, inbox_settings, documents, bank_accounts, contacts, "user" cascade`;
    await testFirma(t.sql);
    await t.sql`insert into "user" (id, name, email, role) values (${AKTEUR}, 'Max', 'max@example.de', 'inhaber'), (${BUERO}, 'Büro', 'buero@example.de', 'mitarbeiter')`;
    await t.sql`insert into openbuch_rechte (user_id, bereich, stufe) values (${BUERO}, 'belege', 'bearbeiten')`;
    // Die Steuertermine des Testbetriebs prüft der letzte Test
    for (const id of [AKTEUR, BUERO]) await wuensche(id, { ...(await b.wahlFuerFormular(id)).wege, steuer: { app: false, mail: false, push: false } });
  }, 120_000);

  it("meldet neue Belege einmal, nicht dem, der sie hochlud, und viele zusammen", async () => {
    const offen = await beleg("Papierhaus", "system:belege-mail");
    await beleg("Selbst fotografiert", BUERO);
    await b.meldeBetrieb(MITTAG);
    await b.meldeBetrieb(MITTAG);
    expect((await neues()).map(([, text]) => text).sort()).toEqual(["Papierhaus", "Selbst fotografiert"]);
    expect(await neues(BUERO)).toEqual([["Neuer Beleg zu prüfen", "Papierhaus", `/belege/${offen}`]]);
    await b.meldeBetrieb(MITTAG);
    expect(await liste()).toEqual([]);

    for (const name of ["Erste GmbH", "Zweite GmbH", "Dritte GmbH", "Vierte GmbH"]) await beleg(name, "system:belege-mail");
    await b.meldeBetrieb(MITTAG);
    expect(await neues()).toEqual([["4 neue Belege zu prüfen", "Erste GmbH, Zweite GmbH, Dritte GmbH", "/belege"]]);
  });

  it("meldet ein gestörtes Postfach und einen gestörten Zahlungsdienst beim zweiten Mal und nach einem gelungenen Abruf wieder", async () => {
    const dienst = (ergebnis: string, minuten: number) =>
      t.sql`insert into abruf_laeufe (anbieter, verbindung_id, verbindung_name, ausloeser, gestartet_am, beendet_am, ergebnis, meldung)
        values ('paypal', 'v1', 'PayPal', 'zeitplan', now() - ${`${minuten} minutes`}::interval, now(), ${ergebnis}, 'HTTP 500')`;
    const { merkeAbruf } = await import("../belege/index.ts");
    const postfach = (gescheitert: boolean, stunden: number) => merkeAbruf(gescheitert, new Date(Date.now() - stunden * 3_600_000));
    await t.sql`insert into inbox_settings (id, username, host, port, secure, ciphertext) values (1, 'x', 'imap.example.com', 993, true, '\\x00')`;
    await dienst("fehler", 50);
    await postfach(true, 9);
    // Mehrere Klicks auf „Jetzt abrufen“ kurz nacheinander zählen einmal
    await postfach(true, 8.9);
    await b.meldeBetrieb(MITTAG);
    await b.meldeBetrieb(MITTAG);
    expect(await neues()).toEqual([]);
    await dienst("fehler", 40);
    await postfach(true, 8);
    await b.meldeBetrieb(MITTAG);
    expect((await liste()).map(([titel]) => titel).sort()).toEqual(["Abruf gescheitert: PayPal", "Abruf gescheitert: Postfach für Belege"]);
    // Das Büro sieht Belege, die Konten nicht
    expect((await neues(BUERO)).map(([titel]) => titel)).toEqual(["Abruf gescheitert: Postfach für Belege"]);
    await postfach(true, 7);
    await b.meldeBetrieb(MITTAG);
    expect(await neues()).toHaveLength(2);
    await dienst("nichts_neu", 20);
    await postfach(false, 6);
    await b.meldeBetrieb(MITTAG);
    await postfach(true, 5);
    await b.meldeBetrieb(MITTAG);
    await postfach(true, 4);
    await b.meldeBetrieb(MITTAG);
    expect((await neues()).map(([titel]) => titel)).toEqual(["Abruf gescheitert: Postfach für Belege"]);
  });

  it("meldet dem Inhaber ein Postfach, das nichts an die Kanzlei sendet, einmal je Störung", async () => {
    const { merkeAbruf } = await import("../belege/index.ts");
    const { speichereKanzleiversand } = await import("../kanzleiversand/index.ts");
    const einstellung = { aktiv: true, adresseEingang: "belege@example.de", adresseAusgang: "", ab: "2026-10-01", nurGebucht: true, mitXml: false };
    await speichereKanzleiversand(AKTEUR, einstellung);
    const versand = (stunden: number) => merkeAbruf(true, new Date(Date.now() - stunden * 3_600_000), "kanzleiversand");
    await versand(3);
    await b.meldeBetrieb(MITTAG);
    expect(await neues()).toEqual([]);
    await versand(2);
    await b.meldeBetrieb(MITTAG);
    expect(await liste()).toEqual([
      ["Belege gehen nicht an die Kanzlei", expect.stringContaining("Die Belege warten"), "/einstellungen?bereich=steuerberatung"],
    ]);
    expect(await liste(BUERO)).toEqual([]);
    await versand(1);
    await b.meldeBetrieb(MITTAG);
    expect(await neues()).toHaveLength(1);
    await t.sql`truncate openbuch_benachrichtigungen`;
    await speichereKanzleiversand(AKTEUR, { ...einstellung, aktiv: false });
    await b.meldeBetrieb(MITTAG);
    expect(await liste()).toEqual([]);
  });

  it("meldet eine Rechnung am Morgen nach der Fälligkeit einmal und nur mit dem Recht dazu", async () => {
    const mcp = await import("../mcp/index.ts");
    await mcp.setMcpEnabled(AKTEUR, true);
    const kunde = (await t.sql`insert into contacts (name, strasse, plz, ort) values ('Lena Muster', 'Weg 1', '10115', 'Berlin') returning id`)[0]!.id;
    const token = await t.token(["rechnungen:entwuerfe", "rechnungen:festschreiben"], "*", { finalizeUnpaid: true });
    const { json } = await t.call(token, "POST", "/rechnungen", {
      contactId: kunde,
      issueDate: "2026-09-01",
      serviceFrom: "2026-09-01",
      paymentTermDays: 14,
      lines: [{ description: "Keramikbecher", quantity: 1000, unit: "Stk.", unitPrice: 10_000, taxRate: 1900 }],
      externalSource: "shop",
      externalId: "b-1",
    });
    await t.call(token, "POST", `/rechnungen/${json.id}/festschreiben`, {});
    await b.meldeBetrieb(um("2026-09-15"));
    await b.meldeBetrieb(um("2026-09-16", "02"));
    expect(await liste()).toEqual([]);
    await b.meldeBetrieb(um("2026-09-16"));
    await b.meldeBetrieb(um("2026-09-17"));
    expect(await neues()).toEqual([
      [expect.stringMatching(/^Rechnung \S+ überfällig$/), "Lena Muster: 119,00 €, fällig am 15.09.2026", `/rechnungen/${json.id}`],
    ]);
    expect(await liste(BUERO)).toEqual([]);
  }, 60_000);

  it("schickt den Überblick nur auf Wunsch: morgens, wenn sich etwas geändert hat, montags immer, nachts nie", async () => {
    const an = { app: true, mail: false, push: false };
    const still = { app: false, mail: false, push: false };
    await beleg("Papierhaus", "system:belege-mail");
    await b.meldeBetrieb(MITTAG);
    expect((await neues()).map(([titel]) => titel)).toEqual(["Neuer Beleg zu prüfen"]);

    await wuensche(AKTEUR, { morgens: an, montags: an, beleg: still, steuer: still });
    await b.meldeBetrieb(um("2026-12-31", "03"));
    expect(await liste()).toEqual([]);
    await b.meldeBetrieb(um("2026-12-31"));
    await b.meldeBetrieb(um("2026-12-31", "15"));
    expect(await liste()).toEqual([["Was auf dich wartet", "1 Beleg zu prüfen", "/belege"]]);
    await b.meldeBetrieb(um("2027-01-02"));
    expect(await liste()).toHaveLength(1);
    await beleg("Kiosk", "system:belege-mail");
    await b.meldeBetrieb(um("2027-01-03"));
    expect((await liste()).map(([, text]) => text).sort()).toEqual(["1 Beleg zu prüfen", "2 Belege zu prüfen"]);
    await b.meldeBetrieb(um("2027-01-04"));
    // War der Server am Montag aus, holt der Dienstag nach, aber nur einmal
    await b.meldeBetrieb(um("2027-01-05"));
    expect(await neues()).toHaveLength(3);
  });

  it("erinnert an Steuertermine an denselben Tagen wie die E-Mail, je Tag einmal", async () => {
    await wuensche(AKTEUR, {});
    // Fristen beginnen mit der ersten Buchung
    await t.sql.begin(async (tx) => {
      const [e] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values ('2027-01-15', 'Test', 'invoice', gen_random_uuid(), 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${e!.id}, '1400', 100, 0), (${e!.id}, '8400', 0, 100)`;
      await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
    });
    const am = async (tag: string) => {
      await b.meldeBetrieb(um(tag));
      return (await liste()).filter(([, , pfad]) => pfad === "/umsatzsteuer/2027-01");
    };
    expect(await am("2027-02-02")).toEqual([]);
    expect(await am("2027-02-03")).toEqual([["Umsatzsteuer-Voranmeldung Januar 2027 in 7 Tagen", "Frist am 10.02.2027", "/umsatzsteuer/2027-01"]]);
    expect(await am("2027-02-05")).toHaveLength(1);
    expect(await am("2027-02-09")).toHaveLength(2);
    expect(await am("2027-02-10")).toHaveLength(2);
    expect((await am("2027-02-12")).map(([titel]) => titel)).toContain("Umsatzsteuer-Voranmeldung Januar 2027 überfällig");
    // Das Büro darf keine Steuern sehen
    expect(await liste(BUERO)).toEqual([]);
  });
});
