import { FORMAT_NAMEN } from "@haben/import/format-namen";
import type { StatementFormat } from "@haben/import";
import { and, desc, eq, inArray, like, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { bankNeutralizedSql, bankOhneAuszugSql, bankOpenAmountSql, bankPrivateMarkedSql } from "../../db/bank-open.ts";
import { inBloecken, ZEILEN_JE_BLOCK } from "../../db/in-bloecken.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { importZurueckgenommen } from "../../db/openbuch/bankabgleich.ts";
import { sha256Of } from "../../storage.ts";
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
  or(inArray(i.format, ["camt053", "csv-zuordnung", "dkb-csv-alt", "easybank-xlsx"]), like(i.format, "%-csv")),
  sql`not exists (select 1 from import_batches b where b.bank_import_id = ${i.id})`,
);

const zahl = (bedingung: ReturnType<typeof sql>) => sql<number>`count(${t.id}) filter (where ${bedingung})::int`;

/** Was einer Rücknahme im Weg steht, je Import */
const stand = {
  umsaetze: sql<number>`count(${t.id})::int`,
  verrechnet: zahl(sql`${bankNeutralizedSql}`),
  zugeordnet: zahl(sql`not ${bankNeutralizedSql} and ${bankOpenAmountSql} <> ${t.amount}`),
  privat: zahl(sql`${bankPrivateMarkedSql}`),
  aufAuszug: zahl(sql`not (${bankOhneAuszugSql})`),
};

type Stand = Record<keyof typeof stand, number>;

const umsaetzeText = (n: number) => (n === 1 ? "Ein Umsatz ist" : `${n} Umsätze sind`);

/** Warum der Import so nicht zurückgeht; null, wenn alle Umsätze frei sind */
function sperre({ umsaetze, zugeordnet, verrechnet, privat, aufAuszug }: Stand): string | null {
  if (umsaetze === 0) return "Der Import hat keine Umsätze angelegt.";
  if (zugeordnet > 0) return `${umsaetzeText(zugeordnet)} zugeordnet. Hebe zuerst die Zuordnung auf.`;
  if (verrechnet > 0) return `${umsaetzeText(verrechnet)} verrechnet. Hebe zuerst die Verrechnung auf.`;
  if (privat > 0) return `${umsaetzeText(privat)} als privat gekennzeichnet. Hebe zuerst die Kennzeichnung auf.`;
  if (aufAuszug > 0) return `${aufAuszug === 1 ? "Ein Umsatz steht" : `${aufAuszug} Umsätze stehen`} auf einem Kontoauszug. Storniere oder ändere ihn zuerst.`;
  return null;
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
  return zeilen.map(({ zugeordnet, verrechnet, privat, aufAuszug, zurueckAm, grund, format, ...rest }) => ({
    ...rest,
    formatName: FORMAT_NAMEN[format as StatementFormat] ?? format,
    zurueckgenommen: zurueckAm && grund ? { am: zurueckAm, grund } : null,
    sperre: zurueckAm ? null : sperre({ umsaetze: rest.umsaetze, zugeordnet, verrechnet, privat, aufAuszug }),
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
    const grundDagegen = sperre(imp);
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
  const vergeben = await tx
    .select({ hash: t.dedupHash })
    .from(t)
    .innerJoin(importZurueckgenommen, eq(importZurueckgenommen.importId, t.importId))
    .where(eq(t.bankAccountId, bankAccountId));
  if (vergeben.length === 0) return zeilen;
  const alte = new Set(vergeben.map((v) => v.hash));
  const neuerHash = (hash: string, mal = 0): string => {
    const kandidat = mal === 0 ? hash : `neu${mal}:${hash}`;
    return alte.has(kandidat) ? neuerHash(hash, mal + 1) : kandidat;
  };
  return zeilen.map((zeile) => ({ ...zeile, dedupHash: neuerHash(zeile.dedupHash) }));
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
