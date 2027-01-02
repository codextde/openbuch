import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pruefeSignatur, tseSeriennummer } from "../signatur/pruefen.ts";
import { testaussteller, testschluessel, testzertifikat } from "../test/signieren.ts";
import { richteFiskalyEin, zufallszeichen } from "./fiskaly-einrichten.ts";
import { type FiskalyZugang, fiskalyAnfrage, meldeAn } from "./fiskaly-http.ts";
import { fiskalyVerbindung } from "./fiskaly.ts";
import { beginntMitDaten, EIGENE_EINTRAEGE, fangeFiskalyAb, testFiskaly } from "../test/fiskaly.ts";
import { zertifikatBis } from "./zertifikat.ts";

const DATEN = { art: "Kassenbeleg-V1", daten: "Beleg^4.05_3.00_0.00_0.00_0.00^7.05:Bar" };
const kasse = { id: "0c0a5b0e-4a31-4c5c-8f1c-2f6a0f0f7a01", seriennummer: "OB-7K2M9QX4" };
const grenze = (ms = 5_000) => AbortSignal.timeout(ms);

describe("fiskaly SIGN DE", () => {
  const tssId = crypto.randomUUID();
  const zugang = (): FiskalyZugang => ({ apiKey: "key_live", apiSecret: "test_secret", adminPin: zufallszeichen(8) });
  const lauf = { fiskaly: testFiskaly({ umgebung: "LIVE" }), zurueck: () => {}, gemerkt: [] as FiskalyZugang[] };
  const vorgang = () => ({ id: crypto.randomUUID(), kasseId: kasse.id, seriennummer: kasse.seriennummer });

  beforeEach(() => {
    lauf.fiskaly = testFiskaly({ umgebung: "LIVE" });
    lauf.gemerkt = [];
    lauf.zurueck = fangeFiskalyAb(lauf.fiskaly);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    lauf.zurueck();
  });

  const merke = (z: FiskalyZugang) => Promise.resolve(void lauf.gemerkt.push(z));
  async function bereit() {
    const z = zugang();
    await richteFiskalyEin(z, tssId, merke);
    const tse = fiskalyVerbindung(z, tssId, { exportWarten: 1 });
    await tse.meldeKasseAn(kasse);
    return { tse, z };
  }

  it("nennt die Umgebung des Zugangs und lehnt einen falschen ab", async () => {
    expect((await meldeAn(zugang(), grenze())).umgebung).toBe("echt");
    await expect(meldeAn({ apiKey: "key_live", apiSecret: "falsch" }, grenze())).rejects.toThrow("API-Key und API-Secret nicht");
  });

  it("richtet die TSE ein, merkt sich vorher die PUK und macht nach einem Abbruch dort weiter", async () => {
    const z = zugang();
    // Der Schritt nach dem Anlegen scheitert
    lauf.fiskaly.stoere((a) => (a.pfad.endsWith("/admin") ? { art: "status", status: 503 } : undefined));
    await expect(richteFiskalyEin(z, tssId, merke)).rejects.toThrow("überlastet");
    expect(lauf.gemerkt).toHaveLength(1);
    lauf.fiskaly.stoere(null);
    await richteFiskalyEin(lauf.gemerkt[0]!, tssId, merke);
    expect(lauf.fiskaly.tss.size).toBe(1);
    expect(lauf.fiskaly.anfragen.filter((a) => a.method === "PUT" && a.pfad === `/tss/${tssId}`)).toHaveLength(1);
    // Noch einmal ändert nichts mehr
    await richteFiskalyEin(lauf.gemerkt[0]!, tssId, merke);
    const stand = await fiskalyVerbindung(z, tssId).stand();
    expect(stand).toMatchObject({ umgebung: "echt", bereit: true, zertifikatBis: "2031-12-31", bsiId: "0000-2026" });
    expect(stand.seriennummer).toBe(tseSeriennummer(stand.schluessel));
  });

  it("meldet eine Kasse auch beim zweiten Versuch an", async () => {
    const { tse } = await bereit();
    await tse.meldeKasseAn(kasse);
    await expect(tse.meldeKasseAn({ ...kasse, seriennummer: "OB-ANDERE22" })).rejects.toThrow("409");
  });

  it("nennt eine falsche Admin-PIN beim Namen und versucht sie nur einmal: Nach fünf sperrt fiskaly sie", async () => {
    const { z } = await bereit();
    const fremd = fiskalyVerbindung({ ...z, adminPin: "ANDEREPIN2" }, tssId);
    const vorher = lauf.fiskaly.anfragen.length;
    await expect(fremd.meldeKasseAn({ id: crypto.randomUUID(), seriennummer: "OB-NEUEKASSE1" })).rejects.toMatchObject({
      message: expect.stringContaining("nimmt die Admin-PIN dieser TSE nicht an"),
      abgelehnt: true,
    });
    expect(lauf.fiskaly.anfragen.slice(vorher).filter((a) => a.pfad.endsWith("/admin/auth"))).toHaveLength(1);
  });

  it("bekommt auf dieselbe Anfrage dieselbe Antwort, wie beim echten fiskaly, ohne dass die TSE noch einmal signiert", async () => {
    const { tse } = await bereit();
    const v = vorgang();
    const start = await tse.starte(v, grenze());
    expect(await tse.starte(v, grenze())).toMatchObject({ transaktion: start.transaktion, zeit: start.zeit });
    const ende = await tse.beende(v, start, DATEN, grenze());
    expect(await tse.beende(v, start, DATEN, grenze())).toMatchObject({ zaehler: ende.zaehler, signatur: ende.signatur, nachgeholt: false });
    expect(lauf.fiskaly.tss.get(tssId)!.zaehler).toBe(EIGENE_EINTRAEGE + 2);
  });

  it("signiert genau den Datensatz der Kasse, und die Signatur stimmt", async () => {
    const { tse } = await bereit();
    const v = vorgang();
    const start = await tse.starte(v, grenze());
    const ende = await tse.beende(v, start, DATEN, grenze());
    const stand = await tse.stand();
    expect(
      pruefeSignatur({
        kasse: kasse.seriennummer,
        vorgangsdaten: ende.vorgangsdaten,
        transaktion: ende.transaktion,
        zaehler: ende.zaehler,
        start: ende.startzeit.toISOString(),
        ende: ende.zeit.toISOString(),
        algorithmus: stand.algorithmus,
        zeitformat: stand.zeitformat,
        signatur: ende.signatur,
        schluessel: stand.schluessel,
      }),
    ).toBe("gueltig");
    expect(lauf.fiskaly.tss.get(tssId)!.transaktionen.get(v.id)!.raw!.process_type).toBe("Kassenbeleg-V1");
  });

  it.each([
    { status: 429, code: "", grund: "fiskaly ist gerade überlastet (429)." },
    { status: 503, code: "", grund: "fiskaly ist gerade überlastet (503)." },
    { status: 400, code: "E_TX_LIMIT_REACHED", grund: "Bei fiskaly sind zu viele Vorgänge offen." },
    { status: 400, code: "E_TSS_DEFECTIVE", grund: "Die TSE ist bei fiskaly als defekt gemeldet." },
  ])("hält es für einen Ausfall, nicht für eine Ablehnung: $status $code", async ({ status, code, grund }) => {
    const { tse } = await bereit();
    lauf.fiskaly.stoere((a) => (a.pfad.includes("/tx/") ? { art: "status", status, code } : undefined));
    await expect(tse.starte(vorgang(), grenze())).rejects.toMatchObject({ message: grund, abgelehnt: false });
  });

  it("schickt zum Beginn weder Art noch Daten des Belegs, obwohl fiskaly sie annähme", async () => {
    const { tse, z } = await bereit();
    const v = vorgang();
    const start = await tse.starte(v, grenze());
    expect(lauf.fiskaly.tss.get(tssId)!.transaktionen.get(v.id)).toMatchObject({ state: "ACTIVE", revision: 1 });
    expect(lauf.fiskaly.tss.get(tssId)!.transaktionen.get(v.id)).not.toHaveProperty("raw");
    await tse.beende(v, start, DATEN, grenze());
    expect(beginntMitDaten(lauf.fiskaly.anfragen)).toEqual([]);

    // Der Nachbau nimmt es an wie das echte fiskaly und lässt den Vorgang offen; auffallen muss es hier
    const fremd = vorgang();
    const { token } = await meldeAn(z, grenze());
    const body = { state: "ACTIVE", client_id: kasse.id, schema: { raw: { process_type: DATEN.art, process_data: "QmVsZWc=" } } };
    const pfad = `/tss/${tssId}/tx/${fremd.id}?tx_revision=1`;
    expect(await fiskalyAnfrage({ method: "PUT", pfad, body, token, signal: grenze() })).toMatchObject({ state: "ACTIVE", revision: 1, schema: body.schema });
    expect(beginntMitDaten(lauf.fiskaly.anfragen)).toMatchObject([{ revision: 1 }]);
  });

  it("bekommt nach einer verlorenen Antwort dieselbe Signatur und keine zweite Transaktion", async () => {
    const { tse } = await bereit();
    const v = vorgang();
    lauf.fiskaly.stoere((a) => (a.method === "PUT" ? { art: "danach_stumm" } : undefined));
    await expect(tse.starte(v, grenze(50))).rejects.toThrow("antwortet nicht");
    lauf.fiskaly.stoere(null);
    const start = await tse.starte(v, grenze());
    lauf.fiskaly.stoere((a) => (a.method === "PUT" ? { art: "danach_stumm" } : undefined));
    await expect(tse.beende(v, start, DATEN, grenze(50))).rejects.toThrow("antwortet nicht");
    lauf.fiskaly.stoere(null);
    const ende = await tse.beende(v, start, DATEN, grenze());
    expect(ende).toMatchObject({ transaktion: start.transaktion, zaehler: EIGENE_EINTRAEGE + 2 });
    expect(lauf.fiskaly.tss.get(tssId)!.transaktionen.size).toBe(1);
    // Andere Beträge zum selben Vorgang nimmt weder fiskaly noch die Kasse
    await expect(tse.beende(v, start, { ...DATEN, daten: DATEN.daten.replace("7.05", "7.06") }, grenze())).rejects.toMatchObject({
      message: "Diesen Vorgang hat jemand bei fiskaly beendet, nicht OpenBuch.",
      verbraucht: true,
    });
  });

  it.each([
    [{ art: "status", status: 429, warten: 3 } as const, { wiederholen: true, warten: 3000 }],
    [{ art: "status", status: 503 } as const, { wiederholen: true, warten: 500 }],
    [{ art: "status", status: 423, code: "E_TSS_DISABLED" } as const, { abgelehnt: true, message: expect.stringContaining("bei fiskaly abgeschaltet") }],
    [
      { art: "status", status: 423, code: "E_CERTIFICATE_EXPIRED" } as const,
      { abgelehnt: true, message: expect.stringContaining("abgelaufen. Richte eine neue TSE ein") },
    ],
    [{ art: "status", status: 423, code: "E_TSS_DEFECTIVE" } as const, { abgelehnt: false, message: "Die TSE ist bei fiskaly als defekt gemeldet." }],
  ])("sagt, ob ein neuer Versuch lohnt: %o", async (stoerung, erwartet) => {
    const { tse } = await bereit();
    lauf.fiskaly.stoere((a) => (a.method === "PUT" ? stoerung : undefined));
    await expect(tse.starte(vorgang(), grenze())).rejects.toMatchObject(erwartet);
  });

  it("nennt einen Proxy auf dem Server, über den die Verbindung scheitert", async () => {
    const { tse } = await bereit();
    vi.stubEnv("HTTPS_PROXY", "http://127.0.0.1:9");
    lauf.zurueck();
    await expect(tse.starte(vorgang(), grenze())).rejects.toThrow("über den Proxy, der auf deinem Server eingestellt ist (HTTPS_PROXY)");
  });

  it("holt ein neues Token, wenn fiskaly das alte nicht mehr annimmt", async () => {
    const { tse } = await bereit();
    const einmal = { offen: true };
    lauf.fiskaly.stoere((a) => {
      if (a.pfad === "/auth" || !einmal.offen) return undefined;
      einmal.offen = false;
      return { art: "status", status: 401 };
    });
    expect((await tse.starte(vorgang(), grenze())).transaktion).toBe(1);
  });

  it("wartet auf den Export und lädt das TAR", async () => {
    const { tse } = await bereit();
    const v = vorgang();
    await tse.beende(v, await tse.starte(v, grenze()), DATEN, grenze());
    const erster = (await tse.exportiere(1))!;
    const tar = Buffer.from(erster.tar);
    expect(tar.subarray(257, 262).toString()).toBe("ustar");
    expect(tar.toString()).toContain(`1;FINISHED;${EIGENE_EINTRAEGE + 2};`);
    expect([erster.von, erster.bis]).toEqual([1, EIGENE_EINTRAEGE + 2]);
  });

  it("exportiert beim nächsten Mal nur, was dazugekommen ist", async () => {
    const { tse } = await bereit();
    const signiere = async () => {
      const v = vorgang();
      await tse.beende(v, await tse.starte(v, grenze()), DATEN, grenze());
    };
    await signiere();
    const naechster = EIGENE_EINTRAEGE + 3;
    expect(await tse.exportiere(naechster)).toBeNull();
    await signiere();
    const zweiter = (await tse.exportiere(naechster))!;
    expect([zweiter.von, zweiter.bis]).toEqual([naechster, naechster + 1]);
    expect(Buffer.from(zweiter.tar).toString()).toContain(`2;FINISHED;${EIGENE_EINTRAEGE + 4};`);
    expect(Buffer.from(zweiter.tar).toString()).not.toContain(`1;FINISHED;${EIGENE_EINTRAEGE + 2};`);
  });
});

describe("Ablauf eines Zertifikats", () => {
  it("liest beide Schreibweisen der Zeit und sagt sonst nichts", () => {
    // Selbst signiert für diesen Test, Schlüssel verworfen
    const echt =
      "MIIBRjCB7aADAgECAgEBMAoGCCqGSM49BAMCMBMxETAPBgNVBAMMCFRlc3QtVFNFMB4XDTI3MDEwMTIxMjc0N1oXDTMxMTIzMTIxMjc0N1owEzERMA8GA1UEAwwIVGVzdC1UU0UwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAARLeaYJ0EaGUISBrlB2h8Mgypt5PynsV5cB43raTDRLpEVp+jTLoj/iWU3zizJAsKZaevxjjkbzQcm3ij1ynyYuozIwMDAdBgNVHQ4EFgQUMTExdej9vk3NIdYklKtzf0k5CqowDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNIADBFAiEA47XP6GCq6T+t6q8qkaW0GVL0nzL5L7z/u042qjv0yuwCICFaENdt4U4JCLeOATvQZxkEcZTzFjBJ7tCsW7uTXEcG";
    expect(zertifikatBis(echt)).toBe("2031-12-31");
    expect(zertifikatBis(`-----BEGIN CERTIFICATE-----\n${echt}\n-----END CERTIFICATE-----\n`)).toBe("2031-12-31");
    expect(zertifikatBis(testzertifikat(testschluessel().oeffentlich, testaussteller(), { bis: "20301130" }))).toBe("2030-11-30");
    expect(zertifikatBis("")).toBeNull();
    expect(zertifikatBis("a2VpbiBaZXJ0aWZpa2F0")).toBeNull();
  });
});
