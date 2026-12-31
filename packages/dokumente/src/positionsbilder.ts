import type { Bilddatei, Letterhead, Logo } from "./types.ts";

/*
 * Bilder der Artikel an den Positionen eines Angebots (#3342). Die Daten der Vorlage nennen je Position nur einen Dateinamen,
 * die Dateien liegen wie Logo und Briefpapier neben der Vorlage.
 */

/** Dateiname je Position und die Dateien dazu; dasselbe Bild an mehreren Positionen (dieselben Bytes im Speicher) liegt einmal im PDF */
export function positionsbilder(lines: readonly { image?: Logo }[]): { namen: (string | undefined)[]; dateien: Bilddatei[] } {
  const namen = new Map<Uint8Array, string>();
  for (const { image } of lines) if (image && !namen.has(image.data)) namen.set(image.data, `position-${namen.size + 1}.${image.format}`);
  return { namen: lines.map(({ image }) => image && namen.get(image.data)), dateien: [...namen].map(([data, name]) => ({ name, data })) };
}

type MitBildern = Pick<Letterhead, "logo" | "background" | "backgroundNext" | "bilder">;

/** Bilder, die nur für einen Lauf als Dateien neben der Vorlage liegen: Logo, Briefpapier und die Bilder der Positionen */
export const vorlagenBilder = ({ logo, background, backgroundNext, bilder = [] }: MitBildern): Bilddatei[] => [
  ...(logo ? [{ name: `logo.${logo.format}`, data: logo.data }] : []),
  ...(background ? [{ name: `briefpapier.${background.format}`, data: background.data }] : []),
  ...(backgroundNext ? [{ name: `briefpapier-folge.${backgroundNext.format}`, data: backgroundNext.data }] : []),
  ...bilder,
];

/** Dieselben Bilder für den Render-Prozess */
export const renderBilder = (letterhead: MitBildern) =>
  vorlagenBilder(letterhead).map(({ name, data }) => ({ name, base64: Buffer.from(data).toString("base64") }));
