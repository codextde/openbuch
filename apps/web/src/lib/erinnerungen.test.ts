import { jeMahnmail } from "@haben/core";
import { describe, expect, it, vi } from "vitest";
import { bestaetigung, type Erinnerung, erinnerungenFreigeben, erinnerungenText, gemeinsameFrist, wartendText, zeilenHinweise } from "./erinnerungen.ts";

const erinnerung = (n: number, werte: Partial<Erinnerung> = {}): Erinnerung => ({
  id: `r${n}`,
  number: `2026-00${n}`,
  customer: `Kunde ${n}`,
  dueDate: "2026-10-01",
  open: n * 10_000,
  empfaenger: `k${n}@example.com`,
  level: 1,
  fee: 0,
  flatFee: 0,
  interest: 0,
  total: n * 10_000,
  frist: 10,
  fristBis: null,
  gruppe: `k${n}`,
  automatisch: false,
  hinweise: [],
  pruefen: false,
  ...werte,
});
const auswahl = [1, 2, 3, 4, 5, 6, 7].map((n) => erinnerung(n));
const steuerung = { weiter: () => true, fortschritt: () => {} };
const gesendet = (id: string) => ({ id, nummer: id, fehler: null, versand: { status: "gesendet" as const } });

describe("Zahlungserinnerungen freigeben (#4064)", () => {
  it("nennt vor dem Senden, was hinausgeht: einzeln Rechnung, Kunde und Adresse, sonst Summe und Frist", () => {
    expect([erinnerungenText(1), erinnerungenText(3)]).toEqual(["Eine Zahlungserinnerung", "3 Zahlungserinnerungen"]);
    const angaben = (...eingabe: Parameters<typeof bestaetigung>) => bestaetigung(...eingabe).map((f) => [f.label, f.value.replaceAll("\u00a0", " ")]);
    expect(angaben(auswahl.slice(0, 1), 10)).toEqual([
      ["Rechnung", "2026-001"],
      ["Kunde", "Kunde 1"],
      ["Empfänger", "k1@example.com"],
      ["Zahlungsfrist", "10 Tage"],
      ["Offener Betrag", "100,00 €"],
    ]);
    expect(angaben(auswahl.slice(0, 2), 1)).toEqual([
      ["Zahlungsfrist", "1 Tag"],
      ["Offener Betrag", "300,00 €"],
    ]);
    // Erneut geht dieselbe Erinnerung hinaus, mit der Frist vom ersten Versuch
    expect(angaben(auswahl.slice(0, 2))).toEqual([["Offener Betrag", "300,00 €"]]);
  });

  it("sagt im Mahnwesen, was wartet, was nicht hinausging und was angehalten ist", () => {
    expect(wartendText({ bereit: 0, nichtGesendet: 0, angehalten: 0 })).toBeNull();
    expect(wartendText({ bereit: 1, nichtGesendet: 0, angehalten: 0 })).toBe("Zahlungserinnerungen: 1 wartet auf deine Freigabe.");
    expect(wartendText({ bereit: 2, nichtGesendet: 1, angehalten: 3 })).toBe(
      "Zahlungserinnerungen: 2 warten auf deine Freigabe, 1 nicht gesendet, 3 angehalten.",
    );
  });

  it("schickt in Paketen genau das, was die Seite gezeigt hat", async () => {
    const aufruf = vi.fn(async (teil: { id: string }[]) => teil.map((e) => gesendet(e.id)));
    expect(await erinnerungenFreigeben(auswahl, aufruf, steuerung)).toEqual({
      nichtFreigegeben: [],
      meldung: "7 Zahlungserinnerungen gesendet.",
      gelungen: true,
    });
    expect(aufruf.mock.calls.map(([teil]) => teil.length)).toEqual([5, 2]);
    expect(aufruf.mock.calls[0]![0][0]).toEqual({ id: "r1", open: 10_000, empfaenger: "k1@example.com", level: 1, total: 10_000 });
  });

  it("nennt, was nicht hinausging, mit seinem Grund", async () => {
    const aufruf = async () => [
      gesendet("r1"),
      { id: "r2", nummer: "2026-002", fehler: "Nicht mahnen bis 31.10.2026.", versand: null },
      { id: "r3", nummer: "2026-003", fehler: null, versand: { status: "fehlgeschlagen" as const, fehler: "Postfach voll" } },
    ];
    expect(await erinnerungenFreigeben(auswahl.slice(0, 3), aufruf, steuerung)).toEqual({
      nichtFreigegeben: [
        { id: "r2", kunde: "Kunde 2", zeile: "2026-002", grund: "Nicht mahnen bis 31.10.2026." },
        { id: "r3", kunde: "Kunde 3", zeile: "2026-003", grund: "Postfach voll" },
      ],
      meldung: "Eine Zahlungserinnerung gesendet. 2 nicht gesendet.",
      gelungen: false,
    });
  });

  it("sagt bei einem Abbruch, was bis dahin bestätigt ist", async () => {
    const aufruf = vi.fn(async (teil: { id: string }[]) => {
      if (aufruf.mock.calls.length > 1) throw new Error("Verbindung unterbrochen");
      return teil.map((e) => gesendet(e.id));
    });
    const ende = await erinnerungenFreigeben(auswahl, aufruf, steuerung);
    expect(ende.gelungen).toBe(false);
    expect(ende.meldung).toMatch(/^Abgebrochen: .*Bestätigt ist bis dahin: 5 Zahlungserinnerungen gesendet\./);
  });

  describe("mit Mahnungen höherer Stufen", () => {
    const mahnung = erinnerung(2, { level: 2, flatFee: 4_000, interest: 234, total: 24_234, frist: 14 });
    const text = (werte: string[]) => werte.map((t) => t.replaceAll("\u00a0", " "));

    it("heißen sie zusammen Mahnungen, und die Rückfrage nennt Kosten und Summe", () => {
      expect([erinnerungenText(1, true), erinnerungenText(2, true)]).toEqual(["Eine Mahnung", "2 Mahnungen"]);
      expect(wartendText({ bereit: 1, nichtGesendet: 0, angehalten: 0, mahnungen: true })).toBe("Mahnungen: 1 wartet auf deine Freigabe.");
      const beide = [erinnerung(1), mahnung];
      expect(gemeinsameFrist(beide)).toBeNull();
      expect(text(bestaetigung(beide, gemeinsameFrist(beide)).map((f) => `${f.label}: ${f.value}`))).toEqual([
        "Zahlungsfrist: je Stufe",
        "Kosten und Zinsen: 42,34 €",
        "Verlangter Betrag: 342,34 €",
      ]);
    });

    it("steht unter der Zeile, was die Stufe kostet, was mit in die E-Mail geht und was von selbst geht", () => {
      expect(zeilenHinweise(erinnerung(1), auswahl)).toEqual([]);
      const zusammen = [mahnung, erinnerung(3, { gruppe: "k2", automatisch: true })];
      expect(text(zeilenHinweise(zusammen[0]!, zusammen))).toEqual(["Offen 200,00 €, Pauschale 40,00 €, Zinsen 2,34 €", "In einer E-Mail mit 2026-003"]);
      expect(zeilenHinweise(zusammen[1]!, zusammen)).toEqual(["In einer E-Mail mit 2026-002", "Geht beim nächsten Lauf von selbst hinaus"]);
    });

    it("trennt nie, was in eine E-Mail gehört", async () => {
      const gemischt = [erinnerung(1), erinnerung(2), ...[3, 4, 5, 6].map((n) => erinnerung(n, { gruppe: "gross" })), erinnerung(7)];
      const aufruf = vi.fn(async (teil: { id: string }[]) => teil.map((e) => gesendet(e.id)));
      expect((await erinnerungenFreigeben(gemischt, aufruf, steuerung)).gelungen).toBe(true);
      expect(aufruf.mock.calls.map(([teil]) => teil.map((e) => e.id))).toEqual([
        ["r1", "r2"],
        ["r3", "r4", "r5", "r6", "r7"],
      ]);
      expect(jeMahnmail(Array.from({ length: 12 }, (_, i) => erinnerung(i, { gruppe: "g" }))).map((m) => m.length)).toEqual([10, 2]);
    });
  });
});
