import { KASSEN_BEWEGUNGEN, VERKAUF_BEENDET } from "@haben/core";
import { beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { beiFiskaly, echterBeleg, erfasse, eroeffne, laden, lea, stelle, summe, verkaufe } from "./test/laden.ts";
import { rechnung } from "./test/rechnung.ts";

/* Abgebrochen, über Mitternacht, abgestürzt oder an zwei Bildschirmen zugleich: Der Kassierer erfährt immer, was mit dem Geld des Kunden ist */

describe.skipIf(!testDatabaseUrl)("Verkäufe, die nicht glatt laufen (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  beforeEach(() => eroeffne(l), 60_000);

  const bar = (vorgangId: string, betrag: number, gegeben: number | null = null) =>
    l.kasse.bezahle(lea.id, { vorgangId, zahlart: "bar", summe: betrag, gegeben }, l.jetzt);
  const bons = async () =>
    (await l.sql<{ ergebnis: string; summe: number }[]>`select ergebnis, summe::int as summe from openbuch_ladenkasse_bons order by beendet_am`).map((b) => [
      b.ergebnis,
      b.summe,
    ]);
  const fehler = async (arbeit: Promise<unknown>) =>
    (await arbeit.then(
      () => null,
      (error: unknown) => error as Error & { felder?: string[] },
    ))!;

  describe("bezahlen", () => {
    it("lehnt einen abgebrochenen Verkauf ab und sagt, dass nichts kassiert ist", async () => {
      const id = await erfasse(l, [{ artikelId: l.kerze }]);
      await l.kasse.brichAb(lea.id, id, l.jetzt);
      const gemeldet = await fehler(bar(id, 9_90, 10_00));
      expect(gemeldet.message).toBe("Dieser Verkauf ist abgebrochen, mit Beleg 1. Kassiert ist damit nichts. Erfasse ihn neu.");
      // Der Bildschirm leert daran den Warenkorb, statt „bezahlt“ zu zeigen
      expect(gemeldet.felder).toEqual([VERKAUF_BEENDET]);
      expect(await bons()).toEqual([["abbruch", 0]]);
    });

    it("lehnt einen Verkauf ab, den die Kasse liegengeblieben fand, mit der Uhrzeit dazu", async () => {
      stelle(l, "2027-01-04", "22:00");
      const id = await erfasse(l, [{ artikelId: l.kerze }]);
      stelle(l, "2027-01-05", "00:01");
      expect(await l.kasse.schliesseVergessene(l.jetzt)).toEqual([]);
      const karte = l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "karte", summe: 9_90 }, l.jetzt);
      expect((await fehler(karte)).message).toMatch(/war seit 22:00 Uhr offen.*Um 00:01 Uhr hat die Kasse den Tag abgeschlossen/);
      expect(await bons()).toEqual([["abbruch", 0]]);
    });

    it("meldet am zweiten Bildschirm, dass der Verkauf schon anders bezahlt ist", async () => {
      const id = await erfasse(l, [{ artikelId: l.kerze }]);
      await bar(id, 9_90);
      const schon = "Dieser Verkauf ist schon bezahlt, mit Beleg 1";
      await expect(l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "karte", summe: 9_90 }, l.jetzt)).rejects.toThrow(schon);
      await expect(l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "karte", summe: 5_00 }, l.jetzt)).rejects.toThrow(schon);
      await expect(bar(id, 9_90, 20_00)).rejects.toThrow(schon);
      // Genau dieselbe Zahlung noch einmal ist nur eine wiederholte Anfrage
      expect(await bar(id, 9_90)).toEqual({ vorgangId: id });
      expect(await bons()).toEqual([["beleg", 9_90]]);
    });
  });

  describe("nach einem Absturz", () => {
    /** Wie nach einem Absturz gleich nach der ersten Transaktion: Inhalt und Zahlung stehen fest, der Beleg fehlt */
    async function einlageOhneBeleg(betrag: number) {
      const id = crypto.randomUUID();
      const { label, gvTyp } = KASSEN_BEWEGUNGEN.einlage;
      const daten = `Beleg^0.00_0.00_0.00_0.00_${(betrag / 100).toFixed(2)}^${(betrag / 100).toFixed(2)}:Bar`;
      await verkaufe(l, [{ artikelId: l.brot }]);
      await l.sql.begin(async (sql) => {
        await sql`insert into openbuch_ladenkasse_vorgaenge (id, kasse_id, tag_id, tse_id, art, nummer, begonnen_am, bediener_id, bediener)
          select ${id}, kasse_id, tag_id, tse_id, 'bewegung', nummer + 1, ${l.jetzt.toISOString()}::timestamptz, bediener_id, bediener from openbuch_ladenkasse_vorgaenge`;
        await sql`insert into openbuch_ladenkasse_positionen (id, vorgang_id, zeile, text, einheit, menge, einzelpreis, betrag, steuer, gv_typ, gv_name, erfasst_am)
          values (gen_random_uuid(), ${id}, 1, ${label}, 'Stk.', 1000, ${betrag}, ${betrag}, 'nicht_steuerbar', ${gvTyp}, ${label}, ${l.jetzt.toISOString()})`;
        await sql`insert into openbuch_ladenkasse_zahlversuche (vorgang_id, ergebnis, summe, zahlungen, vorgangsdaten, beendet_am, created_by)
          values (${id}, 'beleg', ${betrag}, ${JSON.stringify([{ art: "Bar", name: "Bar", betrag }])}::jsonb, ${daten}, ${l.jetzt.toISOString()}, ${lea.id})`;
      });
      return id;
    }

    it("macht der nächste Verkauf fertig, was nur noch seinen Beleg braucht", async () => {
      const id = await einlageOhneBeleg(50_00);
      const verkauf = await verkaufe(l, [{ artikelId: l.brot }]);
      expect((await echterBeleg(l, id)).summe).toBe(50_00);
      expect((await echterBeleg(l, verkauf)).nummer).toBe(3);
    });

    it("macht es die nächste Bewegung und stündlich der Zeitplan", async () => {
      const id = await einlageOhneBeleg(50_00);
      expect((await l.kasse.runDueLadenkassen(l.jetzt)).fehler).toEqual([]);
      await echterBeleg(l, id);
      await l.kasse.bewege(lea, { id: crypto.randomUUID(), kasseId: l.kasseId, art: "entnahme", betrag: 54_20 }, l.jetzt);
    });
  });

  it("behält einen Verkauf über Mitternacht samt Warenkorb: Er endet im alten Kassentag, danach schließt sie ihn", async () => {
    stelle(l, "2027-01-04", "23:58");
    const id = await erfasse(l, [{ artikelId: l.brot }]);
    stelle(l, "2027-01-05", "00:01");
    // Der Zeitplan läuft, während der Kunde noch da steht
    expect((await l.kasse.runDueLadenkassen(l.jetzt)).fehler).toEqual([]);
    await erfasse(l, [{ artikelId: l.kerze }], id);
    expect(await summe(l, id)).toBe(14_10);
    await bar(id, 14_10);
    const bon = await echterBeleg(l, id);
    expect(bon).toMatchObject({ zNummer: 1, summe: 14_10, positionen: [{ text: "Roggenbrot" }, { text: "Kerze" }] });
    const neu = await verkaufe(l, [{ artikelId: l.brot }]);
    expect(await echterBeleg(l, neu)).toMatchObject({ zNummer: 2, nummer: 2 });
    expect(await l.kasse.letzteAbschluesse(l.kasseId)).toMatchObject([{ zNummer: 1, tag: "2027-01-04", umsatz: { bar: 14_10 } }]);
    expect(await beiFiskaly(l, id)).toMatchObject({ state: "FINISHED" });
  });

  it("kassiert eine Rechnung nicht an zwei Kassen zugleich und nennt den Beleg, der sie schon hat", async () => {
    const zweite = (await l.kasse.legeKasseAn(lea.id, { tseId: l.tseId, name: "Hof", art: "tablet" }, l.jetzt)).id;
    const invoiceId = await rechnung();
    const kassiere = (kasseId: string) => l.kasse.kassiereRechnung(lea, { id: crypto.randomUUID(), kasseId, invoiceId, betrag: 119_00 }, l.jetzt);
    const ergebnisse = await Promise.allSettled([kassiere(l.kasseId), kassiere(zweite)]);
    expect(ergebnisse.map((e) => e.status).sort()).toEqual(["fulfilled", "rejected"]);
    const abgelehnt = ergebnisse.find((e) => e.status === "rejected")!;
    expect(String(abgelehnt.reason)).toMatch(/Rechnung 2027-\d+ (kassiert schon die Kasse „(Tresen|Hof)“ mit Beleg 1|ist nicht mehr offen)/);
    expect(await bons()).toEqual([["beleg", 119_00]]);
    expect(await l.kasse.offeneBuchungen()).toEqual([]);
  });
});

describe.skipIf(!testDatabaseUrl)("Wenn der Kleinunternehmer mitten am Tag endet (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  beforeEach(() => eroeffne(l, { kleinunternehmer: true }), 60_000);

  it("verkauft nach dem Ende als Kleinunternehmer erst am neuen Kassentag weiter, und der alte lässt sich buchen", async () => {
    const alt = await verkaufe(l, [{ artikelId: l.kerze }]);
    // Die Datenbank nimmt keinen Tag, der für ihre eigene Uhr noch kommt
    await l.sql`update company set kleinunternehmer = false, regelbesteuerung_ab = least(current_date, date '2027-01-04')`;
    await expect(erfasse(l, [{ artikelId: l.kerze }])).rejects.toThrow("Schließe den Kassentag ab");
    expect((await l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: 9_90 }, l.jetzt)).buchungsfehler).toBeNull();
    const neu = await echterBeleg(l, await verkaufe(l, [{ artikelId: l.kerze }]));
    expect(neu.steuern).toMatchObject([{ steuer: "voll", brutto: 9_90 }]);
    // Ein Storno des alten Belegs trägt dessen Steuer und lässt sich auch später noch buchen
    stelle(l, "2027-01-05");
    const { vorgangId } = await l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId: alt, grund: "Zurück" }, l.jetzt);
    expect((await echterBeleg(l, vorgangId)).steuern).toMatchObject([{ steuer: "kleinunternehmer", brutto: -9_90 }]);
    expect((await l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: null }, l.jetzt)).buchungsfehler).toBeNull();
    expect(await l.kasse.offeneBuchungen()).toEqual([]);
  });
});
