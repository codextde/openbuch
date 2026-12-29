import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { raeumen, testApi, testFirma, type TestApi } from "./test-zugang.ts";

/** Nachschlagen, Ansprechpartner, Notizen, Archivieren, Filter und die Liste über alle Dokumente über die REST-API */
describe.skipIf(!testDatabaseUrl)("REST-API: Stammdaten und Listen (Postgres)", () => {
  let t: TestApi;

  beforeAll(async () => {
    t = await testApi();
  }, 180_000);
  afterAll(async () => {
    await t?.sql.end();
  });
  beforeEach(async () => {
    await raeumen(t.sql);
    await testFirma(t.sql);
  }, 120_000);

  const kontakt = async (token: string, name: string, extra: Record<string, unknown> = {}) =>
    (await t.call(token, "POST", "/kontakte", { name, strasse: "Weg 1", plz: "10115", ort: "Berlin", ...extra })).json as { id: string };
  const namen = (json: { data: { name: string }[] }) => json.data.map((d) => d.name);

  it("nennt Firma und Steuerstatus ohne Steuernummer und Bankdaten und nur mit dem Recht dazu", async () => {
    const firma = await t.call(await t.token(["stammdaten:lesen"]), "GET", "/firma");
    expect(firma.json).toMatchObject({ name: "Testfirma", land: "DE", versteuerung: "soll", kleinunternehmer: false, kontenrahmen: "SKR03" });
    expect(firma.json.areas).toContainEqual({ id: "kasse", active: true });
    expect(JSON.stringify(firma.json)).not.toMatch(/198\/113|DE8937/);
    const nurKontakte = await t.token(["kontakte:lesen"]);
    for (const path of ["/firma", "/markenprofile", "/zahlungsbedingungen"]) expect((await t.call(nurKontakte, "GET", path)).status, path).toBe(403);
    for (const path of ["/token", "/laender", "/kategorien", "/steuersaetze", "/einheiten"])
      expect((await t.call(nurKontakte, "GET", path)).status, path).toBe(200);
    // Der Zugang für das Adressbuch und den KI-Assistenten liest die REST-API nicht, auch nicht zum Nachschlagen
    for (const recht of ["adressbuch:lesen", "haben:lesen"] as const) expect((await t.call(await t.token([recht]), "GET", "/laender")).status, recht).toBe(403);
  });

  it("schlägt Token, Länder, Kategorien, Sätze, Einheiten und Vorgaben nach", async () => {
    const token = await t.token(["stammdaten:schreiben"]);
    expect((await t.call(token, "GET", "/token")).json).toMatchObject({ name: "Testzugang", scopes: ["stammdaten:schreiben"], source: null });
    const { data: laender } = (await t.call(token, "GET", "/laender")).json;
    expect(laender).toContainEqual({ code: "AT", name: "Österreich", nameEn: "Austria", region: "eu" });
    expect(laender).toContainEqual({ code: "CH", name: "Schweiz", nameEn: "Switzerland", region: "drittland" });
    const { data: kategorien } = (await t.call(token, "GET", "/kategorien")).json;
    expect(kategorien).toContainEqual(expect.objectContaining({ key: "miete", kind: "ausgabe", account: "4210", recurring: true }));
    expect(kategorien).toContainEqual(expect.objectContaining({ key: "erloese19", kind: "einnahme", account: "8400" }));
    const { data: saetze } = (await t.call(token, "GET", "/steuersaetze?date=2020-08-01")).json;
    expect(saetze.map((s: { rate: number }) => s.rate)).toEqual([1600, 500, 0]);
    expect((await t.call(token, "POST", "/einheiten", { label: "Kilogramm", code: "kgm" })).status).toBe(201);
    expect((await t.call(token, "POST", "/einheiten", { label: "Kilogramm" })).status).toBe(409);
    expect((await t.call(token, "POST", "/einheiten", { label: "Kiste", code: "QQQ" })).status).toBe(422);
    expect((await t.call(token, "POST", "/einheiten", { label: "Std." })).status).toBe(422);
    expect((await t.call(token, "GET", "/zahlungsbedingungen")).json.data).toEqual([expect.objectContaining({ id: null, default: true })]);
    expect((await t.call(token, "GET", "/markenprofile")).status).toBe(200);
  });

  it("führt Ansprechpartner am Kontakt: anlegen, ändern, deaktivieren, löschen, nur am eigenen Kontakt", async () => {
    const token = await t.token(["kontakte:schreiben"]);
    const { id } = await kontakt(token, "Firma Alpha");
    const anderer = await kontakt(token, "Firma Beta");
    const pfad = `/kontakte/${id}/ansprechpartner`;
    const eva = (await t.call(token, "POST", pfad, { name: "Eva Muster", email: "eva@example.test", isDefault: true })).json;
    expect(eva).toMatchObject({ name: "Eva Muster", isDefault: true, active: true });
    expect((await t.call(token, "PATCH", `${pfad}/${eva.id}`, { funktion: "Einkauf" })).json).toMatchObject({
      name: "Eva Muster",
      funktion: "Einkauf",
      isDefault: true,
    });
    expect((await t.call(token, "PATCH", `/kontakte/${anderer.id}/ansprechpartner/${eva.id}`, { funktion: "x" })).status).toBe(404);
    expect((await t.call(token, "PATCH", `${pfad}/${eva.id}`, { active: false })).json).toMatchObject({ active: false, isDefault: false });
    expect((await t.call(token, "PATCH", `${pfad}/${eva.id}`, { active: true, isDefault: true })).json).toMatchObject({ active: true, isDefault: true });
    expect((await t.call(token, "DELETE", `${pfad}/${eva.id}`)).status).toBe(204);
    expect((await t.call(token, "GET", pfad)).json.data).toEqual([]);
  });

  it("gibt interne Notizen nur mit eigenem Recht heraus", async () => {
    const { id } = await kontakt(await t.token(["kontakte:schreiben"]), "Firma Alpha");
    const pfad = `/kontakte/${id}/notizen`;
    expect((await t.call(await t.token(["kontakte:schreiben"]), "GET", pfad)).status).toBe(403);
    const token = await t.token(["kontakte:notizen"]);
    const notiz = (await t.call(token, "POST", pfad, { text: "Zahlt spät" })).json;
    expect((await t.call(token, "PATCH", `${pfad}/${notiz.id}`, { text: "Zahlt pünktlich" })).json.text).toBe("Zahlt pünktlich");
    expect((await t.call(token, "GET", pfad)).json.data).toHaveLength(1);
    expect((await t.call(token, "DELETE", `${pfad}/${notiz.id}`)).status).toBe(204);
    // Das Notizrecht liest den Kontakt selbst nicht
    expect((await t.call(token, "GET", `/kontakte/${id}`)).status).toBe(403);
  });

  it("archiviert Kontakte und Artikel, filtert nach Nummer und Änderung und sortiert", async () => {
    const token = await t.token(["kontakte:schreiben", "artikel:schreiben"]);
    const alpha = await kontakt(token, "Alpha", { kundennummer: "K-10" });
    await kontakt(token, "Beta", { kundennummer: "K-9" });
    expect(namen((await t.call(token, "GET", "/kontakte?sort=-name")).json)).toEqual(["Beta", "Alpha"]);
    expect(namen((await t.call(token, "GET", "/kontakte?sort=number")).json)).toEqual(["Beta", "Alpha"]);
    expect(namen((await t.call(token, "GET", "/kontakte?number=k-10")).json)).toEqual(["Alpha"]);
    const jetzt = encodeURIComponent(new Date(Date.now() + 1).toISOString());
    expect((await t.call(token, "GET", `/kontakte?updatedSince=${jetzt}`)).json.total).toBe(0);
    expect((await t.call(token, "PATCH", `/kontakte/${alpha.id}`, { archived: true })).json).toMatchObject({ archived: true, ort: "Berlin" });
    expect(namen((await t.call(token, "GET", "/kontakte")).json)).toEqual(["Beta"]);
    expect(namen((await t.call(token, "GET", `/kontakte?archived=true&updatedSince=${jetzt}`)).json)).toEqual(["Alpha"]);
    expect((await t.call(token, "PATCH", `/kontakte/${alpha.id}`, { archived: false, ort: "Bonn" })).json).toMatchObject({ archived: false, ort: "Bonn" });

    const artikel = { number: "A-2", description: "Becher", unit: "Stk.", unitPrice: 900, taxRate: 1900 };
    const a = (await t.call(token, "POST", "/artikel", artikel)).json;
    await t.call(token, "POST", "/artikel", { ...artikel, number: "A-10", description: "Ablage" });
    expect((await t.call(token, "GET", "/artikel?sort=-number")).json.data.map((x: { number: string }) => x.number)).toEqual(["A-10", "A-2"]);
    expect((await t.call(token, "PATCH", `/artikel/${a.id}`, { archived: true, unitPrice: 950 })).json).toMatchObject({ archived: true, unitPrice: 950 });
    expect((await t.call(token, "GET", "/artikel?number=a-2")).json.total).toBe(0);
  });

  it("listet alle Dokumente mit Filtern, zeigt je Token nur, was es lesen darf, und kennt Zahlungen als Änderung", async () => {
    const token = await t.token(
      [
        "kontakte:schreiben",
        "rechnungen:entwuerfe",
        "angebote:entwuerfe",
        "auftragsbestaetigungen:anlegen",
        "lieferscheine:entwuerfe",
        "belege:anlegen",
        "rechnungen:festschreiben",
      ],
      "*",
      {
        finalizeUnpaid: true,
      },
    );
    const { id: contactId } = await kontakt(token, "Alpha");
    const lines = [{ description: "Becher", quantity: 1_000, unit: "Stk.", unitPrice: 1_000, taxRate: 1900 }];
    const rechnung = (await t.call(token, "POST", "/rechnungen", { contactId, issueDate: "2026-01-05", serviceFrom: "2026-01-05", lines })).json;
    const fest = await t.call(token, "POST", `/rechnungen/${rechnung.id}/festschreiben`, {});
    expect(fest.status, JSON.stringify(fest.json)).toBe(200);
    await t.call(token, "POST", "/angebote", { contactId, issueDate: "2026-02-01", lines });
    await t.call(token, "POST", "/auftragsbestaetigungen", { contactId, issueDate: "2026-03-01", lines, externalSource: "shop", externalId: "1" });
    await t.call(token, "POST", "/lieferscheine", { contactId, issueDate: "2026-04-01", lines: [{ description: "Becher", quantity: 1_000, unit: "Stk." }] });
    const beleg = {
      documentDate: "2026-05-01",
      supplierName: "Markt Beta",
      purpose: "Büromaterial",
      reason: "Quittung verloren",
      gross: 1_190,
      category: "buero",
      payment: "privat",
    };
    expect((await t.call(token, "POST", "/belege/eigenbeleg", beleg)).status).toBe(201);

    const alle = (await t.call(token, "GET", "/dokumente")).json;
    expect(alle.data.map((d: { type: string }) => d.type)).toEqual(["beleg", "lieferschein", "auftragsbestaetigung", "angebot", "rechnung"]);
    expect(alle.data[4]).toMatchObject({
      number: fest.json.number,
      listStatus: "ueberfaellig",
      overdue: true,
      open: 1_190,
      apiUrl: expect.stringContaining(`/api/v1/rechnungen/${rechnung.id}`),
    });
    const typen = async (query: string, wer = token) => (await t.call(wer, "GET", `/dokumente?${query}`)).json.data.map((d: { type: string }) => d.type);
    expect(await typen("overdue=true")).toEqual(["rechnung"]);
    expect(await typen("dateFrom=2026-02-01&dateTo=2026-03-31&sort=date")).toEqual(["angebot", "auftragsbestaetigung"]);
    expect(await typen("type=beleg,angebot&state=draft")).toEqual(["beleg", "angebot"]);
    const nurAngebote = await t.token(["angebote:lesen"]);
    expect(await typen("", nurAngebote)).toEqual(["angebot"]);
    expect((await t.call(nurAngebote, "GET", "/dokumente?type=rechnung")).status).toBe(403);
    expect((await t.call(await t.token(["artikel:lesen"]), "GET", "/dokumente")).status).toBe(403);
    expect((await t.call(token, "GET", "/dokumente?type=quatsch")).status).toBe(400);

    expect((await t.call(token, "GET", `/rechnungen?number=${fest.json.number.toLowerCase()}`)).json.total).toBe(1);
    expect((await t.call(token, "GET", "/rechnungen?overdue=false")).json.total).toBe(0);
    const danach = encodeURIComponent(new Date(Date.now() + 1).toISOString());
    expect((await t.call(token, "GET", `/rechnungen?updatedSince=${danach}`)).json.total).toBe(0);
    await t.sql`insert into write_offs (kind, invoice_id, date, amount) values ('forderungsausfall', ${rechnung.id}, '2026-06-01', 100)`;
    expect((await t.call(token, "GET", `/rechnungen?updatedSince=${danach}`)).json.total).toBe(1);
    for (const liste of ["auftragsbestaetigungen", "lieferscheine", "belege", "angebote"]) {
      expect((await t.call(token, "GET", `/${liste}?dateFrom=2026-01-01&sort=-updatedAt`)).json.total, liste).toBe(1);
      expect((await t.call(token, "GET", `/${liste}?dateFrom=2027-01-01`)).json.total, liste).toBe(0);
    }
  });
});
