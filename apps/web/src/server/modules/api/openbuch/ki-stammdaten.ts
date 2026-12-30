import { exactOf, ITEM_NUMBER_MAX, LINE_DETAIL_MAX, LINE_UNIT_PRICE_MAX, unitPriceFields } from "@haben/core";
import { z } from "zod";
import { link, McpError, type McpWriteTool, tokenActor, writeTool, type WriteToolContext } from "../../mcp/index.ts";
import { getContact, listArticles, listContacts, loadCompany, type Contact } from "../../stammdaten/index.ts";
import { NUR_AUF_WUNSCH } from "../ki-entwuerfe.ts";
import { dezimal, festkomma, genannte, kennung, STEUERSAETZE } from "../ki-entwuerfe-eingabe.ts";
import { type Namen, rufe } from "./ki-aufruf.ts";
import { kontaktVorschlagen, VORSCHLAG_FELDER } from "./kontakt-vorschlaege.ts";

/*
 * Kontakte und Katalogartikel vom KI-Assistenten, je mit eigenem Recht (haben:kontakte, haben:artikel). Bankverbindung,
 * Steuernummer, Besteuerung und Zahlungsziel eines Kontakts gibt es hier nicht: An ihnen hängen Überweisungen und Steuer.
 * Eine neue E-Mail oder Anschrift an einem vorhandenen Kontakt ist nur ein Vorschlag (kontakt-vorschlaege.ts).
 */

const ROLLEN = { kunde: [true, false], lieferant: [false, true], beides: [true, true] } as const;

const kontaktFelder = {
  rolle: z.enum(["kunde", "lieferant", "beides"]).optional().describe("Vorgabe beim Anlegen: kunde"),
  adresszusatz: z.string().max(100).optional().describe("Abteilung, c/o oder Gebäude"),
  strasse: z.string().max(200).optional().describe("Straße und Hausnummer"),
  plz: z.string().max(10).optional(),
  ort: z.string().max(100).optional(),
  land: z.string().length(2).optional().describe("Ländercode wie DE oder AT, Vorgabe beim Anlegen: DE"),
  email: z.string().max(1000).optional().describe("Eine oder mehrere Adressen, durch Komma getrennt; dorthin gehen Rechnungen"),
  telefon: z.string().max(100).optional(),
  ustId: z.string().max(20).optional().describe("USt-IdNr. ohne Leerzeichen, etwa DE123456789"),
};
type KontaktEingabe = z.output<z.ZodObject<typeof kontaktFelder>> & { name?: string };

function kontaktBody({ rolle, ...felder }: KontaktEingabe) {
  const [isCustomer, isSupplier] = rolle ? ROLLEN[rolle] : [];
  return genannte({ ...felder, isCustomer, isSupplier });
}

const KONTAKT_NAMEN: Namen = { isCustomer: "rolle", isSupplier: "rolle" };
type KontaktAntwort = Pick<
  Contact,
  "id" | "name" | "kundennummer" | "adresszusatz" | "strasse" | "plz" | "ort" | "land" | "ustId" | "isCustomer" | "isSupplier"
>;

/** Wie das Werkzeug kontakte, also ohne E-Mail und Telefon: Was der Assistent liest, geht an den Anbieter des Modells */
const kontaktAusgabe = (k: KontaktAntwort) => ({
  id: k.id,
  name: k.name,
  kundennummer: k.kundennummer || null,
  anschrift: { adresszusatz: k.adresszusatz || null, strasse: k.strasse || null, plz: k.plz || null, ort: k.ort || null, land: k.land },
  ustId: k.ustId || null,
  kunde: k.isCustomer,
  lieferant: k.isSupplier,
  link: link(`/kontakte/${k.id}`),
});

const gleicherName = (a: string, b: string) => a.trim().toLocaleLowerCase("de") === b.trim().toLocaleLowerCase("de");

async function kontaktAnlegen(
  { kennung: einmal, auchBeiGleichemNamen, ...felder }: KontaktEingabe & { kennung: string; name: string; auchBeiGleichemNamen?: boolean },
  context: WriteToolContext,
) {
  const vorher = async () => {
    const gleiche = (await listContacts(true)).filter((k) => gleicherName(k.name, felder.name));
    if (gleiche.length === 0 || auchBeiGleichemNamen) return;
    const liste = gleiche.map((k) => `${k.id}${k.archivedAt ? " (archiviert)" : ""}`).join(", ");
    throw new McpError(`„${felder.name}“ gibt es schon: ${liste}. Nimm diesen Kontakt, oder frag den Nutzer und setz auchBeiGleichemNamen.`);
  };
  const { antwort, neu } = await rufe<KontaktAntwort>(context, "POST /kontakte", { body: kontaktBody(felder) }, { namen: KONTAKT_NAMEN, einmal, vorher });
  return { neuAngelegt: neu, ...kontaktAusgabe(antwort) };
}

async function kontaktAendern({ id, ...felder }: KontaktEingabe & { id: string }, context: WriteToolContext) {
  const alle = Object.entries(kontaktBody(felder));
  if (alle.length === 0) throw new McpError("Keine Änderung genannt.");
  const kontakt = (await getContact(id))?.contact;
  if (!kontakt) throw new McpError("Kontakt nicht gefunden. Such ihn mit „kontakte“.");
  const body = Object.fromEntries(alle.filter(([feld]) => !(feld in VORSCHLAG_FELDER)));
  const antwort =
    Object.keys(body).length === 0
      ? kontakt
      : (await rufe<KontaktAntwort>(context, "PATCH /kontakte/{id}", { body, params: { id } }, { namen: KONTAKT_NAMEN })).antwort;
  const vorgeschlagen = await kontaktVorschlagen(
    tokenActor(context.access),
    context.access.tokenId,
    kontakt,
    Object.fromEntries(alle.filter(([feld]) => feld in VORSCHLAG_FELDER)),
  );
  return {
    geaendert: Object.keys(felder).filter((feld) => !(feld in VORSCHLAG_FELDER)),
    vorgeschlagen,
    ...(vorgeschlagen.length > 0 ? { hinweis: "E-Mail und Anschrift sind noch unverändert. Der Nutzer übernimmt den Vorschlag am Kontakt in OpenBuch." } : {}),
    ...kontaktAusgabe(antwort),
  };
}

const artikelFelder = {
  beschreibung: z.string().max(LINE_DETAIL_MAX).optional().describe("Mehrzeiliger Text, der mit dem Artikel in die Position kommt"),
  einheit: z.string().trim().min(1).max(10).optional().describe("Std., Tag, Monat, Stk., Psch., km oder eine eigene Einheit aus OpenBuch"),
  preise: z.enum(["netto", "brutto"]).optional().describe("Ob der Einzelpreis die Umsatzsteuer enthält; Vorgabe beim Anlegen: netto"),
  steuersatz: z
    .union([z.literal(19), z.literal(7), z.literal(0)])
    .optional()
    .describe("Umsatzsteuer in Prozent, Vorgabe beim Anlegen: 19, bei Kleinunternehmern 0"),
  art: z.enum(["produkt", "dienstleistung"]).optional().describe("Ohne Angabe nach der Einheit"),
};
const einzelpreis = dezimal(4, "Einzelpreis in Euro mit höchstens vier Nachkommastellen")
  .refine((preis) => Math.abs(preis) <= LINE_UNIT_PRICE_MAX / 100, "Einzelpreis zu groß")
  .describe("Einzelpreis in Euro");
const artikelnummer = z.string().trim().min(1).max(ITEM_NUMBER_MAX).describe("Artikelnummer, je Nummer gibt es einen Artikel");
const bezeichnung = z.string().trim().min(1).max(500).describe("Bezeichnung, eine Zeile");

type ArtikelEingabe = z.output<z.ZodObject<typeof artikelFelder>> & { artikelnummer?: string; bezeichnung?: string; einzelpreis?: number };

const ARTIKEL_NAMEN: Namen = {
  number: "artikelnummer",
  description: "bezeichnung",
  detail: "beschreibung",
  unit: "einheit",
  unitPrice: "einzelpreis",
  unitPriceExact: "einzelpreis",
  priceIncludesTax: "preise",
  taxRate: "steuersatz",
  kind: "art",
};

const artikelBody = (a: ArtikelEingabe) =>
  genannte({
    number: a.artikelnummer,
    description: a.bezeichnung,
    detail: a.beschreibung,
    unit: a.einheit,
    ...(a.einzelpreis === undefined ? {} : unitPriceFields(festkomma(a.einzelpreis, 4)!)),
    priceIncludesTax: a.preise && a.preise === "brutto",
    taxRate: a.steuersatz === undefined ? undefined : STEUERSAETZE[a.steuersatz],
    kind: a.art,
  });

type ArtikelAntwort = Awaited<ReturnType<typeof listArticles>>[number];

const artikelAusgabe = (a: ArtikelAntwort) => ({
  artikelnummer: a.number || null,
  bezeichnung: a.description,
  beschreibung: a.detail || null,
  einheit: a.unit,
  einzelpreis: exactOf(a) / 10_000,
  preise: a.priceIncludesTax ? "brutto" : "netto",
  steuersatz: a.taxRate / 100,
  art: a.kind,
  link: link("/artikel"),
});

async function artikelAendern(
  { artikelnummer: nummer, neueArtikelnummer, ...felder }: ArtikelEingabe & { neueArtikelnummer?: string },
  context: WriteToolContext,
) {
  const body = artikelBody({ ...felder, artikelnummer: neueArtikelnummer });
  if (Object.keys(body).length === 0) throw new McpError("Keine Änderung genannt.");
  const treffer = (await listArticles({ archived: true })).filter((a) => a.number === nummer);
  if (treffer.length !== 1) {
    throw new McpError(treffer.length === 0 ? `Einen Artikel „${nummer}“ gibt es nicht. Such ihn mit „artikel“.` : `„${nummer}“ steht an mehreren Artikeln.`);
  }
  const { antwort } = await rufe<ArtikelAntwort>(context, "PATCH /artikel/{id}", { body, params: { id: treffer[0]!.id } }, { namen: ARTIKEL_NAMEN });
  return artikelAusgabe(antwort);
}

const neueKennung = (was: string) =>
  kennung.describe(`Eigene, eindeutige Kennung für diesen Aufruf. Ein zweiter mit derselben Kennung legt nichts an, sondern liefert ${was} vom ersten`);

export const STAMMDATEN_TOOLS: readonly McpWriteTool[] = [
  writeTool({
    name: "kontakt_anlegen",
    title: "Kontakt anlegen",
    description:
      `Kunden oder Lieferanten anlegen. ${NUR_AUF_WUNSCH} Such ihn vorher mit „kontakte“. Bankverbindung, Steuernummer, Besteuerung und Zahlungsziel ` +
      "trägt der Nutzer in OpenBuch ein. Erfinde keine Angaben; was fehlt, bleibt leer.",
    scope: "haben:kontakte",
    schreibt: "anlegen",
    input: {
      kennung: neueKennung("den Kontakt"),
      name: z.string().trim().min(1).max(200).describe("Firma oder Name der Person"),
      ...kontaktFelder,
      auchBeiGleichemNamen: z.boolean().optional().describe("Erst nach Rückfrage: legt an, obwohl es den Namen schon gibt"),
    },
    run: kontaktAnlegen,
  }),
  writeTool({
    name: "kontakt_aendern",
    title: "Kontakt ändern",
    description:
      `Name, Rolle, Anschrift, E-Mail, Telefon oder USt-IdNr. eines Kontakts ändern. ${NUR_AUF_WUNSCH} Nur genannte Felder ändern sich, ein leerer Text ` +
      "leert das Feld. E-Mail und Anschrift ändern sich erst, wenn der Nutzer den Vorschlag am Kontakt in OpenBuch übernimmt; sag ihm das mit dem Link. " +
      "Festgeschriebene Belege behalten den alten Stand. Bankverbindung, Steuer und Zahlungsziel ändert nur der Nutzer in OpenBuch.",
    scope: "haben:kontakte",
    schreibt: "aendern",
    input: { id: z.uuid().describe("ID aus dem Werkzeug „kontakte“"), name: z.string().trim().min(1).max(200).optional(), ...kontaktFelder },
    run: kontaktAendern,
  }),
  writeTool({
    name: "artikel_anlegen",
    title: "Artikel anlegen",
    description: `Artikel oder Leistung in den Katalog aufnehmen. ${NUR_AUF_WUNSCH} Such vorher mit „artikel“, ob es ihn schon gibt.`,
    scope: "haben:artikel",
    schreibt: "anlegen",
    input: { kennung: neueKennung("den Artikel"), artikelnummer, bezeichnung, ...artikelFelder, einheit: artikelFelder.einheit.unwrap(), einzelpreis },
    run: async ({ kennung: einmal, ...felder }, context) => {
      const steuersatz = (await loadCompany()).kleinunternehmer ? 0 : 19;
      const body = artikelBody({ preise: "netto", steuersatz, ...felder });
      const { antwort, neu } = await rufe<ArtikelAntwort>(context, "POST /artikel", { body }, { namen: ARTIKEL_NAMEN, einmal });
      return { neuAngelegt: neu, ...artikelAusgabe(antwort) };
    },
  }),
  writeTool({
    name: "artikel_aendern",
    title: "Artikel ändern",
    description:
      `Einen Artikel im Katalog ändern, gefunden über seine Nummer. ${NUR_AUF_WUNSCH} Nur genannte Felder ändern sich. Belege und Entwürfe behalten ihren ` +
      "Preis; ohne „preise“ gilt der neue Einzelpreis netto oder brutto wie bisher.",
    scope: "haben:artikel",
    schreibt: "aendern",
    input: {
      artikelnummer,
      neueArtikelnummer: artikelnummer.optional().describe("Nur zum Umbenennen"),
      bezeichnung: bezeichnung.optional(),
      ...artikelFelder,
      einzelpreis: einzelpreis.optional(),
    },
    run: artikelAendern,
  }),
];
