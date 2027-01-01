import { isPersonengesellschaft, faltZeile, fristUeberfaellig, periodKey, textWert, type Bundesland, type VatPeriod } from "@haben/core";
import { and, eq, inArray } from "drizzle-orm";
import { kleinunternehmerHistory, loadCompany } from "../stammdaten/index.ts";
import { db, schema } from "../../db/index.ts";
import { euerAbgegebeneJahre } from "../auswertungen/index.ts";
import { gbrGewstPflicht } from "../jahreserklaerung/index.ts";
import { openAppealDeadlines } from "./postfach.ts";
import { loadActiveCertificate } from "../elster/index.ts";
import { einbehaltFristen, freistellungFristen } from "./fristen-bau.ts";
import { alsAuskunft, meldetSteuerberatung } from "./fristen-beratung.ts";
import { vertragsFristen } from "./fristen-vertraege.ts";
import { tokenFristen } from "./fristen-tokens.ts";
import { kassenFristen } from "./fristen-ladenkasse.ts";
import { webhookFristen } from "./fristen-webhooks.ts";
import { zugangsFristen } from "./fristen-zugaenge.ts";
import { abgegebeneZeitraeume, ersterBuchungsmonat, ladeSelbstGeschuldet, loadDauerfrist, loadFrequencies } from "../umsatzsteuer/index.ts";
import {
  type Kontext,
  erklaerungFristen,
  hinterlegungFristen,
  kapestFristen,
  lohnFristen,
  sondervorauszahlungFristen,
  ustvaFristen,
  vorauszahlungFristen,
  ossFristen,
  zmFristen,
} from "./fristen-arten.ts";

export type FristArt =
  | "ustva"
  | "zm"
  | "oss"
  | "kapest"
  | "lsta"
  | "lstb"
  | "erklaerung"
  | "hinterlegung"
  | "vorauszahlung"
  | "einspruch"
  | "zertifikat"
  | "sv"
  | "lohn"
  | "zugang"
  | "einbehalt"
  | "freistellung"
  | "kasse"
  | "vertrag";

export interface Frist {
  /** stabil je Dokument (Bereitstellung), nicht je Steuerfall; dient auch als UID im Kalender */
  id: string;
  art: FristArt;
  /** JJJJ-MM-TT */
  datum: string;
  titel: string;
  detail: string;
  /** Warum die Voranmeldung hier nötig ist, obwohl sie es sonst nicht wäre; steht auch im Detail, die Seite zeigt nur ihn */
  grund?: string;
  /** erledigt/offen, wo Haben es weiß; hinweis bei Zahlungen, die Haben nicht nachverfolgt */
  status: "offen" | "erledigt" | "hinweis";
  /** Seite in Haben, auf der sich die Frist erledigen lässt */
  link: string;
  /** Nur bei Art `vertrag`: Name der Vorlage und letzter Tag der Laufzeit, zu dem gekündigt wird */
  vertrag?: { name: string; ende: string };
  /** Eigene Tage der Erinnerungsmail statt der eingestellten, etwa bei API-Tokens */
  stufen?: readonly number[];
  /** Meldung, die die Steuerberatung abgibt: Auskunft ohne Erinnerung (fristen-beratung.ts) */
  steuerberatung?: true;
}

const TAG = 86_400_000;
const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * TAG).toISOString().slice(0, 10);

/**
 * Alle Fristen der letzten 60 Tage bis in einem Jahr, dazu alles Offene aus der Vergangenheit, ab dem ersten
 * Buchungsmonat oder der ersten Voranmeldung und Erklärung aus Haben laut Firmendaten (#3662). Erledigt ist eine
 * Voranmeldung, Erklärung oder E-Bilanz, sobald sie echt übermittelt oder außerhalb von Haben abgegeben und hier vermerkt ist.
 */
export async function listFristen(today: string): Promise<Frist[]> {
  const [company, certificate, appeals, start, sentReturns, sentJahreserklaerungen, euerJahre, abschlussVermerke] = await Promise.all([
    loadCompany(),
    loadActiveCertificate(),
    openAppealDeadlines(today),
    ersterBuchungsmonat(today),
    abgegebeneZeitraeume(),
    db
      .select({ form: schema.annualSubmissions.form, year: schema.annualSubmissions.year })
      .from(schema.annualSubmissions)
      .where(and(inArray(schema.annualSubmissions.kind, ["send", "vermerk"]), eq(schema.annualSubmissions.ok, true))),
    // Die Anlage EÜR mit Betrieben ist erst mit der Abgabe jedes Betriebs erledigt (#484)
    euerAbgegebeneJahre(),
    // Die E-Bilanz, außerhalb von Haben übermittelt, und die Hinterlegung stehen als Vermerk zum Jahresabschluss da (#2174)
    db.select({ year: schema.abschlussVermerke.year, art: schema.abschlussVermerke.art }).from(schema.abschlussVermerke),
  ]);
  const vermerkt = (art: "ebilanz" | "hinterlegung") => abschlussVermerke.filter((v) => v.art === art).map((v) => v.year);
  const sentAnnual = [...sentJahreserklaerungen.filter((s) => s.form !== "euer"), ...[...euerJahre].map((year) => ({ form: "euer" as const, year }))];
  const bis = shift(today, 365);
  // Erledigtes der letzten 60 Tage zur Übersicht, Offenes ohne Grenze
  const seit = shift(today, -60);
  const c: Kontext = {
    today,
    bis,
    start,
    bundesland: company.bundesland as Bundesland | null,
    company,
    relevant: (datum: string, offen: boolean) => (datum >= seit || offen) && datum <= bis,
    kleinunternehmerAm: await kleinunternehmerHistory(),
    selbstGeschuldet: await ladeSelbstGeschuldet(),
  };
  const [frequencies, dauerfrist] = await Promise.all([loadFrequencies(), loadDauerfrist()]);
  const alle: Frist[] = [
    ...ustvaFristen(c, sentReturns, frequencies, dauerfrist),
    ...sondervorauszahlungFristen(c, frequencies, dauerfrist),
    ...(await zmFristen(c)),
    ...(await ossFristen(c)),
    ...(await jahresfristen(c, [...sentAnnual, ...vermerkt("ebilanz").map((year) => ({ form: "ebilanz", year }))])),
    ...hinterlegungFristen(c, vermerkt("hinterlegung")),
    ...vorauszahlungFristen(c),
    ...(await kapestFristen(c)),
    ...(await lohnFristen(c)),
  ];
  const fristen = (await meldetSteuerberatung()) ? alsAuskunft(alle, company, { heute: today, bis }) : alle;

  for (const appeal of appeals) {
    fristen.push({
      id: `einspruch-${appeal.bereitstellungId}`,
      art: "einspruch",
      datum: appeal.frist!.fristende,
      titel: `Einspruchsfrist: ${appeal.dateibezeichnung || appeal.filename}`,
      detail: `Bescheid${appeal.veranlagungszeitraum ? ` für ${appeal.veranlagungszeitraum}` : ""}, bekannt gegeben am ${appeal.frist!.bekanntgabe}`,
      status: "offen",
      link: "/finanzamt",
    });
  }

  if (certificate?.validUntil && certificate.validUntil <= bis) {
    fristen.push({
      id: `zertifikat-${certificate.id}`,
      art: "zertifikat",
      datum: certificate.validUntil,
      titel: "ELSTER-Zertifikat läuft ab",
      detail: `${certificate.filename}; in Mein ELSTER verlängern und neu hochladen`,
      status: "offen",
      link: "/einstellungen?bereich=elster",
    });
  }

  fristen.push(
    ...(await zugangsFristen(bis)),
    ...(await tokenFristen(today, bis)),
    ...(await webhookFristen()),
    ...(await kassenFristen(today, bis)),
    ...(await einbehaltFristen(today, bis)),
    ...(await freistellungFristen(today, bis)),
    ...(await vertragsFristen(today, bis)),
  );
  return fristen.sort((a, b) => a.datum.localeCompare(b.datum) || a.titel.localeCompare(b.titel));
}

const OHNE_STEUER: readonly KalenderTermin["art"][] = ["aufgabe", "vertrag", "zugang", "lohn", "einbehalt", "freistellung", "hinterlegung"];

/** Vertragsfristen, Freigaben zum Kontoabruf und die Hinterlegung (HGB) sind keine Steuerfristen; danach heißen Kalender und Mail */
export const istSteuerfrist = (frist: Pick<KalenderTermin, "art">) => !OHNE_STEUER.includes(frist.art);

/**
 * Überfällige Fristen für „Zu erledigen“ auf der Übersicht (#2103), wie auf der Seite Fristen (`fristUeberfaellig`), ohne
 * die, für die die Übersicht eine eigene Aufgabe hat: die Voranmeldung des Zeitraums `zeitraum`, Einsprüche (Bescheid
 * prüfen) und das Zertifikat
 */
export async function ueberfaelligeFristen(today: string, zeitraum: VatPeriod): Promise<Frist[]> {
  return (await listFristen(today)).filter(
    (f) =>
      (fristUeberfaellig(f, today) || (f.art === "zugang" && f.datum <= shift(today, 30))) &&
      f.id !== `ustva-${periodKey(zeitraum)}` &&
      f.art !== "einspruch" &&
      f.art !== "zertifikat",
  );
}

/** Eine Frist oder, mit freigeschaltetem Abo, eine Aufgabe (kontaktpflege/kalender.ts) */
export type KalenderTermin = Pick<Frist, "id" | "datum" | "titel" | "detail" | "status" | "link" | "steuerberatung"> & { art: FristArt | "aufgabe" };

/**
 * Offene Fristen als iCalendar: ganztägige Termine mit Erinnerung drei Tage vorher und am Morgen des Tages.
 * Erledigtes fehlt, damit der Kalender nur zeigt, was noch zu tun ist.
 */
export function fristenToIcs(fristen: readonly KalenderTermin[], baseUrl: string, now = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Haben//Fristen//DE",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:Haben ${fristen.every(istSteuerfrist) ? "Steuerfristen" : "Fristen"}`,
    "X-PUBLISHED-TTL:PT6H",
  ];
  for (const frist of fristen.filter((f) => f.status !== "erledigt")) {
    const day = frist.datum.replace(/-/g, "");
    const next = shift(frist.datum, 1).replace(/-/g, "");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${frist.id}@haben`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day}`,
      `DTEND;VALUE=DATE:${next}`,
      `SUMMARY:${textWert(frist.titel)}`,
      `DESCRIPTION:${textWert(frist.detail)}`,
      `URL:${baseUrl}${frist.link}`,
      ...(frist.art === "vertrag" ? ["CATEGORIES:Vertragsfrist"] : []),
      "TRANSP:TRANSPARENT",
      ...(frist.steuerberatung ? [] : ["-P3D", "PT8H"]).flatMap((vorher) => [
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `DESCRIPTION:${textWert(frist.titel)}`,
        `TRIGGER:${vorher}`,
        "END:VALARM",
      ]),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(faltZeile).join("\r\n")}\r\n`;
}

/** Ohne bestätigte Angaben an die Prüfung erinnern. Schon vermerkte Abgaben bleiben in jedem Fall erledigt. */
async function jahresfristen(c: Kontext, gesendet: { form: string; year: number }[]) {
  const fristen = erklaerungFristen(c, gesendet);
  if (!isPersonengesellschaft(c.company.rechtsform) || c.company.einkunftsart !== "gewerbe") return fristen;
  const ergebnis: Frist[] = [];
  for (const frist of fristen) {
    if (!frist.id.startsWith("gewst-") || frist.status === "erledigt") {
      ergebnis.push(frist);
      continue;
    }
    const pflicht = await gbrGewstPflicht(Number(frist.id.slice("gewst-".length)));
    if (pflicht === null) ergebnis.push({ ...frist, titel: `${frist.titel} prüfen`, detail: "Angaben zur Gewerbesteuer noch nicht gespeichert" });
    if (pflicht) ergebnis.push(frist);
  }
  return ergebnis;
}
