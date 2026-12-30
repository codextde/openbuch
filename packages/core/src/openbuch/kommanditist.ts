import type { Cents } from "../money.ts";

/*
 * Haftung eines Kommanditisten (§§ 171, 172 HGB) und Verluste bei beschränkter Haftung (§ 15a EStG) als Aufstellung, Jahr für Jahr.
 * Verglichen wird das Kapitalkonto zu Beginn und am Ende des Jahres. Grundlage: § 15a EStG, R 15a EStR 2012 und die Beispiele in
 * H 15a EStH 2023 (esth.bundesfinanzministerium.de), die im Test stehen.
 */

export interface KommanditistenJahr {
  year: number;
  /** Kapitalkonto der Steuerbilanz mit Ergänzungsbilanz: nur geleistete Einlagen, ohne Darlehens- und Verrechnungskonto, ohne Sonderbetrieb */
  kapital: { anfang: Cents; ende: Cents };
  /** Anteil am Gewinn oder Verlust der Gesellschaft mit Ergänzungsbilanz, ohne Sonderbetrieb (R 15a Abs. 2 EStR) */
  ergebnis: Cents;
  einlagen: Cents;
  entnahmen: Cents;
  /** Davon Rückzahlung des Festkapitals, schon von `geleistet` abgezogen */
  festEntnahmen: Cents;
  /** Im Handelsregister eingetragene Einlage am Bilanzstichtag; 0 = nicht eingetragen */
  haftsumme: Cents;
  /** Festkapital ohne ausstehende Beträge */
  geleistet: { anfang: Cents; ende: Cents };
  /** Stand zu Beginn des Jahres laut Feststellungsbescheid, geht dem gerechneten vor */
  vorgabe?: { verrechenbar?: Cents; haftungGenutzt?: Cents; ausgeglichen?: Cents };
}

export interface Haftung {
  haftsumme: Cents;
  /** Geleistete Einlage bis zur Haftsumme (§ 171 Abs. 1 HGB) */
  geleistet: Cents;
  /** Durch Entnahmen wieder aufgelebt (§ 172 Abs. 4 Satz 1 und 2 HGB) */
  wiederaufgelebt: Cents;
  offen: Cents;
}

export interface KommanditistenErgebnis {
  year: number;
  kapital: { anfang: Cents; ende: Cents };
  ergebnis: Cents;
  /** Verlust, der mit anderen Einkünften ausgeglichen werden kann, positiv; davon wegen offener Haftung (Abs. 1 Satz 2) */
  ausgleichsfaehig: Cents;
  davonHaftung: Cents;
  /** Verlust, der nur künftige Gewinne aus der Beteiligung mindert (Abs. 2) */
  nichtAusgleichsfaehig: Cents;
  /** Als Gewinn zugerechnet: Einlageminderung und Haftungsminderung (Abs. 3) */
  einlageminderung: Cents;
  haftungsminderung: Cents;
  /** Mit Gewinnen des Jahres verrechnet (Abs. 2, Abs. 3 Satz 4) */
  verrechnet: Cents;
  verrechenbar: { anfang: Cents; ende: Cents };
  /** Anteil an den Einkünften nach § 15a, ohne Sonderbetrieb */
  einkuenfte: Cents;
  haftung: Haftung;
}

interface Verlust {
  year: number;
  betrag: Cents;
  haftung: Cents;
}

interface Stand {
  verrechenbar: Cents;
  /** Erweiterter Verlustausgleich, insgesamt nur einmal (R 15a Abs. 3 Satz 7 und 9 EStR) */
  genutzt: Cents;
  /** Davon mit einer späteren Einlage beglichen, die kein neues Volumen schafft (R 15a Abs. 3 Satz 8 EStR) */
  beglichen: Cents;
  aufgelebt: Cents;
  haftsumme: Cents;
  offen: Cents;
  /** Ausgleichsfähige Verluste, soweit spätere Gewinne sie nicht aufwiegen (H 15a, Verlustverrechnung bei Einlageminderung) */
  verluste: Verlust[];
}

/** Vor dem ersten Jahr: Haftung aus dem, was auf die Einlage noch fehlt */
const beginn = ({ haftsumme, geleistet }: KommanditistenJahr): Stand => ({
  verrechenbar: 0,
  genutzt: 0,
  beglichen: 0,
  aufgelebt: 0,
  haftsumme,
  offen: positiv(haftsumme - positiv(geleistet.anfang)),
  verluste: [],
});
const positiv = (betrag: Cents) => Math.max(0, betrag);
const negativ = (betrag: Cents) => Math.max(0, -betrag);
const summe = (verluste: readonly Verlust[], feld: "betrag" | "haftung") => verluste.reduce((s, v) => s + v[feld], 0);

/** Zehrt Verluste der Reihe nach auf; der Teil wegen Haftung bleibt höchstens so hoch wie der ganze */
function aufgezehrt(verluste: readonly Verlust[], betrag: Cents): Verlust[] {
  // let: was noch aufzuzehren ist, läuft über die Jahre mit
  let offen = betrag;
  return verluste.flatMap((v) => {
    const weg = Math.min(offen, v.betrag);
    offen -= weg;
    const rest = v.betrag - weg;
    return rest > 0 ? [{ ...v, betrag: rest, haftung: Math.min(v.haftung, rest) }] : [];
  });
}

/**
 * Offene Haftung am Stichtag. Eine Entnahme lässt sie aufleben, soweit das Kapitalkonto danach unter der geleisteten Einlage
 * liegt (§ 172 Abs. 4 Satz 2 HGB), höchstens bis zur Haftsumme. Spätere Einlagen und stehen gelassene Gewinne heilen das.
 */
function haftung(jahr: KommanditistenJahr, vorher: Cents): Haftung & { durchEntnahmen: Cents } {
  const geleistet = Math.min(jahr.haftsumme, positiv(jahr.geleistet.ende));
  const vorRueckzahlung = Math.min(jahr.haftsumme, positiv(jahr.geleistet.ende + jahr.festEntnahmen));
  const luecke = positiv(geleistet - positiv(jahr.kapital.ende));
  const bisher = Math.min(luecke, positiv(vorher - jahr.einlagen));
  const neu = Math.min(positiv(jahr.entnahmen - jahr.festEntnahmen), luecke - bisher);
  return {
    haftsumme: jahr.haftsumme,
    geleistet,
    wiederaufgelebt: bisher + neu,
    offen: jahr.haftsumme - geleistet + bisher + neu,
    durchEntnahmen: vorRueckzahlung - geleistet + neu,
  };
}

function rechneJahr(jahr: KommanditistenJahr, vortrag: Stand): { stand: Stand; ergebnis: KommanditistenErgebnis } {
  const { anfang, ende } = jahr.kapital;
  const { durchEntnahmen, ...haftet } = haftung(jahr, vortrag.aufgelebt);
  const verlust = negativ(jahr.ergebnis);
  // Eine Einlage auf die schon genutzte Haftung zählt nicht noch einmal
  const beglichen = Math.min(jahr.einlagen, vortrag.offen, positiv(vortrag.genutzt - vortrag.beglichen));
  const zuwachs = negativ(ende - beglichen) - negativ(anfang);
  const ohneKapital = Math.min(verlust, positiv(zuwachs));
  const davonHaftung = Math.min(ohneKapital, positiv(haftet.offen - vortrag.genutzt));
  const nichtAusgleichsfaehig = ohneKapital - davonHaftung;
  const ausgleichsfaehig = verlust - nichtAusgleichsfaehig;
  // Abs. 3 Satz 2 und 3: höchstens, was im Jahr und in den zehn Jahren davor ausgleichsfähig war
  const verluste = [
    ...vortrag.verluste.filter((v) => v.year >= jahr.year - 10),
    ...(ausgleichsfaehig > 0 ? [{ year: jahr.year, betrag: ausgleichsfaehig, haftung: davonHaftung }] : []),
  ];
  const durchEntnahme = positiv(negativ(ende) - negativ(anfang) - ohneKapital);
  const einlageminderung = Math.min(positiv(durchEntnahme - durchEntnahmen), summe(verluste, "betrag"));
  // Die Einlageminderung geht der Haftungsminderung vor (R 15a Abs. 1 EStR)
  const danach = aufgezehrt(verluste, einlageminderung);
  const gesenkt = Math.min(vortrag.offen, positiv(vortrag.haftsumme - jahr.haftsumme));
  const haftungsminderung = Math.min(gesenkt, summe(danach, "haftung"));
  const zurechnung = einlageminderung + haftungsminderung;
  const verrechnet = Math.min(positiv(jahr.ergebnis), vortrag.verrechenbar + zurechnung);
  const verrechenbar = vortrag.verrechenbar + zurechnung + nichtAusgleichsfaehig - verrechnet;
  return {
    stand: {
      verrechenbar,
      genutzt: vortrag.genutzt + davonHaftung,
      beglichen: vortrag.beglichen + beglichen,
      aufgelebt: haftet.wiederaufgelebt,
      haftsumme: jahr.haftsumme,
      offen: haftet.offen,
      verluste: aufgezehrt(danach, haftungsminderung + positiv(jahr.ergebnis) - verrechnet),
    },
    ergebnis: {
      year: jahr.year,
      kapital: jahr.kapital,
      ergebnis: jahr.ergebnis,
      ausgleichsfaehig,
      davonHaftung,
      nichtAusgleichsfaehig,
      einlageminderung,
      haftungsminderung,
      verrechnet,
      verrechenbar: { anfang: vortrag.verrechenbar, ende: verrechenbar },
      einkuenfte: positiv(jahr.ergebnis) - ausgleichsfaehig - verrechnet + zurechnung,
      haftung: haftet,
    },
  };
}

/** Aufstellung nach § 15a EStG und § 172 HGB über alle Jahre mit Bilanz, ältestes zuerst */
export function kommanditistenverluste(jahre: readonly KommanditistenJahr[]): KommanditistenErgebnis[] {
  // let: jedes Jahr geht vom Stand des vorangegangenen aus (§ 15a Abs. 4 Satz 2 EStG)
  let letzter: Stand | null = null;
  return jahre.map((jahr) => {
    const stand = letzter ?? beginn(jahr);
    const { verrechenbar, haftungGenutzt, ausgeglichen } = jahr.vorgabe ?? {};
    const vortrag: Stand = {
      ...stand,
      verrechenbar: verrechenbar ?? stand.verrechenbar,
      genutzt: haftungGenutzt ?? stand.genutzt,
      verluste:
        ausgeglichen === undefined ? stand.verluste : [{ year: jahr.year - 1, betrag: ausgeglichen, haftung: Math.min(ausgeglichen, haftungGenutzt ?? 0) }],
    };
    const { stand: neu, ergebnis } = rechneJahr(jahr, vortrag);
    letzter = neu;
    return ergebnis;
  });
}
