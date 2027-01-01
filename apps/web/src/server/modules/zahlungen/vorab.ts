import { aktiveBankverbindungen, type Cents, compactIban, formatEuro, inBasisPoints, skontoAusText } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { ueberweisungen } from "../../db/openbuch/zahlungen.ts";
import { heutigerKontakt } from "../../db/openbuch/kontakte.ts";
import { today } from "../../today.ts";
import { belegGesamt, openAmount, remittanceFor, setzeZahlungsangabenIn, transferCandidates, vorabEmpfaenger, zahlungsangabenZu } from "../bank/index.ts";
import { belegText, supplierSuggestion } from "../belege/index.ts";
import { betragSchema, zahlungszielSchema } from "./eingabe.ts";
import { belegZahlstand, ueberweisungenJeBeleg, unterwegs } from "./posten.ts";
import { belegzahlungSpeichernIn } from "./vorbereiten.ts";
import { ZahlungError } from "./zahlung-error.ts";

/*
 * Einen Beleg überweisen, bevor er gebucht ist. IBAN und Skonto stehen danach als Zahlungsangaben am Beleg, der Rest als
 * vorbereitete Überweisung zu ihm: In der Liste, in der Datei und beim Senden gilt damit alles, was für gebuchte Belege gilt,
 * auch die Prüfung der IBAN gegen den Kontakt. Wird der Beleg gebucht, zählt die Überweisung schon als unterwegs.
 */

export const vorabSchema = zahlungszielSchema.omit({ bic: true, contactId: true }).extend({
  documentId: z.uuid(),
  betrag: betragSchema,
  faellig: z.iso.date().nullable(),
  skonto: z
    .object({
      percent: inBasisPoints(z.number().int().min(1, "Skonto mindestens 0,01 %").max(9_999, "Skonto unter 100 %")),
      days: z.number().int().min(1, "Skontofrist mindestens 1 Tag").max(120, "Skontofrist höchstens 120 Tage"),
    })
    .nullable(),
});

async function vorabBeleg(documentId: string) {
  const d = schema.documents;
  const [beleg] = await db
    .select({
      ...{ id: d.id, status: d.status, payment: d.payment, currency: d.currency, abgelegtAm: d.abgelegtAm, dueDate: d.dueDate, documentDate: d.documentDate },
      ...{ invoiceNumber: d.invoiceNumber, betrag: belegGesamt, empfaenger: vorabEmpfaenger, contactId: heutigerKontakt(d.id, d.supplierContactId) },
    })
    .from(d)
    .where(eq(d.id, documentId));
  return beleg;
}

type VorabBeleg = NonNullable<Awaited<ReturnType<typeof vorabBeleg>>>;

/** Zu prüfen, in Euro, über die Bank zu bezahlen und keine Gutschrift */
const bezahlbar = (b: VorabBeleg | undefined): b is VorabBeleg =>
  b !== undefined && b.status === "neu" && b.abgelegtAm === null && b.payment === "bank" && b.currency === "EUR" && (b.betrag ?? 0) >= 0;

export interface VorabStand {
  /** Vorbereitet und noch in keiner Datei */
  vorbereitet: Cents | null;
}

/** Ob am Beleg „Jetzt überweisen“ steht, obwohl er nicht gebucht ist; null, wenn nicht oder wenn schon alles unterwegs ist */
export async function vorabStand(rolle: string, documentId: string): Promise<VorabStand | null> {
  if (rolle !== "inhaber") return null;
  const beleg = await vorabBeleg(documentId);
  if (!bezahlbar(beleg) || (await zahlungsangabenZu([documentId])).get(documentId)?.abbuchung) return null;
  const posten = (await ueberweisungenJeBeleg([{ id: documentId, iban: null }])).get(documentId) ?? [];
  if (unterwegs(posten) > 0 && unterwegs(posten) >= (beleg.betrag ?? 0)) return null;
  return { vorbereitet: (await vorbereiteteZu(documentId))?.betrag ?? null };
}

/** Was am Beleg über seine Zahlung steht: bezahlt und unterwegs, „Jetzt überweisen“ vor dem Buchen und ob nichts mehr offen ist */
export async function belegUeberweisungsstand(rolle: string, { id, payment, gross }: { id: string; payment: string; gross: Cents }) {
  const offen = payment === "bank" ? await openAmount(id) : null;
  return {
    zahlstand: offen === null ? null : await belegZahlstand(id, gross, offen),
    vorab: await vorabStand(rolle, id),
    // Ohne Zahlung erledigt, etwa mit einer Gutschrift oder einer Aufladung verrechnet: Dann fehlt keine Zahlung mehr
    ausgeglichen: offen === 0,
  };
}

async function vorbereiteteZu(documentId: string) {
  const u = ueberweisungen;
  const [zeile] = await db
    .select()
    .from(u)
    .where(and(eq(u.documentId, documentId), eq(u.art, "beleg"), eq(u.status, "vorbereitet")));
  return zeile;
}

const WIRD_ABGEBUCHT = "Diesen Beleg bucht der Lieferant ab. Überweist du ihn auch, ist er doppelt bezahlt. Lade die Seite neu.";

async function zumBezahlen(documentId: string): Promise<VorabBeleg> {
  const beleg = await vorabBeleg(documentId);
  if (beleg?.status === "gebucht") throw new ZahlungError("Der Beleg ist inzwischen gebucht. Lade die Seite neu, dann steht er unter Überweisungen.");
  if (!bezahlbar(beleg)) throw new ZahlungError("Diesen Beleg überweist OpenBuch nicht: Er muss über die Bank zu bezahlen sein und auf Euro lauten.");
  if ((await zahlungsangabenZu([documentId])).get(documentId)?.abbuchung) throw new ZahlungError(WIRD_ABGEBUCHT);
  return beleg;
}

const kontaktVon = async (contactId: string | null) => {
  if (!contactId) return undefined;
  const c = schema.contacts;
  const [kontakt] = await db.select({ name: c.name, iban: c.iban, bankverbindungen: c.bankverbindungen }).from(c).where(eq(c.id, contactId));
  return kontakt;
};

/** Woher die vorgeschlagene IBAN stammt */
export type IbanHerkunft = "kontakt" | "beleg" | "e-rechnung" | "girocode" | "ki";

/** Das Formular, ausgefüllt aus Kontakt und Auslesung; was schon vorbereitet ist, geht vor */
export async function vorabFormular(documentId: string) {
  const beleg = await zumBezahlen(documentId);
  const [vorbereitet, angaben, kontakt, gelesen] = await Promise.all([
    vorbereiteteZu(documentId),
    zahlungsangabenZu([documentId]).then((m) => m.get(documentId)),
    kontaktVon(beleg.contactId),
    supplierSuggestion(documentId),
  ]);
  const [bevorzugt] = kontakt ? aktiveBankverbindungen(kontakt) : [];
  const vomBeleg = gelesen.iban?.valid ? { iban: compactIban(gelesen.iban.iban), herkunft: gelesen.iban.source as IbanHerkunft } : null;
  const amBeleg = angaben?.iban ? { iban: angaben.iban, herkunft: vomBeleg?.iban === angaben.iban ? vomBeleg.herkunft : ("beleg" as const) } : null;
  const ziel = amBeleg || (bevorzugt && { iban: compactIban(bevorzugt.iban), herkunft: "kontakt" as const }) || vomBeleg;
  // Hat der Beleg inzwischen eine andere IBAN, gehört der eingetragene Empfänger nicht zu ihr
  const eingetragen = !vorbereitet?.iban || vorbereitet.iban === ziel?.iban ? vorbereitet?.empfaenger : "";
  return {
    documentId,
    empfaenger: (eingetragen || bevorzugt?.kontoinhaber || beleg.empfaenger || kontakt?.name || "").slice(0, 70),
    contactId: beleg.contactId,
    iban: ziel?.iban ?? "",
    ibanHerkunft: ziel?.herkunft ?? null,
    /** Auf dem Beleg steht eine andere als die vorgeschlagene */
    ibanVomBeleg: vomBeleg && vomBeleg.iban !== ziel?.iban ? vomBeleg.iban : null,
    belegBetrag: beleg.betrag,
    betrag: vorbereitet?.betrag ?? beleg.betrag,
    faellig: vorbereitet?.faellig ?? beleg.dueDate,
    zweck: vorbereitet?.zweck || remittanceFor(beleg, null),
    skonto: angaben?.skonto ?? skontoAusText(await belegText(documentId)),
    documentDate: beleg.documentDate,
    heute: today(),
  };
}

export type VorabFormular = Awaited<ReturnType<typeof vorabFormular>>;

export async function vorabSpeichern(actor: string, eingabe: z.output<typeof vorabSchema>): Promise<void> {
  const { documentId, empfaenger, iban, skonto, zweck, ...rest } = eingabe;
  const beleg = await zumBezahlen(documentId);
  if (beleg.betrag !== null && rest.betrag > beleg.betrag)
    throw new ZahlungError(`Der Beleg lautet auf ${formatEuro(beleg.betrag)}. Berichtige ihn zuerst, wenn mehr zu zahlen ist.`);
  const kontakt = await kontaktVon(beleg.contactId);
  const [bevorzugt] = kontakt ? aktiveBankverbindungen(kontakt) : [];
  await withActor(actor, async (tx) => {
    const d = schema.documents;
    // Wer den Beleg gleichzeitig bucht oder „Wird abgebucht“ setzt, wartet hier
    const [jetzt] = await tx.select({ status: d.status }).from(d).where(eq(d.id, documentId)).for("update");
    if (jetzt?.status !== "neu") throw new ZahlungError("Der Beleg ist inzwischen gebucht. Lade die Seite neu, dann steht er unter Überweisungen.");
    const bisher = (await zahlungsangabenZu([documentId], tx)).get(documentId);
    if (bisher?.abbuchung) throw new ZahlungError(WIRD_ABGEBUCHT);
    // Die bevorzugte des Kontakts gilt von selbst; jede andere steht am Beleg und wird gegen ihn geprüft (#410)
    await setzeZahlungsangabenIn(tx, actor, {
      documentId,
      abbuchung: false,
      iban: bevorzugt && compactIban(bevorzugt.iban) === iban ? "" : iban,
      skonto: skonto && { ...skonto, base: bisher?.skonto?.base ?? null },
    });
    const angaben = { ...rest, documentId, notiz: "", zweck: zweck === remittanceFor(beleg, null) ? "" : zweck };
    await belegzahlungSpeichernIn(tx, actor, angaben, { empfaenger, iban });
  });
}

/** Was von einem gebuchten Beleg noch zu überweisen ist, wenn es geht; für die Abkürzung gleich nach dem Buchen */
export async function offenZuZahlen(documentId: string): Promise<{ lieferant: string; betrag: Cents } | null> {
  const [c] = await transferCandidates([documentId]);
  if (!c || c.problem) return null;
  const posten = (await ueberweisungenJeBeleg([{ id: documentId, iban: c.iban }])).get(documentId) ?? [];
  const betrag = c.zahlbetrag - unterwegs(posten);
  return betrag > 0 ? { lieferant: c.supplierName, betrag } : null;
}
