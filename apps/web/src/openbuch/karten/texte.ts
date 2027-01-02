import { type Cents, formatDecimal, formatEuro, parseEuro } from "@haben/core";
import type { PspVerbindung } from "../../components/ZahlungsdienstleisterFormular.tsx";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import type { KartenEntscheidung } from "../../server/modules/zahlungsdienstleister/index.ts";

export type Karte = NonNullable<PspVerbindung["karte"]>;
/** Buchungen, über die zusammen entschieden wird */
export type KartenGruppe = Karte["wartend"][number];
export type KartenAngabe = KartenGruppe["zeilen"][number];
export type Richtung = "raus" | "rein" | "aus" | "offen";

/** Was jemand zu einer Buchung gewählt hat, der Betrag als Text im Feld */
export interface Wahl {
  richtung: Richtung;
  betrag: string;
}

const richtungVon = (betrag: Cents | null): Richtung => (betrag === null ? "offen" : betrag === 0 ? "aus" : betrag > 0 ? "rein" : "raus");

export const ersteWahl = ({ vorschlag, genannt, ohneTag }: KartenAngabe): Wahl => ({
  richtung: ohneTag ? "aus" : richtungVon(vorschlag),
  betrag: vorschlag || genannt ? formatDecimal(Math.abs(vorschlag || genannt!)) : "",
});

export const ANDERSHERUM: Record<Richtung, Richtung> = { raus: "rein", rein: "raus", aus: "aus", offen: "offen" };

/** Betrag im Konto; null, solange etwas fehlt */
export function gewaehlterBetrag({ freierBetrag, genannt }: KartenAngabe, { richtung, betrag }: Wahl): Cents | null {
  if (richtung === "offen") return null;
  if (richtung === "aus") return 0;
  const cent = freierBetrag ? parseEuro(betrag) : Math.abs(genannt!);
  return cent === null || cent <= 0 ? null : richtung === "rein" ? cent : 0 - cent;
}

export interface Stand {
  /** Was sich abschicken lässt */
  entscheidungen: KartenEntscheidung[];
  summe: Cents;
  /** Buchungen ohne Entscheidung */
  offen: number;
}

export function standDer(zeilen: readonly KartenAngabe[], wahl: (z: KartenAngabe) => Wahl): Stand {
  const betraege = zeilen.map((z) => ({ id: z.id, betrag: gewaehlterBetrag(z, wahl(z)) }));
  const entscheidungen = betraege.flatMap(({ id, betrag }) => (betrag === null ? [] : { id, betrag }));
  return { entscheidungen, summe: entscheidungen.reduce((s, e) => s + e.betrag, 0), offen: betraege.length - entscheidungen.length };
}

/** Warum eine Gruppe wartet */
export function gruppenText(anbieter: string, { art, unterschied, zeilen }: KartenGruppe): string {
  if (art === "einzeln") return "";
  const viele = zeilen.length > 1;
  if (art === "erste")
    return `Ob hier Geld hinaus- oder hereinging, sagt ${anbieter} nicht, und ein Guthaben davor kennt OpenBuch nicht. Vergleiche jede einzeln mit ${anbieter}: Eine falsche Richtung verschiebt hier nur den Anfangsbestand und fällt nicht als Differenz auf. Ändert sich das Guthaben bis zu einem der nächsten Abrufe, zeigt es die Richtung auch selbst.`;
  return `Das Guthaben bei ${anbieter} änderte sich um ${formatEuro(unterschied!)}. ${viele ? "Diese Buchungen erklären" : "Diese Buchung erklärt"} das auf keine eindeutige Weise, auch eine fehlende kann der Grund sein. Ins Konto ${viele ? "kommen sie, sobald jede entschieden ist" : "kommt sie, sobald du entscheidest"} oder ein späteres Guthaben es zeigt.`;
}

/** Ob die Auswahl zum Guthaben passt; leer, wo sich nichts vergleichen lässt */
export function summenText({ art, unterschied }: KartenGruppe, { summe, offen }: Stand): string {
  if (art !== "abschnitt" || unterschied === null || offen > 0) return "";
  if (summe === unterschied) return `Zusammen ${formatEuro(summe)}: Das passt zum Guthaben.`;
  return `Zusammen ${formatEuro(summe)}, das Guthaben zeigt ${formatEuro(unterschied)}. Die Differenz von ${formatEuro(Math.abs(unterschied - summe))} bleibt am Konto stehen, bis sie gelöst ist.`;
}

/** Guthaben, das der Anbieter beim letzten Abruf nannte, und der Stand in OpenBuch; leer ohne */
export function guthabenText(anbieter: string, karte: Pick<Karte, "guthaben" | "inOpenBuch" | "differenz"> | null): string {
  if (!karte?.guthaben) return "";
  const { betrag, am } = karte.guthaben;
  const dort = ` Guthaben laut ${anbieter} am ${formatDateTime(am)}: ${formatEuro(betrag)}.`;
  if (karte.inOpenBuch === null) return dort;
  if (karte.inOpenBuch === betrag) return `${dort} OpenBuch kommt auf denselben Stand.`;
  const warum = karte.differenz ? `${formatEuro(Math.abs(karte.differenz))} Differenz erklärt keine Buchung` : "den Rest erklären wartende Buchungen";
  return `${dort} OpenBuch kommt auf ${formatEuro(karte.inOpenBuch)}; ${warum}.`;
}

/** Zweite Zeile unter dem Namen: Tag und Art samt dem, was der Anbieter dazu schreibt */
export const nebenzeile = (z: Pick<KartenAngabe, "tag" | "name" | "text">) => [z.tag && formatDate(z.tag), z.name && z.text].filter(Boolean).join(" · ");

/** Name und Betrag, woran ein Mensch die Buchung erkennt */
export const benannt = (z: Pick<KartenAngabe, "name" | "text" | "genannt" | "vorschlag">) => {
  const betrag = z.genannt ?? z.vorschlag;
  return [z.name || z.text, betrag === null ? "" : formatEuro(Math.abs(betrag))].filter(Boolean).join(", ");
};
