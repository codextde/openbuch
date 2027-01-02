import { addDays } from "@haben/core";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, max, min, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { datevAbrufe, datevBelege, datevStapelbuchungen, datevUebertragungen, type DatevUmgebung } from "../../../db/openbuch/datev-verbindung.ts";
import { kanzleisendungen } from "../../../db/openbuch/kanzleiversand.ts";
import { zugangName } from "../../../zugang-name.ts";
import { ledgerRangeDerFirma } from "../../buchhaltung/index.ts";
import type { Uebertragung } from "./belege.ts";

/*
 * Was von einem Monat schon an die Kanzlei ging oder gegangen sein kann, auf welchem Weg und unter welcher Mandantennummer auch immer.
 * Steht hier etwas, sendet OpenBuch nur, wenn ein Mensch beide Folgen gelesen und bestätigt hat.
 */

const [u, s, b, k, a] = [datevUebertragungen, datevStapelbuchungen, datevBelege, kanzleisendungen, datevAbrufe];

export interface Frueheres {
  am: Date;
  text: string;
}

export interface Monatsinhalt {
  umgebung: DatevUmgebung;
  jahr: number;
  zeitraum: string;
  /** Alle Buchungen und Belege des Monats */
  buchungen: readonly string[];
  quellen: readonly string[];
}

const anzahl = (n: number, eins: string, viele: string) => `${n.toLocaleString("de-DE")} ${n === 1 ? eins : viele}`;
const von = (person: string | null) => (person ? ` (${person})` : "");
const alle = (spalte: typeof s.buchungId | typeof b.quelleId | typeof k.quelleId | typeof schema.journalEntries.id, ids: readonly string[]) =>
  sql`${spalte} = any(${sql.param([...ids])}::uuid[])`;

/** Alle beendeten Übertragungen des Monats, auch an frühere Mandanten, außer denen, die DATEV sicher nicht hat */
async function uebertragungenDes(umgebung: DatevUmgebung, monat: string) {
  const zeilen = await db
    .select({ zeile: u, person: zugangName(u.entschiedenVon) })
    .from(u)
    .leftJoin(schema.user, eq(schema.user.id, u.entschiedenVon))
    .where(and(eq(u.umgebung, umgebung), eq(u.monat, monat), isNotNull(u.fertigAm)));
  return zeilen.filter(({ zeile: z }) => z.status !== "fehler" || z.entschiedenVon !== null || z.fremde.length > 0);
}

const AUSGANG: Record<"uebertragen" | "ungewiss" | "ersetzt" | "doppelt", string> = {
  uebertragen: "dort angekommen",
  ungewiss: "Ausgang offen",
  ersetzt: "durch eine spätere Übertragung ersetzt",
  doppelt: "dort doppelt",
};

function satzZu({ status, art, buchungen, belege, fremde, meldung, mandant }: Uebertragung, person: string | null): string | null {
  if (fremde.length > 0) return meldung;
  if (art === "belege") return belege > 0 ? `${anzahl(belege, "Beleg", "Belege")} an DATEV gesendet, Mandant ${mandant.replace("-", " / ")}` : null;
  const stapel = `Stapel mit ${anzahl(buchungen, "Buchung", "Buchungen")} an DATEV gesendet, Mandant ${mandant.replace("-", " / ")}`;
  if (status === "bestaetigt") return `${stapel}, angekommen laut ${person ?? "Vermerk"}`;
  if (status === "fehler") return `${stapel}, nicht angekommen laut ${person ?? "Vermerk"}`;
  if (status === "doppelt" && person) return `${stapel}, dort gelöscht laut ${person}`;
  return `${stapel}, ${AUSGANG[status as keyof typeof AUSGANG]}`;
}

/** Wer die Dateien lud, mit dem jüngsten Abruf; ein Stapel zählt nur, wenn Buchungen dieses Monats darin stehen */
async function abrufe(vonTag: string, bisTag: string, buchungen: readonly string[]): Promise<Frueheres[]> {
  const zeilen = await db
    .select({ art: a.art, person: zugangName(a.person), am: max(a.am) })
    .from(a)
    .leftJoin(schema.user, eq(schema.user.id, a.person))
    .where(and(lte(a.von, bisTag), gte(a.bis, vonTag), sql`(${a.art} = 'belege' or ${a.buchungen} && ${sql.param([...buchungen])}::uuid[])`))
    .groupBy(a.art, a.person, schema.user.name);
  return zeilen.map(({ art, person, am }) => ({ am: am!, text: `${art === "stapel" ? "Stapel" : "Belegpaket"} als Datei heruntergeladen${von(person)}` }));
}

async function vermerke({ umgebung, buchungen, quellen }: Monatsinhalt): Promise<Frueheres[]> {
  const zahl = sql<number>`count(*)::int`;
  const [vergeben, belege] = await Promise.all([
    db
      .select({ am: s.bestaetigtAm, person: zugangName(s.bestaetigtVon), zahl })
      .from(s)
      .leftJoin(schema.user, eq(schema.user.id, s.bestaetigtVon))
      .where(and(eq(s.umgebung, umgebung), isNull(s.uebertragungId), alle(s.buchungId, buchungen)))
      .groupBy(s.bestaetigtAm, s.bestaetigtVon, schema.user.name),
    db
      .select({ am: b.bestaetigtAm, person: zugangName(b.bestaetigtVon), zahl })
      .from(b)
      .leftJoin(schema.user, eq(schema.user.id, b.bestaetigtVon))
      .where(and(eq(b.umgebung, umgebung), eq(b.status, "erledigt"), alle(b.quelleId, quellen)))
      .groupBy(b.bestaetigtAm, b.bestaetigtVon, schema.user.name),
  ]);
  const satz = (was: string, person: string | null) => `${was} als anders übergeben vermerkt${von(person)}`;
  return [
    ...vergeben.map((z) => ({ am: z.am!, text: satz(anzahl(z.zahl, "Buchung", "Buchungen"), z.person) })),
    ...belege.map((z) => ({ am: z.am!, text: satz(anzahl(z.zahl, "Beleg", "Belege"), z.person) })),
  ];
}

async function perMail(quellen: readonly string[]): Promise<Frueheres[]> {
  const [mail] = await db
    .select({
      am: sql<Date | null>`max(coalesce(${k.gesendetAm}, ${k.updatedAt}))`.mapWith(k.updatedAt),
      zahl: sql<number>`count(distinct ${k.quelleId})::int`,
    })
    .from(k)
    .where(and(inArray(k.status, ["laeuft", "gesendet", "ungewiss"]), alle(k.quelleId, quellen)));
  return mail?.am ? [{ am: mail.am, text: `${anzahl(mail.zahl, "Beleg", "Belege")} per E-Mail an die Kanzlei gesendet` }] : [];
}

const UNBEKANNT = "Erst ab hier führt OpenBuch auf diesem Server Buch. OpenBuch kann nicht prüfen, ob die Kanzlei vorher schon etwas bekam.";

/** Das Jüngste zuerst; leer nur, wenn der Monat sicher noch nie hinausging */
export async function frueheres(monat: Monatsinhalt, seit: Date): Promise<Frueheres[]> {
  const { from, to } = await ledgerRangeDerFirma(monat.jahr, monat.zeitraum);
  const j = schema.journalEntries;
  const [uebertragungen, dateien, vermerkt, mail, [aelteste]] = await Promise.all([
    uebertragungenDes(monat.umgebung, from.slice(0, 7)),
    abrufe(from, addDays(to, -1), monat.buchungen),
    vermerke(monat),
    perMail(monat.quellen),
    // Vordatiertes kann hinausgegangen sein, bevor sein Monat begann
    db
      .select({ am: min(j.createdAt) })
      .from(j)
      .where(alle(j.id, monat.buchungen)),
  ]);
  const direkt = uebertragungen.flatMap(({ zeile, person }) => {
    const text = satzZu(zeile, person);
    return text ? [{ am: zeile.uebergebenAm ?? zeile.erstelltAm, text }] : [];
  });
  const davor = Date.parse(`${from}T00:00:00Z`) <= seit.getTime() || (aelteste?.am && aelteste.am <= seit) ? [{ am: seit, text: UNBEKANNT }] : [];
  return [...direkt, ...dateien, ...vermerkt, ...mail, ...davor].toSorted((x, y) => y.am.getTime() - x.am.getTime());
}

/**
 * Freie Buchungen, die schon in einer Datei oder in einem Stapel standen, den DATEV haben kann. Nur für sie gilt „Schon anders
 * übergeben“: Was danach gebucht wurde, hat die Kanzlei so nicht bekommen. null = Es gab keinen früheren Stapel.
 */
export async function schonHinaus({ umgebung, jahr, zeitraum, buchungen: frei }: Omit<Monatsinhalt, "quellen">) {
  const { from, to } = await ledgerRangeDerFirma(jahr, zeitraum);
  const ids = (await uebertragungenDes(umgebung, from.slice(0, 7))).filter(({ zeile }) => zeile.fremde.length === 0).map(({ zeile }) => zeile.id);
  const [dateien, direkt] = await Promise.all([
    db
      .select({ am: a.am, buchungen: a.buchungen })
      .from(a)
      .where(and(eq(a.art, "stapel"), lte(a.von, addDays(to, -1)), gte(a.bis, from), sql`${a.buchungen} && ${sql.param([...frei])}::uuid[]`)),
    db
      .select({ am: u.erstelltAm, buchung: s.buchungId })
      .from(s)
      .innerJoin(u, eq(u.id, s.uebertragungId))
      .where(and(inArray(u.id, ids), alle(s.buchungId, frei)))
      .orderBy(desc(u.erstelltAm)),
  ]);
  const drin = new Set([...dateien.flatMap((d) => d.buchungen), ...direkt.map((z) => z.buchung)]);
  const buchungen = frei.filter((id) => drin.has(id));
  const am = new Date(Math.max(...[...dateien, ...direkt].map((z) => z.am.getTime())));
  return buchungen.length > 0 ? { am, buchungen } : null;
}
