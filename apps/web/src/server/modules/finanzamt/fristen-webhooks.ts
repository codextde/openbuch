import { germanDay } from "@haben/core";
import { pausierteWebhooks } from "../webhooks/index.ts";
import type { Frist } from "./fristen.ts";

/**
 * Webhooks, die OpenBuch pausiert hat, weil ihr Empfänger nicht antwortet: Das Werkzeug dahinter bekommt nichts mehr. Sie
 * stehen unter Fristen, auf der Übersicht und in der Erinnerungsmail, bis jemand den Webhook fortsetzt oder löscht.
 */
export async function webhookFristen(): Promise<Frist[]> {
  return (await pausierteWebhooks()).map(({ id, url, description, seit }) => ({
    id: `webhook-${id}`,
    art: "zugang",
    datum: germanDay(seit),
    titel: `Webhook „${description || new URL(url).host}“ pausiert`,
    detail: "Die Adresse antwortet nicht. Prüf den Empfänger und setz den Webhook unter Einstellungen › KI & API fort.",
    status: "offen",
    link: "/einstellungen?bereich=ki",
  }));
}
