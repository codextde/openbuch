import type { Cents } from "../money.ts";
import type { SvEingabe } from "../sozialversicherung/index.ts";
import { arbeitstageImZeitraum } from "./kalender.ts";
import { type LohnabrechnungEingabe, type MinijobJahr, regelmaessigesEntgelt, sonderzahlungenImJahr } from "./typen.ts";
import type { Abrechnungszeitraum } from "./zeitraum.ts";

/** Was der Minijob im Kalenderjahr voraussichtlich bringt: bisher, dieser Monat, die übrigen Monate wie üblich und was an Sonderzahlungen noch kommt */
export function jahresprognose(e: LohnabrechnungEingabe, jahr: MinijobJahr, entgelt: Cents, einmal: Cents) {
  const s = e.stammdaten;
  const nochVereinbart = Math.max(sonderzahlungenImJahr(s, e.regelmaessig) - jahr.einmalig - einmal, 0);
  return { prognose: jahr.bisher + entgelt + einmal + jahr.rest * (s.monatsgehalt + (e.regelmaessig?.monatlich ?? 0)) + nochVereinbart, monate: jahr.monate };
}

/** U1 im kurzfristigen Job nur, wenn er länger als vier Wochen dauert (§ 3 Abs. 3 EFZG) */
const laengerAlsVierWochen = (von: string, bis: string | null) => bis === null || arbeitstageImZeitraum(von, bis, [1, 1, 1, 1, 1, 1, 1]) > 28;

/** Eingabe der Sozialversicherung für den laufenden Lohn und Einmaliges eines Monats, bei Kurzarbeit mit dem, was der Betrieb allein trägt */
export function svEingabe(
  e: LohnabrechnungEingabe,
  entgelt: Cents,
  einmal: Cents,
  { svTage, lohntage }: Abrechnungszeitraum,
  { fiktiv, feiertagslohn }: { fiktiv: Cents; feiertagslohn: Cents } = { fiktiv: 0, feiertagslohn: 0 },
): SvEingabe {
  const s = e.stammdaten;
  if (s.art === "ggf") return { personengruppe: "ggf", entgelt };
  const jahr = e.jahresstand;
  const einmalzahlung = einmal > 0 &&
    jahr && {
      einmalzahlung: {
        betrag: einmal,
        svTage: jahr.svTage + svTage,
        ...(jahr.svTageKv === undefined ? {} : { svTageKv: jahr.svTageKv + svTage }),
        bisher: jahr.beitragspflichtig,
        maerz: e.monat <= 3 && s.eintritt < `${e.jahr}-01-01`,
        vereinbart: jahr.einmalig + einmal <= sonderzahlungenImJahr(s, e.regelmaessig),
        ...(e.vorjahr ? { vorjahr: e.vorjahr } : {}),
      },
    };
  if (s.art === "beschaeftigt") {
    const v = s.versicherung;
    const { kv, pflege } = jahr?.zugeordnet ?? s;
    return {
      personengruppe: "beschaeftigt",
      entgelt,
      ...(lohntage === 30 ? {} : { svTage: lohntage }),
      regelmaessigesEntgelt: regelmaessigesEntgelt(s, e.regelmaessig),
      ...(s.uebergangsbereich === false ? { uebergangsbereich: false } : {}),
      kv:
        kv.art === "gesetzlich"
          ? { art: "gesetzlich", zusatzbeitrag: kv.zusatzbeitrag, freiwillig: kv.freiwillig }
          : { art: "privat", beitragKv: kv.beitragKv ?? 0, beitragPv: kv.beitragPv ?? 0 },
      pflege,
      sachsen: e.bundesland === "SN",
      umlagen: { u1: v?.umlagen ? null : s.umlagen.u1, u2: v?.umlagen === "ohneU1U2" ? 0 : s.umlagen.u2 },
      ...(v ? { versicherung: v } : {}),
      ...(s.mehrfach ? { mehrfach: { ...s.mehrfach, regelmaessig: s.mehrfach.andere } } : {}),
      ...(fiktiv > 0 ? { fiktiv } : {}),
      ...(feiertagslohn > 0 ? { feiertagslohn } : {}),
      ...einmalzahlung,
    };
  }
  const teilmonat = lohntage === 30 ? {} : { svTage: lohntage };
  if (s.kurzfristig) {
    return {
      personengruppe: "kurzfristig",
      entgelt,
      ...teilmonat,
      u1: s.umlagen.u1 !== null && laengerAlsVierWochen(s.eintritt, s.austritt),
      ...einmalzahlung,
    };
  }
  // Weitere Minijobs, die mit diesem in der Grenze bleiben
  const weitere = s.mehrfach?.andere.reduce((summe, n) => summe + n, 0) ?? 0;
  const prognose = e.minijobJahr ? jahresprognose(e, e.minijobJahr, entgelt, einmal) : null;
  return {
    personengruppe: "minijob",
    entgelt,
    ...teilmonat,
    gesetzlichKrankenversichert: s.kv.art === "gesetzlich",
    rvBefreit: s.minijob.rvBefreit,
    pauschsteuer: s.minijob.pauschsteuer,
    u1: s.umlagen.u1 !== null,
    ...(e.ueberschreitung ? { ueberschreitung: e.ueberschreitung } : {}),
    ...(prognose ? { jahr: { ...prognose, prognose: prognose.prognose + weitere * prognose.monate } } : {}),
    ...(weitere > 0 ? { weitere } : {}),
    ...(s.mehrfach?.haupt || weitere > 0 ? { mindestbemessung: false } : {}),
    ...einmalzahlung,
  };
}
