import {
  aktivrenteAus,
  formatDecimal,
  formatEuro,
  type Bestandteil,
  type LegalInfo,
  nachDemNetto,
  pauschaleSteuern,
  PAUSCHSTEUER_SELBST,
  type SvBeitraege,
  vorlaeufigText,
} from "@haben/core";
import { formatDate, formatIban } from "./format.ts";
import { legalLine, renderBlattPdf } from "./pdf.ts";
import { printableText } from "./printable-text.ts";
import type { Letterhead } from "./types.ts";

/*
 * Entgeltabrechnung eines Monats als PDF/A-3b. Inhalt nach § 108 Abs. 1 GewO (Abrechnungszeitraum, Zusammensetzung des
 * Arbeitsentgelts, Art und Höhe der Abzüge) und als Entgeltbescheinigung nach § 108 Abs. 3 Satz 1 GewO mit den Angaben
 * aus § 1 der Entgeltbescheinigungsverordnung (EntgBV, https://www.gesetze-im-internet.de/entgbv/__1.html):
 * Abs. 1 Nr. 1 bis 11 zu Arbeitgeber und Beschäftigtem, Abs. 2 Nr. 1 bis 7 zu den Entgeltbestandteilen, Abs. 4 die
 * Kennzeichnung. Gerechnet ist alles vorher (`lohnabrechnung` in @haben/core); hier wird nur formatiert.
 */

export interface LohnabrechnungDocument extends Letterhead {
  arbeitgeber: { name: string; strasse: string; plz: string; ort: string };
  /** Pflichtangaben einer GmbH oder UG (§ 35a Abs. 1 GmbHG) */
  legalInfo?: LegalInfo;
  arbeitnehmer: {
    vorname: string;
    nachname: string;
    strasse: string;
    plz: string;
    ort: string;
    geburtsdatum: string;
    personalnummer: number;
    steuerId: string;
    svNummer: string;
    iban: string;
  };
  jahr: number;
  monat: number;
  zahltag: string;
  ausgestellt: string;
  eintritt: string;
  /** Nur in der Abrechnung des letzten Monats (§ 1 Abs. 1 Nr. 5 EntgBV) */
  austritt: string | null;
  steuertage: number;
  svTage: number;
  /** Urlaubskonto am Monatsende; fehlt, wenn es niemand führt */
  urlaub?: string | null;
  /** Notiz an die Person */
  notiz?: string | null;
  beschaeftigung: string;
  /** Weitere Beschäftigungen bei anderen Arbeitgebern (§ 1 Abs. 1 Nr. 10 EntgBV) */
  mehrfach?: boolean;
  steuer: { steuerklasse: number; faktor: number; kinderfreibetraege: number; konfession: string | null; freibetrag: number; hinzurechnung: number };
  /** Null ohne Sozialversicherung (Gesellschafter-Geschäftsführer) */
  sv: null | {
    personengruppe: string;
    beitragsgruppen: string;
    einzugsstelle: string;
    /** § 1 Abs. 1 Nr. 9 EntgBV */
    pflegeKennziffer: string;
    uebergangsbereich: boolean;
  };
  bestandteile: Bestandteil[];
  betraege: {
    brutto: number;
    steuerBrutto: number;
    svBrutto: number;
    pauschalBrutto: number;
    lohnsteuer: number;
    soli: number;
    kirchensteuer: number;
    sv: SvBeitraege;
    netto: number;
    zuschuss: number;
    auszahlung: number;
  };
  /** Noch nicht festgeschrieben: Kennzeichnung als Entwurf */
  entwurf: boolean;
  /** Stufe C: als Entwurf gegenzuprüfen, bis ein echter Fall gegengerechnet ist */
  gegenpruefen: boolean;
}

const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const STEUERKLASSEN = ["", "I", "II", "III", "IV", "V", "VI"];

const ja = (b: boolean) => (b ? "ja" : "nein");

/** „01.10.2026 – 31.10.2026“ */
function abrechnungszeitraum(jahr: number, monat: number): string {
  const mm = String(monat).padStart(2, "0");
  const letzter = new Date(Date.UTC(jahr, monat, 0)).getUTCDate();
  return `01.${mm}.${jahr} – ${letzter}.${mm}.${jahr}`;
}
const tausendstel = (n: number, stellen: number) => (n / 1000).toLocaleString("de-DE", { minimumFractionDigits: stellen, maximumFractionDigits: 3 });
const row = (label: string, value: string) => ({ label, value });
const minus = (cents: number) => formatEuro(-cents);

function steuerZeilen(d: LohnabrechnungDocument) {
  const s = d.steuer;
  return [
    row("Steuer-ID", d.arbeitnehmer.steuerId || "–"),
    row("Steuerklasse", `${STEUERKLASSEN[s.steuerklasse]}${s.faktor !== 1000 ? `, Faktor ${tausendstel(s.faktor, 3)}` : ""}`),
    row("Kinderfreibeträge", tausendstel(s.kinderfreibetraege, 1)),
    row("Kirchensteuermerkmal", s.konfession ?? "keine Kirchensteuerpflicht"),
    row("Freibetrag, Hinzurechnungsbetrag", s.freibetrag || s.hinzurechnung ? `${formatEuro(s.freibetrag)}, ${formatEuro(s.hinzurechnung)} im Monat` : "keine"),
  ];
}

function svZeilen(d: LohnabrechnungDocument) {
  if (!d.sv) return [row("Sozialversicherung", "keine Beiträge (Gesellschafter-Geschäftsführer ohne Versicherungspflicht)")];
  return [
    row("Versicherungsnummer", d.arbeitnehmer.svNummer || "–"),
    row("Personengruppe", d.sv.personengruppe || "–"),
    row("Beitragsgruppenschlüssel", d.sv.beitragsgruppen || "–"),
    row("Einzugsstelle", d.sv.einzugsstelle || "–"),
    row("Pflegeversicherung, Kennziffer", d.sv.pflegeKennziffer),
    ...(d.sv.uebergangsbereich ? [row("Übergangsbereich", "Beschäftigung im Übergangsbereich nach § 20 Abs. 2 SGB IV")] : []),
  ];
}

const mitStunden = (b: Bestandteil) =>
  b.menge === undefined ? b.bezeichnung : `${b.bezeichnung} (${formatDecimal(b.menge)} Std.${b.satz === undefined ? "" : ` × ${formatEuro(b.satz)}`})`;

/** Abzüge und Zahlungen nach dem Netto (§ 1 Abs. 2 Nr. 5 bis 7 EntgBV) */
function nachNetto(d: LohnabrechnungDocument) {
  const werk = d.betraege.sv.zuschuss?.rv ?? 0;
  const { sachbezug, vorsorge, posten } = nachDemNetto({ bestandteile: d.bestandteile, netto: d.betraege.netto, auszahlung: d.betraege.auszahlung });
  return [
    ...(sachbezug > 0 ? [row("Sachbezüge, nicht ausgezahlt", minus(sachbezug))] : []),
    ...(vorsorge > 0 ? [row("Betriebsrente, an den Anbieter gezahlt", minus(vorsorge))] : []),
    ...(werk > 0 ? [row("Zuschuss zum Versorgungswerk (§ 172a SGB VI)", formatEuro(werk))] : []),
    ...posten.map((b) => row(mitStunden(b), b.betrag < 0 ? minus(-b.betrag) : formatEuro(b.betrag))),
  ];
}

/** Bezüge einzeln nach Art, mit den Angaben nach § 1 Abs. 2 Nr. 1 EntgBV */
function bezuege(d: LohnabrechnungDocument) {
  return d.bestandteile
    .filter((b) => b.wirkung !== "netto")
    .map((b) => ({
      label: mitStunden(b),
      art: b.laufend ? "laufend" : "einmalig",
      steuer: b.pauschalBesteuert || b.pauschal ? "pauschal" : b.aktivrente ? (b.aktivrente === b.betrag ? "nein" : "teilweise") : ja(b.steuerpflichtig),
      sv: ja(b.svPflichtig),
      gesamt: ja(b.gesamtbrutto),
      value: formatEuro(b.betrag),
    }));
}

const OHNE_STEUERN = { lohnsteuer: 0, soli: 0, kirchensteuer: 0 };
const OHNE_BEITRAEGE = { kv: 0, pv: 0, rv: 0, av: 0 };

/** Gesetzliche Abzüge, laufend und einmalig getrennt (§ 1 Abs. 2 Nr. 3 EntgBV); Zeilen mit 0 nur, wo sie zur Art gehören */
function abzuege(d: LohnabrechnungDocument) {
  const b = d.betraege;
  const sv = b.sv;
  const einmal = d.bestandteile.find((x) => x.steuern) ?? d.bestandteile.find((x) => !x.laufend);
  const st = einmal?.steuern ?? OHNE_STEUERN;
  const be = sv.einmalig ?? OHNE_BEITRAEGE;
  const pauschal = b.pauschalBrutto > 0 && b.steuerBrutto === 0;
  const steuern = (l: number, soli: number, kirche: number) =>
    pauschal ? [] : [row("Lohnsteuer", minus(l)), row("Solidaritätszuschlag", minus(soli)), row("Kirchensteuer", minus(kirche))];
  // Im Minijob trägt der Beschäftigte nur den Anteil zur Rentenversicherung; Zweige ohne Anteil fallen weg
  const beitraege = (kv: number, pv: number, rv: number, av: number) =>
    d.sv
      ? (
          [
            ["Krankenversicherung", kv],
            ["Pflegeversicherung", pv],
            ["Rentenversicherung", rv],
            ["Arbeitslosenversicherung", av],
          ] as const
        )
          .filter(([, an]) => an !== 0)
          .map(([label, an]) => row(label, minus(an)))
      : [];
  return {
    laufend: [
      ...steuern(b.lohnsteuer - st.lohnsteuer, b.soli - st.soli, b.kirchensteuer - st.kirchensteuer),
      ...beitraege(sv.kv.an + sv.kvZusatz.an - be.kv, sv.pv.an - be.pv, sv.rv.an - be.rv, sv.av.an - be.av),
    ],
    einmalig: einmal ? [...steuern(st.lohnsteuer, st.soli, st.kirchensteuer), ...beitraege(be.kv, be.pv, be.rv, be.av)] : [],
  };
}

/** Pauschale Lohnsteuer auf den ganzen Lohn: 25 % kurzfristig, 20 % beim zusammengerechneten Minijob */
const pauschalText = (satz: number) => (satz === 2500 ? "Pauschale Steuern 25 % (§ 40a Abs. 1 EStG)" : "Pauschale Steuern 20 % (§ 40a Abs. 2a EStG)");

/** Zur Information: was der Arbeitgeber zusätzlich trägt; kein Teil der Auszahlung */
function arbeitgeberZeilen(d: LohnabrechnungDocument) {
  const sv = d.betraege.sv;
  const aufLohn = d.bestandteile.find((b) => b.pauschalBesteuert && b.pauschal)?.pauschal;
  const { p25, p30 } = pauschaleSteuern(d.bestandteile.filter((b) => !b.pauschalBesteuert));
  // Trägt die Person die pauschale Steuer auf ihren Lohn selbst, steht sie bei den Abzügen
  const selbst = d.bestandteile.some((b) => b.lohnart === PAUSCHSTEUER_SELBST);
  const zeilen = [
    row("Krankenversicherung", formatEuro(sv.kv.ag + sv.kvZusatz.ag)),
    row("Pflegeversicherung", formatEuro(sv.pv.ag)),
    row("Rentenversicherung", formatEuro(sv.rv.ag)),
    row("Arbeitslosenversicherung", formatEuro(sv.av.ag)),
    row("Umlage U1", formatEuro(sv.umlagen.u1)),
    row("Umlage U2", formatEuro(sv.umlagen.u2)),
    row("Insolvenzgeldumlage", formatEuro(sv.umlagen.insolvenzgeld)),
    row("Pauschsteuer (§ 40a Abs. 2 EStG)", formatEuro(selbst ? 0 : sv.pauschsteuer)),
    ...(aufLohn && !selbst ? [row(pauschalText(aufLohn.satz), formatEuro(aufLohn.lohnsteuer + aufLohn.soli + aufLohn.kirchensteuer))] : []),
    row("Pauschale Steuern 25 % (§ 40 Abs. 2 EStG)", formatEuro(p25.lohnsteuer + p25.soli + p25.kirchensteuer)),
    row("Pauschale Steuern 30 % (§ 37b EStG)", formatEuro(p30.lohnsteuer + p30.soli + p30.kirchensteuer)),
  ];
  return zeilen.filter((z) => z.value !== formatEuro(0));
}

/** Druckfertige Texte für templates/lohnabrechnung.typ */
export function lohnabrechnungPdfData(d: LohnabrechnungDocument) {
  const a = d.arbeitgeber;
  const n = d.arbeitnehmer;
  const name = `${n.vorname} ${n.nachname}`;
  const zeitraum = `${MONATE[d.monat - 1]} ${d.jahr}`;
  const b = d.betraege;
  const einmalig = (trifftZu: (x: Bestandteil) => boolean) => d.bestandteile.filter((x) => !x.laufend && trifftZu(x)).reduce((s, x) => s + x.betrag, 0);
  const frei = aktivrenteAus(d.bestandteile);
  const sonstigeBezuege = einmalig((x) => x.steuerpflichtig && !x.pauschalBesteuert) - aktivrenteAus(d.bestandteile.filter((x) => !x.laufend));
  const zuschuss = b.zuschuss - (b.sv.zuschuss?.rv ?? 0);
  const svEinmalig = einmalig((x) => x.svPflichtig);
  const { laufend, einmalig: abzuegeEinmalig } = abzuege(d);
  return {
    docTitle: `Entgeltabrechnung ${zeitraum} ${name}`,
    author: a.name,
    title: `Entgeltabrechnung ${zeitraum}`,
    // § 1 Abs. 4 EntgBV
    kennzeichnung: "Bescheinigung nach § 108 Absatz 3 Satz 1 der Gewerbeordnung",
    entwurf: d.entwurf ? (d.gegenpruefen ? "Entwurf – gegen ein Lohnprogramm oder die Steuerberatung gegenprüfen" : "Entwurf – nicht festgeschrieben") : null,
    senderLine: [a.name, a.strasse, `${a.plz} ${a.ort}`].join(" · "),
    recipient: [name, n.strasse, `${n.plz} ${n.ort}`].filter((s) => s.trim()),
    meta: [
      row("Personalnummer", String(n.personalnummer)),
      row("Abrechnungszeitraum", abrechnungszeitraum(d.jahr, d.monat)),
      row("Zahltag", formatDate(d.zahltag)),
      row("Datum", formatDate(d.ausgestellt)),
    ],
    person: [
      row("Arbeitgeber", `${a.name}, ${a.strasse}, ${a.plz} ${a.ort}`),
      row("Beschäftigte(r)", `${name}, ${[n.strasse, `${n.plz} ${n.ort}`.trim()].filter(Boolean).join(", ")}`),
      row("Geburtsdatum", formatDate(n.geburtsdatum)),
      row("Beschäftigung", d.beschaeftigung),
      row("Beschäftigt seit", formatDate(d.eintritt)),
      ...(d.austritt ? [row("Beschäftigungsende", formatDate(d.austritt))] : []),
      row("Steuertage, SV-Tage", `${d.steuertage}, ${d.svTage}`),
      row("Mehrfachbeschäftigung", ja(d.mehrfach ?? false)),
      ...(d.urlaub ? [row(`Urlaub ${d.jahr}`, d.urlaub)] : []),
    ],
    steuer: steuerZeilen(d),
    sv: svZeilen(d),
    bezuege: bezuege(d),
    brutto: [
      row("Steuerpflichtiger Arbeitslohn, laufend", formatEuro(b.steuerBrutto - sonstigeBezuege)),
      row("Steuerpflichtiger Arbeitslohn, sonstige Bezüge", formatEuro(sonstigeBezuege)),
      ...(frei > 0 ? [row("Steuerfrei als Aktivrente (§ 3 Nr. 21 EStG)", formatEuro(frei))] : []),
      row("Sozialversicherungsbrutto, laufend", formatEuro(b.svBrutto - svEinmalig)),
      row("Sozialversicherungsbrutto, einmalig", formatEuro(svEinmalig)),
      ...(b.pauschalBrutto > 0 ? [row("Pauschal besteuerte Bezüge (§ 40a EStG)", formatEuro(b.pauschalBrutto))] : []),
      row("Gesamtbrutto", formatEuro(b.brutto)),
    ],
    abzuege: laufend,
    abzuegeEinmalig,
    netto: row("Nettoentgelt", formatEuro(b.netto)),
    nachNetto: nachNetto(d),
    zuschuss: zuschuss > 0 ? row("Zuschuss zur privaten Kranken- und Pflegeversicherung", formatEuro(zuschuss)) : null,
    auszahlung: row("Auszahlungsbetrag", formatEuro(b.auszahlung)),
    ueberweisung: n.iban ? `Überwiesen auf IBAN ${formatIban(n.iban)}` : null,
    notiz: d.notiz ? printableText(d.notiz) : null,
    arbeitgeber: arbeitgeberZeilen(d),
    vorlaeufig: vorlaeufigText(b.sv.werte),
    hinweis: "Das Kirchensteuermerkmal darfst du schwärzen (§ 2 Abs. 2 EntgBV).",
    footer: [[a.name, a.strasse, `${a.plz} ${a.ort}`], [], []],
    legal: legalLine(d.legalInfo),
  };
}

export function buildLohnabrechnungPdf(d: LohnabrechnungDocument): Promise<Uint8Array> {
  return renderBlattPdf("lohnabrechnung.typ", lohnabrechnungPdfData(d), d.ausgestellt, "Entgeltabrechnung", d);
}
