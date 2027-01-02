import { tagesabschlussZeilen, TEST_BELEG } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { erfasse, eroeffne, laden, lea, stelle, verkaufe } from "./test/laden.ts";
import { rechnung } from "./test/rechnung.ts";

/* Das Blatt zum Tagesabschluss nennt, was gespeichert ist, und rechnet mit der Kasse auf den Cent gleich (Postgres) */

describe.skipIf(!testDatabaseUrl)("Blatt zum Tagesabschluss (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  const bewege = (art: "einlage" | "zur_bank" | "entnahme", betrag: number) =>
    l.kasse.bewege(lea, { id: crypto.randomUUID(), kasseId: l.kasseId, art, betrag }, l.jetzt);
  const storniere = (vorgangId: string) => l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId, grund: "Umtausch" }, l.jetzt);

  it("zählt Verkäufe, Stornos, Rechnungen, Bewegungen, Abbrüche und Belege ohne Signatur zusammen", async () => {
    await eroeffne(l);
    await bewege("einlage", 100_00);
    const beide = await verkaufe(l, [{ artikelId: l.brot }, { artikelId: l.kerze }]);
    await verkaufe(l, [{ artikelId: l.kerze }, { artikelId: l.kerze }]);
    await verkaufe(l, [{ artikelId: l.kerze }], "karte");
    await storniere(beide);
    await l.kasse.kassiereRechnung(lea, { id: crypto.randomUUID(), kasseId: l.kasseId, invoiceId: await rechnung(), betrag: 119_00 }, l.jetzt);
    await bewege("zur_bank", 50_00);
    await storniere((await bewege("entnahme", 20_00)).vorgangId);
    await l.kasse.brichAb(lea.id, await erfasse(l, [{ artikelId: l.brot }]), l.jetzt);
    l.fiskaly.stoere((a) => (a.pfad.includes("/tx/") ? { art: "status", status: 503 } : undefined));
    const ohne = await erfasse(l, [{ artikelId: l.brot }]);
    await l.kasse.bezahle(lea.id, { vorgangId: ohne, zahlart: "bar", summe: 4_20 }, l.jetzt);
    l.fiskaly.stoere(null);
    stelle(l, "2027-01-04", "19:00");
    const [{ id: tagId }] = (await l.sql`select id from openbuch_ladenkasse_tage`) as unknown as [{ id: string }];
    // Solange der Tag läuft, gibt es kein Blatt
    expect(await l.kasse.ladeTagesabschluss(tagId)).toBeNull();
    // 100 + 19,80 + 119 - 50 + 4,20 liegen darin, gezählt ist ein Euro weniger
    await l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: 192_00 }, l.jetzt);

    const blatt = await l.kasse.ladeTagesabschluss(tagId);
    const [tse] = await l.sql`select seriennummer from openbuch_ladenkasse_tse`;
    expect(blatt).toMatchObject({
      firma: { name: "Hofladen Muster", ort: "Musterstadt" },
      kasse: { name: "Tresen" },
      zNummer: 1,
      tag: "2027-01-04",
      erstelltAm: "2027-01-04T18:00:00.000Z",
      belege: { erster: 1, letzter: 12 },
      umsatz: {
        steuern: [
          { steuer: "voll", brutto: 29_70, netto: 24_96, ust: 4_74 },
          { steuer: "ermaessigt", brutto: 4_20, netto: 3_93, ust: 27 },
        ],
        zahlungen: [
          { name: "Bar", betrag: 24_00 },
          { name: "Karte", betrag: 9_90 },
        ],
      },
      bargeld: {
        anfang: 0,
        bewegungen: [
          { name: "Privateinlage", betrag: 100_00 },
          { name: "Umsatz bar", betrag: 24_00 },
          { name: "Rechnungen bar bezahlt", betrag: 119_00 },
          { name: "Geld zur Bank", betrag: -50_00 },
          { name: "Privatentnahme", betrag: 0 },
        ],
        gezaehlt: 192_00,
      },
      // Der Verkauf über 14,10 und die Entnahme von 20,00
      stornos: { anzahl: 2, betrag: 5_90 },
      abbrueche: 1,
      ohneSignatur: 1,
      tse: [tse!.seriennummer],
      test: false,
    });
    const text = tagesabschlussZeilen(blatt!).flatMap((z) => (z.art === "paar" ? [`${z.links} ${z.rechts}`] : []));
    expect(text).toEqual(expect.arrayContaining(["Laut Kasse 193,00", "Gezählt 192,00", "Differenz -1,00"]));
    // Dieselben Summen wie in der Liste der Abschlüsse
    expect(await l.kasse.letzteAbschluesse(l.kasseId)).toMatchObject([{ id: tagId, umsatz: { bar: 24_00, karte: 9_90 }, bestand: 192_00 }]);

    // Wer nur verkauft, findet die Abschlüsse, die er selbst gemacht hat
    expect(await l.kasse.ladeTagesabschluss(tagId, lea.id)).toEqual(blatt);
    expect(await l.kasse.ladeTagesabschluss(tagId, "jemand-anderes")).toBeNull();
    const { bytes, filename } = await l.kasse.tagesabschlussDatei(blatt!);
    expect([filename, Buffer.from(bytes.subarray(0, 5)).toString()]).toEqual(["Tagesabschluss-1-2027-01-04.pdf", "%PDF-"]);
  });
});

describe.skipIf(!testDatabaseUrl)("Blatt zum Tagesabschluss einer Testkasse (Postgres)", { timeout: 180_000 }, () => {
  const l = laden("TEST");
  it("trägt oben und unten, dass es kein Beleg ist", async () => {
    await eroeffne(l);
    await verkaufe(l, [{ artikelId: l.brot }]);
    const { tagId } = await l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: null }, l.jetzt);
    const zeilen = tagesabschlussZeilen((await l.kasse.ladeTagesabschluss(tagId))!);
    expect(zeilen.filter((z) => z.art === "text" && z.text === TEST_BELEG)).toHaveLength(2);
  });
});
