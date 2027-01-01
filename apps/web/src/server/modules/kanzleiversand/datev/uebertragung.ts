import { and, asc, eq, exists, gte, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { datevBelege, type DatevUmgebung, datevUebertragungen } from "../../../db/openbuch/datev-verbindung.ts";
import { isUniqueViolation } from "../../../errors.ts";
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
import { belegname, dateienMitStand, type Uebertragung } from "./belege.ts";
import { ABGELAUFEN, DatevError, NichtVerbunden, verbindung, verbindungGesperrt, type Verbindung } from "./konto.ts";
import { type Befund, befunde, einmalAmTag, pruefeVerbindung } from "./pruefung.ts";
import { beanspruche, gibFrei, uebergebene, type Ziel } from "./stapelbuchungen.ts";

/* Ein Monat auf dem Weg zu DATEV: was ansteht, prüfen, beauftragen und, wo DATEV keine klare Antwort gab, entscheiden */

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

const monatVon = async ({ jahr, zeitraum }: Monatswahl) => (await ledgerRangeDerFirma(jahr, zeitraum)).from.slice(0, 7);

async function letzteDes(ziel: Ziel, monat: string): Promise<Uebertragung | undefined> {
  const alle = await db
    .select()
    .from(u)
    .where(and(eq(u.umgebung, ziel.umgebung), eq(u.mandant, ziel.mandant), eq(u.monat, monat)));
  return alle.toSorted((a, b) => b.erstelltAm.getTime() - a.erstelltAm.getTime())[0];
}

/** Was eine Übertragung mitnähme: freie Buchungen und fehlende Belege */
async function ausstehend(row: Verbunden, { jahr, zeitraum }: Monatswahl) {
  const ziel = { umgebung: row.id, mandant: row.mandant, dienst: row.dienst };
  const [alle, schon, dateien] = await Promise.all([
    row.dienst === "buchungen" ? buchungenIm(jahr, zeitraum) : [],
    uebergebene(ziel),
    dateienMitStand(ziel, jahr, zeitraum),
  ]);
  return { ziel, alle, frei: alle.filter((e) => !schon.has(e.id)), dateien };
}

/** Freie Buchungen, die schon in einem heruntergeladenen Stapel stehen: Hat die Kanzlei ihn eingelesen, kämen sie ein zweites Mal */
async function inDateien(frei: readonly Monatsbuchung[], { jahr, zeitraum }: Monatswahl) {
  const stand = frei.length > 0 ? await datevExportStand(jahr, zeitraum) : null;
  if (!stand) return null;
  const spaeter = new Set((await datevNachbuchungen(jahr, zeitraum)).map((e) => e.id));
  const buchungen = frei.filter((e) => !spaeter.has(e.id)).map((e) => e.id);
  return buchungen.length > 0 ? { am: stand.am, person: stand.person, buchungen } : null;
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
  /** Buchungen, die schon als Datei heruntergeladen wurden */
  datei: { am: Date; person: string | null; buchungen: number } | null;
  /** Mit Steuerschlüssel: Buchungen, die getrennt bleiben */
  getrennt: number;
  offenes: DatevOffenes;
  /** Der Versand per E-Mail läuft auch: Die Kanzlei bekäme Belege zweimal */
  mailversand: boolean;
  schonUebertragen: boolean;
}

/** Was vor dem Senden auffällt. Fragt DATEV höchstens einmal am Tag, nach einer Ablehnung sofort */
export async function datevVorschau(wahl: Monatswahl): Promise<DatevVorschau> {
  const row = await verbunden(wahl.umgebung);
  const { ziel, alle, frei, dateien } = await ausstehend(row, wahl);
  const letzte = await letzteDes(ziel, await monatVon(wahl));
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
    ...{ getrennt: steuer?.buchungen.length ?? 0, offenes, mailversand: mail.aktiv, schonUebertragen: frei.length < alle.length },
  };
}

export const uebertragungSchema = monatSchema.extend({
  /** `monat`: was fehlt, `erneut`: der ganze Monat noch einmal, ausdrücklich bestätigt, `belege`: nur diese Belege */
  art: z.enum(["monat", "erneut", "belege"]),
  quellen: z.array(z.uuid()).min(1).max(500).optional(),
  /** Schon als Datei heruntergeladene Buchungen: `vermerken` lässt sie weg, `mitsenden` nimmt sie mit */
  datei: z.enum(["vermerken", "mitsenden"]).optional(),
});

async function buchungenZuSenden(row: Verbunden, eingabe: z.output<typeof uebertragungSchema>) {
  if (eingabe.art === "belege" || row.dienst === "belege") return { neu: [], stapel: [], vermerken: [] };
  const { alle, frei } = await ausstehend(row, eingabe);
  const ids = frei.map((e) => e.id);
  if (eingabe.art === "erneut") return { neu: ids, stapel: alle.map((e) => e.id), vermerken: [] };
  const datei = await inDateien(frei, eingabe);
  if (datei && !eingabe.datei)
    throw new DatevError("Buchungen dieses Monats stehen schon in einer heruntergeladenen Datei. Entscheide, ob sie noch einmal mitgehen sollen.");
  const vermerken = eingabe.datei === "vermerken" ? (datei?.buchungen ?? []) : [];
  const neu = ids.filter((id) => !vermerken.includes(id));
  return { neu, stapel: neu, vermerken };
}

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
  const row = await verbunden(umgebung);
  const monat = await monatVon(eingabe);
  const letzte = await letzteDes({ umgebung, mandant: row.mandant }, monat);
  const { neu, stapel, vermerken } = await buchungenZuSenden(row, eingabe);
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
    await beanspruche(tx, { umgebung, mandant: row.mandant }, vermerken, null);
    if (!etwasZuSenden) return { id: null };
    const werte = { umgebung, mandant: row.mandant, dienst: row.dienst, jahr, monat, quellen: quellen ?? null, buchungen: stapel.length, erstelltVon: wer.id };
    const [angelegt] = await tx
      .insert(u)
      .values({ ...werte, art: stapel.length > 0 ? art : "belege" })
      .onConflictDoNothing()
      .returning({ id: u.id });
    if (!angelegt) throw new DatevError("Gerade läuft schon eine Übertragung an DATEV. Warte, bis sie fertig ist.");
    await beanspruche(tx, { umgebung, mandant: row.mandant }, neu, angelegt.id);
    return { id: angelegt.id };
  });
}

/** „Schon auf anderem Weg übergeben“: der ganze Monat oder ein Beleg. Gesendet wird davon nichts mehr */
export async function vermerkeUebergeben(actor: string, wahl: Monatswahl, quelle?: string): Promise<void> {
  const row = await verbunden(wahl.umgebung);
  const { ziel, frei, dateien } = await ausstehend(row, wahl);
  const { umgebung, mandant } = ziel;
  const offen = dateien.filter((d) => !d.fertig && (!quelle || d.beleg.id === quelle));
  await withActor(actor, async (tx) => {
    await verbindungGesperrt(umgebung, tx);
    const laufende = await tx
      .select({ id: u.id })
      .from(u)
      .where(and(eq(u.umgebung, umgebung), eq(u.mandant, mandant), isNull(u.fertigAm)));
    if (laufende.length > 0) throw new DatevError("Gerade läuft eine Übertragung an DATEV. Warte, bis sie fertig ist.");
    if (!quelle) {
      await beanspruche(
        tx,
        ziel,
        frei.map((e) => e.id),
        null,
      );
    }
    for (const { beleg, kennung, zeile } of offen) {
      const werte = { umgebung, mandant, art: beleg.art, quelleId: beleg.id, datei: kennung, name: belegname(beleg), status: "erledigt" as const };
      if (zeile) await tx.update(datevBelege).set({ status: "erledigt", geaendertAm: new Date() }).where(eq(datevBelege.id, zeile.id));
      else await tx.insert(datevBelege).values({ ...werte, guid: crypto.randomUUID() });
    }
  });
}

/** Zeitraum und Buchungen für das Protokoll der Exporte; nur die Produktion zählt dort */
export async function imExportprotokoll(tx: Tx, zeile: Uebertragung, zeitraum: string): Promise<void> {
  if (zeile.umgebung !== "produktion" || zeile.sha256 === null) return;
  const { from, to } = await ledgerRangeDerFirma(zeile.jahr, zeitraum, tx);
  const letzterTag = new Date(Date.parse(`${to}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const gesendet = [...(await uebergebene(zeile, tx))].filter(([, id]) => id === zeile.id).map(([buchung]) => buchung);
  if (gesendet.length > 0) await exportEintragen(tx, zeile.erstelltVon, { periodFrom: from, periodTo: letzterTag }, gesendet);
}

export const entscheidungSchema = z.object({ id: z.uuid(), was: z.enum(["angekommen", "nicht_angekommen", "nachsehen"]) });

/** Wo DATEV keine klare Antwort gab, entscheidet ein Mensch: Nur `nicht_angekommen` gibt die Buchungen zum zweiten Senden frei */
export async function entscheideUebertragung(actor: string, { id, was }: z.output<typeof entscheidungSchema>, now = new Date()): Promise<void> {
  const geaendert = await withActor(actor, async (tx) => {
    const aus = was === "angekommen" ? (["ungewiss", "teilweise"] as const) : (["ungewiss"] as const);
    const [alt] = await tx
      .select()
      .from(u)
      .where(and(eq(u.id, id), inArray(u.status, [...aus])))
      .for("update");
    if (!alt) return false;
    const setze = (werte: Partial<typeof datevUebertragungen.$inferInsert>) => tx.update(u).set(werte).where(eq(u.id, id));
    if (was === "nachsehen") {
      const row = await verbindungGesperrt(alt.umgebung, tx);
      if (row?.mandant !== alt.mandant || row.entzogenAm) throw new DatevError("Dafür muss OpenBuch mit demselben Mandanten verbunden sein.");
      await setze({ status: alt.auftrag ? "pruefung" : "uebergabe", fertigAm: null, naechsterLauf: now, arbeitetBis: null, versuche: 0 });
    } else if (was === "angekommen") {
      await setze({ status: "uebertragen", code: null, hilfe: null, meldung: "Von Hand als angekommen vermerkt." });
      if (alt.status === "ungewiss") await imExportprotokoll(tx, alt, `m${Number(alt.monat.slice(5))}`);
    } else {
      await setze({ status: "fehler", code: null, hilfe: null, meldung: "Von Hand als nicht angekommen vermerkt." });
      await gibFrei(tx, id);
    }
    return true;
  }).catch((error: unknown) => {
    if (isUniqueViolation(error, "openbuch_datev_uebertragungen_eine"))
      throw new DatevError("Gerade läuft eine andere Übertragung an DATEV. Warte, bis sie fertig ist.");
    throw error;
  });
  if (!geaendert) throw new DatevError("Der Stand hat sich geändert. Lade die Seite neu.");
}
