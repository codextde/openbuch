import { beforeEach, describe, expect, it } from "vitest";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung } from "./test-korrektur-ausbuchung.ts";

/** Kassenabschlüsse aus einer Datei buchen (openbuch/kassenimport.ts). Alle Daten sind erfunden. */
const HEUTE = "2026-12-01";
const KOPF = "Datum;Z-Nummer;Kasse;Umsatz 19 %;Umsatz 7 %;Umsatz ohne Steuer;Karte;Trinkgeld auf Karte";
const csv = (...zeilen: string[]) => new TextEncoder().encode([KOPF, ...zeilen].join("\r\n"));

describe.skipIf(!testDatabaseUrl)("Kassenabschlüsse einlesen (Postgres)", { timeout: 240_000 }, () => {
  const u = umgebung();
  beforeEach(() => leeren(u.sql)`truncate openbuch_tageseinnahmen, openbuch_kassen_namen cascade`, 60_000);
  const klein = async () => (await import("../stammdaten/index.ts")).kleinunternehmerStand();
  const zeige = async (datei: Uint8Array) => u.bank.zeigeKassenimport(datei, await klein(), HEUTE, []);
  const buche = async (datei: Uint8Array, tage: string[], anbieter = "SumUp") =>
    u.bank.bucheKassenimport(actor, datei, { kassen: { "": "" }, anbieter: { Karte: anbieter }, tage }, await klein(), HEUTE);

  it("bucht die gewählten Tage wie von Hand eingetragene, jeden nur einmal", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const datei = csv("05.10.2026;1;;119,00;10,70;;50,00;", "06.10.2026;2;;238,00;;;;", "07.10.2026;3;;x;;;;", "24.12.2026;4;;119,00;;;;");
    const vorschau = await zeige(datei);
    expect(vorschau.zahlarten).toEqual([{ name: "Karte", anbieter: "Karte" }]);
    expect(vorschau.tage.map((t) => [t.zNummer, t.umsatz, t.karten, t.bar, t.probleme.length, t.schonDa])).toEqual([
      [1, 12_970, 5_000, 7_970, 0, false],
      [2, 23_800, 0, 23_800, 0, false],
      [3, 0, 0, 0, 1, false],
      [4, 11_900, 0, 11_900, 1, false],
    ]);

    const ids = vorschau.tage.map((t) => t.id);
    expect(await buche(datei, ids.slice(0, 2))).toEqual({ gebucht: 2, fehler: null });
    const { entries } = await u.bank.cashBook(2026);
    expect(entries.map((e) => e.amount)).toEqual([11_900, 1_070, -5_000, 23_800]);
    expect(await u.bank.cashBalance(undefined, "2026-10-06")).toBe(31_770);

    const danach = await zeige(datei);
    expect(danach.tage.map((t) => t.schonDa)).toEqual([true, true, false, false]);
    expect(danach.zahlarten).toEqual([{ name: "Karte", anbieter: "SumUp" }]);
    expect((await buche(datei, ids.slice(0, 1))).gebucht).toBe(0);
    expect((await buche(datei, ids.slice(2, 3))).fehler).toContain("07.10.2026 · Z 3: „x“");
    expect((await u.bank.cashBook(2026)).entries).toHaveLength(4);

    const { abweichungen, euerAbgleich } = await import("./abgleich.ts");
    expect(abweichungen((await euerAbgleich(2026)).zeilen)).toEqual([]);
  });

  it("bucht einen Tag ohne Z-Nummer kein zweites Mal", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll" });
    const datei = csv("05.10.2026;;;119,00;;;;");
    const ids = (await zeige(datei)).tage.map((t) => t.id);
    expect(await buche(datei, ids)).toEqual({ gebucht: 1, fehler: null });
    expect(await buche(datei, ids)).toEqual({ gebucht: 0, fehler: "05.10.2026: Für diesen Tag steht schon eine Tageseinnahme im Kassenbuch." });
  });
});
