import { once } from "node:events";
import type postgres from "postgres";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { type FirmenTest, ZWEITE, zweiteFirma } from "./test-firmen.ts";

/** Angemeldet ist, wen das Cookie nennt; die Anmeldung selbst prüfen andere Tests */
vi.mock("../rollen.ts", () => ({
  angemeldetePerson: async (headers: Headers) => {
    const id = /person=(\w+)/.exec(headers.get("cookie") ?? "")?.[1];
    return id ? { id, name: id, email: `${id}@example.com` } : null;
  },
}));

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
    await haupt`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.com', 'inhaber')`;
    test = await zweiteFirma(haupt);
    const { personEintragen } = await import("./zugang.ts");
    await test.zentrale`insert into "user" (id, name, email, role) values ('tom', 'Tom', 'tom@example.com', 'mitarbeiter')`;
    for (const id of ["ina", "tom"])
      await (await import("./kontext.ts")).inFirma(ZWEITE, () => personEintragen("ina", { id, name: id, email: `${id}@example.com` }, "mitarbeiter"));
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
    expect((await mitFirma(anfrage("/f/GibtEsNicht/rechnungen"), spiegel)).status).toBe(404);
  });

  it("behandelt eine erfundene Kennung wie eine Firma ohne Zugang: dieselbe App, in der Zentrale, wo sie nichts findet", async () => {
    for (const kennung of ["fremd", "zentrale"]) {
      expect(await gesehen(`/f/${kennung}/rechnungen`)).toEqual({ nr: 0, pfad: "/rechnungen", anfang: `/f/${kennung}` });
      const seite = () => new Response(null, { status: 302, headers: { location: "/login" } });
      expect((await mitFirma(anfrage(`/f/${kennung}/x`), seite)).headers.get("location")).toBe(`/f/${kennung}/login`);
    }
    // Auch die Rolle, die die Person in der Zentrale noch stehen hat, gilt dort nicht
    const { kontoInFirma } = await import("./zugang.ts");
    const sitzung = { user: { id: "ina", name: "Ina", email: "ina@example.com" }, session: { id: "s" } };
    expect(await kontext.inZentrale(() => kontoInFirma(sitzung))).toBeNull();
    // Und ohne Anmeldung steht in keiner Weiterleitung eine Kennung
    for (const pfad of ["/", "/rechnungen", "/belege/1"]) expect((await mitFirma(anfrage(pfad), spiegel)).headers.get("location")).toMatch(/^\/login/);
  });

  it("Anmeldung und „Alle Firmen“ gehören zu keiner Firma, alte Adressen mit Token zur ersten", async () => {
    for (const pfad of ["/login", "/firmen", "/hilfe/kasse.html", "/api/auth/get-session", "/_serverFn/abc"])
      expect(await gesehen(pfad)).toMatchObject({ nr: 0, pfad, anfang: "" });
    for (const pfad of ["/k/abc", "/api/v1/rechnungen", "/api/mcp", "/einladung/abc", "/oauth/autorisieren", "/hochladen", "/api/beleg-upload"])
      expect(await gesehen(pfad)).toEqual({ nr: 1, pfad, anfang: "" });
    // Server Functions einer solchen Seite laufen in derselben Firma, die der Anmeldung in keiner
    const von = (seite: string) => gesehen("/_serverFn/abc", { headers: { referer: basis + seite } });
    expect(await von("/oauth/autorisieren?client_id=1")).toMatchObject({ nr: 1, anfang: "" });
    expect(await von("/login")).toMatchObject({ nr: 0 });
    expect(await (await mitFirma(anfrage("/_serverFn/abc", { headers: { referer: "https://evil.example/oauth/x" } }), spiegel)).json()).toMatchObject({
      nr: 0,
    });
    const hinein = await mitFirma(anfrage("/f/zweite/firmen?x=1"), spiegel);
    expect([hinein.status, hinein.headers.get("location")]).toEqual([302, "/firmen?x=1"]);
  });

  it("leitet alte Lesezeichen in die erste Firma, die Startseite in die zuletzt geöffnete", async () => {
    const ziel = async (pfad: string, cookie = "", headers = {}, wer = "ina") =>
      (await mitFirma(anfrage(pfad, { headers: { cookie: `person=${wer}; ${cookie}`, ...headers } }), spiegel)).headers.get("location");
    expect(await ziel("/rechnungen?status=offen")).toBe("/f/erste/rechnungen?status=offen");
    expect(await ziel("/", "openbuch_firma=zweite")).toBe("/f/zweite/");
    // Ein Lesezeichen bleibt bei der ersten: Ein Klick darf nicht je nach letztem Besuch woanders hinführen
    expect(await ziel("/rechnungen", "openbuch_firma=zweite")).toBe("/f/erste/rechnungen");
    expect(await ziel("/rechnungen", "", { referer: `${basis}/f/zweite/kontakte` })).toBe("/f/zweite/rechnungen");
    // Ein eigener Link ohne Firma im neuen Tab: fragen statt raten. Wer in die erste nicht darf, kommt nicht dorthin
    expect(await ziel("/rechnungen", "", { "sec-fetch-site": "same-origin" })).toBe("/firmen");
    // „Zu OpenBuch“ in der Hilfe: aus der einer Firma in dieselbe, sonst in die zuletzt geöffnete
    expect(await ziel("/", "openbuch_firma=erste", { referer: `${basis}/f/zweite/hilfe/kasse.html`, "sec-fetch-site": "same-origin" })).toBe("/f/zweite/");
    expect(await ziel("/", "openbuch_firma=zweite", { referer: `${basis}/hilfe/`, "sec-fetch-site": "same-origin" })).toBe("/f/zweite/");
    expect(await ziel("/rechnungen", "", {}, "tom")).toBe("/firmen");
  });

  it("teilt nur in eine Firma, die feststeht, nie in die zuletzt geöffnete", async () => {
    const ablage = async () => new Response(null, { status: 303, headers: { location: "/belege/1" } });
    const teilen = (pfad: string, wer: string) =>
      mitFirma(
        anfrage(pfad, { method: "POST", body: "x", headers: { cookie: `person=${wer}; openbuch_firma=zweite`, referer: `${basis}/f/zweite/` } }),
        ablage,
      );
    const weiter = vi.fn(ablage);
    const offen = await mitFirma(anfrage("/api/belege/teilen", { method: "POST", headers: { cookie: "person=ina; openbuch_firma=zweite" } }), weiter);
    expect([offen.status, offen.headers.get("location"), weiter.mock.calls.length]).toEqual([303, "/firmen?hinweis=teilen", 0]);
    expect((await teilen("/api/hochladen", "ina")).status).toBe(409);
    expect((await teilen("/api/teilen", "ina")).headers.get("location")).toBe("/firmen?hinweis=teilen");
    // Mit nur einer Firma ist klar, wohin, und der Beleg öffnet auch dort
    expect((await teilen("/api/teilen", "tom")).headers.get("location")).toBe("/f/zweite/belege/1");
    expect((await teilen("/api/belege/teilen", "tom")).headers.get("location")).toBe("/f/zweite/belege/1");
    expect((await teilen("/f/erste/api/belege/teilen", "ina")).headers.get("location")).toBe("/f/erste/belege/1");
  });

  it("nimmt Scans vom Gerät in der Firma an, in der sie entstanden, auch wenn gerade eine andere offen ist", async () => {
    const aus = (seite: string) => ({ method: "POST", headers: { referer: basis + seite, "sec-fetch-site": "same-origin" }, body: "%PDF" });
    expect(await gesehen("/f/zweite/api/belege/scan", aus("/f/erste/belege"))).toMatchObject({ nr: 2 });
    // Vor der zweiten Firma aufgenommen: Die Adresse hat noch keinen Anfang
    expect(await gesehen("/api/belege/scan", aus("/f/zweite/belege"))).toMatchObject({ nr: 1 });
    expect(await gesehen("/api/belege/scan", aus("/sw.js"))).toMatchObject({ nr: 1 });
  });

  it("jede Firma ist eine eigene App; den Namen nennt das Manifest nur, wer hinein darf", async () => {
    const { manifest } = await import("../manifest.ts");
    const { inFirma, alleFirmen, ZENTRALE } = kontext;
    const [erste, zweite] = alleFirmen();
    const von = (firma: typeof ZENTRALE, name: string | null, pfad: string) => inFirma(firma, () => manifest({} as never, name), pfad).json();
    expect(await von(zweite!, "Zweite UG", "/f/zweite")).toMatchObject({
      name: "Zweite UG",
      id: "/f/zweite/",
      start_url: "/f/zweite/",
      shortcuts: [{ url: "/f/zweite/belege" }, { url: "/f/zweite/rechnungen/neu" }],
      share_target: { action: "/f/zweite/api/teilen" },
    });
    // Die App von vor der zweiten Firma wird die der ersten
    expect(await von(erste!, "Erste GmbH", "/f/erste")).toMatchObject({ id: "/", start_url: "/f/erste/" });
    const ohne = (firma: typeof ZENTRALE, kennung: string) => von(firma, null, `/f/${kennung}`).then((m) => JSON.stringify(m).replaceAll(kennung, "x"));
    expect(await ohne(erste!, "erste")).toBe(await ohne(ZENTRALE, "fremd"));
  });

  it("nennt einem KI-Assistenten die Ressource so, wie er sie gerufen hat, auch bei der ersten Firma", async () => {
    const { handleMetadata, setMcpEnabled } = await import("../modules/mcp/index.ts");
    await kontext.inFirma(kontext.alleFirmen()[0]!, () => setMcpEnabled("ina", true));
    const lesen = async (pfad: string) => (await mitFirma(anfrage(pfad), () => handleMetadata("resource", "api/mcp"))).json();
    const basisUrl = new URL((await import("../env.ts")).gesamteUmgebung().BETTER_AUTH_URL).origin;
    expect(await lesen("/.well-known/oauth-protected-resource/api/mcp")).toMatchObject({ resource: `${basisUrl}/api/mcp`, authorization_servers: [basisUrl] });
    expect(await lesen("/.well-known/oauth-protected-resource/f/erste/api/mcp")).toMatchObject({
      resource: `${basisUrl}/f/erste/api/mcp`,
      authorization_servers: [`${basisUrl}/f/erste`],
    });
  });

  it("unter dem eigenen Namen des Kundenportals gibt es keine Anmeldung, egal welcher Firma es gehört", async () => {
    const { amEigenenNamen } = await import("../portal-host.ts");
    await test.zweite`insert into openbuch_portal_settings (id, active, base_url) values (1, true, 'https://kunden.example.org')
      on conflict (id) do update set active = true, base_url = excluded.base_url`;
    for (const pfad of ["/login", "/firmen", "/f/erste/login", "/f/zweite/login"]) {
      const sicht = await mitFirma(anfrage(pfad), async () =>
        Response.json([await amEigenenNamen("kunden.example.org"), await amEigenenNamen("haben.example.de")]),
      );
      expect(await sicht.json(), pfad).toEqual([true, false]);
    }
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

  it("hält Änderungen an, solange die Zugänge in die Zentrale ziehen; danach laufen sie dort", async () => {
    const { aenderungenAnhalten, aenderungenFreigeben } = await import("./umzug.ts");
    const firmen = kontext.alleFirmen();
    kontext.setzeFirmen(null);
    const post = (weiter: (request: Request) => Promise<Response>) => mitFirma(anfrage("/api/auth/change-password", { method: "POST", body: "{}" }), weiter);
    try {
      const [begonnen, fertig] = [new AbortController(), new AbortController()];
      const laeuft = once(begonnen.signal, "abort");
      const laufende = post(async (request) => {
        begonnen.abort();
        await once(fertig.signal, "abort");
        return spiegel(request);
      });
      await laeuft;
      const angehalten = aenderungenAnhalten();
      const wartet = vi.fn(spiegel);
      const wartende = post(wartet);
      // Lesen geht weiter, die laufende Änderung wird noch in der alten Datenbank fertig
      expect(await gesehen("/rechnungen")).toMatchObject({ nr: 1 });
      expect(wartet).not.toHaveBeenCalled();
      fertig.abort();
      expect(await (await laufende).json()).toMatchObject({ nr: 1 });
      await angehalten;
      expect(wartet).not.toHaveBeenCalled();
      kontext.setzeFirmen(firmen);
      aenderungenFreigeben();
      expect(await (await wartende).json()).toMatchObject({ nr: 0, pfad: "/api/auth/change-password" });
    } finally {
      aenderungenFreigeben();
      kontext.setzeFirmen(firmen);
    }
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
