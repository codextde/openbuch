import { leseKassendatei } from "@haben/import";
import { unzipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { pruefeSignatur } from "../signatur/pruefen.ts";
import { EIGENE_EINTRAEGE } from "../test/fiskaly.ts";
import { erfasse, eroeffne, laden, lea, stelle, verkaufe } from "../test/laden.ts";

/* „Für das Finanzamt“: geschrieben, entpackt, mit dem Import für fremde Kassen gelesen und Zeile für Zeile verglichen */

type Zeile = Record<string, string>;
const lesbar = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

function csv(text: string): Zeile[] {
  const [kopf, ...rest] = text
    .trim()
    .split("\r\n")
    .map((zeile) => [...zeile.matchAll(/(?:^|;)(?:"((?:[^"]|"")*)"|([^;]*))/g)].map((m) => (m[1] ?? m[2] ?? "").replaceAll('""', '"')));
  return rest.map((felder) => Object.fromEntries(kopf!.map((name, i) => [name, felder[i] ?? ""])));
}

describe.skipIf(!testDatabaseUrl)("Export für das Finanzamt (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  beforeEach(() => eroeffne(l), 60_000);

  const bewege = (art: "einlage" | "zur_bank", betrag: number) => l.kasse.bewege(lea, { id: crypto.randomUUID(), kasseId: l.kasseId, art, betrag }, l.jetzt);
  const abschluss = (gezaehlt: number | null = null) => l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt }, l.jetzt);
  async function paket(von = "2027-01-01", bis = "2027-01-31") {
    const { filename, strom } = await l.kasse.finanzamtPaket({ kasseId: l.kasseId, von, bis }, l.jetzt);
    const teile: Uint8Array[] = [];
    for await (const teil of strom) teile.push(teil);
    const dateien = unzipSync(new Uint8Array(Buffer.concat(teile)));
    return { filename, dateien, tabelle: (name: string) => csv(lesbar(dateien[`dsfinvk/${name}.csv`])) };
  }

  /** Zwei Tage mit allem, was die Kasse kann */
  async function zweiTage() {
    await bewege("einlage", 100_00);
    const erster = await verkaufe(l, [{ artikelId: l.brot }, { artikelId: l.brot }, { artikelId: l.kerze }]);
    await verkaufe(l, [{ artikelId: l.kerze }, { text: "Lotterielos", betrag: 2_00, steuer: "steuerfrei" }], "karte");
    await l.kasse.brichAb(lea.id, await erfasse(l, [{ artikelId: l.brot }]), l.jetzt);
    await bewege("zur_bank", 50_00);
    await abschluss(68_00);
    stelle(l, "2027-01-05");
    await l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId: erster, grund: "Ware zurück" }, l.jetzt);
    await verkaufe(l, [{ artikelId: l.brot }]);
    await abschluss();
  }

  it("nennt dieselben Umsätze, Karten und Tage, wenn der Import für fremde Kassen ihn liest", async () => {
    await zweiTage();
    expect(await l.kasse.bereiteExportVor(lea.id, { kasseId: l.kasseId, von: "2027-01-01", bis: "2027-01-31" }, l.jetzt)).toMatchObject({
      abschluesse: 2,
      belege: 8,
      besonderheiten: [{ titel: expect.stringContaining("Probesignaturen") }],
    });
    const { dateien } = await paket();
    const { zipSync } = await import("fflate");
    const dsfinvk = Object.fromEntries(Object.entries(dateien).filter(([pfad]) => pfad.startsWith("dsfinvk/")));
    const { abschluesse } = leseKassendatei(zipSync(dsfinvk), () => false);
    expect(abschluesse).toMatchObject([
      {
        zNummer: 1,
        datum: "2027-01-04",
        umsaetze: [
          { steuer: { steuersatz: 1900 }, betrag: 19_80 },
          { steuer: { steuersatz: 700 }, betrag: 8_40 },
          { steuer: { behandlung: "steuerfrei" }, betrag: 2_00 },
        ],
        karten: [{ zahlart: "Karte", betrag: 11_90 }],
      },
      { zNummer: 2, datum: "2027-01-05" },
    ]);
  });

  it("geht in sich auf: Zeilen, Belege, Zahlungen und Abschluss ergeben dieselben Summen", async () => {
    await zweiTage();
    const { tabelle } = await paket();
    const cent = (text: string | undefined) => Math.round(Number((text || "0").replace(",", ".")) * 100);
    const summe = (zeilen: Zeile[], feld: string) => zeilen.reduce((s, z) => s + cent(z[feld]), 0);
    const abbrueche = new Set(
      tabelle("transactions")
        .filter((z) => z.BON_TYP === "AVBelegabbruch")
        .map((z) => z.BON_ID),
    );
    const gestrichen = new Set(
      tabelle("lines")
        .filter((z) => z.P_STORNO === "1")
        .map((z) => `${z.BON_ID}/${z.POS_ZEILE}`),
    );
    for (const z of tabelle("cashpointclosing")) {
      const tag = (name: string) => tabelle(name).filter((zeile) => zeile.Z_NR === z.Z_NR);
      const zeilen = tag("lines_vat").filter((p) => !abbrueche.has(p.BON_ID!) && !gestrichen.has(`${p.BON_ID}/${p.POS_ZEILE}`));
      const erwartet = cent(z.Z_SE_ZAHLUNGEN);
      expect(summe(zeilen, "POS_BRUTTO")).toBe(erwartet);
      expect(summe(tag("transactions_vat"), "BON_BRUTTO")).toBe(erwartet);
      expect(summe(tag("transactions"), "UMS_BRUTTO")).toBe(erwartet);
      expect(summe(tag("businesscases"), "Z_UMS_BRUTTO")).toBe(erwartet);
      expect(summe(tag("datapayment"), "BASISWAEH_BETRAG")).toBe(erwartet);
      expect(summe(tag("payment"), "Z_ZAHLART_BETRAG")).toBe(erwartet);
      expect(summe(tag("transactions_vat"), "BON_NETTO") + summe(tag("transactions_vat"), "BON_UST")).toBe(erwartet);
    }
    // Was nach dem Zählen in der Kasse liegt, nicht was an dem Tag dazukam (DSFinV-K, Tz. 3.3.3)
    expect(tabelle("cash_per_currency").map((z) => cent(z.ZAHLART_BETRAG_WAEH))).toEqual([68_00, 53_90]);
    // Nummern fortlaufend, das Storno verweist auf seinen Beleg
    expect(tabelle("transactions").map((z) => z.BON_ID)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    const [verweis] = tabelle("references");
    expect(verweis).toMatchObject({ REF_TYP: "Transaktion", REF_Z_NR: "1", REF_BON_ID: "2", REF_DATUM: tabelle("cashpointclosing")[0]!.Z_ERSTELLUNG });
  });

  it("enthält Signaturen, die sich allein aus dem Export nachrechnen lassen, und das TAR der TSE", async () => {
    await zweiTage();
    await l.kasse.sichereTse(lea.id, l.tseId, undefined, l.jetzt);
    const { dateien, tabelle, filename } = await paket();
    const [tse] = tabelle("tse");
    const kasse = tabelle("cashregister")[0]!.KASSE_SERIENNR!;
    for (const t of tabelle("transactions_tse"))
      expect(
        pruefeSignatur({
          kasse,
          vorgangsdaten: t.TSE_VORGANGSDATEN!,
          transaktion: Number(t.TSE_TANR),
          zaehler: Number(t.TSE_TA_SIGZ),
          start: t.TSE_TA_START!,
          ende: t.TSE_TA_ENDE!,
          algorithmus: tse!.TSE_SIG_ALGO!,
          zeitformat: tse!.TSE_ZEITFORMAT!,
          signatur: t.TSE_TA_SIG!,
          schluessel: tse!.TSE_PUBLIC_KEY!,
        }),
      ).toBe("gueltig");
    expect(Object.keys(dateien).filter((pfad) => pfad.startsWith("tse/"))).toHaveLength(1);
    expect(filename).toBe(`Kasse-${kasse}-2027-01-01-2027-01-31.zip`);
  });

  it("nennt den Ausfall der TSE mit seinem Grund und lässt die Signatur leer", async () => {
    l.fiskaly.stoere((a) => (a.pfad.includes("/tx/") ? { art: "status", status: 423, code: "E_TSS_DEFECTIVE" } : undefined));
    const id = await erfasse(l, [{ artikelId: l.brot }]);
    await l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 4_20 }, l.jetzt);
    l.fiskaly.stoere(null);
    await abschluss();
    const { tabelle } = await paket();
    expect(tabelle("transactions_tse")).toMatchObject([{ BON_ID: "1", TSE_TA_SIG: "", TSE_VORGANGSDATEN: "Beleg^0.00_4.20_0.00_0.00_0.00^4.20:Bar" }]);
    expect(tabelle("transactions_tse")[0]!.TSE_TA_FEHLER).toBe("TSE ausgefallen: Die TSE ist bei fiskaly als defekt gemeldet.");
  });

  it("sagt, dass der offene Tag fehlt, und verweigert einen leeren Zeitraum und mehr als ein Jahr", async () => {
    await verkaufe(l, [{ artikelId: l.brot }]);
    const zeitraum = { kasseId: l.kasseId, von: "2027-01-01", bis: "2027-01-31" };
    expect((await l.kasse.bereiteExportVor(lea.id, zeitraum, l.jetzt)).besonderheiten[0]).toEqual({
      titel: "Offene Kassentage",
      zeilen: [expect.stringContaining("04.01.2027 ist noch offen. In diesem Export fehlt ein Beleg")],
    });
    await expect(paket()).rejects.toThrow("keinen Abschluss");
    await expect(paket("2026-01-01", "2027-01-01")).rejects.toThrow("Höchstens ein Jahr");
  });

  it("sichert nachts nur, was neu ist, und lückenlos", async () => {
    const morgen = new Date(l.jetzt.getTime() + 24 * 60 * 60_000);
    const stand = () => l.sql`select von::int as von, bis::int as bis from openbuch_ladenkasse_sicherungen order by von`;
    await verkaufe(l, [{ artikelId: l.brot }]);
    // Am selben Tag und während eines Verkaufs nicht
    expect(await l.kasse.sichereFaellige("system", l.jetzt)).toEqual({ gesichert: 0, fehler: [] });
    const offen = await erfasse(l, [{ artikelId: l.brot }]);
    expect(await l.kasse.sichereFaellige("system", morgen)).toEqual({ gesichert: 0, fehler: [] });
    await l.kasse.brichAb(lea.id, offen, l.jetzt);
    expect(await l.kasse.sichereFaellige("system", morgen)).toEqual({ gesichert: 1, fehler: [] });
    expect(await l.kasse.sichereFaellige("system", morgen)).toEqual({ gesichert: 0, fehler: [] });
    await verkaufe(l, [{ artikelId: l.kerze }]);
    l.fiskaly.stoere((a) => (a.pfad.includes("/export/") ? { art: "status", status: 400 } : undefined));
    expect((await l.kasse.sichereFaellige("system", morgen)).fehler).toEqual([expect.stringContaining("„TSE Laden“ nicht gesichert")]);
    expect(await l.kasse.ungesichert()).toMatchObject([{ id: l.tseId }]);
    l.fiskaly.stoere(null);
    expect((await l.kasse.sichereFaellige("system", morgen)).gesichert).toBe(1);
    // Nach den eigenen Einträgen der TSE: Probesignatur der Kasse, Verkauf und Abbruch sind je zwei Signaturen
    expect(await stand()).toEqual([
      { von: 1, bis: EIGENE_EINTRAEGE + 6 },
      { von: EIGENE_EINTRAEGE + 7, bis: EIGENE_EINTRAEGE + 8 },
    ]);
  });
});
