import { formatEuro } from "@haben/core";
import { type Befund, blattPdf } from "@haben/dokumente";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { belegAnforderungen } from "../../../db/openbuch/belege.ts";
import { loadFile } from "../../../storage.ts";
import { today } from "../../../today.ts";
import { copyAddress, ladeSignatur, loadMailSettings, mitSignatur, send } from "../../mail/index.ts";
import { getContact, loadCompany } from "../../stammdaten/index.ts";
import { DocumentError } from "../document-error.ts";
import { eRechnungAmBeleg } from "./e-rechnung.ts";

/*
 * Den Lieferanten um eine korrigierte Rechnung bitten: vorbereitete E-Mail mit der Rechnung und einem Prüfbericht, dazu der
 * Vermerk am Beleg. Der Versand selbst steht wie jeder andere im E-Mail-Protokoll.
 */

export const anforderungSchema = z.object({
  to: z.email("Diese E-Mail-Adresse stimmt nicht."),
  subject: z.string().trim().min(1, "Trag einen Betreff ein.").max(300),
  body: z.string().trim().min(1, "Trag den Text der E-Mail ein.").max(5000),
  copyToMe: z.boolean(),
});
export type Anforderung = z.input<typeof anforderungSchema>;

async function lade(id: string) {
  const [doc] = await db.select().from(schema.documents).where(eq(schema.documents.id, id));
  if (!doc) throw new DocumentError("Beleg nicht gefunden.");
  return { doc, eRechnung: await eRechnungAmBeleg(doc) };
}

const deutsch = (iso: string | null) => (iso ? iso.split("-").reverse().join(".") : "");

/** Fehler und Warnungen; Hinweise zu bloßen Formalien gehören nicht in eine Bitte um Korrektur */
const wichtige = (befunde: readonly Befund[]) => befunde.filter((b) => b.stufe !== "hinweis");

function text(doc: typeof schema.documents.$inferSelect, befunde: readonly Befund[], ich: string): string {
  const rechnung = [doc.invoiceNumber && `Rechnung ${doc.invoiceNumber}`, doc.documentDate && `vom ${deutsch(doc.documentDate)}`].filter(Boolean).join(" ");
  const punkte = wichtige(befunde).map((b) => `- ${b.feld}: ${b.text}${b.wert ? ` Angegeben ist: ${b.wert}.` : ""} (${b.regel})`);
  return [
    "Guten Tag,",
    punkte.length > 0
      ? `bei der Prüfung Ihrer ${rechnung || "Rechnung"} ist uns Folgendes aufgefallen:\n\n${punkte.join("\n")}`
      : `bitte korrigieren Sie Ihre ${rechnung || "Rechnung"} in diesem Punkt:`,
    "Bitte schicken Sie uns eine korrigierte Rechnung, die sich auf die ursprüngliche Rechnungsnummer bezieht. Ihre Rechnung hängt an.",
    ["Viele Grüße", ich].filter(Boolean).join("\n"),
  ].join("\n\n");
}

/** Adresse des Lieferanten: aus dem Kontakt, sonst die des Ansprechpartners in der E-Rechnung */
async function empfaenger(doc: typeof schema.documents.$inferSelect, ausRechnung: string | undefined): Promise<string> {
  const kontakt = doc.supplierContactId ? (await getContact(doc.supplierContactId))?.contact : null;
  return kontakt?.email || ausRechnung || "";
}

export async function anforderungEntwurf(id: string, ich: string) {
  const { doc, eRechnung } = await lade(id);
  const settings = await loadMailSettings();
  const ansprechpartner = eRechnung?.ansicht?.verkaeufer
    .find((a) => a.name === "Ansprechpartner")
    ?.wert.split(", ")
    .find((t) => t.includes("@"));
  return {
    configured: settings !== null,
    to: await empfaenger(doc, ansprechpartner),
    subject: `Bitte um Korrektur: Rechnung ${doc.invoiceNumber || doc.filename}`,
    body: text(doc, eRechnung?.befunde ?? [], ich),
    attachments: [doc.filename, ...(eRechnung ? [BERICHT] : [])],
    copyPossible: copyAddress(settings) !== "",
  };
}

const BERICHT = "Pruefbericht.pdf";
const GRUPPE = {
  lesbar: "Format der Datei",
  pflichtangaben: "Pflichtangaben",
  rechnung: "Beträge",
  codes: "Codes und Schreibweisen",
  amtlich: "Amtliche Regeln",
} as const;
const STUFE = { fehler: "Fehler", warnung: "Warnung", hinweis: "Hinweis" } as const;

export async function pruefbericht(id: string): Promise<{ pdf: Uint8Array; filename: string } | null> {
  const { doc, eRechnung } = await lade(id);
  if (!eRechnung) return null;
  const gruppen = (Object.keys(GRUPPE) as (keyof typeof GRUPPE)[]).map((g) => ({ g, punkte: eRechnung.befunde.filter((b) => b.gruppe === g) }));
  const pdf = blattPdf({
    titel: `Prüfbericht zur Rechnung ${doc.invoiceNumber || doc.filename}`,
    firma: await loadCompany(),
    einleitung: eRechnung.befunde.length === 0 ? "Bei der Prüfung ist nichts aufgefallen." : "",
    angaben: [
      { name: "Lieferant", wert: doc.supplierName },
      { name: "Rechnungsdatum", wert: deutsch(doc.documentDate) },
      { name: "Betrag", wert: formatEuro(doc.gross) },
      { name: "Datei", wert: doc.filename },
      {
        name: "Geprüft nach",
        wert:
          eRechnung.amtlich === "geprueft"
            ? "EN 16931 und XRechnung 3.0, eigene Prüfung von OpenBuch und amtliche Regeln von CEN und KoSIT"
            : "EN 16931 und XRechnung 3.0, eigene Prüfung von OpenBuch",
      },
    ].filter((a) => a.wert),
    abschnitte: gruppen
      .filter(({ punkte }) => punkte.length > 0)
      .map(({ g, punkte }) => ({
        titel: GRUPPE[g],
        punkte: punkte.map((b) => ({
          kopf: b.feld,
          text: `${b.text}${b.wert ? ` Angegeben ist: ${b.wert}` : ""}`,
          zusatz: `${STUFE[b.stufe]}, Regel ${b.regel}`,
        })),
      })),
    stand: today(),
  });
  return { pdf, filename: BERICHT };
}

export async function korrekturAnfordern(actor: string, id: string, input: Anforderung) {
  const mail = anforderungSchema.parse(input);
  const { doc, eRechnung } = await lade(id);
  const settings = await loadMailSettings();
  if (!settings) throw new DocumentError("Es ist kein E-Mail-Zugang eingerichtet (Einstellungen › E-Mail-Versand).");
  const bericht = eRechnung ? await pruefbericht(id) : null;
  const firma = await loadCompany();
  const kopie = mail.copyToMe ? copyAddress(settings) : "";
  const ergebnis = await send(actor, {
    kind: "belegkorrektur",
    to: mail.to,
    ...(kopie ? { bcc: kopie } : {}),
    subject: mail.subject,
    ...mitSignatur(mail.body, await ladeSignatur(settings, null, firma.name)),
    attachments: [
      { filename: doc.filename, content: Buffer.from(await loadFile(doc.sha256)), contentType: doc.mimeType },
      ...(bericht ? [{ filename: bericht.filename, content: Buffer.from(bericht.pdf), contentType: "application/pdf" }] : []),
    ],
    ...(doc.supplierContactId ? { contactId: doc.supplierContactId } : {}),
  });
  // Auch ein ungeklärter Versand kann angekommen sein: Ohne Vermerk ginge die Bitte leicht ein zweites Mal hinaus
  if (ergebnis.ok || ergebnis.unresolved)
    await withActor(actor, (tx) => tx.insert(belegAnforderungen).values({ documentId: id, empfaenger: mail.to, betreff: mail.subject, nachricht: mail.body }));
  return ergebnis;
}

/** Die Bitten um Korrektur zu einem Beleg, die jüngste zuerst */
export const anforderungen = (id: string) =>
  db
    .select({ gesendetAt: belegAnforderungen.gesendetAt, empfaenger: belegAnforderungen.empfaenger })
    .from(belegAnforderungen)
    .where(eq(belegAnforderungen.documentId, id))
    .orderBy(desc(belegAnforderungen.gesendetAt));
