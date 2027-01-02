import { datumDeutsch, formatEuro } from "@haben/core";
import { and, asc, between, count, eq, isNull, lte } from "drizzle-orm";
import { db } from "../../../db/index.ts";
import {
  ladenkasseAbschluesse,
  ladenkassen,
  ladenkasseTage,
  ladenkasseTse,
  ladenkasseTsePruefungen,
  ladenkasseVorgaenge,
} from "../../../db/openbuch/ladenkasse.ts";
import { ladenbuch } from "../../bank/index.ts";
import type { KasseRow } from "../ablauf/lesen.ts";
import { listeAusfaelle } from "../ausfaelle.ts";
import { kartenOhneGeraet } from "./karte-ohne-geraet.ts";
import { ohneBeleg, ohneBelegText } from "./ohne-beleg.ts";
import { uhrenabweichung, unbekannteVorgaenge, vonAussenBeendet } from "./tse-abgleich.ts";

/*
 * Was ein Prüfer wissen muss und was die CSV-Dateien nicht sagen: offene Tage, Ausfälle, Lücken, Geld neben der Kasse.
 * Dieselben Sätze stehen auf der Seite „Für das Finanzamt“ und in der LIESMICH.txt des Pakets; weglassen lassen sie sich nicht.
 */

export interface Besonderheit {
  titel: string;
  zeilen: string[];
}

export interface Zeitraum {
  von: string;
  bis: string;
}

const zeit = new Intl.DateTimeFormat("de-DE", {
  timeZone: "Europe/Berlin",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const mal = (n: number, eins: string, viele: string) => `${n} ${n === 1 ? eins : viele}`;

const t = ladenkasseTage;

async function offeneTage(kasseId: string, { bis }: Zeitraum): Promise<string[]> {
  const rows = await db
    .select({ tag: t.tag, zNummer: t.zNummer, vorgaenge: count(ladenkasseVorgaenge.id) })
    .from(t)
    .leftJoin(ladenkasseAbschluesse, eq(ladenkasseAbschluesse.tagId, t.id))
    .leftJoin(ladenkasseVorgaenge, eq(ladenkasseVorgaenge.tagId, t.id))
    .where(and(eq(t.kasseId, kasseId), lte(t.tag, bis), isNull(ladenkasseAbschluesse.tagId)))
    .groupBy(t.id);
  return rows.map(
    ({ tag, zNummer, vorgaenge }) =>
      `Kassentag ${zNummer} vom ${datumDeutsch(tag)} ist noch offen. In diesem Export ${vorgaenge === 1 ? "fehlt ein Beleg" : `fehlen ${vorgaenge} Belege`}, bis er abgeschlossen ist.`,
  );
}

async function tseDerTage({ id, tseId }: KasseRow, { von, bis }: Zeitraum): Promise<{ id: string; name: string; seriennummer: string }[]> {
  const v = ladenkasseVorgaenge;
  const benutzt = await db
    .selectDistinct({ id: v.tseId })
    .from(v)
    .innerJoin(t, eq(t.id, v.tagId))
    .where(and(eq(v.kasseId, id), between(t.tag, von, bis)));
  const ids = new Set([tseId, ...benutzt.map((row) => row.id)]);
  const alle = await db.select({ id: ladenkasseTse.id, name: ladenkasseTse.name, seriennummer: ladenkasseTse.seriennummer }).from(ladenkasseTse);
  return alle.filter((tse) => ids.has(tse.id)).map((tse) => ({ ...tse, seriennummer: tse.seriennummer ?? "" }));
}

const ausfallzeile = ({ tse, beginn, ende, gruende, belege }: Awaited<ReturnType<typeof listeAusfaelle>>[number]) =>
  `${zeit.format(beginn)} bis ${ende ? zeit.format(ende) : "jetzt"}, TSE „${tse}“, ${mal(belege, "Beleg", "Belege")} ohne Signatur: ${gruende
    .map((g, i) => (i === 0 ? g.text : `Seit ${zeit.format(g.seit)}: ${g.text}`))
    .join(" ")}`;

async function pruefsignaturen(kasse: string): Promise<string[]> {
  const p = ladenkasseTsePruefungen;
  const rows = await db.select().from(p).where(eq(p.kasse, kasse)).orderBy(asc(p.zeitpunkt));
  return rows.map(
    ({ zeitpunkt, transaktion, gelungen, fehler }) =>
      `${zeit.format(zeitpunkt)}: ${transaktion === null ? "ohne Vorgang der TSE" : `Vorgang ${transaktion} der TSE`}, ${gelungen ? "signiert" : `gescheitert: ${fehler}`}`,
  );
}

async function testkassen(): Promise<string[]> {
  const rows = await db
    .select({ name: ladenkassen.name, seriennummer: ladenkassen.seriennummer, belege: count(ladenkasseVorgaenge.id) })
    .from(ladenkassen)
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, ladenkassen.tseId))
    .leftJoin(ladenkasseVorgaenge, eq(ladenkasseVorgaenge.kasseId, ladenkassen.id))
    .where(eq(ladenkasseTse.umgebung, "test"))
    .groupBy(ladenkassen.id)
    .orderBy(asc(ladenkassen.createdAt));
  return rows.map(
    ({ name, seriennummer, belege }) => `„${name}“ (${seriennummer}) mit ${mal(belege, "Testbeleg", "Testbelegen")}. Sie verkauft nichts und bucht nichts.`,
  );
}

/** Alles, was im Zeitraum auffällt; Abschnitte ohne Inhalt fehlen */
export async function besonderheiten(kasse: KasseRow, zeitraum: Zeitraum): Promise<Besonderheit[]> {
  const tsen = await tseDerTage(kasse, zeitraum);
  const tage = { kasseId: kasse.id, ...zeitraum };
  const [offen, unsigniert, ausfaelle, uhren, luecken, beendet, pruefungen, karten, daneben, test] = await Promise.all([
    offeneTage(kasse.id, zeitraum),
    ohneBeleg(new Date(), kasse.id),
    listeAusfaelle({ tseIds: tsen.map((tse) => tse.id), ...zeitraum }),
    Promise.all(tsen.map(async (tse) => ({ tse, abweichung: await uhrenabweichung(tse.id, tage) }))),
    Promise.all(tsen.map(async (tse) => ({ tse, luecken: await unbekannteVorgaenge(tse.id) }))),
    vonAussenBeendet(kasse.id, zeitraum),
    pruefsignaturen(kasse.seriennummer),
    kartenOhneGeraet(and(eq(t.kasseId, kasse.id), between(t.tag, zeitraum.von, zeitraum.bis))),
    ladenbuch.nebenDerLadenkasse(zeitraum),
    testkassen(),
  ]);
  const ende = kasse.ausserBetriebAm ? [`Seit dem ${datumDeutsch(kasse.ausserBetriebAm)} außer Betrieb: ${kasse.ausserBetriebGrund}`] : [];
  return [
    { titel: "Kasse außer Betrieb", zeilen: ende },
    { titel: "Offene Kassentage", zeilen: offen },
    {
      titel: "Vorgänge ohne Beleg",
      zeilen: unsigniert.filter(({ tag }) => tag <= zeitraum.bis).map((v) => `${datumDeutsch(v.tag)}: ${ohneBelegText(v)}`),
    },
    { titel: "Ausfälle der TSE", zeilen: ausfaelle.map(ausfallzeile) },
    {
      titel: "Vorgänge der TSE, die OpenBuch nicht kennt",
      zeilen: luecken.flatMap(({ tse, luecken: alle }) =>
        alle.map(
          (l) =>
            `TSE „${tse.name}“: ${mal(l.anzahl, "Vorgang", "Vorgänge")} zwischen Nummer ${l.von} und ${l.bis}, ${zeit.format(l.davor)} bis ${zeit.format(l.danach)}. Was es war, steht in den Aufzeichnungen der TSE.`,
        ),
      ),
    },
    {
      titel: "Vorgänge der TSE, die jemand außerhalb von OpenBuch beendet hat",
      zeilen: beendet.map(
        ({ nummer, tag, transaktion, grund }) =>
          `Beleg ${nummer} vom ${datumDeutsch(tag)}${transaktion === null ? "" : `, Vorgang ${transaktion} der TSE`}: ${grund} Danach hat OpenBuch einen neuen Vorgang begonnen.`,
      ),
    },
    {
      titel: "Uhren von Kasse und TSE",
      zeilen: uhren.flatMap(({ tse, abweichung: u }) =>
        u
          ? [
              `TSE „${tse.name}“: ${mal(u.belege, "Beleg", "Belege")} zwischen ${zeit.format(u.erster)} und ${zeit.format(u.letzter)} mit bis zu ${u.minuten} Minuten Unterschied. In transactions.csv steht die Zeit der Kasse, in transactions_tse.csv die der TSE.`,
            ]
          : [],
      ),
    },
    {
      titel: "Karte ohne Bestätigung vom Gerät",
      zeilen: karten.map((k) => `Beleg ${k.nummer} vom ${datumDeutsch(k.tag)}, ${formatEuro(k.betrag)}, ${k.bediener}: ${k.grund}`),
    },
    {
      titel: "Geld von Kunden, das nicht über diese Ladenkasse lief",
      zeilen: daneben.map((d) => `${formatEuro(d.betrag)}, ${ladenbuch.nebenDerKasseText(d)}`),
    },
    { titel: "Probesignaturen ohne Verkauf, mit denen OpenBuch die TSE geprüft hat", zeilen: pruefungen },
    { titel: "Testkassen in dieser Firma", zeilen: test },
  ].filter(({ zeilen }) => zeilen.length > 0);
}
