import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { raeumen, type TestApi, testApi, testFirma } from "./test-zugang.ts";

const PDF = "%PDF-1.7\n";

describe.skipIf(!testDatabaseUrl)("Unterlagen am Kontakt über die API (Postgres)", { timeout: 60_000 }, () => {
  let t: TestApi;

  beforeAll(async () => {
    t = await testApi();
  }, 120_000);
  beforeEach(async () => {
    await raeumen(t.sql);
    await testFirma(t.sql);
  });
  afterAll(async () => {
    await t?.sql.end();
  });

  async function hochladen(token: string, path: string, felder: Record<string, string>, datei: { inhalt: string; name: string } | null) {
    const { handleApiRequest } = await import("../index.ts");
    const form = new FormData();
    for (const [name, wert] of Object.entries(felder)) form.set(name, wert);
    if (datei) form.set("datei", new File([datei.inhalt], datei.name));
    const anfrage = new Request(`http://localhost:3000/api/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    const antwort = await handleApiRequest(anfrage);
    return { status: antwort.status, json: await antwort.json() };
  }

  async function kontakte() {
    const token = await t.token(["kontakte:schreiben"]);
    const anlegen = async (name: string, kundennummer: string) =>
      (await t.call(token, "POST", "/kontakte", { name, kundennummer, strasse: "Hafenweg 1", plz: "28195", ort: "Bremen", land: "DE" })).json.id as string;
    return { nord: await anlegen("Nordlicht GmbH", "K-10"), nordsee: await anlegen("Nordsee Handel", "K-11"), token };
  }

  it("legt ab, listet auf und gibt die Datei zurück; jedes Recht nur seinen Teil", async () => {
    const { nord, nordsee, token: schreiben } = await kontakte();
    const pfad = `/kontakte/${nord}/unterlagen`;
    const [ablegen, lesen] = [await t.token(["kontakte:ablegen"]), await t.token(["kontakte:unterlagen"])];
    const vertrag = { inhalt: `${PDF}Vertrag`, name: "Wartungsvertrag 2026.pdf" };
    expect((await hochladen(schreiben, pfad, {}, vertrag)).status).toBe(403);
    expect((await hochladen(lesen, pfad, {}, vertrag)).status).toBe(403);
    expect((await t.call(ablegen, "GET", pfad)).status).toBe(403);
    expect((await t.call(ablegen, "GET", "/kontakte")).status).toBe(403);

    const neu = await hochladen(ablegen, pfad, { date: "2026-03-01" }, vertrag);
    expect(neu.status, JSON.stringify(neu.json)).toBe(201);
    expect(neu.json).toMatchObject({
      label: "Wartungsvertrag 2026",
      date: "2026-03-01",
      filename: vertrag.name,
      contactId: nord,
      contactName: "Nordlicht GmbH",
    });
    expect(await hochladen(ablegen, pfad, { label: "Noch einmal" }, vertrag)).toEqual({ status: 200, json: neu.json });

    const { contactId: _contact, contactName: _name, ...unterlage } = neu.json;
    expect((await t.call(lesen, "GET", pfad)).json.data).toEqual([unterlage]);
    const datei = await t.call(lesen, "GET", `${pfad}/${unterlage.id}/datei`);
    expect([datei.status, datei.headers.get("content-type"), datei.json]).toEqual([200, "application/pdf", vertrag.inhalt]);
    expect((await t.call(lesen, "GET", `/kontakte/${nordsee}/unterlagen/${unterlage.id}/datei`)).status).toBe(404);
  });

  it("nimmt nur an, was die Seite des Kontakts annimmt", async () => {
    const { nord } = await kontakte();
    const token = await t.token(["kontakte:ablegen"]);
    const pfad = `/kontakte/${nord}/unterlagen`;
    expect((await hochladen(token, pfad, {}, { inhalt: "MZ kein Dokument", name: "programm.exe" })).status).toBe(422);
    expect((await hochladen(token, pfad, {}, null)).json.error.message).toContain("datei");
    expect((await hochladen(token, pfad, { date: "2026-02-30" }, { inhalt: PDF, name: "a.pdf" })).status).toBe(400);
    expect((await hochladen(token, `/kontakte/${crypto.randomUUID()}/unterlagen`, {}, { inhalt: PDF, name: "a.pdf" })).status).toBe(404);
  });

  it("findet den Kontakt nach Nummer, ganzem Namen oder eindeutigem Teil und nennt sonst keine Namen", async () => {
    const { nord, nordsee, token: schreiben } = await kontakte();
    const token = await t.token(["kontakte:ablegen"]);
    // let: jede Datei einmalig
    let nummer = 0;
    const an = (kontakt: string) => hochladen(token, "/kontakte/unterlagen", { kontakt }, { inhalt: `${PDF}${++nummer}`, name: `scan${nummer}.pdf` });
    expect((await an("k-10")).json).toMatchObject({ contactId: nord });
    expect((await an("nordsee handel")).json).toMatchObject({ contactId: nordsee });
    expect((await an("licht")).json).toMatchObject({ contactId: nord, contactName: "Nordlicht GmbH" });
    const mehrere = await an("Nord");
    expect(mehrere.status).toBe(409);
    expect(JSON.stringify(mehrere.json)).not.toContain("Nordlicht");
    expect((await an("Südwind")).status).toBe(404);
    await t.call(schreiben, "PATCH", `/kontakte/${nordsee}`, { archived: true });
    expect((await an("Nord")).json).toMatchObject({ contactId: nord });
  });
});
