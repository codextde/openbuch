import { runReadOnly } from "../../db/actor.ts";
import { reportInternalError } from "../../errors.ts";
import { type Firma, inFirma, pfadZu } from "../../firmen/kontext.ts";
import { firmenListe } from "../../firmen/zugang.ts";
import type { Rolle } from "../../../lib/rollen.ts";
import { rechteDerSitzung } from "../../rechte/sitzung.ts";
import { mitSicht, type Sicht, sichtVon } from "../../rechte/sicht.ts";
import { today } from "../../today.ts";
import { openPositions } from "../auswertungen/index.ts";
import { countDocuments } from "../belege/index.ts";
import { listFristen } from "../finanzamt/index.ts";
import { kontostaende } from "../liquiditaet/index.ts";

/*
 * Startseite „Alle Firmen“: je Firma, was offen ist, mit den Rechten, die die Person dort hat. Jede Firma liest nur aus ihrer
 * Datenbank; hier kommen allein die Summen zusammen, und keine wird über Firmen hinweg addiert.
 */

export interface FirmenZahlen {
  /** Überfällige Beträge in Cent; null ohne Recht darauf */
  forderungenUeberfaellig: number | null;
  verbindlichkeitenUeberfaellig: number | null;
  /** Neue Belege und Bankumsätze ohne Zuordnung */
  belegeNeu: number | null;
  umsaetzeOffen: number | null;
  /** Kontostände wie in der Liquiditätsvorschau, ohne private Konten; ein Stand null ist unbekannt */
  konten: { id: string; name: string; stand: number | null; datum: string | null }[] | null;
  /** Die nächsten offenen Fristen, überfällige zuerst */
  fristen: { titel: string; datum: string; ueberfaellig: boolean; pfad: string }[] | null;
}

export interface FirmaImUeberblick {
  nr: number;
  name: string;
  farbe: string | null;
  /** null, wenn die Datenbank der Firma gerade nicht antwortet */
  rolle: Rolle | null;
  /** Adresse ohne Schrägstrich am Ende */
  url: string;
  /** null, wenn sich die Zahlen gerade nicht lesen ließen */
  zahlen: FirmenZahlen | null;
}

const FRISTEN = 3;

async function zahlenLesen(sicht: Sicht): Promise<FirmenZahlen> {
  const heute = today();
  const nurMit = async <T>(darf: boolean, lesen: () => Promise<T>): Promise<T | null> => (darf ? lesen() : null);
  const [posten, belegeNeu, konten, fristen] = await Promise.all([
    nurMit(sicht("buchhaltung") || sicht("verkauf") || sicht("belege"), () => openPositions(heute)),
    nurMit(sicht("belege"), () => countDocuments({ status: "neu" })),
    nurMit(sicht("bank"), async () => (await kontostaende(heute)).konten),
    nurMit(sicht("steuern"), () => listFristen(heute)),
  ]);
  return {
    forderungenUeberfaellig: posten && (sicht("buchhaltung") || sicht("verkauf")) ? posten.receivablesOverdue : null,
    verbindlichkeitenUeberfaellig: posten && (sicht("buchhaltung") || sicht("belege")) ? posten.payablesOverdue : null,
    belegeNeu,
    umsaetzeOffen: konten?.reduce((summe, konto) => summe + konto.offeneUmsaetze, 0) ?? null,
    konten: konten?.map(({ id, name, stand, datum }) => ({ id, name, stand, datum })) ?? null,
    fristen:
      fristen
        ?.filter(({ status }) => status === "offen")
        .slice(0, FRISTEN)
        .map(({ titel, datum, link }) => ({ titel, datum, ueberfaellig: datum < heute, pfad: link })) ?? null,
  };
}

async function eineFirma({ role, ...firma }: Firma & { role: Rolle | null }, userId: string): Promise<FirmaImUeberblick> {
  const kopf = { nr: firma.nr, name: firma.name, farbe: firma.farbe, rolle: role, url: pfadZu(firma) };
  if (!role) return { ...kopf, zahlen: null };
  try {
    const zahlen = await inFirma(firma, async () => {
      const sicht = sichtVon({ role, ...(await rechteDerSitzung(userId, role, true)) });
      return mitSicht(sicht, () => runReadOnly(() => zahlenLesen(sicht)));
    });
    return { ...kopf, zahlen };
  } catch (error) {
    // Eine Firma mit einer Störung verdeckt die übrigen nicht
    reportInternalError(`Alle Firmen, Firma ${firma.nr}`, error);
    return { ...kopf, zahlen: null };
  }
}

export async function firmenUeberblick(userId: string): Promise<FirmaImUeberblick[]> {
  return Promise.all((await firmenListe(userId)).map((firma) => eineFirma(firma, userId)));
}
