import { euRegelsatz, euSteuersaetzeAm, EU_ZIELLAENDER, euSatzArt, OSS_BEGINN, steuerland } from "./eu-steuersaetze.ts";
import { TAX_RATES } from "./invoice.ts";
import { umsatzSaetzeAm } from "./tax-rate.ts";
import { landName } from "./laender.ts";
import { type BasisPoints, type Cents, formatEuro, roundHalfAwayFromZero, taxIncluded, taxOf } from "./money.ts";
import { istOss, type OssBehandlung } from "./oss-behandlungen.ts";
import { ossSchwelleNorm, USTG_3F_AB } from "./oss-registrierung.ts";
import type { OutgoingTaxDetails } from "./outgoing-tax.ts";
import { formatPercent } from "./skonto.ts";
import type { TaxTreatment } from "./treatment.ts";
import { vatTerritory, type VatTerritory } from "./vat-territories.ts";
import { kalenderjahr } from "./wirtschaftsjahr.ts";

/*
 * One-Stop-Shop, EU-Regelung (§ 18j UStG): wann die Steuer des Ziellands gilt, was eine Rechnung damit braucht, und die
 * Meldung je Kalendervierteljahr (§ 16 Abs. 1d UStG) mit Berichtigungen früherer Quartale.
 */

/** Ab `ab` gilt für Ware und digitale Leistungen an Privatkunden in der EU die Steuer des Ziellands oder wieder die deutsche */
export interface OssWechsel {
  ab: string;
  verfahren: "zielland" | "inland";
  /** Warum das Zielland gilt: Schwelle überschritten, auf sie verzichtet oder, seit 2027, beim BZSt angemeldet (oss-registrierung.ts) */
  grund: "schwelle" | "verzicht" | "registrierung" | null;
}

/** Was der Nutzer einträgt; „registrierung“ folgt aus der Anmeldung */
export type OssEintrag = OssWechsel & { grund: "schwelle" | "verzicht" | null };

export function ossWechselAm<W extends OssWechsel>(wechsel: readonly W[], tag: string): W | null {
  return wechsel.filter((w) => w.ab <= tag).toSorted((a, b) => b.ab.localeCompare(a.ab))[0] ?? null;
}

/** Gilt am Tag der Leistung die Steuer des Ziellands? */
export const ossGiltAm = (wechsel: readonly OssWechsel[], tag: string): boolean => ossWechselAm(wechsel, tag)?.verfahren === "zielland";

/** Was gegen einen weiteren Eintrag spricht; `angemeldet` = am Tag des Wechsels beim BZSt */
export function ossWechselProblem(
  bisher: readonly OssEintrag[],
  neu: OssEintrag,
  { vorjahrUeberSchwelle, angemeldet }: { vorjahrUeberSchwelle: boolean; angemeldet: boolean },
): string | null {
  if (neu.ab < OSS_BEGINN) return "Das Verfahren gibt es für Leistungen ab dem 1. Juli 2021.";
  const vorher = ossWechselAm(
    bisher.filter((w) => w.ab !== neu.ab),
    neu.ab,
  );
  if (neu.verfahren === "zielland") return vorher?.verfahren === "zielland" ? "Die Steuer des Ziellands gilt an diesem Tag schon." : null;
  if (vorher?.verfahren !== "zielland") return "An diesem Tag gilt schon die deutsche Umsatzsteuer.";
  // Die Schwelle gilt je Kalenderjahr: Zurück geht es nur zum Jahreswechsel, nach einem Verzicht erst nach zwei Kalenderjahren
  if (!neu.ab.endsWith("-01-01")) return "Zurück zur deutschen Umsatzsteuer geht es nur zum 1. Januar.";
  if (vorher.grund === "verzicht" && kalenderjahr(neu.ab) < kalenderjahr(vorher.ab) + 2) {
    return `Der Verzicht auf die Schwelle bindet dich zwei Kalenderjahre, also mindestens bis Ende ${kalenderjahr(vorher.ab) + 1} (${ossSchwelleNorm(neu.ab, "bindung")}).`;
  }
  if (vorjahrUeberSchwelle) {
    return `${kalenderjahr(neu.ab) - 1} lagen deine Umsätze über der Schwelle; ${kalenderjahr(neu.ab)} gilt deshalb weiter die Steuer des Ziellands.`;
  }
  return angemeldet && neu.ab >= USTG_3F_AB
    ? "Solange du beim BZSt angemeldet bist, gilt seit 2027 die Steuer des Ziellands (§ 3f Satz 4 UStG). Trag zuerst das Ende der Anmeldung ein."
    : null;
}

interface Anschrift {
  land: string;
  plz?: string | null | undefined;
  vatTerritory?: VatTerritory | null | undefined;
}

export interface OssPruefung {
  treatment: TaxTreatment;
  taxDetails: Pick<OutgoingTaxDetails, "foreignPlace" | "euConsumer"> | null | undefined;
  /** Sätze der Positionen ohne Kaution */
  rates: readonly BasisPoints[];
  leistungstag: string;
  /** Kunde und abweichende Lieferanschrift; null = noch keiner gewählt */
  kunde: (Anschrift & { ustId?: string | null | undefined }) | null;
  lieferung?: Anschrift | null | undefined;
  currency: string;
  abschlag: boolean;
  kleinunternehmer: boolean;
  /** Ob am Leistungstag die Steuer des Ziellands gilt (ossGiltAm) */
  zielland: boolean;
}

const satzText = (rate: BasisPoints) => formatPercent(rate).replace("\u00a0", " ");

/** Land, an das eine Rechnung die Steuer schuldet; null, solange keines gewählt ist */
export const ossLand = (treatment: string, details: Pick<OutgoingTaxDetails, "foreignPlace"> | null | undefined): string | null =>
  istOss(treatment) && details?.foreignPlace?.country ? steuerland(details.foreignPlace.country) : null;

/** Anschrift, nach der sich das Zielland richtet: bei Ware, wohin sie geht (§ 3c Abs. 1 UStG), sonst der Kunde (§ 3a Abs. 5 UStG) */
export const ossOrt = <A extends Anschrift>(treatment: OssBehandlung, kunde: A | null | undefined, lieferung?: A | null) =>
  treatment === "oss_ware" && lieferung?.land ? lieferung : kunde;

/** Zielland aus der Anschrift; null außerhalb der übrigen EU-Länder */
export function ossZielland(treatment: OssBehandlung, kunde: Anschrift | null | undefined, lieferung?: Anschrift | null): string | null {
  const ort = ossOrt(treatment, kunde, lieferung);
  if (!ort?.land || vatTerritory(ort.land.toUpperCase(), ort.plz ?? undefined, ort.vatTerritory ?? undefined)) return null;
  const land = steuerland(ort.land);
  return EU_ZIELLAENDER.includes(land) ? land : null;
}

/** Behandlungen, unter denen Ware oder Digitales an Privatkunden bis zur Schwelle läuft, und was danach passt; `eu_sonstige` sind nur Leistungen */
const OHNE_ZIELLAND_STEUER: Partial<Record<TaxTreatment, string>> = {
  regulaer: "„Ware“ oder „Digitale Leistung mit Steuer des Ziellands“",
  eu_sonstige: "„Digitale Leistung mit Steuer des Ziellands“",
};

/** Was einer Rechnung, einem Angebot oder einer Vorlage mit Steuer des Ziellands fehlt; sonst fremde Sätze und deutsche Steuer nach dem Wechsel */
export function ossProbleme(p: OssPruefung): string[] {
  const { treatment } = p;
  if (!istOss(treatment)) {
    // 16 % und 5 % waren vom 1. Juli bis 31. Dezember 2020 deutsche Sätze
    const deutsche: readonly BasisPoints[] = treatment === "regulaer" ? umsatzSaetzeAm(p.leistungstag) : TAX_RATES;
    const fremd = p.rates.filter((rate) => !deutsche.includes(rate));
    if (fremd.length > 0) return [`${satzText(fremd[0]!)} gibt es nur mit der Steuer des Ziellands (One-Stop-Shop)`];
    const wahl = OHNE_ZIELLAND_STEUER[treatment];
    const zaehlt = p.taxDetails?.euConsumer?.isPrivateCustomer && p.taxDetails.euConsumer.supplyKind === "electronic_or_distance";
    return wahl && zaehlt && p.zielland ? [`Am Tag der Leistung gilt hier die Steuer des Ziellands; wähle bei Umsatzsteuer ${wahl}`] : [];
  }
  const probleme: string[] = [];
  // Kleinunternehmer lehnt schon outgoingTaxIssues ab
  if (!p.kleinunternehmer && !p.zielland && treatment !== "oss_dienst") {
    probleme.push("Am Tag der Leistung gilt bei dir die deutsche Umsatzsteuer; trag den Wechsel unter Umsatzsteuer › One-Stop-Shop ein");
  }
  if (p.leistungstag < OSS_BEGINN) probleme.push("Den One-Stop-Shop gibt es für Leistungen ab dem 1. Juli 2021");
  if (p.currency !== "EUR") {
    probleme.push("Mit Steuer des Ziellands geht die Rechnung nur in Euro: Der Kurs gilt erst am Ende des Quartals (§ 16 Abs. 6 Satz 4 UStG)");
  }
  if (p.abschlag) probleme.push("Abschlags- und Schlussrechnungen gibt es mit Steuer des Ziellands nicht; stell eine Rechnung über die erbrachte Leistung");
  if (p.kunde?.ustId?.trim()) {
    probleme.push("Der Kunde hat eine USt-IdNr.; der One-Stop-Shop gilt nur für Privatkunden. Wähle Reverse Charge oder innergemeinschaftliche Lieferung");
  }
  const land = ossLand(treatment, p.taxDetails);
  if (!land) return [...probleme, "Wähle das Land, dessen Umsatzsteuer gilt"];
  if (!EU_ZIELLAENDER.includes(land)) return [...probleme, `${landName(land)} gehört nicht zum One-Stop-Shop; es muss ein anderes EU-Land sein`];
  probleme.push(...anschriftProbleme(p, treatment, land));
  const fremd = [...new Set(p.rates)].filter((rate) => euSatzArt(land, rate, p.leistungstag) === null);
  if (fremd.length > 0) {
    const saetze = euSteuersaetzeAm(land, p.leistungstag).map((s) => satzText(s.satz));
    probleme.push(`${fremd.map(satzText).join(" und ")} gab es in ${landName(land)} am Tag der Leistung nicht; es gelten ${saetze.join(", ")}`);
  }
  return probleme;
}

function anschriftProbleme(p: OssPruefung, treatment: OssBehandlung, land: string): string[] {
  // Andere Dienstleistungen haben ihren Ort nach § 3a Abs. 3 UStG, etwa am Grundstück oder bei der Veranstaltung
  if (treatment === "oss_dienst" || !p.kunde) return [];
  const ort = ossOrt(treatment, p.kunde as Anschrift, p.lieferung)!;
  if (!ort.land) return [];
  const name = treatment === "oss_ware" ? "Die Ware geht" : "Der Kunde wohnt";
  const wohin = treatment === "oss_ware" ? "nach" : "in";
  const gebiet = vatTerritory(ort.land.toUpperCase(), ort.plz ?? undefined, ort.vatTerritory ?? undefined);
  if (gebiet) return [`${name} ${wohin} ${landName(ort.land.toUpperCase())}, in ein Gebiet außerhalb der EU-Umsatzsteuer; dort gilt der One-Stop-Shop nicht`];
  const ziel = ossZielland(treatment, p.kunde, p.lieferung);
  if (ziel === land) return [];
  return [`${name} ${wohin} ${landName(ort.land.toUpperCase())}, gewählt ist die Umsatzsteuer für ${landName(land)}`];
}

/** Positionen mit den Sätzen des Ziellands: Ein Satz, den es dort nicht gibt, wird zum Regelsatz */
export function mitZiellandSatz<P extends { taxRate: BasisPoints }>(lines: readonly P[], land: string, tag: string, plz?: string | null): P[] {
  const regelsatz = euRegelsatz(land, tag, plz);
  return lines.map((line) => (regelsatz === null || euSatzArt(land, line.taxRate, tag) ? line : { ...line, taxRate: regelsatz }));
}

/** Kalendervierteljahr als Besteuerungszeitraum (§ 16 Abs. 1d Satz 1 UStG) */
export interface OssQuartal {
  jahr: number;
  quartal: number;
}

export const ossQuartalVon = (tag: string): OssQuartal => ({ jahr: Number(tag.slice(0, 4)), quartal: Math.ceil(Number(tag.slice(5, 7)) / 3) });
export const ossQuartalKey = (q: OssQuartal): string => `${q.jahr}-Q${q.quartal}`;
export const ossQuartalText = (q: OssQuartal): string => `${q.quartal}. Quartal ${q.jahr}`;
export const ossQuartalNach = (q: OssQuartal): OssQuartal => (q.quartal === 4 ? { jahr: q.jahr + 1, quartal: 1 } : { jahr: q.jahr, quartal: q.quartal + 1 });

export function ossQuartalAus(key: string): OssQuartal | null {
  const treffer = /^(20\d\d)-Q([1-4])$/.exec(key);
  return treffer ? { jahr: Number(treffer[1]), quartal: Number(treffer[2]) } : null;
}

const letzterTag = (jahr: number, monat: number) => new Date(Date.UTC(jahr, monat, 0)).toISOString().slice(0, 10);

export const ossQuartalTage = (q: OssQuartal): { von: string; bis: string } => ({
  von: `${q.jahr}-${String(q.quartal * 3 - 2).padStart(2, "0")}-01`,
  bis: letzterTag(q.jahr, q.quartal * 3),
});

/**
 * Letzter Tag für Erklärung und Zahlung: Ende des Folgemonats (§ 18j Abs. 4 Satz 1 und 3 UStG). Ohne Verschieben auf einen
 * Werktag: Die Frist gilt in allen Mitgliedstaaten gleich, und die Zahlung muss an dem Tag eingegangen sein.
 */
export const ossAbgabefrist = (q: OssQuartal): string => {
  const { jahr, quartal } = ossQuartalNach(q);
  return letzterTag(jahr, quartal * 3 - 2);
};

/** Letzter Tag, an dem eine spätere Erklärung das Quartal noch berichtigt: drei Jahre nach der Frist (§ 18j Abs. 4 Satz 5 UStG) */
export const ossBerichtigungBis = (q: OssQuartal): string => {
  const frist = ossAbgabefrist(q);
  return `${Number(frist.slice(0, 4)) + 3}${frist.slice(4)}`;
};

/** Umsatz, für den die Steuer im Quartal entstanden ist; Storno, Korrektur und Ausbuchung mindern das Quartal der Leistung */
export interface OssUmsatz {
  quartal: OssQuartal;
  behandlung: OssBehandlung;
  land: string;
  satz: BasisPoints;
  /** Tag, nach dem sich die Art des Satzes richtet */
  tag: string;
  netto: Cents;
  steuer: Cents;
  /** Verkauf ohne Rechnung: Die Steuer steckt in der Summe aller Verkäufe der Zeile, nicht einzeln gerundet */
  ausBrutto?: boolean;
}

/** Satzart der Importdatei: 2 Dienstleistungen, 3 Warenlieferungen aus dem Inland */
export type OssSatzart = 2 | 3;

export interface OssZeile {
  satzart: OssSatzart;
  land: string;
  satz: BasisPoints;
  typ: "STANDARD" | "REDUCED";
  netto: Cents;
  steuer: Cents;
}

const nachLand = (a: { land: string }, b: { land: string }) => a.land.localeCompare(b.land);

/** Das Portal nimmt eine Steuer an, die höchstens 5,00 € von Satz mal Bemessungsgrundlage abweicht */
const PORTAL_TOLERANZ: Cents = 500;

/** Umsätze je Art, Land und Satz; was sich ganz aufhebt, fehlt (keine Nullwerte, BOP-Hilfe Version 2.0) */
function summenJeSatz(umsaetze: readonly OssUmsatz[]): OssZeile[] {
  const zeilen = new Map<string, OssZeile & { brutto: Cents }>();
  for (const u of umsaetze) {
    const satzart: OssSatzart = u.behandlung === "oss_ware" ? 3 : 2;
    const typ = euSatzArt(u.land, u.satz, u.tag) === "standard" ? "STANDARD" : "REDUCED";
    const key = `${satzart}${u.land}${typ}${u.satz}`;
    const zeile = zeilen.get(key) ?? { satzart, land: u.land, satz: u.satz, typ, netto: 0, steuer: 0, brutto: 0 };
    zeilen.set(
      key,
      u.ausBrutto ? { ...zeile, brutto: zeile.brutto + u.netto + u.steuer } : { ...zeile, netto: zeile.netto + u.netto, steuer: zeile.steuer + u.steuer },
    );
  }
  return [...zeilen.values()]
    .map(({ brutto, ...z }) => {
      const steuer = taxIncluded(brutto, z.satz);
      return { ...z, netto: z.netto + brutto - steuer, steuer: z.steuer + steuer };
    })
    .filter((z) => z.netto !== 0 || z.steuer !== 0)
    .toSorted((a, b) => a.satzart - b.satzart || nachLand(a, b) || a.typ.localeCompare(b.typ) * -1 || b.satz - a.satz);
}

/**
 * Viele kleine Rechnungen, jede für sich gerundet: Weicht ihre Steuer weiter ab, als das Portal annimmt, rechnet die Zeile einmal für die
 * Summe, nie mit weniger Steuer, als in den Rechnungen steht: Ist sie zu niedrig, gilt Netto mal Satz, ist sie zu hoch, wächst das Netto.
 */
function fuerDasPortal(z: OssZeile): OssZeile {
  const steuer = taxOf(z.netto, z.satz);
  if (z.netto <= 0 || z.steuer < 0 || Math.abs(z.steuer - steuer) <= PORTAL_TOLERANZ) return z;
  return z.steuer < steuer ? { ...z, steuer } : { ...z, netto: roundHalfAwayFromZero((z.steuer * 10_000) / z.satz) };
}

/** Zeilen der Erklärung je Art, Land und Satz */
export const ossZeilen = (umsaetze: readonly OssUmsatz[]): OssZeile[] => summenJeSatz(umsaetze).map(fuerDasPortal);

/** Zeilen, die wegen der Rundung anders in der Erklärung stehen als in den Rechnungen, mit beiden Beträgen */
export function ossRundungen(umsaetze: readonly OssUmsatz[]): string[] {
  return summenJeSatz(umsaetze).flatMap((z) => {
    const neu = fuerDasPortal(z);
    if (neu === z) return [];
    const [was, alt, richtig] = neu.steuer === z.steuer ? ["Netto", z.netto, neu.netto] : ["Steuer", z.steuer, neu.steuer];
    return [
      `${landName(z.land)} ${satzText(z.satz)}: Viele einzeln gerundete Rechnungen ergeben mehr als 5 € Abweichung vom Satz, so nimmt das Portal sie nicht an. Trag als ${was} ${formatEuro(richtig)} ein statt ${formatEuro(alt)} laut Rechnungen; Datei und Zeilen stehen schon so da.`,
    ];
  });
}

/** Steuer je Land eines Quartals */
export type OssSteuerJeLand = Record<string, Cents>;

export function ossSteuerJeLand(zeilen: readonly { land: string; steuer: Cents }[]): OssSteuerJeLand {
  const summen: OssSteuerJeLand = {};
  for (const z of zeilen) summen[z.land] = (summen[z.land] ?? 0) + z.steuer;
  return summen;
}

/** Berichtigung eines früheren Quartals (Satzart 6): Steuer des Landes bisher und richtig, nicht der Unterschied */
export interface OssBerichtigung extends OssQuartal {
  land: string;
  bisher: Cents;
  berichtigt: Cents;
}

export interface OssGemeldet extends OssQuartal {
  zeilen: readonly { land: string; steuer: Cents }[];
  berichtigungen: readonly OssBerichtigung[];
}

/** Zuletzt erklärte Steuer je Quartal und Land: die eigene Erklärung, überschrieben von späteren Berichtigungen */
export function ossErklaert(meldungen: readonly OssGemeldet[]): Map<string, OssSteuerJeLand> {
  const erklaert = new Map<string, OssSteuerJeLand>();
  const sortiert = meldungen.toSorted((a, b) => ossQuartalKey(a).localeCompare(ossQuartalKey(b)));
  for (const m of sortiert) {
    erklaert.set(ossQuartalKey(m), ossSteuerJeLand(m.zeilen));
    for (const b of m.berichtigungen) {
      const stand = erklaert.get(ossQuartalKey(b));
      if (stand) stand[b.land] = b.berichtigt;
    }
  }
  return erklaert;
}

/**
 * Was sich an schon erklärten Quartalen geändert hat. `zuSpaet` sind Berichtigungen nach mehr als drei Jahren: Sie gehen
 * nicht mehr in die Erklärung, sondern an die Finanzverwaltung des Landes.
 */
export function ossBerichtigungen(
  umsaetze: readonly OssUmsatz[],
  meldungen: readonly OssGemeldet[],
  heute: string,
): { berichtigungen: OssBerichtigung[]; zuSpaet: OssBerichtigung[] } {
  const alle = [...ossErklaert(meldungen)].flatMap(([key, erklaert]) => {
    const quartal = ossQuartalAus(key)!;
    const richtig = ossSteuerJeLand(ossZeilen(umsaetze.filter((u) => ossQuartalKey(u.quartal) === key)));
    return [...new Set([...Object.keys(erklaert), ...Object.keys(richtig)])]
      .map((land): OssBerichtigung => ({ ...quartal, land, bisher: erklaert[land] ?? 0, berichtigt: Math.max(0, richtig[land] ?? 0) }))
      .filter((b) => b.bisher !== b.berichtigt);
  });
  const sortiert = alle.toSorted((a, b) => nachLand(a, b) || ossQuartalKey(a).localeCompare(ossQuartalKey(b)));
  return { berichtigungen: sortiert.filter((b) => heute <= ossBerichtigungBis(b)), zuSpaet: sortiert.filter((b) => heute > ossBerichtigungBis(b)) };
}

export interface OssZahlung {
  /** An die Bundeskasse zu überweisen */
  betrag: Cents;
  /** Guthaben je Land; das Land erstattet sie, sie mindern die Zahlung nicht (BZSt, „Guthaben aufgrund von Korrekturen“) */
  erstattungen: { land: string; betrag: Cents }[];
}

export function ossZahlung(zeilen: readonly { land: string; steuer: Cents }[], berichtigungen: readonly OssBerichtigung[]): OssZahlung {
  const salden = ossSteuerJeLand([...zeilen, ...berichtigungen.map((b) => ({ land: b.land, steuer: b.berichtigt - b.bisher }))]);
  const paare = Object.entries(salden).toSorted(([a], [b]) => a.localeCompare(b));
  return {
    betrag: paare.reduce((summe, [, saldo]) => summe + Math.max(0, saldo), 0),
    erstattungen: paare.filter(([, saldo]) => saldo < 0).map(([land, saldo]) => ({ land, betrag: -saldo })),
  };
}

/** Zeilen, die das Portal ablehnt, mit Grund */
export const ossZeilenProbleme = (zeilen: readonly OssZeile[]): string[] =>
  zeilen.flatMap((z) =>
    z.netto <= 0 || z.steuer < 0
      ? [`${landName(z.land)} ${satzText(z.satz)}: Die Summe ist nicht positiv, so nimmt das Portal sie nicht an. Prüfe die Belege dieses Landes.`]
      : [],
  );

/** Ländercode in der Importdatei: Griechenland heißt EL */
const portalLand = (land: string) => (land === "GR" ? "EL" : land);
const dezimal = (wert: number) => `${Math.trunc(wert / 100)}.${String(wert % 100).padStart(2, "0")}`;

/** Höchstzahl der Datenzeilen je Datei (BOP-Hilfe) */
export const OSS_DATEI_ZEILEN_MAX = 6000;

/**
 * Importdatei „Steuererklärung für die OSS EU-Regelung“, CSV-Version 2.0 des BZStOnline-Portals:
 * https://www.elster.de/bportal/helpGlobal?themaGlobal=osseust_import. Null ohne Zeilen: Die Nullmeldung geht nur im Formular.
 */
export function ossImportdatei(zeilen: readonly OssZeile[], berichtigungen: readonly OssBerichtigung[]): string | null {
  const laender = [...new Set([...zeilen, ...berichtigungen].map((z) => portalLand(z.land)))].sort();
  if (laender.length === 0) return null;
  return [
    "#v2.0",
    ...laender.map((land) => `1,${land}`),
    ...zeilen.map((z) => [z.satzart, portalLand(z.land), z.typ, dezimal(z.satz), dezimal(z.netto), dezimal(z.steuer)].join(",")),
    ...berichtigungen.map((b) => [6, portalLand(b.land), b.jahr, b.quartal, dezimal(b.bisher), dezimal(b.berichtigt)].join(",")),
    "",
  ].join("\n");
}
