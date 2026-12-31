import { type Bericht, type BerichtZeile, berichtCsv, DUNNING_LEVELS, type DunningLevel, formatEuro, ratenName } from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { eq, inArray } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import {
  istGeld,
  type OffenePostenSuche,
  type PostenArt,
  postenAlter,
  postenGruppen,
  standZuAdresse,
  zahlungsartText,
} from "../../../lib/offene-posten-auswahl.ts";
import { db, schema } from "../../db/index.ts";
import { heutigerKontakt } from "../../db/openbuch/kontakte.ts";
import { dunningsFor, importedDunnings } from "../rechnungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { belegZahlungen, type PostenZahlung, rechnungsZahlungen } from "./offene-posten-zahlungen.ts";
import { type OpenPosition, openPositions } from "./reports.ts";

/*
 * Offene-Posten-Liste je Geschäftspartner (AU-045 bis AU-050) mit Zahlungen und Mahnstufe, auch zu einem vergangenen Stichtag.
 * Was offen ist, rechnet allein openPositions; die Summe ist dieselbe wie unter Auswertungen.
 */

export interface OffenerPosten extends OpenPosition {
  contactId: string | null;
  /** Kunden- bzw. Lieferantennummer */
  partnerNummer: string;
  /** Eingegangenes oder gezahltes Geld, ohne Skonto und Verrechnung */
  gezahlt: number;
  letzteZahlung: string | null;
  zahlungen: PostenZahlung[];
  mahnstufe: DunningLevel | null;
}

export interface OffenePosten {
  art: PostenArt;
  stand: string;
  heute: string;
  posten: OffenerPosten[];
  /** Anforderungen, die noch keine Forderung sind, und Erstattungen aus Anzahlungen; nur im Hinweis */
  anzahlungen: { anforderungen: number; erstattungen: number };
}

type Partner = Map<string, { contactId: string | null; nummer: string | null }>;

async function kunden(ids: string[]): Promise<Partner> {
  if (ids.length === 0) return new Map();
  const { invoices, contacts } = schema;
  const zeilen = await db
    .select({ id: invoices.id, contactId: contacts.id, nummer: contacts.kundennummer })
    .from(invoices)
    .leftJoin(contacts, eq(contacts.id, heutigerKontakt(invoices.id, invoices.contactId)))
    .where(inArray(invoices.id, ids));
  return new Map(zeilen.map((z) => [z.id, z]));
}

async function lieferanten(ids: string[]): Promise<Partner> {
  if (ids.length === 0) return new Map();
  const { documents, contacts } = schema;
  const zeilen = await db
    .select({ id: documents.id, contactId: contacts.id, nummer: contacts.lieferantennummer })
    .from(documents)
    .leftJoin(contacts, eq(contacts.id, heutigerKontakt(documents.id, documents.supplierContactId)))
    .where(inArray(documents.id, ids));
  return new Map(zeilen.map((z) => [z.id, z]));
}

/** Höchste Mahnstufe bis zum Stand; bei Raten zählt nur, was nach der ersten fehlenden kam (rechnungen/mahnstufe.ts) */
async function mahnstufen(posten: readonly OpenPosition[], stand: string): Promise<Map<string, DunningLevel>> {
  const ids = [...new Set(posten.map((p) => p.id))];
  const [mahnungen, uebernommen] = await Promise.all([dunningsFor(ids), importedDunnings(ids)]);
  const abRate = new Map(
    posten
      .filter((p) => p.rate)
      .map((p) => [p.id, p.dueDate])
      .reverse() as [string, string][],
  );
  return new Map(
    ids.flatMap((id) => {
      const ab = abRate.get(id);
      const alt = ab ? undefined : uebernommen.get(id);
      const stufen = [
        ...mahnungen.filter((m) => m.invoiceId === id && !m.withdrawnAt && !m.nieGesendet && m.date <= stand && (!ab || m.date > ab)).map((m) => m.level),
        ...(alt && alt.date <= stand ? [alt.level] : []),
      ];
      return stufen.length > 0 ? [[id, Math.max(...stufen) as DunningLevel] as const] : [];
    }),
  );
}

export async function offenePosten(art: PostenArt, stichtag: string | undefined, heute: string): Promise<OffenePosten> {
  const stand = standZuAdresse(stichtag, heute) ?? heute;
  // Heute zählt wie in openPositions alles Erfasste, auch mit späterem Datum
  const bis = stand < heute ? stand : undefined;
  const offen = await openPositions(stand, { bis });
  const roh = art === "kunden" ? [...offen.receivables, ...offen.unbilledReceivables] : offen.payables;
  const ids = [...new Set(roh.map((p) => p.id))];
  const [partner, zahlungen, stufen] = await Promise.all([
    art === "kunden" ? kunden(ids) : lieferanten(ids),
    art === "kunden" ? rechnungsZahlungen(ids, bis) : belegZahlungen(ids, bis),
    art === "kunden" ? mahnstufen(roh, stand) : new Map<string, DunningLevel>(),
  ]);
  const gesehen = new Set<string>();
  return {
    art,
    stand,
    heute,
    posten: roh.map((p) => {
      // Zahlungen hängen an der Rechnung; bei Raten stehen sie einmal, an der ersten offenen
      const eigene = gesehen.has(p.id) ? [] : (zahlungen.get(p.id) ?? []);
      gesehen.add(p.id);
      const geld = eigene.filter(istGeld);
      return {
        ...p,
        contactId: partner.get(p.id)?.contactId ?? null,
        partnerNummer: partner.get(p.id)?.nummer ?? "",
        gezahlt: p.rate ? p.gross - p.open : geld.reduce((s, z) => s + z.betrag, 0),
        letzteZahlung: geld.at(-1)?.datum ?? null,
        zahlungen: eigene,
        mahnstufe: stufen.get(p.id) ?? null,
      };
    }),
    anzahlungen: { anforderungen: art === "kunden" ? offen.advanceRequestsTotal : 0, erstattungen: art === "kunden" ? offen.advanceRefundsTotal : 0 },
  };
}

const FILTER_TEXT = { ueberfaellig: "nur überfällige", offen: "nur noch nicht fällige" } as const;

/** Die gezeigte Liste als Bericht, mit denselben Gruppen wie die Seite */
export function offenePostenBericht({ art, stand, heute, posten }: OffenePosten, suche: OffenePostenSuche, firma: string): Bericht {
  const gruppen = postenGruppen(posten, suche);
  const gezeigt = gruppen.flatMap((g) => g.posten);
  const partner = art === "kunden" ? "Kunde" : "Lieferant";
  const summe = (wert: (p: OffenerPosten) => number, liste: readonly OffenerPosten[] = gezeigt) => liste.reduce((s, p) => s + wert(p), 0);
  const zeilen = gruppen.flatMap((g): BerichtZeile[] => [
    {
      art: "gruppe",
      zellen: [
        [g.name, g.nummer].filter(Boolean).join(" · "),
        null,
        null,
        null,
        summe((p) => p.gross, g.posten),
        summe((p) => p.gezahlt, g.posten),
        null,
        g.offen,
        null,
      ],
    },
    ...g.posten.flatMap((p): BerichtZeile[] => [
      {
        zellen: [
          p.rate ? `${p.number} (${ratenName(p.rate)})` : p.number,
          formatDate(p.date),
          formatDate(p.dueDate),
          p.daysOverdue > 0 ? String(p.daysOverdue) : null,
          p.gross,
          p.gezahlt,
          p.letzteZahlung && formatDate(p.letzteZahlung),
          p.open,
          p.mahnstufe && DUNNING_LEVELS[p.mahnstufe].label,
        ],
      },
      ...(suche.zahlungen ? p.zahlungen : []).map(
        (z): BerichtZeile => ({
          art: "unter",
          zellen: [[zahlungsartText(z), z.text].filter(Boolean).join(" · "), null, null, null, null, z.betrag, formatDate(z.datum), null, null],
        }),
      ),
    ]),
  ]);
  const alter = postenAlter(gezeigt);
  return {
    titel: `Offene Posten der ${art === "kunden" ? "Kunden" : "Lieferanten"} am ${formatDate(stand)}`,
    firma,
    quer: true,
    kopf: [
      ["Offen", `${formatEuro(summe((p) => p.open))} in ${gezeigt.length} Posten`],
      ["Überfällig", formatEuro(alter.slice(1).reduce((s, a) => s + a.betrag, 0))],
      ...(suche.faelligkeit ? [["Auswahl", FILTER_TEXT[suche.faelligkeit]] as [string, string]] : []),
      ...(suche.suche ? [["Suche", suche.suche] as [string, string]] : []),
    ],
    tabellen: [
      {
        titel: "Nach Fälligkeit",
        spalten: [{ titel: "Fällig seit" }, { titel: "Posten", rechts: true, breite: "8em" }, { titel: "Offen", rechts: true, breite: "12em" }],
        zeilen: alter.map((a) => ({ zellen: [a.label, String(a.anzahl), a.betrag] })),
      },
      {
        titel: partner === "Kunde" ? "Rechnungen je Kunde" : "Belege je Lieferant",
        leer: "Keine offenen Posten.",
        spalten: [
          { titel: `${partner} / Nummer` },
          { titel: "Datum", breite: "7em" },
          { titel: "Fällig", breite: "7em" },
          { titel: "Tage überfällig", rechts: true, breite: "7em" },
          { titel: "Betrag", rechts: true, breite: "9em" },
          { titel: "Gezahlt", rechts: true, breite: "9em" },
          { titel: "Letzte Zahlung", breite: "8em" },
          { titel: "Offen", rechts: true, breite: "9em" },
          { titel: "Mahnstufe", breite: "11em" },
        ],
        zeilen:
          gezeigt.length === 0
            ? []
            : [
                ...zeilen,
                { art: "summe", zellen: ["Gesamt", null, null, null, summe((p) => p.gross), summe((p) => p.gezahlt), null, summe((p) => p.open), null] },
              ],
      },
    ],
    hinweise: [
      `Beträge in Euro, brutto. ${stand < heute ? "Zahlungen und Belege nach dem Stand zählen nicht. " : ""}„Gezahlt“ enthält nur Geld; Skonto, Ausbuchungen und Verrechnungen mindern den offenen Betrag zusätzlich.`,
    ],
  };
}

export async function offenePostenDatei(format: "csv" | "pdf", suche: OffenePostenSuche, heute: string) {
  const daten = await offenePosten(suche.art ?? "kunden", suche.stand, heute);
  const { name: firma } = await loadCompany();
  const bericht = offenePostenBericht(daten, suche, firma);
  const filename = companyFilename(`Offene-Posten-${daten.art === "kunden" ? "Kunden" : "Lieferanten"}-${daten.stand}`, firma, format);
  return format === "csv" ? { format, csv: berichtCsv(bericht), filename } : { format, pdf: await buildBerichtPdf(bericht, heute), filename };
}
