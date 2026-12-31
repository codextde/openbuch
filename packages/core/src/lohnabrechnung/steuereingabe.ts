import type { LohnsteuerEingabe } from "../lohnsteuer/index.ts";
import type { Cents } from "../money.ts";
import { altersentlastung } from "./alter.ts";
import type { LohnabrechnungEingabe } from "./typen.ts";

/** Zahl der Beitragsabschläge in der Pflegeversicherung für das 2. bis 5. Kind unter 25 (PVA im PAP) */
export const pva = (kinderUnter25: number) => Math.min(Math.max(kinderUnter25 - 1, 0), 4) as 0 | 1 | 2 | 3 | 4;

/** Eingabe des PAP für einen Monat: ohne SV-Pflicht ohne Renten- und Arbeitslosenversicherung (KRV, ALV) */
export function lohnsteuerEingabe(
  e: Pick<LohnabrechnungEingabe, "jahr" | "stammdaten" | "bundesland" | "geburtsdatum">,
  entgelt: Cents,
  zuschuss: Cents,
): LohnsteuerEingabe {
  const s = e.stammdaten;
  const ohneSv = s.art === "ggf" ? 1 : 0;
  const minijob = s.art === "minijob";
  // Ohne eigenen Beitrag kein Teilbetrag der Vorsorgepauschale: im Minijob nie für KV, PV und AV, für die RV nur ohne Befreiung
  // (BMF-Schreiben vom 14.8.2025, IV C 5 - S 2367/00012/004/033, Rz 11, 16, 17 und 28)
  const ohneRv = minijob && (s.minijob.rvBefreit || s.kurzfristig !== undefined) ? 1 : ohneSv;
  const kv =
    s.kv.art === "privat"
      ? { PKV: 1 as const, PKPV: s.kv.basisbeitrag, PKPVAGZ: zuschuss }
      : minijob
        ? { PKV: 1 as const, PKPV: 0, PKPVAGZ: 0 }
        : {
            PKV: 0 as const,
            KVZ: s.kv.zusatzbeitrag,
            PVS: e.bundesland === "SN" ? (1 as const) : (0 as const),
            PVZ: s.pflege.kinderlosenzuschlag ? (1 as const) : (0 as const),
            PVA: pva(s.pflege.kinderUnter25),
          };
  return {
    LZZ: 2,
    RE4: entgelt,
    STKL: s.steuerklasse,
    ZKF: s.kinderfreibetraege,
    KRV: ohneRv,
    ALV: minijob || s.mehrfach?.ohneAv ? 1 : ohneSv,
    R: s.konfession ? 1 : 0,
    ...(s.faktor !== 1000 ? { f: s.faktor } : {}),
    LZZFREIB: s.freibetrag ?? 0,
    LZZHINZU: s.hinzurechnung ?? 0,
    ...(e.geburtsdatum ? altersentlastung(e.geburtsdatum, e.jahr) : {}),
    ...kv,
  };
}
