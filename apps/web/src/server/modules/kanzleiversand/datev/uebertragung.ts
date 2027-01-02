import { addDays } from "@haben/core";
import { and, asc, desc, eq, exists, gte, inArray, isNotNull, lt, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { type DatevUmgebung, datevUebertragungen } from "../../../db/openbuch/datev-verbindung.ts";
import {
  type DatevExporteur,
  datevOffenes,
  type DatevOffenes,
  datevStapel,
  datevSteuerVorschau,
  exportEintragen,
  ladeDatevOptionen,
} from "../../auswertungen/index.ts";
import { ledgerRangeDerFirma } from "../../buchhaltung/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { ladeKanzleiversand } from "../einstellungen.ts";
import { umgebungSchema } from "./anmeldung.ts";
import { dateienMitStand, type Uebertragung } from "./belege.ts";
import { type Frueheres, frueheres, type Monatsinhalt } from "./frueheres.ts";
import { ABGELAUFEN, DatevError, NichtVerbunden, verbindung, verbindungGesperrt, type Verbindung } from "./konto.ts";
import { fuehrtBuchSeit, nachsehenBis } from "./offene.ts";
import { type Befund, befunde, einmalAmTag, pruefeVerbindung } from "./pruefung.ts";
import { buchungenVon, nimmAuf, nimmVermerkeZurueck, vergaben, type Ziel } from "./stapelbuchungen.ts";

/* Ein Monat auf dem Weg zu DATEV: was ansteht, prüfen und beauftragen */

const u = datevUebertragungen;

export const monatSchema = z.object({ umgebung: umgebungSchema, jahr: z.number().int().min(2000).max(2100), zeitraum: z.string().regex(/^m([1-9]|1[0-2])$/) });
export type Monatswahl = z.output<typeof monatSchema>;

export interface Monatsbuchung {
  id: string;
  date: string;
  kontenrahmen: "SKR03" | "SKR04";
  sourceType: (typeof schema.journalEntries.$inferSelect)["sourceType"];
  sourceId: string;
}

/** Buchungen eines Zeitraums; reine Meldebuchungen ohne Betrag fehlen, der Stapel enthält sie auch nicht */
export async function buchungenIm(jahr: number, zeitraum?: string): Promise<Monatsbuchung[]> {
  const { from, to } = await ledgerRangeDerFirma(jahr, zeitraum);
  const { journalEntries: j, journalLines: l } = schema;
  const mitBetrag = db
    .select({ id: l.id })
    .from(l)
    .where(and(eq(l.entryId, j.id), or(ne(l.debit, 0), ne(l.credit, 0))));
  return db
    .select({ id: j.id, date: j.date, kontenrahmen: j.kontenrahmen, sourceType: j.sourceType, sourceId: j.sourceId })
    .from(j)
    .where(and(gte(j.date, from), lt(j.date, to), exists(mitBetrag)))
    .orderBy(asc(j.date), asc(j.createdAt), asc(j.id));
}

export type Verbunden = Verbindung & { mandant: string };
export async function verbunden(umgebung: DatevUmgebung, q: typeof db | Tx = db): Promise<Verbunden> {
  const row = await verbindung(umgebung, q);
  if (!row?.mandant) throw new NichtVerbunden("OpenBuch ist nicht mit DATEV verbunden. Das richtet der Inhaber unter Einstellungen › DATEV ein.");
  if (row.entzogenAm) throw new NichtVerbunden(ABGELAUFEN);
  return { ...row, mandant: row.mandant };
}

/** „2026-03“ → „m3“ */
export const zeitraumVon = ({ monat }: Pick<Uebertragung, "monat">) => `m${Number(monat.slice(5))}`;
export const monatVon = async ({ jahr, zeitraum }: Monatswahl) => (await ledgerRangeDerFirma(jahr, zeitraum)).from.slice(0, 7);

const diesesMonats = ({ umgebung, mandant }: Ziel, monat: string) => and(eq(u.umgebung, umgebung), eq(u.mandant, mandant), eq(u.monat, monat));

/** Nach einer Ablehnung kann sich bei DATEV etwas geändert haben, dann fragt OpenBuch dort neu */
async function zuletztGescheitert(ziel: Ziel, monat: string): Promise<boolean> {
  const [letzte] = await db.select({ status: u.status }).from(u).where(diesesMonats(ziel, monat)).orderBy(desc(u.erstelltAm)).limit(1);
  return letzte?.status === "fehler";
}

/** Alles im Monat, und davon die freien Buchungen und die Belege mit ihrem Stand */
export async function ausstehend(row: Verbunden, { jahr, zeitraum }: Monatswahl) {
  const ziel = { umgebung: row.id, mandant: row.mandant, dienst: row.dienst };
  const [monat, schon, dateien] = await Promise.all([buchungenIm(jahr, zeitraum), vergaben(ziel), dateienMitStand(ziel, jahr, zeitraum)]);
  // Ohne Buchungsdatenservice bucht die Kanzlei selbst
  const alle = row.dienst === "buchungen" ? monat : [];
  const inhalt: Monatsinhalt = {
    ...{ umgebung: row.id, jahr, zeitraum, buchungen: monat.map((e) => e.id) },
    quellen: [...new Set(dateien.map((d) => d.beleg.id))],
  };
  return { ziel, alle, frei: alle.filter((e) => !schon.has(e.id)), dateien, inhalt };
}

async function befundeZu(row: Verbunden, wahl: Monatswahl, rahmen: Monatsbuchung["kontenrahmen"], frisch: boolean): Promise<Befund[]> {
  const pruefung = await pruefeVerbindung(row.id, frisch ? {} : einmalAmTag);
  const [firma, { kontenlaenge }, jahr, monat] = await Promise.all([
    loadCompany(),
    ladeDatevOptionen(),
    ledgerRangeDerFirma(wahl.jahr),
    ledgerRangeDerFirma(wahl.jahr, wahl.zeitraum),
  ]);
  return befunde(pruefung, {
    ...{ dienst: row.dienst, mandant: row.mandant, kontenlaenge, kontenrahmen: rahmen, jahrVon: jahr.from, monatVon: monat.from },
    firma: row.id === "sandbox" ? null : `${firma.datevBeraterNr}-${firma.datevMandantNr}`,
  });
}

export const vorschauSchema = monatSchema.extend({
  /** `monat`: was fehlt, `erneut`: der ganze Monat noch einmal, `belege`: nur diese Belege */
  art: z.enum(["monat", "erneut", "belege"]),
  quellen: z.array(z.uuid()).min(1).max(500).optional(),
});
export const uebertragungSchema = vorschauSchema.extend({
  /** Ein Mensch hat gelesen, was schon hinausging (Frueheres) und was doppelt wäre oder fehlen würde */
  bestaetigt: z.boolean().default(false),
});

/** Was mit dieser Übertragung hinausgeht */
async function umfang(row: Verbunden, { art, quellen, ...wahl }: z.output<typeof vorschauSchema>) {
  if (art === "belege" && !quellen) throw new DatevError("Wähl zuerst einen Beleg aus.");
  const { ziel, alle, frei, dateien, inhalt } = await ausstehend(row, wahl);
  // Was DATEV abgelehnt hat, geht nur einzeln noch einmal hinaus
  const offen = dateien.filter((d) => !d.fertig && (quellen ? quellen.includes(d.beleg.id) : d.zeile?.status !== "geht_nicht"));
  return { ziel, alle, stapel: { monat: frei, erneut: alle, belege: [] }[art], dateien: offen, inhalt };
}

export interface DatevVorschau {
  befunde: Befund[];
  buchungen: number;
  belege: number;
  bytes: number;
  /** Was die Kanzlei schon haben kann; dann braucht es eine Bestätigung */
  frueheres: Frueheres[];
  /** Mit Steuerschlüssel: Buchungen, die getrennt bleiben */
  getrennt: number;
  offenes: DatevOffenes;
  /** Der Versand per E-Mail läuft auch: Die Kanzlei bekäme Belege zweimal */
  mailversand: boolean;
}

/** Was vor dem Senden auffällt. Fragt DATEV höchstens einmal am Tag, nach einer Ablehnung sofort */
export async function datevVorschau(wahl: z.output<typeof vorschauSchema>): Promise<DatevVorschau> {
  const seit = await fuehrtBuchSeit();
  const row = await verbunden(wahl.umgebung);
  const { ziel, alle, stapel, dateien, inhalt } = await umfang(row, wahl);
  const frisch = await zuletztGescheitert(ziel, await monatVon(wahl));
  const schluessel = row.steuer === "schluessel" && stapel.length > 0;
  const [liste, bekannt, offenes, mail, steuer] = await Promise.all([
    befundeZu(row, wahl, alle[0]?.kontenrahmen ?? (await loadCompany()).kontenrahmen, frisch),
    frueheres(inhalt, seit),
    datevOffenes(wahl.jahr, wahl.zeitraum),
    ladeKanzleiversand(),
    schluessel ? datevSteuerVorschau(wahl.jahr, wahl.zeitraum, { buchungen: new Set(stapel.map((e) => e.id)) }) : null,
  ]);
  return {
    ...{ befunde: liste, buchungen: stapel.length, belege: dateien.length, bytes: dateien.reduce((summe, d) => summe + d.datei.bytes, 0) },
    ...{ frueheres: bekannt, getrennt: steuer?.buchungen.length ?? 0, offenes, mailversand: mail.aktiv },
  };
}

/** Der ganze Monat geht noch einmal hinaus: Über die früheren Stapel entscheidet niemand mehr */
const ersetzeFruehere = (tx: Tx, ziel: Ziel, monat: string) =>
  tx
    .update(u)
    .set({ status: "ersetzt", code: null, hilfe: null, meldung: null, entschiedenVon: null, entschiedenAm: null, auchBestaetigtAm: null })
    .where(and(diesesMonats(ziel, monat), ne(u.art, "belege"), inArray(u.status, ["ungewiss", "uebertragen", "bestaetigt", "doppelt"])));

/** Zu welchen früheren DATEV keinen Ausgang genannt hat, nach denen sieht OpenBuch ab jetzt wieder: Taucht einer auf, steht er doppelt */
const siehWeiterNach = (tx: Tx, ziel: Ziel, monat: string) =>
  tx
    .update(u)
    .set({ nachsehenBis: nachsehenBis(), naechsterLauf: sql`now()` })
    .where(and(diesesMonats(ziel, monat), isNotNull(u.nachsehenBis)));

export const nummernAus = (mandant: string) => {
  const [beraterNr = "", mandantNr = ""] = mandant.split("-");
  return { beraterNr, mandantNr };
};

/** Der Stapel für diese Buchungen; `belege` nennt die Quellen, deren Bild in DATEV liegt oder noch hinkommt */
export async function baueStapel(
  row: Pick<Verbunden, "mandant" | "steuer">,
  jahr: number,
  zeitraum: string,
  buchungen: readonly string[],
  belege: ReadonlySet<string>,
  wer: DatevExporteur,
) {
  const wahl = { buchungen: new Set(buchungen), belege, nummern: nummernAus(row.mandant) };
  const stand = row.steuer === "schluessel" ? (await datevSteuerVorschau(jahr, zeitraum, wahl)).stand : undefined;
  return datevStapel(jahr, new Date(), wer, zeitraum, stand, wahl);
}

/**
 * Beauftragt die Übertragung; senden tut sie der Hintergrundlauf (lauf.ts). Die Buchungen sind ab hier vergeben: Je Mandant läuft nur
 * eine, und ob sie noch frei sind, entscheidet sich unter der Sperre der Verbindung.
 */
export async function starteUebertragung(wer: DatevExporteur, input: z.input<typeof uebertragungSchema>): Promise<{ id: string }> {
  const { bestaetigt, ...eingabe } = uebertragungSchema.parse(input);
  const { umgebung, jahr, zeitraum, art, quellen } = eingabe;
  const seit = await fuehrtBuchSeit();
  const row = await verbunden(umgebung);
  const monat = await monatVon(eingabe);
  const { ziel, alle, stapel, dateien, inhalt } = await umfang(row, eingabe);
  const rahmen = alle[0]?.kontenrahmen ?? (await loadCompany()).kontenrahmen;
  const sperren = (await befundeZu(row, eingabe, rahmen, await zuletztGescheitert(ziel, monat))).filter((b) => b.schwere === "sperre");
  if (sperren.length > 0) throw new DatevError(sperren.map((b) => b.text).join(" "));
  if (stapel.length + dateien.length === 0) throw new DatevError("Von diesem Monat fehlt DATEV nichts.");
  if (!bestaetigt && (await frueheres(inhalt, seit)).length > 0)
    throw new DatevError("Von diesem Monat kann die Kanzlei schon etwas haben. Lade die Seite neu und bestätige, dass beide Folgen klar sind.");
  const buchungen = stapel.map((e) => e.id);
  // Was am Stapel nicht stimmt, etwa fehlende Personenkonten, soll auffallen, bevor ein Beleg hinausgeht
  if (buchungen.length > 0) await baueStapel(row, jahr, zeitraum, buchungen, new Set(), wer);
  return withActor(wer.id, async (tx) => {
    const jetzt = await verbindungGesperrt(umgebung, tx);
    if (jetzt?.mandant !== row.mandant || jetzt.entzogenAm) throw new DatevError("Die Verbindung zu DATEV hat sich geändert. Lade die Seite neu.");
    const werte = { umgebung, mandant: row.mandant, dienst: row.dienst, jahr, monat, quellen: quellen ?? null, erstelltVon: wer.id, bestaetigt };
    const [angelegt] = await tx
      .insert(u)
      .values({ ...werte, art: buchungen.length > 0 ? art : "belege", buchungen: buchungen.length })
      .onConflictDoNothing()
      .returning({ id: u.id });
    if (!angelegt) throw new DatevError("Gerade läuft schon eine Übertragung an DATEV. Warte, bis sie fertig ist.");
    await siehWeiterNach(tx, ziel, monat);
    if (art === "erneut") {
      await ersetzeFruehere(tx, ziel, monat);
      await nimmVermerkeZurueck(tx, ziel, inhalt);
    }
    const vergeben = await vergaben(ziel, tx);
    if (buchungen.some((id) => vergeben.has(id))) throw new DatevError("Der Stand hat sich geändert. Lade die Seite neu.");
    await nimmAuf(tx, ziel, buchungen, angelegt.id);
    return { id: angelegt.id };
  });
}

/** Zeitraum und Buchungen für das Protokoll der Exporte; nur die Produktion zählt dort */
export async function imExportprotokoll(tx: Tx, zeile: Uebertragung): Promise<void> {
  if (zeile.umgebung !== "produktion") return;
  const { from, to } = await ledgerRangeDerFirma(zeile.jahr, zeitraumVon(zeile), tx);
  const gesendet = [...(await buchungenVon(zeile.id, tx))];
  if (gesendet.length > 0) await exportEintragen(tx, zeile.erstelltVon, { periodFrom: from, periodTo: addDays(to, -1) }, gesendet);
}
