import { describe, expect, it } from "vitest";
import {
  geltenderMahnplan,
  imMahnlauf,
  letzterTagVorVerzug,
  MAHNPLAN_AUS,
  type Mahnplan,
  mahnKundenart,
  mahnplanLuecke,
  mahnplanSchema,
  type Mahnstufenplan,
  ohneKostenhinweis,
  stufeFaellig,
} from "./mahnplan.ts";
import { DUNNING_TEXTS } from "../dunning.ts";

const MAHNWESEN = { fees: { "1": 150, "2": 500, "3": 750 }, deadlineDays: 10, reminderAfterDays: 9 };
const stufe = (werte: Partial<Mahnstufenplan> = {}): Mahnstufenplan => ({ ...MAHNPLAN_AUS.stufen["1"], modus: "vorbereiten", ...werte });
const plan = (stufen: Partial<Record<"1" | "2" | "3", Mahnstufenplan>>, verzug: Mahnplan["verzug"] = "gesetz"): Mahnplan => ({
  stufen: { ...MAHNPLAN_AUS.stufen, ...stufen },
  verzug,
});

describe("Mahnplan", () => {
  it("ist ohne Einstellung ganz aus", () => {
    const geltend = geltenderMahnplan(MAHNWESEN, { firma: null, kunde: null, erinnern: false });
    expect(imMahnlauf(geltend)).toBe(false);
  });

  it("der Schalter am Kontakt bereitet die Zahlungserinnerung auch ohne Plan der Firma vor, die übrigen Stufen nicht", () => {
    const { stufen } = geltenderMahnplan(MAHNWESEN, { firma: null, kunde: null, erinnern: true });
    expect([stufen[1].modus, stufen[2].modus, stufen[3].modus]).toEqual(["vorbereiten", "aus", "aus"]);
    expect(stufen[1]).toMatchObject({ tage: 9, frist: 10 });
  });

  it("der Schalter macht aus „automatisch“ nicht „vorbereiten“ und gilt nicht neben einem eigenen Plan", () => {
    const firma = plan({ "1": stufe({ modus: "automatisch" }) });
    expect(geltenderMahnplan(MAHNWESEN, { firma, kunde: null, erinnern: true }).stufen[1].modus).toBe("automatisch");
    expect(imMahnlauf(geltenderMahnplan(MAHNWESEN, { firma, kunde: MAHNPLAN_AUS, erinnern: true }))).toBe(false);
  });

  it("nimmt Gebühr und Frist aus den Firmendaten, wenn die Stufe keine nennt; die Zahlungserinnerung kostet nie etwas", () => {
    const firma = plan({
      "1": stufe({ gebuehr: 300, zinsen: true, pauschale: true }),
      "2": stufe({ zinsen: true }),
      "3": stufe({ gebuehr: 0, frist: 7, tage: 3, pauschale: true }),
    });
    const { stufen } = geltenderMahnplan(MAHNWESEN, { firma, kunde: null, erinnern: false });
    expect(stufen[1]).toEqual({ modus: "vorbereiten", tage: 9, frist: 10, gebuehr: 0, zinsen: false, pauschale: false });
    expect(stufen[2]).toEqual({ modus: "vorbereiten", tage: 7, frist: 10, gebuehr: 500, zinsen: true, pauschale: false });
    expect(stufen[3]).toEqual({ modus: "vorbereiten", tage: 3, frist: 7, gebuehr: 0, zinsen: false, pauschale: true });
  });

  it("der eigene Plan eines Kunden ohne Tage folgt den Tagen der Firma", () => {
    const { stufen } = geltenderMahnplan(MAHNWESEN, { firma: plan({ "2": stufe({ tage: 21 }) }), kunde: plan({ "2": stufe() }), erinnern: false });
    expect(stufen[2].tage).toBe(21);
  });

  it("nennt eine ausgelassene Stufe", () => {
    expect(mahnplanLuecke(plan({ "1": stufe(), "2": stufe() }))).toBeNull();
    expect(mahnplanLuecke(plan({ "1": stufe(), "3": stufe() }))).toMatch(/„Letzte Mahnung“ folgt nur auf „1\. Mahnung“/);
    expect(mahnplanLuecke(MAHNPLAN_AUS)).toBeNull();
  });

  it("lehnt unbekannte Werte ab", () => {
    expect(mahnplanSchema.safeParse(plan({ "1": stufe({ tage: 0 }) })).success).toBe(false);
    expect(mahnplanSchema.safeParse(plan({ "2": stufe({ gebuehr: -1 }) })).success).toBe(false);
    expect(mahnplanSchema.safeParse({ ...MAHNPLAN_AUS, verzug: "sofort" }).success).toBe(false);
  });
});

describe("Wann eine Stufe dran ist", () => {
  const schritt = geltenderMahnplan(MAHNWESEN, { firma: plan({ "2": stufe({ tage: 14 }) }), kunde: null, erinnern: true }).stufen;

  it("die erste zählt ab der Fälligkeit", () => {
    const seit = { faellig: "2026-09-15", letzteFrist: null };
    expect(stufeFaellig(1, schritt[1], seit, "2026-09-23")).toBe(false);
    expect(stufeFaellig(1, schritt[1], seit, "2026-09-24")).toBe(true);
  });

  it("jede weitere ab der Frist der letzten Mahnung, ohne bekannte Frist nie", () => {
    expect(stufeFaellig(2, schritt[2], { faellig: "2026-09-15", letzteFrist: "2026-10-04" }, "2026-10-17")).toBe(false);
    expect(stufeFaellig(2, schritt[2], { faellig: "2026-09-15", letzteFrist: "2026-10-04" }, "2026-10-18")).toBe(true);
    expect(stufeFaellig(2, schritt[2], { faellig: "2026-09-15", letzteFrist: null }, "2027-01-01")).toBe(false);
  });
});

describe("Beginn des Verzugs (§ 286 BGB)", () => {
  const basis = { faellig: "2026-09-15", zugang: "2026-09-01", kunde: "geschaeftskunde", verzug: "gesetz", ersteFrist: null, bundesland: null } as const;

  it("ein Unternehmen kommt 30 Tage nach Fälligkeit und Zugang auch ohne Mahnung in Verzug", () => {
    expect(letzterTagVorVerzug(basis)).toBe("2026-10-15");
    // Spät zugestellt: Es zählt der Zugang
    expect(letzterTagVorVerzug({ ...basis, zugang: "2026-09-21" })).toBe("2026-10-21");
  });

  it("die Frist der ersten Mahnung zählt, wenn sie früher endet", () => {
    expect(letzterTagVorVerzug({ ...basis, ersteFrist: "2026-10-02" })).toBe("2026-10-02");
    expect(letzterTagVorVerzug({ ...basis, ersteFrist: "2026-10-30" })).toBe("2026-10-15");
  });

  it("ein Verbraucher kommt erst mit Ablauf der ersten Mahnfrist in Verzug", () => {
    expect(letzterTagVorVerzug({ ...basis, kunde: "verbraucher" })).toBeNull();
    expect(letzterTagVorVerzug({ ...basis, kunde: "verbraucher", ersteFrist: "2026-10-30" })).toBe("2026-10-30");
  });

  it("ohne bekannten Zugang zählen die 30 Tage nicht", () => {
    expect(letzterTagVorVerzug({ ...basis, zugang: null })).toBeNull();
  });

  it("endet die Frist am Wochenende, ist die Zahlung am nächsten Werktag noch pünktlich (§ 193 BGB)", () => {
    expect(letzterTagVorVerzug({ ...basis, ersteFrist: "2026-10-03" })).toBe("2026-10-05");
  });

  it("ein vereinbartes Zahlungsziel setzt mit seinem Ablauf in Verzug", () => {
    expect(letzterTagVorVerzug({ ...basis, verzug: "vereinbart", kunde: "verbraucher" })).toBe("2026-09-15");
  });

  it("nur eine eingeordnete Firma zählt als Unternehmen", () => {
    expect([mahnKundenart("gmbh"), mahnKundenart("einzelunternehmen"), mahnKundenart("oeffentlich")]).toEqual(Array(3).fill("geschaeftskunde"));
    expect([mahnKundenart("privatperson"), mahnKundenart("ungeklaert")]).toEqual(["verbraucher", "verbraucher"]);
  });
});

it("ohne Kosten nennt die 1. Mahnung keine", () => {
  expect(DUNNING_TEXTS[2].intro).toContain("Kosten");
  expect(ohneKostenhinweis(DUNNING_TEXTS[2].intro)).toMatch(/überweisen Sie den offenen Betrag bis zum genannten Datum\.$/);
});
