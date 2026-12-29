import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, angebot, grundlage, type PortalModule, portalModule } from "../kundenportal/test-portal.ts";

/* {kundenlink} in E-Mails: Der Link entsteht erst beim Senden, das Token steht nie in der Datenbank */
describe.skipIf(!testDatabaseUrl)("Kundenlink in E-Mails (Postgres)", () => {
  let sql: postgres.Sql;
  let m: PortalModule;
  // let: beforeEach legt es je Test neu an
  let id: string;
  const einstellungen = { active: true, baseUrl: "https://kunden.example", linkInMails: true, validDays: 90, imprintUrl: "", privacyUrl: "" };
  const mail = { to: "erika@example.org", subject: "Angebot {kundenlink}", body: "Guten Tag,\n\nhier:\n{kundenlink}\n\nViele Grüße" };
  const beleg = () => ({ kind: "angebot" as const, id });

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
    )`truncate openbuch_document_link_events, openbuch_document_links, openbuch_portal_settings, mail_log, mail_settings, quote_lines, quotes, quote_number_counters, contact_versions, contacts, company cascade`;
    id = (await angebot(m, (await grundlage(sql, m)).id)).id;
    await m.links.savePortalSettings(ACTOR, einstellungen);
  });

  it("setzt beim Senden einen neuen Link ein, nie in den Betreff", async () => {
    const result = await m.links.mitKundenlink(ACTOR, beleg(), mail, async (fertig) => ({ ok: true as const, fertig }));
    expect(result.fertig.subject).toBe("Angebot");
    expect(result.fertig.body).toMatch(/hier:\nhttps:\/\/kunden\.example\/k\/p[\w-]{43}\n\nViele Grüße$/);
    expect(await m.links.linksFor("angebot", [id])).toMatchObject([{ origin: "mail", recipient: "erika@example.org", revokedAt: null }]);
  });

  it("zieht den Link zurück, wenn die E-Mail nicht hinausging, und behält ihn, wenn das unklar ist", async () => {
    await m.links.mitKundenlink(ACTOR, beleg(), mail, async () => ({ ok: false }));
    await m.links.mitKundenlink(ACTOR, beleg(), mail, async () => ({ ok: false, unresolved: true as const }));
    const links = await m.links.linksFor("angebot", [id]);
    expect(links.map((l) => l.revokedAt !== null)).toEqual([false, true]);
  });

  it("lässt den Platzhalter ohne Portal weg, samt seiner Zeile", async () => {
    await m.links.savePortalSettings(ACTOR, { ...einstellungen, active: false });
    const { fertig } = await m.links.mitKundenlink(ACTOR, beleg(), mail, async (f) => ({ ok: true as const, fertig: f }));
    expect(fertig.body).toBe("Guten Tag,\n\nhier:\n\nViele Grüße");
    expect(await m.links.linksFor("angebot", [id])).toEqual([]);
    expect(await m.links.vorschlagMitKundenlink([{ subject: "s", body: mail.body }], "angebot", "de")).toEqual([
      { subject: "s", body: "Guten Tag,\n\nhier:\n\nViele Grüße" },
    ]);
  });

  it("schlägt den Link vor der Grußformel vor, wenn er in jede E-Mail soll und die Vorlage ihn nicht nennt", async () => {
    const vorlage = [{ subject: "s", body: "Guten Tag,\n\nanbei das Angebot.\n\nViele Grüße\nTestfirma" }];
    const [mit] = await m.links.vorschlagMitKundenlink(vorlage, "angebot", "de");
    expect(mit!.body).toBe(
      "Guten Tag,\n\nanbei das Angebot.\n\nHier können Sie das Angebot online ansehen und beantworten:\n{kundenlink}\n\nViele Grüße\nTestfirma",
    );
    expect(await m.links.vorschlagMitKundenlink([{ subject: "s", body: mail.body }], "angebot", "de")).toEqual([{ subject: "s", body: mail.body }]);
    await m.links.savePortalSettings(ACTOR, { ...einstellungen, linkInMails: false });
    expect(await m.links.vorschlagMitKundenlink(vorlage, "angebot", "de")).toEqual(vorlage);
  });
});
