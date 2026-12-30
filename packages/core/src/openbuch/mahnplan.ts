import { z } from "zod";
import { type CustomerType, DUNNING_LEVELS, type DunningLevel, MAX_DUNNING_DAYS, MAX_DUNNING_FEE } from "../dunning.ts";
import { inCents } from "../einheit-schema.ts";
import { addDays, naechsterWerktag } from "../holidays.ts";
import type { Kundenart } from "../kundenart.ts";
import type { Cents } from "../money.ts";
import { ERINNERUNG_TAGE_VORGABE } from "../zahlungserinnerung.ts";

/*
 * Mahnplan: welche Stufe wann dran ist, was sie kostet und ob sie auf eine Freigabe wartet oder von selbst hinausgeht. Er gilt für
 * die Firma, ein Kunde kann einen eigenen haben. Die Zahlungserinnerung ist immer kostenlos: Kosten der Mahnung, die erst in
 * Verzug setzt, sind kein Verzugsschaden (§ 280 Abs. 2, § 286 BGB).
 */

export const MAHN_MODI = ["aus", "vorbereiten", "automatisch"] as const;
export type MahnModus = (typeof MAHN_MODI)[number];

export const MAHN_MODUS_TEXT: Record<MahnModus, string> = {
  aus: "nicht im Mahnlauf",
  vorbereiten: "zur Freigabe vorbereiten",
  automatisch: "automatisch senden",
};

/** So viele Mahnungen gehen höchstens in einer E-Mail an denselben Kunden */
export const MAHNUNGEN_JE_MAIL = 10;

/** Was je E-Mail zusammen hinausgeht: alles an denselben Kunden, höchstens so viel, wie in eine E-Mail passt */
export function jeMahnmail<T extends { gruppe: string }>(auswahl: readonly T[]): T[][] {
  return [...new Set(auswahl.map((e) => e.gruppe))].flatMap((gruppe) => {
    const g = auswahl.filter((e) => e.gruppe === gruppe);
    return Array.from({ length: Math.ceil(g.length / MAHNUNGEN_JE_MAIL) }, (_, i) => g.slice(i * MAHNUNGEN_JE_MAIL, (i + 1) * MAHNUNGEN_JE_MAIL));
  });
}

/** Tage nach Ablauf der letzten Frist, bis die nächste Stufe dran ist, solange nichts anderes eingestellt ist */
export const MAHNABSTAND_VORGABE = 7;

const tage = z.number().int().min(1).max(MAX_DUNNING_DAYS).nullable();
const stufe = z.object({
  modus: z.enum(MAHN_MODI),
  /** Stufe 1: Tage nach der Fälligkeit, danach Tage nach Ablauf der Frist der letzten Mahnung; null = Vorgabe */
  tage,
  /** Neue Zahlungsfrist in Tagen; null = wie in den Firmendaten */
  frist: tage,
  /** null = Gebühr der Stufe aus den Firmendaten */
  gebuehr: inCents(z.number().int().min(0).max(MAX_DUNNING_FEE)).nullable(),
  zinsen: z.boolean(),
  /** 40 € nach § 288 Abs. 5 BGB, nur gegenüber Unternehmen */
  pauschale: z.boolean(),
});

export const mahnplanSchema = z.object({
  stufen: z.object({ "1": stufe, "2": stufe, "3": stufe }),
  /** `vereinbart`: Das Zahlungsziel steht im Vertrag, der Verzug beginnt mit der Fälligkeit (§ 286 Abs. 2 Nr. 1 und 2 BGB) */
  verzug: z.enum(["gesetz", "vereinbart"]),
});

export type Mahnstufenplan = z.output<typeof stufe>;
export type Mahnplan = z.output<typeof mahnplanSchema>;

const AUS: Mahnstufenplan = { modus: "aus", tage: null, frist: null, gebuehr: null, zinsen: false, pauschale: false };
export const MAHNPLAN_AUS: Mahnplan = { stufen: { "1": AUS, "2": AUS, "3": AUS }, verzug: "gesetz" };

const STUFEN = [1, 2, 3] as const;

/** Eine Stufe ohne die davor bleibt stehen: Die Letzte Mahnung folgt nur auf eine 1. Mahnung */
export function mahnplanLuecke(plan: Mahnplan): string | null {
  const an = STUFEN.filter((s) => plan.stufen[s].modus !== "aus");
  const luecke = an.find((s) => s > 1 && plan.stufen[(s - 1) as 1 | 2].modus === "aus");
  if (luecke === undefined) return null;
  return `„${DUNNING_LEVELS[luecke].label}“ folgt nur auf „${DUNNING_LEVELS[(luecke - 1) as DunningLevel].label}“. Diese Stufe erstellst du dann von Hand.`;
}

/** Eine Stufe mit allen Werten, wie sie für einen Kunden gilt */
export interface Mahnschritt {
  modus: MahnModus;
  tage: number;
  frist: number;
  gebuehr: Cents;
  zinsen: boolean;
  pauschale: boolean;
}

export interface GeltenderMahnplan {
  stufen: Record<DunningLevel, Mahnschritt>;
  verzug: Mahnplan["verzug"];
}

interface Mahnwesen {
  fees: Record<"1" | "2" | "3", Cents>;
  deadlineDays: number;
  reminderAfterDays?: number | undefined;
}

/**
 * Plan für einen Kunden: sein eigener, sonst der der Firma. `erinnern` ist der Schalter „Zahlungserinnerungen vorbereiten“ am
 * Kontakt; er nimmt die erste Stufe auch dann in den Lauf, wenn die Firma sie nicht vorbereiten lässt.
 */
export function geltenderMahnplan(
  einstellungen: Mahnwesen,
  { firma, kunde, erinnern }: { firma: Mahnplan | null; kunde: Mahnplan | null; erinnern: boolean },
): GeltenderMahnplan {
  const plan = kunde ?? firma ?? MAHNPLAN_AUS;
  const schritt = (s: DunningLevel): Mahnschritt => {
    const eigene = plan.stufen[s];
    const vorgabe = kunde ? firma?.stufen[s].tage : null;
    return {
      modus: s === 1 && !kunde && erinnern && eigene.modus === "aus" ? "vorbereiten" : eigene.modus,
      tage: eigene.tage ?? (s === 1 ? (einstellungen.reminderAfterDays ?? ERINNERUNG_TAGE_VORGABE) : (vorgabe ?? MAHNABSTAND_VORGABE)),
      frist: eigene.frist ?? einstellungen.deadlineDays,
      gebuehr: s === 1 ? 0 : (eigene.gebuehr ?? einstellungen.fees[s]),
      zinsen: s !== 1 && eigene.zinsen,
      pauschale: s !== 1 && eigene.pauschale,
    };
  };
  return { stufen: { 1: schritt(1), 2: schritt(2), 3: schritt(3) }, verzug: plan.verzug };
}

export const imMahnlauf = (plan: GeltenderMahnplan): boolean => STUFEN.some((s) => plan.stufen[s].modus !== "aus");

/** Ob eine Stufe heute dran ist; `letzteFrist` ist die der letzten Mahnung */
export function stufeFaellig(
  level: DunningLevel,
  { tage: abstand }: Mahnschritt,
  seit: { faellig: string; letzteFrist: string | null },
  today: string,
): boolean {
  const ab = level === 1 ? seit.faellig : seit.letzteFrist;
  return ab !== null && addDays(ab, abstand) <= today;
}

/** Wer nicht eingeordnet ist, gilt wie ein Verbraucher: Pauschale und höherer Zins stehen nur gegenüber Unternehmen zu (§ 288 BGB) */
export const mahnKundenart = (kundenart: Kundenart): CustomerType =>
  kundenart === "privatperson" || kundenart === "ungeklaert" ? "verbraucher" : "geschaeftskunde";

/** Frist nach Fälligkeit und Zugang der Rechnung, mit der ein Schuldner ohne Mahnung in Verzug kommt (§ 286 Abs. 3 BGB) */
const VERZUG_OHNE_MAHNUNG_TAGE = 30;

/**
 * Letzter Tag, an dem der Kunde noch nicht im Verzug ist: Zinsen zählen ab dem Tag danach (§ 288 Abs. 1 BGB), Kosten und Pauschale
 * gibt es erst dann. null, solange kein Verzug eintritt.
 *
 * Ohne Mahnung nach 30 Tagen nur bei Unternehmen: Ein Verbraucher kommt so nur in Verzug, wenn die Rechnung darauf hinweist
 * (§ 286 Abs. 3 Satz 1 BGB), das weiß OpenBuch nicht. Bei ihm zählt die Frist der ersten Mahnung (§ 286 Abs. 1 BGB).
 */
export function letzterTagVorVerzug({
  faellig,
  zugang,
  kunde,
  verzug,
  ersteFrist,
  bundesland,
}: {
  faellig: string;
  /** Tag, an dem die Rechnung beim Kunden ankam; null = unbekannt */
  zugang: string | null;
  kunde: CustomerType;
  verzug: Mahnplan["verzug"];
  /** Zahlungsfrist der ersten Mahnung, die beim Kunden ankam */
  ersteFrist: string | null;
  bundesland: Parameters<typeof naechsterWerktag>[1];
}): string | null {
  if (verzug === "vereinbart") return naechsterWerktag(faellig, bundesland);
  const ohneMahnung = kunde === "geschaeftskunde" && zugang ? addDays(zugang > faellig ? zugang : faellig, VERZUG_OHNE_MAHNUNG_TAGE) : null;
  // Endet die Frist an einem Wochenende oder Feiertag, zahlt der Kunde am nächsten Werktag noch pünktlich (§ 193 BGB)
  const tage = [ohneMahnung, ersteFrist].flatMap((tag) => (tag ? [naechsterWerktag(tag, bundesland)] : []));
  return tage.toSorted()[0] ?? null;
}

const HINWEIS_KOSTEN = " einschließlich der unten aufgeführten Kosten";

/** Der Vorschlagstext der 1. Mahnung nennt Kosten; kommen keine dazu, entfällt der Halbsatz */
export const ohneKostenhinweis = (text: string): string => text.replace(HINWEIS_KOSTEN, "");
