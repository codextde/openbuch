import { describe, expect, it } from "vitest";
import {
  bedingungssatzProblem,
  BEDINGUNG_VORSCHLAEGE,
  geltendeBedingung,
  giltOhneRechnung,
  nenntSkonto,
  zahlungsbedingungSchema,
} from "./zahlungsbedingungen.ts";

const bedingung = { name: "30 Tage, 8 Tage 2 %", paymentTermDays: 30, skonto: [{ days: 8, percent: 200 }], textDe: "", textEn: "" };

describe("Zahlungsbedingungen", () => {
  it("die Vorschläge sind gültig", () => {
    for (const vorschlag of BEDINGUNG_VORSCHLAEGE) expect(zahlungsbedingungSchema.safeParse(vorschlag).success, vorschlag.name).toBe(true);
  });

  it("nimmt kein Skonto, dessen Frist über das Zahlungsziel hinausgeht", () => {
    expect(zahlungsbedingungSchema.safeParse({ ...bedingung, paymentTermDays: 7 }).success).toBe(false);
    expect(zahlungsbedingungSchema.safeParse(bedingung).success).toBe(true);
  });

  it("gilt am Beleg nur, solange Zahlungsziel und Skonto ihre sind", () => {
    expect(geltendeBedingung(bedingung, { paymentTermDays: 30, skonto: [{ percent: 200, days: 8 }] })).toBe(bedingung);
    expect(geltendeBedingung(bedingung, { paymentTermDays: 14, skonto: bedingung.skonto })).toBeNull();
    expect(geltendeBedingung(bedingung, { paymentTermDays: 30, skonto: [] })).toBeNull();
    expect(geltendeBedingung(null, { paymentTermDays: 30, skonto: [] })).toBeNull();
  });

  it("prüft den eigenen Satz auf fremde Platzhalter, fehlende Stufen und lose Klammern", () => {
    expect(bedingungssatzProblem("Zahlbar bis {faellig}, bis {skonto_faellig} mit {skonto_prozent} Skonto.", 1)).toBeNull();
    expect(bedingungssatzProblem("Zahlbar bis {frist}.", 0)).toBe("Den Platzhalter {frist} gibt es hier nicht.");
    expect(bedingungssatzProblem("{skonto_prozent_2} Skonto", 1)).toBe("{skonto_prozent_2} braucht eine 2. Skontostufe.");
    expect(bedingungssatzProblem("Zahlbar {sofort", 0)).toBe("Eine geschweifte Klammer gehört zu keinem Platzhalter.");
  });

  it("weiß, ob ein Satz sein Skonto nennt und ob er ohne Rechnung gilt", () => {
    expect(nenntSkonto("Zahlbar in {tage} Tagen.")).toBe(false);
    expect(nenntSkonto("Mit Abzug {zu_zahlen}.")).toBe(true);
    expect(giltOhneRechnung("{skonto_prozent} in {skonto_tage} Tagen")).toBe(true);
    expect(giltOhneRechnung("Zahlbar bis {faellig}")).toBe(false);
  });
});
