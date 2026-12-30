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
    await quelle.ablegen("a.pdf");
    expect((await readdir(join(wurzel, "scan", "Übernommen"))).sort()).toEqual(["a (2).pdf", "a.pdf"]);
    expect(await readFile(join(wurzel, "scan", "Übernommen", "a.pdf"), "utf8")).toBe("alt");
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
    await expect(quelle.ablegen("a.pdf")).rejects.toThrow("ist kein Ordner");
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
    await q.ablegen("Müller & Söhne 50%.pdf");
    expect([...server.dateien.keys()]).toContain("/dav/Belege/Übernommen/Müller & Söhne 50% (2).pdf");
    expect(new TextDecoder().decode(server.dateien.get("/dav/Belege/Übernommen/Müller & Söhne 50%.pdf")!)).toBe("früher");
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
