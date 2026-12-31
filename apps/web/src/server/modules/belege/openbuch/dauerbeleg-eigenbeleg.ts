import { type Cents, dauerbelegSummen, recurrenceLabel } from "@haben/core";
import { blattPdf } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import { formatDate } from "../../../../lib/format.ts";
import { withActor } from "../../../db/actor.ts";
import { schema } from "../../../db/index.ts";
import { loadFile } from "../../../storage.ts";
import { today } from "../../../today.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import {
  createDauerbeleg,
  type Dauerbeleg,
  DauerbelegError,
  type DauerbelegFile,
  type DauerbelegInput,
  dauerbelegInputSchema,
  lockVorlage,
  storeContract,
} from "../dauerbelege.ts";
import { getDocument } from "../documents.ts";
import { merkeEigenbeleg, pruefeEigenbelegVorlage } from "./eigenbeleg-steuer.ts";
import { setzeGleichBuchen } from "./gleich-buchen.ts";

/*
 * Dauerbeleg ohne hochgeladene Datei: als Entwurf, mit der Datei eines Belegs oder, wenn es kein Dokument gibt, mit einem
 * Eigenbeleg. Er hält fest, was gebucht wird, damit keine Buchung ohne Beleg bleibt (GoBD, Rz. 61).
 */

const euro = (cents: Cents) => `${(cents / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

type Angaben = Pick<Dauerbeleg, "name" | "supplierName" | "amounts" | "recurrence" | "nextDate" | "taxShown" | "kleinbetrag">;

async function eigenbeleg(v: Angaben, wer: string): Promise<DauerbelegFile> {
  const bytes = await blattPdf({
    titel: "Eigenbeleg über eine wiederkehrende Ausgabe",
    firma: await loadCompany(),
    einleitung: "Für diese Ausgabe gibt es keinen Vertrag und keine Dauerrechnung.",
    angaben: [
      { name: "Bezeichnung", wert: v.name },
      { name: "Empfänger", wert: v.supplierName },
      { name: "Betrag je Termin", wert: euro(dauerbelegSummen(v.amounts).gross) },
      { name: "Intervall", wert: recurrenceLabel(v.recurrence) },
      { name: "Erster Termin", wert: formatDate(v.nextDate) },
      { name: "Erfasst von", wert: wer },
    ],
    unterschrift: ["Ort, Datum", "Unterschrift"],
    stand: today(),
  });
  return { bytes, filename: `Eigenbeleg Dauerbeleg ${v.name.replace(/[^\p{L}\p{N} .-]+/gu, " ").slice(0, 80)}.pdf` };
}

export type DokumentHerkunft = { art: "spaeter" } | { art: "eigenbeleg" } | { art: "beleg"; belegId: string };

async function dateiZu(actor: string, herkunft: DokumentHerkunft, input: DauerbelegInput, wer: string): Promise<DauerbelegFile | null> {
  if (herkunft.art === "spaeter") return null;
  if (herkunft.art === "eigenbeleg") {
    const datei = await eigenbeleg(dauerbelegInputSchema.parse(input) as Angaben, wer);
    await withActor(actor, (tx) => merkeEigenbeleg(tx, datei.bytes));
    return datei;
  }
  const beleg = (await getDocument(herkunft.belegId))?.document;
  if (!beleg) throw new DauerbelegError("Den Beleg gibt es nicht mehr.");
  return { bytes: await loadFile(beleg.sha256), filename: beleg.filename };
}

/** Legt einen Dauerbeleg ohne Upload an; ohne Dokument bleibt er ein Entwurf */
export async function dauerbelegOhneUpload(
  actor: string,
  wer: string,
  input: DauerbelegInput,
  { herkunft, gleichBuchen }: { herkunft: DokumentHerkunft; gleichBuchen: boolean },
): Promise<string> {
  const { id } = await createDauerbeleg(actor, input, await dateiZu(actor, herkunft, input, wer));
  if (gleichBuchen) await setzeGleichBuchen(actor, id, true);
  return id;
}

/** Eigenbeleg zu einem Entwurf, dem das Dokument fehlt; danach lässt er sich starten */
export async function eigenbelegErgaenzen(actor: string, wer: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const vorlage = await lockVorlage(tx, id);
    if (vorlage.sha256) throw new DauerbelegError("Der Dauerbeleg hat schon ein Dokument.");
    const eigener = await eigenbeleg(vorlage, wer);
    // Die Datei vor dem ersten Eintrag im Audit-Log (lockFilesFirst)
    const datei = await storeContract(tx, eigener);
    await merkeEigenbeleg(tx, eigener.bytes);
    await pruefeEigenbelegVorlage(tx, datei.sha256, vorlage);
    await tx
      .update(schema.recurringDocuments)
      .set({ ...datei, fileAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.recurringDocuments.id, id));
  });
}
