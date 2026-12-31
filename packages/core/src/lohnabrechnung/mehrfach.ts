import { addDays } from "../holidays.ts";
import { type Cents, formatEuro } from "../money.ts";
import { svBeschaeftigtJahr } from "../sozialversicherung/index.ts";
import { datumText } from "../sv-meldeportal/typen.ts";
import { arbeitstageImZeitraum, monatsgrenzen } from "./kalender.ts";

/*
 * Mehrere Beschäftigungen einer Person: welche Entgelte zusammenzählen (§ 8 Abs. 2 SGB IV, Geringfügigkeits-Richtlinien vom
 * 5.1.2026, B 2.2.2). Mehrere Minijobs zählen zusammen; neben einer versicherungspflichtigen
 * Hauptbeschäftigung bleibt der zuerst aufgenommene frei, jeder weitere ist in der Kranken-, Pflege- und Rentenversicherung
 * pflichtig, nicht in der Arbeitslosenversicherung (§ 27 Abs. 2 Satz 1 SGB III). Kurzfristige Beschäftigungen zählen nicht mit.
 * Zusammen zählt nur, was zur selben Zeit besteht; folgt im Monat ein Minijob auf den anderen, bleiben beide für sich.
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
  /** Nur an der Hauptbeschäftigung: frei in der Krankenversicherung, weil sie über der Jahresarbeitsentgeltgrenze liegt; null ohne Angabe */
  kvFrei?: boolean | null;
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
  /** In der Kranken- und Pflegeversicherung zählt nichts mit dieser zusammen, weil sie darin frei ist */
  kvAllein?: true;
  /** Was gilt, in einem Satz */
  text: string;
  /** Warum sich der Monat so nicht rechnen lässt */
  nichtRechenbar?: string;
}

interface Eigene {
  /** Regelmäßiges Entgelt im Monat */
  entgelt: Cents;
  eintritt: string;
  austritt: string | null;
  /** Frei in der Krankenversicherung: freiwillig oder privat versichert, im Studium */
  kvFrei?: boolean;
  /** Ausbildung: auch unter der Grenze kein Minijob (§ 7 Abs. 1 Satz 1 Nr. 1 SGB V, § 5 Abs. 2 Satz 4 SGB VI, § 27 Abs. 2 Satz 2 Nr. 1 SGB III) */
  ausbildung?: boolean;
}

interface Lage extends Pick<Mehrfach, "pflicht" | "ohneAv" | "avAnders" | "kvAllein" | "text" | "nichtRechenbar"> {
  andere: WeitereBeschaeftigung[];
}

const ueberschneidet = (a: { von: string; bis: string | null }, von: string, bis: string) => a.von <= bis && (a.bis === null || a.bis >= von);

/** Tage im Monat, der ganze Monat zu 30 */
function tage(w: { von: string; bis: string | null }, erster: string, letzter: string): number {
  const von = w.von > erster ? w.von : erster;
  const bis = w.bis !== null && w.bis < letzter ? w.bis : letzter;
  return von === erster && bis === letzter ? 30 : arbeitstageImZeitraum(von, bis, [1, 1, 1, 1, 1, 1, 1]);
}

const liste = new Intl.ListFormat("de", { type: "conjunction" });

const summeVon = (jobs: readonly WeitereBeschaeftigung[]): Cents => jobs.reduce((s, w) => s + w.entgelt, 0);

const EXTERN = "Lass die Person extern abrechnen.";
const zuschuesse = (summe: Cents, grenze: Cents) =>
  `Die Minijobs liegen mit zusammen ${formatEuro(summe)} im Monat über ${formatEuro(grenze)}. Deshalb zahlen alle Arbeitgeber anteilige Zuschüsse zur Kranken- und Pflegeversicherung. Das rechnet OpenBuch nicht. ${EXTERN}`;

/**
 * Ein Minijob neben einer Hauptbeschäftigung, die über der Jahresarbeitsentgeltgrenze liegt und deshalb frei in der
 * Krankenversicherung ist: Mit ihr zählt er dann nur in der Rentenversicherung zusammen (B 2.2.2.2, Beispiele 25 und 26).
 */
function nebenKvFreier(eigene: Eigene, haupt: readonly WeitereBeschaeftigung[], minijobs: readonly WeitereBeschaeftigung[], erster: boolean, grenzen: Grenzen) {
  const summe = eigene.entgelt + summeVon(minijobs);
  if (minijobs.length === 0 || (erster && summe <= grenzen.minijob)) return {};
  const frei = haupt.find((w) => w.kvFrei);
  if (frei) {
    const anfang = `Die Hauptbeschäftigung bei ${frei.arbeitgeber} ist frei in der Krankenversicherung.`;
    return {
      nichtRechenbar:
        summe > grenzen.minijob
          ? `${anfang} ${zuschuesse(summe, grenzen.minijob)}`
          : `${anfang} Dieser zweite Minijob zählt nur in der Rentenversicherung mit ihr zusammen. Deren Beiträge gehen an die Krankenkasse (Beitragsgruppe 0100), die pauschale Krankenversicherung und die Umlagen an die Minijob-Zentrale (6000). Einen Lohn mit zwei Einzugsstellen rechnet OpenBuch nicht. ${EXTERN}`,
    };
  }
  const unklar = haupt.find((w) => w.art === "haupt" && w.kvFrei == null && w.entgelt > grenzen.jaeg);
  if (!unklar) return {};
  return {
    nichtRechenbar: `Das Entgelt bei ${unklar.arbeitgeber} liegt über der Jahresarbeitsentgeltgrenze. Wähle bei dieser weiteren Beschäftigung, ob sie in der Krankenversicherung pflichtig oder frei ist. Davon hängen die Beiträge hier ab.`,
  };
}

/** Diese Beschäftigung ist mehr als ein Minijob, und in einer davon ist die Person frei in der Krankenversicherung */
function kvFreiHier(eigene: Eigene, haupt: readonly WeitereBeschaeftigung[], minijobs: readonly WeitereBeschaeftigung[], grenze: Cents) {
  const frei = haupt.find((w) => w.kvFrei);
  if (frei && !eigene.kvFrei) {
    return {
      nichtRechenbar: `Wer bei ${frei.arbeitgeber} frei in der Krankenversicherung ist, ist es in jeder Beschäftigung (§ 6 Abs. 3 SGB V). Wähle auch hier freiwillig oder privat versichert.`,
    };
  }
  if (!eigene.kvFrei || minijobs.length < 2) return {};
  return summeVon(minijobs) > grenze ? { nichtRechenbar: zuschuesse(summeVon(minijobs), grenze) } : haupt.length === 0 ? { kvAllein: true as const } : {};
}

interface Grenzen {
  minijob: Cents;
  /** Jahresarbeitsentgeltgrenze im Monat, die niedrigste, die gelten kann */
  jaeg: Cents;
}

function lage(eigene: Eigene, aktive: readonly WeitereBeschaeftigung[], grenzen: Grenzen): Lage {
  const grenze = grenzen.minijob;
  const haupt = aktive.filter((w) => w.art === "haupt" || (w.art === "minijob" && w.entgelt > grenze));
  const minijobs = aktive.filter((w) => w.art === "minijob" && w.entgelt <= grenze).toSorted((a, b) => a.von.localeCompare(b.von));
  const geringfuegig = !eigene.ausbildung && eigene.entgelt <= grenze;
  if (geringfuegig && haupt.length > 0) {
    // Beginnen zwei am selben Tag, gilt dieser hier als der erste
    const erster = minijobs.find((w) => w.von < eigene.eintritt);
    const kvFrei = nebenKvFreier(eigene, haupt, minijobs, !erster, grenzen);
    if (!erster)
      return {
        andere: [],
        pflicht: false,
        ohneAv: false,
        avAnders: false,
        text: "Der erste Minijob neben der Hauptbeschäftigung bleibt ein Minijob.",
        ...kvFrei,
      };
    return {
      andere: [...haupt, ...minijobs.filter((w) => w !== erster)],
      pflicht: true,
      ohneAv: true,
      avAnders: false,
      text: `Neben der Hauptbeschäftigung bleibt nur der zuerst aufgenommene Minijob einer, das ist der bei ${erster.arbeitgeber}. Dieser hier ist in der Kranken-, Pflege- und Rentenversicherung pflichtig (§ 8 Abs. 2 SGB IV).`,
      ...kvFrei,
    };
  }
  if (geringfuegig) {
    const summe = eigene.entgelt + summeVon(minijobs);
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
    ...kvFreiHier(eigene, haupt, minijobs, grenze),
  };
}

interface Zeit {
  von: string;
  bis: string;
}

/** Teilt eine Zeit überall dort, wo eine der Beschäftigungen beginnt oder endet */
function abschnitte({ von, bis }: Zeit, jobs: readonly WeitereBeschaeftigung[]): Zeit[] {
  const wechsel = jobs.flatMap((w) => [w.von, ...(w.bis === null ? [] : [addDays(w.bis, 1)])]).filter((tag) => tag > von && tag <= bis);
  const beginne = [...new Set([von, ...wechsel])].sort();
  return beginne.map((beginn, i) => ({ von: beginn, bis: i + 1 < beginne.length ? addDays(beginne[i + 1]!, -1) : bis }));
}

/** Weitere Beschäftigungen eines Monats, soweit sie sich mit dieser überschneiden; null ohne solche */
export function mehrfachImMonat(eigene: Eigene, weitere: readonly WeitereBeschaeftigung[], jahr: number, monat: number, grenze: Cents): Mehrfach | null {
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  const zeit = {
    von: [eigene.eintritt, erster].sort()[1]!,
    bis: eigene.austritt !== null && eigene.austritt < letzter ? eigene.austritt : letzter,
  };
  // Minijobs, die in diesem Monat beginnen und enden, zählen auch nacheinander zusammen (B 2.2.2.1, Beispiel 4c)
  const nurImMonat = (von: string, bis: string | null) => von >= erster && bis !== null && bis <= letzter;
  const gleichzeitig = (w: WeitereBeschaeftigung, { von, bis }: Zeit) =>
    ueberschneidet(w, von, bis) || (w.art === "minijob" && nurImMonat(w.von, w.bis) && nurImMonat(eigene.eintritt, eigene.austritt));
  const aktive = weitere.filter((w) => gleichzeitig(w, zeit));
  if (aktive.length === 0) return null;
  const { jaeg, jaegPrivatVor2027 } = svBeschaeftigtJahr(jahr)?.werte ?? { jaeg: Infinity, jaegPrivatVor2027: null };
  const teile = abschnitte(zeit, aktive).map((teil) => {
    const jobs = aktive.filter((w) => gleichzeitig(w, teil));
    return { ...teil, jobs, ...lage(eigene, jobs, { minijob: grenze, jaeg: Math.min(jaeg, jaegPrivatVor2027 ?? jaeg) }) };
  });
  const { andere, pflicht, ohneAv, avAnders, kvAllein, text } = teile.toSorted(
    (a, b) => summeVon(b.andere) - summeVon(a.andere) || b.jobs.length - a.jobs.length,
  )[0]!;
  const wechsel = teile.find((t, i) => i > 0 && (t.pflicht !== teile[i - 1]!.pflicht || t.ohneAv !== teile[i - 1]!.ohneAv));
  const nichtRechenbar =
    teile.find((t) => t.nichtRechenbar)?.nichtRechenbar ??
    (wechsel &&
      `Mitten im Monat ändert sich die Versicherungspflicht, ab dem ${datumText(wechsel.von)} gilt: ${wechsel.jobs.length > 0 ? wechsel.text : "Diese Beschäftigung zählt allein."} Einen geteilten Monat rechnet OpenBuch nicht. Lass ihn extern abrechnen und stell die Person ab dem Monat danach um.`);
  const mitgezaehlt = aktive.filter((w) => teile.some((t) => t.andere.includes(w)));
  /** Tage, an denen sie mitzählt; bei durchgehendem Mitzählen alle im Monat, auch die vor dem eigenen Eintritt */
  const tageVon = (w: WeitereBeschaeftigung) => {
    const [mit, ohne] = [teile.filter((t) => t.andere.includes(w)), teile.filter((t) => t.jobs.includes(w) && !t.andere.includes(w))];
    return ohne.length === 0 ? tage(w, erster, letzter) : mit.reduce((s, t) => s + tage(t, erster, letzter), 0);
  };
  return {
    ...{ arbeitgeber: aktive.map((w) => w.arbeitgeber), haupt: aktive.some((w) => w.art === "haupt"), andere: andere.map((w) => w.entgelt) },
    imMonat: mitgezaehlt.map((w) => Math.round((w.entgelt * tageVon(w)) / 30)),
    ganzerMonat: mitgezaehlt.some((w) => tageVon(w) === 30),
    ...{ pflicht, ohneAv, avAnders, ...(kvAllein ? { kvAllein } : {}), text, ...(nichtRechenbar ? { nichtRechenbar } : {}) },
  };
}
