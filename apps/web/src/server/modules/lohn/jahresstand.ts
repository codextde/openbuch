import {
  abrechnungszeitraum,
  beitragsfreiNachAustritt,
  type Bestandteil,
  type Jahresstand,
  jahrNachAustritt,
  kalenderjahr,
  monatsgrenzen,
  monatsname,
  type Vorjahresstand,
  VORSORGE_UMWANDLUNG,
} from "@haben/core";
import { and, asc, eq, gte, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { mitarbeiterAngaben } from "../../db/openbuch/lohn.ts";
import { lohnVortraege } from "../../db/openbuch/lohnbezuege.ts";
import type { LohnVermerk } from "../../db/schema.ts";
import { LohnError, payslipMitarbeiter } from "./employees.ts";
import { nachElstam } from "./sonderfaelle.ts";
import { type Employee, ladeLohndaten } from "./lohndaten.ts";

/*
 * Stand des Jahres vor einem Monat. Steuer (§ 39b Abs. 3 EStG) und Beiträge (§ 23a SGB IV) auf Einmaliges hängen an allen
 * Monaten davor: aus den festgeschriebenen Abrechnungen oder als Vortrag aus dem bisherigen Programm.
 */

/**
 * Laufender Barlohn einer Abrechnung, ohne Einmalzahlungen; ein Sachbezug zählt nicht zum Mindestlohn (§ 107 GewO), umgewandelter Lohn
 * schon: Vereinbarungen nach § 1a BetrAVG bleiben unberührt (BT-Drs. 18/1558, S. 35)
 */
export const laufendesEntgelt = (p: { bestandteile: Bestandteil[] }): number =>
  p.bestandteile.filter((b) => b.laufend && b.gesamtbrutto && b.wirkung !== "sachbezug" && b.lohnart !== VORSORGE_UMWANDLUNG).reduce((s, b) => s + b.betrag, 0);

/** Grundlohn einer Abrechnung ohne die Bezüge daneben */
export const grundlohnVon = (p: { bestandteile: Bestandteil[] }): number =>
  p.bestandteile.filter((b) => b.laufend && b.lohnart === undefined && !b.sachbezug).reduce((s, b) => s + b.betrag, 0);

/** Einmaliges im Brutto einer Abrechnung, zusammengefasst; null ohne */
export function einmaligesVon(p: { bestandteile: Bestandteil[] }): { bezeichnung: string; betrag: number } | null {
  const einmalig = p.bestandteile.filter((b) => !b.laufend && b.gesamtbrutto);
  if (einmalig.length === 0) return null;
  return { bezeichnung: einmalig.map((b) => b.bezeichnung).join(", "), betrag: einmalig.reduce((s, b) => s + b.betrag, 0) };
}

const aufzaehlung = (year: number, monate: number[]) => monate.map((m) => monatsname(year, m)).join(", ");

/** Festgeschriebene, nicht stornierte Abrechnungen des Jahres vor dem Monat */
function abrechnungenVor(q: Db | Tx, employeeId: string, year: number, month: number) {
  const p = schema.payslips;
  return q
    .select({ month: p.month, mitarbeiter: p.mitarbeiter, bestandteile: p.bestandteile, steuerBrutto: p.steuerBrutto, sv: p.sv, svTage: p.svTage })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), eq(p.year, year), lt(p.month, month), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(asc(p.month));
}
type Abrechnung = Awaited<ReturnType<typeof abrechnungenVor>>[number];

const vortraegeVon = (q: Db | Tx, employeeId: string, abJahr: number) =>
  q
    .select()
    .from(lohnVortraege)
    .where(and(eq(lohnVortraege.employeeId, employeeId), gte(lohnVortraege.jahr, abJahr)));
type Vortrag = Awaited<ReturnType<typeof vortraegeVon>>[number];

const summe = <T>(liste: readonly T[], f: (x: T) => number) => liste.reduce((s, x) => s + f(x), 0);

/** Tage mit Beiträgen im Zweig; Zeiten ohne zählen dort für die anteilige Jahresgrenze nicht (§ 23a Abs. 3 Satz 2 SGB IV) */
const tageIn = (zweig: "kv" | "rv", abrechnungen: readonly Abrechnung[]) =>
  summe(abrechnungen, (a) => (a.mitarbeiter.lohn.versicherung?.[zweig] === "frei" ? 0 : a.svTage));

const versicherungsstand = ({ versicherung: v }: Pick<Employee, "versicherung">) =>
  `${v?.kv ?? "voll"} ${v?.rv ?? "voll"} ${v?.av ?? "voll"} ${v?.ausbildung ?? false}`;

/** Beitragspflichtiges Entgelt der Abrechnungen; was nach der Märzklausel zum Vorjahr zählt, steht getrennt */
function beitragspflichtig(abrechnungen: readonly Abrechnung[]) {
  const klausel = abrechnungen.flatMap((a) => (a.sv.einmalig?.vorjahr ? [a.sv.einmalig] : []));
  const insVorjahr = { kv: summe(klausel, (x) => x.kvPv), pv: summe(klausel, (x) => x.kvPv), rvAv: summe(klausel, (x) => x.rvAv) };
  const alles = {
    kv: summe(abrechnungen, (a) => a.sv.bemessung.kvPv),
    pv: summe(abrechnungen, (a) => a.sv.bemessung.pv ?? a.sv.bemessung.kvPv),
    rvAv: summe(abrechnungen, (a) => a.sv.bemessung.rvAv),
  };
  return { imJahr: { kv: alles.kv - insVorjahr.kv, pv: alles.pv - insVorjahr.pv, rvAv: alles.rvAv - insVorjahr.rvAv }, insVorjahr };
}

/** Monate der Beschäftigung, die weder abgerechnet noch vorgetragen sind, getrennt nach solchen, die ruhen */
function ohneAbrechnung(e: Employee, year: number, bis: number, abrechnungen: readonly Abrechnung[], vortrag: Vortrag | undefined, vermerk: Vermerk) {
  if (jahrNachAustritt(e.austritt, year)) return { fehlend: [], ruhend: [] };
  const erster = kalenderjahr(e.eintritt) === year ? Number(e.eintritt.slice(5, 7)) : 1;
  const letzter = e.austritt !== null && kalenderjahr(e.austritt) === year ? Math.min(bis, Number(e.austritt.slice(5, 7))) : bis;
  const monate = Array.from({ length: Math.max(letzter - erster + 1, 0) }, (_, i) => erster + i).filter(
    (m) => m > (vortrag?.bisMonat ?? 0) && !abrechnungen.some((a) => a.month === m),
  );
  const ruht = (m: number) => vermerk(year, m)?.grund === "ruhend";
  return { fehlend: monate.filter((m) => !ruht(m)), ruhend: monate.filter(ruht) };
}

type Vermerk = (jahr: number, monat: number) => LohnVermerk | null;

/**
 * Sozialversicherungstage der ruhenden Monate: Unbezahlt frei zählt bis zu einem Monat (§ 7 Abs. 3 SGB IV), Krankengeld,
 * Elternzeit und Dienst nicht. `ohneAnlass` sind Monate, für die kein Anlass den Grund nennt.
 */
function ruhendeTage(e: Employee, year: number, monate: readonly number[]): { svTage: number; ohneAnlass: number[] } {
  const zeiten = monate.map((m) => ({ m, z: abrechnungszeitraum(year, m, e.eintritt, e.austritt, e.fehlzeiten) }));
  return {
    svTage: summe(zeiten, ({ z }) => z?.svTage ?? 0),
    ohneAnlass: zeiten.filter(({ z }) => z !== null && z.lohnzeiten.length > 0).map(({ m }) => m),
  };
}

/** Was ein Vortrag für die Beiträge auf Einmaliges braucht; leere Felder sind nicht 0, sie fehlen */
const fuerBeitraege = (v: Vortrag | undefined) => !v || ![v.werte.svTage, v.werte.svKv, v.werte.svRvAv].includes(undefined);

const beitraegeAus = (v: Vortrag | undefined) => ({ kv: v?.werte.svKv ?? 0, pv: v?.werte.svPv ?? v?.werte.svKv ?? 0, rvAv: v?.werte.svRvAv ?? 0 });

/** Stand des Vorjahres für die Märzklausel; undefined, wenn er nicht vollständig ist. Greift sie, lehnt der Rechenkern dann ab */
async function vorjahresstand(
  q: Db | Tx,
  e: Employee,
  jahr: number,
  schonZugeordnet: { kv: number; pv: number; rvAv: number },
  vortrag: Vortrag | undefined,
  vermerk: Vermerk,
): Promise<Vorjahresstand | undefined> {
  if (e.art !== "beschaeftigt" || kalenderjahr(e.eintritt) > jahr) return undefined;
  const abrechnungen = await abrechnungenVor(q, e.id, jahr, 13);
  const { fehlend, ruhend } = ohneAbrechnung(e, jahr, 12, abrechnungen, vortrag, vermerk);
  const ruhezeit = ruhendeTage(e, jahr, ruhend);
  if ((abrechnungen.length === 0 && !vortrag) || fehlend.length > 0 || ruhezeit.ohneAnlass.length > 0 || !fuerBeitraege(vortrag)) return undefined;
  const letzte = abrechnungen.at(-1)?.mitarbeiter.lohn;
  const zusatzbeitrag = letzte?.kv.art === "gesetzlich" ? letzte.kv.zusatzbeitrag : letzte ? 0 : vortrag?.werte.zusatzbeitrag;
  // Andere Art der Beschäftigung oder der Krankenversicherung im Vorjahr: Die Beiträge folgen dann anderen Regeln
  if (abrechnungen.some((a) => a.mitarbeiter.lohn.art !== e.art) || (letzte && letzte.kv.art !== e.krankenversicherung)) return undefined;
  if (abrechnungen.some((a) => versicherungsstand(a.mitarbeiter.lohn) !== versicherungsstand(e))) return undefined;
  if (zusatzbeitrag === undefined && e.krankenversicherung === "gesetzlich") return undefined;
  const { imJahr } = beitragspflichtig(abrechnungen);
  const davor = beitraegeAus(vortrag);
  return {
    svTage: summe(abrechnungen, (a) => a.svTage) + ruhezeit.svTage + (vortrag?.werte.svTage ?? 0),
    beitragspflichtig: {
      kv: imJahr.kv + davor.kv + schonZugeordnet.kv,
      pv: imJahr.pv + davor.pv + schonZugeordnet.pv,
      rvAv: imJahr.rvAv + davor.rvAv + schonZugeordnet.rvAv,
    },
    zusatzbeitrag: zusatzbeitrag ?? 0,
    pflege: letzte?.pflege ?? { kinderlosenzuschlag: e.kinderlosenzuschlag, kinderUnter25: e.kinderUnter25 },
  };
}

/** Steuerpflichtige sonstige Bezüge einer Abrechnung, ohne die Aktivrente */
const sonstigeBezuege = (p: Abrechnung): number =>
  summe(p.bestandteile, (b) => (!b.laufend && b.steuerpflichtig && b.gesamtbrutto ? b.betrag - (b.aktivrente ?? 0) : 0));

/**
 * Zahlung in einem Jahr nach dem Austritt. Die Steuer braucht den Lohn, den die Person in dem Jahr bei anderen hat, nach ihrer Angabe;
 * hochrechnen lässt sich hier nichts (R 39b.6 Abs. 3 LStR). Nach einer Wiedereinstellung gehört die Zahlung zur neuen Beschäftigung, denn
 * die Jahresgrenze zählt alle beim selben Arbeitgeber (§ 23a Abs. 3 Satz 2 SGB IV).
 */
async function pruefeJahrNachAustritt(q: Db | Tx, e: Employee, year: number, month: number, bekannt: boolean): Promise<void> {
  const { letzter } = monatsgrenzen(year, month);
  const [neu] = await q
    .select({ id: mitarbeiterAngaben.id })
    .from(mitarbeiterAngaben)
    .innerJoin(schema.employees, eq(schema.employees.id, mitarbeiterAngaben.id))
    .where(and(sql`${mitarbeiterAngaben.angaben} ->> 'vorherigeBeschaeftigungId' = ${e.id}`, lte(schema.employees.eintritt, letzter)));
  if (neu) throw new LohnError("Die Person ist seit dem Austritt wieder eingestellt. Trag die Zahlung bei der neuen Beschäftigung ein.");
  const nachMerkmalen = nachElstam(e) || beitragsfreiNachAustritt(e.austritt, year, month);
  if (nachMerkmalen && !bekannt) {
    throw new LohnError(
      `Die Beschäftigung endete vor ${year}. Frag die Person, was sie ${year} voraussichtlich bei anderen Arbeitgebern verdient, und trag es am Bezug ein, 0 ohne anderen Lohn. Arbeitet sie schon woanders, gilt Steuerklasse VI: Trag sie ab ${monatsname(year, month)} in den Stammdaten ein.`,
    );
  }
}

/**
 * Krankenkasse und Pflegemerkmale des letzten Monats mit Beiträgen: Was nach dem Austritt oder in einer Ruhezeit gezahlt wird, gehört
 * zu ihm (§ 23a Abs. 2 SGB IV). Die Steuer bleibt beim Monat der Zahlung.
 */
async function zuordnung(
  q: Db | Tx,
  e: Employee,
  year: number,
  month: number,
  abrechnungen: readonly Abrechnung[],
  vortrag: Vortrag | undefined,
): Promise<Pick<Jahresstand, "zugeordnet">> {
  if (e.art !== "beschaeftigt" || abrechnungszeitraum(year, month, e.eintritt, e.austritt, e.fehlzeiten)?.svTage) return {};
  const letzte = abrechnungen.findLast((a) => a.svTage > 0)?.mitarbeiter.lohn ?? (vortrag && (await stammdatenIm(q, e.id, year, vortrag.bisMonat!)));
  return letzte ? { zugeordnet: { kv: letzte.kv, pflege: letzte.pflege } } : {};
}

/** Stammdaten eines Monats, den das bisherige Programm abgerechnet hat */
async function stammdatenIm(q: Db | Tx, employeeId: string, year: number, month: number) {
  const [zeile] = await q.select().from(schema.employees).where(eq(schema.employees.id, employeeId));
  return payslipMitarbeiter((await ladeLohndaten(q, [employeeId])).imMonat(zeile!, year, month)).lohn;
}

/** Stand vor dem Monat für `lohnabrechnung`; ein LohnError, wenn dafür etwas fehlt */
export async function jahresstandVor(
  q: Db | Tx,
  e: Employee,
  year: number,
  month: number,
  vermerk: Vermerk,
): Promise<{ jahresstand: Jahresstand; vorarbeitgeber?: number; nachAustritt?: number; vorjahr?: Vorjahresstand }> {
  const [abrechnungen, vortraege] = [await abrechnungenVor(q, e.id, year, month), await vortraegeVon(q, e.id, year - 1)];
  const vortrag = vortraege.find((v) => v.jahr === year && v.art === "system");
  if (e.art === "beschaeftigt" && !fuerBeitraege(vortrag)) {
    throw new LohnError(
      "Für die Einmalzahlung fehlen im Vortrag aus dem bisherigen Programm die Sozialversicherungstage oder das beitragspflichtige Entgelt. Ergänze sie auf der Seite der Person unter „Vorträge“.",
    );
  }
  const { fehlend, ruhend } = ohneAbrechnung(e, year, month - 1, abrechnungen, vortrag, vermerk);
  if (fehlend.length > 0) {
    throw new LohnError(
      `Für die Einmalzahlung fehlen festgeschriebene Abrechnungen: ${aufzaehlung(year, fehlend)}. Von ihnen hängen Steuer und Beiträge ab. Wurden sie anderswo gerechnet, trag die Werte auf der Seite der Person unter „Vorträge“ ein.`,
    );
  }
  const ruhezeit = e.art === "beschaeftigt" ? ruhendeTage(e, year, ruhend) : { svTage: 0, ohneAnlass: [] };
  if (ruhezeit.ohneAnlass.length > 0) {
    throw new LohnError(
      `Für die Einmalzahlung fehlt, warum ${aufzaehlung(year, ruhezeit.ohneAnlass)} ohne Lohn war: Unbezahlt frei zählt bis zu einem Monat bei den Jahresgrenzen mit, Krankengeld und Elternzeit nicht (§ 7 Abs. 3 SGB IV). Trag den Anlass im SV-Meldeportal ein.`,
    );
  }
  if (abrechnungen.some((a) => a.mitarbeiter.lohn.art !== e.art)) {
    throw new LohnError("Im selben Jahr hat die Beschäftigungsart gewechselt. Eine Einmalzahlung rechnet OpenBuch dann nicht.");
  }
  const imJahrEingetreten = kalenderjahr(e.eintritt) === year;
  if (imJahrEingetreten && (await ladeLohndaten(q, [e.id])).angaben(e.id)?.vorherigeBeschaeftigungId) {
    throw new LohnError("Nach einem Wiedereintritt im selben Jahr zählt die frühere Beschäftigung mit. Eine Einmalzahlung rechnet OpenBuch dann nicht.");
  }
  const vorarbeitgeber = vortraege.find((v) => v.jahr === year && v.art === "vorarbeitgeber")?.werte.arbeitslohn;
  if (vorarbeitgeber === undefined && nachElstam(e) && imJahrEingetreten && Number(e.eintritt.slice(5, 7)) > 1) {
    throw new LohnError(
      `Der Eintritt war erst im ${monatsname(year, Number(e.eintritt.slice(5, 7)))}. Trag den Arbeitslohn früherer Arbeitgeber aus der Lohnsteuerbescheinigung ${year} ein, 0 ohne früheren Arbeitgeber.`,
    );
  }
  const nachAustritt = vortraege.find((v) => v.jahr === year && v.art === "nach_austritt")?.werte.arbeitslohn;
  if (jahrNachAustritt(e.austritt, year)) await pruefeJahrNachAustritt(q, e, year, month, nachAustritt !== undefined);
  const { imJahr, insVorjahr } = beitragspflichtig(abrechnungen);
  const davor = beitraegeAus(vortrag);
  const vorjahr =
    month <= 3
      ? await vorjahresstand(
          q,
          e,
          year - 1,
          insVorjahr,
          vortraege.find((v) => v.jahr === year - 1 && v.art === "system"),
          vermerk,
        )
      : undefined;
  const vorgetrageneMonate = vortrag?.bisMonat ?? 0;
  const [tageKv, tageRv] = [tageIn("kv", abrechnungen), tageIn("rv", abrechnungen)];
  const tageSonst = ruhezeit.svTage + (vortrag?.werte.svTage ?? 0);
  return {
    ...(vorarbeitgeber === undefined ? {} : { vorarbeitgeber }),
    ...(nachAustritt === undefined ? {} : { nachAustritt }),
    ...(vorjahr ? { vorjahr } : {}),
    jahresstand: {
      svTage: tageRv + tageSonst,
      ...(tageKv < tageRv ? { svTageKv: tageKv + tageSonst } : {}),
      arbeitslohn: summe(abrechnungen, (a) => a.steuerBrutto) + (vortrag?.werte.arbeitslohn ?? 0),
      sonstige: summe(abrechnungen, sonstigeBezuege) + (vortrag?.werte.einmalig ?? 0),
      // Für vorgetragene Monate gilt der Freibetrag von heute; einen anderen kennt OpenBuch nicht
      freibetrag: summe(abrechnungen, (a) => a.mitarbeiter.lohn.freibetrag ?? 0) + vorgetrageneMonate * e.freibetrag,
      hinzurechnung: summe(abrechnungen, (a) => a.mitarbeiter.lohn.hinzurechnung ?? 0) + vorgetrageneMonate * e.hinzurechnung,
      beitragspflichtig: { kv: imJahr.kv + davor.kv, pv: imJahr.pv + davor.pv, rvAv: imJahr.rvAv + davor.rvAv },
      einmalig: summe(abrechnungen, (a) => einmaligesVon(a)?.betrag ?? 0) + (vortrag?.werte.einmalig ?? 0),
      ...(await zuordnung(q, e, year, month, abrechnungen, vortrag)),
    },
  };
}
