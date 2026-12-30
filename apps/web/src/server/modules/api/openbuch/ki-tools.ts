import { z } from "zod";
import { link, McpError, type McpTool, type McpWriteTool, tool } from "../../mcp/index.ts";
import { finalizeIssues, getInvoice, getQuote, quoteIssues } from "../../rechnungen/index.ts";
import { AUFTRAG_TOOLS } from "./ki-auftraege.ts";
import { BELEG_TOOLS } from "./ki-belege.ts";
import { STAMMDATEN_TOOLS } from "./ki-stammdaten.ts";

/* Werkzeuge für KI-Assistenten über die Entwürfe für Rechnungen und Angebote (ki-entwuerfe.ts) hinaus, je Gruppe ein Recht */

const ENTWUERFE = {
  rechnung: { pfad: "/rechnungen", status: async (id: string) => (await getInvoice(id))?.invoice.status, offenePunkte: finalizeIssues },
  angebot: { pfad: "/angebote", status: async (id: string) => (await getQuote(id))?.quote.status, offenePunkte: quoteIssues },
};

/** Schreibt nichts: Der Link öffnet in OpenBuch die Rückfrage vor dem Festschreiben, den Klick macht der Nutzer */
const festschreibenAnfragen = tool({
  name: "festschreiben_anfragen",
  title: "Festschreiben anfragen",
  description:
    "Einen fertigen Rechnungs- oder Angebotsentwurf dem Nutzer zum Festschreiben vorlegen. Liefert die offenen Punkte und einen Link, der in OpenBuch die Rückfrage öffnet; " +
    "festgeschrieben ist erst, wenn der Nutzer dort bestätigt. Sag nie, es sei erledigt, bevor er das getan hat.",
  scope: "haben:entwuerfe",
  input: { art: z.enum(["rechnung", "angebot"]), id: z.uuid().describe("ID des Entwurfs") },
  run: async ({ art, id }) => {
    const { pfad, status, offenePunkte } = ENTWUERFE[art];
    const stand = await status(id);
    if (!stand) throw new McpError("Diesen Entwurf gibt es nicht.");
    const url = link(`${pfad}/${id}`);
    if (stand !== "draft") return { status: "festgeschrieben", offenePunkte: [], link: url };
    const punkte = await offenePunkte(id);
    return { status: "entwurf", offenePunkte: punkte, link: punkte.length === 0 ? `${url}#festschreiben` : url };
  },
});

export const KI_TOOLS: readonly (McpTool | McpWriteTool)[] = [festschreibenAnfragen, ...STAMMDATEN_TOOLS, ...AUFTRAG_TOOLS, ...BELEG_TOOLS];
