import { SCHON_ERFASST, VERKAUF_BEENDET } from "@haben/core";
import { beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { fangeKartenAb, SUMUP_GERAET, SUMUP_TESTZUGANG, testKarten } from "./test/karte.ts";
import { echterBeleg, erfasse, eroeffne, laden, lea, verkaufe } from "./test/laden.ts";
import { rechnung } from "./test/rechnung.ts";

/*
 * Die Antwort ging verloren, und der Kassierer schickt noch einmal: Dieselbe Anfrage ist still erledigt. Hat er vorher etwas
 * geändert, erfährt er, was festgehalten ist, und nie, es habe geklappt
 */

describe.skipIf(!testDatabaseUrl)("Dieselbe Kennung mit anderem Inhalt (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  beforeEach(() => eroeffne(l), 60_000);

  const belege = async () =>
    (
      await l.sql<
        { summe: number }[]
      >`select b.summe::int as summe from openbuch_ladenkasse_bons b join openbuch_ladenkasse_vorgaenge v on v.id = b.vorgang_id order by v.nummer`
    ).map((b) => b.summe);
  const schonErfasst = (text: RegExp) => ({ message: expect.stringMatching(text), felder: [SCHON_ERFASST] });
  const neu = () => crypto.randomUUID();

  it("Rechnung kassieren: erst 50, nach der verlorenen Antwort 69", async () => {
    const invoiceId = await rechnung();
    const id = neu();
    const kassiere = (betrag: number, kennung = id, auszahlen = false) =>
      l.kasse.kassiereRechnung(lea, { id: kennung, kasseId: l.kasseId, invoiceId, betrag, auszahlen }, l.jetzt);
    await kassiere(50_00);
    expect(await kassiere(50_00)).toEqual({ vorgangId: id });
    await expect(kassiere(69_00)).rejects.toMatchObject(schonErfasst(/^Beleg 1 steht schon fest: Rechnung .*, 50,00.€\. Deine Änderung ist nicht erfasst\.$/));
    await expect(kassiere(50_00, id, true)).rejects.toMatchObject({ felder: [SCHON_ERFASST] });
    await expect(l.kasse.kassiereRechnung(lea, { id, kasseId: l.kasseId, invoiceId: await rechnung(), betrag: 50_00 }, l.jetzt)).rejects.toMatchObject({
      felder: [SCHON_ERFASST],
    });
    expect(await belege()).toEqual([50_00]);
    // Zusätzlich erfasst oder nach dem Storno noch einmal: beides geht mit einer neuen Kennung
    await kassiere(69_00, neu());
    expect(await belege()).toEqual([50_00, 69_00]);
  });

  it("Geld bewegen: anderer Betrag, andere Art, andere Notiz", async () => {
    const id = neu();
    const bewege = (betrag: number, art: "einlage" | "entnahme" = "einlage", notiz = "Wechselgeld") =>
      l.kasse.bewege(lea, { id, kasseId: l.kasseId, art, betrag, notiz }, l.jetzt);
    await bewege(50_00);
    expect(await bewege(50_00)).toEqual({ vorgangId: id });
    await expect(bewege(69_00)).rejects.toMatchObject(schonErfasst(/^Beleg 1 steht schon fest: Privateinlage, 50,00.€, „Wechselgeld“\./));
    await expect(bewege(50_00, "entnahme")).rejects.toMatchObject({ felder: [SCHON_ERFASST] });
    await expect(bewege(50_00, "einlage", "Andere Notiz")).rejects.toMatchObject({ felder: [SCHON_ERFASST] });
    expect(await belege()).toEqual([50_00]);
  });

  it("auch wenn der erste Beleg noch fehlte: Es entsteht der erste, und die Änderung gilt nicht als erfasst", async () => {
    const id = neu();
    const bewege = (betrag: number) => l.kasse.bewege(lea, { id, kasseId: l.kasseId, art: "einlage", betrag }, l.jetzt);
    l.fiskaly.stoere((a) => (a.pfad.includes("/tx/") ? { art: "status", status: 400, code: "E_CLIENT_NOT_FOUND" } : undefined));
    await expect(bewege(50_00)).rejects.toThrow("Die TSE nimmt den Vorgang nicht an");
    l.fiskaly.stoere(null);
    await expect(bewege(69_00)).rejects.toMatchObject(schonErfasst(/50,00/));
    expect((await echterBeleg(l, id)).summe).toBe(50_00);
  });

  it("Storno: ein anderer Grund", async () => {
    const vorgangId = await verkaufe(l, [{ artikelId: l.brot }]);
    const id = neu();
    const storniere = (grund: string) => l.kasse.storniere(lea, { id, vorgangId, grund }, l.jetzt);
    await storniere("Vertippt");
    expect(await storniere("Vertippt")).toEqual({ vorgangId: id });
    await expect(storniere("Falscher Artikel")).rejects.toMatchObject(schonErfasst(/^Beleg 2 steht schon fest: Storno, 4,20.€, „Vertippt“\./));
    expect(await belege()).toEqual([4_20, -4_20]);
  });

  it("Zeile im Verkauf: andere Ware, Menge oder anderer Preis, auch gescannt", async () => {
    const [vorgangId, id] = [neu(), neu()];
    type Was = Parameters<typeof l.kasse.erfasse>[1]["position"]["was"];
    const nimm = (was: Was, menge = 1000, kennung = id) =>
      l.kasse.erfasse(lea, { kasseId: l.kasseId, vorgangId, position: { id: kennung, menge, was } }, l.jetzt);
    const brot = { art: "artikel", artikelId: l.brot } as const;
    await nimm(brot);
    await nimm(brot);
    await expect(nimm({ art: "artikel", artikelId: l.kerze })).rejects.toThrow("schon anders erfasst");
    await expect(nimm(brot, 2000)).rejects.toThrow("schon anders erfasst");
    await expect(nimm({ art: "frei", text: "Ei", betrag: 50, steuer: "ermaessigt" })).rejects.toThrow("schon anders erfasst");
    const scan = neu();
    await nimm({ art: "code", code: "4006381333931" }, 1000, scan);
    await nimm({ art: "code", code: "04006381333931" }, 1000, scan);
    await expect(nimm({ art: "code", code: "Ker" }, 1000, scan)).rejects.toThrow("schon anders erfasst");
    const frei = neu();
    const ei = (betrag: number) => nimm({ art: "frei", text: "Ei", betrag, steuer: "ermaessigt" }, 1000, frei);
    await ei(50);
    await ei(50);
    await expect(ei(60)).rejects.toThrow("schon anders erfasst");
    expect((await l.kasse.laufenderVerkauf(vorgangId)).zeilen.map((z) => z.betrag)).toEqual([4_20, 4_20, 50]);
  });

  it("Menge ändern: dieselbe Zeile mit einer anderen Menge", async () => {
    const vorgangId = await erfasse(l, [{ artikelId: l.brot }]);
    const positionIds = (await l.kasse.laufenderVerkauf(vorgangId)).zeilen.map((z) => z.id);
    const neueId = neu();
    const aendere = (menge: number) => l.kasse.aendereMenge(lea.id, { vorgangId, positionIds, menge, neueId }, l.jetzt);
    await aendere(3);
    await aendere(3);
    await expect(aendere(5)).rejects.toThrow("schon anders erfasst");
    expect((await l.kasse.laufenderVerkauf(vorgangId)).zeilen).toMatchObject([{ menge: 3000 }]);
  });

  it("Karte: anderer Grund ohne Gerät, anderer Betrag am Gerät", async () => {
    const karten = testKarten();
    const zurueck = fangeKartenAb(karten);
    try {
      await l.kasse.verbindeKartengeraet(lea.id, { kasseId: l.kasseId, geraet: SUMUP_GERAET, zugang: SUMUP_TESTZUGANG }, l.jetzt);
      const erster = await erfasse(l, [{ artikelId: l.brot }]);
      const bezahle = (ohneGeraet: string) => l.kasse.bezahle(lea.id, { vorgangId: erster, zahlart: "karte", summe: 4_20, ohneGeraet }, l.jetzt);
      await bezahle("Akku leer");
      await bezahle("Akku leer");
      await expect(bezahle("Gerät gestohlen")).rejects.toMatchObject({ felder: [VERKAUF_BEENDET] });

      const zweiter = await erfasse(l, [{ artikelId: l.kerze }]);
      const id = neu();
      const starte = (summe: number, vorgangId = zweiter) => l.kasse.starteKartenzahlung(lea.id, { id, vorgangId, summe }, l.jetzt);
      expect((await starte(9_90)).stand).toBe("laeuft");
      expect((await starte(9_90)).stand).toBe("laeuft");
      await expect(starte(4_20)).rejects.toThrow(/über 9,90.€, nicht über 4,20/);
      karten.zahle();
      expect((await starte(9_90)).stand).toBe("bezahlt");
      await expect(starte(4_20)).rejects.toThrow(/über 9,90.€, nicht über 4,20/);
      expect(karten.abgebucht).toEqual([9_90]);
    } finally {
      zurueck();
    }
  });

  it("Differenz buchen: andere Ursache, nachdem der Eigenbeleg schon entstand", async () => {
    await l.kasse.bewege(lea, { id: neu(), kasseId: l.kasseId, art: "einlage", betrag: 50_00 }, l.jetzt);
    await l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: 49_00 }, l.jetzt);
    const [offen] = await l.kasse.offeneDifferenzen();
    const buche = (ursache: string) => l.kasse.bucheDifferenz(lea, { vorgangId: offen!.vorgangId, ursache }, l.jetzt);
    // Der Server fällt zwischen Eigenbeleg und Verweis aus
    await l.sql`alter table openbuch_ladenkasse_buchungen add constraint absturz check (vorgang_id is null) not valid`;
    await expect(buche("Falsch herausgegeben")).rejects.toThrow();
    await l.sql`alter table openbuch_ladenkasse_buchungen drop constraint absturz`;
    await expect(buche("Gestohlen")).rejects.toMatchObject(schonErfasst(/Falsch herausgegeben/));
    expect(await l.kasse.offeneDifferenzen()).toEqual([]);
    expect(await l.sql`select amount::int as amount from cash_entries where amount < 0`).toMatchObject([{ amount: -1_00 }]);
  });

  it("außer Betrieb nehmen: ein anderer Grund", async () => {
    const nimm = (grund: string) => l.kasse.nimmAusserBetrieb(lea.id, { id: l.kasseId, grund }, l.jetzt);
    await nimm("Laden zu");
    await nimm("Laden zu");
    await expect(nimm("Gestohlen")).rejects.toThrow("mit dem Grund „Laden zu“");
  });
});
