import { readFile } from "node:fs/promises";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

interface Knoten {
  name: string;
  type: string;
  parameters: Record<string, unknown>;
}
interface Ablauf {
  nodes: Knoten[];
  connections: Record<string, { main: { node: string }[][] }>;
}
type Feld = { parameterType: string; name: string; value?: string; inputDataFieldName?: string };

/*
 * Der Ablauf für n8n aus docs/belegordner.md (Lieferantenportale). n8n selbst läuft hier nicht: Der Test baut die Anfrage so, wie sein
 * Knoten „HTTP Request“ sie aus den Einstellungen baut, und schickt sie an die REST-API.
 */
const ablauf = JSON.parse(await readFile(new URL("../../../../../../deploy/n8n/rechnungen-vom-lieferanten.json", import.meta.url), "utf8")) as Ablauf;
const knoten = (name: string) => ablauf.nodes.find((n) => n.name === name)!;
const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF";
const rechnung = (nr: number) => ({ nummer: `R-${nr}`, datei: `https://lieferant.example/R-${nr}.pdf` });

/** Ausdruck „={{ … }}“ von n8n mit den Angaben einer Rechnung */
const ausdruck = (wert: string, json: object): string =>
  wert.startsWith("={{")
    ? String(new Function("$json", "$", `return (${wert.slice(3, -2)})`)(json, (name: string) => ({ item: { json }, params: knoten(name).parameters })))
    : wert;

describe("Ablauf für n8n", () => {
  it("führt vom Zeitplan bis zur Prüfung, ohne Zugangsdaten in der Datei", () => {
    const folge = ["Jeden Morgen"];
    for (const name of folge) folge.push(...(ablauf.connections[name]?.main ?? []).flat().map((ziel) => ziel.node));
    expect([...new Set(folge)]).toEqual([
      ...["Jeden Morgen", "Rechnungen auflisten", "Je Rechnung", "Liegt sie beim Lieferanten?", "Datei laden", "Datei ohne Zugang laden"],
      ...["An OpenBuch", "Ergebnis prüfen"],
    ]);
    expect(folge.every((name) => knoten(name))).toBe(true);
    expect(ausdruck(knoten("Datei laden").parameters.url as string, rechnung(1))).toBe("https://lieferant.example/R-1.pdf");
    expect(JSON.stringify(ablauf)).not.toMatch(/"credentials"|hb_/);
  });

  it("schickt den Zugang des Lieferanten nur an seinen eigenen Server", () => {
    const { conditions } = knoten("Liegt sie beim Lieferanten?").parameters.conditions as { conditions: { leftValue: string }[] };
    const mitZugang = (datei: unknown) => ausdruck(conditions[0]!.leftValue, { datei }) === "true";
    expect(["https://lieferant.example/R-1.pdf", "https://LIEFERANT.example/api/R-1.pdf?x=1"].map(mitZugang)).toEqual([true, true]);
    const fremde = [
      ...["https://speicher.example/R-1.pdf", "https://lieferant.example.boese.example/R-1.pdf", "https://lieferant.example@boese.example/R-1.pdf"],
      ...[
        "https://lieferant.example:8443/R-1.pdf",
        "http://lieferant.example/R-1.pdf",
        "https://boese.example/https://lieferant.example/",
        "/R-1.pdf",
        undefined,
      ],
    ];
    expect(fremde.map(mitZugang)).toEqual(fremde.map(() => false));
    expect(ablauf.connections["Liegt sie beim Lieferanten?"]!.main.map((zweig) => zweig.map((ziel) => ziel.node))).toEqual([
      ["Datei laden"],
      ["Datei ohne Zugang laden"],
    ]);
    expect(knoten("Datei ohne Zugang laden").parameters).not.toHaveProperty("authentication");
    // Auch eine Weiterleitung führte ihn sonst woandershin
    for (const name of ["Rechnungen auflisten", "Datei laden"])
      expect(knoten(name).parameters).toMatchObject({
        authentication: "genericCredentialType",
        options: { redirect: { redirect: { followRedirects: false } } },
      });
  });

  it("meldet, was OpenBuch nicht angenommen hat", () => {
    const pruefen = (...codes: number[]) => {
      const items = codes.map((statusCode) => ({ json: { statusCode, body: { error: { message: "Das Token gilt nicht." } } } }));
      return new Function("$input", knoten("Ergebnis prüfen").parameters.jsCode as string)({ all: () => items }) as unknown[];
    };
    expect(pruefen(200, 201, 409)).toHaveLength(3);
    expect(() => pruefen(201, 401)).toThrow("OpenBuch hat 1 Belege nicht angenommen, der erste mit HTTP 401: Das Token gilt nicht.");
  });
});

describe.skipIf(!testDatabaseUrl)("Ablauf für n8n an der REST-API (Postgres)", () => {
  let sql: postgres.Sql;
  let api: typeof import("./index.ts");
  let mcp: typeof import("../mcp/index.ts");
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    api = await import("./index.ts");
    mcp = await import("../mcp/index.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate mcp_calls, mcp_tokens, documents, "user", company cascade`;
    await sql`insert into "user"(id, name, email, role) values (${actor}, 'Testinhaber', 'inhaber@example.de', 'inhaber')`;
    await sql`insert into company (id, name, strasse, plz, ort) values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg')`;
  });

  it("legt jede Rechnung einmal ab, auch wenn der Ablauf sie jeden Tag wieder sieht", async () => {
    await mcp.setMcpEnabled(actor, true);
    const { token } = await mcp.createMcpToken({ name: "n8n", days: 30, scopes: ["belege:anlegen"] }, new Date(), actor);
    const { url, method, bodyParameters } = knoten("An OpenBuch").parameters as { url: string; method: string; bodyParameters: { parameters: Feld[] } };
    const senden = async (nr: number) => {
      const form = new FormData();
      for (const feld of bodyParameters.parameters)
        if (feld.parameterType === "formBinaryData") form.append(feld.name, new File([`${PDF}% ${nr}`], `R-${nr}.pdf`, { type: "application/pdf" }));
        else form.append(feld.name, ausdruck(feld.value!, rechnung(nr)));
      const response = await api.handleApiRequest(new Request(url, { method, headers: { authorization: `Bearer ${token}` }, body: form }));
      return response.status;
    };
    expect([await senden(1), await senden(2), await senden(1)]).toEqual([201, 201, 200]);
    expect(await sql`select external_source, external_id, note from documents order by external_id`).toEqual([
      { external_source: "lieferant", external_id: "R-1", note: "Aus dem Portal des Lieferanten" },
      { external_source: "lieferant", external_id: "R-2", note: "Aus dem Portal des Lieferanten" },
    ]);
  });
});
