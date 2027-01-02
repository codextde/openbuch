import { type AddressInfo, createServer } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { bekannteCa, echterBeleg, erfasse, eroeffne, laden, lea, stelle, verkaufe } from "./test/laden.ts";
import { bsiIdAus, zaehlerImTar } from "./tse/epson.ts";
import { mitEpson } from "./tse/epson-protokoll.ts";
import { type TestEpson, testEpson } from "./test/epson.ts";

const ECHT = { beschreibung: "BSI-K-TR-0999-2026", aussteller: bekannteCa };

describe("TSE im Epson-Drucker: Angaben", () => {
  it("erkennt eine zertifizierte TSE an der Kennung des BSI, eine für Entwickler hat keine", () => {
    expect(bsiIdAus("BSI-K-TR-0374-2020")).toBe("BSI-K-TR-0374-2020");
    expect(bsiIdAus("Certified: BSI-K-TR-0374-2020 (TSE)")).toBe("BSI-K-TR-0374-2020");
    for (const text of ["", "Development TSE", "BSI-K-TR-0000-0000"]) expect(bsiIdAus(text), text).toBe("");
  });

  it("findet in leeren Aufzeichnungen keinen Signaturzähler", () => {
    expect(zaehlerImTar(Buffer.alloc(1024))).toBeNull();
  });

  it("verbindet nur im eigenen Netz", async () => {
    const geraet = { port: 8009, geraet: "local_TSE" };
    for (const host of ["203.0.113.5", "169.254.169.254", "100.64.0.1", "::ffff:8.8.8.8", "0.0.0.0"])
      await expect(
        mitEpson({ ...geraet, host }, AbortSignal.timeout(5_000), () => Promise.resolve()),
        host,
      ).rejects.toThrow("im selben Netz");
  });

  it("schickt an eine fremde Adresse keine eigenen Zeilen: Der Gerätename hat keine Zeilenumbrüche, und vor dem Gruß geht nichts hinaus", async () => {
    const { epsonGeraetSchema } = await import("./index.ts");
    const geraet = { host: "192.168.1.20", port: 8009, geraet: "local_TSE" };
    expect(epsonGeraetSchema.safeParse(geraet).success).toBe(true);
    for (const name of ["x\nFLUSHALL", "x y", "<x>", "", "a".repeat(61)])
      expect(epsonGeraetSchema.safeParse({ ...geraet, geraet: name }).success, name).toBe(false);
    const gehoert: string[] = [];
    const lauscher = createServer((socket) => socket.on("data", (daten) => gehoert.push(daten.toString())).on("error", () => {}));
    await new Promise<void>((bereit) => lauscher.listen(0, "127.0.0.1", bereit));
    const { port } = lauscher.address() as AddressInfo;
    await expect(mitEpson({ ...geraet, host: "127.0.0.1", port }, AbortSignal.timeout(1_000), () => Promise.resolve())).rejects.toThrow("nicht rechtzeitig");
    expect(gehoert).toEqual([]);
    lauscher.close();
  });
});

describe.skipIf(!testDatabaseUrl)("Mit der TSE im Drucker verkaufen (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  const e = {} as { epson: TestEpson; kasseId: string; tseId: string };
  const geraet = () => ({ host: "127.0.0.1", port: e.epson.port, geraet: "local_TSE" });
  const kasse = { name: "Hofkasse", art: "pc" as const };

  const richteEin = async () => {
    e.tseId = (await l.kasse.legeEpsonTseAn(lea.id, { ...geraet(), name: "Drucker", umgebung: "echt" })).id;
    const adminPin = e.epson.tse.pins!.admin;
    e.kasseId = (await l.kasse.legeKasseAn(lea.id, { tseId: e.tseId, adminPin, ...kasse }, l.jetzt)).id;
    l.kasseId = e.kasseId;
  };

  beforeEach(async () => {
    await eroeffne(l);
    e.epson = await testEpson(ECHT);
    e.epson.stelle(() => l.jetzt);
  }, 60_000);
  afterEach(() => e.epson.schliesse());

  it("nimmt eine neue TSE in Betrieb, zeigt die PINs einmal und behält danach nur die für die Uhr", async () => {
    expect(await l.kasse.sucheEpsonTse(geraet())).toEqual({ umgebung: "echt", bsiId: "BSI-K-TR-0999-2026", zertifikatBis: "2031-12-31", inBetrieb: false });
    await richteEin();
    const tse = async () => (await l.kasse.alleTse()).find((t) => t.id === e.tseId)!;
    expect(await tse()).toMatchObject({ art: "epson", stand: "bereit", umgebung: "echt", bsiId: "BSI-K-TR-0999-2026", zertifikatBis: "2031-12-31" });
    const { puk, admin, zeit } = e.epson.tse.pins!;
    expect(l.kasse.geheimzahlen(await tse())!.map((z) => z.wert)).toEqual([admin, puk, zeit]);
    await l.kasse.pukNotiert(lea.id, e.tseId);
    expect(l.kasse.geheimzahlen(await tse())).toBeNull();
    // Ohne die Admin-PIN meldet niemand eine weitere Kasse an
    await expect(l.kasse.legeKasseAn(lea.id, { tseId: e.tseId, ...kasse, name: "Zweite" }, l.jetzt)).rejects.toThrow("Admin-PIN");
    await expect(l.kasse.legeKasseAn(lea.id, { tseId: e.tseId, adminPin: "00000", ...kasse, name: "Zweite" }, l.jetzt)).rejects.toThrow(
      "PIN der TSE stimmt nicht",
    );
    await verkaufe(l, [{ artikelId: l.brot }]);
  });

  it("signiert Verkauf, Abbruch und Storno, jeder Beleg hält der Prüfung stand", async () => {
    await richteEin();
    const verkauf = await verkaufe(l, [{ artikelId: l.brot }, { artikelId: l.kerze }]);
    const abbruch = await erfasse(l, [{ artikelId: l.brot }]);
    await l.kasse.brichAb(lea.id, abbruch, l.jetzt);
    await echterBeleg(l, abbruch);
    const { vorgangId } = await l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId: verkauf, grund: "Umtausch" }, l.jetzt);
    await echterBeleg(l, vorgangId);
    expect(e.epson.tse.offen.size).toBe(0);
    // Zu Beginn sind Art und Daten des Vorgangs leer (DSFinV-K, Anhang I)
    expect(e.epson.tse.logs.filter(({ name }) => name.includes("_Start_")).filter(({ inhalt }) => inhalt)).toEqual([]);
  });

  it("meldet sich nach dem Einschalten des Druckers von selbst wieder an", async () => {
    await richteEin();
    await verkaufe(l, [{ artikelId: l.brot }]);
    e.epson.neustart();
    await verkaufe(l, [{ artikelId: l.kerze }]);
    expect(await l.kasse.listeAusfaelle()).toEqual([]);
  });

  it("holt nach einem Abriss die Signatur, die es schon gibt; ohne Antwort in der Zeit ist es ein Ausfall", async () => {
    await richteEin();
    const id = await erfasse(l, [{ artikelId: l.brot }]);
    await expect.poll(() => e.epson.tse.offen.size).toBe(1);
    const einmal = { art: "abgerissen" as string | undefined };
    e.epson.stoere((f) => {
      if (f !== "FinishTransaction") return undefined;
      const art = einmal.art;
      einmal.art = undefined;
      return art;
    });
    await l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 4_20 }, l.jetzt);
    await echterBeleg(l, id);
    // Zwei für die Probe beim Anlegen der Kasse, zwei für den Verkauf
    expect(e.epson.tse.logs).toHaveLength(4);
    einmal.art = "verschluckt";
    const ohne = await erfasse(l, [{ artikelId: l.brot }]);
    await l.kasse.bezahle(lea.id, { vorgangId: ohne, zahlart: "bar", summe: 4_20 }, l.jetzt);
    expect((await l.kasse.ladeKassenbon(ohne)).tse).toBeNull();
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect((await l.kasse.listeAusfaelle()).map((a) => a.ende !== null)).toEqual([true]);
  });

  it("signiert neu, wenn jemand den begonnenen Vorgang am Drucker beendet hat", async () => {
    await richteEin();
    for (const nochEiner of [false, true]) {
      const id = await erfasse(l, [{ artikelId: l.brot }]);
      await expect.poll(() => e.epson.tse.offen.size).toBe(1);
      e.epson.tse.offen.clear();
      // Auch wenn die letzte Antwort der TSE inzwischen zu einem anderen Vorgang gehört
      if (nochEiner) e.epson.vergissLetzte();
      await l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 4_20 }, l.jetzt);
      await echterBeleg(l, id);
    }
    expect(await l.kasse.listeAusfaelle()).toEqual([]);
    const { besonderheiten } = await l.kasse.bereiteExportVor(lea.id, { kasseId: l.kasseId, von: "2027-01-01", bis: "2027-01-31" }, l.jetzt);
    expect(besonderheiten.find(({ titel }) => titel.includes("außerhalb von OpenBuch beendet"))!.zeilen).toEqual([
      expect.stringContaining("Beleg 1 vom 04.01.2027"),
      expect.stringContaining("Diesen Vorgang hat jemand an der TSE beendet, nicht OpenBuch."),
    ]);
  });

  it("nimmt eine neue PIN erst, wenn sie stimmt, obwohl die Kasse noch angemeldet ist", async () => {
    await richteEin();
    await verkaufe(l, [{ artikelId: l.brot }]);
    const neu = (timeAdminPin: string) => l.kasse.aendereTseZugang(lea.id, { id: e.tseId, neu: { ...geraet(), timeAdminPin } }, l.jetzt);
    const { zeit } = e.epson.tse.pins!;
    await expect(neu(zeit === "99999" ? "99998" : "99999")).rejects.toThrow("PIN der TSE stimmt nicht");
    // Nach dem Einschalten meldet sich die Kasse mit der gespeicherten PIN an: Es ist noch die richtige
    e.epson.neustart();
    await verkaufe(l, [{ artikelId: l.kerze }]);
    await neu(zeit);
    await verkaufe(l, [{ artikelId: l.brot }]);
  });

  it.each([
    ["TSE1_ERROR_CERTIFICATE_EXPIRED", "Das Zertifikat der TSE ist abgelaufen. Richte eine neue TSE ein"],
    ["TSE1_ERROR_TSE_DECOMMISSIONED", "Diese TSE ist stillgelegt. Richte eine neue TSE ein"],
  ])("hält den Verkauf an, wenn die TSE am Ende ist, statt daraus einen Ausfall zu machen: %s", async (code, grund) => {
    await richteEin();
    e.epson.stoere((f) => (f.endsWith("Transaction") ? code : undefined));
    const id = await erfasse(l, [{ artikelId: l.brot }]);
    await expect(l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 4_20 }, l.jetzt)).rejects.toThrow(grund);
    expect(await l.kasse.listeAusfaelle()).toEqual([]);
  });

  it("prüft sich außerhalb eines Verkaufs selbst; fällt der Test doch hinein, geht der Verkauf als Ausfall weiter", async () => {
    await richteEin();
    await verkaufe(l, [{ artikelId: l.brot }]);
    e.epson.selbsttestFaellig();
    stelle(l, "2027-01-05", "00:20");
    expect((await l.kasse.runDueLadenkassen(l.jetzt)).fehler).toEqual([]);
    expect(e.epson.aufrufe).toContain("RunTSESelfTest");
    await verkaufe(l, [{ artikelId: l.brot }]);
    e.epson.selbsttestFaellig();
    const id = await erfasse(l, [{ artikelId: l.brot }]);
    await l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 4_20 }, l.jetzt);
    await verkaufe(l, [{ artikelId: l.brot }]);
  });

  it("gibt die Aufzeichnungen nur mit der Admin-PIN aus, löscht auf der TSE nichts und liegt danach im Archiv", async () => {
    await richteEin();
    const adminPin = e.epson.tse.pins!.admin;
    await l.kasse.pukNotiert(lea.id, e.tseId);
    await verkaufe(l, [{ artikelId: l.brot }]);
    await l.kasse.schliesseAb(lea, { kasseId: e.kasseId, gezaehlt: null }, l.jetzt);
    const sichere = (pin?: string) => l.kasse.sichereTse(lea.id, e.tseId, pin, l.jetzt);
    await expect(sichere()).rejects.toThrow("Admin-PIN");
    expect(await sichere(adminPin)).toBe(true);
    expect(await l.kasse.letzteSicherung(e.tseId)).toMatchObject({ von: 1, bis: 4 });
    expect(await sichere(adminPin)).toBe(false);
    await verkaufe(l, [{ artikelId: l.brot }]);
    // Während des Kassentags signiert sie: Der Export hielte sie auf
    await expect(sichere(adminPin)).rejects.toThrow("nach dem Tagesabschluss");
    await l.kasse.schliesseAb(lea, { kasseId: e.kasseId, gezaehlt: null }, l.jetzt);
    await sichere(adminPin);
    expect(await l.kasse.letzteSicherung(e.tseId)).toMatchObject({ von: 1, bis: 6 });
    expect(e.epson.tse.logs).toHaveLength(6);
    const vorschau = await l.kasse.bereiteExportVor(lea.id, { kasseId: e.kasseId, von: "2027-01-01", bis: "2027-01-31" }, l.jetzt);
    expect(vorschau).toMatchObject({ abschluesse: 2, belege: 2 });
  });

  it("hält während der eigenen Sicherung den Verkauf an, statt daraus einen Ausfall zu machen", async () => {
    await richteEin();
    const adminPin = e.epson.tse.pins!.admin;
    await verkaufe(l, [{ artikelId: l.brot }]);
    await l.kasse.schliesseAb(lea, { kasseId: e.kasseId, gezaehlt: null }, l.jetzt);
    e.epson.stoere((f) => (f === "GetExportData" ? "verschluckt" : undefined));
    const sicherung = l.kasse.sichereTse(lea.id, e.tseId, adminPin, l.jetzt).catch((error: unknown) => error);
    await expect.poll(() => e.epson.aufrufe.includes("GetExportData")).toBe(true);
    const id = await erfasse(l, [{ artikelId: l.brot }]);
    await expect(l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 4_20 }, l.jetzt)).rejects.toThrow("gibt gerade ihre Aufzeichnungen aus");
    expect(await l.kasse.listeAusfaelle()).toEqual([]);
    expect(await l.sql`select 1 from openbuch_ladenkasse_bons`).toHaveLength(1);
    await e.epson.schliesse();
    await sicherung;
    e.epson = await testEpson();
  });

  it("nimmt die TSE eines anderen Programms nur mit deren PINs, eine für Entwickler nur für eine Testkasse", async () => {
    await e.epson.schliesse();
    // Neben einer echten Kasse verkauft keine Testkasse
    await l.kasse.nimmAusserBetrieb(lea.id, { id: l.kasseId, grund: "Nur für den Test" }, l.jetzt);
    e.epson = await testEpson({ zustand: "INITIALIZED" });
    e.epson.stelle(() => l.jetzt);
    expect(await l.kasse.sucheEpsonTse(geraet())).toMatchObject({ umgebung: "test", inBetrieb: true });
    const tse = { ...geraet(), name: "Alt" };
    await expect(l.kasse.legeEpsonTseAn(lea.id, { ...tse, umgebung: "echt" })).rejects.toThrow("eine andere TSE");
    await expect(l.kasse.legeEpsonTseAn(lea.id, { ...tse, umgebung: "test" })).rejects.toThrow("anderes Programm");
    await expect(l.kasse.legeEpsonTseAn(lea.id, { ...tse, umgebung: "test", pins: { adminPin: "99999", timeAdminPin: "22222" } })).rejects.toThrow(
      "PIN der TSE stimmt nicht",
    );
    const { id } = await l.kasse.legeEpsonTseAn(lea.id, { ...tse, umgebung: "test", pins: { adminPin: "11111", timeAdminPin: "22222" } });
    expect(l.kasse.geheimzahlen((await l.kasse.alleTse()).find((t) => t.id === id)!)).toBeNull();
    const { id: kasseId } = await l.kasse.legeKasseAn(lea.id, { tseId: id, adminPin: "11111", ...kasse }, l.jetzt);
    l.kasseId = kasseId;
    expect((await echterBeleg(l, await verkaufe(l, [{ artikelId: l.brot }]))).test).toBe(true);
  });
});
