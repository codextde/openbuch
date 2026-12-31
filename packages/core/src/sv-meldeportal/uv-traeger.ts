import type { Cents } from "../money.ts";

/*
 * Träger der gesetzlichen Unfallversicherung mit Betriebsnummer und Höchstjahresarbeitsverdienst: Bis dahin zählt das Entgelt
 * einer Person im Jahr (§ 153 Abs. 2 SGB VII). Betriebsnummern aus der Verfahrensbeschreibung der DGUV zum elektronischen
 * Lohnnachweis 2.4, Anlagen 7 und 8 (https://www.dguv.de/uv-meldeverfahren), Beträge aus „JAV-Höchstgrenzen“ der DGUV, Stand 8.12.2026.
 */

export interface UvTraeger {
  name: string;
  /** Höchstjahresarbeitsverdienst je Kalenderjahr in Euro */
  hoechst?: Readonly<Record<number, number>>;
  /** Kein digitaler Lohnnachweis: landwirtschaftliche Berufsgenossenschaft (UV-Grund A08) oder Feuerwehr-Unfallkasse */
  ohneLohnnachweis?: "landwirtschaft" | "feuerwehr";
}

const RCI = { 2026: 96_000, 2027: 99_120 };
const VERKEHR = { 2026: 96_000, 2027: 108_000 };
const BUND_BAHN = { 2026: 109_158, 2027: 113_988 };
const landwirtschaft = (ort: string): UvTraeger => ({ name: `SVLFG, landwirtschaftliche BG ${ort}`, ohneLohnnachweis: "landwirtschaft" });
const feuerwehr = (name: string): UvTraeger => ({ name, ohneLohnnachweis: "feuerwehr" });

export const UV_TRAEGER: Readonly<Record<string, UvTraeger>> = {
  "14066582": { name: "BG der Bauwirtschaft (BG BAU)", hoechst: { 2026: 94_920, 2027: 99_120 } },
  "37916971": { name: "BG Energie Textil Elektro Medienerzeugnisse (BG ETEM)", hoechst: { 2026: 96_000, 2027: 102_000 } },
  "15186676": { name: "BG für Gesundheitsdienst und Wohlfahrtspflege (BGW)", hoechst: { 2026: 120_000, 2027: 120_000 } },
  "32064004": { name: "BG Handel und Warenlogistik (BGHW)", hoechst: { 2026: 96_000, 2027: 108_000 } },
  "52742028": { name: "BG Holz und Metall (BGHM)", hoechst: { 2026: 99_000, 2027: 99_120 } },
  "63800761": { name: "BG Nahrungsmittel und Gastgewerbe (BGN)", hoechst: { 2026: 94_920, 2027: 99_120 } },
  "61635458": { name: "BG Rohstoffe und chemische Industrie (BG RCI), Chemie", hoechst: RCI },
  "18484827": { name: "BG RCI, Papierherstellung und Ausrüstung", hoechst: RCI },
  "18484877": { name: "BG RCI, Zucker", hoechst: RCI },
  "29029801": { name: "BG RCI, Baustoffe, Steine, Erden", hoechst: RCI },
  "31608112": { name: "BG RCI, Bergbau", hoechst: RCI },
  "52717470": { name: "BG RCI, Lederindustrie", hoechst: RCI },
  "15141364": { name: "BG Verkehr, Fahrzeughaltungen", hoechst: VERKEHR },
  "66337061": { name: "BG Verkehr, Post und Telekom", hoechst: VERKEHR },
  "99011352": { name: "BG Verkehr, Seeschifffahrt", hoechst: VERKEHR },
  "15250094": { name: "Verwaltungs-BG (VBG)", hoechst: { 2026: 120_000, 2027: 120_000 } },
  "67334480": { name: "Unfallkasse Baden-Württemberg", hoechst: { 2026: 119_000, 2027: 124_000 } },
  "88270171": { name: "Bayerische Landesunfallkasse", hoechst: { 2026: 119_000, 2027: 124_000 } },
  "87661207": { name: "Kommunale Unfallversicherung Bayern", hoechst: { 2026: 119_000, 2027: 124_000 } },
  "90276713": { name: "Unfallkasse Berlin", hoechst: { 2026: 109_158, 2027: 113_988 } },
  "02379637": { name: "Unfallkasse Brandenburg", hoechst: { 2026: 118_650, 2027: 123_900 } },
  "21204943": { name: "Braunschweigischer Gemeinde-Unfallversicherungsverband", hoechst: { 2026: 118_650, 2027: 123_900 } },
  "20345417": { name: "Unfallkasse Freie Hansestadt Bremen", hoechst: { 2026: 118_650, 2027: 123_900 } },
  "28143238": { name: "Unfallversicherung Bund und Bahn, Bund", hoechst: BUND_BAHN },
  "49005902": { name: "Unfallversicherung Bund und Bahn, Bahn", hoechst: BUND_BAHN },
  "44861264": { name: "Unfallkasse Hessen", hoechst: { 2026: 119_000, 2027: 124_000 } },
  "01681222": { name: "Unfallkasse Mecklenburg-Vorpommern", hoechst: { 2026: 94_920, 2027: 99_120 } },
  "29086457": { name: "Unfallkasse Niedersachsen Hannover", hoechst: { 2026: 118_650, 2027: 118_650 } },
  "18626026": { name: "Landesunfallkasse Niedersachsen", hoechst: { 2026: 118_650 } },
  "16716004": { name: "Unfallkasse Nord", hoechst: { 2026: 96_000, 2027: 123_000 } },
  "34239086": { name: "Unfallkasse Nordrhein-Westfalen", hoechst: { 2026: 130_515, 2027: 136_290 } },
  "26125562": { name: "Gemeinde-Unfallversicherungsverband Oldenburg", hoechst: { 2026: 118_650, 2027: 123_900 } },
  "53149588": { name: "Unfallkasse Rheinland-Pfalz", hoechst: { 2026: 118_650, 2027: 123_900 } },
  "55423519": { name: "Unfallkasse Saarland", hoechst: { 2026: 105_000, 2027: 110_000 } },
  "01064065": { name: "Unfallkasse Sachsen", hoechst: { 2026: 94_920, 2027: 99_120 } },
  "03701377": { name: "Unfallkasse Sachsen-Anhalt", hoechst: { 2026: 142_380, 2027: 148_680 } },
  "07235792": { name: "Unfallkasse Thüringen", hoechst: { 2026: 108_000, 2027: 108_000 } },
  "08270878": landwirtschaft("Hoppegarten"),
  "13174962": landwirtschaft("Kiel"),
  "29139336": landwirtschaft("Hannover"),
  "39892693": landwirtschaft("Münster"),
  "47009510": landwirtschaft("Kassel (Gartenbau)"),
  "47042806": landwirtschaft("Darmstadt"),
  "67545123": landwirtschaft("Stuttgart"),
  "72305544": landwirtschaft("Bayreuth"),
  "87108525": landwirtschaft("Landshut"),
  "01627953": feuerwehr("Hanseatische Feuerwehr-Unfallkasse Nord"),
  "13385729": feuerwehr("Hanseatische Feuerwehr-Unfallkasse Nord"),
  "18645029": feuerwehr("Hanseatische Feuerwehr-Unfallkasse Nord"),
  "09322747": feuerwehr("Feuerwehr-Unfallkasse Mitte"),
  "98705576": feuerwehr("Feuerwehr-Unfallkasse Mitte"),
  "02347494": feuerwehr("Feuerwehr-Unfallkasse Brandenburg"),
  "29214533": feuerwehr("Feuerwehr-Unfallkasse Niedersachsen"),
};

/** Höchstes beitragspflichtiges Entgelt je Person und Jahr; kennt OpenBuch den Träger oder das Jahr nicht, gilt der eigene Eintrag */
export function uvHoechstbetrag(betriebsnummer: string, jahr: number, eigener: Cents | null): Cents | null {
  const euro = UV_TRAEGER[betriebsnummer]?.hoechst?.[jahr];
  return euro === undefined ? eigener : euro * 100;
}
