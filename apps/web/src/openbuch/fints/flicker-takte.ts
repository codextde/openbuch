/*
 * Takte der Flickergrafik für chipTAN optisch nach „HHD-Erweiterung für unidirektionale Kopplung“ V1.4, C.1 bis C.3
 * (https://sources.debian.org/data/main/h/hbci4java/3.1.29%2Bdfsg-1%2Bdeb10u1/docs/tan_hhd_uc_v14.pdf): links der Taktbalken, daneben vier
 * Balken für ein Halbbyte, das kleinste Bit zuerst. Jedes Halbbyte steht einmal mit und einmal ohne Takt da, je Byte zuerst das untere.
 */

/** Hell oder dunkel je Balken: Takt, dann Bit 0 bis 3 */
export type Balkenbild = readonly [boolean, boolean, boolean, boolean, boolean];

/** Woran der TAN-Generator den Anfang erkennt */
const ANFANG = "0FFF";

/** Ein Durchlauf der Grafik aus den Bytes als Hex-Text (flickercode.ts) */
export function flickertakte(code: string): Balkenbild[] {
  const halbbytes = [...`${ANFANG}${code}`].map((zeichen) => Number.parseInt(zeichen, 16));
  return halbbytes.flatMap((_, i) => {
    const wert = halbbytes[i % 2 === 0 ? i + 1 : i - 1] ?? 0;
    const bild = (takt: boolean): Balkenbild => [takt, (wert & 1) > 0, (wert & 2) > 0, (wert & 4) > 0, (wert & 8) > 0];
    return [bild(true), bild(false)];
  });
}

/** Tempo in Hell-Dunkel-Wechseln des Takts je Sekunde (C.2) und Breite in Pixeln; 57,5 mm sind am üblichen Bildschirm rund 220 */
export interface Flickermass {
  tempo: number;
  breite: number;
}

export const FLICKER_VORGABE: Flickermass = { tempo: 10, breite: 220 };
const GRENZEN = { tempo: { von: 2, bis: 20, schritt: 2 }, breite: { von: 120, bis: 420, schritt: 20 } } as const;

const begrenzt = (feld: keyof Flickermass, wert: unknown) =>
  typeof wert === "number" && Number.isFinite(wert) ? Math.min(GRENZEN[feld].bis, Math.max(GRENZEN[feld].von, Math.round(wert))) : FLICKER_VORGABE[feld];

/** Eine Stufe mehr oder weniger, nie über die Grenze */
export const verstellt = (mass: Flickermass, feld: keyof Flickermass, richtung: 1 | -1): Flickermass => ({
  ...mass,
  [feld]: begrenzt(feld, mass[feld] + richtung * GRENZEN[feld].schritt),
});

export const amEnde = (mass: Flickermass, feld: keyof Flickermass, richtung: 1 | -1) => mass[feld] === GRENZEN[feld][richtung === 1 ? "bis" : "von"];

/** Was sich das Gerät gemerkt hat; Unlesbares und Werte außerhalb der Grenzen gelten nicht */
export function flickermassAus(text: string | null): Flickermass {
  try {
    const roh = JSON.parse(text ?? "null") as Partial<Record<keyof Flickermass, unknown>> | null;
    return { tempo: begrenzt("tempo", roh?.tempo), breite: begrenzt("breite", roh?.breite) };
  } catch {
    return FLICKER_VORGABE;
  }
}
