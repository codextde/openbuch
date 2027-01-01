import { beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { echterBeleg, erfasse, eroeffne, laden, lea, stelle, summe, verkaufe } from "./test-laden.ts";

describe.skipIf(!testDatabaseUrl)("An der Ladenkasse verkaufen (Postgres)", { timeout: 120_000 }, () => {
  const l = laden();
  beforeEach(() => eroeffne(l), 60_000);

  const stand = async () =>
    (
      await l.sql<{ bons: number; ausfaelle: number; offen: number }[]>`select (select count(*)::int from openbuch_ladenkasse_bons) as bons,
      (select count(*)::int from openbuch_ladenkasse_ausfaelle) as ausfaelle,
      (select count(*)::int from openbuch_ladenkasse_ausfaelle a where not exists (select 1 from openbuch_ladenkasse_ausfall_enden e where e.ausfall_id = a.id)) as offen`
    )[0]!;
  const nurTx = (pfad: string) => pfad.includes("/tx/");

  it("signiert einen Barverkauf und gibt heraus", async () => {
    const id = await erfasse(l, [{ artikelId: l.brot }, { artikelId: l.brot }, { artikelId: l.kerze }]);
    expect(await summe(l, id)).toBe(18_30);
    await l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 18_30, gegeben: 20_00 }, l.jetzt);
    const bon = await echterBeleg(l, id);
    expect(bon).toMatchObject({ nummer: 1, zNummer: 1, summe: 18_30, gegeben: 20_00, zahlungen: [{ name: "Bar", betrag: 18_30 }], test: false });
    expect(bon.tse!.vorgangsdaten).toBe("Beleg^9.90_8.40_0.00_0.00_0.00^18.30:Bar");
    const [row] = await l.sql`select pruefung from openbuch_ladenkasse_bons`;
    expect(row!.pruefung).toBe("gueltig");
  });

  it("findet einen Artikel am Strichcode und an der Nummer und sagt, wenn es ihn nicht gibt", async () => {
    const scanne = (vorgangId: string, code: string) =>
      l.kasse.erfasse(lea, { kasseId: l.kasseId, vorgangId, position: { id: crypto.randomUUID(), was: { art: "code", code } } }, l.jetzt);
    const id = crypto.randomUUID();
    await scanne(id, "4006381333931");
    await scanne(id, "Ker");
    expect(await summe(l, id)).toBe(14_10);
    await expect(scanne(id, "4012345678901")).rejects.toThrow("gibt es keinen Artikel");
  });

  it("beginnt den Vorgang bei der TSE mit der ersten Zeile, nicht erst beim Bezahlen", async () => {
    const id = await erfasse(l, [{ artikelId: l.brot }]);
    await expect.poll(() => l.fiskaly.tss.values().next().value!.transaktionen.get(id)?.state).toBe("ACTIVE");
    stelle(l, "2027-01-04", "10:05");
    await l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "karte", summe: 4_20 }, l.jetzt);
    const bon = await echterBeleg(l, id);
    expect([bon.tse!.start, bon.tse!.ende]).toEqual(["2027-01-04T09:00:00.000Z", "2027-01-04T09:05:00.000Z"]);
    expect(bon.tse!.vorgangsdaten).toContain("^4.20:Unbar");
  });

  it("streicht Zeilen vor dem Bezahlen und behält sie als gestrichen", async () => {
    const id = await erfasse(l, [{ artikelId: l.brot }, { artikelId: l.kerze }]);
    const [kerze] = await l.sql<{ id: string }[]>`select id from openbuch_ladenkasse_positionen where text = 'Kerze'`;
    await l.kasse.streiche(lea.id, { vorgangId: id, positionIds: [kerze!.id] }, l.jetzt);
    await l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 4_20 }, l.jetzt);
    expect((await echterBeleg(l, id)).positionen).toHaveLength(1);
    expect(await l.sql`select 1 from openbuch_ladenkasse_positionen`).toHaveLength(2);
    await expect(l.kasse.streiche(lea.id, { vorgangId: id, positionIds: [kerze!.id] }, l.jetzt)).rejects.toThrow("schon bezahlt");
  });

  it("macht aus zwei Klicks einen Beleg und kassiert nur, was auf dem Bildschirm steht", async () => {
    const id = await erfasse(l, [{ artikelId: l.brot }]);
    await expect(l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 4_00 }, l.jetzt)).rejects.toThrow("Der Betrag hat sich geändert");
    await expect(l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 4_20, gegeben: 4_00 }, l.jetzt)).rejects.toThrow("weniger gegeben");
    const klick = () => l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 4_20 }, l.jetzt);
    await Promise.all([klick(), klick()]);
    expect((await stand()).bons).toBe(1);
    await expect(erfasse(l, [{ artikelId: l.brot }], id)).rejects.toThrow("schon abgeschlossen");
  });

  it("signiert auch einen Abbruch; seine Nummer bleibt vergeben", async () => {
    const id = await erfasse(l, [{ artikelId: l.brot }]);
    await l.kasse.brichAb(lea.id, id, l.jetzt);
    expect(await echterBeleg(l, id)).toMatchObject({ abgebrochen: true, summe: 0, nummer: 1 });
    expect((await echterBeleg(l, await verkaufe(l, [{ artikelId: l.brot }]))).nummer).toBe(2);
  });

  it("storniert mit einem eigenen Beleg, einmal und mit derselben Zahlart", async () => {
    const id = await verkaufe(l, [{ artikelId: l.brot }, { artikelId: l.kerze }]);
    const { vorgangId } = await l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId: id, grund: "Falsch getippt" }, l.jetzt);
    const storno = await echterBeleg(l, vorgangId);
    expect(storno).toMatchObject({ art: "storno", summe: -14_10, storniert: { nummer: 1 } });
    expect(storno.tse!.vorgangsdaten).toBe("Beleg^-9.90_-4.20_0.00_0.00_0.00^-14.10:Bar");
    await expect(l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId: id, grund: "Noch einmal" }, l.jetzt)).rejects.toThrow(
      "schon storniert, mit Beleg 2",
    );
    // Ein Kartenverkauf geht auf die Karte zurück, das Bargeld in der Kasse bleibt gleich
    const karte = await verkaufe(l, [{ artikelId: l.brot }], "karte");
    const zurueck = await l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId: karte, grund: "Ware zurück" }, l.jetzt);
    expect((await echterBeleg(l, zurueck.vorgangId)).tse!.vorgangsdaten).toContain("^-4.20:Unbar");
  });

  describe("Ausfall der TSE", () => {
    it("lässt den Verkauf weitergehen, hält den Ausfall fest und signiert den nächsten wieder", async () => {
      l.fiskaly.stoere((a) => (nurTx(a.pfad) ? { art: "status", status: 423, code: "E_TSS_DISABLED" } : undefined));
      const ohne = await erfasse(l, [{ artikelId: l.brot }]);
      await l.kasse.bezahle(lea.id, { vorgangId: ohne, zahlart: "bar", summe: 4_20 }, l.jetzt);
      const bon = await l.kasse.ladeKassenbon(ohne);
      expect(bon).toMatchObject({ tse: null, summe: 4_20 });
      expect(await stand()).toEqual({ bons: 1, ausfaelle: 1, offen: 1 });
      const [ausfall] = await l.sql`select grund from openbuch_ladenkasse_ausfaelle`;
      expect(ausfall!.grund).toBe("Die TSE ist bei fiskaly abgeschaltet.");
      l.fiskaly.stoere(null);
      await verkaufe(l, [{ artikelId: l.brot }]);
      expect(await stand()).toEqual({ bons: 2, ausfaelle: 1, offen: 0 });
    });

    it("wartet höchstens fünf Sekunden, auch wenn die TSE nach dem Beginn verstummt", async () => {
      const id = await erfasse(l, [{ artikelId: l.brot }]);
      await expect.poll(() => l.fiskaly.tss.values().next().value!.transaktionen.size).toBe(1);
      l.fiskaly.stoere((a) => (nurTx(a.pfad) ? { art: "stumm" } : undefined));
      const beginn = Date.now();
      await l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 4_20 }, l.jetzt);
      expect(Date.now() - beginn).toBeLessThan(8_000);
      expect((await l.kasse.ladeKassenbon(id)).tse).toBeNull();
      // Die TSE wird beim nächsten Verkauf wieder gefragt, auch während des Ausfalls
      const davor = l.fiskaly.anfragen.filter((a) => nurTx(a.pfad)).length;
      const zweiter = await erfasse(l, [{ artikelId: l.brot }]);
      await l.kasse.bezahle(lea.id, { vorgangId: zweiter, zahlart: "bar", summe: 4_20 }, l.jetzt);
      expect(l.fiskaly.anfragen.filter((a) => nurTx(a.pfad)).length).toBeGreaterThan(davor);
      expect(await stand()).toEqual({ bons: 2, ausfaelle: 1, offen: 1 });
    });

    it("bekommt nach einer überlasteten TSE beim zweiten Versuch die Signatur und meldet keinen Ausfall", async () => {
      const einmal = { offen: true };
      l.fiskaly.stoere((a) => {
        if (!nurTx(a.pfad) || !einmal.offen) return undefined;
        einmal.offen = false;
        return { art: "status", status: 429, warten: 0 };
      });
      await verkaufe(l, [{ artikelId: l.brot }]);
      expect(await stand()).toEqual({ bons: 1, ausfaelle: 0, offen: 0 });
    });
  });

  it("vollendet nach einem Absturz zwischen Bezahlen und Beleg, was bezahlt war", async () => {
    const id = await erfasse(l, [{ artikelId: l.brot }]);
    await expect.poll(async () => (await l.sql`select 1 from openbuch_ladenkasse_tse_schritte where gelungen`).length).toBe(1);
    await l.sql`insert into openbuch_ladenkasse_zahlversuche (vorgang_id, ergebnis, summe, zahlungen, vorgangsdaten, beendet_am, created_by)
      values (${id}, 'beleg', 420, '[{"art":"Bar","name":"Bar","betrag":420}]'::text::jsonb, 'Beleg^0.00_4.20_0.00_0.00_0.00^4.20:Bar', ${l.jetzt.toISOString()}, ${lea.id})`;
    await l.kasse.setzeFort(lea, l.kasseId, l.jetzt);
    expect((await echterBeleg(l, id)).summe).toBe(4_20);
    await l.kasse.setzeFort(lea, l.kasseId, l.jetzt);
    expect((await stand()).bons).toBe(1);
  });
});

describe.skipIf(!testDatabaseUrl)("Ladenkasse mit einer TEST-TSE (Postgres)", { timeout: 120_000 }, () => {
  const l = laden("TEST");
  beforeEach(() => eroeffne(l), 60_000);

  it("schreibt auf jeden Beleg, dass er keiner ist, und bucht nichts", async () => {
    const id = await verkaufe(l, [{ artikelId: l.brot }]);
    expect((await l.kasse.ladeKassenbon(id)).test).toBe(true);
    const ergebnis = await l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: 4_20 }, l.jetzt);
    expect(ergebnis.buchungsfehler).toBeNull();
    expect(await l.sql`select 1 from cash_entries`).toHaveLength(0);
    expect(await l.kasse.offeneBuchungen()).toEqual([]);
    await expect(
      l.sql`insert into openbuch_ladenkasse_buchungen (tag_id, tageseinnahme_id, created_by) values (${ergebnis.tagId}, gen_random_uuid(), 'x')`,
    ).rejects.toThrow("Eine Testkasse bucht nichts");
    // Ohne echte Kasse nimmt das Kassenbuch Bareinnahmen wie bisher
    await l.bank.createCashIncome(
      lea.id,
      { date: "2027-01-04", amount: 1_00, text: "Flohmarkt", steuer: { behandlung: "regulaer", steuersatz: 1900 } },
      "2027-01-04",
    );
  });
});
