import { type FintsAnmeldung, type FintsTanAnfrage, type FintsZahlungssitzung, zahlungAnmelden, zahlungAnmeldenWeiter } from "@haben/import";
import { einzelnerBankabruf, fintsImDialog, fintsPinFragen, fintsVorgangMerken, pinAbgelehnt, type Zahlungszugang } from "../bank/index.ts";
import { errorCause, logFailure } from "../mail/index.ts";
import type { Abgleichsergebnis, Zahlungsschritt } from "./zahlungsschritt.ts";

/* Dialog mit der Bank für Zahlungsaufträge und Daueraufträge: PIN, Anmeldung und TAN. Der Auftrag selbst: auftrag-senden.ts */

export interface Dialoglauf {
  actor: string;
  zugang: Zahlungszugang;
}

/** Nichts ging hinaus: Der Auftrag bleibt vorbereitet und lässt sich noch einmal senden */
export const nichtGesendet = (meldung: string): Extract<Zahlungsschritt, { art: "fertig" }> => ({
  art: "fertig",
  stand: "vorbereitet",
  meldung: `${meldung} Gesendet ist nichts.`,
  abgleich: null,
});

type Bereit<T> = (sitzung: FintsZahlungssitzung) => Promise<T | Zahlungsschritt>;

/** Meldet sich an und macht mit `dann` weiter; fragt vorher die PIN ab, wenn sie nicht gespeichert ist */
export async function dialogBeginnen<T>(l: Dialoglauf, dann: Bereit<T>): Promise<T | Zahlungsschritt> {
  const { actor, zugang } = l;
  const anmelden = async (pin: string | null) => {
    const anmeldung = await versuchen(() => zahlungAnmelden(zugang.client(pin)));
    return typeof anmeldung === "string" ? nichtGesendet(anmeldung) : nachAnmeldung(l, anmeldung, dann);
  };
  const { verbindungId, login, bankName: bank, host } = zugang;
  if (zugang.pinNoetig) return fintsPinFragen(actor, verbindungId, { login, bank, host }, anmelden, true);
  return einzelnerBankabruf(verbindungId, () => fintsImDialog(() => anmelden(null)));
}

/** Bei der Anmeldung geht kein Auftrag hinaus, ein Netzfehler ist hier harmlos; den Grund nennt nur das Server-Log */
const versuchen = (anmelden: () => Promise<FintsAnmeldung>): Promise<FintsAnmeldung | string> =>
  anmelden().catch((error: unknown) => {
    logFailure("Anmeldung bei der Bank", errorCause(error));
    return "Keine Verbindung zur Bank. Versuche es später noch einmal.";
  });

/** 9910 und 9930 bis 9942: PIN falsch oder Zugang gesperrt */
const PIN_FALSCH = new Set([9910, 9930, 9931, 9942]);

async function nachAnmeldung<T>(l: Dialoglauf, a: FintsAnmeldung, dann: Bereit<T>): Promise<T | Zahlungsschritt> {
  if (a.art === "abgelehnt") {
    if (!l.zugang.pinNoetig && a.codes.some((c) => PIN_FALSCH.has(c))) await pinAbgelehnt(l.actor, l.zugang.verbindungId, a.meldung);
    return nichtGesendet(a.meldung);
  }
  if (a.art === "bereit") return dann(a.sitzung);
  return tanSchritt(l, a.anfrage, null, null, async (tan) => {
    const weiter = await versuchen(() => zahlungAnmeldenWeiter(a.sitzung, tan));
    return typeof weiter === "string" ? nichtGesendet(weiter) : nachAnmeldung(l, weiter, dann);
  });
}

/** TAN eintippen oder in der App freigeben; ohne TAN fragt OpenBuch noch einmal, statt die Bank zu fragen */
export function tanSchritt(
  l: Dialoglauf,
  anfrage: FintsTanAnfrage,
  abgleich: Abgleichsergebnis | null,
  hinweis: string | null,
  weiter: (tan: string | undefined) => Promise<unknown>,
): Extract<Zahlungsschritt, { art: "tan" }> {
  const antworten = async ({ tan }: { tan?: string }) => {
    const eingabe = tan?.trim();
    if (!anfrage.entkoppelt && !eingabe) return tanSchritt(l, anfrage, abgleich, "Bitte die TAN eingeben.", weiter);
    return weiter(anfrage.entkoppelt ? undefined : eingabe);
  };
  const vorgang = fintsVorgangMerken(l.actor, "tan", antworten, undefined, l.zugang.verbindungId, true);
  return { art: "tan", vorgang, text: anfrage.text, entkoppelt: anfrage.entkoppelt, bild: anfrage.bild ?? null, hinweis, abgleich };
}
