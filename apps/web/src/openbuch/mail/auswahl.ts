import type { VersandDateien } from "../../server/modules/rechnungen/index.ts";

/** Eine Datei im Versandformular; `vorlage` nennt die benannte Vorlage, zu der sie gehört, null jede E-Mail der Art */
export interface Dateizeile {
  art: "datei" | "unterlage";
  id: string;
  filename: string;
  size: number;
  gewaehlt: boolean;
  vorlage?: string | null;
  /** Geplante Unterlage, die du nicht sehen darfst: Sie geht mit */
  fest?: boolean;
}

const ausVorlage = (angebot: VersandDateien, templateId: string | null, gewaehlt: boolean): Dateizeile[] =>
  angebot.vorlagen
    .filter((d) => d.templateId === templateId)
    .map(({ id, filename, size }) => ({ art: "datei", id, filename, size, gewaehlt, vorlage: templateId }));

/** Beim Öffnen: die Anhänge der Art angehakt; bei einem geplanten Versand seine Dateien, die übrigen ohne Haken */
export function anfang(angebot: VersandDateien): Dateizeile[] {
  const { geplant } = angebot;
  if (!geplant) return ausVorlage(angebot, null, true);
  const ids = new Set(geplant.dateien.map((d) => d.id));
  return [...geplant.dateien.map((d) => ({ ...d, gewaehlt: true })), ...ausVorlage(angebot, null, false).filter((d) => !ids.has(d.id))];
}

/** Andere Vorlage gewählt: ihre Anhänge kommen dazu, die der vorigen fallen weg, alles andere bleibt */
export function nachVorlagenwechsel(zeilen: readonly Dateizeile[], angebot: VersandDateien, templateId: string | null): Dateizeile[] {
  const bleibt = zeilen.filter((z) => !z.vorlage);
  if (templateId === null) return bleibt;
  const ids = new Set(bleibt.map((z) => z.id));
  return [...bleibt, ...ausVorlage(angebot, templateId, true).filter((z) => !ids.has(z.id))];
}

export const umgeschaltet = (zeilen: readonly Dateizeile[], id: string, gewaehlt: boolean) => zeilen.map((z) => (z.id === id ? { ...z, gewaehlt } : z));

/** Eine Unterlage oder hochgeladene Datei dazu; steht sie schon da, bekommt sie nur den Haken */
export const dazu = (zeilen: readonly Dateizeile[], neu: Omit<Dateizeile, "gewaehlt">): Dateizeile[] =>
  zeilen.some((z) => z.id === neu.id) ? umgeschaltet(zeilen, neu.id, true) : [...zeilen, { ...neu, gewaehlt: true }];

export const dateiwahl = (zeilen: readonly Dateizeile[]) => zeilen.filter((z) => z.gewaehlt).map(({ art, id }) => ({ art, id }));
