import type { z } from "zod";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { quoteWithdrawals } from "../../db/openbuch/kundenportal.ts";
import { UserError } from "../../errors.ts";
import { PortalError } from "../kundenlinks/index.ts";
import { decideInTx, getQuote, lockQuote } from "../rechnungen/index.ts";
import { type AngebotDaten, antworten, type QuoteAnswer, type QuoteWithdrawal, verbraucherVertrag } from "./angebot.ts";
import { VeraltetError } from "./antwort.ts";
import type { widerrufSchema } from "./eingaben.ts";
import { type MailStand, widerrufMails } from "./mails.ts";
import { meldeWiderruf } from "./melden.ts";

/*
 * Widerruf eines online geschlossenen Vertrags (§ 356a BGB). Haben nimmt ihn an und bestätigt den Eingang; ob die Frist noch
 * läuft, prüft der Inhaber. Der Widerruf des ganzen Vertrags setzt das Angebot auf abgelehnt, solange nichts daraus entstanden ist.
 */

/** Jeder Teilwiderruf schickt eine E-Mail an eine frei gewählte Adresse; den ganzen Vertrag kann der Kunde danach immer noch widerrufen */
const TEILWIDERRUFE = 3;

interface Vorgang {
  data: AngebotDaten;
  antwort: QuoteAnswer;
  widerruf: QuoteWithdrawal;
  folge: string;
}

/** Setzt das Angebot auf abgelehnt und sagt, was daraus folgt. Der Widerruf selbst gilt immer, auch wenn der Stand bleiben muss */
async function zuruecksetzen(tx: Tx, { quote, billing }: AngebotDaten, umfang: string): Promise<string> {
  if (umfang || quote.decision !== "angenommen") return "Am Stand des Angebots ändert das nichts.";
  const rechnungen = billing.filter((b) => !b.cancelled);
  if (rechnungen.some((b) => b.status === "final"))
    return "Zum Angebot gibt es schon eine Rechnung. Prüfe die Frist und storniere sie, wenn der Widerruf gilt.";
  if (rechnungen.length > 0) return "Zum Angebot gibt es schon einen Rechnungsentwurf. Prüfe die Frist und lösche ihn, wenn der Widerruf gilt.";
  try {
    await tx.transaction((punkt) => decideInTx(punkt, quote.id, "abgelehnt"));
    return "Das Angebot steht jetzt auf abgelehnt.";
  } catch (error) {
    if (error instanceof UserError) return `Das Angebot bleibt auf angenommen: ${error.message}`;
    throw error;
  }
}

export async function widerrufen(actor: string, quoteId: string, eingabe: z.output<typeof widerrufSchema>, ip: string): Promise<MailStand> {
  const vorgang = await withActor(actor, async (tx): Promise<Vorgang> => {
    await lockQuote(tx, quoteId);
    const vertrag = verbraucherVertrag(await antworten(quoteId, tx));
    if (!vertrag || vertrag.widerrufe.some((w) => w.scope === "")) throw new VeraltetError("Der Vertrag ist schon widerrufen.");
    if (eingabe.umfang && vertrag.widerrufe.length >= TEILWIDERRUFE) throw new PortalError("Zu diesem Vertrag gibt es schon mehrere Teilwiderrufe.");
    const { antwort } = vertrag;
    const [widerruf] = await tx
      .insert(quoteWithdrawals)
      .values({ answerId: antwort.id, name: eingabe.name, email: eingabe.email, scope: eingabe.umfang, ip, createdBy: actor })
      .returning();
    const data = (await getQuote(quoteId, tx))!;
    const folge = await zuruecksetzen(tx, data, eingabe.umfang);
    await meldeWiderruf(tx, data, widerruf!, folge);
    return { data, antwort, widerruf: widerruf!, folge };
  });
  return widerrufMails(actor, vorgang.data, vorgang.antwort, vorgang.widerruf, vorgang.folge);
}
