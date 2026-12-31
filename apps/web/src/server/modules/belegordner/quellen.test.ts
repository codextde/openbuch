import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const umgebung = vi.hoisted(() => ({ OPENBUCH_BELEGORDNER: undefined as string | undefined }));
vi.mock("../../env.ts", () => ({ env: () => umgebung }));

const { lokaleQuelle, lokalPruefen, ordnerPfad, unterordner } = await import("./lokal.ts");
const { namensfolge, uebersprungen, zielProblem } = await import("./quelle.ts");
const { testDav } = await import("./test-webdav.ts");
const { webdavQuelle } = await import("./webdav.ts");

const text = (inhalt: string) => new TextEncoder().encode(inhalt);

it("übergeht versteckte und halbfertige Dateien und zählt Namen hoch", () => {
  expect([".DS_Store", "~$Rechnung.docx", "scan.pdf.part", "Thumbs.db", "x.tmp"].map(uebersprungen)).toEqual([true, true, true, true, true]);
  expect(uebersprungen("Rechnung 1.pdf")).toBe(false);
  expect([namensfolge("a.pdf", 1), namensfolge("a.pdf", 2), namensfolge("ohne", 3)]).toEqual(["a.pdf", "a (2).pdf", "ohne (3)"]);
  expect([zielProblem("Übernommen"), zielProblem("../weg"), zielProblem(".versteckt")]).toEqual([null, expect.any(String), expect.any(String)]);
});

describe("Ordner auf dem Server", () => {
  let wurzel: string;
  let aussen: string;
  const alt = new Date(Date.now() - 60_000);
  const legen = async (pfad: string, inhalt = "x") => {
    await writeFile(pfad, inhalt);
    await utimes(pfad, alt, alt);
  };

  beforeEach(async () => {
    wurzel = await realpath(await mkdtemp(join(tmpdir(), "belegordner-")));
    aussen = await realpath(await mkdtemp(join(tmpdir(), "aussen-")));
    umgebung.OPENBUCH_BELEGORDNER = wurzel;
  });
  afterEach(async () => {
    await rm(wurzel, { recursive: true, force: true });
    await rm(aussen, { recursive: true, force: true });
  });

  it("listet nur fertige, gewöhnliche Dateien und verschiebt sie, ohne etwas zu überschreiben", async () => {
    await mkdir(join(wurzel, "scan"));
    await legen(join(wurzel, "scan", "a.pdf"), "neu");
    await legen(join(wurzel, "scan", ".versteckt"));
    await writeFile(join(wurzel, "scan", "gerade.pdf"), "läuft noch");
    await mkdir(join(wurzel, "scan", "Übernommen"));
    await legen(join(wurzel, "scan", "Übernommen", "a.pdf"), "alt");
    const quelle = lokaleQuelle({ adresse: "scan", ziel: "Übernommen" });
    expect((await quelle.liste()).map((d) => [d.name, d.frisch])).toEqual([
      ["a.pdf", false],
      ["gerade.pdf", true],
    ]);
    expect(new TextDecoder().decode(await quelle.lesen("a.pdf"))).toBe("neu");
    const [a] = await quelle.liste();
    expect(await quelle.ablegen(a!)).toBe(true);
    expect((await readdir(join(wurzel, "scan", "Übernommen"))).sort()).toEqual(["a (2).pdf", "a.pdf"]);
    expect(await readFile(join(wurzel, "scan", "Übernommen", "a.pdf"), "utf8")).toBe("alt");
  });

  it("lässt eine Datei liegen, die seit der Liste ersetzt wurde", async () => {
    await legen(join(wurzel, "scan.pdf"), "erste");
    const quelle = lokaleQuelle({ adresse: "", ziel: "Übernommen" });
    const [erste] = await quelle.liste();
    await writeFile(join(wurzel, "scan.pdf"), "zweite");
    expect(await quelle.ablegen(erste!)).toBe(false);
    expect(await readFile(join(wurzel, "scan.pdf"), "utf8")).toBe("zweite");
  });

  it("folgt keinem symbolischen Link, weder Datei noch Ordner noch Ziel", async () => {
    await legen(join(aussen, "geheim.pdf"), "geheim");
    await symlink(join(aussen, "geheim.pdf"), join(wurzel, "harmlos.pdf"));
    await symlink(aussen, join(wurzel, "raus"));
    const quelle = lokaleQuelle({ adresse: "", ziel: "raus" });
    expect(await quelle.liste()).toEqual([]);
    await expect(quelle.lesen("harmlos.pdf")).rejects.toThrow();
    await expect(ordnerPfad("raus")).rejects.toThrow("symbolischen Link");
    await legen(join(wurzel, "a.pdf"));
    const [a] = await quelle.liste();
    await expect(quelle.ablegen(a!)).rejects.toThrow("ist kein Ordner");
    expect(await readdir(aussen)).toEqual(["geheim.pdf"]);
    expect(await unterordner()).toEqual([]);
  });

  it("bleibt im freigegebenen Ordner und lässt die der anderen Firmen in Ruhe", async () => {
    await mkdir(join(wurzel, "firmen", "2"), { recursive: true });
    await mkdir(join(wurzel, "Scan", "2026"), { recursive: true });
    expect(await unterordner()).toEqual(["Scan", "Scan/2026"]);
    for (const pfad of ["../aussen", "/etc", "Scan/../../x", "firmen/2", "Firmen/2"])
      await expect(ordnerPfad(pfad)).rejects.toThrow(/muss unter|weitere Firmen/);
    await expect(lokalPruefen("fehlt")).rejects.toThrow("Den Ordner „fehlt“ gibt es nicht.");
    umgebung.OPENBUCH_BELEGORDNER = undefined;
    await expect(ordnerPfad("")).rejects.toThrow("kein Belegordner freigegeben");
  });
});

describe("Ordner über WebDAV", () => {
  const dav = (dateien: [string, Uint8Array | null][]) => ({
    benutzer: "erika",
    passwort: "app-passwort",
    dateien: new Map<string, Uint8Array | null>([["/dav/Belege/", null], ...dateien]),
  });
  const quelle = (server: ReturnType<typeof dav> & { antwort?: (method: string, pfad: string) => Response | null }, passwort = "app-passwort") =>
    webdavQuelle({ adresse: "https://cloud.example/dav/Belege/", benutzer: "erika", passwort, ziel: "Übernommen" }, testDav(server));

  it("listet Dateien mit Umlauten und Sonderzeichen, lädt und verschiebt sie", async () => {
    const server = dav([
      ["/dav/Belege/Müller & Söhne 50%.pdf", text("pdf")],
      ["/dav/Belege/Archiv/", null],
      ["/dav/Belege/Archiv/alt.pdf", text("alt")],
      ["/dav/Belege/Übernommen/", null],
      ["/dav/Belege/Übernommen/Müller & Söhne 50%.pdf", text("früher")],
    ]);
    const q = quelle(server);
    expect((await q.liste()).map((d) => [d.name, d.groesse])).toEqual([["Müller & Söhne 50%.pdf", 3]]);
    expect(new TextDecoder().decode(await q.lesen("Müller & Söhne 50%.pdf"))).toBe("pdf");
    const [datei] = await q.liste();
    expect(await q.ablegen(datei!)).toBe(true);
    expect([...server.dateien.keys()]).toContain("/dav/Belege/Übernommen/Müller & Söhne 50% (2).pdf");
    expect(new TextDecoder().decode(server.dateien.get("/dav/Belege/Übernommen/Müller & Söhne 50%.pdf")!)).toBe("früher");
  });

  it("lässt eine Datei liegen, die seit der Liste ersetzt wurde", async () => {
    const server = dav([["/dav/Belege/scan.pdf", text("erste")]]);
    const [erste] = await quelle(server).liste();
    server.dateien.set("/dav/Belege/scan.pdf", text("zwote"));
    expect(await quelle(server).ablegen(erste!)).toBe(false);
    expect(new TextDecoder().decode(server.dateien.get("/dav/Belege/scan.pdf")!)).toBe("zwote");
  });

  it("lässt sich von einem überlangen Pfad nicht aufhalten", async () => {
    const eintrag = (href: string) =>
      `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>4</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
    const antwort = () =>
      new Response(`<d:multistatus xmlns:d="DAV:">${eintrag(`/dav/Belege/${"/".repeat(400_000)}x.pdf`)}${eintrag("/dav/Belege/a.pdf")}</d:multistatus>`, {
        status: 207,
      });
    const server = { ...dav([]), antwort };
    const anfang = performance.now();
    expect((await quelle(server).liste()).map((d) => d.name)).toEqual(["a.pdf"]);
    expect(performance.now() - anfang).toBeLessThan(10_000);
  });

  it("gibt einem langsamen Server insgesamt höchstens zehn Minuten", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    try {
      const holen = testDav(dav([["/dav/Belege/a.pdf", text("a")]]));
      const stand = { anfragen: 0 };
      const zugang = { adresse: "https://cloud.example/dav/Belege/", benutzer: "erika", passwort: "app-passwort", ziel: "Übernommen" };
      const langsam = webdavQuelle(zugang, async (url, init) => {
        vi.setSystemTime(Date.now() + 55_000);
        if (++stand.anfragen > 100) throw new Error("endlos");
        return holen(url, init);
      });
      const immerWieder = async () => {
        for (;;) await langsam.lesen("a.pdf");
      };
      await expect(immerWieder()).rejects.toThrow("zu langsam");
      expect(stand.anfragen).toBeLessThan(15);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hält eine Datei für frisch, bis die Uhr des Servers eine Minute weiter ist", async () => {
    const jetzt = Date.now();
    const frisch = async (geaendert: Date | null, kopf: Record<string, string> = {}) => {
      const server = { ...dav([["/dav/Belege/a.pdf", text("halb")]]), geaendert };
      const holen = testDav(server);
      const q = webdavQuelle(
        { adresse: "https://cloud.example/dav/Belege/", benutzer: "erika", passwort: "app-passwort", ziel: "Übernommen" },
        async (url, init) => {
          const antwort = await holen(url, init);
          return new Response(antwort.body, { status: antwort.status, headers: kopf });
        },
      );
      return (await q.liste())[0]!.frisch;
    };
    expect(await frisch(new Date(jetzt - 5000))).toBe(true);
    expect(await frisch(new Date(jetzt - 120_000))).toBe(false);
    expect(await frisch(null)).toBe(true);
    // Der Server geht eine Stunde vor
    const vor = (ms: number) => new Date(jetzt + 3_600_000 - ms);
    expect(await frisch(vor(120_000), { date: vor(0).toUTCString() })).toBe(false);
    expect(await frisch(vor(5000), { date: vor(0).toUTCString() })).toBe(true);
  });

  it("nennt verständliche Gründe und folgt keiner fremden Adresse", async () => {
    await expect(quelle(dav([]), "falsch").liste()).rejects.toThrow("App-Passwort");
    const mit = (antwort: Response) => quelle({ ...dav([]), antwort: () => antwort });
    await expect(mit(new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } })).liste()).rejects.toThrow("andere Adresse weiter");
    await expect(mit(new Response("<html></html>", { status: 200 })).liste()).rejects.toThrow("kein WebDAV-Ordner");
    await expect(mit(new Response('<!DOCTYPE x [<!ENTITY a "b">]><x/>', { status: 207 })).liste()).rejects.toThrow("nicht lesbar");
    const fremd =
      '<d:multistatus xmlns:d="DAV:"><d:response><d:href>http://169.254.169.254/a%2Fb.pdf</d:href><d:propstat><d:prop><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>';
    expect(await mit(new Response(fremd, { status: 207 })).liste()).toEqual([]);
    await expect(mit(new Response(new Uint8Array(21 * 1024 * 1024))).lesen("gross.pdf")).rejects.toThrow("größer als 20 MB");
  });
});
