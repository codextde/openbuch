import { FORMAT_NAMEN } from "@haben/import/format-namen";
import type { StatementFormat } from "@haben/import";
import { and, desc, eq, gt, inArray, like, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { bankDuplicateConfirmedSql, bankNeutralizedSql, bankOhneAuszugSql, bankOpenAmountSql, bankPrivateMarkedSql } from "../../db/bank-open.ts";
import { inBloecken, ZEILEN_JE_BLOCK } from "../../db/in-bloecken.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { importGilt, importZurueckgenommen } from "../../db/openbuch/bankabgleich.ts";
import { sha256Of } from "../../storage.ts";
import { unter } from "./auto-umsaetze.ts";
import { BankError } from "./bank-error.ts";
import { lockTransactions } from "./payment-booking.ts";

/*
 * Den Import einer Auszugsdatei zurücknehmen, etwa mit vertauschtem Vorzeichen oder im falschen Konto. Importierte Umsätze
 * sind unveränderlich (GoBD, BMF vom 28.11.2019, Rz. 107 ff.): Jeder bekommt am selben Tag eine Gegenzeile und ist mit ihr
 * verrechnet, wie beim Storno eines Umsatzes von Hand. Saldo und Buchhaltung sind danach wie vor dem Import, der Verlauf bleibt.
 */

const FORMAT_RUECKNAHME = "ruecknahme";
const LISTE = 50;

const i = schema.bankImports;
const t = schema.bankTransactions;

/** Auszugsdateien; ein Abruf brächte dieselben Umsätze beim nächsten Mal wieder */
const ausDatei = and(
  or(inArray(i.format, ["camt053", "camt052", "csv-zuordnung", "dkb-csv-alt", "easybank-xlsx"]), like(i.format, "%-csv")),
  sql`not exists (select 1 from import_batches b where b.bank_import_id = ${i.id})`,
);

const zahl = (bedingung: ReturnType<typeof sql>) => sql<number>`count(${t.id}) filter (where ${bedingung})::int`;

/** Was einer Rücknahme im Weg steht, je Import */
const stand = {
  umsaetze: sql<number>`count(${t.id})::int`,
  verrechnet: zahl(sql`${bankNeutralizedSql}`),
  dublette: zahl(sql`${bankDuplicateConfirmedSql}`),
  /** Die bestätigte Dublette zählt nicht mehr: Ginge das Original zurück, fehlte die Zahlung ganz */
  original: zahl(sql`exists (select 1 from bank_duplicate_reviews d where d.original_transaction_id = ${t}.id and haben_bank_duplicate(d.transaction_id))`),
  zugeordnet: zahl(sql`not ${bankNeutralizedSql} and not ${bankDuplicateConfirmedSql} and ${bankOpenAmountSql} <> ${t.amount}`),
  privat: zahl(sql`${bankPrivateMarkedSql}`),
  aufAuszug: zahl(sql`not (${bankOhneAuszugSql})`),
};

type Stand = Record<keyof typeof stand, number>;

const umsaetzeText = (n: number) => (n === 1 ? "Ein Umsatz ist" : `${n} Umsätze sind`);

/** Hält fest, welche Umsätze ein Import schon vorgefunden hat; `known` sind ihre Dubletten-Hashes (knownHashes) */
export async function merkeFunde(tx: Tx, bankAccountId: string, importId: string, known: ReadonlySet<string>): Promise<void> {
  if (known.size === 0) return;
  await tx.execute(sql`insert into openbuch_import_funde (import_id, transaction_id)
    select ${importId}::uuid, b.id from bank_transactions b
     where b.bank_account_id = ${bankAccountId}::uuid and b.dedup_hash = any(${sql.param([...known])}::text[])`);
}

interface SpaetererFund {
  importId: string;
  filename: string;
  datei: boolean;
  anzahl: number;
}

/**
 * Spätere, geltende Importe, die Umsätze dieser Importe wieder geliefert und deshalb nicht noch einmal angelegt haben. Hat eine
 * Datei aus der Zeit vor openbuch_import_funde etwas übersprungen, zählt sie, wenn ihr Zeitraum den des Imports berührt.
 */
async function spaetereFunde(q: Db | Tx, importIds: readonly string[]): Promise<SpaetererFund[]> {
  if (importIds.length === 0) return [];
  const funde = sql`(select bank_import_id, transaction_id from bank_import_transactions
    union select import_id, transaction_id from openbuch_import_funde) o`;
  const frueher = alias(i, "frueher");
  const spaeter = { filename: i.filename, datei: sql<boolean>`${ausDatei}`, createdAt: i.createdAt };
  const [belegt, moeglich] = await Promise.all([
    q
      .select({ importId: t.importId, ...spaeter, anzahl: sql<number>`count(*)::int` })
      .from(t)
      .innerJoin(funde, sql`o.transaction_id = ${t.id}`)
      .innerJoin(i, sql`${i.id} = o.bank_import_id`)
      .where(and(unter(t.importId, importIds), ne(i.id, t.importId), importGilt))
      .groupBy(t.importId, i.id),
    q
      .select({ importId: frueher.id, ...spaeter, anzahl: sql<number>`0` })
      .from(frueher)
      .innerJoin(i, and(eq(i.bankAccountId, frueher.bankAccountId), gt(i.createdAt, frueher.createdAt), gt(i.skipped, 0)))
      .where(
        and(
          unter(frueher.id, importIds),
          importGilt,
          ausDatei,
          sql`${i.periodFrom} <= ${frueher.periodTo} and ${i.periodTo} >= ${frueher.periodFrom}`,
          sql`not exists (select 1 from openbuch_import_funde f where f.import_id = ${i.id})`,
        ),
      ),
  ]);
  return [...belegt, ...moeglich].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/** Ohne die Umsätze dieses Imports fehlten sie auch dem späteren: Der hat sie nur wiedererkannt */
function fundSperre({ filename, datei, anzahl }: SpaetererFund): string {
  const auch = anzahl === 0 ? "Umsätze daraus hat vielleicht auch" : `${anzahl === 1 ? "Einen Umsatz" : `${anzahl} Umsätze`} hat auch`;
  return datei
    ? `${auch} die spätere Datei „${filename}“ geliefert. Nimm sie zuerst zurück und importiere sie danach neu.`
    : `${auch} ein späterer Abruf geliefert. Sie stimmen also, der Import bleibt.`;
}

/** Warum der Import so nicht zurückgeht; null, wenn alle Umsätze frei sind */
function sperre({ zugeordnet, verrechnet, dublette, original, privat, aufAuszug }: Stand, spaeter: SpaetererFund | undefined): string | null {
  if (original > 0) return `${umsaetzeText(original)} das Original einer bestätigten Dublette. Nimm zuerst diese Entscheidung zurück.`;
  if (dublette > 0) return `${umsaetzeText(dublette)} als Dublette bestätigt. Nimm zuerst diese Entscheidung zurück.`;
  if (zugeordnet > 0) return `${umsaetzeText(zugeordnet)} zugeordnet. Hebe zuerst die Zuordnung auf.`;
  if (verrechnet > 0) return `${umsaetzeText(verrechnet)} verrechnet. Hebe zuerst die Verrechnung auf.`;
  if (privat > 0) return `${umsaetzeText(privat)} als privat gekennzeichnet. Hebe zuerst die Kennzeichnung auf.`;
  if (aufAuszug > 0) return `${aufAuszug === 1 ? "Ein Umsatz steht" : `${aufAuszug} Umsätze stehen`} auf einem Kontoauszug. Storniere oder ändere ihn zuerst.`;
  // Zuletzt: Von mehreren späteren Dateien geht die neueste zuerst zurück
  return spaeter ? fundSperre(spaeter) : null;
}

async function ladeImporte(q: Db | Tx, bedingung: ReturnType<typeof eq>) {
  const z = importZurueckgenommen;
  return q
    .select({
      id: i.id,
      bankAccountId: i.bankAccountId,
      filename: i.filename,
      format: i.format,
      periodFrom: i.periodFrom,
      periodTo: i.periodTo,
      createdAt: i.createdAt,
      zurueckAm: z.createdAt,
      grund: z.grund,
      ...stand,
    })
    .from(i)
    .leftJoin(t, eq(t.importId, i.id))
    .leftJoin(z, eq(z.importId, i.id))
    .where(and(bedingung, ausDatei))
    .groupBy(i.id, z.importId)
    .orderBy(desc(i.createdAt))
    .limit(LISTE);
}

/** Importierte Dateien eines Kontos, die neueste zuerst, mit dem, was einer Rücknahme im Weg steht */
export async function listDateiImporte(bankAccountId: string) {
  const zeilen = await ladeImporte(db, eq(i.bankAccountId, bankAccountId));
  const funde = await spaetereFunde(
    db,
    zeilen.map((zeile) => zeile.id),
  );
  return zeilen.map(({ zurueckAm, grund, format, id, bankAccountId: konto, filename, periodFrom, periodTo, createdAt, ...stand }) => ({
    id,
    bankAccountId: konto,
    filename,
    periodFrom,
    periodTo,
    createdAt,
    umsaetze: stand.umsaetze,
    formatName: FORMAT_NAMEN[format as StatementFormat] ?? format,
    zurueckgenommen: zurueckAm && grund ? { am: zurueckAm, grund } : null,
    sperre: zurueckAm
      ? null
      : sperre(
          stand,
          funde.findLast((f) => f.importId === id),
        ),
  }));
}

export const importZuruecknehmenSchema = z.object({
  importId: z.uuid(),
  grund: z.string().trim().min(1, "Gib an, warum du den Import zurücknimmst.").max(300),
});

/** Nimmt einen Dateiimport ganz zurück oder gar nicht; ein zweites Mal ändert nichts */
export async function nimmImportZurueck(actor: string, input: z.input<typeof importZuruecknehmenSchema>): Promise<{ umsaetze: number }> {
  const { importId, grund } = importZuruecknehmenSchema.parse(input);
  return withActor(actor, async (tx) => {
    const [kopf] = await tx.select({ kontoId: i.bankAccountId }).from(i).where(eq(i.id, importId));
    if (!kopf) throw new BankError("Import nicht gefunden.");
    // Erst das Konto sperren, wie ein Import, dann die Umsätze, wie eine Zuordnung
    const [konto] = await tx
      .select({ excludedAt: schema.bankAccounts.excludedAt })
      .from(schema.bankAccounts)
      .where(eq(schema.bankAccounts.id, kopf.kontoId))
      .for("update");
    if (!konto || konto.excludedAt) throw new BankError("Das Konto ist ausgeschlossen oder nicht mehr vorhanden.");
    const ids = (await tx.select({ id: t.id }).from(t).where(eq(t.importId, importId))).map((zeile) => zeile.id);
    await lockTransactions(tx, ids);
    const [imp] = await ladeImporte(tx, eq(i.id, importId));
    if (!imp) throw new BankError("Zurücknehmen lassen sich nur Importe aus einer Auszugsdatei.");
    if (imp.zurueckAm) return { umsaetze: imp.umsaetze };
    const grundDagegen = sperre(imp, (await spaetereFunde(tx, [importId])).at(-1));
    if (grundDagegen) throw new BankError(grundDagegen);
    await schreibeGegenzeilen(tx, actor, imp, grund);
    return { umsaetze: imp.umsaetze };
  });
}

async function schreibeGegenzeilen(tx: Tx, actor: string, imp: Awaited<ReturnType<typeof ladeImporte>>[number], grund: string) {
  const [gegenImport] = await tx
    .insert(i)
    .values({
      bankAccountId: imp.bankAccountId,
      filename: `Rücknahme: ${imp.filename}`.slice(0, 200),
      sha256: sha256Of(new TextEncoder().encode(`${FORMAT_RUECKNAHME}:${imp.id}`)),
      format: FORMAT_RUECKNAHME,
      periodFrom: imp.periodFrom,
      periodTo: imp.periodTo,
      added: imp.umsaetze,
      skipped: 0,
    })
    .returning({ id: i.id });
  await tx.insert(importZurueckgenommen).values({ importId: imp.id, gegenImportId: gegenImport!.id, grund, createdBy: actor });
  const zeilen = await tx.select().from(t).where(eq(t.importId, imp.id));
  const note = `Import zurückgenommen: ${grund}`;
  await inBloecken(
    zeilen,
    async (block) => {
      const paare = block.map((original) => ({ original, id: crypto.randomUUID() }));
      await tx.insert(t).values(
        paare.map(({ original, id }) => ({
          id,
          bankAccountId: original.bankAccountId,
          importId: gegenImport!.id,
          bookingDate: original.bookingDate,
          valueDate: original.valueDate,
          amount: -original.amount,
          currency: original.currency,
          counterpartyName: original.counterpartyName,
          counterpartyIban: original.counterpartyIban,
          purpose: `Rücknahme: ${original.purpose}`.slice(0, 500),
          dedupHash: `${FORMAT_RUECKNAHME}:${original.id}`,
        })),
      );
      await tx
        .insert(schema.bankNeutralizations)
        .values(paare.map(({ original, id }) => ({ transactionId: original.id, counterTransactionId: id, note, createdBy: actor })));
      return [];
    },
    ZEILEN_JE_BLOCK,
  );
}

/**
 * Zeilen einer Datei, deren Umsatz nur noch in einem zurückgenommenen Import steht, gelten als neu. Ihr Dubletten-Hash ist
 * vergeben und bekommt einen festen Zusatz: Dieselbe Datei ein weiteres Mal findet dann den neuen Umsatz wieder.
 */
export async function ohneZurueckgenommene<R extends { dedupHash: string }>(tx: Tx, bankAccountId: string, zeilen: R[]): Promise<R[]> {
  const alte = await zurueckgenommeneHashes(tx, bankAccountId);
  if (alte.size === 0) return zeilen;
  const neuerHash = (hash: string, mal = 0): string => {
    const kandidat = mal === 0 ? hash : `neu${mal}:${hash}`;
    return alte.has(kandidat) ? neuerHash(hash, mal + 1) : kandidat;
  };
  return zeilen.map((zeile) => ({ ...zeile, dedupHash: neuerHash(zeile.dedupHash) }));
}

/** Dubletten-Hashes der Umsätze aus zurückgenommenen Importen */
export async function zurueckgenommeneHashes(tx: Tx, bankAccountId: string): Promise<Set<string>> {
  const vergeben = await tx
    .select({ hash: t.dedupHash })
    .from(t)
    .innerJoin(importZurueckgenommen, eq(importZurueckgenommen.importId, t.importId))
    .where(eq(t.bankAccountId, bankAccountId));
  return new Set(vergeben.map((v) => v.hash));
}

/** Gehört der Umsatz zu einem zurückgenommenen Import oder zu dessen Gegenzeilen? */
export async function ausZurueckgenommenem(q: Db | Tx, transactionId: string): Promise<boolean> {
  const z = importZurueckgenommen;
  const [zeile] = await q
    .select({ id: t.id })
    .from(t)
    .innerJoin(z, or(eq(z.importId, t.importId), eq(z.gegenImportId, t.importId)))
    .where(eq(t.id, transactionId));
  return Boolean(zeile);
}
