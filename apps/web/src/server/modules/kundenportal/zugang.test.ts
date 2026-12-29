import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { type OutgoingMail, setMailTransportForTests } from "../mail/transport.ts";
import { ACTOR, anfrage, angebot, cookie, grundlage, PLZ, type PortalModule, portalModule, tokenAus } from "./test-portal.ts";

/* Zugang zum Beleg: nichts verrät, ob es einen Link gibt, und Raten endet an den Grenzen */
describe.skipIf(!testDatabaseUrl)("Kundenportal: Zugang (Postgres)", () => {
  let sql: postgres.Sql;
  let m: PortalModule;
  // let: beforeEach legt sie je Test neu an
  let quoteId: string;
  // let: beforeEach legt sie je Test neu an
  let sent: OutgoingMail[];

  const oeffnen = (token: string, eingabe: string, ip?: string) => m.portal.linkOeffnen(anfrage(ip), token, eingabe);
  const neuerLink = async () => m.links.createLink(ACTOR, { kind: "angebot", id: quoteId });
  const erfunden = (token: string) => `${token[0]}${"A".repeat(token.length - 1)}`;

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
    )`truncate openbuch_quote_withdrawals, openbuch_quote_answers, openbuch_legal_texts, openbuch_portal_codes, openbuch_portal_attempts, openbuch_document_link_events, openbuch_document_links, openbuch_portal_settings, mail_log, mail_settings, quote_choices, quote_lines, quotes, quote_number_counters, contact_versions, contacts, company cascade`;
    sent = [];
    setMailTransportForTests(() => ({ sendMail: async (message) => void sent.push(message) }));
    quoteId = (await angebot(m, (await grundlage(sql, m)).id)).id;
  });

  it("legt nur den Hash ab und öffnet mit der Postleitzahl vom Beleg", async () => {
    const link = await neuerLink();
    const token = tokenAus(link.url);
    expect(token).toMatch(/^p[\w-]{43}$/);
    const [row] = await sql`select row_to_json(l)::text as json, token_hash from openbuch_document_links l`;
    expect(row!.json).not.toContain(token);
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    const [audit] = await sql`select count(*)::int as n from audit_log where to_jsonb(audit_log)::text like ${`%${token}%`}`;
    expect(audit!.n).toBe(0);
    expect((await oeffnen(token, "99999")).art).toBe("falsch");
    expect((await oeffnen(token, ` ${PLZ.slice(0, 2)} ${PLZ.slice(2)} `)).art).toBe("offen");
  });

  it("antwortet für erfundene, abgelaufene und zurückgezogene Links gleich", async () => {
    const link = await neuerLink();
    const token = tokenAus(link.url);
    await m.links.withdrawLink(ACTOR, link.id);
    expect(await oeffnen(token, "99999", "203.0.113.1")).toEqual({ art: "falsch" });
    expect(await oeffnen(erfunden(token), "99999", "203.0.113.1")).toEqual({ art: "falsch" });
    expect(await oeffnen(erfunden(token), PLZ, "203.0.113.1")).toEqual({ art: "falsch" });
    // Erst wer die Postleitzahl kennt, erfährt, dass der Link nicht mehr gilt
    expect(await oeffnen(token, PLZ, "203.0.113.1")).toEqual({ art: "abgelaufen" });
    const seite = (t: string) => m.portal.portalSeite(new Headers(), t);
    expect(await seite(token)).toEqual(await seite(erfunden(token)));
    expect(await seite("unsinn")).toEqual(await seite(token));
  });

  it("sperrt je Link nach fünf Fehlversuchen, auch wenn sie gleichzeitig kommen, und zählt für erfundene genauso", async () => {
    const token = tokenAus((await neuerLink()).url);
    for (const t of [token, erfunden(token)]) {
      const arten = (await Promise.all(Array.from({ length: 9 }, (_, i) => oeffnen(t, "99999", `198.51.100.${i}`)))).map((r) => r.art);
      expect(arten.filter((a) => a === "falsch")).toHaveLength(5);
      expect(arten.filter((a) => a === "zu_viele")).toHaveLength(4);
      expect((await oeffnen(t, PLZ, "198.51.100.99")).art).toBe("zu_viele");
    }
  });

  it("sperrt eine Adresse nach zwanzig Fehlversuchen über alle Links", async () => {
    const token = tokenAus((await neuerLink()).url);
    await Promise.all(Array.from({ length: 20 }, (_, i) => oeffnen(`p${String(i).padStart(43, "x")}`, "99999")));
    expect((await oeffnen(token, PLZ)).art).toBe("zu_viele");
    expect((await oeffnen(token, PLZ, "198.51.100.1")).art).toBe("offen");
  });

  it("sperrt den Link nach zwanzig Fehlversuchen insgesamt, bis der Inhaber ihn freigibt", async () => {
    const link = await neuerLink();
    const token = tokenAus(link.url);
    const fensterWeiter = () => m.links.versucheLoeschen(m.links.GRENZE_LINK, m.links.tokenHash(token));
    for (const runde of [1, 2, 3, 4, 5]) {
      await fensterWeiter();
      await Promise.all([1, 2, 3, 4].map((i) => oeffnen(token, "99999", `198.51.${runde}.${i}`)));
    }
    await fensterWeiter();
    expect(await oeffnen(token, PLZ, "198.51.100.200")).toEqual({ art: "zu_viele", gesperrt: true });
    expect((await m.links.linksFor("angebot", [quoteId]))[0]!.lockedAt).not.toBeNull();
    // Auch wenn die Zähler abgelaufen sind, antwortet der gesperrte Link wie ein erfundener, selbst auf die richtige Angabe
    await fensterWeiter();
    await m.links.versucheLoeschen(m.links.GRENZE_LINK_GESAMT, m.links.tokenHash(token));
    expect(await oeffnen(token, PLZ, "198.51.100.201")).toEqual({ art: "falsch" });
    // Wer schon auf der Seite ist, bleibt es: Fremde Fehlversuche nehmen ihm den Widerruf nicht
    expect((await m.portal.portalSeite(cookie(m.portal.freigabeCookies(token, true)), token)).art).toBe("offen");
    await m.links.unlockLink(ACTOR, link.id);
    expect((await oeffnen(token, PLZ, "198.51.100.200")).art).toBe("offen");
  });

  it("schreibt Öffnen und Herunterladen je Stunde einmal in den Verlauf und begrenzt die Zahl der Abrufe", async () => {
    const token = tokenAus((await neuerLink()).url);
    for (const _ of [1, 2, 3]) expect((await oeffnen(token, PLZ)).art).toBe("offen");
    const { Route } = await import("../../../routes/api/k/$token.datei.$key.ts");
    const { GET } = (Route.options.server as unknown as { handlers: { GET: (ctx: object) => Promise<Response> } }).handlers;
    const laden = (key: string) => {
      const request = new Request(`https://buch.example/api/k/${token}/datei/${key}?download`, { headers: cookie(m.portal.freigabeCookies(token, true)) });
      return GET({ request, params: { token, key } });
    };
    for (const _ of [1, 2, 3]) expect((await laden("pdf")).status).toBe(200);
    const verlauf = async () => (await sql`select type from openbuch_document_link_events order by created_at`).map((e) => e.type as string);
    expect(await verlauf()).toEqual(["geoeffnet", "heruntergeladen"]);
    await Promise.all(Array.from({ length: 200 }, () => laden("gibtEsNicht")));
    expect((await laden("pdf")).status).toBe(429);
    expect(await verlauf()).toHaveLength(2);
  });

  it("beginnt die Mindestdauer einer Ablehnung vor der Prüfung und nicht danach", async () => {
    const token = tokenAus((await neuerLink()).url);
    const wecker = vi.spyOn(globalThis, "setTimeout");
    const fristen = () => wecker.mock.calls.filter(([, ms]) => ms === 400).length;
    try {
      const beginn = performance.now();
      const antwort = oeffnen(token, "99999");
      // Noch vor der ersten Abfrage
      expect(fristen()).toBe(1);
      expect((await antwort).art).toBe("falsch");
      expect(performance.now() - beginn).toBeGreaterThanOrEqual(395);
      expect(fristen()).toBe(1);
    } finally {
      wecker.mockRestore();
    }
  });

  it("gibt die Seite nur mit dem Cookie dieses Links heraus und nur, solange er gilt", async () => {
    const a = await neuerLink();
    const b = await neuerLink();
    const [ta, tb] = [tokenAus(a.url), tokenAus(b.url)];
    const cookies = m.portal.freigabeCookies(ta, true);
    expect(cookies.map((c) => /Path=([^;]+)/.exec(c)![1])).toEqual([`/k/${ta}`, `/api/k/${ta}`]);
    for (const c of cookies) expect(c).toMatch(/HttpOnly; SameSite=Lax; Secure$/);
    const seite = await m.portal.portalSeite(cookie(cookies), ta);
    expect(seite).toMatchObject({ art: "offen", ansicht: { beleg: { art: "angebot", kunde: "Erika Beispiel" } } });
    expect((await m.portal.portalSeite(cookie(cookies), tb)).art).toBe("zu");
    const alt = m.portal.freigabeCookies(ta, true, Date.now() - 13 * 60 * 60 * 1000);
    expect((await m.portal.portalSeite(cookie(alt), ta)).art).toBe("zu");
    expect((await m.portal.portalSeite(new Headers({ cookie: `openbuch_k=9999999999.${"0".repeat(64)}` }), ta)).art).toBe("zu");
    await m.links.withdrawLink(ACTOR, a.id);
    expect((await m.portal.portalSeite(cookie(cookies), ta)).art).toBe("abgelaufen");
  });

  it("schließt alle Links, wenn das Portal aus ist", async () => {
    const token = tokenAus((await neuerLink()).url);
    await m.links.savePortalSettings(ACTOR, { active: false, baseUrl: "", linkInMails: false, validDays: 90, imprintUrl: "", privacyUrl: "" });
    expect((await oeffnen(token, PLZ)).art).toBe("abgelaufen");
    await expect(neuerLink()).rejects.toThrow("Kundenportal ist aus");
  });

  it("schützt ohne Postleitzahl mit einem Einmalcode, der einmal und zehn Minuten gilt", async () => {
    const kunde = await m.kontakte.createContact(ACTOR, {
      kundennummer: "10002",
      name: "Ohne Ort",
      strasse: "",
      plz: "",
      ort: "",
      land: "DE",
      email: "ohne@example.org",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: "zugferd",
    });
    // Ein Angebot braucht eine Anschrift; der Beleg stammt hier aus einer Übernahme ohne sie
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update quotes set contact_id = ${kunde.id}, buyer = buyer || '{"plz": "", "email": "ohne@example.org"}'::jsonb`;
    });
    const token = tokenAus((await neuerLink()).url);
    expect(token[0]).toBe("c");
    expect(await m.portal.codeAnfordern(anfrage(), token)).toBe(true);
    await expect.poll(() => sent.length, { timeout: 10_000 }).toBe(1);
    expect(sent[0]!.to).toBe("ohne@example.org");
    const code = /^\d{6}$/m.exec(sent[0]!.text)![0];
    expect(sent[0]!.subject).not.toContain(code);
    const [row] = await sql`select code_hash from openbuch_portal_codes`;
    expect(row!.code_hash).not.toContain(code);
    expect((await oeffnen(token, code === "000000" ? "111111" : "000000")).art).toBe("falsch");
    expect((await oeffnen(token, code)).art).toBe("offen");
    expect((await oeffnen(token, code)).art).toBe("falsch");
    // Für einen erfundenen Link dieselbe Antwort, ohne E-Mail
    expect(await m.portal.codeAnfordern(anfrage(), erfunden(token))).toBe(true);
    expect(sent).toHaveLength(1);
    for (const _ of [1, 2]) await m.portal.codeAnfordern(anfrage(), erfunden(token));
    expect(await m.portal.codeAnfordern(anfrage(), erfunden(token))).toBe(false);
  });
});
