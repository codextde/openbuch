import { isDeepStrictEqual } from "node:util";
import {
  type Bundesland,
  type EinmalzahlungEingabe,
  gerechneteBeitragsgruppen,
  gerechnetePersonengruppe,
  lohnabrechnung,
  type LohnabrechnungErgebnis,
  type Ueberschreitung,
} from "@haben/core";
import { type Db, db, type Tx } from "../../db/index.ts";
import type { LohnVermerk, PayslipMitarbeiter } from "../../db/schema.ts";
import { type Einmalzahlung, einmalzahlungVon, laufendesEntgelt, mitJahresstand } from "./einmalzahlung.ts";
import { type Employee, hinweiseZuStammdaten, LohnError, payslipMitarbeiter } from "./employees.ts";
import type { Payslip, PayslipMitStorno } from "./payroll.ts";
import { ueberschreitung } from "./ueberschreitung.ts";

/*
 * Rechnung eines Monats aus Stammdaten und Monatsangaben, ohne zu speichern: für Entwurf und Vorschau, zum Vergleich mit
 * einer festgeschriebenen Abrechnung und nach einem Storno. Was sich nicht sicher rechnen lässt, kommt mit dem Grund zurück.
 */

/** Eigene Schlüssel, mit denen OpenBuch nicht rechnet: Auszubildende, Werkstudenten, Rentner und andere haben andere Beiträge */
function andereSchluessel(m: PayslipMitarbeiter): string | null {
  const [gruppe, beitraege] = [gerechnetePersonengruppe(m), gerechneteBeitragsgruppen(m)];
  if (!gruppe || !beitraege || (m.personengruppe === gruppe && m.beitragsgruppen === beitraege)) return null;
  const rat =
    m.lohn.art === "minijob"
      ? "Prüfe Krankenversicherung und Befreiung von der Rentenversicherung in den Stammdaten oder leere die Schlüssel."
      : "Auszubildende, Werkstudenten und Rentner zahlen andere Beiträge; lass sie extern abrechnen. Sonst leere die Schlüssel in den Stammdaten.";
  return `Mit Personengruppe ${m.personengruppe} und Beitragsgruppe ${m.beitragsgruppen} rechnet OpenBuch hier nicht, nur mit ${gruppe} und ${beitraege}. ${rat}`;
}

/** Was in den Stammdaten gegen eine richtige Rechnung spricht */
function stammdatenFehler(m: PayslipMitarbeiter): string | null {
  if (m.lohn.art === "ggf" && m.statusfeststellung === "versicherungspflichtig") {
    return "Die Statusfeststellung hat Versicherungspflicht ergeben; der Mitarbeiter ist kein Gesellschafter-Geschäftsführer ohne SV-Pflicht.";
  }
  return andereSchluessel(m);
}

/** Was nur für diesen Monat gilt */
interface Monatsangaben {
  /** Anderes laufendes Entgelt als das Monatsgehalt */
  entgelt?: number | undefined;
  ueberschreitung?: Ueberschreitung | undefined;
  einmalzahlung?: EinmalzahlungEingabe | undefined;
}

const KINDER_UNGEKLAERT =
  "Es fehlt, ob die Person Kinder hat. Kinderlose ab 23 zahlen einen Zuschlag zur Pflegeversicherung (§ 55 Abs. 3 SGB XI). Beantworte die Frage in den Stammdaten.";

/** Rechnet den Monat für einen Mitarbeiter, ohne zu speichern */
export function berechne(
  e: Employee,
  year: number,
  month: number,
  land: Bundesland,
  angaben: Monatsangaben = {},
): LohnabrechnungErgebnis & { mitarbeiter: PayslipMitarbeiter } {
  const mitarbeiter = payslipMitarbeiter(e);
  if (e.kinderUngeklaert && e.art === "beschaeftigt" && e.krankenversicherung === "gesetzlich") {
    return { ok: false, grund: "ungueltig", meldung: KINDER_UNGEKLAERT, mitarbeiter };
  }
  return berechneStand(mitarbeiter, year, month, land, angaben);
}

/** Rechnet mit einem Stand der Stammdaten, wie ihn auch eine Abrechnung festhält */
function berechneStand(
  mitarbeiter: PayslipMitarbeiter,
  year: number,
  month: number,
  land: Bundesland,
  { entgelt, ueberschreitung, einmalzahlung }: Monatsangaben,
): LohnabrechnungErgebnis & { mitarbeiter: PayslipMitarbeiter } {
  const fehler = stammdatenFehler(mitarbeiter);
  if (fehler) return { ok: false, grund: "ungueltig", meldung: fehler, mitarbeiter };
  const r = lohnabrechnung({
    jahr: year,
    monat: month,
    stammdaten: mitarbeiter.lohn,
    bundesland: land,
    geburtsdatum: mitarbeiter.geburtsdatum,
    ...(entgelt ? { entgelt } : {}),
    ueberschreitung,
    einmalzahlung,
  });
  return r.ok ? { ...r, hinweise: [...hinweiseZuStammdaten(mitarbeiter), ...r.hinweise], mitarbeiter } : { ...r, mitarbeiter };
}

/** Vermerk „kein Lohn in Haben“, der den Monat betrifft: extern abgerechnet oder ruhend */
export function vermerkImMonat(e: Pick<Employee, "lohnVermerke">, year: number, month: number): LohnVermerk | null {
  const monat = `${year}-${String(month).padStart(2, "0")}`;
  return e.lohnVermerke.find((v) => v.von <= monat && (v.bis === null || monat <= v.bis)) ?? null;
}

const andereBetraege = (p: Payslip, r: ReturnType<typeof berechne>) =>
  r.ok && (r.auszahlung !== p.auszahlung || r.lohnsteuer !== p.lohnsteuer || r.sv.arbeitgeber !== p.svArbeitgeber);

/**
 * Festgeschriebene Abrechnungen, die heute andere Beträge ergäben: Die Lohndaten des Monats sind nach dem Festschreiben
 * geändert, oder ein vorläufiger Jahreswert ist endgültig. Entgelt und Einmalzahlung des Monats bleiben.
 */
export async function ueberholte(
  payslips: PayslipMitStorno[],
  employees: Employee[],
  land: Bundesland | null,
  geaendertAm: (employeeId: string) => Date | null,
): Promise<Set<string>> {
  const ids = new Set<string>();
  if (!land) return ids;
  for (const p of payslips) {
    const e = employees.find((x) => x.id === p.employeeId);
    if (!e || !p.lockedAt || p.storno) continue;
    const angaben = await monatsangaben(db, p, e).catch((error: unknown) => {
      if (error instanceof LohnError) return null;
      throw error;
    });
    if (!angaben) continue;
    const datenNeu = (geaendertAm(p.employeeId) ?? p.lockedAt) > p.lockedAt;
    const mitWertenVonHeute = berechneStand(p.mitarbeiter, p.year, p.month, land, angaben);
    const werteNeu = mitWertenVonHeute.ok && !isDeepStrictEqual(mitWertenVonHeute.sv.werte, p.sv.werte);
    if ((datenNeu && andereBetraege(p, berechne(e, p.year, p.month, land, angaben))) || (werteNeu && andereBetraege(p, mitWertenVonHeute))) ids.add(p.id);
  }
  return ids;
}

/** Was eine Abrechnung nur für ihren Monat festhält, mit dem Stand des Jahres von heute */
export async function monatsangaben(q: Db | Tx, p: Payslip, e: Employee): Promise<Monatsangaben> {
  return {
    entgelt: laufendesEntgelt(p),
    ueberschreitung: await ueberschreitung(q, p.employeeId, p.year, p.month, p.sv.ueberschreitung?.grund),
    einmalzahlung: await einmalzahlungFuer(q, e, p.year, p.month, einmalzahlungVon(p)),
  };
}

export const einmalzahlungFuer = async (q: Db | Tx, e: Employee, year: number, month: number, einmal: Einmalzahlung | null) =>
  einmal ? mitJahresstand(q, e, year, month, einmal, (monat) => vermerkImMonat(e, year, monat)) : undefined;

/** Die stornierte Abrechnung mit den Daten von heute; ihre Einmalzahlung steht nirgends sonst und ginge verloren */
export async function neuGerechnet(tx: Tx, p: Payslip, e: Employee, land: Bundesland): Promise<ReturnType<typeof berechne> | { ok: false; meldung: string }> {
  try {
    return berechne(e, p.year, p.month, land, { einmalzahlung: await einmalzahlungFuer(tx, e, p.year, p.month, einmalzahlungVon(p)) });
  } catch (error) {
    if (error instanceof LohnError) return { ok: false, meldung: error.message };
    throw error;
  }
}
