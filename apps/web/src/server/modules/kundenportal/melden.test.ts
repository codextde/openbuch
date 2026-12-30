import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { setMailTransportForTests } from "../mail/transport.ts";
import { ACTOR, anfrage, angebot, grundlage, PLZ, type PortalModule, portalModule, tokenAus } from "./test-portal.ts";

/* Was der Kunde im Portal tut, steht bei den Inhabern unter den Benachrichtigungen (Postgres) */
describe.skipIf(!testDatabaseUrl)("Kundenportal: Benachrichtigungen (Postgres)", () => {
  let sql: postgres.Sql;
  let m: PortalModule;

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await portalModule();
  });

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_benachrichtigungen, openbuch_quote_withdrawals, openbuch_quote_answers, openbuch_document_link_events, openbuch_document_links, openbuch_portal_settings, mail_log, mail_settings, quote_choices, quote_lines, quotes, quote_number_counters, contact_versions, contacts, company, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values ('lena', 'Lena Beispiel', 'lena@example.invalid', 'inhaber')`;
    setMailTransportForTests(() => ({ sendMail: async () => undefined }));
  });

  const meldungen = async () => (await sql`select user_id, titel, text, pfad from openbuch_benachrichtigungen`).map((zeile) => ({ ...zeile }));

  it("meldet eine Ablehnung aus dem Portal, eine vor Ort nicht", async () => {
    const kunde = (await grundlage(sql, m)).id;
    const [online, vorOrt] = [await angebot(m, kunde), await angebot(m, kunde)];
    const { url } = await m.links.createLink(ACTOR, { kind: "angebot", id: online.id });
    const offen = await m.portal.linkOeffnen(anfrage(), tokenAus(url), PLZ);
    if (offen.art !== "offen") throw new Error(offen.art);
    await m.portal.ablehnen(m.portal.PORTAL_ACTOR, online.id, "Zu teuer", { weg: "online", link: offen.link });
    await m.portal.ablehnen("lena", vorOrt.id, "", { weg: "vor_ort", link: null });
    expect(await meldungen()).toEqual([
      { user_id: "lena", titel: `Angebot ${online.number} abgelehnt`, text: "Erika Beispiel: Zu teuer", pfad: `/angebote/${online.id}` },
    ]);
  });
});
