import { addDays, germanDay } from "@haben/core";
import { describe, expect, it } from "vitest";
import { umsatzsteuerAufgaben, voranmeldungStand } from "./uebersicht-umsatzsteuer.ts";
import type { UebersichtDaten } from "./UebersichtKennzahlen.tsx";

/** September, seit fünf Tagen überfällig, mit 1.500 € Zahllast und einem offenen August davor */
const daten = (felder: Record<string, unknown> = {}) =>
  ({
    period: { year: 2026, month: 9 },
    computedKz83: 150_000,
    kleinunternehmer: false,
    exempt: false,
    current: null,
    dueDate: addDays(germanDay(), -5),
    voranmeldungenAb: null,
    vatAngemeldet: 0,
    vatPaid: 0,
    vatOpen: [],
    vatFruehere: [{ year: 2026, month: 8, faellig: addDays(germanDay(), -35), berechnet: 80_000, gezahlt: 0 }],
    invoices: { bank: [{ purpose: "steuer", balance: 10_000 }] },
    ...felder,
  }) as unknown as UebersichtDaten;

describe("Umsatzsteuer in der Übersicht, wenn die Steuerberatung meldet", () => {
  it("mahnt sonst die fehlende Voranmeldung und das zu knappe Steuerkonto an", () => {
    const stand = voranmeldungStand(daten());
    expect(stand.ueberfaellig).toBe(true);
    const titel = umsatzsteuerAufgaben(daten(), stand).map((t) => t.title);
    expect(titel[0]).toBe("Voranmeldung September 2026 senden");
    expect(titel.length).toBeGreaterThan(1);
  });

  it("zeigt nach der Fälligkeit weder eine Aufgabe noch eine offene Zahllast", () => {
    const stand = voranmeldungStand(daten(), true);
    expect(stand).toMatchObject({ ueberfaellig: false, taxShortfall: 0, ohneAbgabeOffen: [] });
    expect(umsatzsteuerAufgaben(daten(), stand)).toEqual([]);
  });

  it("nennt vor der Fälligkeit nur, was auf dem Steuerkonto fehlt", () => {
    const bald = daten({ dueDate: addDays(germanDay(), 5) });
    const aufgaben = umsatzsteuerAufgaben(bald, voranmeldungStand(bald, true));
    expect(aufgaben).toHaveLength(1);
    expect(aufgaben[0]!.title).not.toContain("senden");
    expect(voranmeldungStand(bald, true).taxShortfall).toBe(140_000);
  });
});
