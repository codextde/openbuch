import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { echterBeleg, erfasse, eroeffne, laden, lea, stelle, verkaufe } from "./test/laden.ts";

describe.skipIf(!testDatabaseUrl)("Was die Seiten der Ladenkasse zeigen (Postgres)", { timeout: 120_000 }, () => {
  const l = laden();
  beforeEach(() => eroeffne(l), 60_000);
  const stand = async () => {
    const [row] = await l.kasse.alleKassen();
    return l.kasse.kassenStand(row!.kasse, row!.tse.umgebung, l.jetzt);
  };

  it("zeigt den laufenden Verkauf und danach den letzten Beleg mit Rückgeld", async () => {
    const id = await erfasse(l, [{ artikelId: l.brot }, { artikelId: l.kerze }]);
    expect(await stand()).toMatchObject({
      name: "Tresen",
      test: false,
      problem: null,
      verkauf: { id, ende: null, zeilen: [{ text: "Roggenbrot" }, { text: "Kerze" }] },
      letzter: null,
    });
    await l.kasse.bezahle(lea.id, { vorgangId: id, zahlart: "bar", summe: 14_10, gegeben: 20_00 }, l.jetzt);
    expect(await stand()).toMatchObject({
      verkauf: null,
      bargeld: 14_10,
      letzter: { id, summe: 14_10, gegeben: 20_00 },
      tag: { tag: "2027-01-04", zNummer: 1, vonHeute: true },
    });
  });

  it("sagt nach dem Neuladen, ob der Verkauf ohne Beleg bezahlt oder abgebrochen ist", async () => {
    const ablehnen = (ja: boolean) =>
      l.fiskaly.stoere((a) => (ja && a.pfad.includes("/tx/") ? { art: "status", status: 400, code: "E_CLIENT_NOT_FOUND" } : undefined));
    const abgebrochen = await erfasse(l, [{ artikelId: l.brot }]);
    await expect.poll(async () => (await l.sql`select 1 from openbuch_ladenkasse_tse_schritte where gelungen`).length).toBe(1);
    ablehnen(true);
    await expect(l.kasse.brichAb(lea.id, abgebrochen, l.jetzt)).rejects.toThrow("Die TSE nimmt den Vorgang nicht an");
    expect((await stand()).verkauf).toMatchObject({ id: abgebrochen, ende: "abbruch" });
    ablehnen(false);
    await l.kasse.setzeFort(lea, l.kasseId, l.jetzt);
    expect(await echterBeleg(l, abgebrochen)).toMatchObject({ abgebrochen: true, summe: 0 });

    const bezahlt = await erfasse(l, [{ artikelId: l.brot }]);
    await expect.poll(async () => (await l.sql`select 1 from openbuch_ladenkasse_tse_schritte where gelungen and schritt = 'start'`).length).toBe(2);
    ablehnen(true);
    await expect(l.kasse.bezahle(lea.id, { vorgangId: bezahlt, zahlart: "bar", summe: 4_20 }, l.jetzt)).rejects.toThrow("Die TSE nimmt den Vorgang nicht an");
    expect((await stand()).verkauf).toMatchObject({ id: bezahlt, ende: "beleg" });
    ablehnen(false);
  });

  it("ändert die Menge mit einer neuen Zeile, auch wenn die Anfrage zweimal kommt", async () => {
    const vorgangId = await erfasse(l, [{ artikelId: l.brot }, { artikelId: l.brot }]);
    const positionIds = (await l.kasse.laufenderVerkauf(vorgangId)).zeilen.map((z) => z.id);
    const neueId = crypto.randomUUID();
    for (const _ of [1, 2]) await l.kasse.aendereMenge(lea.id, { vorgangId, positionIds, menge: 5, neueId }, l.jetzt);
    expect((await l.kasse.laufenderVerkauf(vorgangId)).zeilen).toMatchObject([{ id: neueId, menge: 5000, einzelpreis: 4_20, betrag: 21_00 }]);
    await l.kasse.bezahle(lea.id, { vorgangId, zahlart: "karte", summe: 21_00 }, l.jetzt);
    expect((await echterBeleg(l, vorgangId)).positionen).toHaveLength(1);
    const gemischt = await erfasse(l, [{ artikelId: l.brot }, { artikelId: l.kerze }]);
    const ids = (await l.kasse.laufenderVerkauf(gemischt)).zeilen.map((z) => z.id);
    await expect(l.kasse.aendereMenge(lea.id, { vorgangId: gemischt, positionIds: ids, menge: 2, neueId: crypto.randomUUID() }, l.jetzt)).rejects.toThrow(
      "derselben Ware",
    );
  });

  it("zeigt erst die ersten Artikel, dann nur die gewählten Tasten, und keinen, den die Kasse nicht verkaufen kann", async () => {
    await l.sql`insert into articles (number, description, unit, unit_price, tax_rate, price_includes_tax) values ('X', 'Alter Satz', 'Stk', 100, 1600, true)`;
    const tasten = async () => (await l.kasse.kassenArtikel()).map(({ text, taste }) => [text, taste]);
    expect(await tasten()).toEqual([
      ["Kerze", 0],
      ["Roggenbrot", 1],
    ]);
    await l.kasse.setzeTasten(lea.id, [l.brot, l.brot]);
    expect(await tasten()).toEqual([
      ["Kerze", null],
      ["Roggenbrot", 0],
    ]);
  });

  it("lässt das Menü einer Firma von vor der Ladenkasse, wie es war, bis sie selbst wählt; eine neue wird gefragt", async () => {
    const { loadEinrichtung, saveBereiche } = await import("../stammdaten/index.ts");
    const migration = readFileSync(new URL("../../../../drizzle-openbuch/kasse_0001_ladenkasse.sql", import.meta.url), "utf8");
    const menue = /INSERT INTO openbuch_ladenkasse_menue [^;]*;/.exec(migration)![0];
    const ausgeblendet = async () => (await loadEinrichtung())?.ausgeblendeteBereiche;
    await l.sql`delete from einrichtung`;
    await l.sql`update company set name = ''`;
    await l.sql.unsafe(menue);
    expect(await ausgeblendet()).toBeUndefined();
    await l.sql`update company set name = 'Hofladen Muster'`;
    await l.sql.unsafe(menue);
    expect(await ausgeblendet()).toEqual(["/ladenkasse"]);
    await l.sql`insert into einrichtung (ausgeblendete_bereiche) values (${JSON.stringify(["/kasse"])}::jsonb)`;
    expect(await ausgeblendet()).toEqual(["/kasse", "/ladenkasse"]);
    await saveBereiche(lea.id, ["/kasse"]);
    expect(await ausgeblendet()).toEqual(["/kasse"]);
  });

  it("verkauft einen Artikel mit 0 % erst, wenn feststeht, ob das der Nullsteuersatz oder eine Steuerbefreiung ist", async () => {
    const { createArticle, patchArticle } = await import("../stammdaten/index.ts");
    const artikel = await createArticle(lea.id, { description: "Briefmarke", unit: "Stk.", unitPrice: 95, taxRate: 0, priceIncludesTax: true });
    await expect(erfasse(l, [{ artikelId: artikel.id }])).rejects.toThrow("Gib beim Artikel an, ob das der Nullsteuersatz oder eine Steuerbefreiung ist");
    expect((await l.kasse.kassenArtikel()).map((a) => a.text)).not.toContain("Briefmarke");
    expect(await l.kasse.artikelOhneNullsteuer()).toEqual([{ id: artikel.id, text: "Briefmarke" }]);
    await patchArticle(lea.id, artikel.id, { zeroTax: "steuerfrei" });
    expect(await l.kasse.artikelOhneNullsteuer()).toEqual([]);
    const solar = await createArticle(lea.id, { description: "Solarmodul", unit: "Stk.", unitPrice: 99_00, taxRate: 0, zeroTax: "nullsatz" });
    const bon = await echterBeleg(l, await verkaufe(l, [{ artikelId: artikel.id }, { artikelId: solar.id }]));
    expect(bon.steuern.map(({ steuer, brutto }) => [steuer, brutto])).toEqual([
      ["nullsatz", 99_00],
      ["steuerfrei", 95],
    ]);
    await l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: null }, l.jetzt);
    // Nullsteuersatz und steuerfreie Umsätze stehen auf verschiedenen Konten und in verschiedenen Zeilen der Voranmeldung
    expect(await l.sql`select account, credit::int as haben from journal_lines where credit > 0 order by account`).toMatchObject([
      { account: "8100", haben: 95 },
      { account: "8290", haben: 99_00 },
    ]);
  });

  it("fragt beim Artikel nur mit einer Kasse, warum er 0 % hat, und nie einen Kleinunternehmer", async () => {
    expect(await l.kasse.brauchtNullsteuer()).toBe(true);
    await l.sql`update company set kleinunternehmer = true`;
    expect(await l.kasse.brauchtNullsteuer()).toBe(false);
    await l.sql`update company set kleinunternehmer = false`;
    await l.kasse.nimmAusserBetrieb(lea.id, { id: l.kasseId, grund: "Laden zu" }, l.jetzt);
    expect(await l.kasse.brauchtNullsteuer()).toBe(false);
  });

  it("zählt zum Umsatz nur Verkäufe ohne Stornos und behält die Abschlüsse", async () => {
    await l.kasse.bewege(lea, { id: crypto.randomUUID(), kasseId: l.kasseId, art: "einlage", betrag: 100_00, notiz: "" }, l.jetzt);
    await verkaufe(l, [{ artikelId: l.brot }]);
    const karte = await verkaufe(l, [{ artikelId: l.kerze }], "karte");
    const storno = await l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId: karte, grund: "Vertippt" }, l.jetzt);
    expect(await l.kasse.zaehlstand(l.kasseId)).toMatchObject({ zNummer: 1, anfangsbestand: 0, bestand: 104_20, umsatz: { bar: 4_20, karte: 0, belege: 3 } });
    await l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: 104_20 }, l.jetzt);
    expect(await l.kasse.zaehlstand(l.kasseId)).toBeNull();
    expect(await l.kasse.letzteAbschluesse(l.kasseId)).toMatchObject([
      { zNummer: 1, tag: "2027-01-04", bestand: 104_20, gezaehlt: 104_20, umsatz: { bar: 4_20 }, offen: false },
    ]);
    expect(await l.kasse.ladeBelegangaben(karte)).toMatchObject({
      bediener: "Lea Muster",
      zahlart: "Karte",
      storniert: null,
      storniertMit: { id: storno.vorgangId },
    });
    expect(await l.kasse.ladeBelegangaben(storno.vorgangId)).toMatchObject({ notiz: "Vertippt", storniert: { id: karte }, storniertMit: null });
  });

  it("zeigt dem Kassierer den laufenden Kassentag, ältere Belege nur zur genauen Nummer", async () => {
    await verkaufe(l, [{ artikelId: l.brot }]);
    await l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: null }, l.jetzt);
    await verkaufe(l, [{ artikelId: l.kerze }]);
    const nummern = async (suche?: string) => (await l.kasse.listeBelege({ seite: 0, nurOffenerTag: true, suche })).belege.map((b) => b.nummer);
    expect(await nummern()).toEqual([2]);
    expect(await nummern("Roggenbrot")).toEqual([]);
    expect(await nummern("1")).toEqual([1]);
    expect((await l.kasse.listeBelege({ seite: 0 })).belege).toHaveLength(2);
  });

  it("legt die Angaben für Mein ELSTER bereit, erinnert mit Frist und hält die Mitteilung fest", async () => {
    await l.sql`update openbuch_ladenkassen set in_betrieb_am = '2027-01-04'`;
    const daten = await l.kasse.mitteilungsDaten("2027-01-10");
    expect(daten.pflichten).toMatchObject([{ kasse: "Tresen", anlass: "inbetriebnahme", frist: "2027-02-04" }]);
    const wert = (label: string) => daten.kassen[0]!.angaben.find((a) => a.label === label)?.wert;
    const [kasse] = await l.kasse.alleKassen();
    expect(wert("Seriennummer des elektronischen Aufzeichnungssystems")).toBe(kasse!.kasse.seriennummer);
    expect(wert("Seriennummer der TSE")).toBe(kasse!.tse.seriennummer);
    expect(wert("Datum der Inbetriebnahme")).toBe("04.01.2027");
    // Das Aufzeichnungssystem ist die Software, das Tablet nur eine Bemerkung (FAQ des BMF, Frage 12)
    expect([wert("Hersteller"), wert("Modell"), wert("Bemerkungen zum elektronischen Aufzeichnungssystem")]).toEqual([
      "OpenBuch",
      "OpenBuch Ladenkasse",
      "Läuft auf iPad",
    ]);
    const { listFristen } = await import("../finanzamt/index.ts");
    const meine = async () => (await listFristen("2027-01-10")).filter((f) => f.link.startsWith("/ladenkasse") && f.art === "kasse");
    expect(await meine()).toMatchObject([{ datum: "2027-02-04", titel: "Kasse „Tresen“ beim Finanzamt melden", status: "offen" }]);
    await l.kasse.merkeMitteilung(lea.id, { am: "2027-01-10" }, "2027-01-10");
    expect((await l.kasse.mitteilungsDaten("2027-01-10")).pflichten).toEqual([]);
    expect(await meine()).toEqual([]);
    await expect(l.kasse.merkeMitteilung(lea.id, { am: "2027-01-10" }, "2027-01-10")).rejects.toThrow("nichts offen");
  });

  it("meldet einen Ausfall, zählt seine Belege und nennt danach sein Ende", async () => {
    l.fiskaly.stoere((a) => (a.pfad.includes("/tx/") ? { art: "status", status: 423, code: "E_TSS_DEFECTIVE" } : undefined));
    const vorgangId = await erfasse(l, [{ artikelId: l.brot }]);
    await l.kasse.bezahle(lea.id, { vorgangId, zahlart: "bar", summe: 4_20 }, l.jetzt);
    expect((await l.kasse.kassenHinweise(l.jetzt)).filter((h) => h.art === "ausfall")).toMatchObject([{ dringend: true }]);
    expect(await l.kasse.listeAusfaelle()).toMatchObject([{ tse: "TSE Laden", ende: null, belege: 1 }]);
    l.fiskaly.stoere(null);
    stelle(l, "2027-01-04", "11:00");
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect((await l.kasse.listeAusfaelle())[0]!.ende).not.toBeNull();
    expect((await l.kasse.kassenHinweise(l.jetzt)).filter((h) => h.art === "ausfall")).toEqual([]);
  });

  it("schließt, bucht und sichert von selbst, was vom Vortag liegen blieb", async () => {
    await verkaufe(l, [{ artikelId: l.brot }]);
    stelle(l, "2027-01-05", "00:30");
    expect(await l.kasse.runDueLadenkassen(l.jetzt)).toEqual({ gesichert: 1, fehler: [] });
    expect(await l.kasse.letzteAbschluesse(l.kasseId)).toMatchObject([{ tag: "2027-01-04", gezaehlt: null, offen: false }]);
    expect(await l.kasse.runDueLadenkassen(l.jetzt)).toEqual({ gesichert: 0, fehler: [] });
  });

  it("gibt den Beleg nur mit eingeschaltetem Kundenportal über einen Link heraus, den niemand raten kann", async () => {
    const id = await verkaufe(l, [{ artikelId: l.brot }]);
    await l.sql`delete from openbuch_portal_settings`;
    expect(await l.kasse.kassenbonLink(id)).toBeNull();
    await l.sql`insert into openbuch_portal_settings (id, active, base_url) values (1, true, 'https://laden.example.com')`;
    const { url } = (await l.kasse.kassenbonLink(id))!;
    const kennung = url.split("/").at(-2)!;
    const datei = await l.kasse.kassenbonZumLink(kennung, l.jetzt);
    expect(new TextDecoder().decode(datei!.bytes.slice(0, 5))).toBe("%PDF-");
    expect(await l.kasse.kassenbonZumLink(`${kennung.slice(0, -1)}${kennung.endsWith("A") ? "B" : "A"}`, l.jetzt)).toBeNull();
    // Nach einem Jahr führt er ins Leere
    expect(await l.kasse.kassenbonZumLink(kennung, new Date("2027-12-30T10:00:00Z"))).not.toBeNull();
    expect(await l.kasse.kassenbonZumLink(kennung, new Date("2028-01-08T10:00:00Z"))).toBeNull();
    await l.sql`update openbuch_portal_settings set active = false`;
    expect(await l.kasse.kassenbonZumLink(kennung, l.jetzt)).toBeNull();
  });
});
