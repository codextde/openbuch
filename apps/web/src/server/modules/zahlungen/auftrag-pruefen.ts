import { compactIban } from "@haben/core";
import { eq } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { ueberweisungPosten as p } from "../../db/openbuch/zahlungen.ts";
import { assertZieleGelten } from "../bank/index.ts";
import type { Zahlungsauftrag } from "./auftrag-stand.ts";
import { planen } from "./plan.ts";
import { nurEineErzeugung } from "./posten.ts";
import { gesperrteIbans, sperrText } from "./sperrliste.ts";
import { ZahlungError } from "./zahlung-error.ts";
import type { Auftragsposition } from "./zeile.ts";

/*
 * Zwischen Anlegen und Senden können Tage liegen, bis eine zweite Person freigibt oder die Bank wieder erreichbar ist. In der
 * Transaktion, die „gesendet“ festhält, plant OpenBuch deshalb noch einmal, mit derselben Liste wie beim Anlegen: Was dort nicht
 * mehr steht, anders lautet oder eine neue Rückfrage hat, geht nicht hinaus. Geändert wird am Auftrag nichts: Er lässt sich nur
 * verwerfen und neu anlegen.
 */

type Posten = typeof p.$inferSelect & { skonto: number };

const schluessel = ({ art, documentId, payslipId, steuer, ueberweisungId }: Posten): string =>
  `${art}:${{ beleg: documentId, lohn: payslipId, steuer, frei: ueberweisungId, eigen: ueberweisungId }[art]}`;

const position = (x: Posten): Auftragsposition => ({ ...x, key: schluessel(x), betrag: x.betrag + x.skonto });

/** Ein Dauerauftrag steht in keiner Liste; hier zählt nur, dass seine IBAN nicht inzwischen gesperrt ist */
async function dauerauftragPruefen(tx: Tx, { empfaenger, iban }: { empfaenger: string; iban: string }): Promise<void> {
  const grund = (await gesperrteIbans([iban], tx)).get(compactIban(iban));
  if (grund !== undefined) throw new ZahlungError(`${empfaenger}: ${sperrText(grund)}.`);
}

/** Wirft, wenn etwas aus dem Auftrag nicht mehr hinausgehen darf; `ausfuehrung` ist der Tag, an dem die Bank ihn jetzt ausführt */
export async function auftragPruefen(tx: Tx, auftrag: Zahlungsauftrag, ausfuehrung: string, now: Date): Promise<void> {
  await nurEineErzeugung(tx);
  const { transferId, dauerauftrag, art, bankAccountId } = auftrag;
  if (dauerauftrag) return art === "dauerauftrag" ? dauerauftragPruefen(tx, dauerauftrag) : undefined;
  const items = schema.sepaTransferItems;
  const rows = await tx
    .select({ posten: p, skonto: items.skonto })
    .from(p)
    .leftJoin(items, eq(items.endToEndId, p.endToEndId))
    .where(eq(p.transferId, transferId!));
  const posten = rows.map(({ posten, skonto }) => ({ ...posten, skonto: skonto ?? 0 }));
  const belege = posten.filter((x) => x.documentId !== null);
  if (belege.length > 0)
    await assertZieleGelten(
      tx,
      belege.map((x) => ({
        documentId: x.documentId!,
        supplierName: x.empfaenger,
        skonto: x.skonto,
        transaction: { endToEndId: x.endToEndId, amount: x.betrag, creditor: { name: x.empfaenger, iban: x.iban }, remittance: x.zweck },
      })),
    );
  const auswahl = {
    bankAccountId,
    executionDate: ausfuehrung,
    terminJeZahlung: false,
    trotzdem: false,
    items: posten.map((x) => ({ key: schluessel(x), skonto: x.skonto > 0, iban: x.iban, betrag: x.betrag })),
  };
  await planen(auswahl, now, { transferId: transferId!, posten: posten.map(position) });
}
