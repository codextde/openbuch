import { describe, expect, it } from "vitest";
import { beitragsgruppen, gruppeVon, personengruppe } from "../lohnabrechnung/gruppen.ts";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten } from "../lohnabrechnung/index.ts";
import { lohnsteuerEingabe } from "../lohnabrechnung/steuereingabe.ts";
import { LOHNARTEN, lohnposten } from "../lohnarten.ts";
import { type LohnRente, type LohnVersorgungswerk, rentenversicherungsfrei, versicherungFehler, versicherungImMonat } from "./lohn-versicherung.ts";

const LENA: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3000_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: false },
};
const OHNE_RENTE: LohnRente = { art: "", verzichtAb: null };
const WERK: LohnVersorgungswerk = { name: "Versorgungswerk der Architekten", mitgliedsnummer: "A 12", firmenzahler: false, iban: "" };
/** Regelaltersgrenze am 31.7.2027 */
const GEBOREN = "1961-02-01";

const stand = (p: Partial<Parameters<typeof versicherungImMonat>[0]>, jahr = 2026, monat = 12) => {
  const v = versicherungImMonat({ art: "beschaeftigt", gruppe: "", rente: OHNE_RENTE, versorgungswerk: null, geburtsdatum: "1990-05-05", ...p }, jahr, monat);
  return v ? { ...LENA, versicherung: v } : LENA;
};
const schluessel = (s: LohnStammdaten) => `${personengruppe(s)} ${beitragsgruppen(s)}`;
const rechne = (s: LohnStammdaten, mehr: Partial<LohnabrechnungEingabe> = {}) =>
  lohnabrechnung({ jahr: 2026, monat: 12, stammdaten: s, bundesland: "NW", geburtsdatum: "1990-05-05", ...mehr });
function gerechnet(s: LohnStammdaten, mehr: Partial<LohnabrechnungEingabe> = {}) {
  const r = rechne(s, mehr);
  if (!r.ok) throw new Error(r.meldung);
  return r;
}

describe("Personengruppe und Beitragsgruppen", () => {
  it("lässt gewöhnlich Beschäftigte ohne eigenen Eintrag", () => {
    expect(stand({})).toBe(LENA);
    expect(stand({ rente: { art: "andere", verzichtAb: null } })).toBe(LENA);
    expect(schluessel(LENA)).toBe("101 1111");
  });

  it.each([
    ["azubi", "102 1111"],
    ["dual", "102 1111"],
    ["praktikum", "105 1111"],
    ["zwischenpraktikum", "190 0000"],
    ["werkstudent", "106 0100"],
    ["schueler", "101 1101"],
    ["geschaeftsfuehrung", "101 1111"],
  ] as const)("%s: %s", (gruppe, erwartet) => {
    const s = stand({ gruppe });
    expect(schluessel(s)).toBe(erwartet);
    expect(gruppeVon(s)).toBe(gruppe);
  });

  it("meldet Ausbildung bis 325 € mit 121, ein Praktikum ohne Beiträge weiter mit 190", () => {
    expect(schluessel({ ...stand({ gruppe: "azubi" }), monatsgehalt: 325_00 })).toBe("121 1111");
    expect(schluessel({ ...stand({ gruppe: "praktikum" }), monatsgehalt: 300_00 })).toBe("121 1111");
    expect(schluessel({ ...stand({ gruppe: "zwischenpraktikum" }), monatsgehalt: 300_00 })).toBe("190 0000");
  });

  it.each([
    ["altersvollrente", null, 2027, 7, "120 3111"],
    ["altersvollrente", null, 2027, 8, "119 3321"],
    ["altersvollrente", "2027-09-01", 2027, 8, "119 3321"],
    ["altersvollrente", "2027-09-01", 2027, 9, "120 3121"],
    ["keine", null, 2027, 8, "101 1121"],
    ["teilrente", null, 2027, 8, "101 1121"],
    ["teilrente_hoch", null, 2026, 12, "101 1111"],
    ["teilrente_hoch", null, 2027, 1, "101 3111"],
    ["teilrente_hoch", null, 2027, 8, "101 3121"],
    ["versorgungswerk", null, 2026, 12, "119 1311"],
    ["versorgungswerk", null, 2027, 8, "119 1321"],
    ["erwerbsminderung", null, 2026, 12, "101 3101"],
    ["nie", null, 2027, 7, "101 1111"],
    ["nie", null, 2027, 8, "101 1321"],
  ] as const)("Rente %s, Verzicht %s, %s/%s: %s", (art, verzichtAb, jahr, monat, erwartet) => {
    expect(schluessel(stand({ rente: { art, verzichtAb }, geburtsdatum: GEBOREN }, jahr, monat))).toBe(erwartet);
  });

  it("nimmt mit Versorgungswerk die Rentenversicherung heraus, mit privater Krankenversicherung auch diese", () => {
    const s = stand({ versorgungswerk: WERK });
    expect(schluessel(s)).toBe("101 1011");
    expect(schluessel({ ...s, kv: { art: "privat", basisbeitrag: 0, arbeitgeberzuschuss: 0 } })).toBe("101 0010");
    expect(schluessel(stand({ versorgungswerk: WERK, rente: { art: "versorgungswerk", verzichtAb: null } }))).toBe("119 1311");
  });

  it("befreit Vollrentner nach der Regelaltersgrenze auch im Minijob von der Rentenversicherung", () => {
    const p = { rente: { art: "altersvollrente", verzichtAb: null }, geburtsdatum: GEBOREN } as const;
    expect([rentenversicherungsfrei(p, 2027, 7), rentenversicherungsfrei(p, 2027, 8)]).toEqual([false, true]);
    expect(stand({ art: "minijob", ...p }, 2027, 7).versicherung).toBeUndefined();
    expect(stand({ art: "minijob", ...p }, 2027, 8).versicherung).toMatchObject({ personengruppe: "109", rv: "arbeitgeber" });
  });
});

describe("Abrechnung", () => {
  it("fragt nach der Regelaltersgrenze nach der Rente, statt falsch zu rechnen", () => {
    const im = (s: LohnStammdaten) => rechne(s, { jahr: 2027, monat: 8, geburtsdatum: GEBOREN });
    expect(im(LENA)).toMatchObject({ ok: false, grund: "nicht-unterstuetzt", meldung: expect.stringContaining("unter „Rente“") });
    expect(im(stand({ gruppe: "azubi" }))).toMatchObject({ ok: false, meldung: expect.stringContaining("Ausbildung oder Studium") });
    expect(im(stand({ rente: { art: "keine", verzichtAb: null }, geburtsdatum: GEBOREN }, 2027, 8)).ok).toBe(true);
  });

  it("rechnet Auszubildende im Midijob-Bereich mit vollen Beiträgen und lässt bis 325 € alles beim Betrieb", () => {
    const azubi = stand({ gruppe: "azubi" });
    // 1.200 € × (7,3 + 1,45 + 1,8 + 9,3 + 1,3) %
    expect(gerechnet({ ...azubi, monatsgehalt: 1200_00 }).sv.arbeitnehmer).toBe(253_80);
    const klein = gerechnet({ ...azubi, monatsgehalt: 300_00 });
    expect([klein.netto, klein.sv.arbeitnehmer]).toEqual([300_00, 0]);
    expect(klein.hinweise.join(" ")).toContain("trägt der Betrieb die Beiträge allein");
    // Eine Zulage hebt das laufende Entgelt über die Grenze: 330 € × 21,15 %, einzeln gerundet
    const zulage = lohnposten("zulage", LOHNARTEN.zulage, { betrag: 30_00, menge: null, satz: null }, null);
    const darueber = gerechnet({ ...azubi, monatsgehalt: 300_00 }, { posten: zulage.ok ? [zulage.posten] : [] });
    expect(darueber.sv.arbeitnehmer).toBe(69_80);
    expect(darueber.hinweise.join(" ")).toContain("Personengruppe 102");
  });

  it("zahlt für das praxisintegrierte duale Studium keine U1 und U2, für die Geschäftsführung keine U1", () => {
    expect(gerechnet(stand({ gruppe: "dual" })).sv.umlagen).toEqual({ u1: 0, u2: 0, insolvenzgeld: 4_50 });
    expect(gerechnet(stand({ gruppe: "geschaeftsfuehrung" })).sv.umlagen).toEqual({ u1: 0, u2: 13_20, insolvenzgeld: 4_50 });
    expect(gerechnet(stand({ gruppe: "azubi" })).sv.umlagen.u1).toBe(48_00);
  });

  it("setzt in der Lohnsteuer nur die Teilbeträge der Vorsorge an, zu denen die Person selbst beiträgt", () => {
    // BMF-Schreiben vom 14.8.2025, Rz 10, 11, 16, 17 und 28
    const pap = (s: LohnStammdaten) => {
      const { KRV, ALV, PKV } = lohnsteuerEingabe({ jahr: 2026, stammdaten: s, bundesland: "NW", geburtsdatum: "1990-05-05" }, s.monatsgehalt, 0);
      return [KRV, ALV, PKV];
    };
    expect(pap(LENA)).toEqual([0, 0, 0]);
    expect(pap(stand({ gruppe: "werkstudent" }))).toEqual([0, 1, 1]);
    expect(pap(stand({ gruppe: "zwischenpraktikum" }))).toEqual([1, 1, 1]);
    expect(pap({ ...stand({ gruppe: "azubi" }), monatsgehalt: 300_00 })).toEqual([1, 1, 1]);
    expect(pap(stand({ gruppe: "azubi" }))).toEqual([0, 0, 0]);
    expect(pap(stand({ rente: { art: "altersvollrente", verzichtAb: null }, geburtsdatum: GEBOREN }, 2027, 8))).toEqual([1, 1, 0]);
    expect(pap(stand({ versorgungswerk: WERK }))).toEqual([0, 0, 0]);
  });

  it("zahlt den Zuschuss zum Versorgungswerk aus oder überweist mit Firmenzahlung den ganzen Beitrag", () => {
    const selbst = gerechnet({ ...stand({ versorgungswerk: WERK }), versorgungswerk: { name: WERK.name, firmenzahler: false } });
    expect(selbst.auszahlung).toBe(selbst.netto + 279_00);
    const firma = gerechnet({ ...stand({ versorgungswerk: WERK }), versorgungswerk: { name: WERK.name, firmenzahler: true } });
    expect(firma.auszahlung).toBe(selbst.netto - 279_00);
    expect(firma.bestandteile.at(-1)).toMatchObject({
      betrag: -558_00,
      wirkung: "netto",
      lohnart: "versorgungswerk",
      dritte: { id: "versorgungswerk", betrag: 558_00 },
    });
    // Wer versicherungspflichtig ist, hat dasselbe Netto
    expect(firma.auszahlung).toBe(gerechnet(LENA).auszahlung);
  });
});

describe("Angaben, die nicht zusammenpassen", () => {
  const pruefe = (p: Partial<Parameters<typeof versicherungFehler>[0]>) =>
    versicherungFehler({ art: "beschaeftigt", gruppe: "", rente: OHNE_RENTE, versorgungswerk: null, ...p });

  it("nennt Feld und Grund", () => {
    expect(pruefe({ rente: { art: "altersvollrente", verzichtAb: "2027-08-01" } })).toBeNull();
    expect(pruefe({ rente: { art: "altersvollrente", verzichtAb: "2027-08-15" } })).toMatchObject({ feld: "rente" });
    expect(pruefe({ rente: { art: "keine", verzichtAb: "2027-08-01" } })).toMatchObject({ feld: "rente" });
    expect(pruefe({ gruppe: "azubi", rente: { art: "altersvollrente", verzichtAb: null } })).toMatchObject({ feld: "rente" });
    expect(pruefe({ gruppe: "werkstudent", versorgungswerk: WERK })).toMatchObject({ feld: "versorgungswerk" });
    expect(pruefe({ art: "minijob", versorgungswerk: WERK })).toMatchObject({ feld: "versorgungswerk" });
    expect(pruefe({ versorgungswerk: { ...WERK, firmenzahler: true } })?.meldung).toContain("IBAN");
    expect(pruefe({ versorgungswerk: WERK })).toBeNull();
  });
});
