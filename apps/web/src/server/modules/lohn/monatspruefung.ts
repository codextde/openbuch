import {
  abrechnungszeitraum,
  type Bestandteil,
  type Cents,
  formatEuro,
  formatHundredths,
  istKurzarbeit,
  kalenderjahr,
  mindestlohn,
  mindestlohnImMonat,
  monatsgrenzen,
  monatsname,
} from "@haben/core";
import { db } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { laufendesEntgelt } from "./jahresstand.ts";
import { ausfallOffen, ausfallText } from "./ausfall.ts";
import { auslandPunkte } from "./ausland.ts";
import { elstamPunkte } from "./elstam.ts";
import { kurzarbeitPunkte } from "./kurzarbeit-seite.ts";
import { externerLauf } from "./externer-lauf.ts";
import { fehlendeAngaben, payslipMitarbeiter } from "./employees.ts";
import type { Employee } from "./lohndaten.ts";
import { ladeLohndaten } from "./lohndaten.ts";
import { loadLohnbetrieb } from "./lohnbetrieb.ts";
import { type ZuschussOffen, zuschuesseDesMonats } from "./mutterschaft.ts";
import { zuschlaegeOffen, zuschlaegeText } from "./zuschlag-fortzahlung.ts";
import { umstieg } from "./umstieg.ts";
import { berechneMonat, vermerkImMonat } from "./berechnung.ts";
import { beschaeftigteImMonat, ENTWURF_MIT_VERMERK, payslipsImMonat, veraltet } from "./payroll.ts";

/*
 * Prüfung eines Monats vor dem Festschreiben: was die Abrechnung falsch machte (sperrt), was auffällt und was noch fehlt.
 * Jeder Punkt führt zu der Stelle, an der er sich beheben lässt.
 */

export interface Pruefpunkt {
  /** „sperrt“ macht das Ergebnis falsch oder verhindert das Festschreiben, „auffaellig“ ist zu klären, „offen“ kann warten */
  schwere: "sperrt" | "auffaellig" | "offen";
  /** Name der Person; leer für die Firma */
  wer: string;
  text: string;
  link: string;
}

/** Ab dieser Abweichung vom Vormonat fällt ein Brutto oder Netto auf, in Prozent */
const SCHWELLE = 5;

interface Betraege {
  brutto: Cents;
  netto: Cents;
}

const abweichung = (jetzt: Cents, vorher: Cents) => (vorher === 0 ? 0 : (Math.abs(jetzt - vorher) * 100) / vorher);

/** Ausbildung, vorgeschriebene Praktika und Geschäftsführung haben keinen Mindestlohn (§ 22 Abs. 1 und 3 MiLoG), Jugendliche ohne Berufsabschluss auch nicht (Abs. 2) */
function ohneMindestlohn(e: Pick<Employee, "art" | "gruppe" | "geburtsdatum">, jahr: number): boolean {
  if (e.art === "ggf" || ["azubi", "dual", "praktikum", "zwischenpraktikum", "geschaeftsfuehrung"].includes(e.gruppe)) return true;
  return e.gruppe === "schueler" && kalenderjahr(e.geburtsdatum) + 18 > jahr;
}

/** Lohn unter dem Mindestlohn für die vereinbarte Arbeitszeit (§ 1 MiLoG) */
export function mindestlohnPunkt(e: Pick<Employee, "art" | "gruppe" | "geburtsdatum" | "arbeitszeit">, brutto: Cents, jahr: number): string | null {
  if (ohneMindestlohn(e, jahr)) return null;
  const woche = e.arbeitszeit.reduce((s, n) => s + n, 0);
  const noetig = mindestlohnImMonat(jahr, woche);
  if (noetig === null || brutto >= noetig) return null;
  return `${formatEuro(brutto)} liegen unter dem Mindestlohn: ${formatHundredths(woche)} Stunden in der Woche zu ${formatEuro(mindestlohn(jahr)!)} sind ${formatEuro(noetig)} im Monat.`;
}

/** Sprung gegenüber dem Vormonat; ein gleiches Brutto mit anderem Netto liegt an Steuer oder Beiträgen */
export function sprungPunkt(jetzt: Betraege, vormonat: Betraege | null, name: string): string | null {
  if (!vormonat) return null;
  if (abweichung(jetzt.brutto, vormonat.brutto) >= SCHWELLE) return `Brutto ${formatEuro(jetzt.brutto)} statt ${formatEuro(vormonat.brutto)} im ${name}.`;
  if (abweichung(jetzt.netto, vormonat.netto) >= SCHWELLE) {
    return `Netto ${formatEuro(jetzt.netto)} statt ${formatEuro(vormonat.netto)} im ${name}, bei fast gleichem Brutto.`;
  }
  return null;
}

/** Beiträge zur privaten Versicherung, ohne die der Zuschuss oder die Vorsorgepauschale zu niedrig ausfällt */
export function pkvPunkt(e: Pick<Employee, "art" | "krankenversicherung" | "pkvBeitragKv" | "pkvBeitragPv" | "pkvBasisbeitrag">): string | null {
  if (e.art !== "beschaeftigt" || e.krankenversicherung !== "privat") return null;
  const fehlend = [
    ...(e.pkvBeitragKv ? [] : ["Beitrag zur Krankenversicherung"]),
    ...(e.pkvBeitragPv ? [] : ["Beitrag zur Pflegeversicherung"]),
    ...(e.pkvBasisbeitrag ? [] : ["Basisbeitrag für die Lohnsteuer"]),
  ];
  if (fehlend.length === 0) return null;
  return `Private Versicherung mit 0,00 €: ${fehlend.join(", ")}. Ohne die Beiträge ist der Zuschuss der Firma 0 € und die Lohnsteuer zu hoch. Trag sie aus der Bescheinigung der Versicherung ein.`;
}

const mitKurzarbeit = (p: { bestandteile: Bestandteil[] } | null) => p?.bestandteile.some((b) => istKurzarbeit(b.lohnart)) ?? false;

/** Eine Einmalzahlung im Monat oder im Vormonat ist kein Sprung */
const mitEinmalzahlung = (p: { bestandteile: Bestandteil[] } | null) => p?.bestandteile.some((b) => !b.laufend) ?? false;

function personPunkte(
  e: Employee,
  d: {
    year: number;
    month: number;
    jetzt: (Betraege & { bestandteile: Bestandteil[] }) | null;
    vormonat: (Betraege & { bestandteile: Bestandteil[] }) | null;
    kinderOffen: boolean;
    fehler: string | null;
  },
): Omit<Pruefpunkt, "wer" | "link">[] {
  const { year, month, jetzt, vormonat } = d;
  const fehlend = fehlendeAngaben(payslipMitarbeiter(e), { year, month });
  const zweiMonate = monatsgrenzen(month <= 2 ? year - 1 : year, month <= 2 ? month + 10 : month - 2).letzter;
  // Ein Teilmonat und der Stundenlohn sagen im einzelnen Monat nichts über Mindestlohn und Sprünge
  const zeitraum = abrechnungszeitraum(year, month, e.eintritt, e.austritt, e.fehlzeiten);
  const teilmonat = zeitraum === null || zeitraum.teilmonat || zeitraum.lohnzeiten[0]?.von !== zeitraum.von || zeitraum.lohnzeiten[0]?.bis !== zeitraum.bis;
  const kurzarbeit = mitKurzarbeit(jetzt);
  const mindest = jetzt && mindestlohnPunkt(e, teilmonat || kurzarbeit || e.stundenlohn !== null ? e.monatsgehalt : laufendesEntgelt(jetzt), year);
  const vergleichbar =
    !teilmonat && !kurzarbeit && !mitKurzarbeit(vormonat) && e.stundenlohn === null && !mitEinmalzahlung(jetzt) && !mitEinmalzahlung(vormonat);
  const sprung = jetzt && vergleichbar && sprungPunkt(jetzt, vormonat, month === 1 ? monatsname(year - 1, 12) : monatsname(year, month - 1));
  const pkv = pkvPunkt(e);
  const ohneStunden = e.art !== "ggf" && e.arbeitszeit.length === 0;
  return [
    ...(d.fehler ? [{ schwere: "sperrt" as const, text: d.fehler }] : []),
    ...(fehlend.length > 0 ? [{ schwere: "sperrt" as const, text: `${fehlend.join(", ")} ${fehlend.length === 1 ? "fehlt" : "fehlen"}.` }] : []),
    ...(mindest ? [{ schwere: "auffaellig" as const, text: mindest }] : []),
    ...(sprung ? [{ schwere: "auffaellig" as const, text: sprung }] : []),
    ...(pkv ? [{ schwere: "auffaellig" as const, text: pkv }] : []),
    ...(e.art !== "ggf" && !e.svNummer
      ? [
          {
            schwere: "offen" as const,
            text: e.eintritt <= zweiMonate ? "Die Versicherungsnummer fehlt seit mehr als zwei Monaten." : "Die Versicherungsnummer fehlt noch.",
          },
        ]
      : []),
    ...(ohneStunden ? [{ schwere: "offen" as const, text: "Die Arbeitszeit fehlt, der Mindestlohn ist nicht geprüft." }] : []),
    ...(d.kinderOffen
      ? [{ schwere: "offen" as const, text: "Die Kinder stehen nur als Zahl da; mit Geburtsdatum endet der Abschlag im richtigen Monat." }]
      : []),
  ];
}

const zuschussText = ({ betrag, eingetragen }: ZuschussOffen): string =>
  betrag === null
    ? "Für den Zuschuss zum Mutterschaftsgeld fehlt das Netto der letzten drei Monate."
    : `Der Zuschuss zum Mutterschaftsgeld über ${formatEuro(betrag)} ist noch nicht übernommen${eingetragen > 0 ? `, eingetragen sind ${formatEuro(eingetragen)}` : ""}.`;

const RANG = { sperrt: 0, auffaellig: 1, offen: 2 } as const;

/** Punkte zu allen, die im Monat abzurechnen und noch nicht festgeschrieben sind, und zur Firma; das Wichtigste zuerst */
export async function monatspruefung(year: number, month: number): Promise<Pruefpunkt[]> {
  const vor = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const [company, betrieb, alle, payslips, vormonat] = await Promise.all([
    loadCompany(),
    loadLohnbetrieb(),
    beschaeftigteImMonat(year, month, db),
    payslipsImMonat(year, month, db),
    payslipsImMonat(vor.year, vor.month, db),
  ]);
  const abrechnung = (liste: typeof payslips, id: string) => liste.find((p) => p.employeeId === id && !p.storno) ?? null;
  const wer = (e: Employee) => ({ wer: `${e.vorname} ${e.nachname}`, link: `/lohn/mitarbeiter/${e.id}` });
  const ohneLauf = alle.filter((e) => vermerkImMonat(e, year, month));
  const trotzVermerk = ohneLauf
    .filter((e) => abrechnung(payslips, e.id)?.lockedAt === null)
    .map((e): Pruefpunkt => ({ schwere: "sperrt", text: ENTWURF_MIT_VERMERK, ...wer(e) }));
  const offen = alle.filter((e) => !ohneLauf.includes(e) && !abrechnung(payslips, e.id)?.lockedAt);
  if (offen.length === 0) return trotzVermerk;
  const daten = await ladeLohndaten(
    db,
    offen.map((e) => e.id),
  );
  const zuschuesse = await zuschuesseDesMonats(year, month);
  /** Nur Mutterschutz im ganzen Monat: Es fehlt der Zuschuss, nicht der Vermerk „ruhend“ */
  const nurZuschuss = (e: Employee) =>
    zuschuesse.some((z) => z.employeeId === e.id) && abrechnungszeitraum(year, month, e.eintritt, e.austritt, e.fehlzeiten)?.lohnzeiten.length === 0;
  const jePerson = offen.map(async (e): Promise<Pruefpunkt[]> => {
    const entwurf = abrechnung(payslips, e.id);
    const vorschau = entwurf || !company.bundesland ? null : await berechneMonat(db, e, year, month, company.bundesland);
    const alt = entwurf !== null && veraltet(entwurf, e);
    const jetzt = alt ? null : (entwurf ?? (vorschau?.ok ? vorschau : null));
    return personPunkte(e, {
      year,
      month,
      jetzt,
      vormonat: abrechnung(vormonat, e.id),
      kinderOffen: !daten.angaben(e.id)?.kinder && e.kinderUnter25 > 0,
      fehler: alt
        ? "Die Stammdaten haben sich seit dem Entwurf geändert. Den Entwurf unten neu berechnen."
        : vorschau && !vorschau.ok && !nurZuschuss(e)
          ? vorschau.meldung
          : null,
    }).map((p) => ({ ...p, ...wer(e) }));
  });
  const punkte = (await Promise.all(jePerson)).flat();
  const wechsel = await umstieg();
  const ohneVortrag = wechsel.jahr === year && wechsel.bisMonat < month ? wechsel.personen.filter((p) => p.status === "fehlt") : [];
  const elstam = await elstamPunkte(offen, year, month);
  const ausland = await auslandPunkte(offen, year, month);
  const kurzarbeit = await kurzarbeitPunkte(offen, year, month);
  const ausfall = await ausfallOffen(db, offen, year, month);
  const zuschlaege = await zuschlaegeOffen(db, offen, year, month);
  const firma: Pruefpunkt[] = [
    ...(await externerLauf(year, month)),
    ...(company.bundesland
      ? []
      : [
          {
            schwere: "sperrt" as const,
            wer: "",
            text: "In den Firmendaten fehlt das Bundesland; davon hängen Kirchensteuer und Pflegeversicherung ab.",
            link: "/einstellungen?bereich=firma",
          },
        ]),
    ...(betrieb.betriebsnummer || offen.every((e) => e.art === "ggf")
      ? []
      : [
          {
            schwere: "offen" as const,
            wer: "",
            text: "Die Betriebsnummer der Firma fehlt; das SV-Meldeportal fragt danach.",
            link: "/einstellungen?bereich=lohn",
          },
        ]),
    ...offen
      .filter((e) => ohneVortrag.some((p) => p.id === e.id))
      .map((e) => ({
        schwere: "offen" as const,
        wer: `${e.vorname} ${e.nachname}`,
        text: `Die Werte bis ${monatsname(year, wechsel.bisMonat)} aus dem bisherigen Programm fehlen; davon hängen Einmalzahlungen und die Lohnsteuerbescheinigung ab.`,
        link: "/lohn/umstieg",
      })),
    ...offen
      .filter((e) => (ausfall.get(e.id) ?? []).length > 0)
      .map((e) => ({ schwere: "auffaellig" as const, ...wer(e), text: ausfallText(ausfall.get(e.id)!), link: `/lohn/abwesenheiten/${e.id}` })),
    ...offen
      .filter((e) => zuschlaege.has(e.id))
      .map((e) => ({ schwere: "auffaellig" as const, ...wer(e), text: zuschlaegeText(zuschlaege.get(e.id)!), link: `/lohn/abwesenheiten/${e.id}` })),
    ...offen.flatMap((e) =>
      zuschuesse
        .filter((z) => z.employeeId === e.id)
        .map((z) => ({ schwere: "sperrt" as const, ...wer(e), text: zuschussText(z), link: `/lohn/abwesenheiten/${e.id}` })),
    ),
    ...ausland.map(({ employeeId, text }) => ({
      schwere: "auffaellig" as const,
      ...wer(offen.find((o) => o.id === employeeId)!),
      text,
      link: "/lohn/ausland",
    })),
    ...kurzarbeit.map(({ employeeId, schwere, text }) => ({ schwere, ...wer(offen.find((o) => o.id === employeeId)!), text, link: "/lohn/kurzarbeit" })),
    ...elstam.map(({ employeeId, text }) => {
      const e = offen.find((o) => o.id === employeeId);
      return { schwere: "offen" as const, wer: e ? `${e.vorname} ${e.nachname}` : "", text, link: "/lohn/elstam" };
    }),
  ];
  return [...firma, ...trotzVermerk, ...punkte].sort((a, b) => RANG[a.schwere] - RANG[b.schwere]);
}
