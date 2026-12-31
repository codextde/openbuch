import { DIREKT_AUSGABE_KATEGORIEN, type ExpenseCategory, formatEuro, inCents } from "@haben/core";
import { buildEigenbelegPdf } from "@haben/dokumente";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { deleteDocument } from "./ablegen.ts";
import type { DocumentInput } from "./beleg-schema.ts";
import { DocumentError } from "./document-error.ts";
import { bookDocument, uploadDocument } from "./documents.ts";
import { merkeEigenbeleg } from "./openbuch/eigenbeleg-steuer.ts";

/*
 * Ausgabe bar aus der Kasse, zu der es keinen Beleg gibt, auch auf mehrere Kategorien verteilt. OpenBuch schreibt dazu
 * einen Eigenbeleg (GoBD, BMF vom 28.11.2019, Rz. 61) und bucht ihn „bar aus der Kasse“: eine Nummer im Kassenbuch, der
 * Nachweis liegt gleich dabei. Vorsteuer gibt es daraus nicht (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 2 UStG).
 */

const text = (max: number, fehlt: string) => z.string().trim().min(1, fehlt).max(max);

export const kassenausgabeSchema = z.object({
  date: z.iso.date(),
  empfaenger: text(200, "Gib an, wer das Geld bekommen hat."),
  grund: text(500, "Gib an, warum es keinen Beleg gibt."),
  zeilen: z
    .array(
      z.object({
        kategorie: z.enum(DIREKT_AUSGABE_KATEGORIEN as [ExpenseCategory, ...ExpenseCategory[]], "Wähle eine Kategorie."),
        wofuer: text(200, "Gib an, wofür das Geld war."),
        betrag: inCents(z.number().int().min(1, "Betrag fehlt").max(100_000_000)),
        ownAccountId: z.uuid().nullable().default(null),
        kost1Id: z.uuid().nullish(),
        kost2Id: z.uuid().nullish(),
      }),
    )
    .min(1)
    .max(20),
});

export async function bucheKassenausgabe(
  user: { id: string; name: string },
  input: z.input<typeof kassenausgabeSchema>,
  today: string,
): Promise<{ id: string; betrag: number }> {
  const { date, empfaenger, grund, zeilen } = kassenausgabeSchema.parse(input);
  if (date > today) throw new DocumentError("Das Datum liegt in der Zukunft.");
  const betrag = zeilen.reduce((s, z) => s + z.betrag, 0);
  const wofuer = zeilen.length === 1 ? zeilen[0]!.wofuer : zeilen.map((z) => `${z.wofuer} ${formatEuro(z.betrag)}`).join(", ");
  const bytes = await buildEigenbelegPdf({
    firma: await loadCompany(),
    datum: date,
    betrag,
    empfaenger,
    wofuer,
    grund,
    zahlung: "Bar aus der Kasse",
    erstelltAm: new Date(),
    erstelltVon: user.name,
  });
  const fields: DocumentInput = {
    supplierName: empfaenger,
    supplierUstId: "",
    supplierContactId: null,
    invoiceNumber: "",
    documentDate: date,
    dueDate: null,
    payment: "kasse",
    note: `Eigenbeleg über ${formatEuro(betrag)}: ${grund}`,
    amounts: [],
    positions: zeilen.map((z) => ({
      category: z.kategorie,
      ownAccountId: z.ownAccountId,
      kost1Id: z.kost1Id ?? null,
      kost2Id: z.kost2Id ?? null,
      taxRate: 0,
      net: z.betrag,
      description: z.wofuer,
    })),
  };
  await withActor(user.id, (tx) => merkeEigenbeleg(tx, bytes));
  const { id } = await uploadDocument(user.id, { bytes, filename: `Eigenbeleg-Kasse-${date}.pdf` }, { fields });
  try {
    await bookDocument(user.id, id);
  } catch (error) {
    // Reicht der Bestand nicht oder ist der Zeitraum zu, bleibt kein halber Beleg liegen
    await deleteDocument(user.id, id);
    throw error;
  }
  return { id, betrag };
}
