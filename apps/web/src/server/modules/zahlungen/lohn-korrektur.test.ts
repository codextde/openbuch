import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { ACTOR as actor, HEUTE as heute, JENS, LENA, type Lohnumgebung, lohnumgebung } from "./test-lohn.ts";

/*
 * Was nach einer Korrektur für welchen Monat noch zu zahlen ist (lohn/zahlstand.ts) mit Postgres: Die Seite Lohn, die Liste der
 * Überweisungen, die Datei und die Kasse nennen denselben Betrag, und die Buchhaltung geht danach auf. Jeden Weg gegen jede
 * Korrektur prüft doppelt-bezahlt.test.ts, beliebige Folgen lohn-zufall.test.ts.
 */

describe.skipIf(!testDatabaseUrl)("Zahlen nach einer Lohnkorrektur (Postgres)", () => {
  let u: Lohnumgebung;
  beforeAll(async () => {
    u = await lohnumgebung();
  }, 120_000);
  afterAll(() => u?.sql.end());
  beforeEach(() => u.zuruecksetzen());

  it("lässt einen noch nicht bezahlten Monat mit dem alten Betrag stehen, wenn der nächste Lohn den Unterschied verrechnet", async () => {
    await u.lohn.saveEmployee(actor, null, LENA);
    const juni = await u.festerMonat(6);
    const bezuege = { neu: [{ lohnart: "auslagen", betrag: 100_00 }], grund: "Auslagen", gegengeprueft: true };
    await u.lohn.korrigieren(actor, { id: juni.id, ...bezuege, verrechnung: "naechster_lohn" }, heute);
    expect(await u.offen(6)).toEqual([juni.auszahlung]);
    const juli = await u.festerMonat(7);
    expect(juli.auszahlung).toBe(juni.auszahlung + 100_00);
    expect(await u.offen(6, 7)).toEqual([juni.auszahlung, juli.auszahlung]);
    expect(await u.saldo()).toBe(juni.auszahlung + juli.auszahlung);
    expect((await u.datei(6)).betrag).toBe(juni.auszahlung);
    expect(await u.offen(6, 7)).toEqual([0, juli.auszahlung]);
  });

  it("fragt bei einem getrennten Ausgleich, ob der alte Betrag bezahlt ist, und zahlt danach alles oder nur den Unterschied", async () => {
    await u.lohn.saveEmployee(actor, null, LENA);
    const mai = await u.festerMonat(5);
    const juni = await u.festerMonat(6);
    await expect(u.korrigieren(6, 100_00, "getrennt")).rejects.toThrow("Sag dazu, ob der alte Betrag schon bezahlt ist.");
    await u.korrigieren(6, 100_00, "getrennt", false);
    await u.korrigieren(5, 100_00, "getrennt", true);
    expect(await u.offen(5, 6)).toEqual([100_00, juni.auszahlung + 100_00]);
    // Derselbe Vermerk wie unter „Überweisungen“, dort nimmt ihn die Person zurück
    await u.zahlungen.erledigtZuruecknehmen(actor, `lohn:${mai.id}`);
    expect(await u.offen(5)).toEqual([mai.auszahlung + 100_00]);
  });

  it("zählt mehrere getrennte Korrekturen zusammen und zahlt jeden Unterschied einmal, auch aus der Kasse und für einen älteren Monat", async () => {
    await u.lohn.saveEmployee(actor, null, LENA);
    const maerz = await u.festerMonat(3);
    await u.festerMonat(4);
    expect((await u.lohndatei(3)).betrag).toBe(maerz.auszahlung);
    // Die Datei trägt den Tag der Datenbank, vor ihm bucht die Bank sie nicht
    await u.abgebucht(maerz.auszahlung, today());
    await u.korrigieren(3, 100_00, "getrennt");
    await u.korrigieren(3, 50_00, "getrennt", false);
    expect(await u.offen(3)).toEqual([150_00]);
    expect(await u.saldo()).toBe(150_00 + (await u.abrechnung(4)).auszahlung);
    expect((await u.datei(3)).betrag).toBe(150_00);
    expect(await u.offen(3)).toEqual([0]);

    await u.korrigieren(3, 25_00, "getrennt");
    expect(await u.bar(3)).toBe(25_00);
    expect(await u.offen(3)).toEqual([0]);
    await expect(u.bar(3)).rejects.toThrow();
  });

  it("bietet nach einer Korrektur mit derselben Auszahlung nichts noch einmal an", async () => {
    await u.lohn.saveEmployee(actor, null, LENA);
    const juni = await u.festerMonat(6);
    expect(await u.bar(6)).toBe(juni.auszahlung);
    const neu = [
      { lohnart: "erholungsbeihilfe", betrag: 40_00 },
      { lohnart: "nettoabzug", betrag: 40_00 },
    ];
    await u.lohn.korrigieren(actor, { id: juni.id, neu, grund: "Vergessen", verrechnung: "getrennt", gegengeprueft: true }, heute);
    expect((await u.abrechnung(6)).auszahlung).toBe(juni.auszahlung);
    expect(await u.offen(6)).toEqual([0]);
    await expect(u.bar(6)).rejects.toThrow();
  });

  it("zahlt anderen ihren Lohn, auch wenn jemand zu viel bekommen hat", async () => {
    await u.lohn.saveEmployee(actor, null, LENA);
    const mai = await u.festerMonat(5);
    await u.abgebucht(mai.auszahlung, "2026-05-28");
    await u.korrigieren(5, -200_00, "getrennt");
    expect(await u.offen(5)).toEqual([0]);
    await u.lohn.saveEmployee(actor, null, JENS);
    await u.festerMonat(6);
    const jens = await u.abrechnung(6, "Jens");
    expect(await u.saldo()).toBe(2 * jens.auszahlung - 200_00);
    expect(await u.bar(6)).toBe(jens.auszahlung);
    expect(await u.bar(6, { vorname: "Jens" })).toBe(jens.auszahlung);
    // Lena überweist zurück
    await u.abgebucht(-200_00, "2026-06-30");
    expect(await u.saldo()).toBe(0);
  });

  it("zahlt einen verrechneten Unterschied nach einem einfachen Storno nicht noch einmal", async () => {
    await u.lohn.saveEmployee(actor, null, LENA);
    const mai = await u.festerMonat(5);
    expect((await u.datei(5)).betrag).toBe(mai.auszahlung);
    await u.korrigieren(5, 100_00, "naechster_lohn");
    const juni = await u.festerMonat(6);
    expect(juni.auszahlung).toBe(mai.auszahlung + 100_00);
    await u.korrigieren(5, 50_00, "naechster_lohn");
    expect(await u.offen(5, 6)).toEqual([0, juni.auszahlung]);

    // Die 100 € stehen fest im Juni, die 50 € noch nirgends: Sie kommen mit der neuen Abrechnung für Mai
    await u.lohn.stornieren(actor, { id: (await u.abrechnung(5)).id, grund: "Falsch" }, heute);
    await u.lohn.festschreiben(actor, { id: (await u.abrechnung(5)).id, gegengeprueft: true }, heute);
    expect((await u.abrechnung(5)).auszahlung).toBe(mai.auszahlung + 150_00);
    expect(await u.offen(5, 6)).toEqual([50_00, juni.auszahlung]);
    const juli = await u.festerMonat(7);
    expect(juli.auszahlung).toBe(mai.auszahlung);
  });

  it("verrechnet nach einem einfachen Storno nichts, was schon in der neuen Abrechnung steht", async () => {
    await u.lohn.saveEmployee(actor, null, LENA);
    const mai = await u.festerMonat(5);
    expect((await u.datei(5)).betrag).toBe(mai.auszahlung);
    await u.korrigieren(5, 100_00, "naechster_lohn");
    await u.korrigieren(5, 50_00, "naechster_lohn");
    await u.lohn.stornieren(actor, { id: (await u.abrechnung(5)).id, grund: "Falsch" }, heute);
    await u.lohn.festschreiben(actor, { id: (await u.abrechnung(5)).id, gegengeprueft: true }, heute);
    const juni = await u.festerMonat(6);
    expect(juni.auszahlung).toBe(mai.auszahlung);
    expect(await u.offen(5, 6)).toEqual([150_00, juni.auszahlung]);
  });
});
