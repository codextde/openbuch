import type { Cents } from "../money.ts";
import type { SvEingabe } from "../sozialversicherung/index.ts";
import { type LohnabrechnungEingabe, type MinijobJahr, regelmaessigesEntgelt, sonderzahlungenImJahr } from "./typen.ts";
import type { Abrechnungszeitraum } from "./zeitraum.ts";

/** Was der Minijob im Kalenderjahr voraussichtlich bringt: bisher, dieser Monat, die übrigen Monate wie üblich und was an Sonderzahlungen noch kommt */
export function jahresprognose(e: LohnabrechnungEingabe, jahr: MinijobJahr, entgelt: Cents, einmal: Cents) {
  const s = e.stammdaten;
  const nochVereinbart = Math.max(sonderzahlungenImJahr(s, e.regelmaessig) - jahr.einmalig - einmal, 0);
  return { prognose: jahr.bisher + entgelt + einmal + jahr.rest * (s.monatsgehalt + (e.regelmaessig?.monatlich ?? 0)) + nochVereinbart, monate: jahr.monate };
}

/** Eingabe der Sozialversicherung für den laufenden Lohn und Einmaliges eines Monats */
export function svEingabe(e: LohnabrechnungEingabe, entgelt: Cents, einmal: Cents, { svTage, lohntage }: Abrechnungszeitraum): SvEingabe {
  const s = e.stammdaten;
  if (s.art === "ggf") return { personengruppe: "ggf", entgelt };
  const jahr = e.jahresstand;
  const einmalzahlung = einmal > 0 &&
    jahr && {
      einmalzahlung: {
        betrag: einmal,
        svTage: jahr.svTage + svTage,
        bisher: jahr.beitragspflichtig,
        maerz: e.monat <= 3 && s.eintritt < `${e.jahr}-01-01`,
        vereinbart: jahr.einmalig + einmal <= sonderzahlungenImJahr(s, e.regelmaessig),
        ...(e.vorjahr ? { vorjahr: e.vorjahr } : {}),
      },
    };
  if (s.art === "beschaeftigt") {
    return {
      personengruppe: "beschaeftigt",
      entgelt,
      ...(lohntage === 30 ? {} : { svTage: lohntage }),
      regelmaessigesEntgelt: regelmaessigesEntgelt(s, e.regelmaessig),
      ...(s.uebergangsbereich === false ? { uebergangsbereich: false } : {}),
      kv:
        s.kv.art === "gesetzlich"
          ? { art: "gesetzlich", zusatzbeitrag: s.kv.zusatzbeitrag, freiwillig: s.kv.freiwillig }
          : { art: "privat", beitragKv: s.kv.beitragKv ?? 0, beitragPv: s.kv.beitragPv ?? 0 },
      pflege: s.pflege,
      sachsen: e.bundesland === "SN",
      umlagen: s.umlagen,
      ...einmalzahlung,
    };
  }
  return {
    personengruppe: "minijob",
    entgelt,
    ...(lohntage === 30 ? {} : { svTage: lohntage }),
    gesetzlichKrankenversichert: s.kv.art === "gesetzlich",
    rvBefreit: s.minijob.rvBefreit,
    pauschsteuer: s.minijob.pauschsteuer,
    u1: s.umlagen.u1 !== null,
    ...(e.ueberschreitung ? { ueberschreitung: e.ueberschreitung } : {}),
    ...(e.minijobJahr ? { jahr: jahresprognose(e, e.minijobJahr, entgelt, einmal) } : {}),
    ...einmalzahlung,
  };
}
