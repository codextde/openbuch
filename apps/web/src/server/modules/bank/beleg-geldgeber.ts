import {
  belegUeberKontoPosting,
  type Cents,
  darlehenKonto,
  darlehenTiefstand,
  formatEuro,
  type Kontenrahmen,
  postenKonto,
  type PostingLine,
} from "@haben/core";
import { eq } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { darlehenAuszahlungen } from "../../db/openbuch/posten.ts";
import { ladePosten, postenBewegung, postenText } from "../posten/index.ts";
import { BankError } from "./bank-error.ts";
import { darlehenBewegungen, restschuld } from "./darlehen-bestand.ts";

/* Wer einen Beleg statt Bank, Kasse oder Privat bezahlt hat: ein sonstiger Posten oder ein Darlehen, dessen Geld gleich an den Lieferanten ging */

export type Geldgeber = { postenId: string } | { loanId: string };

/** Sperrt den Geldgeber und liefert Text und Buchung */
export async function sperreGeldgeber(
  tx: Tx,
  geldgeber: Geldgeber,
  kontenrahmen: Kontenrahmen,
  { date, amount }: { date: string; amount: Cents },
): Promise<{ text: string; lines: PostingLine[] }> {
  if ("postenId" in geldgeber) {
    const posten = await ladePosten(tx, geldgeber.postenId);
    return { text: postenText(posten), lines: belegUeberKontoPosting(postenKonto(posten, kontenrahmen), amount, kontenrahmen) };
  }
  const [loan] = await tx.select().from(schema.loans).where(eq(schema.loans.id, geldgeber.loanId)).for("update");
  if (!loan) throw new BankError("Darlehen nicht gefunden.");
  if (loan.openingDate && date <= loan.openingDate) throw new BankError("Die Restschuld beim Anlegen des Darlehens enthält diese Auszahlung schon.");
  const konto = darlehenKonto({ geber: loan.lender, laufzeit: loan.term }, kontenrahmen);
  return { text: loan.name, lines: belegUeberKontoPosting(konto, amount, kontenrahmen) };
}

export async function vermerkeGeldgeber(tx: Tx, geldgeber: Geldgeber, belegzahlungId: string): Promise<void> {
  if ("postenId" in geldgeber) await postenBewegung(tx, geldgeber, { belegzahlungId });
  else await tx.insert(darlehenAuszahlungen).values({ belegzahlungId, loanId: geldgeber.loanId });
}

/** Ohne die direkte Auszahlung dürfen die Tilgungen des Darlehens den Bestand an keinem Tag übersteigen */
export async function direktauszahlungAufhebbar(tx: Tx, belegzahlungId: string, datum: string, betrag: Cents): Promise<void> {
  const d = darlehenAuszahlungen;
  const [zeile] = await tx
    .select({ loan: schema.loans })
    .from(d)
    .innerJoin(schema.loans, eq(schema.loans.id, d.loanId))
    .where(eq(d.belegzahlungId, belegzahlungId));
  if (!zeile) return;
  const bewegungen = (await darlehenBewegungen([zeile.loan.id], tx, "zahlung")).get(zeile.loan.id)!;
  const { bestand } = darlehenTiefstand(restschuld(zeile.loan), bewegungen, datum);
  if (bestand < betrag) throw new BankError(`Vom Darlehen sind schon ${formatEuro(betrag - bestand)} davon getilgt. Hebe zuerst die Tilgung auf.`);
}
