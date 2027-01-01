import { MAHNPLAN_AUS } from "@haben/core";
import { buildEInvoice } from "@haben/dokumente";
import { sampleDocument } from "@haben/dokumente/samples";
import nodemailer from "nodemailer";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";
import { sammelkontaktStand } from "../test-sammelkontakt-stand.ts";

type Gesendet = { to: string; text: string; attachments?: { filename: string }[] };

const actor = "test-user";
const heute = "2026-10-28";
const SHOP = "shop@example.com";
const erika = { name: "Erika Muster", strasse: "Gartenweg 5", plz: "80331", ort: "München", land: "DE", email: "familie@example.com" };
const paul = { ...erika, name: "Paul Muster" };

describe.skipIf(!testDatabaseUrl)("Mahnlauf am Sammelkontakt (Postgres)", () => {
  let rechnungen: typeof import("../index.ts");
  let fremd: typeof import("../fremdrechnung.ts");
  let erinnerung: typeof import("../zahlungserinnerung.ts");
  let ruecknahme: typeof import("./mahnung-zuruecknehmen.ts");
  let stamm: typeof import("../../stammdaten/index.ts");
  let sql: postgres.Sql;
  let contactId: string;
  let nummer = 0;
  const gesendet: Gesendet[] = [];
  const bank = { umsaetzeBis: async () => () => heute, wartendeEingaenge: async () => new Set<string>() };

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../index.ts");
    fremd = await import("../fremdrechnung.ts");
    erinnerung = await import("../zahlungserinnerung.ts");
    ruecknahme = await import("./mahnung-zuruecknehmen.ts");
    stamm = await import("../../stammdaten/index.ts");
    const { setMailTransportForTests } = await import("../../mail/mail.ts");
    setMailTransportForTests(() => {
      const transport = nodemailer.createTransport({ jsonTransport: true });
      return {
        sendMail: async (message: Gesendet) => {
          gesendet.push(message);
          return transport.sendMail(message);
        },
      };
    });
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate mail_log, mail_settings, dunnings, openbuch_dunning_withdrawals cascade`;
    contactId = await sammelkontaktStand(sql, actor, { kontenrahmen: "SKR03", versteuerung: "ist", email: SHOP });
    gesendet.length = 0;
    const { saveMailSettings } = await import("../../mail/mail.ts");
    await saveMailSettings(actor, {
      host: "smtp.example.com",
      port: 465,
      secure: true,
      username: "erika",
      password: "geheim",
      fromAddress: "rechnung@mustermann.example",
      reminderTo: "rechnung@mustermann.example",
      remindersEnabled: false,
      reminderDays: [],
    });
    const stufe = { ...MAHNPLAN_AUS.stufen["1"], modus: "vorbereiten" as const };
    await stamm.speichereFirmenMahnplan(actor, { ...MAHNPLAN_AUS, stufen: { ...MAHNPLAN_AUS.stufen, "1": stufe } });
  });

  async function rechnung(empfaenger: Partial<typeof erika> & { name: string }, xml: string | null = null) {
    nummer += 1;
    const { id } = await fremd.adoptForeignInvoice(
      actor,
      {
        number: `WS-${nummer}`,
        issueDate: "2026-10-02",
        dueDate: "2026-10-16",
        contactId,
        taxes: [{ rate: 1900, net: 4193, tax: 797 }],
        empfaenger,
      },
      new TextEncoder().encode(`%PDF-1.7\n% Original ${nummer}\n`),
      kleinunternehmerStand,
      xml,
    );
    await sql`insert into mail_log (invoice_id, kind, recipient, subject, ok) values (${id}, 'rechnung', ${empfaenger.email || SHOP}, 'Rechnung', true)`;
    return id;
  }
  const liste = () => erinnerung.zahlungserinnerungen(heute, bank);
  const freigeben = async () => erinnerung.gibErinnerungenFrei(actor, (await liste()).bereit, heute, bank);

  it("schickt jedem Empfänger seine eigene E-Mail, auch bei derselben Adresse, und fasst nur die eines Empfängers zusammen", async () => {
    await rechnung(erika);
    await rechnung(erika);
    await rechnung(paul);
    const { bereit } = await liste();
    expect(bereit.map((e) => e.customer).toSorted()).toEqual([
      "Webshop-Kunden (Erika Muster)",
      "Webshop-Kunden (Erika Muster)",
      "Webshop-Kunden (Paul Muster)",
    ]);
    expect(new Set(bereit.map((e) => e.gruppe)).size).toBe(2);
    expect((await freigeben()).every((e) => e.versand?.status === "gesendet")).toBe(true);
    expect(gesendet.map((m) => [m.to, m.attachments?.length]).toSorted()).toEqual([
      [erika.email, 1],
      [erika.email, 2],
    ]);
  });

  it("hält an, wenn auf der Rechnung Anschrift oder E-Mail-Adresse des Empfängers fehlen, und nennt den Grund", async () => {
    await rechnung({ ...erika, email: "" });
    await rechnung({ ...erika, plz: "" });
    await rechnung({ ...erika, email: SHOP });
    const { bereit, angehalten } = await liste();
    expect(bereit).toEqual([]);
    expect(angehalten.map((e) => e.grund).toSorted()).toEqual([
      expect.stringMatching(/fehlt die vollständige Anschrift/),
      expect.stringMatching(/E-Mail-Adresse des Empfängers fehlt/),
      expect.stringMatching(/E-Mail-Adresse des Empfängers fehlt/),
    ]);
  });

  it("verlangt Pauschale und höheren Zins nur, wenn der Empfänger selbst ein Unternehmen ist, nicht wegen der Rechtsform am Sammelkontakt", async () => {
    await sql`update contacts set kundenart = 'gmbh' where id = ${contactId}`;
    await sql`update company set dunning = ${JSON.stringify({ baseRate: 152, fees: { "1": 0, "2": 0, "3": 0 }, deadlineDays: 10 })}::text::jsonb`;
    const { "1": erste } = MAHNPLAN_AUS.stufen;
    const mitKosten = { ...erste, modus: "vorbereiten" as const, zinsen: true, pauschale: true };
    await stamm.speichereFirmenMahnplan(actor, {
      stufen: { ...MAHNPLAN_AUS.stufen, "1": { ...erste, modus: "vorbereiten" }, "2": mitKosten },
      verzug: "gesetz",
    });
    await rechnung(erika);
    // Derselbe Einkauf eines Unternehmens: Seine E-Rechnung nennt die USt-IdNr. des Käufers
    const nordwerk = { ...erika, name: "Nordwerk GmbH", email: "buchhaltung@nordwerk.example" };
    const beleg = sampleDocument({ number: "WS-1", buyer: { ...nordwerk, ustId: "DE123456788" } });
    await rechnung(nordwerk, (await buildEInvoice({ ...beleg, format: "zugferd" })).xml);
    await freigeben();

    const { bereit } = await erinnerung.zahlungserinnerungen("2026-11-16", { ...bank, umsaetzeBis: async () => () => "2026-11-16" });
    const an = (name: string) => bereit.find((e) => e.customer.includes(name))!;
    expect(an("Nordwerk")).toMatchObject({ level: 2, flatFee: 4_000, hinweise: [] });
    expect(an("Erika")).toMatchObject({ level: 2, flatFee: 0, hinweise: [{ text: expect.stringMatching(/keine USt-IdNr\..*ohne Pauschale von 40 €/) }] });
    // 5 statt 9 Prozentpunkte über dem Basiszinssatz
    expect(an("Erika").interest).toBeGreaterThan(0);
    expect(an("Erika").interest).toBeLessThan(an("Nordwerk").interest);
  });

  it("schreibt auch von der Rücknahme nur dem Empfänger", async () => {
    const id = await rechnung(erika);
    await freigeben();
    const [mahnung] = await rechnungen.dunningsFor([id]);
    await ruecknahme.withdrawDunning(actor, { id: mahnung!.id, reason: "Irrtum" });
    const { to, subject, body } = await ruecknahme.ruecknahmeMailDraft(mahnung!.id);
    expect(to).toBe(erika.email);
    await expect(ruecknahme.sendRuecknahmeMail(actor, mahnung!.id, { to: SHOP, subject, body })).rejects.toThrow(/Sammelkontakt/);
  });

  it("nimmt am Sammelkontakt auch den eigenen Empfänger einer Rechnung aus dem Editor", async () => {
    const entwurf = await rechnungen.createDraft(actor, {
      contactId,
      issueDate: "2026-10-02",
      serviceFrom: null,
      serviceTo: "2026-10-02",
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Kurs", quantity: 1000, unit: "Psch.", unitPrice: 10_000, taxRate: 1900 }],
      empfaenger: paul,
    } as never);
    const { id } = await rechnungen.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    await sql`insert into mail_log (invoice_id, kind, recipient, subject, ok) values (${id}, 'rechnung', ${paul.email}, 'Rechnung', true)`;
    expect((await liste()).bereit).toMatchObject([{ id, customer: paul.name, empfaenger: paul.email }]);
    expect((await freigeben())[0]?.versand).toEqual({ status: "gesendet" });
    expect(gesendet[0]).toMatchObject({ to: paul.email });
  });

  it("stellt für Laufkundschaft keine gemeinsame Übersicht zusammen", async () => {
    await rechnung(erika);
    await sql`update contacts set is_sammelkontakt = false where id = ${contactId}`;
    await sql`insert into openbuch_kontaktangaben (id, systemkontakt) values (${contactId}, 'laufkundschaft')`;
    expect(await rechnungen.uebersichtAmKontakt(contactId, heute)).toBeNull();
    expect(await rechnungen.offeneRechnungen(contactId, heute)).toBeNull();
  });
});
