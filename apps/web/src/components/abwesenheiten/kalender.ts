import {
  ABWESENHEITSARTEN,
  type Abwesenheit,
  anTag,
  formatEuro,
  type Fortzahlung,
  type KindKrankStand,
  MUTTERSCHAFTSGELD_JE_TAG,
  tageVon,
  wochenplan,
  wochentagAbMontag,
} from "@haben/core";
import { formatDate } from "../../lib/format.ts";
import type { Stand } from "./angaben.ts";

/* Zellen des Kalenders: je Tag ein Kürzel und ein Text, der alles in Worten sagt */

export interface KalenderPerson {
  eintritt: string;
  austritt: string | null;
  arbeitszeit: readonly number[];
  arbeitetFeiertags: boolean;
  abwesenheiten: readonly Abwesenheit[];
  ohneLohn: Fortzahlung["ohneLohn"];
}

export interface Zelle {
  tag: string;
  kurz: string;
  text: string;
  ton: "arbeit" | "frei" | "feiertag" | "urlaub" | "krank" | "weg" | "ausserhalb";
}

const TON: Partial<Record<Abwesenheit["art"], Zelle["ton"]>> = {
  urlaub: "urlaub",
  sonderurlaub: "urlaub",
  krank: "krank",
  krank_ohne_lohn: "krank",
  kind_krank: "krank",
};

export function zelle(tag: string, p: KalenderPerson, feiertage: ReadonlyMap<string, string>): Zelle {
  if (tag < p.eintritt || (p.austritt !== null && tag > p.austritt)) return { tag, kurz: "", text: "Nicht beschäftigt", ton: "ausserhalb" };
  const feiertag = feiertage.get(tag);
  const arbeitstag = (wochenplan(p.arbeitszeit)[wochentagAbMontag(tag)] ?? 0) > 0 && (!feiertag || p.arbeitetFeiertags);
  const da = p.abwesenheiten.filter((a) => anTag(a, tag));
  // Krank im Urlaub zeigt die Krankheit
  const a = da.find((x) => TON[x.art] === "krank") ?? da[0];
  if (a) {
    const { kurz, label } = ABWESENHEITSARTEN[a.art];
    const halb = (tag === a.von && a.halbErster) || (tag === a.bis && a.halbLetzter);
    const ohne = a.art === "krank" && p.ohneLohn.some((z) => z.von <= tag && (z.bis === null || tag <= z.bis));
    const text = [label, ...(halb ? ["halber Tag"] : []), ...(ohne ? ["ohne Lohn"] : []), ...(arbeitstag ? [] : [feiertag ?? "kein Arbeitstag"])].join(", ");
    return { tag, kurz: arbeitstag ? `${halb ? "½" : ""}${kurz}` : "", text, ton: ohne ? "weg" : (TON[a.art] ?? "weg") };
  }
  if (feiertag) return { tag, kurz: "", text: feiertag, ton: "feiertag" };
  return arbeitstag ? { tag, kurz: "", text: "", ton: "arbeit" } : { tag, kurz: "", text: "", ton: "frei" };
}

/** Kalendertage und davon Arbeitstage ohne Feiertage */
export function dauer(
  a: Pick<Abwesenheit, "von" | "bis">,
  p: Pick<KalenderPerson, "arbeitszeit" | "arbeitetFeiertags">,
  feiertage: ReadonlyMap<string, string>,
) {
  if (a.bis === null) return null;
  const tage = tageVon(a.von, a.bis);
  const arbeit = tage.filter((t) => (wochenplan(p.arbeitszeit)[wochentagAbMontag(t)] ?? 0) > 0 && (p.arbeitetFeiertags || !feiertage.has(t)));
  return { kalender: tage.length, arbeit: arbeit.length };
}

export const zeitText = (a: Pick<Abwesenheit, "von" | "bis">): string =>
  a.bis === a.von ? formatDate(a.von) : a.bis === null ? `seit ${formatDate(a.von)}` : `${formatDate(a.von)} bis ${formatDate(a.bis)}`;

/** Rechnung des Zuschusses zum Mutterschaftsgeld in einem Satz */
export function zuschussText(z: Stand["zuschuesse"][number] | undefined): string {
  if (!z) return "";
  if (z.jeTag === null || z.nettoJeTag === null)
    return "Der Zuschuss zum Mutterschaftsgeld lässt sich nicht rechnen, weil Abrechnungen davor fehlen. Trag über „Ändern“ das Netto je Kalendertag ein.";
  const zeit =
    z.monate.length > 0
      ? ` im Schnitt von ${z.monate
          .map((m) => m.name)
          .toReversed()
          .join(", ")}`
      : "";
  const geteilt = z.weitere > 0 ? `, dein Anteil neben ${formatEuro(z.weitere)} bei anderen` : "";
  return `Zuschuss ${formatEuro(z.jeTag)} je Kalendertag: Netto ${formatEuro(z.nettoJeTag)}${zeit}, weniger ${formatEuro(MUTTERSCHAFTSGELD_JE_TAG)} Mutterschaftsgeld${geteilt}.`;
}

/** Wie viele Tage mit krankem Kind genommen sind */
export function kindKrankText(k: KindKrankStand): string {
  const namen = k.kinder.filter((x) => x.kind);
  const je = namen.map((x) => `${x.kind} ${x.tage} von ${k.jeKind}`).join(", ");
  return `Kind krank ${k.jahr}: ${k.tage} von ${k.gesamt} Arbeitstagen${je ? ` (${je})` : `, je Kind höchstens ${k.jeKind}`}. Alleinerziehende haben doppelt so viele.`;
}

/** Was mit dem Lohn passiert, in einem Satz; leer, wenn er einfach weiterläuft */
export function lohnText(a: Abwesenheit, f: Fortzahlung | undefined): string {
  if (a.arbeitet) return "Arbeitet in Teilzeit, der Lohn läuft weiter.";
  if (a.angaben?.phasen?.length) return `Ohne Lohn, außer in Teilzeit: ${a.angaben.phasen.map(zeitText).join(", ")}.`;
  if (a.art !== "krank") return ABWESENHEITSARTEN[a.art].lohn === "weiter" ? "" : "Ohne Lohn.";
  if (!f) return "";
  const wartezeit = f.ohneLohn.find((z) => z.grund === "wartezeit");
  const ende = f.ohneLohn.find((z) => z.grund === "sechs-wochen");
  return [
    ...(f.vorher > 0 ? [`${f.vorher} der 42 Tage waren schon verbraucht.`] : []),
    ...(f.neu
      ? [`Die sechs Wochen zählen neu: ${f.neu === "sechs-monate" ? "sechs Monate ohne diese Krankheit" : "zwölf Monate seit ihrem ersten Beginn"}.`]
      : []),
    ...(wartezeit ? [`Ohne Lohn bis ${formatDate(wartezeit.bis!)}, in den ersten vier Wochen der Beschäftigung zahlt die Krankenkasse.`] : []),
    ...(ende
      ? [`Lohn ${f.lohnBis ? `bis ${formatDate(f.lohnBis)}` : "nicht mehr"}, ab ${formatDate(ende.von)} Krankengeld.`]
      : f.lohnBis && a.bis === null
        ? [`Lohn bis ${formatDate(f.lohnBis)}.`]
        : []),
  ].join(" ");
}
