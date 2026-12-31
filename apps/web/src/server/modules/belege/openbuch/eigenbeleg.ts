import { type Cents, EXPENSE_CATEGORY_KEYS, inCents, ownerLabels, PRIVATENTNAHME, type Rechtsform } from "@haben/core";
import { blattPdf } from "@haben/dokumente";
import { z } from "zod";
import { formatDate } from "../../../../lib/format.ts";
import { ladestrom, ladestromText } from "../../../../openbuch/belege/ladestrom.ts";
import { withActor } from "../../../db/actor.ts";
import { UserError } from "../../../errors.ts";
import { today } from "../../../today.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { DocumentError } from "../document-error.ts";
import { bookDocument, uploadDocument } from "../documents.ts";
import { merkeEigenbeleg } from "./eigenbeleg-steuer.ts";

/*
 * Ausgabe ohne Rechnung oder Quittung. „Keine Buchung ohne Beleg“ (GoBD, Rz. 61) bleibt: OpenBuch schreibt aus den Angaben
 * einen Eigenbeleg als PDF und legt ihn als Datei des Belegs ab. Ohne Rechnung gibt es keinen Vorsteuerabzug (§ 15 Abs. 1
 * Satz 1 Nr. 1 UStG); die Position trägt deshalb 0 %, und beim Buchen bleibt es dabei (eigenbeleg-steuer.ts).
 */

const text = (feld: string, hoechstens: number) => z.string().trim().min(2, `${feld} fehlt.`).max(hoechstens);

const ladenSchema = z.object({
  fahrzeug: text("Das Fahrzeug", 100),
  von: z.iso.date(),
  bis: z.iso.date(),
  zaehlerAnfang: z.string().trim().max(20),
  zaehlerEnde: z.string().trim().max(20),
  kwh: z.string().trim().max(20),
  centJeKwh: z.string().trim().max(20),
});

export const ohneRechnungSchema = z.object({
  datum: z.iso.date(),
  empfaenger: text("Der Empfänger", 200),
  wofuer: text("Der Zweck", 300),
  /** Warum es keinen fremden Beleg gibt */
  warum: text("Der Grund", 300),
  betrag: inCents(z.number().int().min(1).max(100_000_000)),
  category: z
    .enum(EXPENSE_CATEGORY_KEYS)
    .refine((c) => c !== PRIVATENTNAHME && c !== "anlage" && c !== "einfuhrumsatzsteuer", "Diese Kategorie braucht eine Rechnung."),
  payment: z.enum(["bank", "privat", "kasse"]),
  /** Strom für ein Betriebsauto, zu Hause geladen: Der Betrag folgt aus Menge und Preis */
  laden: ladenSchema.nullable().default(null),
  buchen: z.boolean(),
});
export type EigenbelegInput = z.input<typeof ohneRechnungSchema>;

export interface EigenbelegErgebnis {
  id: string;
  gebucht: boolean;
  /** Warum das Buchen nicht ging; der Beleg ist dann als Entwurf gespeichert */
  grund: string | null;
}

const zahlweg = (payment: "bank" | "privat" | "kasse", rechtsform: Rechtsform) =>
  payment === "bank" ? "Über das Geschäftskonto" : payment === "kasse" ? "Bar aus der Kasse" : ownerLabels(rechtsform).documentPaid;

/** Menge, Preis und Betrag aus den Feldern neu gerechnet: Der Betrag aus dem Browser zählt nicht */
function betragVon(input: z.output<typeof ohneRechnungSchema>): { betrag: Cents; angaben: { name: string; wert: string }[] } {
  if (!input.laden) return { betrag: input.betrag, angaben: [] };
  const { fahrzeug, von, bis } = input.laden;
  if (von > bis) throw new DocumentError("Der Zeitraum endet vor seinem Beginn.");
  const strom = ladestrom(input.laden);
  if (!strom) throw new DocumentError("Trag die geladenen kWh und den Preis je kWh ein.");
  const { zaehler, menge, preis } = ladestromText(input.laden, strom);
  return {
    betrag: strom.betrag,
    angaben: [
      { name: "Fahrzeug", wert: fahrzeug },
      { name: "Zeitraum", wert: `${formatDate(von)} bis ${formatDate(bis)}` },
      ...(zaehler ? [{ name: "Zählerstand", wert: zaehler }] : []),
      { name: "Menge", wert: menge },
      { name: "Preis je kWh", wert: preis },
    ],
  };
}

const euro = (cents: Cents) => `${(cents / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

export async function eigenbelegErfassen(actor: string, wer: string, raw: EigenbelegInput): Promise<EigenbelegErgebnis> {
  const input = ohneRechnungSchema.parse(raw);
  if (input.datum > today()) throw new DocumentError("Das Datum liegt in der Zukunft.");
  const firma = await loadCompany();
  const { betrag, angaben } = betragVon(input);
  const pdf = await blattPdf({
    titel: "Eigenbeleg",
    firma,
    einleitung: "Für diese Ausgabe gibt es keine Rechnung und keine Quittung.",
    angaben: [
      { name: "Datum der Ausgabe", wert: formatDate(input.datum) },
      { name: "Empfänger", wert: input.empfaenger },
      { name: "Wofür", wert: input.wofuer },
      ...angaben,
      { name: "Betrag", wert: euro(betrag) },
      { name: "Bezahlt", wert: zahlweg(input.payment, firma.rechtsform) },
      { name: "Warum kein Beleg", wert: input.warum },
      { name: "Erfasst von", wert: wer },
    ],
    unterschrift: ["Ort, Datum", "Unterschrift"],
    stand: today(),
  });
  await withActor(actor, (tx) => merkeEigenbeleg(tx, pdf));
  const { id, duplicate } = await uploadDocument(
    actor,
    { bytes: pdf, filename: `Eigenbeleg ${input.datum} ${input.empfaenger.replace(/[^\p{L}\p{N} .-]+/gu, " ").slice(0, 60)}.pdf` },
    {
      fields: {
        supplierName: input.empfaenger,
        supplierUstId: "",
        invoiceNumber: "",
        documentDate: input.datum,
        dueDate: null,
        payment: input.payment,
        note: `Eigenbeleg: ${input.warum}`,
        amounts: [{ taxRate: 0, net: betrag, tax: 0 }],
        positions: [{ category: input.category, taxRate: 0, net: betrag, description: input.wofuer.slice(0, 200) }],
      },
    },
  );
  if (duplicate) throw new DocumentError("Denselben Eigenbeleg gibt es heute schon. Ergänze den Zweck, wenn es eine zweite Ausgabe ist.");
  if (!input.buchen) return { id, gebucht: false, grund: null };
  try {
    await bookDocument(actor, id);
    return { id, gebucht: true, grund: null };
  } catch (error) {
    // Der Entwurf bleibt: Was fehlt, etwa der Gesellschafter einer GbR oder Geld in der Kasse, lässt sich dort ergänzen
    if (!(error instanceof UserError)) throw error;
    return { id, gebucht: false, grund: error.message };
  }
}
