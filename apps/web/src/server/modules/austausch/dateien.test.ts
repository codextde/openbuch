import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nachOrdnern } from "../../../openbuch/austausch/ordner.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { dateiEinwand } from "./dateien.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("Dateien im Austausch", () => {
  it("nimmt Dokumente, Tabellen, Bilder und Archive an, auch mit großer Endung, Programme nicht", () => {
    for (const filename of ["Lohn.pdf", "Vertrag.DOCX", "Summen.xlsx", "EXTF_Buchungsstapel_2026.csv", "archiv.zip", "scan.heic"])
      expect(dateiEinwand({ filename, size: 10 }, bytes("inhalt"))).toBeNull();
    for (const filename of ["setup.exe", "makro.xlsm", "seite.html", "bild.svg", "ohne-endung", "zertifikat.pfx"])
      expect(dateiEinwand({ filename, size: 10 })).toContain("Diese Art von Datei geht nicht");
    // Ein Programm unter dem Namen eines Dokuments
    expect(dateiEinwand({ filename: "rechnung.pdf", size: 10 }, Uint8Array.from([0x4d, 0x5a, 0x90, 0]))).toContain("Diese Art von Datei geht nicht");
  });

  it("lehnt leere Dateien und solche über 100 MB ab", () => {
    expect(dateiEinwand({ filename: "a.pdf", size: 0 })).toBe("a.pdf: Die Datei ist leer.");
    expect(dateiEinwand({ filename: "a.pdf", size: 100 * 1024 * 1024 })).toBeNull();
    expect(dateiEinwand({ filename: "a.pdf", size: 100 * 1024 * 1024 + 1 })).toBe("a.pdf: größer als 100 MB.");
  });

  it("gruppiert nach Ordner, die ohne Ordner zuerst", () => {
    const datei = (id: number, ordner: string) => ({ id, ordner });
    expect(nachOrdnern([datei(1, "Lohn 10"), datei(2, ""), datei(3, "Lohn 2"), datei(4, "Lohn 10")])).toEqual([
      { ordner: "", dateien: [datei(2, "")] },
      { ordner: "Lohn 2", dateien: [datei(3, "Lohn 2")] },
      { ordner: "Lohn 10", dateien: [datei(1, "Lohn 10"), datei(4, "Lohn 10")] },
    ]);
  });
});

describe.skipIf(!testDatabaseUrl)("Dateien im Austausch (Postgres)", () => {
  let sql: postgres.Sql;
  let austausch: typeof import("./index.ts");
  let storage: typeof import("../../storage.ts");
  const max = { id: "max", name: "Max", seite: "firma" as const };
  const kanzlei = { id: "kanzlei", name: "Kanzlei Weber", seite: "kanzlei" as const };
  const LEER = { ordner: "", notiz: "" };

  beforeAll(async () => {
    sql = await setupTestDb();
    austausch = await import("./index.ts");
    storage = await import("../../storage.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_austausch_dateien, openbuch_austausch_mails, "user", audit_log cascade`;
    await sql`insert into "user" (id, name, email, role) values ('max', 'Max', 'max@example.de', 'inhaber'), ('kanzlei', 'Kanzlei Weber', 'weber@example.de', 'steuerberatung')`;
  });

  const lege = (wer: typeof max | typeof kanzlei, text: string, filename = "lohn.pdf", angaben = LEER) =>
    austausch.legeDateiAb(wer, { bytes: bytes(text), filename }, angaben);

  it("nimmt Richtungszeichen aus dem Namen, die eine andere Endung vortäuschen", async () => {
    await lege(max, "inhalt", "Rechnung\u202excod.pdf");
    const [zeile] = await sql`select filename from openbuch_austausch_dateien`;
    expect(zeile!.filename).toBe("Rechnungxcod.pdf");
  });

  it("ist auf der anderen Seite neu, bis sie jemand dort öffnet, und kommt unverändert zurück", async () => {
    const { id } = await lege(max, "%PDF-1.7 lohn", "C:\\Ablage\\Löhne 11.pdf", { ordner: " Lohn 2026 ", notiz: "Bitte prüfen" });
    expect(await austausch.neueDateien("kanzlei")).toBe(1);
    expect(await austausch.neueDateien("firma")).toBe(0);
    expect(await austausch.ladeDateien()).toMatchObject([
      { id, seite: "firma", filename: "Löhne 11.pdf", size: 13, ordner: "Lohn 2026", notiz: "Bitte prüfen", name: "Max", geoeffnetAt: null },
    ]);
    // Wer sie abgelegt hat, nimmt ihr das „Neu“ nicht
    await austausch.oeffneDatei(max, id);
    expect(await austausch.neueDateien("kanzlei")).toBe(1);
    const datei = await austausch.oeffneDatei(kanzlei, id);
    expect(datei).toMatchObject({ filename: "Löhne 11.pdf", mimeType: "application/pdf" });
    expect(new TextDecoder().decode(datei!.bytes)).toBe("%PDF-1.7 lohn");
    expect(await austausch.neueDateien("kanzlei")).toBe(0);
    await austausch.oeffneDatei(kanzlei, id);
    const protokoll = await sql`select actor, action from audit_log where table_name = 'openbuch_austausch_dateien' order by seq`;
    expect(protokoll.map(({ actor, action }) => `${actor} ${action}`)).toEqual(["max INSERT", "kanzlei UPDATE"]);
    expect(await austausch.oeffneDatei(max, crypto.randomUUID())).toBeNull();
  });

  it("dieselbe Datei kommt derselben Seite nicht doppelt hinein, in einem anderen Ordner schon", async () => {
    const erste = await lege(max, "gleich");
    expect(await lege(max, "gleich")).toEqual({ id: erste.id, schonDa: true });
    expect((await lege(max, "gleich", "lohn.pdf", { ordner: "2026", notiz: "" })).schonDa).toBe(false);
    expect((await lege(kanzlei, "gleich")).schonDa).toBe(false);
    expect(await austausch.ladeDateien()).toHaveLength(3);
  });

  it("die Kanzlei löscht und ändert nur ihre eigenen Dateien, die Firma alle; die Datei geht erst mit der letzten Zeile", async () => {
    const { id: vonMax } = await lege(max, "gemeinsam");
    const { id: vonKanzlei } = await lege(kanzlei, "gemeinsam");
    await expect(austausch.loescheDatei(kanzlei, vonMax)).rejects.toThrow("hat dein Mandant abgelegt");
    await expect(austausch.aendereDatei(kanzlei, vonMax, { ordner: "x", notiz: "" })).rejects.toThrow("hat dein Mandant abgelegt");
    await austausch.aendereDatei(kanzlei, vonKanzlei, { ordner: "Bescheide", notiz: "" });
    const hash = storage.sha256Of(bytes("gemeinsam"));
    await austausch.loescheDatei(kanzlei, vonKanzlei);
    expect(new TextDecoder().decode(await storage.loadFile(hash))).toBe("gemeinsam");
    await austausch.loescheDatei(max, vonMax);
    await austausch.loescheDatei(max, vonMax);
    await expect(storage.loadFile(hash)).rejects.toThrow();
    expect(await austausch.ladeDateien()).toEqual([]);
  });

  it("merkt der anderen Seite eine E-Mail vor", async () => {
    await lege(kanzlei, "bescheid");
    await vi.waitFor(async () => expect(await sql`select id, ausstehend from openbuch_austausch_mails`).toEqual([{ id: "max", ausstehend: true }]), 20_000);
  });

  it("die Route liefert zum Herunterladen und verlangt eine Anmeldung", async () => {
    const { id } = await lege(max, "geheim", "summen.xlsx");
    const { Route } = await import("../../../routes/api/austausch/$id.ts");
    const { GET } = (Route.options.server as unknown as { handlers: { GET: (ctx: { request: Request; params: { id: string } }) => Promise<Response> } })
      .handlers;
    const antwort = await GET({ request: new Request(`http://localhost/api/austausch/${id}`), params: { id } });
    expect(antwort.status).toBe(401);
  });

  it("ob es einen Zugang der Steuerberatung gibt, ohne gesperrte", async () => {
    expect(await austausch.hatKanzleiZugang()).toBe(true);
    await sql`update "user" set locked_at = now() where id = 'kanzlei'`;
    expect(await austausch.hatKanzleiZugang()).toBe(false);
  });
});
