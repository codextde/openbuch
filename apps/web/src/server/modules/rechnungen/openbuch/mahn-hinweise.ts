import { bauabzugBetrag, datumDeutsch, DUNNING_LEVELS, type DunningLevel, joinEmails, splitEmails } from "@haben/core";
import { formatDate } from "../../../../lib/format.ts";
import type { Dunning } from "../dunning.ts";
import type { empfaengerAus } from "../mail-empfaenger.ts";
import type { undeliveredMails } from "../undelivered-mail.ts";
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

type Unzustellbar = Awaited<ReturnType<typeof undeliveredMails>>[number];

/** Ohne Zugang kein Verzug (§ 286 BGB), und die nächste Mahnung ginge an dieselbe Adresse */
const nichtZugestellt = ({ mail, recipients, reportedAt }: Unzustellbar, kontaktId: string): Mahnhinweis => ({
  text: `${mail === "mahnung" ? "Eine Mahnung" : "Die Rechnung"} kam laut Zustellbericht vom ${formatDate(reportedAt)} nicht an: ${recipients.join(", ")}.`,
  kontaktId,
});

/**
 * Fehlen nach einer Zahlung genau 15 %, hat der Kunde vielleicht Bauabzugsteuer einbehalten: Dann schuldet er nichts mehr. Mit
 * Sicherheitseinbehalt behält er sie je Teil ein; ohne Umsatzsteuer auf der Rechnung zählt bei § 13b seine eigene mit.
 */
function vielleichtBauabzug({ gross, tax, paid, raten, faellig }: Ueberfaellige): boolean {
  const teile = [gross, ...(raten?.einbehalt ? raten.stand.map((teil) => teil.amount) : [])];
  return paid > 0 && teile.some((teil) => [false, tax === 0].some((schuldetKunde) => bauabzugBetrag(teil, schuldetKunde) === faellig.betrag));
}

const BAUABZUG = {
  text: "Es fehlen genau 15 %. So viel behält ein Kunde bei Bauleistungen als Bauabzugsteuer ein (§ 48 EStG). Trag sie dann unter „Zahlung erfassen“ an der Rechnung ein, statt zu mahnen.",
};

const WIE_VERBRAUCHER = "Es gelten die Zinsen für Verbraucher, ohne Pauschale von 40 €.";
const OHNE_USTID = "Auf der Rechnung steht keine USt-IdNr. des Empfängers:";

export function mahnhinweise(
  r: Ueberfaellige,
  { empfaenger, empfaengerName, gesendetAn, kundenart, kontaktId }: RechnungImLauf,
  { level, schritt }: Anstehend,
  mahnungen: readonly Dunning[],
  unzustellbar: readonly Unzustellbar[],
): { hinweise: Mahnhinweis[]; pruefen: boolean } {
  const [ruecknahme] = zurueckgenommen(r, level, mahnungen);
  const fremde = fremdeAdressen(empfaenger, gesendetAn);
  const pruefen: Mahnhinweis[] = [
    ...unzustellbar.filter((m) => m.id === r.id && m.mail !== "ratenzahlung").map((m) => nichtZugestellt(m, kontaktId)),
    ...(ruecknahme
      ? [{ text: `Die ${DUNNING_LEVELS[level].label} vom ${datumDeutsch(ruecknahme.date)} ist zurückgenommen: ${ruecknahme.withdrawnReason}` }]
      : []),
    ...(fremde.length > 0 && gesendetAn
      ? [{ text: `Die Rechnung ging an ${gesendetAn}, die Mahnung ginge an ${joinEmails(fremde)}, ${empfaenger.quelle}.`, kontaktId }]
      : []),
    ...(kundenart !== "privatperson" && vielleichtBauabzug(r) ? [BAUABZUG] : []),
  ];
  const kostet = schritt.zinsen || schritt.pauschale || schritt.gebuehr > 0;
  const unklar = kundenart === "ungeklaert" && kostet;
  return {
    hinweise: [
      ...pruefen,
      ...(unklar
        ? [empfaengerName === null ? { text: `Die Kundenart ist nicht geklärt: ${WIE_VERBRAUCHER}`, kontaktId } : { text: `${OHNE_USTID} ${WIE_VERBRAUCHER}` }]
        : []),
    ],
    pruefen: pruefen.length > 0,
  };
}
