import type postgres from "postgres";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { type FirmenTest, zweiteFirma } from "./test-firmen.ts";

/* Die Firma einer Anfrage kommt nur aus ihrer Adresse, und bis zum letzten Stück der Antwort gilt dieselbe */

describe.skipIf(!testDatabaseUrl)("Firma einer Anfrage (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let haupt: postgres.Sql;
  let test: FirmenTest;
  let mitFirma: typeof import("./anfrage.ts").mitFirma;
  let kontext: typeof import("./kontext.ts");
  let db: typeof import("../db/index.ts").db;

  beforeAll(async () => {
    haupt = await setupTestDb({ freshDb: true });
    test = await zweiteFirma(haupt);
    ({ mitFirma } = await import("./anfrage.ts"));
    kontext = await import("./kontext.ts");
    ({ db } = await import("../db/index.ts"));
    await test.zweite`insert into company (id, name) values (1, 'Zweite UG') on conflict (id) do update set name = excluded.name`;
  });
  afterAll(async () => {
    await test?.schliessen();
    await haupt?.end();
  });

  const basis = "https://haben.example.de";
  const anfrage = (pfad: string, init?: RequestInit) => new Request(basis + pfad, init);
  /** Die App antwortet mit dem, was sie sieht */
  const spiegel = async (request: Request) => {
    const { nr } = kontext.aktuelleFirma();
    return Response.json({ nr, pfad: new URL(request.url).pathname, anfang: kontext.firmenPfad() });
  };
  const gesehen = async (pfad: string, init?: RequestInit) => (await mitFirma(anfrage(pfad, init), spiegel)).json();

  it("nimmt sie aus dem Anfang der Adresse und reicht den Rest weiter", async () => {
    expect(await gesehen("/f/zweite/rechnungen/neu")).toEqual({ nr: 2, pfad: "/rechnungen/neu", anfang: "/f/zweite" });
    expect(await gesehen("/f/erste")).toEqual({ nr: 1, pfad: "/", anfang: "/f/erste" });
    expect(await gesehen("/.well-known/oauth-protected-resource/f/zweite/api/mcp")).toMatchObject({
      nr: 2,
      pfad: "/.well-known/oauth-protected-resource/api/mcp",
    });
    expect((await mitFirma(anfrage("/f/fremd/rechnungen"), spiegel)).status).toBe(404);
    expect((await mitFirma(anfrage("/f/zentrale/rechnungen"), spiegel)).status).toBe(404);
  });

  it("Anmeldung und „Alle Firmen“ gehören zu keiner Firma, alte Adressen mit Token zur ersten", async () => {
    for (const pfad of ["/login", "/firmen", "/api/auth/get-session", "/_serverFn/abc"]) expect(await gesehen(pfad)).toMatchObject({ nr: 0, pfad, anfang: "" });
    for (const pfad of ["/k/abc", "/api/v1/rechnungen", "/api/mcp", "/einladung/abc"]) expect(await gesehen(pfad)).toMatchObject({ nr: 1, pfad });
    const hinein = await mitFirma(anfrage("/f/zweite/firmen?x=1"), spiegel);
    expect([hinein.status, hinein.headers.get("location")]).toEqual([302, "/firmen?x=1"]);
  });

  it("leitet alte Lesezeichen in die erste Firma, die Startseite in die zuletzt geöffnete", async () => {
    const ziel = async (pfad: string, headers = {}) => (await mitFirma(anfrage(pfad, { headers }), spiegel)).headers.get("location");
    expect(await ziel("/rechnungen?status=offen")).toBe("/f/erste/rechnungen?status=offen");
    expect(await ziel("/", { cookie: "a=b; openbuch_firma=zweite" })).toBe("/f/zweite/");
    // Ein Lesezeichen bleibt bei der ersten: Ein Klick darf nicht je nach letztem Besuch woanders hinführen
    expect(await ziel("/rechnungen", { cookie: "openbuch_firma=zweite" })).toBe("/f/erste/rechnungen");
  });

  it("gibt ohne Firma keine Daten heraus, wenn eine eigene Seite fragt, und glaubt keinem fremden Referer", async () => {
    const eigene = { "sec-fetch-site": "same-origin" };
    expect((await mitFirma(anfrage("/api/export/2026", { headers: eigene }), spiegel)).status).toBe(409);
    expect(await gesehen("/api/export/2026", { headers: { ...eigene, referer: `${basis}/f/zweite/exporte` } })).toMatchObject({ nr: 2 });
    expect(await gesehen("/api/export/2026", { headers: { referer: "https://evil.example/f/zweite/exporte" } })).toMatchObject({ nr: 1 });
    expect((await mitFirma(anfrage("/rechnungen", { method: "POST" }), spiegel)).status).toBe(404);
  });

  it("hält Weiterleitungen in der Firma und fremde Ziele, wie sie sind", async () => {
    const ziel = async (location: string) => {
      const antwort = await mitFirma(anfrage("/f/zweite/x"), () => new Response(null, { status: 302, headers: { location } }));
      return antwort.headers.get("location");
    };
    expect(await ziel("/belege/1?a=b")).toBe("/f/zweite/belege/1?a=b");
    expect(await ziel("https://bank.example/anmelden")).toBe("https://bank.example/anmelden");
    expect(await ziel("/firmen")).toBe("/firmen");
    expect(await ziel("/f/erste/")).toBe("/f/erste/");
  });

  it("liest auch einen Inhalt, der erst beim Abholen entsteht, aus der Datenbank der Firma", async () => {
    const name = async () => (await db.execute<{ name: string }>(sql`select name from company where id = 1`))[0]!.name;
    const spaet = async () =>
      new Response(
        new ReadableStream({
          async pull(stelle) {
            stelle.enqueue(new TextEncoder().encode(await name()));
            stelle.close();
          },
        }),
      );
    const antworten = await Promise.all(["erste", "zweite", "erste", "zweite"].map((kennung) => mitFirma(anfrage(`/f/${kennung}/x`), spaet)));
    expect(await Promise.all(antworten.map((antwort) => antwort.text()))).toEqual(["Erste GmbH", "Zweite UG", "Erste GmbH", "Zweite UG"]);
  });

  it("reicht mit nur einer Firma jede Anfrage unverändert weiter", async () => {
    const weiter = vi.fn(spiegel);
    const { setzeFirmen, alleFirmen } = kontext;
    const firmen = alleFirmen();
    setzeFirmen(null);
    try {
      const request = anfrage("/rechnungen");
      expect(await (await mitFirma(request, weiter)).json()).toEqual({ nr: 1, pfad: "/rechnungen", anfang: "" });
      expect(weiter).toHaveBeenCalledWith(request);
    } finally {
      setzeFirmen(firmen);
    }
  });
});
