import { gewinnermittlungImJahr, type Kontenrahmen, ownAccountParentInfo, traegtInDerEuerVor, wirtschaftsjahrZu } from "@haben/core";
import { eq, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { accountName } from "../buchhaltung/index.ts";
import { ladeKontoUebersetzung, refreshOwnAccountNames } from "../eigene-konten/index.ts";
import { type Company, loadCompany, wirtschaftsjahrDerFirma, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { andererRahmen, eigeneKonten, uebertrageEigeneKonten } from "./eigene-konten-uebertragen.ts";
import { haltVortraegeFest, vortraegeZumWechsel } from "./openbuch/vortraege-zum-wechsel.ts";
import { settingsLocks } from "./settings-guard.ts";

/*
 * Kontenrahmen zum Jahreswechsel wechseln: Vorschau, neue Nummern der eigenen Konten und was künftig darauf bucht. Gebuchte Jahre
 * bleiben im alten Rahmen (GoBD); die Saldenliste zeigt sie auf Wunsch in den neuen Nummern. Mit Bilanz bekommt jeder Bestand vorher
 * sein neues Konto (openbuch/vortraege-zum-wechsel.ts).
 */

/** Bebuchte Konten seit dem Vorjahr mit ihrem Gegenstück; `bestand` = die Vorträge des Kontos fehlten im neuen Rahmen */
async function bebuchteKonten(company: Company, jahr: number) {
  const { kontenrahmen: von } = company;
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
    .filter((k) => k.bestand || k.zuletzt >= wirtschaftsjahrDerFirma(company, jahr - 1).von);
}

export async function kontenrahmenVorschau(today: string) {
  await refreshOwnAccountNames();
  const company = await loadCompany();
  const { kontenrahmen: von } = company;
  const sperre = (await settingsLocks(today)).kontenrahmen;
  const jahr = wirtschaftsjahrZu(today, wirtschaftsjahrEinstellung(company)).jahr;
  const { ab, zeilen: bestaende } = await vortraegeZumWechsel(db, today);
  const eigene = await eigeneKonten(von, db);
  const nummern = new Set(eigene.map((k) => k.account));
  return {
    von,
    nach: andererRahmen(von),
    sperre,
    ab: sperre ? wirtschaftsjahrDerFirma(company, jahr + 1).von : ab,
    bilanz: gewinnermittlungImJahr(company, jahr) === "bilanz",
    bestaende,
    eigene: eigene.map(({ parentCategory, ...k }) => ({ ...k, eltern: ownAccountParentInfo(parentCategory)?.label ?? parentCategory })),
    konten: (await bebuchteKonten(company, jahr)).filter((k) => !nummern.has(k.account)),
  };
}

/** Wechselt in den anderen Kontenrahmen; `von` ist der Stand, den die Vorschau gezeigt hat */
export async function wechsleKontenrahmen(
  actor: string,
  eingabe: { von: Kontenrahmen; nummern: Record<string, string>; bestaende?: Record<string, string> },
  today: string,
): Promise<void> {
  await withActor(actor, async (tx) => {
    const [firma] = await tx.select({ kontenrahmen: schema.company.kontenrahmen }).from(schema.company).where(eq(schema.company.id, 1)).for("update");
    if (firma?.kontenrahmen !== eingabe.von) throw new UserError("Der Kontenrahmen wurde inzwischen gewechselt. Lade die Seite neu.");
    const sperre = (await settingsLocks(today, tx)).kontenrahmen;
    if (sperre) throw new UserError(sperre);
    const vortraege = await vortraegeZumWechsel(tx, today);
    await tx
      .update(schema.company)
      .set({ kontenrahmen: andererRahmen(eingabe.von), updatedAt: new Date() })
      .where(eq(schema.company.id, 1));
    await uebertrageEigeneKonten(tx, actor, eingabe.von, eingabe.nummern);
    await haltVortraegeFest(tx, actor, vortraege, eingabe.bestaende);
  });
  await refreshOwnAccountNames();
}
