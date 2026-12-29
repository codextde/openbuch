import {
  type Cents,
  ossAbgabefrist,
  type OssBerichtigung,
  ossBerichtigungen,
  ossGiltAm,
  ossImportdatei,
  type OssQuartal,
  ossQuartalAus,
  ossQuartalKey,
  ossQuartalNach,
  ossQuartalTage,
  ossQuartalText,
  ossQuartalVon,
  type OssWechsel,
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
import { ladeOssWechsel } from "../stammdaten/index.ts";
import { offeneVorgaenge } from "../vollstaendigkeit/index.ts";
import { gueltigeMeldungen, type OssMeldung, ossSperre } from "./meldungen.ts";
import { OssError } from "./teilnahme.ts";
import { type OssBeleg, ossUmsaetze } from "./umsaetze.ts";

const gleich = (a: OssQuartal, b: OssQuartal) => ossQuartalKey(a) === ossQuartalKey(b);

/** Gilt im Quartal an irgendeinem Tag die Steuer des Ziellands? Dann ist auch ohne Umsätze eine Meldung fällig (§ 18j Abs. 4 UStG) */
function teilnahmeIm(wechsel: readonly OssWechsel[], q: OssQuartal): boolean {
  const { von, bis } = ossQuartalTage(q);
  return ossGiltAm(wechsel, von) || wechsel.some((w) => w.verfahren === "zielland" && w.ab >= von && w.ab <= bis);
}

export interface OssQuartalStand extends OssQuartal {
  frist: string;
  /** Was eine Meldung heute enthielte, nach der Abgabe was sie enthielt */
  zeilen: OssZeile[];
  berichtigungen: OssBerichtigung[];
  zuSpaet: OssBerichtigung[];
  zahlung: OssZahlung;
  meldung: OssMeldung | null;
}

function quartalStand(q: OssQuartal, umsaetze: readonly OssBeleg[], meldungen: readonly OssMeldung[], heute: string): OssQuartalStand {
  const meldung = meldungen.find((m) => gleich(m, q)) ?? null;
  const frist = ossAbgabefrist(q);
  if (meldung) {
    const { zeilen, berichtigungen } = meldung;
    return { ...q, frist, zeilen, berichtigungen, zuSpaet: [], zahlung: ossZahlung(zeilen, berichtigungen), meldung };
  }
  const zeilen = ossZeilen(umsaetze.filter((u) => gleich(u.quartal, q)));
  const frueher = (b: OssBerichtigung) => ossQuartalKey(b) < ossQuartalKey(q);
  const { berichtigungen, zuSpaet } = ossBerichtigungen(umsaetze, meldungen, heute);
  const eigene = berichtigungen.filter(frueher);
  return { ...q, frist, zeilen, berichtigungen: eigene, zuSpaet: zuSpaet.filter(frueher), zahlung: ossZahlung(zeilen, eigene), meldung: null };
}

/** Quartale mit Teilnahme, Umsätzen oder Meldung bis zum laufenden, neuestes zuerst */
export async function ossQuartale(heute: string, q: Db | Tx = db): Promise<OssQuartalStand[]> {
  const [wechsel, umsaetze, meldungen] = [await ladeOssWechsel(q), await ossUmsaetze(q), await gueltigeMeldungen(q)];
  const anfaenge = [...wechsel.map((w) => w.ab), ...umsaetze.map((u) => u.tag)].map((tag) => ossQuartalVon(tag));
  const alle = [...anfaenge, ...meldungen].map((x) => ossQuartalKey(x)).sort();
  if (alle.length === 0) return [];
  const erstes = quartalNr(ossQuartalAus(alle[0]!)!);
  const anzahlQuartale = Math.max(0, quartalNr(ossQuartalVon(heute)) - erstes + 1);
  const eintraege = Array.from({ length: anzahlQuartale }, (_, i) => quartalStand(quartalAusNr(erstes + i), umsaetze, meldungen, heute));
  // Berichtigungen gehen in die nächste Meldung, also in das älteste Quartal, das noch offen ist
  const naechste = eintraege.find((e) => !e.meldung && e.berichtigungen.length + e.zuSpaet.length > 0);
  return eintraege
    .map((e) => (e.meldung || e === naechste ? e : { ...e, berichtigungen: [], zuSpaet: [], zahlung: ossZahlung(e.zeilen, []) }))
    .filter((e) => e.meldung || e.zeilen.length > 0 || e.berichtigungen.length > 0 || teilnahmeIm(wechsel, e))
    .reverse();
}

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
  const quartale = await ossQuartale(heute, q);
  const stand = quartale.find((x) => gleich(x, quartal));
  if (!stand) return null;
  const { von, bis } = ossQuartalTage(quartal);
  const belege = (await ossUmsaetze(q)).filter((u) => gleich(u.quartal, quartal));
  const hinweise: OssHinweis[] = [];
  if (!stand.meldung) {
    hinweise.push(...ossZeilenProbleme(stand.zeilen).map((text): OssHinweis => ({ tone: "error", text })));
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
