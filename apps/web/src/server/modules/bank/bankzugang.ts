import { bankfehlerCodes, bankfehlerHilfe, type BankfehlerHilfe, fehlendeAuszugsmonate } from "@haben/core";
import type { FintsAuftragsart } from "@haben/import";
import { eq, inArray, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { auszugabrufe, fintsZugaenge } from "../../db/openbuch/bankzugang.ts";
import { today } from "../../today.ts";
import { fehlerSchonGesehen } from "../abrufprotokoll/index.ts";
import { BankError } from "./bank-error.ts";
import { kontostaendeLesen, type StandBeiDerBank } from "./kontostaende.ts";
import { auftragsartenJeKonto } from "./zahlungszugang.ts";

/* Karte „Stand und Zugang“ unter Einstellungen › Bank: was die Bank neben den Umsätzen nennt, PIN, eigener Zugang und Fehlerhilfe */

export interface ZugangKonto {
  id: string;
  name: string;
  stand: StandBeiDerBank | null;
  /** null, solange die Bank keine elektronischen Kontoauszüge anbietet */
  auszuege: { aktiv: boolean; meldung: string } | null;
  /** Monate ohne Auszug, YYYY-MM; nur bei eingeschaltetem Abruf */
  fehlendeMonate: string[];
  /** Zahlungsaufträge, die die Bank über FinTS annimmt; null ohne FinTS-Verbindung */
  arten: FintsAuftragsart[] | null;
}

export interface ZugangFehler {
  verbindung: string;
  meldung: string;
  hilfe: BankfehlerHilfe;
  schonGesehen: { fehlerAm: Date; wiederAm: Date } | null;
}

/** Monate ohne Kontoauszug je Konto; stornierte Auszüge zählen nicht */
export async function auszugsmonateOhne(bankAccountIds: string[], heute = today()): Promise<Map<string, string[]>> {
  if (bankAccountIds.length === 0) return new Map();
  const s = schema.bankStatements;
  const c = schema.bankStatementCancellations;
  const rows = await db
    .select({ konto: s.bankAccountId, periodFrom: s.periodFrom, periodTo: s.periodTo })
    .from(s)
    .where(sql`${inArray(s.bankAccountId, bankAccountIds)} and not exists (select 1 from ${c} where ${c.statementId} = ${s.id})`);
  return new Map(
    bankAccountIds.map((id) => [
      id,
      fehlendeAuszugsmonate(
        rows.filter((r) => r.konto === id),
        heute,
      ),
    ]),
  );
}

async function fehlerMitHilfe(verbindungen: { id: string; name: string; lastError: string | null }[]): Promise<ZugangFehler[]> {
  const result: ZugangFehler[] = [];
  for (const { id, name, lastError } of verbindungen) {
    const hilfe = lastError ? bankfehlerHilfe(lastError) : null;
    if (!lastError || !hilfe) continue;
    const code = bankfehlerCodes(lastError)[0];
    const kennzeichen = code ? `(${code})` : /\b[A-Z]{3,}(?:_[A-Z]+)+\b/.exec(lastError)?.[0];
    result.push({ verbindung: name, meldung: lastError, hilfe, schonGesehen: kennzeichen ? await fehlerSchonGesehen(id, kennzeichen) : null });
  }
  return result;
}

export async function bankzugangLaden(userId: string) {
  const f = schema.fintsConnections;
  const fints = await db
    .select({ id: f.id, name: f.bankName, accounts: f.accounts, pinStored: f.pinStored, lastError: f.lastError })
    .from(f)
    .orderBy(f.createdAt);
  const b = schema.bankConnections;
  const eb = await db
    .select({ id: b.id, name: b.aspspName, accounts: b.accounts, lastError: b.lastError })
    .from(b)
    .where(inArray(b.status, ["aktiv", "abgelaufen", "fehler"]));
  const ids = [...new Set([...fints, ...eb].flatMap((v) => v.accounts.map((a) => a.bankAccountId)))];
  const konten =
    ids.length === 0
      ? []
      : await db
          .select({ id: schema.bankAccounts.id, name: schema.bankAccounts.name })
          .from(schema.bankAccounts)
          .where(sql`${inArray(schema.bankAccounts.id, ids)} and ${schema.bankAccounts.excludedAt} is null and ${schema.bankAccounts.closedOn} is null`)
          .orderBy(schema.bankAccounts.name);
  const staende = new Map((await kontostaendeLesen()).map((k) => [k.bankAccountId, k]));
  const abrufe = new Map((await db.select().from(auszugabrufe)).map((a) => [a.bankAccountId, a]));
  const ohne = await auszugsmonateOhne(ids.filter((id) => abrufe.get(id)?.aktiv));
  const eigene = new Map((await db.select().from(fintsZugaenge).where(eq(fintsZugaenge.userId, userId))).map((z) => [z.connectionId, z.login]));
  const arten = await auftragsartenJeKonto();
  return {
    konten: konten.map((k): ZugangKonto => {
      const abruf = abrufe.get(k.id);
      return {
        ...k,
        stand: staende.get(k.id) ?? null,
        auszuege: abruf ? { aktiv: abruf.aktiv, meldung: abruf.meldung } : null,
        fehlendeMonate: ohne.get(k.id) ?? [],
        arten: arten.get(k.id) ?? null,
      };
    }),
    fints: fints.map((v) => ({ id: v.id, name: v.name, pinGespeichert: v.pinStored, eigenerLogin: eigene.get(v.id) ?? null })),
    fehler: await fehlerMitHilfe([...fints, ...eb]),
  };
}

export type Bankzugang = Awaited<ReturnType<typeof bankzugangLaden>>;

/** Schaltet den monatlichen Abruf der Kontoauszüge ein oder aus; der nächste Abruf versucht es gleich */
export async function auszugabrufSetzen(actor: string, { bankAccountId, aktiv }: { bankAccountId: string; aktiv: boolean }): Promise<void> {
  const geaendert = await withActor(actor, (tx) =>
    tx
      .update(auszugabrufe)
      .set({ aktiv, versuchAm: null, meldung: "" })
      .where(eq(auszugabrufe.bankAccountId, bankAccountId))
      .returning({ id: auszugabrufe.id }),
  );
  if (geaendert.length === 0) throw new BankError("Die Bank bietet für dieses Konto keine elektronischen Kontoauszüge an.");
}
