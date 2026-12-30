import { datumDeutsch, DUNNING_LEVELS, type DunningLevel, formatEuro } from "@haben/core";
import { sql } from "drizzle-orm";
import { db } from "../../../db/index.ts";
import { reportInternalError, userMessage } from "../../../errors.ts";
import { mitVersandsperre } from "../../elster/index.ts";
import { mitKundenlinks } from "../../kundenlinks/index.ts";
import { haltFest, MailError, mitSignatur, send } from "../../mail/index.ts";
import { generatedPdfAttachment } from "../../../erzeugtes-pdf.ts";
import { assertNotHeld } from "../dunning-hold.ts";
import { dunningFilename } from "../dunning.ts";
import { schonGesendet, sendUnlessSent } from "../external-dunning.ts";
import type { Versand } from "../external-finalize.ts";
import { loadDunning, pflichtangaben } from "../invoice-mail.ts";
import { belegVersand, mailChoices } from "../mail-vorlagen.ts";
import { invoiceValues } from "../mail-werte.ts";
import { mailNamen } from "./mail-namen.ts";
import { mitDateien } from "./versand-dateien.ts";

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
function zeile({ dunning, invoice }: Geladen, url: string | undefined): string {
  const { art, nummer, datum } = invoiceValues(invoice, 0, "", "de");
  const stufe = DUNNING_LEVELS[dunning.level as DunningLevel].label;
  const text = `${art} ${nummer} vom ${datum}: ${formatEuro(dunning.total)}, ${stufe}, zahlbar bis ${datumDeutsch(dunning.dueDate)}`;
  return url ? `${text}\n${url}` : text;
}

async function sendeMail(actor: string, mahnungen: readonly Geladen[], to: string, today: string): Promise<Versand> {
  for (const { invoice } of mahnungen) await assertNotHeld(invoice, today);
  const [erste, ...weitere] = mahnungen as [Geladen, ...Geladen[]];
  const versand = await belegVersand(erste.invoice);
  const { company, marke, signatur } = versand;
  const briefe = await Promise.all(
    mahnungen.map(({ dunning, invoice }) => generatedPdfAttachment(dunningFilename(dunning.level as DunningLevel, invoice.number, company.name), dunning)),
  );
  const attachments = await mitDateien({ kind: "sammelmahnung", language: "de", contactId: erste.invoice.contactId }, {}, briefe);
  const beleg = ({ dunning }: Geladen) => ({ kind: "mahnung" as const, id: dunning.id });
  const result = await mitKundenlinks(actor, mahnungen.map(beleg), to, (urls) => {
    const werte = {
      ...mailNamen(erste.invoice.buyer, "de"),
      anzahl: String(mahnungen.length),
      rechnungen: mahnungen.map((m) => zeile(m, urls.get(m.dunning.id))).join("\n"),
      betrag: formatEuro(mahnungen.reduce((summe, { dunning }) => summe + dunning.total, 0)),
    };
    const { subject, body } = mailChoices(versand, "sammelmahnung", "de", werte, "")[0]!;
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
  const bleiben: Posten[] = [];
  for (const p of frei) {
    const fehler = await p.hindernis();
    if (!fehler) {
      bleiben.push(p);
      continue;
    }
    const { dunning, invoice } = await loadDunning(p.dunningId);
    const subject = `${DUNNING_LEVELS[dunning.level as DunningLevel].label} ${invoice.number}`;
    await haltFest(actor, { kind: "mahnung", to, subject, invoiceId: invoice.id, dunningId: p.dunningId }, fehler);
    ergebnis.set(p.dunningId, { status: "fehlgeschlagen", fehler });
  }
  const [einzige] = bleiben;
  if (!einzige) return ergebnis;
  if (bleiben.length === 1) return ergebnis.set(einzige.dunningId, await sendUnlessSent(actor, einzige.dunningId, today, { to }));
  const versand = await sendeMail(actor, await Promise.all(bleiben.map((p) => loadDunning(p.dunningId))), to, today);
  for (const p of bleiben) ergebnis.set(p.dunningId, versand);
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
    return new Map(posten.map((p) => [p.dunningId, { status: "fehlgeschlagen", fehler }]));
  }
}
