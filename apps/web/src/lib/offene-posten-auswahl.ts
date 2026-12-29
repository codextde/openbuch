import { type Cents, WRITE_OFF_KINDS } from "@haben/core";
import { z } from "zod/mini";
import type { OffenerPosten, PostenZahlung } from "../server/modules/auswertungen/index.ts";

/*
 * Auswahl von Auswertungen › Offene Posten in der Adresse, für die Seite und den Export (/api/auswertungen/offene-posten/<format>)
 * gleich: So stehen in der Datei dieselben Gruppen in derselben Reihenfolge wie auf der Seite.
 */

export const POSTEN_ART = ["kunden", "lieferanten"] as const;
export type PostenArt = (typeof POSTEN_ART)[number];
export const POSTEN_FILTER = ["ueberfaellig", "offen"] as const;
export const POSTEN_SPALTEN = ["name", "offen", "faellig"] as const;
export type PostenSpalte = (typeof POSTEN_SPALTEN)[number];

export const offenePostenSuche = z.object({
  art: z.optional(z.enum(POSTEN_ART)),
  /** Stichtag in der Vergangenheit; ohne ihn gilt heute */
  stand: z.optional(z.iso.date()),
  /** Nur überfällige oder nur noch nicht fällige Posten */
  faelligkeit: z.optional(z.enum(POSTEN_FILTER)),
  /** Der Router liest `?suche=2026` als Zahl */
  suche: z.optional(z.pipe(z.pipe(z.union([z.string(), z.number()]), z.transform(String)), z.string().check(z.maxLength(100)))),
  sort: z.optional(z.enum(POSTEN_SPALTEN)),
  dir: z.optional(z.enum(["auf", "ab"])),
  zahlungen: z.optional(z.literal("ja")),
});

export type OffenePostenSuche = z.infer<typeof offenePostenSuche>;

/** Ein Stichtag ab heute heißt „heute“: Künftige Zahlungen kennt niemand */
export const standZuAdresse = (stand: string | undefined, heute: string): string | undefined => (stand && stand < heute ? stand : undefined);

export const istGeld = (z: PostenZahlung) => z.art === "bank" || z.art === "bar" || z.art === "privat";

export const zahlungsartText = ({ art }: PostenZahlung): string =>
  art === "bank" ? "Bank" : art === "bar" ? "Bar" : art === "privat" ? "Privat" : art === "verrechnung" ? "Verrechnung" : WRITE_OFF_KINDS[art];

export interface PostenGruppe {
  key: string;
  contactId: string | null;
  nummer: string;
  name: string;
  posten: OffenerPosten[];
  offen: Cents;
  ueberfaellig: Cents;
  /** Früheste Fälligkeit */
  faellig: string;
}

const summe = (posten: readonly OffenerPosten[]) => posten.reduce((s, p) => s + p.open, 0);
const istUeberfaellig = (p: OffenerPosten) => p.daysOverdue > 0;

export const ersteRichtung = (spalte: PostenSpalte): "auf" | "ab" => (spalte === "offen" ? "ab" : "auf");

/** Posten je Geschäftspartner, gefiltert und sortiert; ohne Kontakt zählt der Name */
export function postenGruppen(
  posten: readonly OffenerPosten[],
  { faelligkeit, suche, sort = "name", dir = ersteRichtung(sort) }: Pick<OffenePostenSuche, "faelligkeit" | "suche" | "sort" | "dir">,
): PostenGruppe[] {
  const text = suche?.trim().toLowerCase() ?? "";
  const passt = (p: OffenerPosten) =>
    (!faelligkeit || istUeberfaellig(p) === (faelligkeit === "ueberfaellig")) &&
    (!text || [p.party, p.number, p.partnerNummer].some((wert) => wert.toLowerCase().includes(text)));
  const gruppen = new Map<string, OffenerPosten[]>();
  for (const p of posten.filter(passt)) {
    const key = p.contactId ?? `name:${p.party}`;
    const bisher = gruppen.get(key);
    if (bisher) bisher.push(p);
    else gruppen.set(key, [p]);
  }
  const richtung = dir === "auf" ? 1 : -1;
  return [...gruppen]
    .map(([key, liste]) => ({
      key,
      contactId: liste[0]!.contactId,
      nummer: liste[0]!.partnerNummer,
      name: liste[0]!.party,
      posten: liste.toSorted((a, b) => a.dueDate.localeCompare(b.dueDate) || a.number.localeCompare(b.number)),
      offen: summe(liste),
      ueberfaellig: summe(liste.filter(istUeberfaellig)),
      faellig: liste.map((p) => p.dueDate).sort()[0]!,
    }))
    .sort((a, b) => {
      const nachName = a.name.localeCompare(b.name, "de") || a.key.localeCompare(b.key);
      if (sort === "offen") return richtung * (a.offen - b.offen) || nachName;
      if (sort === "faellig") return richtung * a.faellig.localeCompare(b.faellig) || nachName;
      return richtung * nachName;
    });
}

export interface PostenAlter {
  label: string;
  betrag: Cents;
  anzahl: number;
}

const STUFEN: { label: string; passt: (tage: number) => boolean }[] = [
  { label: "Noch nicht fällig", passt: (t) => t <= 0 },
  { label: "1 bis 30 Tage", passt: (t) => t >= 1 && t <= 30 },
  { label: "31 bis 60 Tage", passt: (t) => t >= 31 && t <= 60 },
  { label: "Über 60 Tage", passt: (t) => t > 60 },
];

/** Offene Beträge nach Tagen über der Fälligkeit; die Summe der Stufen ist der offene Betrag */
export const postenAlter = (posten: readonly OffenerPosten[]): PostenAlter[] =>
  STUFEN.map(({ label, passt }) => {
    const liste = posten.filter((p) => passt(p.daysOverdue));
    return { label, betrag: summe(liste), anzahl: liste.length };
  });

export function offenePostenExportAdresse(format: "csv" | "pdf", suche: OffenePostenSuche): string {
  const params = new URLSearchParams(Object.entries(suche).flatMap(([key, wert]) => (wert ? [[key, String(wert)]] : [])));
  return `/api/auswertungen/offene-posten/${format}${params.size > 0 ? `?${params}` : ""}`;
}
