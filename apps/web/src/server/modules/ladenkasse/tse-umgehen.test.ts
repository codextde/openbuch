import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { gesamteUmgebung } from "../../env.ts";
import { testDatabaseUrl } from "../../test-db.ts";
import { testEpson } from "./test/epson.ts";
import { fiskalySchluessel } from "./test/fiskaly.ts";
import { bekannteCa, beiFiskaly, echterBeleg, erfasse, eroeffne, laden, lea, stelle, verkaufe } from "./test/laden.ts";
import { testaussteller, testschluessel, testzertifikat } from "./test/signieren.ts";

/* Wege an der TSE vorbei, wie sie ein unehrlicher Inhaber oder Kassierer versuchen würde. Jeder endet mit einer Ablehnung oder steht danach fest */

const nurTx = (pfad: string) => pfad.includes("/tx/");

describe.skipIf(!testDatabaseUrl)("An der TSE vorbei (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  beforeEach(() => eroeffne(l), 60_000);

  const zugang = () => ({ apiKey: l.fiskaly.apiKey, apiSecret: "test_secret" });
  const zahl = async (tabelle: string) => (await l.sql<{ n: number }[]>`select count(*)::int as n from ${l.sql(`openbuch_ladenkasse_${tabelle}`)}`)[0]!.n;
  const bar = (vorgangId: string) => l.kasse.bezahle(lea.id, { vorgangId, zahlart: "bar", summe: 4_20 }, l.jetzt);
  const neueTse = (name = "Zweite TSE") => l.kasse.legeFiskalyTseAn(lea.id, { name, ...zugang(), umgebung: "echt" });
  const neueKasse = (tseId: string) => l.kasse.legeKasseAn(lea.id, { tseId, name: "Zweite", art: "pc" }, l.jetzt);

  describe("eine TSE, die keine ist", () => {
    it("steht ohne bekannten Aussteller nie als eingerichtet da", async () => {
      const epson = await testEpson({ beschreibung: "BSI-K-TR-0999-2026", aussteller: testaussteller("Selbst gebaut") });
      epson.stelle(() => l.jetzt);
      const geraet = { host: "127.0.0.1", port: epson.port, geraet: "local_TSE", name: "Nachbau", umgebung: "echt" as const };
      await expect(l.kasse.legeEpsonTseAn(lea.id, geraet)).rejects.toThrow("kennt OpenBuch nicht");
      const nachbau = (await l.kasse.alleTse()).find((t) => t.name === "Nachbau")!;
      expect(nachbau.stand).toBe("angelegt");
      await expect(neueKasse(nachbau.id)).rejects.toThrow("noch nicht eingerichtet");
      await epson.schliesse();
    });

    it("bekommt mit einem fremden Zertifikat keine Kasse", async () => {
      const fremd = testzertifikat(testschluessel().oeffentlich, bekannteCa);
      const epson = await testEpson({ beschreibung: "BSI-K-TR-0999-2026", zertifikat: fremd });
      epson.stelle(() => l.jetzt);
      const geraet = { host: "127.0.0.1", port: epson.port, geraet: "local_TSE", name: "Geliehen", umgebung: "echt" as const };
      await expect(l.kasse.legeEpsonTseAn(lea.id, geraet)).rejects.toThrow("gehört nicht zu dieser TSE");
      await epson.schliesse();
    });

    it("bekommt keine Kasse, wenn sie mit einem anderen Schlüssel signiert als dem in ihrem Zertifikat; der Versuch steht fest", async () => {
      const { id } = await neueTse();
      const [tssId] = [...l.fiskaly.tss.keys()].slice(-1);
      l.fiskaly.tss.get(tssId!)!.signiertMit = fiskalySchluessel();
      await expect(neueKasse(id)).rejects.toThrow("passt nicht zu ihrem Zertifikat");
      expect(await l.sql`select anlass, gelungen, fehler from openbuch_ladenkasse_tse_pruefungen where tse_id = ${id}`).toMatchObject([
        { anlass: "kasse", gelungen: false, fehler: expect.stringContaining("passt nicht zu ihrem Zertifikat") },
      ]);
      expect(await l.kasse.alleKassen()).toHaveLength(1);
    });

    it("signiert im laufenden Betrieb plötzlich mit einem anderen Schlüssel: Der Beleg gilt als unsigniert, mit Ausfall", async () => {
      await verkaufe(l, [{ artikelId: l.brot }]);
      for (const tss of l.fiskaly.tss.values()) tss.signiertMit = fiskalySchluessel();
      const id = await erfasse(l, [{ artikelId: l.brot }]);
      await bar(id);
      expect((await l.kasse.ladeKassenbon(id)).tse).toBeNull();
      expect(await l.kasse.listeAusfaelle()).toMatchObject([
        { ende: null, belege: 1, gruende: [{ text: "Die Signatur der TSE passt nicht zu ihrem Zertifikat." }] },
      ]);
    });
  });

  describe("eine Anfrage, die die TSE nicht annimmt", () => {
    it("ist kein Ausfall: Die Kasse verkauft nicht, und der Verkauf geht weiter, sobald der Zugang stimmt", async () => {
      l.fiskaly.stoere((a) => (nurTx(a.pfad) ? { art: "status", status: 400, code: "E_FAILED_SCHEMA_VALIDATION" } : undefined));
      const id = await erfasse(l, [{ artikelId: l.brot }]);
      await expect(bar(id)).rejects.toThrow("Nimm noch kein Geld an");
      expect(await zahl("bons")).toBe(0);
      expect(await zahl("ausfaelle")).toBe(0);
      expect(await zahl("zahlversuche")).toBe(0);
      l.fiskaly.stoere(null);
      await bar(id);
      await echterBeleg(l, id);
    });

    it.each([
      ["E_CERTIFICATE_EXPIRED", "Das Zertifikat der TSE ist abgelaufen"],
      ["E_TSS_DISABLED", "bei fiskaly abgeschaltet"],
    ])("auch nicht, wenn ihr Ende abzusehen war: %s", async (code, grund) => {
      await verkaufe(l, [{ artikelId: l.brot }]);
      const [alteTss] = [...l.fiskaly.tss.keys()];
      l.fiskaly.stoere((a) => (nurTx(a.pfad) && a.pfad.includes(alteTss!) ? { art: "status", status: 423, code } : undefined));
      const id = await erfasse(l, [{ artikelId: l.brot }]);
      await expect(bar(id)).rejects.toThrow(grund);
      await expect(bar(id)).rejects.toThrow("Nimm noch kein Geld an");
      expect([await zahl("bons"), await zahl("ausfaelle")]).toEqual([1, 0]);
      expect((await l.kasse.kassenHinweise(l.jetzt)).filter((h) => h.art === "unsigniert")).toMatchObject([
        {
          dringend: true,
          text: expect.stringMatching(new RegExp(`Kasse „Tresen“, Beleg 2 lässt sich nicht signieren, kassiert ist er noch nicht: .*${grund}`)),
        },
      ]);
      // Mit einer neuen TSE geht es weiter
      const { id: tseId } = await neueTse();
      await l.kasse.wechsleTse(lea.id, { id: l.kasseId, tseId }, l.jetzt);
      await verkaufe(l, [{ artikelId: l.brot }]);
    });

    it("steht sofort in der Übersicht und im Paket, wenn sie erst das Ende ablehnt und das Geld schon da ist", async () => {
      const id = await erfasse(l, [{ artikelId: l.brot }]);
      await expect.poll(async () => (await beiFiskaly(l, id))?.state).toBe("ACTIVE");
      l.fiskaly.stoere((a) => (a.state === "FINISHED" ? { art: "status", status: 403 } : undefined));
      await expect(bar(id)).rejects.toThrow("Erfasst ist er, sein Beleg entsteht, sobald sie wieder annimmt");
      const hinweise = async () => (await l.kasse.kassenHinweise(l.jetzt)).filter((h) => h.art === "unsigniert").map((h) => h.text);
      const text = /Beleg 1 ist bezahlt \(4,20.€\) und noch nicht signiert: fiskaly lehnt ab \(403\)/;
      expect(await hinweise()).toEqual([expect.stringMatching(text)]);
      const zeitraum = { kasseId: l.kasseId, von: "2027-01-01", bis: "2027-01-31" };
      const abschnitt = async () =>
        (await l.kasse.bereiteExportVor(lea.id, zeitraum, l.jetzt)).besonderheiten.find((b) => b.titel === "Vorgänge ohne Beleg")?.zeilen;
      expect(await abschnitt()).toEqual([expect.stringMatching(text)]);
      l.fiskaly.stoere(null);
      await l.kasse.setzeFort(lea, l.kasseId, l.jetzt);
      expect([await hinweise(), await abschnitt()]).toEqual([[], undefined]);
    });

    it("hält beim Anlegen einer Kasse und beim Wechsel der TSE auf: Die alte bleibt dran", async () => {
      const davor = await verkaufe(l, [{ artikelId: l.brot }]);
      const epson = await testEpson({ beschreibung: "BSI-K-TR-0999-2026", aussteller: bekannteCa, zustand: "INITIALIZED" });
      epson.stelle(() => l.jetzt);
      const geraet = { host: "127.0.0.1", port: epson.port, geraet: "local_TSE", name: "Drucker", umgebung: "echt" as const };
      // Die PIN für die Uhr stimmt nicht: Es fällt auf, bevor die Kasse an dieser TSE hängt, und nicht erst beim Verkaufen
      const { id } = await l.kasse.legeEpsonTseAn(lea.id, { ...geraet, pins: { adminPin: "11111", timeAdminPin: "33333" } });
      const falsch = l.kasse.wechsleTse(lea.id, { id: l.kasseId, tseId: id, adminPin: "11111" }, l.jetzt);
      await expect(falsch).rejects.toThrow("PIN der TSE stimmt nicht");
      const { host, port, geraet: name } = geraet;
      await l.kasse.aendereTseZugang(lea.id, { id, neu: { host, port, geraet: name, timeAdminPin: "22222" } }, l.jetzt);
      epson.stoere((f) => (f === "StartTransaction" ? "TSE1_ERROR_CLIENT_NOT_REGISTERED" : undefined));
      await expect(l.kasse.wechsleTse(lea.id, { id: l.kasseId, tseId: id, adminPin: "11111" }, l.jetzt)).rejects.toThrow();
      const [kasse] = await l.kasse.alleKassen();
      expect(kasse!.tse.id).toBe(l.tseId);
      expect(await zahl("ausfaelle")).toBe(0);
      // Der Versuch steht fest, und die Kasse verkauft an der alten TSE weiter
      expect(await l.sql`select anlass, gelungen from openbuch_ladenkasse_tse_pruefungen where tse_id = ${id}`).toMatchObject([
        { anlass: "wechsel", gelungen: false },
        { anlass: "wechsel", gelungen: false },
      ]);
      expect((await echterBeleg(l, await verkaufe(l, [{ artikelId: l.brot }]))).nummer).toBe((await l.kasse.ladeKassenbon(davor)).nummer + 1);
      epson.stoere(null);
      await l.kasse.wechsleTse(lea.id, { id: l.kasseId, tseId: id, adminPin: "11111" }, l.jetzt);
      expect(await l.kasse.letzteAbschluesse(l.kasseId)).toMatchObject([{ zNummer: 1 }]);
      await verkaufe(l, [{ artikelId: l.brot }]);
      await epson.schliesse();
    });
  });

  describe("eine Transaktion, die jemand bei fiskaly beendet, ehe die Kasse es tut", () => {
    /** Ein eigener Aufruf mit dem Zugang des Inhabers, an OpenBuch vorbei */
    const fremd = async (body: { state: string; schema?: object }, nur?: string) => {
      for (const [tssId, tss] of l.fiskaly.tss)
        for (const [id, tx] of tss.transaktionen)
          if (tx.state === "ACTIVE" && (nur === undefined || id === nur)) {
            const url = new URL(`https://kassensichv-middleware.fiskaly.com/api/v2/tss/${tssId}/tx/${id}?tx_revision=${tx.revision + 1}`);
            const init = { method: "PUT", headers: { authorization: "Bearer token" }, body: JSON.stringify({ ...body, client_id: tx.kasse }) };
            expect((await l.fiskaly.fetch(url, init)).status).toBe(200);
          }
    };
    const raw = (daten: string) => ({ raw: { process_type: "Kassenbeleg-V1", process_data: Buffer.from(daten).toString("base64") } });
    const laeuft = (n: number) => expect.poll(async () => (await l.sql`select 1 from openbuch_ladenkasse_tse_schritte where gelungen`).length).toBe(n);

    it.each([
      ["abgebrochen", { state: "CANCELLED", schema: raw("AVBelegabbruch^0.00_0.00_0.00_0.00_0.00^") }],
      ["beendet", { state: "FINISHED", schema: raw("Beleg^0.01_0.00_0.00_0.00_0.00^0.01:Bar") }],
      ["geändert", { state: "ACTIVE", schema: raw("AVBelegabbruch^0.00_0.00_0.00_0.00_0.00^") }],
    ])("bekommt eine neue: %s, und der Verkauf ist trotzdem signiert", async (wort, body) => {
      const id = await erfasse(l, [{ artikelId: l.brot }]);
      await laeuft(1);
      await fremd(body);
      await bar(id);
      await echterBeleg(l, id);
      expect(await zahl("ausfaelle")).toBe(0);
      await l.kasse.schliesseAb(lea, { kasseId: l.kasseId }, l.jetzt);
      const { besonderheiten } = await l.kasse.bereiteExportVor(lea.id, { kasseId: l.kasseId, von: "2027-01-01", bis: "2027-01-31" }, l.jetzt);
      const zeilen = besonderheiten.find(({ titel }) => titel.includes("außerhalb von OpenBuch beendet"))!.zeilen;
      expect(zeilen).toEqual([
        expect.stringMatching(new RegExp(`^Beleg 1 vom 04\\.01\\.2027, Vorgang 2 der TSE: Diesen Vorgang hat jemand bei fiskaly ${wort}, nicht OpenBuch\\.`)),
      ]);
    });

    it("fällt auch auf, wenn fiskaly nicht sagt, was es signiert hat", async () => {
      const id = await erfasse(l, [{ artikelId: l.brot }]);
      await laeuft(1);
      await fremd({ state: "FINISHED", schema: raw("Beleg^0.01_0.00_0.00_0.00_0.00^0.01:Bar") });
      const original = l.fiskaly.fetch;
      l.fiskaly.fetch = async (url, init) => {
        const antwort = await original(url, init);
        if (init.method !== "GET" || !String(url).includes("/tx/")) return antwort;
        const { schema: _, ...rest } = (await antwort.json()) as Record<string, unknown>;
        return Response.json(rest);
      };
      await bar(id);
      l.fiskaly.fetch = original;
      await echterBeleg(l, id);
      expect(await zahl("ausfaelle")).toBe(0);
    });

    it("bringt auch dem nichts, der jede neue gleich wieder abbricht: kein Beleg, kein Ausfall, und danach ist er signiert", async () => {
      const id = await erfasse(l, [{ artikelId: l.brot }]);
      await laeuft(1);
      const original = l.fiskaly.fetch;
      l.fiskaly.fetch = async (url, init) => {
        if (init.method === "PUT" && String(init.body).includes("FINISHED")) {
          l.fiskaly.fetch = original;
          await fremd({ state: "CANCELLED", schema: raw("AVBelegabbruch^0.00_0.00_0.00_0.00_0.00^") });
          l.fiskaly.fetch = stoerer;
        }
        return original(url, init);
      };
      const stoerer = l.fiskaly.fetch;
      await expect(bar(id)).rejects.toThrow("Diesen Vorgang hat jemand bei fiskaly abgebrochen, nicht OpenBuch. Erfasst ist er");
      expect([await zahl("bons"), await zahl("ausfaelle")]).toEqual([0, 0]);
      l.fiskaly.fetch = original;
      await l.kasse.setzeFort(lea, l.kasseId, l.jetzt);
      await echterBeleg(l, id);
      expect(await zahl("ausfaelle")).toBe(0);
    });
  });

  it("schickt der TSE nie eine Kennung aus dem Browser, auch wenn sich dort jemand seine eigene ausdenkt", async () => {
    const v1 = () => `${crypto.randomUUID().slice(0, 14)}1${crypto.randomUUID().slice(15)}`;
    const id = await erfasse(l, [{ artikelId: l.brot }], v1());
    await bar(id);
    await echterBeleg(l, id);
    const { vorgangId } = await l.kasse.bewege(lea, { id: v1(), kasseId: l.kasseId, art: "einlage", betrag: 10_00 }, l.jetzt);
    await echterBeleg(l, vorgangId);
    expect(await zahl("ausfaelle")).toBe(0);
    for (const gesehen of [id, vorgangId]) {
      expect(await beiFiskaly(l, gesehen)).toMatchObject({ state: "FINISHED" });
      expect(l.fiskaly.anfragen.some((a) => a.pfad.includes(gesehen))).toBe(false);
    }
  });

  it("macht aus einem langsamen Aufruf keinen Dauerausfall: Der nächste Verkauf hat wieder die volle Zeit", async () => {
    l.fiskaly.stoere((a) => (nurTx(a.pfad) ? { art: "stumm" } : undefined));
    const ohne = await erfasse(l, [{ artikelId: l.brot }]);
    await bar(ohne);
    expect((await l.kasse.ladeKassenbon(ohne)).tse).toBeNull();
    l.fiskaly.stoere((a) => (nurTx(a.pfad) ? { art: "langsam", ms: 2_500 } : undefined));
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect((await l.kasse.listeAusfaelle())[0]!.ende).not.toBeNull();
  });

  it("nennt jeden Grund eines Ausfalls, nicht nur den ersten, und am Beleg den eigenen", async () => {
    l.fiskaly.stoere((a) => (nurTx(a.pfad) ? { art: "status", status: 503 } : undefined));
    await bar(await erfasse(l, [{ artikelId: l.brot }]));
    stelle(l, "2027-01-04", "11:00");
    l.fiskaly.stoere((a) => (nurTx(a.pfad) ? { art: "status", status: 423, code: "E_TSS_DEFECTIVE" } : undefined));
    await bar(await erfasse(l, [{ artikelId: l.brot }]));
    const [ausfall] = await l.kasse.listeAusfaelle();
    expect(ausfall!.gruende.map((g) => g.text)).toEqual([expect.stringContaining("überlastet"), "Die TSE ist bei fiskaly als defekt gemeldet."]);
    expect(ausfall!.gruende[1]!.seit.getTime()).toBeGreaterThanOrEqual(l.jetzt.getTime());
    const { belege } = await l.kasse.listeBelege({ seite: 0 });
    expect(belege.map((b) => b.ausfall)).toEqual(["Die TSE ist bei fiskaly als defekt gemeldet.", expect.stringContaining("überlastet")]);
    const [{ kasse, tse }] = (await l.kasse.alleKassen()) as [Awaited<ReturnType<typeof l.kasse.alleKassen>>[number]];
    expect((await l.kasse.kassenStand(kasse, tse.umgebung, l.jetzt)).ausfall?.grund).toBe("Die TSE ist bei fiskaly als defekt gemeldet.");
  });

  describe("neuer Zugang zur TSE", () => {
    const aendere = (neu: { apiKey: string; apiSecret: string }) => l.kasse.aendereTseZugang(lea.id, { id: l.tseId, neu }, l.jetzt);
    const ciphertext = async () => (await l.sql<{ c: string }[]>`select encode(ciphertext, 'hex') as c from openbuch_ladenkasse_tse`)[0]!.c;

    it("gilt erst nach einer gelungenen Signatur für jede Kasse", async () => {
      await verkaufe(l, [{ artikelId: l.brot }]);
      const davor = await ciphertext();
      await expect(aendere({ apiKey: l.fiskaly.apiKey, apiSecret: "falsch" })).rejects.toThrow("API-Key und API-Secret nicht");
      l.fiskaly.stoere((a) => (nurTx(a.pfad) ? { art: "status", status: 403 } : undefined));
      await expect(aendere(zugang())).rejects.toThrow();
      expect(await ciphertext()).toBe(davor);
      l.fiskaly.stoere(null);
      await aendere(zugang());
      expect(await ciphertext()).not.toBe(davor);
      expect(await l.sql`select anlass, gelungen from openbuch_ladenkasse_tse_pruefungen where anlass = 'zugang' order by gelungen`).toMatchObject([
        { gelungen: false },
        { gelungen: true },
      ]);
      await verkaufe(l, [{ artikelId: l.brot }]);
    });

    it("führt nie zu einer anderen TSE", async () => {
      const [tss] = [...l.fiskaly.tss.values()];
      const andere = testschluessel();
      Object.assign(tss!, { schluessel: andere, zertifikat: testzertifikat(andere.oeffentlich, bekannteCa) });
      await expect(aendere(zugang())).rejects.toThrow("Dahinter steckt eine andere TSE");
    });
  });

  it("verkauft mit einem anderen HABEN_ENCRYPTION_KEY nichts, und ein Ausfall ist das nicht", async () => {
    const umgebung = gesamteUmgebung();
    const id = await erfasse(l, [{ artikelId: l.brot }]);
    const schluessel = umgebung.HABEN_ENCRYPTION_KEY;
    try {
      umgebung.HABEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
      await expect(bar(id)).rejects.toThrow("Zugang nicht mehr lesen");
      expect([await zahl("bons"), await zahl("ausfaelle"), await zahl("zahlversuche")]).toEqual([0, 0, 0]);
    } finally {
      umgebung.HABEN_ENCRYPTION_KEY = schluessel;
    }
    await bar(id);
    await echterBeleg(l, id);
  });

  it("nimmt keine zurückgestellte Uhr: kein Verkauf an einem Tag vor dem letzten, und am selben Tag steht die Zeit der TSE daneben", async () => {
    await verkaufe(l, [{ artikelId: l.brot }]);
    const tseUhr = new Date(l.jetzt);
    l.fiskaly.stelle(() => tseUhr);
    stelle(l, "2027-01-04", "08:00");
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect(await l.kasse.kassenHinweise(tseUhr)).toEqual(
      expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining("lagen die Uhren") })]),
    );
    stelle(l, "2027-01-03");
    await expect(erfasse(l, [{ artikelId: l.brot }])).rejects.toThrow("Die Uhr des Servers geht nach");
    stelle(l, "2027-01-05");
    await l.kasse.schliesseVergessene(l.jetzt);
    stelle(l, "2027-01-03");
    await expect(erfasse(l, [{ artikelId: l.brot }])).rejects.toThrow("Die Uhr des Servers geht nach");
  });

  it("verkauft neben einer echten Kasse nichts an einer Testkasse", async () => {
    l.fiskaly.stoere(null);
    const test = await testEpson();
    test.stelle(() => l.jetzt);
    const { id: tseId } = await l.kasse.legeEpsonTseAn(lea.id, { host: "127.0.0.1", port: test.port, geraet: "local_TSE", name: "Probe", umgebung: "test" });
    const { id: kasseId } = await l.kasse.legeKasseAn(lea.id, { tseId, adminPin: test.tse.pins!.admin, name: "Probe", art: "pc" }, l.jetzt);
    const position = { id: crypto.randomUUID(), was: { art: "artikel" as const, artikelId: l.brot } };
    await expect(l.kasse.erfasse(lea, { kasseId, vorgangId: crypto.randomUUID(), position }, l.jetzt)).rejects.toThrow("verkauft die Testkasse nichts mehr");
    const probe = (await l.kasse.alleKassen()).find((k) => k.kasse.id === kasseId)!;
    expect((await l.kasse.kassenStand(probe.kasse, probe.tse.umgebung, l.jetzt)).problem).toContain("verkauft die Testkasse nichts mehr");
    await test.schliesse();
  });
});
