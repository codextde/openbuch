import type { Cents } from "@haben/core";
import type { XmlNode } from "./erklaerung.ts";
import type { UstErklaerungFigures } from "./ust-erklaerung.ts";
import { elsterDecimal, wholeEuros } from "./xml.ts";

const kz = (wert: Cents | undefined) => wert ?? 0;

const hatAndereErwerbe = (f: UstErklaerungFigures) => kz(f.kz95) !== 0 || kz(f.kz98) !== 0;
export const hatIgErwerbZeilen = (f: UstErklaerungFigures) => kz(f.kz89) !== 0 || kz(f.kz93) !== 0 || hatAndereErwerbe(f);

/** Innergemeinschaftlicher Erwerb zu 19 %, 7 % und anderen Sätzen mit der Summe der Erwerbsteuer (Kz 89, 93, 95) */
export function ust2aIgErw(f: UstErklaerungFigures, igErwerbSteuer: Cents): XmlNode | false {
  return (
    hatIgErwerbZeilen(f) && [
      "Ig_Erw",
      [
        [
          "Tabelle",
          [
            [
              "Stpfl",
              [
                kz(f.kz89) !== 0 && ["E3100902", wholeEuros(f.kz89!)],
                kz(f.tax89) !== 0 && ["E3100903", elsterDecimal(f.tax89!)],
                kz(f.kz93) !== 0 && ["E3101301", wholeEuros(f.kz93!)],
                kz(f.tax93) !== 0 && ["E3101302", elsterDecimal(f.tax93!)],
                hatAndereErwerbe(f) && ["E3101303", wholeEuros(kz(f.kz95))],
                hatAndereErwerbe(f) && ["E3101304", elsterDecimal(kz(f.kz98))],
              ],
            ],
            ["Ig_Erw_Sum", [["E3101501", elsterDecimal(igErwerbSteuer)]]],
          ],
        ],
      ],
    ]
  );
}
