import { and, asc, eq, exists, gte, inArray, isNotNull, lt, ne, or } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { type DatevUmgebung, datevUebertragungen } from "../../../db/openbuch/datev-verbindung.ts";
import {
  type DatevExporteur,
  datevExportStand,
  datevNachbuchungen,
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
import { ABGELAUFEN, DatevError, NichtVerbunden, verbindung, verbindungGesperrt, type Verbindung } from "./konto.ts";
import { erkenneWiederherstellung } from "./offene.ts";
import { type Befund, befunde, einmalAmTag, pruefeVerbindung } from "./pruefung.ts";
import { beanspruche, uebergebene, uebernimm, type Ziel } from "./stapelbuchungen.ts";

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
  createdAt: Date;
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
    .select({ id: j.id, date: j.date, kontenrahmen: j.kontenrahmen, sourceType: j.sourceType, sourceId: j.sourceId, createdAt: j.createdAt })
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

export const monatVon = async ({ jahr, zeitraum }: Monatswahl) => (await ledgerRangeDerFirma(jahr, zeitraum)).from.slice(0, 7);

/** Die jüngste Übertragung des Monats und die jüngste mit einem Stapel */
async function letzteDes(ziel: Ziel, monat: string): Promise<{ letzte: Uebertragung | undefined; letzterStapel: Uebertragung | undefined }> {
  const alle = await db
    .select()
    .from(u)
    .where(and(eq(u.umgebung, ziel.umgebung), eq(u.mandant, ziel.mandant), eq(u.monat, monat)));
  const neueste = alle.toSorted((a, b) => b.erstelltAm.getTime() - a.erstelltAm.getTime());
  return { letzte: neueste[0], letzterStapel: neueste.find((z) => z.art !== "belege") };
}

/** Was eine Übertragung mitnähme: freie Buchungen und fehlende Belege */
export async function ausstehend(row: Verbunden, { jahr, zeitraum }: Monatswahl) {
  const ziel = { umgebung: row.id, mandant: row.mandant, dienst: row.dienst };
  const [alle, schon, dateien] = await Promise.all([
    row.dienst === "buchungen" ? buchungenIm(jahr, zeitraum) : [],
    uebergebene(ziel),
    dateienMitStand(ziel, jahr, zeitraum),
  ]);
  return { ziel, alle, frei: alle.filter((e) => !schon.has(e.id)), dateien };
}

/** Freie Buchungen, die schon in einem früheren Stapel stehen, als Datei oder direkt: Hat die Kanzlei ihn, kämen sie ein zweites Mal */
export async function inDateien(frei: readonly Monatsbuchung[], { jahr, zeitraum }: Monatswahl) {
  const stand = frei.length > 0 ? await datevExportStand(jahr, zeitraum) : null;
  if (!stand) return null;
  const spaeter = new Set((await datevNachbuchungen(jahr, zeitraum)).map((e) => e.id));
  const buchungen = frei.filter((e) => !spaeter.has(e.id)).map((e) => e.id);
  return buchungen.length > 0 ? { am: stand.am, person: stand.person, buchungen } : null;
}

/** Mit diesem `code` endet eine Übertragung, wenn DATEV für den Monat schon einen Stapel hat, den OpenBuch nicht kennt (lauf.ts) */
export const SCHON_DA = "Stapel vorhanden";

/** Warum DATEV den Monat schon haben kann, ohne dass es hier steht; dann geht er nur mit Bestätigung hinaus */
export type Rueckfrage = { grund: "backup"; am: Date } | { grund: "schon_da" };

function rueckfrageZu({ wiederhergestelltAm }: Verbunden, frei: readonly Monatsbuchung[], letzterStapel: Uebertragung | undefined): Rueckfrage | null {
  if (frei.length === 0) return null;
  if (letzterStapel?.status === "fehler" && letzterStapel.code === SCHON_DA) return { grund: "schon_da" };
  const davor = wiederhergestelltAm && frei.some((e) => e.createdAt < wiederhergestelltAm);
  return davor ? { grund: "backup", am: wiederhergestelltAm } : null;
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

export interface DatevVorschau {
  befunde: Befund[];
  buchungen: number;
  belege: number;
  bytes: number;
  /** Buchungen, die schon in einem früheren Stapel stehen */
  datei: { am: Date; person: string | null; buchungen: number } | null;
  rueckfrage: Rueckfrage | null;
  /** Mit Steuerschlüssel: Buchungen, die getrennt bleiben */
  getrennt: number;
  offenes: DatevOffenes;
  /** Der Versand per E-Mail läuft auch: Die Kanzlei bekäme Belege zweimal */
  mailversand: boolean;
  schonUebertragen: boolean;
}

/** Was vor dem Senden auffällt. Fragt DATEV höchstens einmal am Tag, nach einer Ablehnung sofort */
export async function datevVorschau(wahl: Monatswahl): Promise<DatevVorschau> {
  await erkenneWiederherstellung();
  const row = await verbunden(wahl.umgebung);
  const { ziel, alle, frei, dateien } = await ausstehend(row, wahl);
  const { letzte, letzterStapel } = await letzteDes(ziel, await monatVon(wahl));
  const offen = dateien.filter((d) => !d.fertig && d.zeile?.status !== "geht_nicht");
  const schluessel = row.dienst === "buchungen" && row.steuer === "schluessel" && frei.length > 0;
  const datei = await inDateien(frei, wahl);
  const [liste, offenes, mail, steuer] = await Promise.all([
    befundeZu(row, wahl, alle[0]?.kontenrahmen ?? (await loadCompany()).kontenrahmen, letzte?.status === "fehler"),
    datevOffenes(wahl.jahr, wahl.zeitraum),
    ladeKanzleiversand(),
    schluessel ? datevSteuerVorschau(wahl.jahr, wahl.zeitraum, { buchungen: new Set(frei.map((e) => e.id)) }) : null,
  ]);
  return {
    ...{ befunde: liste, buchungen: frei.length, belege: offen.length, bytes: offen.reduce((summe, d) => summe + d.datei.bytes, 0) },
    datei: datei && { am: datei.am, person: datei.person, buchungen: datei.buchungen.length },
    rueckfrage: rueckfrageZu(row, frei, letzterStapel),
    ...{ getrennt: steuer?.buchungen.length ?? 0, offenes, mailversand: mail.aktiv, schonUebertragen: frei.length < alle.length },
  };
}

export const uebertragungSchema = monatSchema.extend({
  /** `monat`: was fehlt, `erneut`: der ganze Monat noch einmal, ausdrücklich bestätigt, `belege`: nur diese Belege */
  art: z.enum(["monat", "erneut", "belege"]),
  quellen: z.array(z.uuid()).min(1).max(500).optional(),
  /** Buchungen aus einem früheren Stapel: `vermerken` lässt sie weg, `mitsenden` nimmt sie mit */
  datei: z.enum(["vermerken", "mitsenden"]).optional(),
  /** Die Kanzlei hat nachgesehen: Diesen Monat hat sie nicht (Rueckfrage) */
  bestaetigt: z.boolean().default(false),
});

async function buchungenZuSenden(row: Verbunden, eingabe: z.output<typeof uebertragungSchema>, letzterStapel: Uebertragung | undefined) {
  if (eingabe.art === "belege" || row.dienst === "belege") return { stapel: [], vermerken: [] };
  const { alle, frei } = await ausstehend(row, eingabe);
  if (eingabe.art === "erneut") return { stapel: alle.map((e) => e.id), vermerken: [] };
  const datei = await inDateien(frei, eingabe);
  if (datei && !eingabe.datei)
    throw new DatevError("Buchungen dieses Monats stehen schon in einem früheren Stapel. Entscheide, ob sie noch einmal mitgehen sollen.");
  const vermerken = new Set(eingabe.datei === "vermerken" ? datei?.buchungen : []);
  const neu = frei.filter((e) => !vermerken.has(e.id));
  if (!eingabe.bestaetigt && rueckfrageZu(row, neu, letzterStapel))
    throw new DatevError("Die Kanzlei kann diesen Monat schon haben. Lade die Seite neu und bestätige, dass sie nachgesehen hat.");
  return { stapel: neu.map((e) => e.id), vermerken: [...vermerken] };
}

/** Der ganze Monat geht noch einmal hinaus: Die früheren Stapel sind damit abgeschlossen, über sie entscheidet niemand mehr */
const ersetzeFruehere = (tx: Tx, { umgebung, mandant }: Ziel, monat: string) =>
  tx
    .update(u)
    .set({ status: "ersetzt", code: null, hilfe: null, meldung: null })
    .where(
      and(
        ...[eq(u.umgebung, umgebung), eq(u.mandant, mandant), eq(u.monat, monat), ne(u.art, "belege"), isNotNull(u.fertigAm)],
        inArray(u.status, ["ungewiss", "teilweise", "uebertragen"]),
      ),
    );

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
 * Beauftragt die Übertragung; senden tut sie der Hintergrundlauf (lauf.ts). Die Buchungen sind ab hier vergeben: Ein zweiter Klick, ein
 * zweites Fenster oder ein Neustart nimmt sie nicht noch einmal mit. `id` null: Es gab nur etwas zu vermerken.
 */
export async function starteUebertragung(wer: DatevExporteur, input: z.input<typeof uebertragungSchema>): Promise<{ id: string | null }> {
  const eingabe = uebertragungSchema.parse(input);
  const { umgebung, jahr, zeitraum, art, quellen } = eingabe;
  if (art === "belege" && !quellen) throw new DatevError("Wähl zuerst einen Beleg aus.");
  await erkenneWiederherstellung();
  const row = await verbunden(umgebung);
  const monat = await monatVon(eingabe);
  const { letzte, letzterStapel } = await letzteDes({ umgebung, mandant: row.mandant }, monat);
  const { stapel, vermerken } = await buchungenZuSenden(row, eingabe, letzterStapel);
  const rahmen = (await buchungenIm(jahr, zeitraum))[0]?.kontenrahmen ?? (await loadCompany()).kontenrahmen;
  const sperren = (await befundeZu(row, eingabe, rahmen, letzte?.status === "fehler")).filter((b) => b.schwere === "sperre");
  if (sperren.length > 0) throw new DatevError(sperren.map((b) => b.text).join(" "));
  // Was am Stapel nicht stimmt, etwa fehlende Personenkonten, soll auffallen, bevor ein Beleg hinausgeht
  if (stapel.length > 0) await baueStapel(row, jahr, zeitraum, stapel, new Set(), wer);
  const dateien = (await dateienMitStand({ umgebung, mandant: row.mandant, dienst: row.dienst }, jahr, zeitraum, quellen)).filter((d) => !d.fertig);
  const etwasZuSenden = stapel.length > 0 || dateien.some((d) => d.zeile?.status !== "geht_nicht" || quellen);
  if (!etwasZuSenden && vermerken.length === 0) throw new DatevError("Von diesem Monat fehlt DATEV nichts.");
  return withActor(wer.id, async (tx) => {
    const jetzt = await verbindungGesperrt(umgebung, tx);
    if (jetzt?.mandant !== row.mandant || jetzt.entzogenAm) throw new DatevError("Die Verbindung zu DATEV hat sich geändert. Lade die Seite neu.");
    const ziel = { umgebung, mandant: row.mandant };
    await beanspruche(tx, ziel, vermerken, null);
    if (!etwasZuSenden) return { id: null };
    const werte = { ...ziel, dienst: row.dienst, jahr, monat, quellen: quellen ?? null, buchungen: stapel.length, erstelltVon: wer.id };
    const [angelegt] = await tx
      .insert(u)
      .values({ ...werte, art: stapel.length > 0 ? art : "belege", bestaetigt: eingabe.bestaetigt || art === "erneut" })
      .onConflictDoNothing()
      .returning({ id: u.id });
    if (!angelegt) throw new DatevError("Gerade läuft schon eine Übertragung an DATEV. Warte, bis sie fertig ist.");
    if (art === "erneut" && stapel.length > 0) {
      await ersetzeFruehere(tx, ziel, monat);
      await uebernimm(tx, ziel, stapel, angelegt.id);
    } else await beanspruche(tx, ziel, stapel, angelegt.id);
    return { id: angelegt.id };
  });
}

/** Zeitraum und Buchungen für das Protokoll der Exporte; nur die Produktion zählt dort */
export async function imExportprotokoll(tx: Tx, zeile: Uebertragung, zeitraum: string): Promise<void> {
  if (zeile.umgebung !== "produktion") return;
  const { from, to } = await ledgerRangeDerFirma(zeile.jahr, zeitraum, tx);
  const letzterTag = new Date(Date.parse(`${to}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const gesendet = [...(await uebergebene(zeile, tx))].filter(([, { uebertragungId }]) => uebertragungId === zeile.id).map(([buchung]) => buchung);
  if (gesendet.length > 0) await exportEintragen(tx, zeile.erstelltVon, { periodFrom: from, periodTo: letzterTag }, gesendet);
}
