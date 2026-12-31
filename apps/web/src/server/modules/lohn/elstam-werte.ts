import { kalenderjahr, KONFESSIONEN, type Konfession } from "@haben/core";
import type { ElstamListenperson, ElstamMerkmale } from "@haben/elster";
import type { ElstamWerte } from "../../db/openbuch/lohn-steuer.ts";
import { LohnError } from "./employees.ts";

/*
 * Aus einer abgeholten Liste die Merkmale je Monat. Für den Lohn eines Monats gelten die Merkmale seines letzten Tages (R 39b.5
 * Abs. 1 LStR); ändern sie sich mitten im Monat, zählen sie also schon für ihn. Eine Liste nennt manchmal nur die Steuermerkmale
 * oder nur die Beiträge zur privaten Versicherung; was fehlt, bleibt, wie es in dem Monat ist.
 */

export interface ElstamStand {
  /** JJJJ-MM */
  ab: string;
  werte: ElstamWerte;
}

const monat = (tag: string) => tag.slice(0, 7);

function konfession(code: string | null): Konfession | null {
  if (code === null || Object.hasOwn(KONFESSIONEN, code)) return code as Konfession | null;
  throw new LohnError(
    `Die ELStAM nennen die Religionsgemeinschaft „${code}“. OpenBuch rechnet die Kirchensteuer nur für ${Object.keys(KONFESSIONEN).join(", ")}; rechne die Person außerhalb ab.`,
  );
}

const steuer = (m: ElstamMerkmale) => ({
  steuerklasse: m.steuerklasse,
  faktor: m.faktor,
  kinderfreibetraege: m.kinderfreibetraege,
  konfession: konfession(m.konfession),
  freibetrag: m.freibetrag,
  freibetragJahr: m.freibetragJahr,
  hinzurechnung: m.hinzurechnung,
  hinzurechnungJahr: m.hinzurechnungJahr,
});

const OHNE_BEITRAG = { pkvBasisbeitrag: 0, pkvBeitragKv: 0, pkvBeitragPv: 0 };

/** Beiträge des Monats; null, wenn die Liste zu ihm nichts sagt. Endet ein Beitrag im Jahr ohne Nachfolger, ist er danach null */
function beitraege(liste: ElstamListenperson["beitraege"], m: string) {
  const b = liste.find((x) => x.gueltigAb <= m && m <= x.gueltigBis);
  if (b) return { pkvBasisbeitrag: b.kvVorsorge + b.pvVorsorge, pkvBeitragKv: b.kvZuschuss, pkvBeitragPv: b.pvZuschuss };
  return liste.some((x) => x.gueltigBis < m && kalenderjahr(`${x.gueltigBis}-01`) === kalenderjahr(`${m}-01`)) ? OHNE_BEITRAG : null;
}

const folgemonat = (m: string) => (m.endsWith("-12") ? null : `${m.slice(0, 5)}${String(Number(m.slice(5)) + 1).padStart(2, "0")}`);

/**
 * Stände in zeitlicher Folge, je Monat höchstens einer. `bisher` sind die Merkmale, die in dem Monat ohne die Liste gelten; Beiträge
 * haben sie nur bei privat Versicherten, für andere zählen die gelieferten nicht
 */
export function elstamStaende(person: Pick<ElstamListenperson, "merkmale" | "beitraege">, bisher: (monat: string) => ElstamWerte): ElstamStand[] {
  const merkmale = person.merkmale.toSorted((a, b) => a.gueltigAb.localeCompare(b.gueltigAb));
  const privat = (m: string) => bisher(m).pkvBasisbeitrag !== undefined;
  const wechsel = person.beitraege.flatMap((b) => [b.gueltigAb, folgemonat(b.gueltigBis) ?? b.gueltigAb]).filter(privat);
  const anfaenge = new Set([...merkmale.map((m) => monat(m.gueltigAb)), ...wechsel]);
  return [...anfaenge].sort().map((ab) => {
    const m = merkmale.findLast((x) => monat(x.gueltigAb) <= ab);
    return { ab, werte: { ...bisher(ab), ...(m ? steuer(m) : {}), ...(privat(ab) ? beitraege(person.beitraege, ab) : {}) } };
  });
}
