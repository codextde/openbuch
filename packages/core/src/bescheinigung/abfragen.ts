import type { Abwesenheit, Fortzahlung } from "../abwesenheit/index.ts";
import { plusMonate, tageVon } from "../abwesenheit/index.ts";
import { addDays } from "../holidays.ts";
import { feld } from "../sv-meldeportal/abschnitte.ts";
import { type Abschnitt, datumText, type SvPerson } from "../sv-meldeportal/typen.ts";
import { type BescheinigungBetrieb, betriebAbschnitt, versicherterAbschnitt } from "./verdienst.ts";

/* Werte zum Eintragen im SV-Meldeportal: Abfrage der Krankmeldung und der Vorerkrankungen */

type Krankheit = Pick<Abwesenheit, "id" | "von" | "bis">;

/** Steht über jeder Abfrage und Bescheinigung an die Krankenkasse */
export const gemeinsameAbschnitte = (person: SvPerson, betrieb: BescheinigungBetrieb): Abschnitt[] => [
  betriebAbschnitt(betrieb),
  versicherterAbschnitt(person),
];

/** `ab`: erster Tag, für den die Krankmeldung fehlt, sonst der Beginn der Krankheit */
export const eauAbschnitte = (ab: string): Abschnitt[] => [
  {
    titel: "Abfrage",
    felder: [feld("Arbeitsunfähig seit", datumText(ab), { hinweis: "Der erste Tag, an dem die Person krank gemeldet ist, nicht der Tag beim Arzt" })],
  },
];

export interface FruehereKrankheit {
  id: string;
  von: string;
  bis: string;
  tage: number;
  /** Als dieselbe Krankheit eingetragen */
  dieselbe: boolean;
}

/** Krankheiten der zwölf Monate davor; nur sie können die sechs Wochen verkürzen (§ 3 Abs. 1 Satz 2 EFZG) */
export function fruehereKrankheiten(k: Krankheit, alle: readonly Abwesenheit[], heute: string): FruehereKrankheit[] {
  const ab = plusMonate(k.von, -12);
  const kette = (id: string | null, schon: ReadonlySet<string> = new Set()): ReadonlySet<string> =>
    id === null || schon.has(id) ? schon : kette(alle.find((a) => a.id === id)?.folgtAuf ?? null, new Set([...schon, id]));
  const dieselben = kette(alle.find((a) => a.id === k.id)?.folgtAuf ?? null);
  return alle
    .filter((a) => a.art === "krank" && a.id !== k.id && a.von < k.von && (a.bis ?? heute) >= ab)
    .map((a) => {
      const bis = a.bis ?? addDays(k.von, -1);
      return { id: a.id, von: a.von, bis, tage: tageVon(a.von, bis).length, dieselbe: dieselben.has(a.id) };
    });
}

export function vorerkrankungAbschnitte(k: Krankheit, frueher: readonly FruehereKrankheit[], f: Pick<Fortzahlung, "lohnBis"> | undefined): Abschnitt[] {
  return [
    {
      titel: "Aktuelle Krankheit",
      felder: [feld("Arbeitsunfähig seit", datumText(k.von)), feld("Lohnfortzahlung endet nach heutigem Stand am", f?.lohnBis ? datumText(f.lohnBis) : "")],
    },
    {
      titel: "Frühere Krankheiten der letzten zwölf Monate",
      felder: frueher.map((v, i) => feld(`${i + 1}. Krankheit`, `${datumText(v.von)} bis ${datumText(v.bis)}`, { hinweis: `${v.tage} Kalendertage` })),
    },
  ];
}
