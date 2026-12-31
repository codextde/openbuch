import { kassentagStand } from "@haben/core";
import { beforeEach, describe, expect, it } from "vitest";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung } from "./test-korrektur-ausbuchung.ts";

/** Kassenabschlüsse aus einer Datei buchen (openbuch/kassenimport.ts). Alle Daten sind erfunden. */
const HEUTE = "2026-12-01";
const KOPF = "Datum;Z-Nummer;Kasse;Umsatz 19 %;Umsatz 7 %;Umsatz ohne Steuer;Karte;Trinkgeld auf Karte";
const csv = (...zeilen: string[]) => new TextEncoder().encode([KOPF, ...zeilen].join("\r\n"));

describe.skipIf(!testDatabaseUrl)("Kassenabschlüsse einlesen (Postgres)", { timeout: 240_000 }, () => {
  const u = umgebung();
  beforeEach(() => leeren(u.sql)`truncate openbuch_tageseinnahmen, openbuch_kassen_namen, vat_returns cascade`, 60_000);
  const klein = async () => (await import("../stammdaten/index.ts")).kleinunternehmerStand();
  const zeige = async (datei: Uint8Array) => u.bank.zeigeKassenimport(datei, await klein(), HEUTE, []);
  const buche = async (datei: Uint8Array, tage: string[], kassen: Record<string, string> = { "": "" }, anbieter = "SumUp") =>
    u.bank.bucheKassenimport(actor, datei, { kassen, anbieter: { Karte: anbieter }, tage }, await klein(), HEUTE);
  /** Wie der Browser: der Stand jedes Tages unter dem Namen, der im Feld steht */
  const stand = async (datei: Uint8Array, kassen?: Record<string, string>) => {
    const vorschau = await zeige(datei);
    const name = (id: string) => kassen?.[id] ?? vorschau.kassen.find((k) => k.id === id)!.name;
    return vorschau.tage.map((t) => kassentagStand({ ...t, kasse: name(t.kasse), kassenId: t.kasse }, t.gebuchte).art);
  };
  const zeilen = async () => (await u.bank.cashBook(2026)).entries.length;

  it("bucht die gewählten Tage wie von Hand eingetragene, jeden nur einmal", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const datei = csv("05.10.2026;1;;119,00;10,70;;50,00;", "06.10.2026;2;;238,00;;;;", "07.10.2026;3;;x;;;;", "24.12.2026;4;;119,00;;;;");
    const vorschau = await zeige(datei);
    expect(vorschau.kassen).toEqual([{ id: "", name: "" }]);
    expect(vorschau.zahlarten).toEqual([{ name: "Karte", anbieter: "Karte" }]);
    expect(vorschau.tage.map((t) => [t.zNummer, t.umsatz, t.karten, t.bar, t.probleme.length])).toEqual([
      [1, 12_970, 5_000, 7_970, 0],
      [2, 23_800, 0, 23_800, 0],
      [3, 0, 0, 0, 1],
      [4, 11_900, 0, 11_900, 1],
    ]);
    expect(await stand(datei)).toEqual(["neu", "neu", "neu", "neu"]);

    const ids = vorschau.tage.map((t) => t.id);
    expect(await buche(datei, ids.slice(0, 2))).toEqual({ gebucht: 2 });
    const { entries } = await u.bank.cashBook(2026);
    expect(entries.map((e) => e.amount)).toEqual([11_900, 1_070, -5_000, 23_800]);
    expect(await u.bank.cashBalance(undefined, "2026-10-06")).toBe(31_770);

    expect(await stand(datei)).toEqual(["da", "da", "neu", "neu"]);
    expect((await zeige(datei)).zahlarten).toEqual([{ name: "Karte", anbieter: "SumUp" }]);
    await expect(buche(datei, ids.slice(0, 1))).rejects.toThrow("05.10.2026 · Z 1: Der Abschluss steht schon im Kassenbuch.");
    await expect(buche(datei, ids.slice(2, 3))).rejects.toThrow("07.10.2026 · Z 3: „x“");
    expect(await zeilen()).toBe(4);

    const { abweichungen, euerAbgleich } = await import("./abgleich.ts");
    expect(abweichungen((await euerAbgleich(2026)).zeilen)).toEqual([]);
  });

  it("bucht einen Tag ohne Z-Nummer kein zweites Mal", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll" });
    const datei = csv("05.10.2026;;;119,00;;;;");
    const ids = (await zeige(datei)).tage.map((t) => t.id);
    expect(await buche(datei, ids)).toEqual({ gebucht: 1 });
    expect(await stand(datei)).toEqual(["da"]);
    await expect(buche(datei, ids)).rejects.toThrow("Der Abschluss steht schon im Kassenbuch.");
  });

  it("erkennt eine umbenannte Kasse an ihrer ID und warnt bei von Hand eingetragenen Einnahmen", async () => {
    const datei = csv("05.10.2026;1;K1;119,00;;;;");
    const ids = (await zeige(datei)).tage.map((t) => t.id);
    await buche(datei, ids, { K1: "" });
    expect(await stand(datei, { K1: "Theke" })).toEqual(["da"]);
    await expect(buche(datei, ids, { K1: "Theke" })).rejects.toThrow("schon im Kassenbuch");
    expect(await zeilen()).toBe(1);

    await u.bank.bucheTageseinnahme(
      actor,
      { datum: "2026-10-06", zNummer: 9, kasse: "Alt", umsaetze: [{ steuer: { behandlung: "regulaer", steuersatz: 1900 }, betrag: 11_900 }] },
      HEUTE,
    );
    await u.bank.createCashIncome(
      actor,
      { date: "2026-10-07", amount: 5_000, text: "Marktstand", steuer: { behandlung: "regulaer", steuersatz: 1900 } },
      HEUTE,
    );
    expect(await stand(csv("06.10.2026;2;K1;119,00;;;;", "07.10.2026;3;K1;119,00;;;;", "08.10.2026;4;K1;119,00;;;;"))).toEqual(["warnung", "warnung", "neu"]);
  });

  it("bucht eine zweite Kasse mit denselben Z-Nummern und schlägt ihre ID als Namen vor", async () => {
    const erste = csv("05.10.2026;1;K1;119,00;;;;", "06.10.2026;2;K1;119,00;;;;");
    await buche(
      erste,
      (await zeige(erste)).tage.map((t) => t.id),
      { K1: "" },
    );
    const zweite = csv("05.10.2026;1;K2;50,00;;;;", "07.10.2026;2;K2;50,00;;;;");
    const vorschau = await zeige(zweite);
    expect(vorschau.kassen).toEqual([{ id: "K2", name: "K2" }]);
    expect(await stand(zweite)).toEqual(["neu", "neu"]);
    expect(await stand(zweite, { K2: "" })).toEqual(["konflikt", "konflikt"]);
    const ids = vorschau.tage.map((t) => t.id);
    await expect(buche(zweite, ids, { K2: "" })).rejects.toThrow("eigenen Namen");
    expect(await buche(zweite, ids, { K2: "K2" })).toEqual({ gebucht: 2 });
    expect(await stand(erste)).toEqual(["da", "da"]);
  });

  it("nennt vor dem Buchen, was schon gemeldet, abgeschlossen oder zu groß ist, und bucht alle Tage oder keinen", async () => {
    await u.sql`insert into year_closings (year) values (2025)`;
    await u.sql`insert into vat_returns (year, month, status) values (2026, 9, 'sent')`;
    const datei = csv("30.12.2025;1;;119,00;;;;", "05.09.2026;2;;119,00;;;;", "05.10.2026;3;;119,00;;;;", "06.10.2026;4;;1000000,01;;;;");
    const { tage } = await zeige(datei);
    expect(tage.map((t) => [t.probleme[0] ?? null, t.gemeldet])).toEqual([
      [expect.stringContaining("Das Jahr 2025 ist abgeschlossen"), true],
      [null, true],
      [null, false],
      [expect.stringContaining("1.000.000 €"), false],
    ]);
    const ids = tage.map((t) => t.id);
    await expect(buche(datei, ids.slice(1))).rejects.toThrow("06.10.2026 · Z 4");
    expect(await zeilen()).toBe(0);
    expect((await u.sql`select 1 from openbuch_kassen_namen`).length).toBe(0);
    await expect(buche(datei, [ids[2]!, "|2026-01-01|9"])).rejects.toThrow("passt nicht zur Datei");
    expect(await buche(datei, ids.slice(1, 3))).toEqual({ gebucht: 2 });
  });

  it("nimmt die schon gebuchten Tage zurück, wenn einer mittendrin scheitert", async () => {
    const zwei = csv("05.10.2026;1;K1;119,00;;;;", "05.10.2026;1;K2;50,00;;;;");
    const ids = (await zeige(zwei)).tage.map((t) => t.id);
    await expect(buche(zwei, ids, { K1: "Laden", K2: "laden" })).rejects.toThrow("Gebucht ist deshalb keiner der Tage");
    expect(await zeilen()).toBe(0);
    expect(await buche(zwei, ids, { K1: "K1", K2: "K2" })).toEqual({ gebucht: 2 });
  });
});
