import { lohnsteuerVorlaeufig } from "../lohnsteuer/index.ts";
import { type SvBeitraege, type SvJahreswerte, sozialversicherungJahr, type WerteStand } from "../sozialversicherung/index.ts";

/** Rechnet diese Abrechnung mit dem Jahreswert? Minijob und versicherungspflichtige Beschäftigung haben eigene Sätze. */
function verwendet(wert: keyof SvJahreswerte, sv: SvBeitraege): boolean {
  if (sv.personengruppe === "ggf") return false;
  if (wert === "minijobU1") return sv.umlagen.u1 > 0;
  return wert.startsWith("minijob") === (sv.personengruppe === "minijob");
}

/** Fassung der Jahreswerte und die vorläufigen darunter; null für Jahre, deren Werte immer feststanden */
export function werteStand(jahr: number, sv: SvBeitraege, mitLohnsteuer: boolean): WerteStand | null {
  const stand = sozialversicherungJahr(jahr);
  if (!stand?.version) return null;
  const lohnsteuer = mitLohnsteuer ? lohnsteuerVorlaeufig(jahr) : null;
  const beitraege = (Object.entries(stand.vorlaeufig ?? {}) as [keyof SvJahreswerte, string][]).filter(([wert]) => verwendet(wert, sv)).map(([, text]) => text);
  return { version: stand.version, vorlaeufig: [...(lohnsteuer ? [lohnsteuer] : []), ...beitraege] };
}

/** Hinweis für Oberfläche und Entgeltabrechnung */
export const vorlaeufigText = (stand: WerteStand | undefined): string | null =>
  stand && stand.vorlaeufig.length > 0
    ? `Vorläufig gerechnet mit dem, was heute gilt: ${stand.vorlaeufig.join("; ")}. Ändert sich ein Wert, ist der Monat neu zu rechnen.`
    : null;
