import { isDeepStrictEqual } from "node:util";
import {
  abrechnungszeitraum,
  anteiligesGehalt,
  brauchtJahresstand,
  type Bundesland,
  type Cents,
  gerechneteBeitragsgruppen,
  gerechnetePersonengruppe,
  kurzlohn,
  lohnabrechnung,
  type LohnabrechnungEingabe,
  type LohnabrechnungErgebnis,
  type Fehlzeit,
  monatsgrenzen,
} from "@haben/core";
import { type Db, db, type Tx } from "../../db/index.ts";
import type { LohnVermerk, PayslipMitarbeiter } from "../../db/schema.ts";
import { ausgleichImDezember } from "./ausgleich-monate.ts";
import { offenerVorschuss, postenImMonat } from "./bezuege.ts";
import { fahrtenImMonat } from "./dienstwagen-fahrten.ts";
import { offeneKorrekturen } from "./korrektur-offen.ts";
import { andereFehlzeiten, type Grundlage, imZeitraum, ladeGrundlagen, mitAusgleich } from "./grundlage.ts";
import { type Employee, hinweiseZuStammdaten, LohnError, payslipMitarbeiter } from "./employees.ts";
import { spaeterFreigestellt } from "./ausland-daten.ts";
import { grundlohnVon, jahresstandVor } from "./jahresstand.ts";
import { kurzarbeitVon } from "./kurzarbeit-daten.ts";
import { loadLohnbetrieb } from "./lohnbetrieb.ts";
import type { Payslip, PayslipMitStorno } from "./payroll.ts";
import { abgerechneteMonate, fruehereKurzfristige } from "./sonderfaelle.ts";
import { pfaendungenVon, vorsorgeStandVor } from "./pfaendungen.ts";
import { minijobJahr, regelmaessigeVon } from "./regelmaessig.ts";
import { ueberschreitung } from "./ueberschreitung.ts";

/*
 * Rechnung eines Monats aus Stammdaten und Monatsangaben, ohne zu speichern: für Entwurf und Vorschau, zum Vergleich mit
 * einer festgeschriebenen Abrechnung und nach einem Storno. Was sich nicht sicher rechnen lässt, kommt mit dem Grund zurück.
 */

/** Eigene Schlüssel, die nicht zu dem passen, was die Stammdaten ergeben */
function andereSchluessel(m: PayslipMitarbeiter): string | null {
  const [gruppe, beitraege] = [gerechnetePersonengruppe(m), gerechneteBeitragsgruppen(m)];
  if (!gruppe || !beitraege || (m.personengruppe === gruppe && m.beitragsgruppen === beitraege)) return null;
  const rat =
    m.lohn.art === "minijob"
      ? "Prüfe Krankenversicherung und Befreiung von der Rentenversicherung in den Stammdaten oder leere die Schlüssel."
      : "Wähle in den Stammdaten die besondere Beschäftigung, etwa „Auszubildende“ oder „Werkstudent“, oder trag die Rente ein; die Schlüssel folgen daraus. Gibt es dort nichts Passendes, lass die Person extern abrechnen.";
  return `Mit Personengruppe ${m.personengruppe} und Beitragsgruppe ${m.beitragsgruppen} rechnet OpenBuch hier nicht, nur mit ${gruppe} und ${beitraege}. ${rat}`;
}

/** Was in den Stammdaten gegen eine richtige Rechnung spricht */
function stammdatenFehler(m: PayslipMitarbeiter): string | null {
  if (m.lohn.art === "ggf" && m.statusfeststellung === "versicherungspflichtig") {
    return "Die Statusfeststellung hat Versicherungspflicht ergeben; der Mitarbeiter ist kein Gesellschafter-Geschäftsführer ohne SV-Pflicht.";
  }
  return andereSchluessel(m);
}

/** Was neben den Stammdaten in die Rechnung eines Monats eingeht */
type Monatsangaben = Omit<LohnabrechnungEingabe, "jahr" | "monat" | "stammdaten" | "bundesland" | "geburtsdatum">;

/** Was nur an der Abrechnung selbst steht: anderes laufendes Entgelt, Grund einer Überschreitung im Minijob, Lohn bei anderen nach dem Austritt */
export interface EigeneAngaben {
  entgelt?: number | undefined;
  grund?: string | undefined;
  nachAustritt?: number | undefined;
}

const KINDER_UNGEKLAERT =
  "Es fehlt, ob die Person Kinder hat. Kinderlose ab 23 zahlen einen Zuschlag zur Pflegeversicherung (§ 55 Abs. 3 SGB XI). Beantworte die Frage in den Stammdaten.";

export type Rechnung = LohnabrechnungErgebnis & { mitarbeiter: PayslipMitarbeiter };

/** Rechnet den Monat mit den Bezügen und Abzügen, die für ihn eingetragen sind; was fehlt, steht in der Meldung */
export async function berechneMonat(q: Db | Tx, e: Employee, year: number, month: number, land: Bundesland, eigene: EigeneAngaben = {}): Promise<Rechnung> {
  try {
    return berechne(e, year, month, land, await angabenDesMonats(q, e, year, month, land, eigene));
  } catch (error) {
    if (error instanceof LohnError) return { ok: false, grund: "ungueltig", meldung: error.message, mitarbeiter: payslipMitarbeiter(e) };
    throw error;
  }
}

/** Rechnet den Monat für einen Mitarbeiter mit den genannten Angaben, ohne zu speichern */
export function berechne(e: Employee, year: number, month: number, land: Bundesland, angaben: Monatsangaben): Rechnung {
  const mitarbeiter = payslipMitarbeiter(e);
  if (e.kinderUngeklaert && e.art === "beschaeftigt" && e.krankenversicherung === "gesetzlich" && e.versicherung?.kv !== "frei") {
    return { ok: false, grund: "ungueltig", meldung: KINDER_UNGEKLAERT, mitarbeiter };
  }
  return berechneStand(mitarbeiter, year, month, land, angaben);
}

/** Rechnet mit einem Stand der Stammdaten, wie ihn auch eine Abrechnung festhält */
function berechneStand(mitarbeiter: PayslipMitarbeiter, year: number, month: number, land: Bundesland, angaben: Monatsangaben): Rechnung {
  const fehler = stammdatenFehler(mitarbeiter);
  if (fehler) return { ok: false, grund: "ungueltig", meldung: fehler, mitarbeiter };
  const r = lohnabrechnung({
    jahr: year,
    monat: month,
    stammdaten: mitarbeiter.lohn,
    bundesland: land,
    geburtsdatum: mitarbeiter.geburtsdatum,
    ...angaben,
  });
  return r.ok ? { ...r, hinweise: [...hinweiseZuStammdaten(mitarbeiter), ...r.hinweise], mitarbeiter } : { ...r, mitarbeiter };
}

/** Vermerk „kein Lohn in Haben“, der den Monat betrifft: extern abgerechnet oder ruhend */
export function vermerkImMonat(e: Pick<Employee, "lohnVermerke">, year: number, month: number): LohnVermerk | null {
  const monat = `${year}-${String(month).padStart(2, "0")}`;
  return e.lohnVermerke.find((v) => v.von <= monat && (v.bis === null || monat <= v.bis)) ?? null;
}

const andereBetraege = (p: Payslip, r: Rechnung) =>
  r.ok && (r.brutto !== p.brutto || r.auszahlung !== p.auszahlung || r.lohnsteuer !== p.lohnsteuer || r.sv.arbeitgeber !== p.svArbeitgeber);

/** Seit dem Festschreiben kam eine Bescheinigung zum Ausland dazu oder fiel weg */
export const anderesAusland = (p: Pick<Payslip, "mitarbeiter">, e: Employee): boolean => !isDeepStrictEqual(p.mitarbeiter.lohn.ausland, e.ausland);

/** Lohn bei anderen, mit dem die Steuer auf Einmaliges nach dem Austritt gerechnet ist; fehlt ohne und in älteren Abrechnungen */
const lohnBeiAnderen = (p: Pick<Payslip, "bestandteile">) => p.bestandteile.find((b) => b.nachAustritt !== undefined)?.nachAustritt;

/**
 * Warum ein festgeschriebener Monat heute anders herauskäme: Fehlzeit, geänderte Lohndaten, ein endgültiger Jahreswert, Steuer nach dem
 * Austritt ohne den Lohn bei anderen oder ein Jahresausgleich, der nicht erlaubt war
 */
export type Ursache = "fehlzeit" | "daten" | "werte" | "jahreslohn" | "ausgleich";

/**
 * Festgeschriebene Abrechnungen, die heute andere Beträge ergäben: Lohndaten oder Zeiten ohne Lohn des Monats sind nach dem
 * Festschreiben geändert, oder ein vorläufiger Jahreswert ist endgültig. Entgelt, Bezüge und Abzüge des Monats bleiben. Auch
 * ein Dezember gehört dazu, dessen Jahresausgleich inzwischen nicht mehr erlaubt ist.
 */
export async function ueberholte(
  payslips: PayslipMitStorno[],
  employees: Employee[],
  land: Bundesland | null,
  geaendertAm: (employeeId: string) => Date | null,
): Promise<Map<string, Ursache>> {
  const ids = new Map<string, Ursache>();
  if (!land) return ids;
  const grundlagen = await ladeGrundlagen(db, payslips);
  for (const p of payslips) {
    const e = employees.find((x) => x.id === p.employeeId);
    if (!e || !p.lockedAt || p.storno) continue;
    const grundlage = grundlagen.get(p.id);
    const angaben = await angabenDesMonats(db, e, p.year, p.month, land, festeAngaben(p, e, grundlage)).catch((error: unknown) => {
      if (error instanceof LohnError) return null;
      throw error;
    });
    if (!angaben) continue;
    const datenNeu = (geaendertAm(p.employeeId) ?? p.lockedAt) > p.lockedAt || anderesAusland(p, e);
    const mitWertenVonHeute = berechneStand(p.mitarbeiter, p.year, p.month, land, angaben);
    const werteNeu = mitWertenVonHeute.ok && !isDeepStrictEqual(mitWertenVonHeute.sv.werte, p.sv.werte);
    const zeitenNeu = grundlage !== undefined && andereFehlzeiten(p, grundlage, e.fehlzeiten ?? []);
    // Ein Anlass, der nach dem Festschreiben dazukam oder wegfiel, ändert die Sozialversicherungstage oder nur das Entgelt
    const tageNeu = mitWertenVonHeute.ok && mitWertenVonHeute.svTage !== p.svTage;
    const heutige = berechne(e, p.year, p.month, land, angaben);
    if (tageNeu || (zeitenNeu && (andereBetraege(p, mitWertenVonHeute) || unklaresEntgelt(p, e, grundlage) !== null))) ids.set(p.id, "fehlzeit");
    else if (datenNeu && andereBetraege(p, heutige)) ids.set(p.id, "daten");
    else if (werteNeu && andereBetraege(p, mitWertenVonHeute)) ids.set(p.id, "werte");
    else if (heutige.ok && lohnBeiAnderen(p) === undefined && lohnBeiAnderen(heutige) !== undefined && andereBetraege(p, heutige)) ids.set(p.id, "jahreslohn");
    else if (!heutige.ok && mitAusgleich(p)) ids.set(p.id, zeitenNeu ? "fehlzeit" : datenNeu ? "daten" : "ausgleich");
  }
  return ids;
}

type Zeiten = Pick<Employee, "arbeitszeit" | "fehlzeiten">;

/** Der Grundlohn ist das Gehalt des Monats, anteilig ohne diese Fehlzeiten und bei Kurzarbeit nach den Stunden */
function istGehalt(p: Payslip, arbeitszeit: Employee["arbeitszeit"], fehlzeiten: readonly Fehlzeit[]): boolean {
  const { lohn } = p.mitarbeiter;
  const zeitraum = abrechnungszeitraum(p.year, p.month, lohn.eintritt, lohn.austritt, fehlzeiten);
  const { kurzarbeit } = p.sv;
  return (
    zeitraum !== null &&
    (["kalendertage", "dreissigstel", "arbeitstage"] as const).some((m) => {
      const gehalt = anteiligesGehalt(lohn.monatsgehalt, zeitraum, p.year, p.month, m, arbeitszeit);
      return (gehalt !== null && kurzarbeit ? kurzlohn(gehalt, kurzarbeit) : gehalt) === grundlohnVon(p);
    })
  );
}

/**
 * Entgelt einer Abrechnung, wenn es vom Gehalt des Monats abweicht, und der Grund einer Überschreitung. `frueher`: Zeiten ohne
 * Lohn, mit denen sie gerechnet ist, wenn sich die Anlässe seitdem geändert haben
 */
export function eigeneAngaben(p: Payslip, e: Zeiten, frueher: readonly Fehlzeit[] = []): EigeneAngaben {
  const grundlohn = grundlohnVon(p);
  const regulaer = [e.fehlzeiten ?? [], frueher, []].some((fehlzeiten) => istGehalt(p, e.arbeitszeit, fehlzeiten));
  return { entgelt: grundlohn === 0 || regulaer ? undefined : grundlohn, grund: p.sv.ueberschreitung?.grund };
}

/** Angaben einer festgeschriebenen Abrechnung, wie sie gerechnet ist; hielt sie niemand fest, erkennt sie nur der Betrag */
export const festeAngaben = (p: Payslip, e: Zeiten, grundlage: Grundlage | undefined): EigeneAngaben => ({
  ...(grundlage?.entgelt === undefined
    ? eigeneAngaben(p, e, grundlage?.fehlzeiten)
    : { entgelt: grundlage.entgelt ?? undefined, grund: p.sv.ueberschreitung?.grund }),
  nachAustritt: lohnBeiAnderen(p),
});

/**
 * Entgelt eines Monats mit Fehlzeit, das nicht zum Gehalt mit den damaligen Zeiten passt, wenn niemand festhielt, ob es von Hand
 * eingetragen war. Dann sagt nur die Person, ob es bleibt oder aus dem Gehalt neu entsteht.
 */
export function unklaresEntgelt(p: Payslip, e: Zeiten, grundlage: Grundlage | undefined): Cents | null {
  if (!grundlage || grundlage.entgelt !== undefined) return null;
  const { erster, letzter } = monatsgrenzen(p.year, p.month);
  const mitFehlzeit = [grundlage.fehlzeiten, e.fehlzeiten ?? []].some((zeiten) => imZeitraum(zeiten, erster, letzter).length > 0);
  const grundlohn = grundlohnVon(p);
  return mitFehlzeit && grundlohn !== 0 && !istGehalt(p, e.arbeitszeit, grundlage.fehlzeiten) ? grundlohn : null;
}

/** Bezüge, Abzüge und Stände des Monats, mit dem Stand des Jahres von heute; ein LohnError, wenn etwas fehlt */
async function angabenDesMonats(
  q: Db | Tx,
  e: Employee,
  year: number,
  month: number,
  land: Bundesland,
  { entgelt, grund, nachAustritt }: EigeneAngaben,
): Promise<Monatsangaben> {
  const posten = await postenImMonat(q, e, year, month);
  const zahl = await ueberschreitung(q, e.id, year, month, grund);
  const vermerk = (jahr: number, monat: number) => vermerkImMonat(e, jahr, monat);
  const regelmaessig = await regelmaessigeVon(q, e, year, month);
  const betrieb = await loadLohnbetrieb(q);
  const fahrten = await fahrtenImMonat(q, e, year, month);
  const vorsorgeStand = await vorsorgeStandVor(q, e, year, month);
  const stand = brauchtJahresstand(posten) ? await jahresstandVor(q, e, year, month, vermerk) : null;
  return {
    fehlzeiten: e.fehlzeiten ?? [],
    ...(fahrten ? { dienstwagenFahrten: fahrten } : {}),
    ...(vorsorgeStand ? { vorsorgeStand } : {}),
    pfaendungen: await pfaendungenVon(q, e.id, year, month),
    ...(regelmaessig ? { regelmaessig } : {}),
    ...(e.art === "minijob" && e.gruppe !== "kurzfristig" ? { minijobJahr: await minijobJahr(q, e, year, month, vermerk, regelmaessig) } : {}),
    ...(entgelt ? { entgelt } : {}),
    ...(zahl ? { ueberschreitung: zahl } : {}),
    posten,
    ...(stand ? { ...stand, spaeterFreigestellt: await spaeterFreigestellt(q, e, year, month) } : {}),
    // Die Angabe gilt für das Jahr und kann nach dem Festschreiben kommen: Der Monat bleibt bei dem Lohn, mit dem er gerechnet ist
    ...(stand?.nachAustritt !== undefined && nachAustritt !== undefined ? { nachAustritt } : {}),
    korrekturen: await offeneKorrekturen(q, e.id, year, month),
    vorschussOffen: await offenerVorschuss(q, e.id, year, month),
    teilmonat: { methode: betrieb.teilmonat, arbeitszeit: e.arbeitszeit },
    ...(betrieb.kirchePauschal === "vereinfacht" ? { kirchePauschal: "vereinfacht" as const } : {}),
    ...(e.gruppe === "kurzfristig" ? { kurzfristigVorher: await fruehereKurzfristige(q, e) } : {}),
    ...(e.pauschal === 25 ? { kurzfristigMonate: await abgerechneteMonate(q, e.id) } : {}),
    ...(await kurzarbeitVon(q, e, year, month)),
    ...(await ausgleichImDezember(q, e, year, month, land)),
  };
}
