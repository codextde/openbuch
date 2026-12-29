import { fehlendeJahre } from "../jahressperre.ts";
import { formatEuro } from "../money.ts";
import { beschaeftigt, nichtRechenbar } from "./beschaeftigt.ts";
import { minijob } from "./minijob.ts";
import { type Einmalzahlung, KEINE, mitSummen, type NichtUnterstuetzteMerkmale, type SvBeitraege, type SvEingabe, type SvErgebnis } from "./typen.ts";
import { SV_2025, SV_2026, SV_2027, type SvJahr, type SvJahreswerte } from "./werte.ts";
import { svBeschaeftigtJahr } from "./werte-beschaeftigt.ts";

export type {
  Anteile as SvAnteile,
  Beschaeftigt as SvBeschaeftigt,
  Einmalzahlung as SvEinmalzahlung,
  GesellschafterGeschaeftsfuehrer as SvGesellschafterGeschaeftsfuehrer,
  Minijob as SvMinijob,
  Pflegemerkmale,
  SvBeitraege,
  SvEingabe,
  SvErgebnis,
  Ueberschreitung,
  WerteStand,
} from "./typen.ts";
export type { SvJahreswerte } from "./werte.ts";
export { svBeschaeftigtJahr, type SvBeschaeftigtWerte } from "./werte-beschaeftigt.ts";
export { imUebergangsbereich } from "./beschaeftigt.ts";
export { pflegemerkmale, type PflegeKind, type PflegePerson, vollendetAm } from "./pflegemerkmale.ts";

/**
 * Beiträge zur Sozialversicherung für einen Monat, mit Jahressperre wie bei der Lohnsteuer: Für ein Jahr ohne
 * hinterlegte Rechengrößen und Sätze rechnet Haben nicht, auch nicht mit denen des Vorjahres. Falsche Beiträge
 * schuldet der Arbeitgeber nach (§ 28e SGB IV).
 */
const SV_JAHRE: Readonly<Record<number, SvJahr>> = { 2025: SV_2025, 2026: SV_2026, 2027: SV_2027 };

/** Jahre mit hinterlegten Werten */
export const SOZIALVERSICHERUNG_JAHRE: readonly number[] = Object.keys(SV_JAHRE).map(Number);

/** Werte und Quellen eines Jahres, oder null, wenn es nicht hinterlegt ist */
export const sozialversicherungJahr = (jahr: number): SvJahr | null => SV_JAHRE[jahr] ?? null;

type Fehler = Extract<SvErgebnis, { ok: false }>;
const fehler = (grund: Fehler["grund"], meldung: string): Fehler => ({ ok: false, grund, meldung });

const ganzNichtNegativ = (n: number) => Number.isSafeInteger(n) && n >= 0;

const einmalzahlungGueltig = (z: Einmalzahlung) =>
  ganzNichtNegativ(z.betrag) &&
  z.betrag > 0 &&
  ganzNichtNegativ(z.svTage) &&
  z.svTage >= 30 &&
  z.svTage <= 360 &&
  Object.values(z.bisher).every(ganzNichtNegativ);

/** Wertebereich der Eingaben; gibt die erste Beanstandung zurück */
function pruefe(e: SvEingabe): string | null {
  const pruefungen: [boolean, string][] = [
    [ganzNichtNegativ(e.entgelt), "Das Entgelt muss ein ganzer, nicht negativer Betrag in Cent sein"],
    [e.einmalzahlung === undefined || einmalzahlungGueltig(e.einmalzahlung), "Die Einmalzahlung braucht einen positiven Betrag und den Stand des Jahres"],
    [e.svTage === undefined || (Number.isInteger(e.svTage) && e.svTage >= 1 && e.svTage <= 30), "Die SV-Tage müssen eine ganze Zahl von 1 bis 30 sein"],
  ];
  if (e.personengruppe === "beschaeftigt") {
    const { kv, pflege, umlagen, regelmaessigesEntgelt } = e;
    pruefungen.push(
      [
        regelmaessigesEntgelt === undefined || ganzNichtNegativ(regelmaessigesEntgelt),
        "Das regelmäßige Entgelt muss ein ganzer, nicht negativer Betrag in Cent sein",
      ],
      [kv.art === "privat" || ganzNichtNegativ(kv.zusatzbeitrag), "Der Zusatzbeitrag muss ein ganzer, nicht negativer Satz in Basispunkten sein"],
      [
        kv.art === "gesetzlich" || (ganzNichtNegativ(kv.beitragKv) && ganzNichtNegativ(kv.beitragPv)),
        "Die Beiträge zur privaten Versicherung müssen ganze, nicht negative Beträge in Cent sein",
      ],
      [
        (umlagen.u1 === null || ganzNichtNegativ(umlagen.u1)) && ganzNichtNegativ(umlagen.u2),
        "Die Umlagesätze müssen ganze, nicht negative Sätze in Basispunkten sein",
      ],
      [ganzNichtNegativ(pflege.kinderUnter25), "Die Zahl der Kinder unter 25 muss eine ganze, nicht negative Zahl sein"],
      [!(pflege.kinderlosenzuschlag && pflege.kinderUnter25 > 0), "Mit Kindern fällt kein Zuschlag für Kinderlose an"],
    );
  }
  return pruefungen.find(([gilt]) => !gilt)?.[1] ?? null;
}

const NICHT_UNTERSTUETZT: Record<keyof NichtUnterstuetzteMerkmale, string> = {
  mehrfachbeschaeftigung: "Mehrfachbeschäftigung",
  kurzfristig: "kurzfristige Beschäftigung",
  auszubildend: "Auszubildende",
  privathaushalt: "Minijob im Privathaushalt",
  svTage: "Teilmonat",
};

/** Gesetzte Merkmale, die Haben nicht rechnet; 0, false und 30 SV-Tage zählen nicht */
function nichtUnterstuetzt(e: SvEingabe): string[] {
  const gesetzt = (Object.keys(NICHT_UNTERSTUETZT) as (keyof NichtUnterstuetzteMerkmale)[]).filter((name) => {
    const wert = e[name];
    if (name === "svTage") return wert !== undefined && wert !== 30;
    return wert !== undefined && wert !== false && wert !== 0;
  });
  return gesetzt.map((name) => NICHT_UNTERSTUETZT[name]);
}

/**
 * Entgelt des Monats, das zählt, ob ein Minijob über der Grenze liegt. Vereinbarte Sonderzahlungen stecken schon im
 * regelmäßigen Entgelt, der einzelne Monat darf mit ihnen darüber liegen (§ 8 Abs. 1 Nr. 1 SGB IV).
 */
const zurGrenze = (e: SvEingabe) => e.entgelt + (e.einmalzahlung && !e.einmalzahlung.vereinbart ? e.einmalzahlung.betrag : 0);

/**
 * Entgelt passt nicht zur Personengruppe. Ein unvorhersehbares Überschreiten schadet dem Minijob nicht: höchstens zwei
 * Kalendermonate im Zeitjahr, jeweils bis zum Doppelten der Grenze (§ 8 Abs. 1b SGB IV).
 */
function grenzeVerletzt(e: SvEingabe, w: SvJahreswerte): string | null {
  const grenze = w.geringfuegigkeitsgrenze;
  const entgelt = zurGrenze(e);
  if (e.personengruppe !== "minijob" || entgelt <= grenze) return null;
  if (!e.ueberschreitung?.grund.trim()) return `Ein Minijob endet bei ${formatEuro(grenze)} im Monat`;
  if (entgelt > 2 * grenze) return `Auch unvorhersehbar darf ein Minijob in einem Monat höchstens ${formatEuro(2 * grenze)} erreichen`;
  if (e.ueberschreitung.bisher >= 2)
    return "In den letzten zwölf Monaten liegt der Minijob schon zweimal über der Grenze; ein drittes Mal ist er kein Minijob mehr";
  return null;
}

/** Gesellschafter-Geschäftsführer ohne SV-Pflicht: keine Beiträge, keine Umlagen (siehe `GesellschafterGeschaeftsfuehrer`) */
const ohneSv = (): SvBeitraege =>
  mitSummen({
    personengruppe: "ggf",
    bemessung: { kvPv: 0, rvAv: 0, arbeitnehmer: null },
    kv: KEINE,
    kvZusatz: KEINE,
    pv: KEINE,
    rv: KEINE,
    av: KEINE,
    umlagen: { u1: 0, u2: 0, insolvenzgeld: 0 },
    pauschsteuer: 0,
  });

/**
 * Arbeitnehmer- und Arbeitgeberanteile zur Sozialversicherung, Umlagen und Minijob-Pauschsteuer für einen
 * Lohnzahlungszeitraum (Monat) des Jahres. Fehler kommen als Wert zurück: ein Jahr ohne Werte, ein Fall, den
 * Haben nicht rechnet, oder eine Eingabe außerhalb des Wertebereichs.
 */
export function sozialversicherung(jahr: number, eingabe: SvEingabe): SvErgebnis {
  const sv = SV_JAHRE[jahr];
  if (!sv) return fehler("nicht-hinterlegt", `Die Sozialversicherungswerte ${jahr} sind noch nicht hinterlegt.`);
  const ungueltig = pruefe(eingabe) ?? grenzeVerletzt(eingabe, sv.werte);
  if (ungueltig) return fehler("ungueltig", `${ungueltig}.`);
  const offen = nichtUnterstuetzt(eingabe);
  if (offen.length > 0) return fehler("nicht-unterstuetzt", `Sozialversicherung mit ${offen.join(", ")} ist nicht unterstützt.`);
  if (eingabe.personengruppe === "beschaeftigt") {
    const mehr = svBeschaeftigtJahr(jahr);
    if (!mehr) return fehler("nicht-hinterlegt", `Für ${jahr} sind nur Werte für Minijobs hinterlegt, nicht für versicherungspflichtig Beschäftigte.`);
    const w = { ...sv.werte, ...mehr.werte };
    const grund = nichtRechenbar(eingabe, w);
    return grund ? fehler("nicht-unterstuetzt", grund) : { ok: true, ...beschaeftigt(eingabe, w) };
  }
  if (eingabe.personengruppe === "ggf") return { ok: true, ...ohneSv() };
  const ueber = zurGrenze(eingabe) > sv.werte.geringfuegigkeitsgrenze ? eingabe.ueberschreitung : undefined;
  return { ok: true, ...minijob(eingabe, sv.werte), ...(ueber ? { ueberschreitung: ueber } : {}) };
}

/** Jahre, deren Werte am Tag `heute` fehlen: das laufende Jahr (siehe `fehlendeJahre`) */
export function fehlendeSozialversicherungJahre(heute: Date): number[] {
  return fehlendeJahre(heute, SOZIALVERSICHERUNG_JAHRE);
}
