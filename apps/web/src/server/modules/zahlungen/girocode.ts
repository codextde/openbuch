import { addDays, formatEuro, sepaText, type Cents } from "@haben/core";
import { girocodeSvg } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { today } from "../../today.ts";
import { type BelegGirocode, belegGirocodeFuer } from "../bank/index.ts";
import { erledigteSchluessel } from "./erledigt.ts";
import { mitWarnungen, vorbereiteteZahlungen } from "./liste.ts";
import { auftragLaeuftText, beauftragterBetrag, ueberweisungenJeBeleg, unterwegs } from "./posten.ts";
import { schonBezahlt } from "./schon-bezahlt.ts";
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
  /** Warum die Zahlung schon unterwegs oder bezahlt sein kann */
  warnung: string | null;
}

function girocode(z: Zahlungszeile): Zahlungsgirocode | null {
  if (z.problem !== null || z.iban === null) return null;
  // Längen im GiroCode (EPC069-12): Name 70, Verwendungszweck 140 Zeichen
  const name = sepaText(z.empfaenger, 70);
  const zweck = sepaText(z.zweck || (z.beleg?.standardzweck ?? ""), 140);
  const svg = girocodeSvg({ name, iban: z.iban, bic: z.bic, amount: z.betrag, text: zweck });
  return svg ? { name, iban: z.iban, betrag: z.betrag, zweck, svg, warnung: z.rueckfragen.join(". ") || null } : null;
}

export async function zahlungGirocode(key: string): Promise<Zahlungsgirocode> {
  const zeile = (await vorbereiteteZahlungen()).find((z) => z.key === key);
  if (!zeile) throw new ZahlungError("Diese Überweisung ist nicht mehr offen. Lade die Seite neu.");
  const code = girocode(zeile);
  if (!code) throw new ZahlungError(zeile.problem ?? "Aus diesen Angaben lässt sich kein GiroCode erzeugen.");
  return code;
}

/** Was dafür spricht, dass der Beleg schon bezahlt ist, wie in der Liste */
async function spurenZum(documentId: string, iban: string, offen: Cents, erzeugt: Cents, datum: string): Promise<string[]> {
  const d = schema.documents;
  const [beleg] = await db.select({ nummer: d.invoiceNumber, vom: d.documentDate }).from(d).where(eq(d.id, documentId));
  const key = `beleg:${documentId}`;
  const zeile = { key, art: "beleg" as const, iban, betrag: offen, zweck: "", seit: beleg?.vom ?? addDays(datum, -90) };
  const spuren = await schonBezahlt([{ ...zeile, beleg: { documentId, nummer: beleg?.nummer ?? "", offen, unterwegs: erzeugt } }], new Date());
  return (spuren.get(key) ?? []).map((s) => s.text);
}

/** GiroCode am Beleg: keiner, solange ein Auftrag an die Bank läuft; eine Datei, von der nur die Person weiß, steht als Hinweis da */
export async function belegGirocodeZuZahlen(rolle: string, documentId: string, datum: string): Promise<BelegGirocode | null> {
  const code = await belegGirocodeFuer(rolle, documentId, datum);
  if (!code?.iban) return code;
  const posten = (await ueberweisungenJeBeleg([{ id: documentId, iban: code.iban }])).get(documentId) ?? [];
  const beauftragt = beauftragterBetrag(posten);
  if (beauftragt > 0) return { ...code, problem: auftragLaeuftText(beauftragt), varianten: [] };
  const erzeugt = unterwegs(posten);
  const hinweis =
    erzeugt > 0 ? `In einer SEPA-Datei sind schon ${formatEuro(erzeugt)} dazu unterwegs. Hast du sie hochgeladen, bezahle nicht noch einmal` : null;
  const spuren = await spurenZum(documentId, code.iban, code.aufstellung?.rest ?? code.open, erzeugt, datum);
  return { ...code, warning: [hinweis, ...spuren, code.warning].filter(Boolean).join(". ") || null };
}

/** Offene Voranmeldungen, die überwiesen werden, mit GiroCode und spätestem Ausführungstag, je Anmeldung */
export async function voranmeldungenUeberweisen(vatReturnIds: readonly string[], now = new Date()) {
  const alle = vatReturnIds.length > 0 ? await steuerzeilen(today(now)) : [];
  const erledigt = await erledigteSchluessel(alle.map((z) => z.key));
  const zeilen = await mitWarnungen(
    alle.filter((z) => !erledigt.has(z.key)),
    now,
  );
  return vatReturnIds.flatMap((vatReturnId) => {
    const z = zeilen.find((zeile) => zeile.key === `steuer:ust:${vatReturnId}`);
    return z ? [{ vatReturnId, betrag: z.betrag, ausfuehrung: z.ausfuehrung!, code: girocode(z) }] : [];
  });
}

export type VoranmeldungUeberweisen = Awaited<ReturnType<typeof voranmeldungenUeberweisen>>[number];
