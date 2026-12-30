import { EXPENSE_CATEGORY_KEYS, MAX_BELEG_POSITIONEN } from "@haben/core";
import { z } from "zod";
import { euro, link, McpError, type McpWriteTool, tokenActor, type WriteToolContext, writeTool } from "../../mcp/index.ts";
import type { documentSchema } from "../belege-schemas.ts";
import { NUR_AUF_WUNSCH } from "../ki-entwuerfe.ts";
import { dezimal, festkomma, genannte, kennung } from "../ki-entwuerfe-eingabe.ts";
import { isoDate } from "../schemas.ts";
import { type Namen, rufe } from "./ki-aufruf.ts";
import { uploadBelegeVon, uploadLinkAnlegen, uploadToken } from "./upload-links.ts";

/*
 * Belege vom KI-Assistenten (haben:belege): ungebuchte ergänzen und Links zum Hochladen. Buchen, Löschen, Reverse Charge,
 * Vorsteueranteil und Anlagen gibt es hier nicht, sie bleiben in OpenBuch.
 */

const kategorie = z.enum(EXPENSE_CATEGORY_KEYS);
const felder = {
  kategorie: kategorie.optional().describe("Schlüssel der Kategorie für alle Positionen, etwa software; alle Schlüssel nennt „konten“"),
  notiz: z.string().max(2000).optional(),
  lieferant: z.string().trim().max(200).optional().describe("Name des Lieferanten laut Beleg"),
  belegnummer: z.string().trim().max(100).optional().describe("Rechnungsnummer laut Beleg"),
  belegdatum: isoDate.optional(),
  faellig: isoDate.nullable().optional(),
  leistungVon: isoDate.nullable().optional(),
  leistungBis: isoDate.nullable().optional(),
  positionen: z
    .array(
      z.strictObject({
        kategorie: kategorie.nullable(),
        bezeichnung: z.string().trim().max(200).optional(),
        steuersatz: dezimal(2, "Steuersatz mit höchstens zwei Nachkommastellen").describe("Umsatzsteuer in Prozent laut Beleg, etwa 19"),
        netto: dezimal(2, "Betrag mit höchstens zwei Nachkommastellen").describe("Netto in der Währung des Belegs"),
      }),
    )
    .min(1)
    .max(MAX_BELEG_POSITIONEN)
    .optional()
    .describe("Ersetzt alle Positionen; die Steuer rechnet OpenBuch aus dem Netto. Nicht zusammen mit „kategorie“"),
};
type Eingabe = z.output<z.ZodObject<typeof felder>> & { id: string };
type Beleg = z.output<typeof documentSchema>;

const NAMEN: Namen = {
  note: "notiz",
  supplierName: "lieferant",
  invoiceNumber: "belegnummer",
  documentDate: "belegdatum",
  dueDate: "faellig",
  serviceFrom: "leistungVon",
  serviceTo: "leistungBis",
  lines: "positionen",
};

/** Dieselben Positionen und Steuerbeträge laut Beleg, nur mit anderer Kategorie; lines ohne amounts rechnete die Steuer neu */
function mitKategorie(beleg: Beleg, neu: string) {
  if (beleg.lines.length === 0) throw new McpError("Der Beleg hat noch keine Positionen. Nenne sie in „positionen“.");
  return {
    lines: beleg.lines.map(({ description, taxRate, net, originalNet }) => ({ category: neu, description, taxRate, net: originalNet ?? net })),
    amounts: beleg.amounts.map(({ taxRate, tax, originalTax, vorsteuerAnteil }) => ({
      taxRate,
      vorsteuerAnteil,
      // Schuldest du die Steuer selbst, rechnet OpenBuch sie immer und lehnt eine genannte ab
      ...(beleg.reverseCharge ? {} : { tax: originalTax ?? tax }),
    })),
  };
}

function betraege(beleg: Beleg, { kategorie: neu, positionen }: Eingabe) {
  if (neu && positionen) throw new McpError("Nenne entweder „kategorie“ für alle Positionen oder „positionen“ mit je einer Kategorie.");
  if (!neu && !positionen) return {};
  const lines = positionen?.map((p) => ({
    category: p.kategorie,
    description: p.bezeichnung ?? "",
    taxRate: festkomma(p.steuersatz, 2),
    net: festkomma(p.netto, 2),
  }));
  return { ...(neu ? mitKategorie(beleg, neu) : { lines }), ...(beleg.currency === "EUR" ? {} : { currency: beleg.currency }) };
}

async function ergaenzen(eingabe: Eingabe, context: WriteToolContext) {
  const params = { id: eingabe.id };
  const { antwort: beleg } = await rufe<Beleg>(context, "GET /belege/{id}", { body: undefined, params });
  const url = link(`/belege/${beleg.id}`);
  if (beleg.booked) throw new McpError(`Der Beleg ist gebucht und lässt sich nicht mehr ändern: ${url}`);
  const angaben = genannte({
    note: eingabe.notiz,
    supplierName: eingabe.lieferant,
    invoiceNumber: eingabe.belegnummer,
    documentDate: eingabe.belegdatum,
    dueDate: eingabe.faellig,
    serviceFrom: eingabe.leistungVon,
    serviceTo: eingabe.leistungBis,
    ...betraege(beleg, eingabe),
  });
  if (Object.keys(angaben).length === 0) throw new McpError("Keine Änderung genannt.");
  const body = { version: beleg.version, ...angaben };
  const { antwort: danach } = await rufe<Beleg>(context, "PATCH /belege/{id}", { body, params }, { namen: NAMEN });
  return {
    id: danach.id,
    lieferant: danach.supplierName || null,
    belegnummer: danach.invoiceNumber || null,
    belegdatum: danach.documentDate,
    waehrung: danach.currency,
    positionen: danach.lines.map((l) => ({
      kategorie: l.category,
      bezeichnung: l.description,
      steuersatz: l.taxRate / 100,
      netto: euro(l.originalNet ?? l.net),
    })),
    offenePunkte: danach.issues,
    hinweis: "Nicht gebucht: Prüfen und Buchen macht der Nutzer unter dem Link.",
    link: url,
  };
}

export const BELEG_TOOLS: readonly McpWriteTool[] = [
  writeTool({
    name: "beleg_ergaenzen",
    title: "Beleg ergänzen",
    description:
      `Kategorie, Notiz, Lieferant, Nummer, Daten oder Positionen eines ungebuchten Belegs eintragen. ${NUR_AUF_WUNSCH} Lies ihn vorher mit „beleg“. ` +
      "Nur genannte Felder ändern sich. Trag nur ein, was der Beleg oder der Nutzer sagt. Bucht nichts.",
    scope: "haben:belege",
    schreibt: "aendern",
    input: { id: z.uuid().describe("ID des Belegs, das Ende seines Links aus „belege“"), ...felder },
    run: ergaenzen,
  }),
  writeTool({
    name: "beleg_upload_link",
    title: "Link zum Hochladen von Belegen",
    description:
      `Einen Link erstellen, über den der Nutzer Belege hochlädt, auch vom Handy und ohne Anmeldung. ${NUR_AUF_WUNSCH} Er gilt 30 Minuten; wer ihn hat, ` +
      "kann hochladen, aber nichts sehen: Gib ihn nur dem Nutzer. Ein zweiter Aufruf mit derselben Kennung liefert denselben Link und was " +
      "inzwischen angekommen ist. Die Belege stehen als „Zu prüfen“ in OpenBuch.",
    scope: "haben:belege",
    schreibt: "anlegen",
    input: {
      kennung: kennung.describe("Eigene, eindeutige Kennung für diesen Link; dieselbe zeigt später, welche Belege ankamen"),
      dateien: z.number().int().min(1).max(20).default(10).describe("So viele Dateien nimmt der Link an"),
    },
    run: async ({ kennung: name, dateien }, { access }) => {
      const upload = await uploadLinkAnlegen(tokenActor(access), access.tokenId, name, dateien);
      const abgelaufen = upload.expiresAt <= new Date();
      return {
        neuAngelegt: upload.neu,
        link: abgelaufen ? null : `${link("/hochladen")}#${uploadToken(upload.id)}`,
        gueltigBis: upload.expiresAt.toISOString(),
        nochFrei: upload.dateien - upload.verbraucht,
        ...(abgelaufen ? { hinweis: "Der Link ist abgelaufen. Nimm für einen neuen eine andere Kennung." } : {}),
        belege: (await uploadBelegeVon(upload.id)).map(({ id, ...b }) => ({ id, ...b, lieferant: b.lieferant || null, link: link(`/belege/${id}`) })),
      };
    },
  }),
];
