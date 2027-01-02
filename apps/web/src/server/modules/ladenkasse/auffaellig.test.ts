import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { fangeKartenAb, SUMUP_GERAET, SUMUP_TESTZUGANG, type TestKarten, testKarten } from "./test/karte.ts";
import { echterBeleg, erfasse, eroeffne, laden, lea, stelle, verkaufe } from "./test/laden.ts";

/* Was ein Prüfer sonst suchen müsste: Es steht als Hinweis beim Inhaber und in der LIESMICH.txt des Pakets, weglassen lässt es sich nicht */

describe.skipIf(!testDatabaseUrl)("Auffälliges an der Ladenkasse (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  const offen = { karten: null as unknown as TestKarten, zurueck: () => {} };
  beforeEach(async () => {
    offen.karten = testKarten();
    offen.zurueck = fangeKartenAb(offen.karten);
    await eroeffne(l);
  }, 60_000);
  afterEach(() => offen.zurueck());

  const januar = () => ({ kasseId: l.kasseId, von: "2027-01-01", bis: "2027-01-31" });
  const abschluss = () => l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: null }, l.jetzt);
  const vorschau = async () => (await l.kasse.bereiteExportVor(lea.id, januar(), l.jetzt)).besonderheiten;
  const abschnitt = async (titel: string) => (await vorschau()).find((b) => b.titel.startsWith(titel))?.zeilen ?? [];
  const hinweise = async (art: string) => (await l.kasse.kassenHinweise(l.jetzt)).filter((h) => h.art === art).map((h) => h.text);
  async function paket() {
    const teile: Uint8Array[] = [];
    for await (const teil of (await l.kasse.finanzamtPaket(januar(), l.jetzt)).strom) teile.push(teil);
    const dateien = unzipSync(new Uint8Array(Buffer.concat(teile)));
    return { liesmich: strFromU8(dateien["LIESMICH.txt"]!), namen: Object.keys(dateien) };
  }

  it("sagt im Paket, dass ein Tag offen ist und was der TSE fehlt, und mahnt den Tag nach 24 Stunden an", async () => {
    await verkaufe(l, [{ artikelId: l.brot }]);
    await abschluss();
    stelle(l, "2027-01-05");
    await verkaufe(l, [{ artikelId: l.brot }]);
    l.fiskaly.stoere((a) => (a.pfad.includes("/tx/") ? { art: "status", status: 503 } : undefined));
    const ohne = await erfasse(l, [{ artikelId: l.kerze }]);
    await l.kasse.bezahle(lea.id, { vorgangId: ohne, zahlart: "bar", summe: 9_90 }, l.jetzt);
    expect(await hinweise("offen")).toEqual([]);
    stelle(l, "2027-02-20");
    expect(await hinweise("offen")).toEqual([expect.stringContaining("vom 05.01.2027 an der Kasse „Tresen“ ist noch offen")]);
    // Ohne die Vorschau geholt, damit niemand vorher gesichert hat: Auch dann steht es in der Datei
    const { liesmich, namen } = await paket();
    expect(namen.some((name) => name.startsWith("tse/"))).toBe(false);
    expect(liesmich).not.toContain("tse/ ");
    expect(liesmich).toContain("Die neuesten Aufzeichnungen der TSE „TSE Laden“ liegen noch nicht im Archiv");
    expect(liesmich).toContain("Kassentag 2 vom 05.01.2027 ist noch offen. In diesem Export fehlen 2 Belege");
    expect(liesmich).toMatch(/AUSFÄLLE DER TSE\r\n- 05\.01\.2027, 10:00 bis jetzt, TSE „TSE Laden“, 1 Beleg ohne Signatur/);
    l.fiskaly.stoere(null);
    await l.kasse.sichereTse(lea.id, l.tseId, undefined, l.jetzt);
    const danach = await paket();
    expect(danach.namen.some((name) => name.startsWith("tse/"))).toBe(true);
    expect(danach.liesmich).toContain("tse/      Aufzeichnungen der Technischen");
  });

  it("merkt, wenn die TSE Vorgänge kennt, die OpenBuch nicht hat, etwa nach einer eingespielten älteren Sicherung", async () => {
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect(await hinweise("luecke")).toEqual([]);
    const [tss] = [...l.fiskaly.tss.values()];
    const davor = [...tss!.transaktionen.values()].at(-1)!;
    for (let i = 1; i <= 5; i++) tss!.transaktionen.set(crypto.randomUUID(), { ...davor, nummer: davor.nummer + i });
    tss!.zaehler += 10;
    stelle(l, "2027-01-04", "12:00");
    await verkaufe(l, [{ artikelId: l.brot }]);
    await abschluss();
    expect(await hinweise("luecke")).toEqual([expect.stringContaining("hat 5 Vorgänge aufgezeichnet, die OpenBuch nicht kennt")]);
    expect(await abschnitt("Vorgänge der TSE")).toEqual([expect.stringContaining("5 Vorgänge zwischen Nummer")]);
  });

  it("hält einen Aufruf ohne Antwort nicht für einen fremden Vorgang", async () => {
    await verkaufe(l, [{ artikelId: l.brot }]);
    // fiskaly beginnt den Vorgang, nur die Antwort kommt nie an
    l.fiskaly.stoere((a) => (a.pfad.includes("/tx/") ? { art: "danach_stumm" } : undefined));
    const ohne = await erfasse(l, [{ artikelId: l.brot }]);
    await l.kasse.bezahle(lea.id, { vorgangId: ohne, zahlart: "bar", summe: 4_20 }, l.jetzt);
    l.fiskaly.stoere(null);
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect(await hinweise("luecke")).toEqual([]);
  });

  it("nennt Uhren von Kasse und TSE, die mehr als fünf Minuten auseinandergehen", async () => {
    l.fiskaly.stelle(() => new Date(l.jetzt.getTime() + 4 * 60_000));
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect(await hinweise("uhr")).toEqual([]);
    l.fiskaly.stelle(() => new Date(l.jetzt.getTime() + 20 * 24 * 60 * 60_000));
    await verkaufe(l, [{ artikelId: l.brot }]);
    await abschluss();
    expect(await hinweise("uhr")).toEqual([expect.stringContaining("Bei 1 Beleg lagen die Uhren")]);
    expect(await abschnitt("Uhren")).toEqual([expect.stringContaining("mit bis zu 28800 Minuten Unterschied")]);
  });

  it("nimmt Karte ohne das verbundene Gerät nur mit Grund; Grund und Entscheidung des Kassierers stehen beim Abschluss", async () => {
    await l.kasse.verbindeKartengeraet(lea.id, { kasseId: l.kasseId, geraet: SUMUP_GERAET, zugang: SUMUP_TESTZUGANG }, l.jetzt);
    const vonHand = await erfasse(l, [{ artikelId: l.brot }]);
    const karte = { vorgangId: vonHand, zahlart: "karte" as const, summe: 4_20 };
    await expect(l.kasse.bezahle(lea.id, karte, l.jetzt)).rejects.toMatchObject({ felder: ["ohneGeraet"] });
    await l.kasse.bezahle(lea.id, { ...karte, ohneGeraet: "Akku leer, altes Gerät benutzt" }, l.jetzt);
    await echterBeleg(l, vonHand);
    offen.karten.kunde = "zahlt";
    const echt = await erfasse(l, [{ artikelId: l.brot }]);
    expect(await l.kasse.starteKartenzahlung(lea.id, { id: crypto.randomUUID(), vorgangId: echt, summe: 4_20 }, l.jetzt)).toMatchObject({ stand: "bezahlt" });
    offen.karten.kunde = "wartet";
    offen.karten.netz = "verloren";
    const behauptet = await erfasse(l, [{ artikelId: l.kerze }]);
    const id = crypto.randomUUID();
    await l.kasse.starteKartenzahlung(lea.id, { id, vorgangId: behauptet, summe: 9_90 }, l.jetzt);
    await l.kasse.entscheideKartenzahlung(lea.id, { id, bezahlt: true }, l.jetzt);
    const gruende = [
      { nummer: 1, bediener: "Lea Muster", grund: "Akku leer, altes Gerät benutzt" },
      { nummer: 3, bediener: "Lea Muster", grund: expect.stringContaining("der Kassierer hat am Gerät nachgesehen") },
    ];
    expect(await l.kasse.letzteKartenOhneGeraet(l.kasseId, l.jetzt)).toMatchObject(gruende);
    await abschluss();
    expect(await abschnitt("Karte ohne")).toHaveLength(2);
  });
});
