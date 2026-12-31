import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CloudArt } from "../../db/openbuch/belegordner.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { starteCloudServer, type Testcloud, TESTCLIENT } from "./test-cloud.ts";

const ACTOR = "inhaber";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const bild = (nr: number) => new Uint8Array(Buffer.concat([PNG, Buffer.from([nr])]));
const ARTEN = ["onedrive", "googledrive", "dropbox"] as const;

/* Von der Anmeldung über die Auswahl des Ordners bis zum Beleg, gegen die nachgebauten Anbieter in test-cloud.ts */
describe.skipIf(!testDatabaseUrl)("Belegordner in der Cloud (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let m: typeof import("./index.ts");
  let cloud: Testcloud;

  beforeAll(async () => {
    sql = await setupTestDb();
    cloud = await starteCloudServer();
    const e = (await import("../../env.ts")).env();
    e.BELEGORDNER_CLOUD_URL = cloud.url;
    e.BETTER_AUTH_URL = "http://localhost:3130";
    m = await import("./index.ts");
  }, 120_000);
  afterAll(async () => {
    await cloud?.schliessen();
    await sql?.end();
  });
  beforeEach(async () => {
    cloud.knoten.clear();
    Object.assign(cloud, { jeSeite: 100, anfragen: [], erneuerungen: 0, widerrufen: [], stoerung: {}, antwort: null });
    cloud.konto = { adresse: "max@firma.example", kennung: "konto-1" };
    await leeren(sql)`truncate openbuch_belegordner_dateien, openbuch_belegordner, openbuch_belegordner_konten, documents cascade`;
  });

  const rueckleitung = async (art: CloudArt, client = {}) => {
    const { url } = await m.starteCloud(ACTOR, { art, ...TESTCLIENT, ...client });
    const antwort = await fetch(url, { redirect: "manual" });
    const wert = (name: string) => new URL(antwort.headers.get("location")!).searchParams.get(name) ?? "";
    return { state: wert("state"), code: wert("code"), error: wert("error"), beschreibung: wert("error_description") };
  };
  const anmelden = async (art: CloudArt) => m.beendeCloud(ACTOR, await rueckleitung(art));
  const stand = async (art: CloudArt) => (await m.ordnerUebersicht()).clouds[art];
  /** Angemeldet, mit dem Ordner „Belege“ und seiner Kennung */
  const eingerichtet = async (art: CloudArt) => {
    const eltern = cloud.lege("Belege", null);
    await anmelden(art);
    const [wahl] = await m.cloud(art).ordner(null);
    const { id } = await m.ordnerSpeichern(ACTOR, { art, name: "Wolke", adresse: wahl!.id, pfad: "Belege" });
    return { id, eltern };
  };
  const belege = async () => (await sql<{ filename: string }[]>`select filename from documents order by filename`).map((b) => b.filename);
  const keine = { neu: 0, doppelt: 0, abgelehnt: 0, warten: 0 };

  describe.each(ARTEN)("%s", (art) => {
    it("holt nach der Anmeldung jede Datei einmal, über mehrere Seiten, und überschreibt im Unterordner nichts", async () => {
      const { id, eltern } = await eingerichtet(art);
      expect(await stand(art)).toMatchObject({ konto: "max@firma.example", entzogen: false, letzterFehler: "", hatSchluessel: true });
      cloud.jeSeite = 2;
      for (const nr of [1, 2, 3, 4]) cloud.lege(`Müller & Söhne ${nr}.png`, bild(nr), { eltern });
      cloud.lege("text.docx", new TextEncoder().encode("kein Beleg"), { eltern });
      cloud.lege("~$sperre.png", bild(8), { eltern });
      cloud.lege("gerade.png", bild(9), { eltern, geaendert: new Date() });
      cloud.lege("alt.png", bild(7), { eltern: cloud.lege("Archiv", null, { eltern }) });
      const fertig = cloud.lege("Übernommen", null, { eltern });
      cloud.lege("Müller & Söhne 1.png", bild(99), { eltern: fertig });

      expect(await m.ordnerAbrufen(id)).toEqual({ neu: 4, doppelt: 0, abgelehnt: 1, warten: 1 });
      expect(await belege()).toEqual([1, 2, 3, 4].map((nr) => `Müller & Söhne ${nr}.png`));
      const pfade = cloud.pfade();
      expect(pfade).toHaveLength(9);
      expect(pfade.filter((p) => p.startsWith("Belege/Übernommen/"))).toHaveLength(5);
      expect(pfade).toEqual(expect.arrayContaining(["Belege/text.docx", "Belege/~$sperre.png", "Belege/gerade.png", "Belege/Archiv/alt.png"]));
      expect([...cloud.knoten.values()].filter((k) => k.eltern === fertig && k.inhalt?.at(-1) === 99)).toHaveLength(1);

      expect(await m.ordnerAbrufen(id)).toEqual({ ...keine, warten: 1 });
      cloud.lege("kopie.png", bild(1), { eltern });
      expect(await m.ordnerAbrufen(id)).toEqual({ ...keine, doppelt: 1, warten: 1 });
      expect(await belege()).toHaveLength(4);
    });

    it("lässt eine Datei liegen, die jemand zwischen Lesen und Verschieben ersetzt, und holt sie beim nächsten Mal", async () => {
      const { id, eltern } = await eingerichtet(art);
      // Ein Scanner nimmt immer denselben Namen
      const scan = cloud.lege("scan.png", bild(1), { eltern });
      const stand = { gelesen: false };
      cloud.antwort = (weg) => {
        if (stand.gelesen) cloud.knoten.get(scan)!.inhalt = bild(2);
        stand.gelesen ||= weg.endsWith("/content") || weg.endsWith("/files/download") || weg === `GET /drive/v3/files/${scan}`;
        return null;
      };
      expect(await m.ordnerAbrufen(id)).toEqual({ ...keine, neu: 1 });
      expect(cloud.pfade()).toEqual(["Belege/scan.png"]);
      cloud.antwort = null;
      expect(await m.ordnerAbrufen(id)).toEqual({ ...keine, neu: 1 });
      expect(await belege()).toEqual(["scan.png", "scan.png"]);
      expect(cloud.pfade()).toEqual(["Belege/Übernommen/scan.png"]);
      expect(await sql`select distinct sha256 from documents`).toHaveLength(2);
    });

    it("erneuert ein abgelaufenes Zugriffstoken einmal und wartet, wenn der Anbieter bremst", async () => {
      const { id, eltern } = await eingerichtet(art);
      cloud.lege("a.png", bild(1), { eltern });
      const vorher = cloud.erneuerungen;
      cloud.abgelaufen();
      cloud.stoerung.bremse = 2;
      expect(await m.ordnerAbrufen(id)).toEqual({ ...keine, neu: 1 });
      expect(cloud.erneuerungen).toBe(vorher + 1);
      // Verlangt er eine lange Pause, macht der nächste Lauf weiter
      cloud.lege("b.png", bild(2), { eltern });
      cloud.stoerung = { bremse: 1, pause: "3600" };
      await expect(m.ordnerAbrufen(id)).rejects.toThrow("bremst OpenBuch gerade");
      expect(await m.ordnerAbrufen(id)).toEqual({ ...keine, neu: 1 });
    });

    it("zeigt einen entzogenen Zugriff und macht nach neuer Anmeldung mit demselben Konto weiter", async () => {
      const { id, eltern } = await eingerichtet(art);
      cloud.lege("a.png", bild(1), { eltern });
      cloud.stoerung.entzogen = true;
      await expect(m.ordnerAbrufen(id)).rejects.toThrow("hat den Zugriff auf max@firma.example beendet");
      expect(await stand(art)).toMatchObject({ entzogen: true, konto: "max@firma.example" });
      const bisher = cloud.anfragen.length;
      expect((await m.runDueBelegordner()).fehler).toEqual([]);
      await expect(m.ordnerAbrufen(id)).rejects.toThrow("Melde dich neu an.");
      expect(cloud.anfragen.length).toBe(bisher);

      cloud.stoerung = {};
      cloud.konto = { adresse: "erika@andere.example", kennung: "konto-2" };
      await anmelden(art);
      expect(await stand(art)).toMatchObject({ entzogen: true, letzterFehler: expect.stringContaining("gehören zu max@firma.example") });
      cloud.konto = { adresse: "max@firma.example", kennung: "konto-1" };
      await anmelden(art);
      expect(await stand(art)).toMatchObject({ entzogen: false, letzterFehler: "" });
      expect(await m.runDueBelegordner()).toEqual({ neu: 1, fehler: [] });
    });

    it("behält Token und Clientschlüssel für sich und vergisst sie mit dem letzten Ordner", async () => {
      const { id } = await eingerichtet(art);
      expect(JSON.stringify(await m.ordnerUebersicht())).not.toContain(TESTCLIENT.clientSecret);
      const [zeile] = await sql`select ciphertext from openbuch_belegordner_konten`;
      expect(Buffer.from(zeile!.ciphertext as Uint8Array).toString("latin1")).not.toContain(TESTCLIENT.clientSecret);
      expect(await m.kontoTrennen(ACTOR, art)).toBeNull();
      expect(await m.ordnerEntfernen(ACTOR, id)).toEqual({ widerrufen: art !== "onedrive" });
      expect(await sql`select 1 from openbuch_belegordner_konten`).toHaveLength(0);
      // Bei Microsoft gibt es keinen Widerruf durch die App
      expect(cloud.widerrufen).toHaveLength(art === "onedrive" ? 0 : 1);
    });

    it("sagt, wenn ein Recht fehlt, und nimmt eine Rückleitung nur einmal und nur vom selben Inhaber", async () => {
      cloud.stoerung.rechte = "openid email account_info.read";
      await anmelden(art);
      expect(await stand(art)).toMatchObject({ konto: null, letzterFehler: expect.stringContaining("hat den Zugriff auf Dateien nicht erlaubt") });
      cloud.stoerung = { error: "access_denied" };
      await anmelden(art);
      expect((await stand(art)).letzterFehler).toContain("abgebrochen");
      cloud.stoerung = {};
      const antwort = await rueckleitung(art);
      await expect(m.beendeCloud("jemand-anders", antwort)).rejects.toThrow("abgelaufen");
      await m.beendeCloud(ACTOR, antwort);
      expect((await stand(art)).konto).toBe("max@firma.example");
      await expect(m.beendeCloud(ACTOR, antwort)).rejects.toThrow("abgelaufen");
      await expect(m.starteCloud(ACTOR, { art, clientId: "anderer" })).rejects.toThrow("Der Clientschlüssel fehlt.");
    });

    it("läuft nicht zweimal gleichzeitig durch denselben Ordner", async () => {
      const { id, eltern } = await eingerichtet(art);
      for (const nr of [1, 2, 3]) cloud.lege(`${nr}.png`, bild(nr), { eltern });
      const laeufe = await Promise.allSettled([m.ordnerAbrufen(id), m.ordnerAbrufen(id)]);
      expect(laeufe.map((l) => l.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(await belege()).toHaveLength(3);
      expect(cloud.pfade().every((p) => p.startsWith("Belege/Übernommen/"))).toBe(true);
    });
  });

  it.each(["googledrive", "dropbox"] as const)("sagt nach dem letzten Ordner, wenn sich der Zugriff bei %s nicht beenden lässt", async (art) => {
    const { id } = await eingerichtet(art);
    cloud.stoerung.widerruf = 503;
    expect(await m.ordnerEntfernen(ACTOR, id)).toEqual({ widerrufen: false });
    expect(await sql`select 1 from openbuch_belegordner_konten`).toHaveLength(0);
  });

  describe("Google Drive und Postfach mit derselben App bei Google", () => {
    const postfach = async (clientId: string, konto: string) => {
      const { encrypt } = await import("../../crypto.ts");
      const geheim = encrypt(Buffer.from(JSON.stringify({ clientSecret: "geheim", refreshToken: "postfach-token" })));
      await sql`insert into openbuch_mail_accounts (id, client_id, ciphertext, address, account_id, from_address, connected_at)
        values ('google', ${clientId}, ${geheim}, 'max@firma.example', ${konto}, 'max@firma.example', now())`;
    };
    afterEach(() => sql`delete from openbuch_mail_accounts`);

    it("lässt dem Postfach den Zugriff, wenn der letzte Ordner in Drive geht", async () => {
      const { id } = await eingerichtet("googledrive");
      // Ein anderer Client im selben Projekt: Vor dem Strich steht dessen Nummer
      await postfach("client-2", "konto-1");
      expect(await m.ordnerEntfernen(ACTOR, id)).toEqual({ widerrufen: false, geteilt: true });
      expect(cloud.widerrufen).toEqual([]);
      expect(await sql`select 1 from openbuch_belegordner_konten`).toHaveLength(0);
    });

    it("beendet ihn, wenn das Postfach eine andere App oder ein anderes Konto nutzt", async () => {
      const eigene = await eingerichtet("googledrive");
      await postfach("andere-1", "konto-1");
      expect(await m.ordnerEntfernen(ACTOR, eigene.id)).toEqual({ widerrufen: true });
      await sql`update openbuch_mail_accounts set client_id = 'client-1', account_id = 'konto-9'`;
      cloud.knoten.clear();
      const fremdes = await eingerichtet("googledrive");
      expect(await m.ordnerEntfernen(ACTOR, fremdes.id)).toEqual({ widerrufen: true });
      expect(cloud.widerrufen).toHaveLength(2);
    });

    it("lässt Drive den Zugriff, wenn das Postfach getrennt wird", async () => {
      const { id, eltern } = await eingerichtet("googledrive");
      await postfach("client-1", "konto-1");
      const { trennePostfach } = await import("../mail/index.ts");
      expect(await trennePostfach(ACTOR)).toMatchObject({ provider: "google", widerrufen: false, geteilt: true });
      cloud.lege("a.png", bild(1), { eltern });
      expect(await m.ordnerAbrufen(id)).toEqual({ ...keine, neu: 1 });
    });
  });

  it("nimmt in Google Drive zwei Dateien gleichen Namens und lässt Dokumente von Google liegen", async () => {
    const { id, eltern } = await eingerichtet("googledrive");
    for (const nr of [1, 2]) cloud.lege("Rechnung.png", bild(nr), { eltern });
    cloud.lege("Notizen", new Uint8Array(), { eltern, mime: "application/vnd.google-apps.document" });
    expect(await m.ordnerAbrufen(id)).toEqual({ ...keine, neu: 2 });
    expect(cloud.pfade()).toEqual(["Belege/Notizen", "Belege/Übernommen/Rechnung.png", "Belege/Übernommen/Rechnung.png"]);
    cloud.knoten.get(eltern)!.geloescht = true;
    await expect(m.ordnerAbrufen(id)).rejects.toThrow("im Papierkorb");
  });

  it("bietet Unterordner zur Auswahl an, bei Google auch geteilte Ablagen, und in Dropbox den Ordner der App selbst", async () => {
    const eltern = cloud.lege("Büro", null);
    cloud.lege("Scans", null, { eltern });
    cloud.lege("datei.png", bild(1));
    for (const art of ARTEN) {
      await anmelden(art);
      const oben = await m.cloud(art).ordner(null);
      expect(oben.map((o) => o.name)).toEqual(art === "googledrive" ? ["Büro", "Ablage der Firma"] : ["Büro"]);
      expect((await m.cloud(art).ordner(oben[0]!.id)).map((o) => o.name)).toEqual(["Scans"]);
    }
    await expect(m.ordnerSpeichern(ACTOR, { art: "onedrive", name: "Alles", adresse: "" })).rejects.toThrow("Wähl einen Ordner aus.");
    const { id } = await m.ordnerSpeichern(ACTOR, { art: "dropbox", name: "App", adresse: "" });
    expect(await m.ordnerAbrufen(id)).toEqual({ ...keine, neu: 1 });
    expect(cloud.pfade()).toEqual(["Übernommen/datei.png"]);
    await expect(m.ordnerSpeichern(ACTOR, { art: "dropbox", name: "Noch einmal", adresse: "" })).rejects.toThrow("überwacht schon „App“");
  });

  it("probiert in OneDrive nur bei einem vergebenen Namen den nächsten", async () => {
    const { id, eltern } = await eingerichtet("onedrive");
    cloud.lege("a.png", bild(1), { eltern });
    cloud.antwort = (weg) => (weg.startsWith("PATCH") ? [409, { error: { code: "resourceModified" } }] : null);
    await expect(m.ordnerAbrufen(id)).rejects.toThrow("a.png: OneDrive kann die Datei gerade nicht verschieben");
    expect(cloud.anfragen.filter((a) => a.startsWith("PATCH"))).toHaveLength(1);
    cloud.antwort = null;
    expect(await m.ordnerAbrufen(id)).toEqual(keine);
    expect(cloud.pfade()).toEqual(["Belege/Übernommen/a.png"]);
    expect(await belege()).toEqual(["a.png"]);
  });

  it("folgt OneDrive weder für die Datei noch für die nächste Seite zu einer internen Adresse", async () => {
    const { id, eltern } = await eingerichtet("onedrive");
    cloud.lege("a.png", bild(1), { eltern });
    cloud.stoerung.ort = "http://169.254.169.254";
    await expect(m.ordnerAbrufen(id)).rejects.toThrow("Gesperrte Adresse");
    cloud.jeSeite = 1;
    cloud.lege("b.png", bild(2), { eltern });
    await expect(m.ordnerAbrufen(id)).rejects.toThrow("fremde Adresse");
    expect(await belege()).toEqual([]);
  });

  it("erklärt, was beim Anbieter fehlt", async () => {
    const { id } = await eingerichtet("googledrive");
    const google = (reason: string) => () => [403, { error: { code: 403, message: "x", errors: [{ reason }] } }] as [number, object];
    cloud.antwort = google("accessNotConfigured");
    await expect(m.ordnerAbrufen(id)).rejects.toThrow("Google Drive API ist in deinem Projekt bei Google noch nicht eingeschaltet");
    cloud.antwort = google("insufficientFilePermissions");
    await expect(m.ordnerAbrufen(id)).rejects.toThrow("Recht zum Bearbeiten");
    cloud.antwort = () => [404, {}];
    await expect(m.ordnerAbrufen(id)).rejects.toThrow("Google Drive findet den Ordner oder die Datei nicht mehr.");
    cloud.antwort = null;
    expect(await m.ordnerAbrufen(id)).toEqual(keine);
  });
});
