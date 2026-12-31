import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { today } from "../../today.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { loadFile, sha256Of } from "../../storage.ts";
import { type OutgoingMail, setMailTransportForTests } from "../mail/transport.ts";
import { ACTOR, anfrage, angebot, cookie, grundlage, PLZ, type PortalModule, portalModule, tokenAus } from "./test-portal.ts";

const STRICH = {
  breite: 600,
  hoehe: 200,
  striche: [
    [
      [10, 10],
      [50, 120],
      [300, 60],
    ] as [number, number][],
  ],
};

/* Antwort auf ein Angebot online und vor Ort, die Rechte von Verbrauchern dabei und der Widerruf */
describe.skipIf(!testDatabaseUrl)("Kundenportal: Antwort auf Angebote (Postgres)", () => {
  let sql: postgres.Sql;
  let m: PortalModule;
  // let: beforeEach legt sie je Test neu an
  let sent: OutgoingMail[];

  /** Mit den Rechtstexten, die gerade gelten, wie die Seite sie zeigt */
  const eingabe = async (werte: Record<string, unknown> = {}) => {
    const { agb, widerruf } = await m.portal.geltendeRechtstexte();
    const angaben = { auswahl: [], gesamt: 119_000, name: "Erika Beispiel", email: "erika@example.org", kundenart: "privat" };
    return { ...angaben, agb: agb?.id ?? null, widerruf: widerruf?.id ?? null, ...werte };
  };

  const belehren = (body = "Widerrufsrecht\n\nSie haben das Recht.") => m.portal.saveLegalText(ACTOR, { kind: "widerruf", body });

  /** Angebot mit geöffnetem Link; `annehmen` geht den Weg der öffentlichen Seite */
  async function online(kundenart: "privatperson" | "gmbh" | "ungeklaert" = "privatperson", overrides = {}) {
    const quote = await angebot(m, (await grundlage(sql, m, { kundenart })).id, overrides);
    const token = tokenAus((await m.links.createLink(ACTOR, { kind: "angebot", id: quote.id })).url);
    const offen = await m.portal.linkOeffnen(anfrage(), token, PLZ);
    if (offen.art !== "offen") throw new Error(offen.art);
    const quelle = { weg: "online" as const, link: offen.link, ip: "203.0.113.7", userAgent: "Test" };
    return {
      quote,
      token,
      quelle,
      seite: async () => {
        const seite = await m.portal.portalSeite(cookie(m.portal.freigabeCookies(token, false)), token);
        if (seite.art !== "offen") throw new Error(seite.art);
        return seite.ansicht;
      },
      annehmen: async (werte = {}) => m.portal.annehmen(m.portal.PORTAL_ACTOR, quote.id, m.portal.annahmeSchema.parse(await eingabe(werte)), quelle),
      datei: (key: string) => m.portal.portalDatei(offen.link, key),
    };
  }
  const stand = async (id: string) => (await m.rechnungen.getQuote(id))!;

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
    )`truncate openbuch_quote_withdrawals, openbuch_quote_answers, openbuch_legal_texts, openbuch_portal_codes, openbuch_portal_attempts, openbuch_document_link_events, openbuch_document_links, openbuch_portal_settings, mail_log, mail_settings, quote_choices, quote_lines, quotes, quote_number_counters, journal_lines, journal_entries, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    sent = [];
    setMailTransportForTests(() => ({ sendMail: async (message) => void sent.push(message) }));
  });

  it("rechnet die Auswahl wie die Rechnung und nimmt nur den gezeigten Betrag an", async () => {
    const a = await online("gmbh");
    const { angebot: ansicht } = await a.seite();
    expect(ansicht!.wahl.map((w) => [w.nummer, w.gruppe, w.betrag])).toEqual([
      ["1", 1, 100_000],
      ["1a", 1, 150_000],
      ["2", null, 20_000],
    ]);
    expect(ansicht!.auftrag).toMatchObject({ gesamt: 119_000, netto: 100_000, steuer: 19_000 });
    const mit = await m.portal.auftragNachAuswahl(a.quote.id, [2, 3]);
    expect(mit).toMatchObject({ gesamt: 202_300, positionen: [{ text: "Küche streichen, Lehmfarbe" }, { text: "Decke streichen" }] });
    await expect(m.portal.auftragNachAuswahl(a.quote.id, [1])).rejects.toThrow(m.portal.VeraltetError);
    await expect(a.annehmen({ kundenart: "unternehmen", auswahl: [2, 3] })).rejects.toThrow("Gesamtbetrag hat sich geändert");
    expect((await stand(a.quote.id)).quote.decision).toBeNull();

    const { answer, mail } = await a.annehmen({ kundenart: "unternehmen", auswahl: [3, 2], gesamt: 202_300 });
    expect(mail).toBe("gesendet");
    expect(answer).toMatchObject({ choices: [2, 3], gross: 202_300, ip: "203.0.113.7", withdrawalId: null, signed: false });
    const danach = await stand(a.quote.id);
    expect(danach.quote.decision).toBe("angenommen");
    expect(danach.choices).toEqual([2, 3]);
  });

  it("legt Angebot und Annahme als ein PDF mit Prüfwert ab und schickt es dem Kunden", async () => {
    const a = await online("gmbh");
    await m.portal.saveLegalText(ACTOR, { kind: "agb", body: "Es gelten unsere Bedingungen." });
    const { answer } = await a.annehmen({ kundenart: "unternehmen", unterschrift: STRICH });
    const original = (await a.datei("pdf"))!.bytes;
    expect(answer.quotePruefwert).toBe(sha256Of(original));
    const pdf = await loadFile(answer.sha256!);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(sent.map((mail) => mail.to)).toEqual(["erika@example.org", "chef@example.com"]);
    expect(sent[0]!.attachments!.map((d) => d.filename)).toEqual([answer.filename, "Allgemeine Geschäftsbedingungen.pdf"]);
    expect(sent[0]!.attachments![0]!.content).toEqual(pdf);
    expect((await a.seite()).angebot).toMatchObject({ antwort: { art: "angenommen", name: "Erika Beispiel", pdf: true }, widerrufbar: false });
    expect(sha256Of((await a.datei("annahme"))!.bytes)).toBe(answer.sha256);
  });

  it("nimmt ein Angebot nur einmal an, auch bei zwei Anfragen zugleich", async () => {
    const a = await online("gmbh");
    const versuche = await Promise.allSettled([1, 2].map(() => a.annehmen({ kundenart: "unternehmen" })));
    expect(versuche.map((v) => v.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await sql`select count(*)::int as n from openbuch_quote_answers`).toEqual([{ n: 1 }]);
  });

  it("lässt Verbraucher erst mit Widerrufsbelehrung und E-Mail-Zugang annehmen", async () => {
    const a = await online("ungeklaert");
    expect((await a.seite()).angebot).toMatchObject({ kundenart: null, annehmbar: { privat: false, unternehmen: true } });
    await expect(a.annehmen()).rejects.toThrow("nicht mehr annehmen");
    await belehren();
    expect((await a.seite()).angebot!.annehmbar.privat).toBe(true);
    await sql`delete from mail_settings`;
    expect((await a.seite()).angebot!.annehmbar.privat).toBe(false);
    await expect(a.annehmen()).rejects.toThrow("nicht mehr annehmen");
  });

  it("nimmt nach Ablauf und nach einer Antwort online nichts mehr an", async () => {
    const a = await online("gmbh", { issueDate: "2026-01-02", validUntil: "2026-01-31" });
    const ansicht = await a.seite();
    expect(ansicht.beleg.status).toBe("abgelaufen");
    expect(ansicht.angebot).toMatchObject({ ablehnbar: false, annehmbar: { unternehmen: false } });
    await expect(a.annehmen({ kundenart: "unternehmen" })).rejects.toThrow("nicht mehr annehmen");
    await expect(m.portal.ablehnen(m.portal.PORTAL_ACTOR, a.quote.id, "", a.quelle)).rejects.toThrow(m.portal.VeraltetError);
    expect((await stand(a.quote.id)).quote.decision).toBeNull();
  });

  it("glaubt der Seite nicht, dass eine Privatperson als Unternehmen bestellt", async () => {
    const a = await online();
    await belehren();
    await expect(a.annehmen({ kundenart: "unternehmen" })).rejects.toThrow(m.portal.VeraltetError);
    expect((await a.annehmen()).answer.customerType).toBe("privat");
  });

  it("nimmt nur an, was der Kunde gelesen hat: Ändern sich die Rechtstexte, muss er die Seite neu laden", async () => {
    const a = await online();
    await belehren();
    const { angebot: gezeigt } = await a.seite();
    await belehren("Neue Fassung");
    await expect(a.annehmen({ widerruf: gezeigt!.widerruf })).rejects.toThrow(m.portal.VeraltetError);
    await m.portal.saveLegalText(ACTOR, { kind: "agb", body: "Es gelten unsere Bedingungen." });
    await expect(a.annehmen({ agb: null })).rejects.toThrow(m.portal.VeraltetError);
    const { angebot: neu } = await a.seite();
    const { answer } = await a.annehmen({ agb: neu!.agb, widerruf: neu!.widerruf });
    expect(answer).toMatchObject({ termsId: neu!.agb, withdrawalId: neu!.widerruf });
    expect(m.portal.annahmeSchema.safeParse({ ...(await eingabe()), agb: undefined }).success).toBe(false);
  });

  it("nennt in den E-Mails den wiederkehrenden Betrag, wenn das Angebot nur solche Positionen hat", async () => {
    const zeile = { description: "Wartung", quantity: 1000, unit: "Psch.", unitPrice: 5_000, taxRate: 1900, kind: null, recurring: true };
    const a = await online("gmbh", { recurrence: "P1M", lines: [zeile] });
    const { angebot: ansicht } = await a.seite();
    expect(ansicht!.auftrag).toMatchObject({ gesamt: 0, laufend: { gesamt: 5_950 } });
    await a.annehmen({ kundenart: "unternehmen", gesamt: 0 });
    expect(sent).toHaveLength(2);
    for (const { text } of sent) {
      expect(text).toMatch(/59,50\s€/);
      expect(text).not.toMatch(/Gesamtbetrag|(?<!\d)0,00/);
    }
  });

  it("hält eine Ablehnung mit Grund fest und meldet sie dem Inhaber", async () => {
    const a = await online();
    await m.portal.ablehnen(m.portal.PORTAL_ACTOR, a.quote.id, "Zu teuer", a.quelle);
    expect((await stand(a.quote.id)).quote.decision).toBe("abgelehnt");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "chef@example.com" });
    expect(sent[0]!.text).toContain("Grund: Zu teuer");
    // Adresse und Browser belegen hier nichts und stünden für immer in der Datenbank
    expect(await sql`select ip, user_agent from openbuch_quote_answers`).toEqual([{ ip: "", user_agent: "" }]);
    await belehren();
    await expect(a.annehmen()).rejects.toThrow("schon beantwortet");
  });

  it("bestätigt einem Verbraucher den Vertrag mit Belehrung und nimmt den Widerruf an", async () => {
    const a = await online();
    await belehren();
    const { answer } = await a.annehmen({ sofortBeginnen: true });
    expect(answer).toMatchObject({ customerType: "privat", earlyStart: true });
    expect(sent[0]!.attachments!.map((d) => d.filename)).toContain("Widerrufsbelehrung.pdf");
    // Eine neue Fassung ändert nicht, was dem Kunden vorlag
    await m.portal.saveLegalText(ACTOR, { kind: "widerruf", body: "Neu" });
    const [link] = await m.links.linksFor("angebot", [a.quote.id]);
    expect(link!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 379 * 86_400_000);
    // Auch ohne Portal bleibt der Widerruf erreichbar (§ 356a BGB)
    await m.links.savePortalSettings(ACTOR, { active: false, baseUrl: "", linkInMails: false, validDays: 90, imprintUrl: "", privacyUrl: "" });
    expect((await a.seite()).angebot!.widerrufbar).toBe(true);

    sent.length = 0;
    await sql`INSERT INTO webhooks (url, events, ciphertext, haben_url) VALUES ('https://example.org/x', ARRAY['angebot.widerrufen'], '\\x00', '')`;
    const wer = { name: "Erika Beispiel", email: "erika@example.org" };
    expect(await m.portal.widerrufen(m.portal.PORTAL_ACTOR, a.quote.id, { ...wer, umfang: "nur die Decke" }, "203.0.113.7")).toBe("gesendet");
    expect(await sql`SELECT art, objekt_id FROM openbuch_webhook_ereignisse`).toEqual([{ art: "angebot.widerrufen", objekt_id: a.quote.id }]);
    expect((await stand(a.quote.id)).quote.decision).toBe("angenommen");
    expect(sent[0]!.text).toMatch(/Ihr Widerruf ist am .+ Uhr bei uns eingegangen[\s\S]+nur die Decke/);
    await m.portal.widerrufen(m.portal.PORTAL_ACTOR, a.quote.id, { ...wer, umfang: "" }, "203.0.113.7");
    expect((await stand(a.quote.id)).quote.decision).toBe("abgelehnt");
    const ansicht = await a.seite();
    expect(ansicht.beleg.status).toBe("widerrufen");
    expect(ansicht.angebot).toMatchObject({ widerrufbar: false, widerrufen: [{ umfang: "" }, { umfang: "nur die Decke" }] });
    await expect(m.portal.widerrufen(m.portal.PORTAL_ACTOR, a.quote.id, { ...wer, umfang: "" }, "")).rejects.toThrow("schon widerrufen");
  });

  it("nimmt den Widerruf auch an, wenn schon eine Rechnung besteht, und lässt den Stand dann stehen", async () => {
    const a = await online();
    await belehren();
    await a.annehmen();
    await m.rechnungen.quoteToInvoice(ACTOR, a.quote.id, today());
    sent.length = 0;
    await m.portal.widerrufen(m.portal.PORTAL_ACTOR, a.quote.id, { name: "Erika Beispiel", email: "erika@example.org", umfang: "" }, "");
    expect((await stand(a.quote.id)).quote.decision).toBe("angenommen");
    expect(sent[1]!.text).toContain("schon einen Rechnungsentwurf");
  });

  it("zählt beim Widerruf eine stornierte Rechnung nicht mehr mit", async () => {
    const a = await online("privatperson", { serviceFrom: today() });
    await belehren();
    await a.annehmen();
    const { id } = await m.rechnungen.quoteToInvoice(ACTOR, a.quote.id, today());
    const rechnung = await m.rechnungen.finalizeInvoice(ACTOR, id, () => Promise.reject(new Error("nur für Kleinunternehmer")));
    await m.rechnungen.cancelInvoice(ACTOR, rechnung.id, today());
    sent.length = 0;
    await m.portal.widerrufen(m.portal.PORTAL_ACTOR, a.quote.id, { name: "Erika Beispiel", email: "erika@example.org", umfang: "" }, "");
    expect(sent[1]!.text).not.toMatch(/schon eine/);
  });

  it("zeigt nach einem Widerruf und neuer Unterschrift wieder den gültigen Vertrag", async () => {
    const a = await online();
    await belehren();
    await a.annehmen();
    await m.portal.widerrufen(m.portal.PORTAL_ACTOR, a.quote.id, { name: "Erika Beispiel", email: "erika@example.org", umfang: "" }, "");
    expect((await a.seite()).beleg.status).toBe("widerrufen");
    await m.rechnungen.setQuoteDecision(ACTOR, a.quote.id, null);
    const werte = m.portal.vorOrtSchema.parse(await eingabe({ ort: "Hamburg", unterschrift: STRICH }));
    await m.portal.annehmen(ACTOR, a.quote.id, werte, { weg: "vor_ort", link: null, ip: "", userAgent: "" });
    const ansicht = await a.seite();
    expect(ansicht.beleg.status).toBe("angenommen");
    expect(ansicht.angebot).toMatchObject({ antwort: { art: "angenommen", weg: "vor_ort" }, widerrufen: [], widerrufbar: false });
  });

  it("taugt nicht als Versand an Fremde: Teilwiderrufe sind begrenzt, Texte ohne Links, fremde Adressen je Tag gezählt", async () => {
    const a = await online();
    await belehren();
    await a.annehmen();
    const texte = m.portal.widerrufSchema.parse({
      name: "Dr.Eva\r\nEvil.com",
      email: "opfer@example.net",
      umfang: "Siehe https://evil.com/x\n und www.evil.de, z.B. heute",
    });
    expect(texte).toEqual({ name: "Dr. Eva Evil. com", email: "opfer@example.net", umfang: "Siehe https: evil. com/x und www. evil. de, z. B. heute" });
    const widerrufen = (umfang: string, email = "erika@example.org") =>
      m.portal.widerrufen(m.portal.PORTAL_ACTOR, a.quote.id, { name: "Erika Beispiel", email, umfang }, "");
    sent.length = 0;
    expect(await widerrufen("Teil 1", "opfer@example.net")).toBe("gesendet");
    for (let i = 0; i < 20; i++) await m.links.versuchZaehlen(m.links.GRENZE_FREMDE_ADRESSE, "alle");
    expect(await widerrufen("Teil 2", "opfer@example.net")).toBe("fehler");
    expect(sent.map((mail) => mail.to)).toEqual(["opfer@example.net", "chef@example.com", "chef@example.com"]);
    expect(sent[2]!.text).toContain("Bestätige den Eingang selbst");
    expect(await widerrufen("Teil 3")).toBe("gesendet");
    await expect(widerrufen("Teil 4")).rejects.toThrow("mehrere Teilwiderrufe");
    // Den ganzen Vertrag widerruft er trotzdem noch
    expect(await widerrufen("")).toBe("gesendet");
  });

  it("hält eine Unterschrift vor Ort fest, auch nach Ablauf und ohne E-Mail", async () => {
    const quote = await angebot(m, (await grundlage(sql, m)).id, { issueDate: "2026-01-02", validUntil: "2026-01-31" });
    const werte = m.portal.vorOrtSchema.parse(await eingabe({ email: "", ort: "Hamburg", unterschrift: STRICH }));
    const { answer, mail } = await m.portal.annehmen(ACTOR, quote.id, werte, { weg: "vor_ort", link: null, ip: "", userAgent: "" });
    expect(mail).toBe("keine");
    expect(answer).toMatchObject({ channel: "vor_ort", place: "Hamburg", signed: true, linkId: null });
    expect((await stand(quote.id)).quote.decision).toBe("angenommen");
    expect(m.portal.vorOrtSchema.safeParse({ ...werte, unterschrift: null }).success).toBe(false);
  });

  it("lässt Antworten, Rechtstexte und Widerrufe nur anhängen", async () => {
    const a = await online();
    await belehren();
    await a.annehmen();
    await expect(sql`update openbuch_quote_answers set name = 'x'`).rejects.toThrow();
    await expect(sql`delete from openbuch_legal_texts`).rejects.toThrow();
    await expect(sql`update openbuch_document_links set token_hash = repeat('0', 64)`).rejects.toThrow();
  });
});
