import { sepaText, type Cents } from "@haben/core";
import { girocodeSvg } from "@haben/dokumente";
import { today } from "../../today.ts";
import { erledigteSchluessel } from "./erledigt.ts";
import { vorbereiteteZahlungen } from "./liste.ts";
import { steuerzeilen } from "./steuerzeilen.ts";
import { ZahlungError } from "./zahlung-error.ts";
import type { Zahlungszeile } from "./zeile.ts";

/** GiroCode einer vorbereiteten Überweisung mit denselben Angaben wie in der SEPA-Datei */
export interface Zahlungsgirocode {
  name: string;
  iban: string;
  betrag: Cents;
  zweck: string;
  svg: string;
}

function girocode(z: Zahlungszeile): Zahlungsgirocode | null {
  if (z.problem !== null || z.iban === null) return null;
  // Längen im GiroCode (EPC069-12): Name 70, Verwendungszweck 140 Zeichen
  const name = sepaText(z.empfaenger, 70);
  const zweck = sepaText(z.zweck, 140);
  const svg = girocodeSvg({ name, iban: z.iban, bic: z.bic, amount: z.betrag, text: zweck });
  return svg ? { name, iban: z.iban, betrag: z.betrag, zweck, svg } : null;
}

export async function zahlungGirocode(key: string): Promise<Zahlungsgirocode> {
  const zeile = (await vorbereiteteZahlungen()).find((z) => z.key === key);
  if (!zeile) throw new ZahlungError("Diese Überweisung ist nicht mehr offen. Lade die Seite neu.");
  const code = girocode(zeile);
  if (!code) throw new ZahlungError(zeile.problem ?? "Aus diesen Angaben lässt sich kein GiroCode erzeugen.");
  return code;
}

/** Offene Voranmeldungen, die überwiesen werden, mit GiroCode und spätestem Ausführungstag, je Anmeldung */
export async function voranmeldungenUeberweisen(vatReturnIds: readonly string[], now = new Date()) {
  const alle = vatReturnIds.length > 0 ? await steuerzeilen(today(now)) : [];
  const erledigt = await erledigteSchluessel(alle.map((z) => z.key));
  const zeilen = alle.filter((z) => !erledigt.has(z.key));
  return vatReturnIds.flatMap((vatReturnId) => {
    const z = zeilen.find((zeile) => zeile.key === `steuer:ust:${vatReturnId}`);
    return z ? [{ vatReturnId, betrag: z.betrag, ausfuehrung: z.ausfuehrung!, code: girocode(z) }] : [];
  });
}

export type VoranmeldungUeberweisen = Awaited<ReturnType<typeof voranmeldungenUeberweisen>>[number];
