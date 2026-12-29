import { kalenderjahr, kalenderjahrZeitraum, type Kontenrahmen, ownAccountParentInfo, traegtInDerEuerVor } from "@haben/core";
import { eq, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { accountName } from "../buchhaltung/index.ts";
import { ladeKontoUebersetzung, refreshOwnAccountNames } from "../eigene-konten/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { andererRahmen, eigeneKonten, uebertrageEigeneKonten } from "./eigene-konten-uebertragen.ts";
import { settingsLocks } from "./settings-guard.ts";

/*
 * Kontenrahmen zum Jahreswechsel wechseln: Vorschau, neue Nummern der eigenen Konten und was künftig darauf bucht. Gebuchte Jahre
 * bleiben im alten Rahmen (GoBD); die Saldenliste zeigt sie auf Wunsch in den neuen Nummern.
 */

/** Bebuchte Konten seit dem Vorjahr mit ihrem Gegenstück; `bestand` = die Vorträge des Kontos fehlten im neuen Rahmen */
async function bebuchteKonten(von: Kontenrahmen, jahr: number) {
  const [e, l] = [schema.journalEntries, schema.journalLines];
  const rows = await db
    .select({ account: l.account, saldo: sql<string>`sum(${l.debit} - ${l.credit})`, zuletzt: sql<string>`max(${e.date})::text` })
    .from(l)
    .innerJoin(e, eq(l.entryId, e.id))
    .where(eq(e.kontenrahmen, von))
    .groupBy(l.account)
    .orderBy(l.account);
  const nach = andererRahmen(von);
  const uebersetze = await ladeKontoUebersetzung(von, nach);
  return rows
    .map(({ account, saldo, zuletzt }) => {
      const neu = uebersetze(account);
      return {
        account,
        name: accountName(von, account),
        neu,
        neuName: neu && accountName(nach, neu),
        bestand: neu === null && Number(saldo) !== 0 && traegtInDerEuerVor(von, account),
        zuletzt,
      };
    })
    .filter((k) => k.bestand || k.zuletzt >= kalenderjahrZeitraum(jahr - 1).von);
}

export async function kontenrahmenVorschau(today: string) {
  await refreshOwnAccountNames();
  const { kontenrahmen: von } = await loadCompany();
  const sperre = (await settingsLocks(today)).kontenrahmen;
  const jahr = kalenderjahr(today);
  const eigene = await eigeneKonten(von, db);
  const nummern = new Set(eigene.map((k) => k.account));
  return {
    von,
    nach: andererRahmen(von),
    sperre,
    ab: sperre ? jahr + 1 : jahr,
    eigene: eigene.map(({ parentCategory, ...k }) => ({ ...k, eltern: ownAccountParentInfo(parentCategory)?.label ?? parentCategory })),
    konten: (await bebuchteKonten(von, jahr)).filter((k) => !nummern.has(k.account)),
  };
}

/** Wechselt in den anderen Kontenrahmen; `von` ist der Stand, den die Vorschau gezeigt hat */
export async function wechsleKontenrahmen(actor: string, eingabe: { von: Kontenrahmen; nummern: Record<string, string> }, today: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [firma] = await tx.select({ kontenrahmen: schema.company.kontenrahmen }).from(schema.company).where(eq(schema.company.id, 1)).for("update");
    if (firma?.kontenrahmen !== eingabe.von) throw new UserError("Der Kontenrahmen wurde inzwischen gewechselt. Lade die Seite neu.");
    const sperre = (await settingsLocks(today, tx)).kontenrahmen;
    if (sperre) throw new UserError(sperre);
    await tx
      .update(schema.company)
      .set({ kontenrahmen: andererRahmen(eingabe.von), updatedAt: new Date() })
      .where(eq(schema.company.id, 1));
    await uebertrageEigeneKonten(tx, actor, eingabe.von, eingabe.nummern);
  });
  await refreshOwnAccountNames();
}
