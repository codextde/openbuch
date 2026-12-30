import { type Cents, formatEuro } from "../money.ts";
import { arbeitstageImZeitraum, monatsgrenzen } from "./kalender.ts";

/*
 * Mehrere Beschäftigungen einer Person: welche Entgelte zusammenzählen (§ 8 Abs. 2 SGB IV, Geringfügigkeits-Richtlinien vom
 * 5.1.2026, B 2.2.2). Mehrere Minijobs zählen zusammen; neben einer versicherungspflichtigen
 * Hauptbeschäftigung bleibt der zuerst aufgenommene frei, jeder weitere ist in der Kranken-, Pflege- und Rentenversicherung
 * pflichtig, nicht in der Arbeitslosenversicherung (§ 27 Abs. 2 Satz 1 SGB III). Kurzfristige Beschäftigungen zählen nicht mit.
 */

export const WEITERE_ARTEN = {
  haupt: "Versicherungspflichtige Beschäftigung",
  minijob: "Minijob",
  kurzfristig: "Kurzfristige Beschäftigung",
} as const;

export interface WeitereBeschaeftigung {
  arbeitgeber: string;
  art: keyof typeof WEITERE_ARTEN;
  /** JJJJ-MM-TT */
  von: string;
  bis: string | null;
  /** Regelmäßiges Entgelt im Monat */
  entgelt: Cents;
  /** Arbeitstage der kurzfristigen Beschäftigung im Kalenderjahr; null ohne Angabe */
  arbeitstage: number | null;
}

/** Was die weiteren Beschäftigungen eines Monats für diese bedeuten */
export interface Mehrfach {
  /** Alle weiteren im Monat; für die Meldungen */
  arbeitgeber: string[];
  /** Eine davon ist eine versicherungspflichtige Hauptbeschäftigung */
  haupt: boolean;
  /** Regelmäßiges Entgelt derer, die in der Kranken-, Pflege- und Rentenversicherung mit dieser zusammenzählen */
  andere: Cents[];
  /** Ihr Entgelt in diesem Monat; beginnt oder endet eine darin, anteilig nach Kalendertagen */
  imMonat: Cents[];
  /** Mindestens eine der übrigen dauert den ganzen Monat */
  ganzerMonat: boolean;
  /** Pflichtversichert, obwohl dieser Lohn allein ein Minijob wäre */
  pflicht: boolean;
  /** Frei in der Arbeitslosenversicherung: weiterer Minijob neben der Hauptbeschäftigung */
  ohneAv: boolean;
  /** In der Arbeitslosenversicherung zählen nicht dieselben Entgelte zusammen */
  avAnders: boolean;
  /** Was gilt, in einem Satz */
  text: string;
}

interface Eigene {
  /** Regelmäßiges Entgelt im Monat */
  entgelt: Cents;
  eintritt: string;
  austritt: string | null;
}

const ueberschneidet = (a: { von: string; bis: string | null }, von: string, bis: string) => a.von <= bis && (a.bis === null || a.bis >= von);

/** Tage im Monat, der ganze Monat zu 30 */
function tage(w: { von: string; bis: string | null }, erster: string, letzter: string): number {
  const von = w.von > erster ? w.von : erster;
  const bis = w.bis !== null && w.bis < letzter ? w.bis : letzter;
  return von === erster && bis === letzter ? 30 : arbeitstageImZeitraum(von, bis, [1, 1, 1, 1, 1, 1, 1]);
}

const liste = new Intl.ListFormat("de", { type: "conjunction" });

function lage(eigene: Eigene, aktive: readonly WeitereBeschaeftigung[], grenze: Cents) {
  const haupt = aktive.filter((w) => w.art === "haupt" || (w.art === "minijob" && w.entgelt > grenze));
  const minijobs = aktive.filter((w) => w.art === "minijob" && w.entgelt <= grenze).toSorted((a, b) => a.von.localeCompare(b.von));
  const geringfuegig = eigene.entgelt <= grenze;
  if (geringfuegig && haupt.length > 0) {
    // Beginnen zwei am selben Tag, gilt dieser hier als der erste
    const erster = minijobs.find((w) => w.von < eigene.eintritt);
    if (!erster)
      return { andere: [], pflicht: false, ohneAv: false, avAnders: false, text: "Der erste Minijob neben der Hauptbeschäftigung bleibt ein Minijob." };
    return {
      andere: [...haupt, ...minijobs.filter((w) => w !== erster)],
      pflicht: true,
      ohneAv: true,
      avAnders: false,
      text: `Neben der Hauptbeschäftigung bleibt nur der zuerst aufgenommene Minijob einer, das ist der bei ${erster.arbeitgeber}. Dieser hier ist in der Kranken-, Pflege- und Rentenversicherung pflichtig (§ 8 Abs. 2 SGB IV).`,
    };
  }
  if (geringfuegig) {
    const summe = eigene.entgelt + minijobs.reduce((s, w) => s + w.entgelt, 0);
    const pflicht = minijobs.length > 0 && summe > grenze;
    const namen = liste.format(minijobs.map((w) => w.arbeitgeber));
    return {
      andere: minijobs,
      pflicht,
      ohneAv: false,
      avAnders: false,
      text: pflicht
        ? `Zusammen mit dem Minijob bei ${namen} sind es ${formatEuro(summe)} im Monat, mehr als ${formatEuro(grenze)}. Damit ist jeder dieser Jobs versicherungspflichtig (§ 8 Abs. 2 SGB IV).`
        : minijobs.length > 0
          ? `Zusammen mit dem Minijob bei ${namen} sind es ${formatEuro(summe)} im Monat, höchstens ${formatEuro(grenze)} dürfen es sein.`
          : "Kurzfristige Beschäftigungen zählen nicht mit dem Minijob zusammen.",
    };
  }
  // Neben dieser Hauptbeschäftigung bleibt der erste Minijob außen vor
  const weitere = minijobs.slice(1);
  return {
    andere: [...haupt, ...weitere],
    pflicht: false,
    ohneAv: false,
    avAnders: weitere.length > 0,
    text:
      haupt.length + weitere.length > 0
        ? `Mit ${liste.format([...haupt, ...weitere].map((w) => w.arbeitgeber))} zählen die Entgelte für Übergangsbereich und Beitragsbemessungsgrenze zusammen (§ 20 Abs. 2a, § 22 Abs. 2 SGB IV).`
        : "Der erste Minijob neben dieser Beschäftigung zählt nicht mit.",
  };
}

/** Weitere Beschäftigungen eines Monats, soweit sie sich mit dieser überschneiden; null ohne solche */
export function mehrfachImMonat(eigene: Eigene, weitere: readonly WeitereBeschaeftigung[], jahr: number, monat: number, grenze: Cents): Mehrfach | null {
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  const von = [eigene.eintritt, erster].sort()[1]!;
  const bis = eigene.austritt !== null && eigene.austritt < letzter ? eigene.austritt : letzter;
  const aktive = weitere.filter((w) => ueberschneidet(w, von, bis));
  if (aktive.length === 0) return null;
  const { andere, ...rest } = lage(eigene, aktive, grenze);
  return {
    arbeitgeber: aktive.map((w) => w.arbeitgeber),
    haupt: aktive.some((w) => w.art === "haupt"),
    andere: andere.map((w) => w.entgelt),
    imMonat: andere.map((w) => Math.round((w.entgelt * tage(w, erster, letzter)) / 30)),
    ganzerMonat: andere.some((w) => tage(w, erster, letzter) === 30),
    ...rest,
  };
}
