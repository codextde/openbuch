import { formatCurrency } from "@haben/core";
import type { Tx } from "../../db/index.ts";
import { benachrichtige, personen } from "../benachrichtigung/index.ts";
import type { AngebotDaten, QuoteAnswer, QuoteWithdrawal } from "./angebot.ts";

/** Benachrichtigungen aus dem Kundenportal. Was der Betrieb vor Ort selbst einträgt, weiß er schon */

async function melde(tx: Tx, { quote }: AngebotDaten, schluessel: string, titel: string, text: string) {
  const alle = (await personen(tx)).map(({ id }) => id);
  await benachrichtige(tx, alle, { art: "portal", schluessel, titel: `Angebot ${quote.number} ${titel}`, text, pfad: `/angebote/${quote.id}` });
}

export async function meldeAntwort(tx: Tx, data: AngebotDaten, { id, answer, channel, name, gross, currency, reason }: QuoteAnswer): Promise<void> {
  if (channel !== "online") return;
  const text = answer === "angenommen" ? `${name}, ${formatCurrency(gross, currency)}` : [name, reason].filter(Boolean).join(": ");
  await melde(tx, data, `antwort:${id}`, answer, text);
}

export const meldeWiderruf = (tx: Tx, data: AngebotDaten, { id, name }: QuoteWithdrawal, folge: string): Promise<void> =>
  melde(tx, data, `widerruf:${id}`, "widerrufen", `${name}. ${folge}`);
