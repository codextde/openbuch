import {
  isPersonengesellschaft,
  aufKontoAngeboten,
  type Cents,
  type DirectSuggestion,
  directBookingsFor,
  direktElternkategorie,
  type DirektKategorie,
  inCents,
  kalenderjahr,
  istOss,
  type KategorieAngabe,
  kategorieArt,
  kategorieFehler,
  type OwnAccount,
  type Rechtsform,
  type RegelArt,
  regelPasst,
  regelRang,
  regelTexte,
  type RegelUmsatz,
  sphaerenAktiv,
  sphaerenEinnahmeFehler,
} from "@haben/core";
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { bankRegeln } from "../../db/openbuch/bankabgleich.ts";
import { ownAccountAssignmentProblem } from "../eigene-konten/index.ts";
import { kleinunternehmerHistory, lastDayOfMonth, loadCompany } from "../stammdaten/index.ts";
import { ownAccounts } from "./accounts.ts";
import { BankError } from "./bank-error.ts";
import type { LockedTransaction } from "./payment-booking.ts";
import { listTransactions } from "./transaction-list.ts";

/*
 * Eigene Regeln (packages/core/src/bank-regeln.ts): anlegen, ändern, löschen und als Vorschlag anwenden. Sie gelten nach den
 * Kontozwecken und den Regeln aus Lohn und Stammkapital, aber vor dem Gelernten; eine passende Rechnung oder ein Beleg geht
 * immer vor. Gebucht wird über denselben Weg wie „Bestätigen“, ohne Klick nur mit „automatisch buchen“ (auto-regeln.ts).
 */

const MAX_REGELN = 200;
const grenze = inCents(z.number().int().positive().max(100_000_000_00)).nullable().default(null);

const merkmaleSchema = z.object({
  richtung: z.enum(["eingang", "ausgang"]),
  gegenpartei: z.string().trim().max(500).default(""),
  zweck: z.string().trim().max(500).default(""),
  betragVon: grenze,
  betragBis: grenze,
  bankAccountId: z.uuid().nullable().default(null),
});

export const regelSchema = merkmaleSchema
  .extend({
    id: z.uuid().optional(),
    name: z.string().trim().min(1, "Gib der Regel einen Namen.").max(100),
    aktiv: z.boolean().default(true),
    art: z.enum(["kategorie", "gebuehren", "zinsertrag", "privat"]),
    kategorie: z.string().max(40).nullable().default(null),
    steuersatz: z.number().int().min(0).max(10_000).nullable().default(null),
    ownAccountId: z.uuid().nullable().default(null),
    kost1Id: z.uuid().nullable().default(null),
    kost2Id: z.uuid().nullable().default(null),
    automatisch: z.boolean().default(false),
    vorlage: z.string().max(40).nullable().default(null),
  })
  .refine((r) => regelTexte(r.gegenpartei).length > 0 || regelTexte(r.zweck).length > 0, "Gib einen Namen oder einen Text im Verwendungszweck an.")
  .refine((r) => r.betragVon === null || r.betragBis === null || r.betragVon <= r.betragBis, "Der höchste Betrag liegt unter dem niedrigsten.");

export type RegelInput = z.infer<typeof regelSchema>;

/** Privates einer GbR gehört immer einem Gesellschafter; den nennt nur, wer den Umsatz selbst zuordnet */
const artMoeglich = (art: RegelArt, rechtsform: Rechtsform) =>
  art === "kategorie" || (directBookingsFor(rechtsform).includes(art) && !(art === "privat" && isPersonengesellschaft(rechtsform)));

/** Prüft die Buchung so weit, wie es ohne Umsatz geht; Kleinunternehmer und Sperren prüft der einzelne Umsatz */
async function pruefeBuchung(tx: Tx, regel: RegelInput): Promise<void> {
  if (!artMoeglich(regel.art, (await loadCompany(tx)).rechtsform)) throw new BankError("Als Regel geht diese Buchungsart in deiner Rechtsform nicht.");
  if (regel.art !== "kategorie") {
    if ((regel.art === "zinsertrag") !== (regel.richtung === "eingang") && regel.art !== "privat")
      throw new BankError("Die Buchungsart passt nicht zur Richtung der Umsätze.");
    return;
  }
  const { kategorie, steuersatz } = regel;
  if (kategorie === null || steuersatz === null) throw new BankError("Wähle eine Kategorie.");
  if (kategorie === "steuerfrei")
    throw new BankError("Steuerfreie Erlöse brauchen je Umsatz Leistungsdatum und Befreiungsvorschrift. Das geht nicht als Regel.");
  if (istOss(kategorie)) throw new BankError("Erlöse mit der Steuer des Ziellands brauchen je Umsatz Land und Leistungsdatum. Das geht nicht als Regel.");
  if (kategorieArt(kategorie) !== (regel.richtung === "eingang" ? "einnahme" : "ausgabe"))
    throw new BankError("Die Kategorie passt nicht zur Richtung der Umsätze.");
  // Ohne Steuersatz nur als Kleinunternehmer; der Stand gilt je Monat und wird beim Anwenden geprüft
  const angabe = { kategorie: kategorie as DirektKategorie, steuersatz };
  const fehler = kategorieFehler(angabe, kategorie === "erloese" && steuersatz === 0);
  if (fehler) throw new BankError(fehler);
  const problem = await ownAccountAssignmentProblem(tx, regel.ownAccountId, direktElternkategorie(kategorie, steuersatz) ?? (kategorie as DirektKategorie));
  if (problem) throw new BankError(problem);
}

export async function speichereRegel(actor: string, regel: RegelInput): Promise<string> {
  const { id, ...rest } = regel;
  const mitKategorie = regel.art === "kategorie";
  const werte = {
    ...rest,
    kategorie: mitKategorie ? rest.kategorie : null,
    steuersatz: mitKategorie ? rest.steuersatz : null,
    ownAccountId: mitKategorie ? rest.ownAccountId : null,
    kost1Id: rest.art === "privat" ? null : rest.kost1Id,
    kost2Id: rest.art === "privat" ? null : rest.kost2Id,
    // Ab diesem Moment bucht die Regel neue Umsätze ohne Klick (auto-regeln.ts); wie der Umsatz mit der Uhr der Datenbank
    updatedAt: sql`now()`,
  };
  return withActor(actor, async (tx) => {
    await pruefeBuchung(tx, regel);
    if (id) {
      const [geaendert] = await tx.update(bankRegeln).set(werte).where(eq(bankRegeln.id, id)).returning({ id: bankRegeln.id });
      if (!geaendert) throw new BankError("Die Regel gibt es nicht mehr.");
      return geaendert.id;
    }
    if ((await tx.select({ id: bankRegeln.id }).from(bankRegeln)).length >= MAX_REGELN) throw new BankError(`Mehr als ${MAX_REGELN} Regeln gehen nicht.`);
    const [neu] = await tx.insert(bankRegeln).values(werte).returning({ id: bankRegeln.id });
    return neu!.id;
  });
}

export async function loescheRegel(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(bankRegeln).where(eq(bankRegeln.id, id)));
}

export async function listRegeln(q: Db | Tx = db) {
  const o = schema.ownAccounts;
  const k = schema.costCenters;
  const zeilen = await q
    .select({
      regel: bankRegeln,
      konto: { id: o.id, account: o.account, name: o.name, parentCategory: o.parentCategory, kontenrahmen: o.kontenrahmen, archivedAt: o.archivedAt },
      alteKostenstelle: sql<boolean>`exists (select 1 from ${k} where ${k.id} in (${bankRegeln.kost1Id}, ${bankRegeln.kost2Id}) and ${k.archivedAt} is not null)`,
    })
    .from(bankRegeln)
    .leftJoin(o, eq(o.id, bankRegeln.ownAccountId))
    .orderBy(asc(bankRegeln.name), asc(bankRegeln.createdAt));
  return zeilen.map(({ regel, konto, alteKostenstelle }) => ({ ...regel, konto, alteKostenstelle }));
}

type Regel = Awaited<ReturnType<typeof listRegeln>>[number];

export type RegelAnwendung = (umsatz: RegelUmsatz & { bookingDate: string }, konto: Pick<OwnAccount, "purpose"> | undefined) => DirectSuggestion | null;

/** Woran die Regel den Umsatz erkannt hat, für die Begründung am Vorschlag */
const begruendung = (regel: Regel) => `Regel „${regel.name}“`;

/** Die aktiven Regeln, bereit zum Anwenden; ohne Regeln kostet es eine Abfrage */
export async function eigeneRegeln(): Promise<RegelAnwendung> {
  const regeln = (await listRegeln()).filter((r) => r.aktiv).sort((a, b) => regelRang(b) - regelRang(a));
  if (regeln.length === 0) return () => null;
  const [company, kleinunternehmerAm] = await Promise.all([loadCompany(), kleinunternehmerHistory()]);
  const angabeVon = ({ kategorie, steuersatz, konto }: Regel): KategorieAngabe | null => {
    if (kategorie === null || steuersatz === null) return null;
    // Archiviert oder aus dem früheren Kontenrahmen: nicht still auf das Konto der Kategorie ausweichen
    if (konto && (konto.archivedAt !== null || konto.kontenrahmen !== company.kontenrahmen)) return null;
    const ownAccount = konto ? { id: konto.id, account: konto.account, name: konto.name, parentCategory: konto.parentCategory } : undefined;
    return { kategorie: kategorie as DirektKategorie, steuersatz, ...(ownAccount && { ownAccount }) };
  };
  return (umsatz, konto) => {
    const regel = regeln.find((r) => regelPasst(r, umsatz));
    if (!regel || !aufKontoAngeboten(regel.art, konto?.purpose ?? null) || !artMoeglich(regel.art, company.rechtsform)) return null;
    // Archivierte Kostenstelle: nicht still auf die Vorgabe des Kontos ausweichen
    if (regel.alteKostenstelle) return null;
    const { id, automatisch, kost1Id, kost2Id } = regel;
    const beschreibung = begruendung(regel);
    const vorschlag = {
      reasons: [beschreibung],
      ...((kost1Id || kost2Id) && { kosten: { ...(kost1Id && { kost1: [kost1Id] }), ...(kost2Id && { kost2: [kost2Id] }) } }),
      regel: { id, beschreibung, automatisch },
    };
    if (regel.art !== "kategorie") return { kind: regel.art, ...vorschlag };
    const kategorie = angabeVon(regel);
    if (!kategorie || sphaerenEinnahmeFehler(kategorie.kategorie, sphaerenAktiv(company))) return null;
    const monatsende = lastDayOfMonth(kalenderjahr(umsatz.bookingDate), Number(umsatz.bookingDate.slice(5, 7)));
    if (kategorieFehler(kategorie, kleinunternehmerAm(monatsende))) return null;
    return { kind: "kategorie", kategorie, ...vorschlag };
  };
}

type Gebucht = { kind: string; amount: Cents; regelId?: string | null | undefined; ownAccountId?: string | null | undefined } & {
  kategorie?: { kategorie: string; steuersatz: number; ownAccountId?: string | null | undefined };
};

/** Ob eine ganze Buchung genau dem Vorschlag dieser Regel folgt: Wie bei den Buchungsregeln (regel-herkunft.ts, #4497) lernt OpenBuch daraus nicht */
export async function stammtAusEigenerRegel(
  bank: Pick<LockedTransaction, "amount" | "open" | "bookingDate" | "counterpartyName" | "transactionPurpose" | "bankAccountId" | "purpose">,
  { kind, amount, regelId, kategorie, ownAccountId }: Gebucht,
): Promise<boolean> {
  if (!regelId || amount !== bank.amount || bank.open !== bank.amount || ownAccountId) return false;
  const umsatz = { ...bank, purpose: bank.transactionPurpose };
  const vorschlag = (await eigeneRegeln())(umsatz, bank);
  if (vorschlag?.regel?.id !== regelId || vorschlag.kind !== kind) return false;
  const ziel = vorschlag.kategorie;
  return (
    ziel?.kategorie === kategorie?.kategorie &&
    ziel?.steuersatz === kategorie?.steuersatz &&
    (ziel?.ownAccount?.id ?? null) === (kategorie?.ownAccountId ?? null)
  );
}

export const regelMerkmaleSchema = merkmaleSchema;

/** Offene Umsätze, die eine Regel mit diesen Merkmalen träfe: Zahl und die neuesten, bevor jemand sie speichert */
export async function regelTreffer(merkmale: z.infer<typeof merkmaleSchema>) {
  const konten = await ownAccounts();
  const umsaetze = await listTransactions(
    konten.map((k) => k.id),
    "offen",
    { text: "", richtung: merkmale.richtung === "eingang" ? "zugang" : "abgang" },
  );
  const treffer = umsaetze.filter((u) => regelPasst(merkmale, u));
  return {
    anzahl: treffer.length,
    neueste: treffer.slice(0, 5).map(({ id, bookingDate, amount, counterpartyName, purpose }) => ({ id, bookingDate, amount, counterpartyName, purpose })),
  };
}
