import { createHash, randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { alsBits, packen, schreibePdf } from "../../../../openbuch/scanner/pdf.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { pdfDienst, schliesseBelegseiten } from "../pdf-dienst.ts";
import { textPdf } from "../test-text-pdf.ts";

/* Annahme eines Scans (routes/api/belege/scan.ts): nie zweimal, nie beschädigt, nie für einen anderen Zugang */

const sessionUser = vi.hoisted(() => vi.fn());
vi.mock("../../../rollen.ts", async (original) => ({ ...(await original<object>()), sessionUser }));

const PERSON = "test-user";
const pdf = (text: string) => textPdf([text]);
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Ein Schwarz-Weiß-Blatt wie vom Scanner, oben links ein schwarzes Quadrat */
async function bitmap(breite: number, hoehe: number) {
  const schwarz = new Uint8Array(breite * hoehe);
  for (let y = 0; y < 400; y++) schwarz.fill(1, y * breite, y * breite + 400);
  return { art: "bitmap" as const, breite, hoehe, bytes: await packen(alsBits(schwarz, { breite, hoehe })) };
}

describe("PDF des Scanners im PDF-Leser der App", () => {
  afterAll(() => schliesseBelegseiten());

  it("hat alle Seiten in ihrer Größe und zeigt ihr Bild", async () => {
    const datei = schreibePdf([await bitmap(1654, 2339), await bitmap(600, 2000)], new Date("2026-05-04T10:00:00Z"));
    const seiten = pdfDienst().fuerNutzer(PERSON);
    const laden = async () => Buffer.from(datei);
    const angaben = await seiten.angaben(sha(datei), laden);
    expect(angaben).toMatchObject({ ok: true, seiten: 2 });
    if (!angaben.ok) return;
    expect(angaben.groessen[0]!.hoehe / angaben.groessen[0]!.breite).toBeCloseTo(297 / 210, 2);
    expect(angaben.groessen[1]!.hoehe / angaben.groessen[1]!.breite).toBeCloseTo(2000 / 600, 2);
    expect(await seiten.bild(sha(datei), laden, 2, 600)).toBeTruthy();
  });
});

describe.skipIf(!testDatabaseUrl)("Scan annehmen (Postgres)", () => {
  let sql: postgres.Sql;
  let schicken: (angaben: { id?: string; bytes?: Uint8Array; konto?: string; firma?: string; sha256?: string | null; herkunft?: string }) => Promise<Response>;

  beforeAll(async () => {
    sql = await setupTestDb();
    const { Route } = await import("../../../../routes/api/belege/scan.ts");
    const { POST } = (Route.options.server as unknown as { handlers: { POST: (kontext: { request: Request }) => Promise<Response> } }).handlers;
    schicken = ({ id = randomUUID(), bytes = pdf("Tankstelle"), konto = PERSON, firma = "1", sha256 = sha(bytes), herkunft = "same-origin" }) =>
      POST({
        request: new Request("http://app:3000/api/belege/scan", {
          method: "POST",
          headers: {
            "content-type": "application/pdf",
            "sec-fetch-site": herkunft,
            "x-scan-id": id,
            "x-scan-konto": konto,
            "x-scan-firma": firma,
            "x-scan-name": encodeURIComponent("Scan 2026-05-04 12.00.pdf"),
            ...(sha256 ? { "x-scan-sha256": sha256 } : {}),
          },
          body: Uint8Array.from(bytes),
        }),
      });
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    sessionUser.mockReset().mockResolvedValue({ id: PERSON, role: "inhaber", konto: "inhaber", rechte: {} });
    await leeren(sql)`truncate openbuch_beleg_dateien, openbuch_beleg_seiten, document_cancellations, journal_lines, journal_entries, document_splits,
      document_amounts, documents, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
  });

  const anzahl = async () => (await sql`select count(*)::int as n from documents`)[0]!.n as number;

  it("legt den Beleg an und nennt ihn beim zweiten Mal, statt ihn doppelt anzulegen", async () => {
    const id = randomUUID();
    const erste = await schicken({ id });
    expect(erste.status).toBe(200);
    const { id: beleg, duplicate } = (await erste.json()) as { id: string; duplicate: boolean };
    expect(duplicate).toBe(false);
    expect((await sql`select filename, mime_type, status from documents where id = ${beleg}`)[0]).toEqual({
      filename: "Scan 2026-05-04 12.00.pdf",
      mime_type: "application/pdf",
      status: "neu",
    });
    expect(await (await schicken({ id })).json()).toEqual({ id: beleg, duplicate: true });
    expect(await anzahl()).toBe(1);
  });

  it("erkennt ihn auch, wenn seine Seiten inzwischen geändert sind und die Datei eine andere ist", async () => {
    const id = randomUUID();
    const bytes = textPdf(["Seite eins", "Seite zwei"]);
    const { id: beleg } = (await (await schicken({ id, bytes })).json()) as { id: string };
    const belege = await import("../index.ts");
    const { version } = await belege.seitenVorlage(PERSON, beleg);
    await belege.seitenSpeichern(PERSON, { id: beleg, version, gruppen: [[{ quelle: "beleg", seite: 2, drehung: 90 }]] });
    expect((await sql`select sha256 from documents where id = ${beleg}`)[0]!.sha256).not.toBe(sha(bytes));
    expect(await (await schicken({ id, bytes })).json()).toEqual({ id: beleg, duplicate: true });
    expect(await anzahl()).toBe(1);
  });

  it("legt ihn bei gleichzeitigen Anfragen aus App und Service Worker einmal an", async () => {
    const id = randomUUID();
    const antworten = await Promise.all(Array.from({ length: 5 }, () => schicken({ id })));
    const ids = await Promise.all(antworten.map(async (a) => ((await a.json()) as { id: string }).id));
    expect(new Set(ids).size).toBe(1);
    expect(await anzahl()).toBe(1);
  });

  it.each([
    ["unvollständig angekommen", { sha256: "0".repeat(64) }, 503],
    ["kein PDF", { bytes: new TextEncoder().encode("nur Text") }, 422],
    ["von einem anderen Zugang", { konto: "jemand-anderes" }, 401],
    ["aus einer anderen Firma", { firma: "2" }, 409],
    ["ohne Firma", { firma: "" }, 400],
    ["ohne Kennung", { id: "keine" }, 400],
    ["von einer fremden Seite", { herkunft: "cross-site" }, 403],
  ])("%s: nichts wird angelegt", async (_name, angaben, status) => {
    const antwort = await schicken(angaben);
    expect(antwort.status).toBe(status);
    expect(antwort.headers.get("content-type")).toContain("text/plain");
    expect(await anzahl()).toBe(0);
  });

  it("verlangt Anmeldung und das Recht, Belege zu bearbeiten", async () => {
    sessionUser.mockResolvedValue(null);
    expect((await schicken({})).status).toBe(401);
    sessionUser.mockResolvedValue({ id: PERSON, role: "steuerberatung", konto: "mitarbeiter", rechte: { belege: "lesen" } });
    expect((await schicken({})).status).toBe(403);
    sessionUser.mockResolvedValue({ id: PERSON, role: "inhaber", konto: "mitarbeiter", rechte: { belege: "bearbeiten" } });
    expect((await schicken({})).status).toBe(200);
  });
});
