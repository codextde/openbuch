import { formatEuro } from "@haben/core";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import type { PspVerbindung } from "../../components/ZahlungsdienstleisterFormular.tsx";

export type Karte = NonNullable<PspVerbindung["karte"]>;
export type Frage = NonNullable<Karte["frage"]>;
export type Lesartantwort = Frage["antworten"][number];
type Lesart = Lesartantwort["lesart"];

/** Was eine bestätigte Lesart bedeutet */
export const LESART_TEXT: Record<Lesart, string> = {
  minus: "Beträge mit Minus gehen hinaus, Beträge ohne Minus kommen herein.",
  plus: "Beträge ohne Minus gehen hinaus, Beträge mit Minus kommen herein.",
  ohne: "Der Anbieter schreibt nie ein Minus. Jeden Kauf belegt das Guthaben oder deine Antwort.",
};

export const ANDERSHERUM: Record<Lesart, Lesart> = { minus: "plus", plus: "minus", ohne: "minus" };

export const richtungText = (richtung: number) => (richtung > 0 ? "Geld rein" : richtung < 0 ? "Geld raus" : "nicht übernommen");

const richtungIn = (antwort: Lesartantwort, id: string) => Math.sign(antwort.zeilen.find((z) => z.id === id)?.betrag ?? 0);

/** Antworten, die an den gezeigten Buchungen verschieden aussehen. Sehen zwei gleich aus, zählt die wahrscheinlichere */
export const verschiedene = (frage: Frage): Lesartantwort[] =>
  frage.antworten.filter((a, i) => {
    const gleich = (b: Lesartantwort) => b.dagegen === a.dagegen && a.zeilen.every((z) => [0, Math.sign(z.betrag)].includes(richtungIn(b, z.id)));
    return !frage.antworten.slice(0, i).some(gleich);
  });

const BEISPIELE = 3;

/** Woran sich die Antworten unterscheiden, in einem Satz je Antwort: „Büro Lindner: Geld raus. Aufladung: Geld rein.“ */
export function antwortText(antwort: Lesartantwort, alle: readonly Lesartantwort[]): string {
  const anders = alle[0]!.zeilen.filter((z) => new Set(alle.map((a) => richtungIn(a, z.id))).size > 1);
  const jeArt = new Map(anders.toReversed().map((z) => [z.text.split(/ · |, /)[0], z]));
  return [...jeArt.values()]
    .toReversed()
    .slice(0, BEISPIELE)
    .map((z) => {
      const richtung = richtungIn(antwort, z.id);
      return `${z.name || z.text}, ${formatEuro(Math.abs(z.betrag))}: ${richtung === 0 ? "passt nicht dazu" : richtungText(richtung)}.`;
    })
    .join(" ");
}

/** Guthaben, das der Anbieter beim letzten Abruf nannte, zum Vergleich mit dem Konto in OpenBuch; leer ohne */
export function guthabenText(anbieter: string, karte: Pick<Karte, "guthaben" | "inOpenBuch"> | null): string {
  if (!karte?.guthaben) return "";
  const { betrag, am } = karte.guthaben;
  const dort = ` Guthaben laut ${anbieter} am ${formatDateTime(am)}: ${formatEuro(betrag)}.`;
  if (karte.inOpenBuch === null) return dort;
  if (karte.inOpenBuch === betrag) return `${dort} OpenBuch kommt auf denselben Stand.`;
  return `${dort} OpenBuch kommt auf ${formatEuro(karte.inOpenBuch)}; wartende oder noch nicht abgeschlossene Buchungen können das erklären.`;
}

/** Zweite Zeile unter dem Namen: Tag und Art samt dem, was der Anbieter dazu schreibt */
export const nebenzeile = (z: { tag: string | null; name: string; text: string }) => [z.tag && formatDate(z.tag), z.name && z.text].filter(Boolean).join(" · ");

/** Hat jemand eine Frage zur Richtung beantwortet, lässt sich die Antwort ändern */
export const hatAntworten = ({ antworten: { lesart, arten, einzelne } }: Karte) => lesart !== null || arten.length + einzelne.length > 0;
