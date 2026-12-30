import { type DunningLevel, invoiceTemplateKind } from "@haben/core";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { MailError } from "../../mail/index.ts";
import { heutigerKontaktVon } from "../../stammdaten/index.ts";
import { loadDunning, loadInvoice } from "../invoice-mail.ts";
import { type BelegMailArt, ladeBelegMail } from "./beleg-mail.ts";
import { geplanteDateien } from "./geplante-dateien.ts";
import { anPdfMoeglich, dateienZurWahl, ladeNamen, type Versandbeleg } from "./versand-dateien.ts";

/* Was das Versandformular an Dateien anbietet: Anhänge der Vorlagen, Unterlagen des Kunden und die Wahl eines geplanten Versands */

export type Versandziel = "rechnung" | "mahnung" | "ruecknahme" | "angebot" | "nachfassen" | "uebersicht" | "ratenzahlung" | BelegMailArt;

async function belegVon(ziel: Versandziel, id: string): Promise<Versandbeleg> {
  if (ziel === "rechnung") {
    const invoice = await loadInvoice(id);
    return { ...invoice, kind: invoiceTemplateKind(invoice) };
  }
  if (ziel === "mahnung" || ziel === "ruecknahme") {
    const { dunning, invoice } = await loadDunning(id);
    return { contactId: invoice.contactId, language: "de", kind: ziel === "mahnung" ? `mahnung-${dunning.level as DunningLevel}` : ziel };
  }
  if (ziel === "ratenzahlung") {
    const [plan] = await db.select({ invoiceId: schema.installmentPlans.invoiceId }).from(schema.installmentPlans).where(eq(schema.installmentPlans.id, id));
    if (!plan) throw new MailError("Ratenzahlung nicht gefunden.");
    return { ...(await loadInvoice(plan.invoiceId)), kind: "ratenzahlung" };
  }
  if (ziel === "uebersicht") {
    const contact = await heutigerKontaktVon(id);
    return { kind: "uebersicht", language: contact?.language ?? "de", contactId: id };
  }
  if (ziel === "angebot" || ziel === "nachfassen") {
    const { language, contactId } = schema.quotes;
    const [quote] = await db.select({ language, contactId }).from(schema.quotes).where(eq(schema.quotes.id, id));
    if (!quote) throw new MailError("Angebot nicht gefunden.");
    return { ...quote, kind: ziel };
  }
  return ladeBelegMail(ziel, id);
}

/** Dateien eines noch nicht gesendeten geplanten Versands; null, wenn keiner geplant ist oder er die der Vorlage nimmt */
async function geplant(ziel: Versandziel, id: string, mitUnterlagen: boolean) {
  if (ziel !== "rechnung" && ziel !== "angebot") return null;
  const m = schema.scheduledMails;
  const [row] = await db
    .select({ id: m.id })
    .from(m)
    .where(and(eq(ziel === "rechnung" ? m.invoiceId : m.quoteId, id), inArray(m.status, ["planned", "failed", "unresolved"])));
  const wahl = row ? await geplanteDateien(row.id) : null;
  if (!wahl?.dateien) return null;
  const dateien = await ladeNamen(wahl.dateien);
  return { dateien: dateien.map((d) => (mitUnterlagen || d.art === "datei" ? d : { ...d, filename: "Unterlage am Kontakt" })), anPdf: wahl.anPdf === true };
}

/** `mitUnterlagen`: Unterlagen am Kontakt sieht nur, wer Kontakte sehen darf */
export async function versandDateienFuer(ziel: Versandziel, id: string, mitUnterlagen: boolean) {
  const beleg = await belegVon(ziel, id);
  return { ...(await dateienZurWahl(beleg, mitUnterlagen)), anPdfMoeglich: anPdfMoeglich(beleg.kind), geplant: await geplant(ziel, id, mitUnterlagen) };
}

export type VersandDateien = Awaited<ReturnType<typeof versandDateienFuer>>;
