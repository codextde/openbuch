import { addDays } from "../holidays.ts";
import { type Abwesenheit, anteil, anTag } from "./arten.ts";
import { plusMonate, spaeter, tageJeWoche, tageVon, wochenplan, wochentagAbMontag } from "./tage.ts";

/*
 * Urlaubskonto nach dem Bundesurlaubsgesetz (https://www.gesetze-im-internet.de/burlg/), alles in Zehnteltagen. Der Anspruch
 * im Vertrag wird bei Eintritt und Austritt gezwölftelt, aber nie unter den gesetzlichen: Der steht nach sechs Monaten ganz zu
 * (§§ 3 bis 5). Resturlaub verfällt nur, wenn die Firma vorher darauf hingewiesen hat (BAG 9 AZR 423/16); ohne Hinweis kommt er
 * zum Anspruch des nächsten Jahres. Wer am Stichtag krank ist, behält ihn bis 15 Monate nach dem Urlaubsjahr (BAG 9 AZR 353/10);
 * war er das ganze Urlaubsjahr und seitdem krank, verfällt er dann auch ohne Hinweis (BAG 9 AZR 245/19). Mutterschutz und
 * Elternzeit schieben den Verfall bis zum Ende des Jahres nach ihrem letzten (§ 24 Satz 2 MuSchG, § 17 Abs. 2 BEEG).
 */

export interface Urlaubsfassung {
  /** Erster Tag des Monats, ab dem die Lohndaten gelten */
  gueltigAb: string;
  /** Tage im Jahr laut Vertrag; null: gesetzlicher Mindesturlaub */
  urlaubstage: number | null;
  arbeitszeit: readonly number[];
}

export interface Urlaubsbuchung {
  jahr: number;
  /** Resturlaub aus dem Vorjahr zu Beginn des Jahres statt des gerechneten, Korrektur des Jahres, Hinweis auf den Verfall oder Auszahlung beim Austritt */
  art: "anfangsbestand" | "korrektur" | "hinweis" | "auszahlung";
  tage: number;
  datum: string;
}

/** Bis wann Resturlaub aus dem Vorjahr zu nehmen ist: § 7 Abs. 3 BUrlG oder günstiger im Vertrag */
export const URLAUBSVERFALL = {
  maerz: { label: "Am 31. März des nächsten Jahres (§ 7 Abs. 3 BUrlG)", tag: (jahr: number) => `${jahr + 1}-03-31` },
  jahresende: { label: "Am Ende des nächsten Jahres", tag: (jahr: number) => `${jahr + 1}-12-31` },
  nie: { label: "Nie", tag: () => null },
} as const satisfies Record<string, { label: string; tag: (jahr: number) => string | null }>;
export type Urlaubsverfall = keyof typeof URLAUBSVERFALL;

export interface UrlaubskontoEingabe {
  eintritt: string;
  austritt: string | null;
  fassungen: readonly Urlaubsfassung[];
  abwesenheiten: readonly Abwesenheit[];
  buchungen: readonly Urlaubsbuchung[];
  verfall: Urlaubsverfall;
  /** Feiertage eines Jahres; leer für Personen, die an Feiertagen arbeiten */
  feiertage: (jahr: number) => ReadonlyMap<string, string>;
  /** Erstes Jahr des Kontos */
  abJahr: number;
}

export interface Urlaubsjahr {
  jahr: number;
  /** Anspruch des Jahres und davon der gesetzliche */
  anspruch: number;
  gesetzlich: number;
  uebertrag: number;
  korrektur: number;
  /** Bis zum Stichtag genommen */
  genommen: number;
  /** Danach im selben Jahr eingetragen */
  geplant: number;
  ausgezahlt: number;
  /** Bis zum Stichtag verfallen */
  verfallen: number;
  /** Rest am Stichtag, ohne den geplanten Urlaub */
  rest: number;
  /** Was noch verfällt, wenn nichts weiter genommen wird */
  verfaellt: { am: string; tage: number }[];
}

const jahrVon = (tag: string) => Number(tag.slice(0, 4));
const summe = (zahlen: readonly number[]) => zahlen.reduce((s, n) => s + n, 0);
const monate = (jahr: number) => Array.from({ length: 12 }, (_, i) => `${jahr}-${String(i + 1).padStart(2, "0")}`);
const fassungIm = (fassungen: readonly Urlaubsfassung[], monat: string) => fassungen.findLast((f) => f.gueltigAb <= `${monat}-01`) ?? fassungen[0];

/** Volle Monate, in denen das Arbeitsverhältnis bestand, nicht volle Kalendermonate */
export const volleMonate = (von: string, bis: string): number =>
  Array.from({ length: 12 }, (_, i) => i + 1).filter((n) => addDays(plusMonate(von, n), -1) <= bis).length;

/** Bruchteile ab einem halben Tag werden aufgerundet, kleinere bleiben (§ 5 Abs. 2 BUrlG) */
const gerundet = (zehntel: number): number => {
  const bruchteil = zehntel % 10;
  return bruchteil >= 5 ? Math.round(zehntel - bruchteil + 10) : Math.round(zehntel);
};

/** Anspruch eines Jahres; ändern sich Urlaubstage oder Arbeitstage je Woche, zählt jeder Monat mit seinem Wert (BAG 9 AZR 406/17) */
export function urlaubsanspruch(e: Pick<UrlaubskontoEingabe, "eintritt" | "austritt" | "fassungen">, jahr: number): { anspruch: number; gesetzlich: number } {
  const [erster, letzter] = [`${jahr}-01-01`, `${jahr}-12-31`];
  const von = spaeter(e.eintritt, erster);
  const bis = e.austritt && e.austritt < letzter ? e.austritt : letzter;
  if (von > bis) return { anspruch: 0, gesetzlich: 0 };
  const imJahr = monate(jahr)
    .filter((m) => m >= von.slice(0, 7) && m <= bis.slice(0, 7))
    .map((m) => fassungIm(e.fassungen, m));
  const mittel = (wert: (f: Urlaubsfassung) => number) => summe(imJahr.map((f) => (f ? wert(f) : 0))) / imJahr.length;
  // 24 Werktage bei sechs Arbeitstagen, also das Vierfache der Arbeitstage je Woche
  const mindest = (f: Urlaubsfassung) => tageJeWoche(f.arbeitszeit) * 40;
  const vertrag = mittel((f) => f.urlaubstage ?? mindest(f));
  const teil = volleMonate(von, bis) / 12;
  // Ganz steht der gesetzliche Urlaub zu, wenn die Wartezeit im Jahr endet und niemand in der ersten Hälfte ausscheidet
  const ganz = plusMonate(e.eintritt, 6) <= bis && !(e.austritt && e.austritt <= `${jahr}-06-30`);
  const gesetzlich = gerundet(mittel(mindest) * (ganz ? 1 : teil));
  return { anspruch: Math.max(gerundet(vertrag * teil), gesetzlich), gesetzlich };
}

/** Urlaubstage aus den Abwesenheiten: Arbeitstage ohne Feiertage und ohne Krankheit mit Attest (§ 9 BUrlG), in Zehnteln je Tag */
export function genommeneTage(e: Pick<UrlaubskontoEingabe, "eintritt" | "austritt" | "fassungen" | "abwesenheiten" | "feiertage">, bisJahr: number) {
  const krank = e.abwesenheiten.filter((a) => a.bescheinigungAb !== null && (a.art === "krank" || a.art === "krank_ohne_lohn"));
  const ende = [e.austritt ?? "9999", `${bisJahr}-12-31`].sort()[0]!;
  return e.abwesenheiten
    .filter((a) => a.art === "urlaub")
    .flatMap((a) => tageVon(a.von, a.bis && a.bis < ende ? a.bis : ende).map((tag) => ({ tag, zehntel: anteil(a, tag) * 10 })))
    .filter(({ tag }) => tag >= e.eintritt)
    .filter(({ tag }) => (wochenplan(fassungIm(e.fassungen, tag.slice(0, 7))?.arbeitszeit ?? [])[wochentagAbMontag(tag)] ?? 0) > 0)
    .filter(({ tag }) => !e.feiertage(jahrVon(tag)).has(tag) && !krank.some((k) => k.bescheinigungAb! <= tag && anTag(k, tag)));
}

type Zeit = Pick<Abwesenheit, "von" | "bis">;

/** Zeiten dieser Arten ohne Lücke, auch über mehrere Einträge hinweg */
function amStueck(e: UrlaubskontoEingabe, arten: readonly Abwesenheit["art"][]): Zeit[] {
  const zeiten: Zeit[] = [];
  for (const { von, bis } of e.abwesenheiten.filter((a) => arten.includes(a.art) && !a.arbeitet).toSorted((a, b) => a.von.localeCompare(b.von))) {
    const letzte = zeiten.at(-1);
    if (!letzte || (letzte.bis !== null && von > addDays(letzte.bis, 1))) zeiten.push({ von, bis });
    else letzte.bis = letzte.bis === null || bis === null ? null : spaeter(letzte.bis, bis);
  }
  return zeiten;
}

/** Beginnen Schutzfrist, Beschäftigungsverbot oder Elternzeit, bevor der Urlaub verfällt, bleibt er bis zum Ende des Jahres nach ihrem Ende */
function nachDerElternzeit(e: UrlaubskontoEingabe, jahr: number, tag: string): string | null {
  return amStueck(e, ["mutterschutz", "beschaeftigungsverbot", "elternzeit"])
    .filter((z) => z.bis === null || jahrVon(z.bis) >= jahr)
    .reduce<string | null>((bisher, z) => {
      if (bisher === null || z.von > bisher) return bisher;
      return z.bis === null ? null : spaeter(bisher, `${jahrVon(z.bis) + 1}-12-31`);
    }, tag);
}

/** Tag, an dem Resturlaub des Jahres verfällt; null, solange er es nicht tut */
function verfallstag(e: UrlaubskontoEingabe, jahr: number): string | null {
  const nachKrankheit = `${jahr + 2}-03-31`;
  const nurKrank = amStueck(e, ["krank", "krank_ohne_lohn"]).some((z) => z.von <= `${jahr}-01-01` && anTag(z, nachKrankheit));
  // Wer nie arbeiten konnte, dem hätte auch ein Hinweis nicht geholfen
  const tag = nurKrank && e.verfall !== "nie" ? nachKrankheit : nachHinweis(e, jahr);
  return tag && nachDerElternzeit(e, jahr, tag);
}

/** Verfall nach dem ersten Hinweis der Firma ab diesem Jahr; ohne Hinweis null */
function nachHinweis(e: UrlaubskontoEingabe, jahr: number): string | null {
  const hinweis = e.buchungen
    .filter((b) => b.art === "hinweis" && b.jahr >= jahr)
    .map((b) => b.jahr)
    .sort((a, b) => a - b)[0];
  const tag = hinweis === undefined ? null : URLAUBSVERFALL[e.verfall].tag(hinweis);
  if (tag === null) return null;
  const krank = e.abwesenheiten.some((a) => (a.art === "krank" || a.art === "krank_ohne_lohn") && anTag(a, tag));
  return krank ? `${hinweis! + 2}-03-31` : tag;
}

/** Rest aus dem Vorjahr, wie ihn jemand für den Beginn des Jahres eingetragen hat; er ersetzt den gerechneten */
const eingetragenerRest = (e: UrlaubskontoEingabe, jahr: number): Topf[] | null => {
  const eintrag = e.buchungen.findLast((b) => b.art === "anfangsbestand" && b.jahr === jahr);
  return eintrag ? [{ jahr: jahr - 1, rest: eintrag.tage }] : null;
};

type Vorgang = { am: string; jahr: number; zehntel: number; art: "zugang" | "nehmen" | "auszahlen" | "verfall" };
interface Topf {
  jahr: number;
  rest: number;
}

/** Nimmt zuerst vom ältesten Resturlaub; was fehlt, ist Vorgriff auf das Jahr */
function entnehmen(toepfe: readonly Topf[], zehntel: number, jahr: number): Topf[] {
  const { neu, offen } = toepfe.reduce<{ neu: Topf[]; offen: number }>(
    (s, t) => {
      const teil = Math.min(Math.max(t.rest, 0), s.offen);
      s.neu.push({ ...t, rest: t.rest - teil });
      return { neu: s.neu, offen: s.offen - teil };
    },
    { neu: [], offen: zehntel },
  );
  return offen === 0 ? neu : zugang(neu, jahr, -offen);
}

const zugang = (toepfe: readonly Topf[], jahr: number, zehntel: number): Topf[] =>
  toepfe.some((t) => t.jahr === jahr)
    ? toepfe.map((t) => (t.jahr === jahr ? { ...t, rest: t.rest + zehntel } : t))
    : [...toepfe, { jahr, rest: zehntel }].sort((a, b) => a.jahr - b.jahr);

/** Verfallen ist, was am Tag vom Resturlaub dieses Jahres noch da ist; jedes Jahr hat seinen eigenen Tag */
function verfallen(toepfe: readonly Topf[], jahr: number): { toepfe: Topf[]; tage: number } {
  const alt = (t: Topf) => t.jahr === jahr && t.rest > 0;
  return { toepfe: toepfe.map((t) => (alt(t) ? { ...t, rest: 0 } : t)), tage: summe(toepfe.filter(alt).map((t) => t.rest)) };
}

const RANG = { zugang: 0, nehmen: 1, auszahlen: 2, verfall: 3 } as const;

/** Konto je Jahr bis `bisJahr` mit dem Stand am Stichtag */
export function urlaubskonto(e: UrlaubskontoEingabe, stichtag: string, bisJahr = jahrVon(stichtag)): Urlaubsjahr[] {
  const jahre = Array.from({ length: Math.max(bisJahr - e.abJahr + 1, 0) }, (_, i) => e.abJahr + i);
  const buchungen = e.buchungen.filter((b) => b.jahr >= e.abJahr && b.jahr <= bisJahr);
  const vorgaenge: Vorgang[] = [
    ...jahre.map((jahr): Vorgang => {
      const korrektur = summe(buchungen.filter((b) => b.art === "korrektur" && b.jahr === jahr).map((b) => b.tage));
      return { am: `${jahr}-01-01`, jahr, zehntel: urlaubsanspruch(e, jahr).anspruch + korrektur, art: "zugang" };
    }),
    ...genommeneTage(e, bisJahr)
      .filter(({ tag }) => jahrVon(tag) >= e.abJahr)
      .map(({ tag, zehntel }): Vorgang => ({ am: tag, jahr: jahrVon(tag), zehntel, art: "nehmen" })),
    ...buchungen.filter((b) => b.art === "auszahlung").map((b): Vorgang => ({ am: b.datum, jahr: b.jahr, zehntel: b.tage, art: "auszahlen" })),
    ...[e.abJahr - 1, ...jahre].flatMap((jahr): Vorgang[] => {
      const am = verfallstag(e, jahr);
      return am && jahrVon(am) <= bisJahr ? [{ am, jahr, zehntel: 0, art: "verfall" }] : [];
    }),
  ].sort((a, b) => a.am.localeCompare(b.am) || RANG[a.art] - RANG[b.art] || a.jahr - b.jahr);
  return ablauf(e, vorgaenge, jahre, stichtag);
}

function ablauf(e: UrlaubskontoEingabe, vorgaenge: readonly Vorgang[], jahre: readonly number[], stichtag: string): Urlaubsjahr[] {
  const { zeilen } = [...jahre].reduce<{ toepfe: Topf[]; zeilen: Urlaubsjahr[] }>(
    ({ toepfe: anfang, zeilen }, jahr) => {
      const vorher = eingetragenerRest(e, jahr) ?? anfang;
      const imJahr = vorgaenge.filter((v) => jahrVon(v.am) === jahr);
      const verfall: { am: string; tage: number }[] = [];
      const ende = imJahr.reduce((toepfe, v) => {
        if (v.art === "zugang") return zugang(toepfe, v.jahr, v.zehntel);
        if (v.art !== "verfall") return entnehmen(toepfe, v.zehntel, v.jahr);
        const weg = verfallen(toepfe, v.jahr);
        if (weg.tage > 0) verfall.push({ am: v.am, tage: weg.tage });
        return weg.toepfe;
      }, vorher);
      const { anspruch, gesetzlich } = urlaubsanspruch(e, jahr);
      const der = (art: Vorgang["art"], bisher: boolean) => summe(imJahr.filter((v) => v.art === art && v.am <= stichtag === bisher).map((v) => v.zehntel));
      const zeile = {
        jahr,
        anspruch,
        gesetzlich,
        uebertrag: summe(vorher.map((t) => t.rest)),
        korrektur: summe(e.buchungen.filter((b) => b.art === "korrektur" && b.jahr === jahr).map((b) => b.tage)),
        genommen: der("nehmen", true),
        geplant: der("nehmen", false),
        ausgezahlt: der("auszahlen", true),
        verfallen: summe(verfall.filter((v) => v.am <= stichtag).map((v) => v.tage)),
        verfaellt: verfall.filter((v) => v.am > stichtag),
      };
      zeilen.push({ ...zeile, rest: zeile.uebertrag + anspruch + zeile.korrektur - zeile.genommen - zeile.ausgezahlt - zeile.verfallen });
      return { toepfe: ende, zeilen };
    },
    { toepfe: [], zeilen: [] },
  );
  return zeilen;
}
