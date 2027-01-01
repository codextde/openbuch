import { datumDeutsch, DUNNING_LEVELS, type DunningLevel, fehlendeWerte, formatEuro } from "@haben/core";
import { sql } from "drizzle-orm";
import { db } from "../../../db/index.ts";
import { reportInternalError, userMessage } from "../../../errors.ts";
import { mitVersandsperre } from "../../elster/index.ts";
import { mitKundenlinks } from "../../kundenlinks/index.ts";
import { MailError, mitSignatur, send } from "../../mail/index.ts";
import { generatedPdfAttachment } from "../../../erzeugtes-pdf.ts";
import { assertNotHeld } from "../dunning-hold.ts";
import { dunningFilename } from "../dunning.ts";
import { grundFesthalten, schonGesendet, sendUnlessSent } from "../external-dunning.ts";
import type { Versand } from "../external-finalize.ts";
import { loadDunning, pflichtangaben } from "../invoice-mail.ts";
import { type BelegVersand, belegVersand, mailChoices } from "../mail-vorlagen.ts";
import { invoiceValues } from "../mail-werte.ts";
import { fehltText } from "./mahn-mailpruefung.ts";
import { gemeinsameNamen } from "./mail-namen.ts";
import { mitDateien, vorlagenAnhaenge } from "./versand-dateien.ts";

/*
 * Mehrere Mahnungen an denselben Kunden in einer E-Mail: ein Text nach der Vorlage „Mehrere Mahnungen in einer E-Mail“, je Rechnung ein
 * PDF. Im Protokoll steht der Versand bei jeder Mahnung, damit jede Rechnung für sich zeigt, was hinausging.
 */

export interface Posten {
  dunningId: string;
  /** Was unmittelbar vor dem Senden noch dagegen spricht */
  hindernis: () => Promise<string | null>;
}

type Geladen = Awaited<ReturnType<typeof loadDunning>>;

/** „Rechnung RE-2026-7 vom 01.09.2026: 1.195,00 €, 1. Mahnung, zahlbar bis 25.10.2026“ */
function zeile({ dunning, invoice }: Geladen): string {
  const { art, nummer, datum } = invoiceValues(invoice, 0, "", "de");
  const stufe = DUNNING_LEVELS[dunning.level as DunningLevel].label;
  return `${art} ${nummer} vom ${datum}: ${formatEuro(dunning.total)}, ${stufe}, zahlbar bis ${datumDeutsch(dunning.dueDate)}`;
}

/** Betreff und Text; ein Link gehört nie in den Betreff, den zeigen Postfächer und Benachrichtigungen offen */
function sammeltext(versand: BelegVersand, mahnungen: readonly Geladen[], urls: ReadonlyMap<string, string>) {
  const werte = {
    ...gemeinsameNamen(
      mahnungen.map(({ invoice }) => invoice.buyer),
      "de",
    ),
    anzahl: String(mahnungen.length),
    betrag: formatEuro(mahnungen.reduce((summe, { dunning }) => summe + dunning.total, 0)),
  };
  const text = (rechnungen: string) => mailChoices(versand, "sammelmahnung", "de", { ...werte, rechnungen }, "")[0]!;
  const { subject, aus } = text(mahnungen.map(zeile).join("; "));
  const fehlt = fehlendeWerte(aus, aus.werte);
  if (fehlt.length > 0) throw new MailError(fehltText(fehlt));
  const { body } = text(mahnungen.map((m) => [zeile(m), urls.get(m.dunning.id)].filter(Boolean).join("\n")).join("\n"));
  return { subject, body };
}

const ZURUECKGENOMMEN = "Die Mahnung ist zurückgenommen und geht nicht mehr hinaus.";

async function sendeMail(actor: string, mahnungen: readonly Geladen[], to: string, today: string): Promise<Versand> {
  const [erste, ...weitere] = mahnungen as [Geladen, ...Geladen[]];
  const versand = await belegVersand(erste.invoice);
  const { company, marke, signatur } = versand;
  const briefe = await Promise.all(
    mahnungen.map(({ dunning, invoice }) => generatedPdfAttachment(dunningFilename(dunning.level as DunningLevel, invoice.number, company.name), dunning)),
  );
  // Mit den Anhängen der Stufen, etwa den AGB an der Letzten Mahnung
  const arten = ["sammelmahnung", ...mahnungen.map(({ dunning }) => `mahnung-${dunning.level as DunningLevel}` as const)] as const;
  const dateien = (await vorlagenAnhaenge(arten)).map(({ id }) => ({ art: "datei" as const, id }));
  const attachments = await mitDateien({ kind: "sammelmahnung", language: "de", contactId: erste.invoice.contactId }, { dateien }, briefe);
  // Wie bei einer einzelnen (sendDunningMail), so spät wie möglich: Beim Erstellen der Anhänge kann jemand eine zurückgenommen haben
  for (const { dunning } of mahnungen) {
    const jetzt = await loadDunning(dunning.id, to);
    if (jetzt.dunning.withdrawnAt) throw new MailError(ZURUECKGENOMMEN);
    await assertNotHeld(jetzt.invoice, today);
  }
  const beleg = ({ dunning }: Geladen) => ({ kind: "mahnung" as const, id: dunning.id });
  const result = await mitKundenlinks(actor, mahnungen.map(beleg), to, (urls) => {
    const { subject, body } = sammeltext(versand, mahnungen, urls);
    return send(actor, {
      kind: "mahnung",
      to,
      ...(marke ? { absender: marke } : {}),
      subject,
      ...mitSignatur(body, signatur, pflichtangaben(company)),
      attachments,
      invoiceId: erste.invoice.id,
      dunningId: erste.dunning.id,
      weitereMahnungen: weitere.map(({ dunning, invoice }) => ({ dunningId: dunning.id, invoiceId: invoice.id })),
    });
  });
  return result.ok ? { status: "gesendet" } : { status: "fehlgeschlagen", fehler: result.error ?? "unbekannter Fehler" };
}

/** Prüft jede Mahnung unmittelbar vor dem Senden noch einmal; was nicht mehr hinausgehen soll, bleibt mit Grund im Protokoll liegen */
async function sendeOffene(actor: string, posten: readonly Posten[], to: string, today: string): Promise<Map<string, Versand>> {
  const ergebnis = new Map<string, Versand>();
  const frei: Posten[] = [];
  for (const p of posten) {
    if (await schonGesendet(p.dunningId)) ergebnis.set(p.dunningId, { status: "schon_gesendet" });
    else frei.push(p);
  }
  const bleiben: Geladen[] = [];
  for (const p of frei) {
    const hindernis = await p.hindernis();
    const geladen = await loadDunning(p.dunningId);
    const fehler = geladen.dunning.withdrawnAt ? ZURUECKGENOMMEN : hindernis;
    if (!fehler) {
      bleiben.push(geladen);
      continue;
    }
    await grundFesthalten(actor, p.dunningId, to, fehler, null);
    ergebnis.set(p.dunningId, { status: "fehlgeschlagen", fehler });
  }
  const [einzige] = bleiben;
  if (!einzige) return ergebnis;
  if (bleiben.length === 1) return ergebnis.set(einzige.dunning.id, await sendUnlessSent(actor, einzige.dunning.id, today, { to }));
  const versand = await sendeMail(actor, bleiben, to, today);
  for (const { dunning } of bleiben) ergebnis.set(dunning.id, versand);
  return ergebnis;
}

const sperre = (dunningId: string) => `haben.mahnung-versand.${dunningId}`;

/**
 * Höchstens eine erfolgreiche E-Mail je Mahnung, auch wenn gleichzeitig jemand eine davon einzeln sendet (sendOnce). Die Sperren
 * folgen immer der Reihenfolge der Kennungen, damit zwei Läufe nicht aufeinander warten.
 */
export async function sendeGesammelt(actor: string, posten: readonly Posten[], to: string, today: string): Promise<Map<string, Versand>> {
  const [erste, ...weitere] = posten.map((p) => p.dunningId).toSorted();
  if (!erste) return new Map();
  try {
    return await mitVersandsperre(sperre(erste), () =>
      db.transaction(async (tx) => {
        for (const id of weitere) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sperre(id)}))`);
        return sendeOffene(actor, posten, to, today);
      }),
    );
  } catch (error) {
    const fehler = error instanceof MailError ? error.message : (userMessage(error) ?? reportInternalError("Versand mehrerer Mahnungen", error));
    for (const p of posten) await grundFesthalten(actor, p.dunningId, to, fehler, error);
    return new Map(posten.map((p) => [p.dunningId, { status: "fehlgeschlagen", fehler }]));
  }
}
