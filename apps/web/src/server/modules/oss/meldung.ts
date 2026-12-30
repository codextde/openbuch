import {
  type Cents,
  formatEuro,
  landName,
  ossAbgabefrist,
  type OssBerichtigung,
  ossBerichtigungen,
  ossImportdatei,
  type OssQuartal,
  ossQuartalAus,
  ossQuartalKey,
  ossQuartalNach,
  ossQuartalTage,
  ossQuartalText,
  ossQuartalVon,
  type OssRegistrierung,
  ossRegistriertAm,
  ossRundungen,
  ossTeilnahmeIm,
  ossZahlung,
  type OssZahlung,
  type OssZeile,
  ossZeilen,
  ossZeilenProbleme,
} from "@haben/core";
import { and, eq, sql } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { ossMeldungen, ossMeldungRuecknahmen } from "../../db/openbuch/oss.ts";
import { ossMitDeutscherSteuer } from "../rechnungen/index.ts";
import { ladeOssEinstellung } from "../stammdaten/index.ts";
import { offeneVorgaenge } from "../vollstaendigkeit/index.ts";
import { gueltigeMeldungen, type OssMeldung, ossSperre } from "./meldungen.ts";
import { OssError } from "./teilnahme.ts";
import { type OssBeleg, ossUmsaetze } from "./umsaetze.ts";

const gleich = (a: OssQuartal, b: OssQuartal) => ossQuartalKey(a) === ossQuartalKey(b);

export interface OssQuartalStand extends OssQuartal {
  frist: string;
  /** Beim BZSt angemeldet: Dann ist auch ohne Umsätze eine Erklärung fällig (§ 18j Abs. 4 UStG) */
  teilnahme: boolean;
  /** Was eine Meldung heute enthielte, nach der Abgabe was sie enthielt */
  zeilen: OssZeile[];
  berichtigungen: OssBerichtigung[];
  zuSpaet: OssBerichtigung[];
  zahlung: OssZahlung;
  meldung: OssMeldung | null;
}

interface Grundlage {
  umsaetze: readonly OssBeleg[];
  meldungen: readonly OssMeldung[];
  registrierungen: readonly OssRegistrierung[];
  heute: string;
}

function quartalStand(q: OssQuartal, { umsaetze, meldungen, registrierungen, heute }: Grundlage): OssQuartalStand {
  const teilnahme = ossTeilnahmeIm(registrierungen, q);
  const meldung = meldungen.find((m) => gleich(m, q)) ?? null;
  const frist = ossAbgabefrist(q);
  if (meldung) {
    const { zeilen, berichtigungen } = meldung;
    return { ...q, frist, teilnahme, zeilen, berichtigungen, zuSpaet: [], zahlung: ossZahlung(zeilen, berichtigungen), meldung };
  }
  const zeilen = ossZeilen(umsaetze.filter((u) => gleich(u.quartal, q)));
  const frueher = (b: OssBerichtigung) => ossQuartalKey(b) < ossQuartalKey(q);
  const { berichtigungen, zuSpaet } = ossBerichtigungen(umsaetze, meldungen, heute);
  const eigene = berichtigungen.filter(frueher);
  return {
    ...q,
    frist,
    teilnahme,
    zeilen,
    berichtigungen: eigene,
    zuSpaet: zuSpaet.filter(frueher),
    zahlung: ossZahlung(zeilen, eigene),
    meldung: null,
  };
}

export interface OssStand {
  /** Quartale mit Teilnahme, Umsätzen oder Meldung bis zum laufenden, neuestes zuerst */
  quartale: OssQuartalStand[];
  /**
   * Berichtigungen, für die es keine Erklärung mehr gibt: Die Teilnahme ist beendet und das letzte Quartal abgegeben. Sie gehen an die
   * Länder selbst (BZSt, „Korrekturen“, https://www.bzst.de/DE/Unternehmen/Umsatzsteuer/One-Stop-Shop_EU/one_stop_shop_eu_node.html)
   */
  direkt: OssBerichtigung[];
  /** Umsätze vor der Anmeldung in einem Quartal mit Teilnahme; auch sie erklärt der Nutzer in den Ländern */
  vorAnmeldung: OssBeleg[];
}

export async function ossStand(heute: string, q: Db | Tx = db): Promise<OssStand> {
  const [{ registrierungen }, alleUmsaetze, meldungen] = [await ladeOssEinstellung(q), await ossUmsaetze(q), await gueltigeMeldungen(q)];
  const vorher = (u: OssBeleg) => ossTeilnahmeIm(registrierungen, u.quartal) && !ossRegistriertAm(registrierungen, u.tag);
  const umsaetze = alleUmsaetze.filter((u) => !vorher(u));
  const vorAnmeldung = alleUmsaetze.filter(vorher);
  const anfaenge = [...registrierungen.map((r) => r.von), ...umsaetze.map((u) => u.tag)].map((tag) => ossQuartalVon(tag));
  const alle = [...anfaenge, ...meldungen].map((x) => ossQuartalKey(x)).sort();
  if (alle.length === 0) return { quartale: [], direkt: [], vorAnmeldung };
  const erstes = quartalNr(ossQuartalAus(alle[0]!)!);
  const anzahlQuartale = Math.max(0, quartalNr(ossQuartalVon(heute)) - erstes + 1);
  const grundlage = { umsaetze, meldungen, registrierungen, heute };
  const eintraege = Array.from({ length: anzahlQuartale }, (_, i) => quartalStand(quartalAusNr(erstes + i), grundlage));
  // Berichtigungen gehen in die nächste Erklärung, also in das älteste offene Quartal mit Teilnahme
  const naechste = eintraege.find((e) => e.teilnahme && !e.meldung && e.berichtigungen.length + e.zuSpaet.length > 0);
  const { berichtigungen, zuSpaet } = ossBerichtigungen(umsaetze, meldungen, heute);
  const untergebracht = (b: OssBerichtigung) => eintraege.some((e) => e.teilnahme && !e.meldung && ossQuartalKey(b) < ossQuartalKey(e));
  return {
    quartale: eintraege
      .map((e) => (e.meldung || e === naechste ? e : { ...e, berichtigungen: [], zuSpaet: [], zahlung: ossZahlung(e.zeilen, []) }))
      .filter((e) => e.meldung || e.zeilen.length > 0 || e.teilnahme)
      .reverse(),
    direkt: [...berichtigungen, ...zuSpaet].filter((b) => !untergebracht(b)),
    vorAnmeldung,
  };
}

export const ossQuartale = async (heute: string, q: Db | Tx = db): Promise<OssQuartalStand[]> => (await ossStand(heute, q)).quartale;

const quartalNr = ({ jahr, quartal }: OssQuartal): number => jahr * 4 + quartal - 1;
const quartalAusNr = (nr: number): OssQuartal => ({ jahr: Math.floor(nr / 4), quartal: (nr % 4) + 1 });

/** Womit der Nutzer die Abgabe bestätigt: genau diese Zeilen hat er im Portal erklärt */
export const ossStandKennung = ({ zeilen, berichtigungen }: Pick<OssQuartalStand, "zeilen" | "berichtigungen">): string =>
  JSON.stringify([
    zeilen.map((z) => [z.satzart, z.land, z.satz, z.typ, z.netto, z.steuer]),
    berichtigungen.map((b) => [b.jahr, b.quartal, b.land, b.bisher, b.berichtigt]),
  ]);

export interface OssHinweis {
  tone: "error" | "warning" | "info";
  text: string;
  link?: string;
}

const anzahl = (n: number, eins: string, viele: string) => `${n} ${n === 1 ? eins : viele}`;

/** Ein Quartal mit seinen Rechnungen und dem, was vor der Abgabe zu prüfen ist */
export async function ossMeldung(quartal: OssQuartal, heute: string, q: Db | Tx = db) {
  const { quartale, direkt, vorAnmeldung } = await ossStand(heute, q);
  const stand = quartale.find((x) => gleich(x, quartal));
  if (!stand) return null;
  const { von, bis } = ossQuartalTage(quartal);
  const fremd = new Set(vorAnmeldung.map((u) => u.ursprungId));
  const belege = (await ossUmsaetze(q)).filter((u) => gleich(u.quartal, quartal) && !fremd.has(u.ursprungId));
  const hinweise = [...(await ohneZiellandHinweis(quartal, q)), ...direktHinweise(direkt.filter((b) => gleich(b, quartal)))];
  if (!stand.meldung) {
    if (!stand.teilnahme) {
      hinweise.push({
        tone: "warning",
        text: "Für dieses Quartal ist keine Anmeldung beim BZSt eingetragen. Trag sie unter One-Stop-Shop ein; ohne Anmeldung erklärst du die Steuer in den Ländern selbst.",
        link: "/umsatzsteuer/oss",
      });
    }
    hinweise.push(...ossZeilenProbleme(stand.zeilen).map((text): OssHinweis => ({ tone: "error", text })));
    hinweise.push(...ossRundungen(belege).map((text): OssHinweis => ({ tone: "info", text })));
    const vorher = vorAnmeldung.filter((u) => gleich(u.quartal, quartal));
    if (vorher.length > 0) {
      hinweise.push({
        tone: "warning",
        text: `${formatEuro(vorher.reduce((s, u) => s + u.netto, 0))} netto liegen vor deiner Anmeldung und fehlen hier. Erkläre diese Umsätze direkt in ${laenderText(vorher)}.`,
      });
    }
    const offen = quartale.filter((x) => !x.meldung && ossQuartalKey(x) < ossQuartalKey(quartal)).map((x) => ossQuartalText(x));
    if (offen.length > 0)
      hinweise.push({ tone: "warning", text: `Noch nicht als abgegeben vermerkt: ${offen.reverse().join(", ")}. Gib die Quartale der Reihe nach ab.` });
    const morgen = ossQuartalTage(ossQuartalNach(quartal)).von;
    const { bank, entwuerfe } = await offenImQuartal(von, morgen, q);
    if (bank > 0) {
      hinweise.push({
        tone: "info",
        text: `${anzahl(bank, "Zahlungseingang ist", "Zahlungseingänge sind")} noch nicht zugeordnet. Prüfe, ob dahinter Verkäufe in andere EU-Länder stehen.`,
        link: "/bank",
      });
    }
    if (entwuerfe > 0) {
      hinweise.push({
        tone: "info",
        text: `${anzahl(entwuerfe, "Rechnung mit Steuer des Ziellands ist noch ein Entwurf und fehlt hier", "Rechnungen mit Steuer des Ziellands sind noch Entwürfe und fehlen hier")}.`,
        link: "/rechnungen",
      });
    }
    for (const b of stand.zuSpaet) {
      hinweise.push({
        tone: "warning",
        text: `${ossQuartalText(b)}, ${b.land}: Die drei Jahre für eine Berichtigung sind vorbei (§ 18j Abs. 4 UStG). Wende dich an die Finanzverwaltung des Landes.`,
      });
    }
  }
  return {
    ...stand,
    direkt: direkt.filter((b) => gleich(b, quartal)),
    von,
    bis,
    vorbei: heute > bis,
    belege,
    hinweise,
    kennung: ossStandKennung(stand),
    mitDatei: ossImportdatei(stand.zeilen, stand.berichtigungen) !== null,
  };
}

export type OssMeldungAnsicht = NonNullable<Awaited<ReturnType<typeof ossMeldung>>>;

const laenderText = (zeilen: readonly { land: string }[]) => new Intl.ListFormat("de").format([...new Set(zeilen.map((z) => landName(z.land)))]);

const direktHinweise = (direkt: readonly OssBerichtigung[]): OssHinweis[] =>
  direkt.map((b) => ({
    tone: "warning",
    text: `${landName(b.land)}: erklärt sind ${formatEuro(b.bisher)}, richtig wären ${formatEuro(b.berichtigt)}. Nach dem Ende der Teilnahme berichtigst du das direkt in diesem Land.`,
  }));

/** Rechnungen des Quartals, die trotz Wechsel noch deutsche Steuer ausweisen, fehlen in der Erklärung */
async function ohneZiellandHinweis(quartal: OssQuartal, q: Db | Tx): Promise<OssHinweis[]> {
  const liste = (await ossMitDeutscherSteuer(q)).filter((r) => gleich(ossQuartalVon(r.leistungstag), quartal));
  if (liste.length === 0) return [];
  const nummern = liste
    .slice(0, 3)
    .map((r) => r.nummer)
    .join(", ");
  return [
    {
      tone: "warning",
      text: `${anzahl(liste.length, "Rechnung an einen Privatkunden steht", "Rechnungen an Privatkunden stehen")} noch ohne die Steuer des Ziellands und fehlen hier: ${nummern}${liste.length > 3 ? " …" : ""}. Ersetze sie vor der Abgabe.`,
      link: "/umsatzsteuer/oss",
    },
  ];
}

async function offenImQuartal(von: string, endeAusschl: string, q: Db | Tx): Promise<{ bank: number; entwuerfe: number }> {
  const i = schema.invoices;
  const offen = await offeneVorgaenge(von, endeAusschl, q);
  const entwuerfe = await q.$count(
    i,
    and(
      eq(i.status, "draft"),
      sql`${i.taxTreatment} like 'oss\\_%'`,
      sql`coalesce(${i.serviceTo}, ${i.serviceFrom}, ${i.issueDate}) >= ${von}`,
      sql`coalesce(${i.serviceTo}, ${i.serviceFrom}, ${i.issueDate}) < ${endeAusschl}`,
    ),
  );
  return { bank: offen.eingaenge, entwuerfe };
}

/**
 * Vermerkt die im BZStOnline-Portal abgegebene Erklärung mit ihren Zeilen: Was sich danach an diesem Quartal ändert, wird
 * Berichtigung in der nächsten. Gemeldet gilt nur, was der Nutzer gesehen hat (`kennung`).
 */
export async function vermerkeOssMeldung(actor: string, quartal: OssQuartal, eingabe: { abgegebenAm: string; kennung: string }, heute: string): Promise<void> {
  const { bis } = ossQuartalTage(quartal);
  if (eingabe.abgegebenAm <= bis)
    throw new OssError(`Abgeben kannst du das Quartal erst, wenn es vorbei ist, also ab dem ${formatDate(ossQuartalTage(ossQuartalNach(quartal)).von)}.`);
  if (eingabe.abgegebenAm > heute) throw new OssError("Der Tag der Abgabe liegt in der Zukunft.");
  await withActor(actor, async (tx) => {
    await ossSperre(tx);
    const stand = (await ossQuartale(heute, tx)).find((x) => gleich(x, quartal));
    if (!stand) throw new OssError(`Im ${ossQuartalText(quartal)} gibt es nichts zu melden.`);
    if (stand.meldung) throw new OssError(`Für das ${ossQuartalText(quartal)} ist schon eine Abgabe vermerkt.`);
    if (!stand.teilnahme) throw new OssError(`Trag zuerst deine Anmeldung beim BZSt ein: Ohne sie gibt es für das ${ossQuartalText(quartal)} keine Erklärung.`);
    if (ossStandKennung(stand) !== eingabe.kennung)
      throw new OssError("Die Umsätze haben sich geändert. Lade die Seite neu und vergleiche sie noch einmal mit der Erklärung.");
    const { zeilen, berichtigungen, zahlung } = stand;
    await tx
      .insert(ossMeldungen)
      .values({ jahr: quartal.jahr, quartal: quartal.quartal, abgegebenAm: eingabe.abgegebenAm, zeilen, berichtigungen, zahlbetrag: zahlung.betrag });
  });
}

/** Nimmt einen Vermerk zurück, der irrtümlich entstand; nur den der letzten Meldung, spätere bauen auf ihr auf */
export async function nimmOssMeldungZurueck(actor: string, quartal: OssQuartal): Promise<void> {
  await withActor(actor, async (tx) => {
    await ossSperre(tx);
    const meldungen = await gueltigeMeldungen(tx);
    const meldung = meldungen.find((m) => gleich(m, quartal));
    if (!meldung) return;
    const spaeter = meldungen.filter((m) => ossQuartalKey(m) > ossQuartalKey(quartal));
    if (spaeter.length > 0) throw new OssError(`Nimm zuerst den Vermerk für das ${ossQuartalText(spaeter.at(-1)!)} zurück.`);
    await tx.insert(ossMeldungRuecknahmen).values({ meldungId: meldung.id });
  });
}

/** Erklärt und an das BZSt gezahlt, je Jahr der Leistung; gezahlt laut Bank mit der Steuerart „One-Stop-Shop“ */
export async function ossZahlungen(q: Db | Tx = db): Promise<{ jahr: number; erklaert: Cents; gezahlt: Cents }[]> {
  const a = schema.allocations;
  const gezahlt = await q
    .select({ jahr: a.taxYear, betrag: sql<number>`-sum(${a.amount})`.mapWith(Number) })
    .from(a)
    .where(eq(a.taxType, "oss"))
    .groupBy(a.taxYear);
  const erklaert = new Map<number, Cents>();
  for (const m of await gueltigeMeldungen(q)) erklaert.set(m.jahr, (erklaert.get(m.jahr) ?? 0) + m.zahlbetrag);
  const jahre = [...new Set([...erklaert.keys(), ...gezahlt.map((z) => z.jahr!)])].sort((x, y) => y - x);
  return jahre.map((jahr) => ({ jahr, erklaert: erklaert.get(jahr) ?? 0, gezahlt: gezahlt.find((z) => z.jahr === jahr)?.betrag ?? 0 }));
}
