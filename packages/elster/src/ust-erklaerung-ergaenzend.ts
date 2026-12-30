import type { Cents } from "@haben/core";
import type { XmlNode } from "./erklaerung.ts";
import type { UstErklaerungFigures } from "./ust-erklaerung.ts";
import { wholeEuros } from "./xml.ts";

const kz = (wert: Cents | undefined) => wert ?? 0;

/**
 * Ergänzende Angaben zu den Umsätzen: § 13b Abs. 5 UStG als Leistender (Kz 209), Privatkunden im EU-Ausland bis zur Schwelle
 * (Kz 213, 214), Leistungsort EU-Ausland (Kz 21), Drittland (Kz 45), Minderung bei Uneinbringlichkeit (Kz 650)
 */
export function ust2aErgAng(f: UstErklaerungFigures): XmlNode | false {
  return (
    [f.kz60, f.kz213, f.kz214, f.kz21, f.kz45, f.kz50].some((betrag) => kz(betrag) !== 0) && [
      "Erg_Ang_Ums",
      [
        [
          "Tabelle",
          [
            ["E3105301", f.kz60 ? wholeEuros(f.kz60) : undefined],
            ["E3105101", f.kz213 ? wholeEuros(f.kz213) : undefined],
            ["E3105102", f.kz214 ? wholeEuros(f.kz214) : undefined],
            ["E3105702", f.kz21 ? wholeEuros(f.kz21) : undefined],
            ["E3105801", f.kz45 ? wholeEuros(f.kz45) : undefined],
            ["E3106101", f.kz50 ? wholeEuros(f.kz50) : undefined],
          ],
        ],
      ],
    ]
  );
}
