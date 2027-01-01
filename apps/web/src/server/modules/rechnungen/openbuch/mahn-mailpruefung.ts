import { type Cents, type DunningLevel, fehlendeWerte, formatEuro, type MailTemplateKind, platzhalterListe, placeholderNames } from "@haben/core";
import { db } from "../../../db/index.ts";
import { graphSizeProblem } from "../../mail/index.ts";
import { withCurrentBuyer } from "../invoice-document.ts";
import { type BelegVersand, belegVersand, mailChoices } from "../mail-vorlagen.ts";
import { dunningValues } from "../mail-werte.ts";
import { gemeinsameNamen } from "./mail-namen.ts";
import type { RechnungImLauf, Ueberfaellige } from "./mahnschritt.ts";
import { vorlagenAnhaenge, vorlagenZuGross } from "./versand-dateien.ts";

/*
 * Was an der E-Mail selbst fehlt, geprüft, bevor die Mahnung entsteht: Ohne Freigabe sieht sie niemand, mit Freigabe nur die Liste.
 */

export const SAMMELMAHNUNG = "Mehrere Mahnungen in einer E-Mail";
const VORLAGE = { 1: "Zahlungserinnerung", 2: "1. Mahnung", 3: "Letzte Mahnung" } as const;

export const fehltText = (namen: readonly string[], vorlage: string = SAMMELMAHNUNG) =>
  `In der E-Mail-Vorlage „${vorlage}“ gibt es für ${platzhalterListe(namen)} bei diesem Kunden keinen Wert. Ändere die Vorlage oder mahne von Hand.`;

interface Pruefling {
  rechnung: Ueberfaellige;
  lauf: RechnungImLauf;
  level: DunningLevel;
  total: Cents;
  frist: string;
}

/** Prüft beliebig viele Mahnungen und lädt Vorlagen und Anhänge dafür nur einmal */
export function mailPruefung() {
  const versaende = new Map<string | null, Promise<BelegVersand>>();
  const versandMit = (profil: string | null) => {
    const versand = versaende.get(profil) ?? belegVersand({ letterheadProfileId: profil });
    versaende.set(profil, versand);
    return versand;
  };
  const groessen = new Map<string, Promise<number>>();
  const groesse = (arten: readonly MailTemplateKind[]) => {
    const key = arten.toSorted().join(" ");
    const bytes = groessen.get(key) ?? vorlagenAnhaenge(arten).then((dateien) => dateien.reduce((summe, d) => summe + d.size, 0));
    groessen.set(key, bytes);
    return bytes;
  };

  async function zuGross({ settings, signatur }: BelegVersand, arten: readonly MailTemplateKind[]): Promise<string | null> {
    const bytes = await groesse(arten);
    const logo = signatur.logo?.data.length ?? 0;
    return vorlagenZuGross(bytes) ?? (bytes > 0 && settings?.transport === "graph" ? graphSizeProblem(bytes + logo, logo > 0) : null);
  }

  async function namen(laeufe: readonly RechnungImLauf[], text: string) {
    // Vor- und Nachname kommen vom Kontakt, wie er heute ist (loadDunning); der Empfänger hinter einem Sammelkontakt bleibt der vom Beleg
    const frisch = placeholderNames(text).some((name) => name === "vorname" || name === "nachname");
    const buyers = laeufe.map(({ kopf, kontaktId }) =>
      frisch && kopf.buyer && !kopf.buyer.empfaenger ? withCurrentBuyer(db, kopf.buyer, kontaktId) : kopf.buyer,
    );
    return gemeinsameNamen(await Promise.all(buyers), "de");
  }

  return {
    async einzeln({ rechnung, lauf, level, total, frist }: Pruefling): Promise<string | null> {
      const versand = await versandMit(lauf.profil);
      const kind = `mahnung-${level}` as const;
      const werte = dunningValues({ level, total, dueDate: frist }, { ...rechnung, ...lauf, ...lauf.kopf }, versand.company.zahlungslink);
      const { aus } = mailChoices(versand, kind, "de", werte, "", rechnung.documentType)[0]!;
      const fehlt = fehlendeWerte(aus, { ...aus.werte, ...(await namen([lauf], `${aus.subject}\n${aus.body}`)) });
      return fehlt.length > 0 ? fehltText(fehlt, VORLAGE[level]) : zuGross(versand, [kind]);
    },

    /** Für Mahnungen, die zusammen in einer E-Mail hinausgehen */
    async gemeinsam(gruppe: readonly Pruefling[]): Promise<string | null> {
      const [{ lauf }] = gruppe as [Pruefling];
      const versand = await versandMit(lauf.profil);
      const werte = { anzahl: String(gruppe.length), rechnungen: "…", betrag: formatEuro(gruppe.reduce((summe, p) => summe + p.total, 0)) };
      const { aus } = mailChoices(versand, "sammelmahnung", "de", werte, "")[0]!;
      const fehlt = fehlendeWerte(aus, {
        ...aus.werte,
        ...(await namen(
          gruppe.map((p) => p.lauf),
          `${aus.subject}\n${aus.body}`,
        )),
      });
      if (fehlt.length > 0) return fehltText(fehlt);
      return zuGross(versand, ["sammelmahnung", ...gruppe.map((p) => `mahnung-${p.level}` as const)]);
    },
  };
}
