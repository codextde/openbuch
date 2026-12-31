import { gruppeNebenAnderen, type Mehrfach, mehrfachImMonat, sozialversicherungJahr, type WeitereBeschaeftigung } from "@haben/core";
import type { PersonAngaben } from "../../db/openbuch/lohn.ts";
import type { Employee } from "./lohndaten.ts";

/* Weitere Beschäftigungen einer Person und der Antrag auf Befreiung von der Rentenversicherungspflicht im Minijob */

type Eigene = Pick<Employee, "art" | "gruppe" | "monatsgehalt" | "sonderzahlungen" | "eintritt" | "austritt" | "krankenversicherung" | "kvFreiwillig">;

/** Bedeutung der weiteren Beschäftigungen in einem Monat; null ohne solche */
export function mehrfachVon(e: Eigene, weitere: readonly WeitereBeschaeftigung[] | undefined, jahr: number, monat: number): Mehrfach | null {
  const grenze = sozialversicherungJahr(jahr)?.werte.geringfuegigkeitsgrenze;
  if (!weitere?.length || grenze === undefined || e.art === "ggf" || e.gruppe === "kurzfristig") return null;
  const { ausbildung, kvFrei } = gruppeNebenAnderen(e.gruppe);
  const eigene = {
    ausbildung,
    ...{ entgelt: e.monatsgehalt + Math.round(e.sonderzahlungen / 12), eintritt: e.eintritt, austritt: e.austritt },
    kvFrei: kvFrei || e.krankenversicherung === "privat" || e.kvFreiwillig,
  };
  return mehrfachImMonat(eigene, weitere, jahr, monat, grenze);
}

/**
 * Die Befreiung wirkt ab Beginn des Monats, in dem der Antrag eingeht (§ 6 Abs. 4 Satz 1 SGB VI in der Anwendung der
 * Geringfügigkeits-Richtlinien 2026, B 2.2.4.1), die einmalige Aufhebung seit Juli 2026 ab dem Monat nach ihrem Eingang (B 2.2.4.7)
 */
export function rvBefreitImMonat(haken: boolean, person: Pick<PersonAngaben, "rvAntragAm" | "rvAufhebungAm"> | null, jahr: number, monat: number): boolean {
  const imMonat = `${jahr}-${String(monat).padStart(2, "0")}`;
  if (person?.rvAufhebungAm && imMonat > person.rvAufhebungAm.slice(0, 7)) return false;
  return person?.rvAntragAm ? imMonat >= person.rvAntragAm.slice(0, 7) : haken;
}
