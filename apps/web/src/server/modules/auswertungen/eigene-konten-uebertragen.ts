import { eigenesKontoVorschlag, type Kontenrahmen, type OwnAccountParent, ownAccountProblem } from "@haben/core";
import { and, eq, sql } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { bankRegeln } from "../../db/openbuch/bankabgleich.ts";
import { kontenrahmenKonten } from "../../db/openbuch/kontenrahmen.ts";
import { UserError } from "../../errors.ts";

/* Eigene Konten beim Wechsel des Kontenrahmens: neue Nummern und was künftig darauf bucht (kontenrahmen-wechsel.ts, settings-guard.ts) */

export const andererRahmen = (kr: Kontenrahmen): Kontenrahmen => (kr === "SKR03" ? "SKR04" : "SKR03");

interface EigenesKonto {
  id: string;
  account: string;
  name: string;
  parentCategory: OwnAccountParent;
  /** Gegenstück aus einem früheren Wechsel */
  gegenstueck: string | null;
  vorschlag: string | null;
}

/** Eigene Konten, die im neuen Rahmen eine Nummer brauchen: alle aktiven, jede vorgeschlagene Nummer nur einmal */
export async function eigeneKonten(von: Kontenrahmen, q: Db | Tx): Promise<EigenesKonto[]> {
  const o = schema.ownAccounts;
  const [hier, dort] = von === "SKR03" ? [kontenrahmenKonten.skr03Id, kontenrahmenKonten.skr04Id] : [kontenrahmenKonten.skr04Id, kontenrahmenKonten.skr03Id];
  const alle = await q
    .select({ id: o.id, kontenrahmen: o.kontenrahmen, account: o.account, name: o.name, parentCategory: o.parentCategory, archivedAt: o.archivedAt, dort })
    .from(o)
    .leftJoin(kontenrahmenKonten, eq(hier, o.id))
    .orderBy(o.account);
  const nach = andererRahmen(von);
  const imNeuen = new Map(alle.filter((k) => k.kontenrahmen === nach).map((k) => [k.id, k.account]));
  const belegt = new Set(imNeuen.values());
  return alle
    .filter((k) => k.kontenrahmen === von && k.archivedAt === null)
    .map(({ id, account, name, parentCategory: eltern, dort: gegenstueckId }) => {
      const parentCategory = eltern as OwnAccountParent;
      const gegenstueck = gegenstueckId ? (imNeuen.get(gegenstueckId) ?? null) : null;
      const vorschlag = gegenstueck ?? eigenesKontoVorschlag(nach, { name, parentCategory }, belegt);
      if (vorschlag) belegt.add(vorschlag);
      return { id, account, name, parentCategory, gegenstueck, vorschlag };
    });
}

/** Was künftig bucht, zeigt auf das neue Konto: Regeln, Dauerbelege, wiederkehrende Einnahmen, Darlehen, Entwürfe und ungebuchte Belege. Gebuchtes behält das alte */
async function haengeUm(tx: Tx, alt: string, neu: string): Promise<void> {
  await tx.update(bankRegeln).set({ ownAccountId: neu }).where(eq(bankRegeln.ownAccountId, alt));
  await tx.update(schema.loans).set({ interestOwnAccountId: neu }).where(eq(schema.loans.interestOwnAccountId, alt));
  await tx.execute(sql`
    update recurring_documents set amounts = (
      select jsonb_agg(case when p ->> 'ownAccountId' = ${alt} then jsonb_set(p, '{ownAccountId}', to_jsonb(${neu}::text)) else p end order by nr)
        from jsonb_array_elements(amounts) with ordinality as x(p, nr))
     where amounts @> ${JSON.stringify([{ ownAccountId: alt }])}::jsonb`);
  await tx.execute(sql`
    update openbuch_dauereinnahmen set angaben = jsonb_set(angaben, '{ownAccountId}', to_jsonb(${neu}::text))
     where angaben ->> 'ownAccountId' = ${alt}`);
  await tx.execute(sql`
    update invoice_lines z set own_account_id = ${neu} from invoices i
     where z.invoice_id = i.id and i.status = 'draft' and z.own_account_id = ${alt}`);
  await tx.execute(sql`
    update document_splits z set own_account_id = ${neu} from documents d
     where z.document_id = d.id and d.status <> 'gebucht' and z.own_account_id = ${alt}`);
}

/** Legt die eigenen Konten im neuen Rahmen an; `nummern` je alter Kennung, ohne Angabe der Vorschlag */
export async function uebertrageEigeneKonten(tx: Tx, actor: string, von: Kontenrahmen, nummern: Readonly<Record<string, string>> = {}): Promise<void> {
  const nach = andererRahmen(von);
  const o = schema.ownAccounts;
  for (const konto of await eigeneKonten(von, tx)) {
    if (konto.gegenstueck) {
      const [vorhanden] = await tx
        .select({ id: o.id })
        .from(o)
        .where(and(eq(o.kontenrahmen, nach), eq(o.account, konto.gegenstueck)));
      await haengeUm(tx, konto.id, vorhanden!.id);
      continue;
    }
    const account = nummern[konto.id] ?? konto.vorschlag;
    if (!account) throw new UserError(`Für das eigene Konto ${konto.account} ${konto.name} fehlt eine Nummer im ${nach}.`);
    const problem = ownAccountProblem({ kontenrahmen: nach, account, name: konto.name, parentCategory: konto.parentCategory });
    if (problem) throw new UserError(`${konto.account} ${konto.name}: ${problem}`);
    const [vergeben] = await tx
      .select({ id: o.id })
      .from(o)
      .where(and(eq(o.kontenrahmen, nach), eq(o.account, account)));
    if (vergeben) throw new UserError(`Die Nummer ${account} ist doppelt vergeben. Nimm für ${konto.account} ${konto.name} eine andere.`);
    const [neu] = await tx
      .insert(o)
      .values({ kontenrahmen: nach, account, name: konto.name, parentCategory: konto.parentCategory, createdBy: actor })
      .returning({ id: o.id });
    await tx.insert(kontenrahmenKonten).values(von === "SKR03" ? { skr03Id: konto.id, skr04Id: neu!.id } : { skr03Id: neu!.id, skr04Id: konto.id });
    await haengeUm(tx, konto.id, neu!.id);
  }
}
