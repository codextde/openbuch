import { addDays, choiceProblem } from "@haben/core";
import { type Annahme, angebotMitAnnahme, texts } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import type { PortalAuftrag } from "../../../lib/kundenportal.ts";
import { withActor } from "../../db/actor.ts";
import { db, type Tx } from "../../db/index.ts";
import { type LegalTextKind, quoteAnswers } from "../../db/openbuch/kundenportal.ts";
import { generatedPdf, storeGeneratedPdf } from "../../erzeugtes-pdf.ts";
import { sha256Of } from "../../storage.ts";
import { today } from "../../today.ts";
import { type DocumentLink, extendLink, PortalError, WIDERRUF_TAGE } from "../kundenlinks/index.ts";
import { loadMailSettings } from "../mail/index.ts";
import { decideInTx, getQuote, loadQuotePdf, lockQuote, quoteStatus } from "../rechnungen/index.ts";
import { type AngebotDaten, annehmbarkeit, auftrag, auftragSummen, kundenartOf, type QuoteAnswer } from "./angebot.ts";
import type { annahmeSchema, vorOrtSchema } from "./eingaben.ts";
import { ablehnungMail, annahmeMails } from "./mails.ts";
import { meldeAntwort } from "./melden.ts";
import { geltendeRechtstexte, type LegalText } from "./rechtstexte.ts";
import { zeitpunkt } from "./zeitpunkt.ts";

/*
 * Antwort auf ein Angebot: online über den Kundenlink oder mit Unterschrift vor Ort. Beides legt dieselbe Zeile an, mit dem
 * Prüfwert des Angebots und den Rechtstexten, die dabei vorlagen, und setzt das Angebot wie von Hand auf angenommen oder abgelehnt.
 */

/** Der Kunde sah einen anderen Stand als den jetzigen; die Seite lädt sich neu */
export class VeraltetError extends PortalError {}

export interface Quelle {
  weg: "online" | "vor_ort";
  link: DocumentLink | null;
  ip: string;
  userAgent: string;
}

type Annehmen = z.output<typeof annahmeSchema> | z.output<typeof vorOrtSchema>;

async function originalPdf(quoteId: string) {
  const original = await loadQuotePdf(quoteId);
  if (!original) throw new PortalError("Zum Angebot fehlt das PDF.");
  return original;
}

async function gesperrt(tx: Tx, quoteId: string): Promise<AngebotDaten> {
  await lockQuote(tx, quoteId);
  const data = await getQuote(quoteId, tx);
  if (!data?.quote.number) throw new PortalError("Das Angebot ist noch ein Entwurf.");
  return data;
}

/** Vor Ort geht es auch nach Ablauf: Der Inhaber legt das Angebot selbst vor und hält daran fest */
function pruefen(data: AngebotDaten, eingabe: Annehmen, quelle: Quelle, texte: Record<LegalTextKind, LegalText | null>, mitMail: boolean): PortalAuftrag {
  if (data.quote.decision) throw new VeraltetError("Das Angebot ist schon beantwortet.");
  if (quelle.weg === "online" && !annehmbarkeit(data, texte, mitMail)[eingabe.kundenart]) {
    throw new VeraltetError("Das Angebot lässt sich hier nicht mehr annehmen.");
  }
  // Steht am Kunden, dass er privat kauft, bestellt er nicht als Unternehmen und verliert so kein Widerrufsrecht
  const fest = kundenartOf(data);
  if (fest && fest !== eingabe.kundenart) throw new VeraltetError("Die Kundenart hat sich geändert.");
  if (eingabe.agb !== (texte.agb?.id ?? null) || (eingabe.kundenart === "privat" && eingabe.widerruf !== (texte.widerruf?.id ?? null))) {
    throw new VeraltetError("Die Rechtstexte haben sich geändert. Lade die Seite neu.");
  }
  if (choiceProblem(data.lines, eingabe.auswahl)) throw new VeraltetError("Die Auswahl passt nicht zum Angebot.");
  const stand = auftrag(data, eingabe.auswahl);
  if (stand.positionen.length === 0) throw new PortalError("Wähle mindestens eine Position.");
  if (stand.gesamt !== eingabe.gesamt) throw new VeraltetError("Der Gesamtbetrag hat sich geändert.");
  return stand;
}

export async function annehmen(
  actor: string,
  quoteId: string,
  eingabe: Annehmen,
  quelle: Quelle,
): Promise<{ answer: QuoteAnswer; mail: "gesendet" | "fehler" | "keine" }> {
  // Vor der Transaktion: Das PDF ist fest, und so wartet sie auf keine zweite Verbindung
  const [original, mitMail] = await Promise.all([originalPdf(quoteId), loadMailSettings().then(Boolean)]);
  const createdAt = new Date();
  const answer = await withActor(actor, async (tx) => {
    const data = await gesperrt(tx, quoteId);
    const texte = await geltendeRechtstexte(tx);
    const stand = pruefen(data, eingabe, quelle, texte, mitMail);
    const privat = eingabe.kundenart === "privat";
    const werte = {
      name: eingabe.name,
      place: eingabe.ort,
      email: eingabe.email,
      customerType: eingabe.kundenart,
      quotePruefwert: sha256Of(original.pdf),
      termsId: texte.agb?.id ?? null,
      // Unternehmen haben kein Widerrufsrecht; die Belehrung räumte ihnen sonst eins ein
      withdrawalId: privat ? (texte.widerruf?.id ?? null) : null,
      earlyStart: privat && eingabe.sofortBeginnen,
      ip: quelle.ip,
    };
    const pdf = await angebotMitAnnahme(original.pdf, annahmeSeite(data, stand, { ...eingabe, ...werte, createdAt }, quelle, texte));
    await decideInTx(tx, quoteId, "angenommen", stand.auswahl);
    if (quelle.link && privat) await extendLink(tx, quelle.link.id, addDays(today(), WIDERRUF_TAGE));
    const [row] = await tx
      .insert(quoteAnswers)
      .values({
        quoteId,
        linkId: quelle.link?.id ?? null,
        channel: quelle.weg,
        answer: "angenommen",
        ...werte,
        choices: stand.auswahl,
        gross: stand.gesamt,
        currency: data.quote.currency,
        signed: eingabe.unterschrift !== null,
        userAgent: quelle.userAgent.slice(0, 500),
        filename: `${original.filename.replace(/\.pdf$/i, "")}-${data.quote.language === "en" ? "acceptance" : "Annahme"}.pdf`,
        sha256: await storeGeneratedPdf(tx, pdf),
        createdBy: actor,
        createdAt,
      })
      .returning();
    await meldeAntwort(tx, data, row!);
    return row!;
  });
  return { answer, mail: await annahmeMails(actor, answer) };
}

function annahmeSeite(
  { quote }: AngebotDaten,
  stand: PortalAuftrag,
  werte: Pick<QuoteAnswer, "name" | "place" | "quotePruefwert" | "earlyStart" | "ip" | "customerType" | "createdAt"> & Pick<Annehmen, "unterschrift">,
  quelle: Quelle,
  texte: Record<LegalTextKind, LegalText | null>,
): Annahme {
  const { money } = texts(quote.language, quote.currency);
  const [agb, belehrung, fassung] =
    quote.language === "en" ? ["Terms and conditions", "Withdrawal policy", "version"] : ["AGB", "Widerrufsbelehrung", "Fassung"];
  const privat = werte.customerType === "privat";
  return {
    sprache: quote.language,
    angebot: { nummer: quote.number!, datum: quote.issueDate, pruefwert: werte.quotePruefwert },
    verkaeufer: quote.seller?.name ?? "",
    kunde: quote.buyer?.name ?? "",
    name: werte.name,
    ort: werte.place,
    zeitpunkt: zeitpunkt(werte.createdAt, quote.language),
    tag: today(),
    weg: quelle.weg,
    ip: werte.ip,
    positionen: stand.positionen.map((p) => ({ nummer: p.nummer, text: p.text, betrag: p.betrag === null ? "" : money(p.betrag) })),
    summen: auftragSummen(quote, stand),
    rechtstexte: [
      ...(texte.agb ? [{ label: agb, fassung: `${fassung} ${texte.agb.version}` }] : []),
      ...(privat && texte.widerruf ? [{ label: belehrung, fassung: `${fassung} ${texte.widerruf.version}` }] : []),
    ],
    sofortBeginnen: werte.earlyStart,
    privat,
    unterschrift: werte.unterschrift,
  };
}

/**
 * Ablehnung durch den Kunden, mit freiwilligem Grund; sie steht unter dem Namen auf dem Angebot. Adresse und Browser hält sie
 * nicht fest: Aus einer Ablehnung folgt nichts, was sich damit belegen ließe, und die Zeile lässt sich nie mehr löschen.
 */
export async function ablehnen(actor: string, quoteId: string, grund: string, { weg, link }: Pick<Quelle, "weg" | "link">): Promise<QuoteAnswer> {
  const original = await originalPdf(quoteId);
  const answer = await withActor(actor, async (tx) => {
    const data = await gesperrt(tx, quoteId);
    if (quoteStatus(data.quote, today()) !== "offen") throw new VeraltetError("Das Angebot ist beantwortet oder abgelaufen.");
    await decideInTx(tx, quoteId, "abgelehnt");
    const [row] = await tx
      .insert(quoteAnswers)
      .values({
        quoteId,
        linkId: link?.id ?? null,
        channel: weg,
        answer: "abgelehnt",
        name: data.quote.buyer?.name || "Kunde",
        reason: grund,
        gross: data.quote.gross,
        currency: data.quote.currency,
        quotePruefwert: sha256Of(original.pdf),
        createdBy: actor,
      })
      .returning();
    await meldeAntwort(tx, data, row!);
    return row!;
  });
  await ablehnungMail(actor, answer);
  return answer;
}

/** Abgelegte Annahme für den Inhaber: das Angebot mit der Seite über die Annahme */
export async function annahmeAblage(answerId: string): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const [row] = await db.select({ filename: quoteAnswers.filename, sha256: quoteAnswers.sha256 }).from(quoteAnswers).where(eq(quoteAnswers.id, answerId));
  const pdf = row?.sha256 ? await generatedPdf(null, row.sha256) : null;
  return pdf && { bytes: pdf, filename: row!.filename! };
}
