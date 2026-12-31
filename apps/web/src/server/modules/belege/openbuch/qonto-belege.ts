import { addDays } from "@haben/core";
import { type QontoClient, QontoDateiZuGross, qontoBetrag, qontoTag, type QontoUmsatz } from "@haben/import";
import { desc, eq, inArray } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { qonto, qontoBelege, type QontoKontoStand } from "../../../db/openbuch/qonto.ts";
import { UserError } from "../../../errors.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { MAX_DOCUMENT_SIZE } from "../../../grenzen.ts";
import { today } from "../../../today.ts";
import { type AbrufAusloeser, bereinigeMeldung, bewerteUmsatzlauf, mitAbrufprotokoll } from "../../abrufprotokoll/index.ts";
import {
  BankError,
  einzelnerAbruf,
  holeQontoUmsaetze,
  kontenOhneAbruf,
  qontoClientVon,
  type QontoVerbindung,
  qontoVerbindung,
  umsatzZuQonto,
  zuordnenNachImport,
} from "../../bank/index.ts";
import type { UploadOptions } from "../beleg-anlegen.ts";
import { uploadDocument } from "../documents.ts";
import { ladeBelegZumUmsatz } from "../umsatz-beleg.ts";
import { VoruebergehenderFehler } from "./voruebergehend.ts";

/*
 * Abruf bei Qonto: erst die Umsätze (bank/openbuch/qonto.ts), dann die Dateien daran als Belege zum Prüfen, mit ihrem Umsatz
 * verbunden. Jede Datei kommt einmal, erkannt an ihrer Kennung bei Qonto; liegt derselbe Inhalt schon in OpenBuch, entsteht kein
 * zweiter Beleg. Dateien an Eingängen bleiben bei Qonto: Das sind die eigenen Rechnungen.
 */

export const QONTO_ACTOR = "system:qontoabruf";

type Optionen = Pick<UploadOptions, "background">;

export interface QontoErgebnis {
  ok: boolean;
  meldung: string;
  neu: number;
  belege: number;
}

/** Ein Umsatz bei Qonto kann noch Wochen später eine Datei bekommen; so weit fragt jeder Abruf auch ohne Änderungsvermerk nach */
const RUECKBLICK_TAGE = 90;

/** Ausgaben mit Dateien: was Qonto seit dem letzten Abruf als geändert nennt, dazu die der letzten drei Monate */
async function ausgabenMitDatei(client: QontoClient, { ab, lastOkAt }: QontoVerbindung, uid: string, heute: string): Promise<QontoUmsatz[]> {
  const seit = lastOkAt ? new Date(lastOkAt.getTime() - 86_400_000).toISOString() : `${ab}T00:00:00.000Z`;
  const geaendert = await client.geaenderteMitDatei(uid, seit);
  const juengste = await client.umsaetze(uid, [ab, addDays(heute, -RUECKBLICK_TAGE)].sort().at(-1)!, heute, { mitDatei: true });
  const alle = new Map([...geaendert, ...juengste].map((u) => [u.id, u]));
  return [...alle.values()].filter((u) => u.side === "debit" && (qontoTag(u) ?? "") >= ab);
}

/** Legt eine Datei als Beleg ab; ein Grund statt der Kennung, wenn OpenBuch sie nie annehmen wird. Netzfehler wirft es: Der nächste Abruf versucht es wieder */
async function alsBeleg(
  actor: string,
  client: QontoClient,
  konto: QontoKontoStand,
  umsatz: QontoUmsatz,
  datei: { name: string; url: string },
  optionen: Optionen,
): Promise<{ documentId: string; duplicate: boolean } | { hinweis: string }> {
  try {
    const file = { bytes: await client.datei(datei.url, MAX_DOCUMENT_SIZE), filename: datei.name };
    const betrag = qontoBetrag(umsatz);
    const id = betrag === null ? null : await umsatzZuQonto({ id: umsatz.id, tag: qontoTag(umsatz)!, betrag }, konto.bankAccountId);
    const beleg = id && (await nochOffen(id)) ? await ladeBelegZumUmsatz(actor, id, file, optionen) : await uploadDocument(actor, file, optionen);
    return { documentId: beleg.id, duplicate: beleg.duplicate };
  } catch (error) {
    if (error instanceof QontoDateiZuGross) return { hinweis: "Die Datei ist größer als 20 MB." };
    if (error instanceof UserError && !(error instanceof VoruebergehenderFehler)) return { hinweis: fehlertext(error) };
    throw error;
  }
}

async function nochOffen(transactionId: string): Promise<boolean> {
  return (await db.$count(schema.allocations, eq(schema.allocations.transactionId, transactionId))) === 0;
}

async function holeBelege(actor: string, row: QontoVerbindung, client: QontoClient, heute: string, optionen: Optionen) {
  const ergebnis = { belege: 0, hinweise: [] as string[], fehler: [] as string[] };
  for (const konto of row.konten) {
    const umsaetze = await ausgabenMitDatei(client, row, konto.uid, heute);
    const dateien = umsaetze.flatMap((umsatz) => (umsatz.attachments ?? []).map(({ id, file_name: name, url }) => ({ id, name, url, umsatz })));
    const b = qontoBelege;
    const ids = dateien.map((d) => d.id);
    const bekannt = new Set(ids.length === 0 ? [] : (await db.select({ id: b.dateiId }).from(b).where(inArray(b.dateiId, ids))).map((r) => r.id));
    for (const datei of dateien.filter((d) => !bekannt.has(d.id))) {
      try {
        const beleg = await alsBeleg(actor, client, konto, datei.umsatz, datei, optionen);
        const [documentId, hinweis] = "hinweis" in beleg ? [null, beleg.hinweis.slice(0, 500)] : [beleg.documentId, ""];
        const zeile = { dateiId: datei.id, umsatzId: datei.umsatz.id, name: datei.name.slice(0, 300), documentId, hinweis };
        await withActor(actor, (tx) => tx.insert(b).values(zeile).onConflictDoNothing());
        if (hinweis) ergebnis.hinweise.push(`${datei.name}: ${hinweis}`);
        else if (!("hinweis" in beleg) && !beleg.duplicate) ergebnis.belege += 1;
      } catch (error) {
        ergebnis.fehler.push(`${datei.name}: ${fehlertext(error)}`);
      }
    }
  }
  return ergebnis;
}

const zahl = (n: number, eins: string, viele: string) => `${n} ${n === 1 ? eins : viele}`;

async function lauf(actor: string, row: QontoVerbindung, now: Date, optionen: Optionen) {
  const heute = today(now);
  const leer = { neu: 0, belege: 0, hinweise: [] as string[], fehler: [] as string[], bezug: [], unvollstaendig: false };
  try {
    const client = qontoClientVon(row);
    const umsaetze = await holeQontoUmsaetze(actor, row, client, { now, heute, ohneAbruf: await kontenOhneAbruf() });
    const belege = row.belege ? await holeBelege(actor, row, client, heute, optionen) : leer;
    return { ...umsaetze, belege: belege.belege, hinweise: [...umsaetze.hinweise, ...belege.hinweise], fehler: [...umsaetze.fehler, ...belege.fehler] };
  } catch (error) {
    return { ...leer, fehler: [`Abruf fehlgeschlagen: ${fehlertext(error)}`] };
  }
}

/** Holt Umsätze und Belege; Fehler stehen im Ergebnis, an der Verbindung und im Abrufprotokoll */
export async function qontoAbrufen(
  actor: string,
  { now = new Date(), ausloeser = "hand", ...optionen }: { now?: Date; ausloeser?: AbrufAusloeser } & Optionen = {},
): Promise<QontoErgebnis> {
  const row = await qontoVerbindung();
  if (!row) throw new BankError("Qonto ist nicht verbunden.");
  return einzelnerAbruf(row.id, async () => {
    const konten = row.konten.flatMap((k) => (k.umsaetze && k.bankAccountId ? [{ kontoId: k.bankAccountId, kontoName: k.name }] : []));
    const ergebnis = await mitAbrufprotokoll(
      actor,
      { anbieter: "bank", verbindungId: row.id, verbindungName: "Qonto", ausloeser, konten },
      () => lauf(actor, row, now, optionen),
      (r) => ({
        ...bewerteUmsatzlauf({
          neu: r.neu,
          fehler: r.fehler.length > 0,
          unvollstaendig: r.unvollstaendig,
          meldung: [...r.fehler, ...r.hinweise, ...(r.belege > 0 ? [zahl(r.belege, "neuer Beleg", "neue Belege")] : [])].join("\n") || null,
        }),
        bezug: r.bezug,
      }),
    );
    const fehler = bereinigeMeldung(ergebnis.fehler.join(" ")) ?? "";
    await withActor(actor, (tx) =>
      tx
        .update(qonto)
        .set({ lastSyncAt: now, lastError: fehler, ...(fehler ? {} : { lastOkAt: now }) })
        .where(eq(qonto.id, row.id)),
    );
    if (ergebnis.neu > 0) await zuordnenNachImport();
    const { neu, belege, hinweise } = ergebnis;
    const text = [zahl(neu, "neuer Umsatz", "neue Umsätze"), ...(row.belege ? [zahl(belege, "neuer Beleg", "neue Belege")] : [])].join(", ");
    return { ok: !fehler, meldung: [fehler || `Qonto: ${text}.`, ...hinweise].join(" "), neu, belege };
  });
}

const STUNDE = 60 * 60 * 1000;

/** Nach Zeitplan stündlich oder täglich, mit Luft für den Zeitplan; nach einem Fehler erst am nächsten Tag wieder */
export async function runDueQonto(now = new Date()): Promise<QontoErgebnis | null> {
  const row = await qontoVerbindung();
  if (!row) return null;
  const abstand = row.rhythmus === "stuendlich" && !row.lastError ? STUNDE * (50 / 60) : 20 * STUNDE;
  if (row.lastSyncAt && now.getTime() - row.lastSyncAt.getTime() < abstand) return null;
  const background = (work: Promise<void>) => void work.catch((error) => console.error("Belegauslesung", error));
  return qontoAbrufen(QONTO_ACTOR, { now, ausloeser: "zeitplan", background });
}

/** Für die Seite „Qonto“, ohne Zugang */
export async function qontoAnsicht() {
  const row = await qontoVerbindung();
  if (!row) return null;
  const { ciphertext: _geheim, konten, lastSyncAt, lastOkAt: _ok, createdAt: _seit, einzige: _einzige, ...rest } = row;
  const [b, d] = [qontoBelege, schema.documents];
  const zuletzt = await db
    .select({ id: b.dateiId, name: b.name, hinweis: b.hinweis, documentId: b.documentId, supplierName: d.supplierName, status: d.status })
    .from(b)
    .leftJoin(d, eq(d.id, b.documentId))
    .orderBy(desc(b.createdAt))
    .limit(10);
  const namen = new Map((await db.select({ id: schema.bankAccounts.id, name: schema.bankAccounts.name }).from(schema.bankAccounts)).map((k) => [k.id, k.name]));
  return {
    ...rest,
    lastSyncAt: lastSyncAt?.toISOString() ?? null,
    konten: konten.map((k) => ({ ...k, name: namen.get(k.bankAccountId ?? "") ?? k.name })),
    zuletzt,
  };
}
