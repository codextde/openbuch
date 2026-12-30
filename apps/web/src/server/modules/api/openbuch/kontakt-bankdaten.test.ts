import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WIRKT_SOFORT } from "../../../../lib/token-gueltigkeit.ts";
import { TOKEN_SCOPE_LABELS } from "../../../../lib/token-rechte.ts";
import { testDatabaseUrl } from "../../../test-db.ts";
import { raeumen, testApi, testFirma, type TestApi } from "./test-zugang.ts";

const ALT = "DE89370400440532013000";
const NEU = "DE02120300000000202051";

it("nennt auf der Zustimmungsseite, was die Rechte an Geld und Steuer bewirken", () => {
  expect(WIRKT_SOFORT).toContain("kontakte:bankdaten");
  expect(TOKEN_SCOPE_LABELS["kontakte:bankdaten"]).toMatch(/Bankverbindung/);
  expect(TOKEN_SCOPE_LABELS["belege:stornieren"]).toMatch(/Zuordnungen im Bankabgleich/);
});

/** Bankverbindung und Steuernummer eines Kontakts brauchen ein eigenes Recht, denn an die IBAN überweist OpenBuch */
describe.skipIf(!testDatabaseUrl)("REST-API: Bankdaten der Kontakte (Postgres)", () => {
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

  const adresse = { strasse: "Weg 1", plz: "10115", ort: "Berlin", isSupplier: true };

  it("zeigt und ändert sie nur mit kontakte:bankdaten; eine neue IBAN steht im Verlauf, den die Zahlungsliste prüft", async () => {
    const mit = await t.token(["kontakte:schreiben", "kontakte:bankdaten"]);
    const ohne = await t.token(["kontakte:schreiben"]);
    const angelegt = await t.call(mit, "POST", "/kontakte", { name: "Ton GmbH", ...adresse, iban: ALT, steuernummer: "198/113/10010" });
    expect(angelegt.json, JSON.stringify(angelegt.json)).toMatchObject({ iban: ALT, steuernummer: "198/113/10010" });
    const pfad = `/kontakte/${angelegt.json.id}`;
    for (const antwort of [(await t.call(ohne, "GET", pfad)).json, (await t.call(ohne, "GET", "/kontakte")).json.data[0]]) {
      expect(antwort).toMatchObject({ name: "Ton GmbH", iban: null, bankverbindungen: null, steuernummer: null });
      expect(JSON.stringify(antwort)).not.toMatch(/DE8937|198\/113/);
    }
    for (const body of [{ iban: NEU }, { iban: "" }, { bankverbindungen: [] }, { steuernummer: "1" }]) {
      const antwort = await t.call(ohne, "PATCH", pfad, body);
      expect([JSON.stringify(body), antwort.status, antwort.json.error?.message]).toEqual([
        JSON.stringify(body),
        403,
        expect.stringContaining("kontakte:bankdaten"),
      ]);
    }
    expect((await t.call(ohne, "POST", "/kontakte", { name: "Neu", ...adresse, iban: NEU })).status).toBe(403);
    // Eine leere Angabe beim Anlegen ändert nichts und bleibt erlaubt
    expect((await t.call(ohne, "POST", "/kontakte", { name: "Neu", ...adresse, iban: "" })).status).toBe(201);
    // Andere Felder ändern, ohne dass die verdeckten verloren gehen
    expect((await t.call(ohne, "PATCH", pfad, { ort: "Bonn" })).json).toMatchObject({ ort: "Bonn", iban: null });
    expect((await t.call(mit, "GET", pfad)).json).toMatchObject({ ort: "Bonn", iban: ALT, steuernummer: "198/113/10010" });

    expect((await t.call(mit, "PATCH", pfad, { iban: NEU })).json).toMatchObject({ iban: NEU });
    const verlauf = await t.sql`select version, data ->> 'iban' as iban from contact_versions where contact_id = ${angelegt.json.id} order by version`;
    expect(verlauf.map(({ iban }) => iban)).toEqual([ALT, ALT, NEU]);
    // Die Überweisungsliste warnt damit wie nach einer Änderung in der App
    const { juengsteIbanWechsel } = await import("../../zahlungen/iban-wechsel.ts");
    const ziele = [ALT, NEU].map((iban) => ({ contactId: angelegt.json.id as string, iban }));
    expect([...(await juengsteIbanWechsel(ziele)).keys()]).toEqual([`${angelegt.json.id} ${NEU}`]);
  }, 60_000);

  it("archiviert mit einer einzigen neuen Version", async () => {
    const token = await t.token(["kontakte:schreiben"]);
    const { id } = (await t.call(token, "POST", "/kontakte", { name: "Ton GmbH", ...adresse })).json;
    const versionen = async () => (await t.sql`select version from contact_versions where contact_id = ${id}`).length;
    const vorher = await versionen();
    expect((await t.call(token, "PATCH", `/kontakte/${id}`, { archived: true })).json).toMatchObject({ archived: true });
    expect(await versionen()).toBe(vorher + 1);
  });

  it("lässt nach einer abgelehnten Anfrage keine Einheit zurück", async () => {
    const token = await t.token(["artikel:schreiben", "rechnungen:entwuerfe", "stammdaten:schreiben"]);
    const einheiten = async () => (await t.sql`select label from units`).map(({ label }) => label);
    const artikel = { number: "P-1", description: "Palettenplatz", unit: "Palette", unitPrice: 900, taxRate: 1900, createUnits: true };
    expect((await t.call(token, "POST", "/artikel", { ...artikel, requiredFields: ["Nummer"], number: "" })).status).toBeGreaterThanOrEqual(400);
    const zeile = { description: "Lagerplatz", quantity: 1_000, unit: "Palette", unitPrice: 900, taxRate: 1900 };
    const unbekannt = await t.call(token, "POST", "/rechnungen", { contactId: crypto.randomUUID(), lines: [zeile], createUnits: true });
    expect(unbekannt.status).toBe(422);
    expect(await einheiten()).toEqual([]);
    expect((await t.call(token, "POST", "/artikel", artikel)).status).toBe(201);
    expect(await einheiten()).toEqual(["Palette"]);
  });
});
