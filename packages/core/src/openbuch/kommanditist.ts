import type { Cents } from "../money.ts";

/*
 * Haftung eines Kommanditisten (§§ 171, 172 HGB) und Verluste bei beschränkter Haftung (§ 15a EStG) als Aufstellung, Jahr für Jahr.
 * Verglichen wird das Kapitalkonto zu Beginn und am Ende des Jahres. Grundlage: § 15a EStG, R 15a EStR 2012 und die Beispiele in
 * H 15a EStH 2023 (esth.bundesfinanzministerium.de), die im Test stehen.
 *
 * Die offene Haftung entlastet nur einmal: Belegt ist sie, soweit das Kapitalkonto im Minus steht und dieses Minus nicht als
 * verrechenbarer Verlust festgehalten ist. Belegen kann sie ein ausgeglichener Verlust (Abs. 1 Satz 2, R 15a Abs. 3 Satz 7 bis 9 EStR)
 * oder eine Entnahme, die wegen der Haftung nicht als Gewinn zugerechnet wird (Abs. 3 Satz 1; BFH 16.1.2025, IV R 11/22; OFD
 * Frankfurt 22.3.2002, S 2241a A-8, Tz. 2.2). Spätere Gewinne füllen das Kapitalkonto auf und machen sie wieder frei (Herrmann/
 * Heuer/Raupach, § 15a EStG Anm. 113; anders wohl OFD Frankfurt Tz. 2.3).
 */

export interface KommanditistenJahr {
  year: number;
  /** Kapitalkonto der Steuerbilanz mit Ergänzungsbilanz: nur geleistete Einlagen, ohne Darlehens- und Verrechnungskonto, ohne Sonderbetrieb */
  kapital: { anfang: Cents; ende: Cents };
  /** Stand am Ende laut Handelsbilanz, ohne Ergänzungsbilanz: Danach richtet sich die Haftung */
  kapitalanteil: Cents;
  /** Anteil am Gewinn oder Verlust der Gesellschaft mit Ergänzungsbilanz, ohne Sonderbetrieb (R 15a Abs. 2 EStR) */
  ergebnis: Cents;
  einlagen: Cents;
  /** Alles, was das Kapital verlässt, auch die Umbuchung auf das Darlehens- oder Verrechnungskonto */
  entnahmen: Cents;
  /** Im Handelsregister eingetragene Einlage am Bilanzstichtag; 0 = nicht eingetragen */
  haftsumme: Cents;
  /** Auf die Einlage gezahlt: bis zum Beginn des Jahres (nur im ersten Jahr gelesen) und im Jahr; Rückzahlungen stehen in `entnahmen` */
  geleistet: { anfang: Cents; zugang: Cents };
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
  /** Nach Angabe des Nutzers belegte Haftung, die das Kapitalkonto nicht zeigt */
  belegtDazu: Cents;
  /** Auf die Einlage gezahlt; eine Rückzahlung lässt den Betrag stehen und die Haftung aufleben */
  eingezahlt: Cents;
  aufgelebt: Cents;
  haftsumme: Cents;
  /** Ausgleichsfähige Verluste, soweit spätere Gewinne sie nicht aufwiegen (H 15a, Verlustverrechnung bei Einlageminderung) */
  verluste: Verlust[];
}

const beginn = ({ haftsumme, geleistet }: KommanditistenJahr): Stand => ({
  verrechenbar: 0,
  belegtDazu: 0,
  eingezahlt: positiv(geleistet.anfang),
  aufgelebt: 0,
  haftsumme,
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

const offeneHaftung = ({ haftsumme, eingezahlt, aufgelebt }: Stand) => positiv(haftsumme - eingezahlt) + aufgelebt;

/** Einzahlungen auf die Einlage bis zum Jahresende; was eine Rückzahlung ausgleicht, zählt nicht noch einmal */
const eingezahlt = (jahr: KommanditistenJahr, vortrag: Stand) => vortrag.eingezahlt + positiv(jahr.geleistet.zugang - vortrag.aufgelebt);

/**
 * Offene Haftung am Stichtag bei einer Haftsumme. Eine Rückzahlung der Einlage und eine Entnahme, während der Kapitalanteil durch
 * Verluste unter der geleisteten Einlage liegt, lassen sie aufleben (§ 172 Abs. 4 Satz 1 und 2 HGB), höchstens bis zur Haftsumme.
 * Spätere Einlagen und stehen gelassene Gewinne heilen das.
 */
function haftung(jahr: KommanditistenJahr, vortrag: Stand, haftsumme: Cents): Haftung {
  const geleistet = Math.min(haftsumme, eingezahlt(jahr, vortrag));
  const luecke = positiv(geleistet - positiv(jahr.kapitalanteil));
  const bisher = Math.min(luecke, positiv(vortrag.aufgelebt - jahr.einlagen));
  const wiederaufgelebt = bisher + Math.min(jahr.entnahmen, luecke - bisher);
  return { haftsumme, geleistet, wiederaufgelebt, offen: haftsumme - geleistet + wiederaufgelebt };
}

function rechneJahr(jahr: KommanditistenJahr, vortrag: Stand): { stand: Stand; ergebnis: KommanditistenErgebnis } {
  const { anfang, ende } = jahr.kapital;
  const haftet = haftung(jahr, vortrag, jahr.haftsumme);
  const verlust = negativ(jahr.ergebnis);
  /** Haftung, die ein Minus auf dem Kapitalkonto belegt, das nicht verrechenbar ist */
  const belegt = (minus: Cents, verrechenbar: Cents) => positiv(minus - verrechenbar) + vortrag.belegtDazu;
  const vorjahre = vortrag.verluste.filter((v) => v.year >= jahr.year - 10);

  // Abs. 1 Satz 1: Verlust, der das Kapitalkonto ins Minus bringt; der Rest des Minus kommt von Entnahmen (Abs. 3 Satz 1)
  const ohneKapital = Math.min(verlust, positiv(negativ(ende) - negativ(anfang)));
  const durchEntnahme = positiv(negativ(ende) - negativ(anfang) - ohneKapital);
  const zuzurechnen = positiv(durchEntnahme - positiv(haftet.offen - belegt(negativ(anfang), vortrag.verrechenbar)));

  // Abs. 3 Satz 3: um wie viel die Haftung am Jahresende niedriger ist, weil die Haftsumme gesenkt wurde
  const gesenkt = vortrag.haftsumme > jahr.haftsumme ? positiv(haftung(jahr, vortrag, vortrag.haftsumme).offen - haftet.offen) : 0;
  const schonZugerechnet = zuzurechnen + Math.min(gesenkt, summe(aufgezehrt(vorjahre, zuzurechnen), "haftung"));

  // Abs. 1 Satz 2: Offene Haftung lässt einen Verlust ausgleichen, soweit sie nicht schon belegt ist
  const ueberHaftung = positiv(ohneKapital - positiv(haftet.offen - belegt(negativ(ende + verlust), vortrag.verrechenbar + schonZugerechnet)));
  // Eine Einlage auf belegte Haftung beendet sie nur und schafft kein neues Volumen (R 15a Abs. 3 Satz 8 EStR)
  const ungedeckt = positiv(negativ(ende) - haftet.offen - vortrag.verrechenbar - schonZugerechnet - ueberHaftung);
  const nichtAusgleichsfaehig = Math.min(verlust, ueberHaftung + Math.min(ungedeckt, jahr.einlagen, offeneHaftung(vortrag)));
  const ausgleichsfaehig = verlust - nichtAusgleichsfaehig;
  const davonHaftung = positiv(ohneKapital - nichtAusgleichsfaehig);

  // Abs. 3 Satz 2 und 3: höchstens, was im Jahr und in den zehn Jahren davor ausgleichsfähig war
  const verluste = [...vorjahre, ...(ausgleichsfaehig > 0 ? [{ year: jahr.year, betrag: ausgleichsfaehig, haftung: davonHaftung }] : [])];
  const einlageminderung = Math.min(zuzurechnen, summe(verluste, "betrag"));
  // Die Einlageminderung geht der Haftungsminderung vor (R 15a Abs. 1 EStR)
  const danach = aufgezehrt(verluste, einlageminderung);
  const haftungsminderung = Math.min(gesenkt, summe(danach, "haftung"));
  const zurechnung = einlageminderung + haftungsminderung;
  const verrechnet = Math.min(positiv(jahr.ergebnis), vortrag.verrechenbar + zurechnung);
  const verrechenbar = vortrag.verrechenbar + zurechnung + nichtAusgleichsfaehig - verrechnet;
  return {
    stand: {
      verrechenbar,
      belegtDazu: vortrag.belegtDazu,
      eingezahlt: eingezahlt(jahr, vortrag),
      aufgelebt: haftet.wiederaufgelebt,
      haftsumme: jahr.haftsumme,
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
    const vorgetragen = verrechenbar ?? stand.verrechenbar;
    const vortrag: Stand = {
      ...stand,
      verrechenbar: vorgetragen,
      belegtDazu: haftungGenutzt === undefined ? stand.belegtDazu : positiv(haftungGenutzt - positiv(negativ(jahr.kapital.anfang) - vorgetragen)),
      verluste:
        ausgeglichen === undefined ? stand.verluste : [{ year: jahr.year - 1, betrag: ausgeglichen, haftung: Math.min(ausgeglichen, haftungGenutzt ?? 0) }],
    };
    const { stand: neu, ergebnis } = rechneJahr(jahr, vortrag);
    letzter = neu;
    return ergebnis;
  });
}
