import {
  datumDeutsch,
  formatEuro,
  formatPercent,
  gruppeNebenAnderen,
  jahresmeldungFrist,
  kalenderjahr,
  lohnsteuerVorlaeufig,
  lstbFrist,
  mitDienstwagen,
  type RegelmaessigeBezuege,
  regelmaessigesEntgelt,
  sozialversicherungJahr,
  svBeschaeftigtJahr,
} from "@haben/core";
import { db } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { turnusDesJahres } from "./anmeldung-turnus.ts";
import { listKassen } from "./krankenkassen.ts";
import type { Employee } from "./lohndaten.ts";
import { mindestlohnPunkt } from "./monatspruefung.ts";
import { vermerkImMonat } from "./berechnung.ts";
import { beschaeftigteImMonat } from "./payroll.ts";
import { regelmaessigeVon } from "./regelmaessig.ts";

/*
 * Checkliste zum Jahreswechsel im Dezember und Januar: neue Werte, Sätze der Kassen, wer versicherungsfrei,
 * versicherungspflichtig oder Minijobber wird, und die Meldungen für das alte Jahr.
 */

export interface WechselPunkt {
  /** Zu klären, bevor der Januar gerechnet wird; sonst nur zur Kenntnis */
  pruefen: boolean;
  wer: string;
  text: string;
  link: string;
}

/**
 * Was die Grenzen des neuen Jahres für eine Person ändern. Versicherungsfrei wird erst, wer über der Grenze des alten und
 * des neuen Jahres verdient, und das zum Jahreswechsel (§ 6 Abs. 4 SGB V).
 */
export function grenzenPunkte(
  dezember: Employee | null,
  januar: Employee,
  neu: number,
  bezuege: { dezember?: RegelmaessigeBezuege | undefined; januar?: RegelmaessigeBezuege | undefined } = {},
): string[] {
  if (januar.art !== "beschaeftigt") return [];
  // Ausbildung und vorgeschriebenes Praktikum sind nie ein Minijob (§ 7 Abs. 1 S. 2 SGB V)
  const { ausbildung, kvFrei } = gruppeNebenAnderen(januar.gruppe);
  const alt = svBeschaeftigtJahr(neu - 1)?.werte.jaeg;
  const jaeg = svBeschaeftigtJahr(neu)?.werte.jaeg;
  const minijob = sozialversicherungJahr(neu)?.werte.geringfuegigkeitsgrenze;
  const entgelt = regelmaessigesEntgelt(januar, bezuege.januar);
  if (minijob !== undefined && entgelt <= minijob && !ausbildung) {
    return [`${formatEuro(entgelt)} im Monat sind ab Januar ${neu} ein Minijob (Grenze ${formatEuro(minijob)}). Trag die neue Art ab Januar ein.`];
  }
  if (jaeg === undefined || alt === undefined || kvFrei) return [];
  const pflichtig = januar.krankenversicherung === "gesetzlich" && !januar.kvFreiwillig;
  if (pflichtig && entgelt > jaeg && dezember?.art === "beschaeftigt" && regelmaessigesEntgelt(dezember, bezuege.dezember) > alt) {
    return [
      `Über der Jahresarbeitsentgeltgrenze ${neu - 1} und ${neu} (${formatEuro(jaeg * 12)}): ab Januar nicht mehr krankenversicherungspflichtig. Trag „freiwillig versichert“ oder die private Versicherung ab Januar ein.`,
    ];
  }
  // Wer am 31.12.2026 versicherungsfrei und privat versichert war, behält 2027 eine eigene, niedrigere Grenze
  const eigene = dezember?.art === "beschaeftigt" && dezember.krankenversicherung === "privat" && januar.krankenversicherung === "privat";
  const grenze = (eigene && svBeschaeftigtJahr(neu)?.werte.jaegPrivatVor2027) || jaeg;
  if (!pflichtig && entgelt <= grenze) {
    return [
      `Nicht mehr über der Jahresarbeitsentgeltgrenze ${neu} (${formatEuro(grenze * 12)}${grenze === jaeg ? "" : " für am 31.12.2026 privat Versicherte, § 6 Abs. 8 SGB V"}): ab Januar krankenversicherungspflichtig, außer mit Befreiung (§ 8 Abs. 1 Nr. 1 SGB V) oder der Grenze für am 31.12.2002 privat Versicherte (§ 6 Abs. 7 SGB V).`,
    ];
  }
  return [];
}

function werteText(neu: number): string {
  const minijob = sozialversicherungJahr(neu);
  const beschaeftigt = svBeschaeftigtJahr(neu);
  if (!minijob || !beschaeftigt) return `Die Werte für ${neu} sind noch nicht hinterlegt; ohne sie lässt sich der Januar nicht abrechnen.`;
  const vorlaeufig = [lohnsteuerVorlaeufig(neu), ...Object.values(minijob.vorlaeufig ?? {}), ...Object.values(beschaeftigt.vorlaeufig ?? {})].filter(Boolean);
  return vorlaeufig.length > 0 ? `Die Werte für ${neu} sind hinterlegt, vorläufig sind: ${vorlaeufig.join("; ")}.` : `Die Werte für ${neu} sind hinterlegt.`;
}

const TURNUS = { monatlich: "monatlich", vierteljaehrlich: "vierteljährlich", jaehrlich: "jährlich" } as const;

/** Punkte zum Wechsel in das Jahr `neu`; leer, wenn niemand beschäftigt ist */
export async function jahreswechsel(neu: number): Promise<WechselPunkt[]> {
  const alt = neu - 1;
  const [company, dezember, januar, turnus] = await Promise.all([
    loadCompany(),
    beschaeftigteImMonat(alt, 12, db),
    beschaeftigteImMonat(neu, 1, db),
    turnusDesJahres(neu),
  ]);
  if (dezember.length === 0 && januar.length === 0) return [];
  const person = (e: Employee) => ({ wer: `${e.vorname} ${e.nachname}`, link: `/lohn/mitarbeiter/${e.id}` });
  const aktiv = januar.filter((e) => !vermerkImMonat(e, neu, 1));
  // Folgen auf ältere Sätze welche mit Beginn im neuen Jahr, steht fest, was gilt; die ersten stammen nur aus den Lohndaten einer Person
  const fest = new Set(
    (await listKassen())
      .filter(({ saetze: [erster, ...spaetere] }) => erster && kalenderjahr(erster.gueltigAb) < neu && spaetere.some((s) => kalenderjahr(s.gueltigAb) === neu))
      .map((k) => k.betriebsnummer),
  );
  const kassen = aktiv
    .filter((e) => e.art === "beschaeftigt" && !fest.has(e.krankenkasseBetriebsnummer))
    .map((e) => ({
      ...person(e),
      pruefen: true,
      text: `${e.krankenkasse || "Krankenkasse"}: Gelten ${neu} noch ${[
        ...(e.krankenversicherung === "gesetzlich" ? [`Zusatzbeitrag ${formatPercent(e.zusatzbeitrag)}`] : []),
        ...(e.u1Satz === null ? [] : [`U1 ${formatPercent(e.u1Satz)}`]),
        `U2 ${formatPercent(e.u2Satz)}`,
      ].join(", ")}?`,
    }));
  const bezuege = new Map<string, { dezember?: RegelmaessigeBezuege | undefined; januar?: RegelmaessigeBezuege | undefined }>();
  for (const e of aktiv.filter((x) => x.art === "beschaeftigt")) {
    const d = dezember.find((x) => x.id === e.id);
    bezuege.set(e.id, {
      januar: mitDienstwagen(await regelmaessigeVon(db, e, neu, 1), e, neu, 1),
      dezember: d && mitDienstwagen(await regelmaessigeVon(db, d, alt, 12), d, alt, 12),
    });
  }
  const grenzen = aktiv.flatMap((e) => {
    const texte = grenzenPunkte(dezember.find((d) => d.id === e.id) ?? null, e, neu, bezuege.get(e.id));
    const mindest = mindestlohnPunkt(e, e.monatsgehalt, neu);
    return [...texte, ...(mindest ? [mindest] : [])].map((text) => ({ ...person(e), pruefen: true, text }));
  });
  return [
    { pruefen: false, wer: "", text: werteText(neu), link: "" },
    ...grenzen,
    ...kassen,
    {
      pruefen: true,
      wer: "",
      text: `Lohnsteuer-Anmeldung ${neu}: ${TURNUS[turnus.turnus]}. Stimmt das mit dem Finanzamt überein?`,
      link: `/lohn/anmeldung/${neu}`,
    },
    ...(dezember.some((e) => e.art !== "ggf")
      ? [
          {
            pruefen: false,
            wer: "",
            text: `Jahresmeldungen ${alt} zur Sozialversicherung bis ${datumDeutsch(jahresmeldungFrist(alt, []))}.`,
            link: `/sv-meldeportal?jahr=${alt}&monat=12`,
          },
        ]
      : []),
    {
      pruefen: false,
      wer: "",
      text: `Lohnsteuerbescheinigungen ${alt} bis ${datumDeutsch(lstbFrist(alt, company.bundesland))}.`,
      link: `/lohn/bescheinigung/${alt}`,
    },
  ];
}
