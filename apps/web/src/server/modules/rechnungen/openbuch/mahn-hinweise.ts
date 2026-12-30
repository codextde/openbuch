import { datumDeutsch, DUNNING_LEVELS, type DunningLevel, joinEmails, splitEmails } from "@haben/core";
import type { Dunning } from "../dunning.ts";
import type { empfaengerAus } from "../mail-empfaenger.ts";
import type { Anstehend, RechnungImLauf, Ueberfaellige } from "./mahnschritt.ts";

/* Was bei einer Mahnung zu beachten ist, ohne dass es sie aufhält. Mit `pruefen` geht sie nur hinaus, wenn eine Person sie freigibt */

export interface Mahnhinweis {
  text: string;
  /** Am Kontakt lässt es sich ändern */
  kontaktId?: string;
}

/** Zwecke, zu denen jemand die Adresse eigens für solche Schreiben hinterlegt hat */
const EIGENS = new Set(["mahnungen", "buchhaltung"]);

/** Adressen der Mahnung, an die weder die Rechnung ging noch jemand sie für Mahnungen vorgesehen hat */
export function fremdeAdressen({ to, zweck, vomKontakt }: ReturnType<typeof empfaengerAus>, gesendetAn: string | null): string[] {
  const bekannt = new Set([...splitEmails(gesendetAn), ...(zweck && EIGENS.has(zweck) ? vomKontakt : [])].map((adresse) => adresse.toLowerCase()));
  return splitEmails(to).filter((adresse) => !bekannt.has(adresse.toLowerCase()));
}

/** Zurückgenommene Mahnungen der anstehenden Stufe; bei Raten nur die zur heute fehlenden */
const zurueckgenommen = (r: Ueberfaellige, level: DunningLevel, mahnungen: readonly Dunning[]) =>
  mahnungen.filter((m) => m.invoiceId === r.id && m.withdrawnAt && m.level === level && (!r.raten || m.date > r.dueDate));

export function mahnhinweise(
  r: Ueberfaellige,
  { empfaenger, gesendetAn, kundenart, kontaktId }: RechnungImLauf,
  { level, schritt }: Anstehend,
  mahnungen: readonly Dunning[],
): { hinweise: Mahnhinweis[]; pruefen: boolean } {
  const [ruecknahme] = zurueckgenommen(r, level, mahnungen);
  const fremde = fremdeAdressen(empfaenger, gesendetAn);
  const pruefen: Mahnhinweis[] = [
    ...(ruecknahme
      ? [{ text: `Die ${DUNNING_LEVELS[level].label} vom ${datumDeutsch(ruecknahme.date)} ist zurückgenommen: ${ruecknahme.withdrawnReason}` }]
      : []),
    ...(fremde.length > 0 && gesendetAn
      ? [{ text: `Die Rechnung ging an ${gesendetAn}, die Mahnung ginge an ${joinEmails(fremde)} (${empfaenger.quelle}).`, kontaktId }]
      : []),
  ];
  const kostet = schritt.zinsen || schritt.pauschale || schritt.gebuehr > 0;
  const unklar = kundenart === "ungeklaert" && kostet;
  return {
    hinweise: [
      ...pruefen,
      ...(unklar ? [{ text: "Die Kundenart ist nicht geklärt: Es gelten die Zinsen für Verbraucher, ohne Pauschale von 40 €.", kontaktId }] : []),
    ],
    pruefen: pruefen.length > 0,
  };
}
