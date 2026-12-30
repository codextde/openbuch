import {
  ACCOUNTS,
  type Cents,
  ERGEBNISVORTRAG,
  formatEuro,
  GESELLSCHAFTERKONTEN,
  type GesellschafterRolle,
  inCents,
  kapitalZuordnung,
  type PostingLine,
  vortragskonto,
  wirtschaftsjahrZu,
} from "@haben/core";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { UserError } from "../../../errors.ts";
import { ledgerRange, post, saldenliste, uebernahmen } from "../../buchhaltung/index.ts";
import { type Company, gbrPartnerNumberSchema, wirtschaftsjahrDerFirma, wirtschaftsjahrEinstellung } from "../../stammdaten/index.ts";
import { bilanzierendeGesellschaft, kapitalkonten, kapitalzeilen } from "./kapital.ts";

/* Buchungen auf den Kapitalkonten der Gesellschafter; je Gesellschafter eine Buchung, weil die Beteiligtennummer an ihr steht */

export const KAPITALSTELLEN = ["fest", "variabel", "verlust", "darlehen", "ausstehend"] as const;
export type Kapitalstelle = (typeof KAPITALSTELLEN)[number];

const betrag = inCents(z.number().int().min(1, "Der Betrag muss größer als null sein.").max(100_000_000_000));
const datum = z.iso.date("Das Datum ist ungültig.");

const zeile = (account: string, soll: Cents): PostingLine => ({ account, debit: Math.max(soll, 0), credit: Math.max(-soll, 0), taxCode: null });

async function buchbar(tx: Tx, date: string, today: string): Promise<{ company: Company; year: number }> {
  if (date > today) throw new UserError("Das Datum liegt in der Zukunft.", { felder: ["date"] });
  const [firma] = await tx.select({ beginn: schema.company.wirtschaftsjahrBeginn }).from(schema.company);
  const year = wirtschaftsjahrZu(date, { beginnMonat: firma?.beginn ?? 1 }).jahr;
  return { company: await bilanzierendeGesellschaft(tx, year), year };
}

async function gesellschafter(tx: Tx, company: Company, year: number, number: number) {
  const row = (await kapitalkonten(year, tx)).rows.find((r) => r.gesellschafter.number === number);
  if (!row) throw new UserError("Gesellschafter nicht gefunden.", { felder: ["partnerNumber"] });
  return { row, konten: GESELLSCHAFTERKONTEN[company.kontenrahmen][row.gesellschafter.role] };
}

export const einlageBuchenSchema = z.object({ partnerNumber: gbrPartnerNumberSchema, date: datum });

/**
 * Vereinbarte Einlage als festes Kapital, solange sie nicht gezahlt ist als ausstehende Einlage (§ 272 Abs. 1 Satz 2 HGB
 * entsprechend). Gebucht wird, was am festen Kapital zur Vereinbarung an diesem Tag noch fehlt.
 */
export async function einlageBuchen(actor: string, input: z.input<typeof einlageBuchenSchema>, today: string): Promise<string> {
  const { partnerNumber, date } = einlageBuchenSchema.parse(input);
  return withActor(actor, async (tx) => {
    const { company, year } = await buchbar(tx, date, today);
    const { row, konten } = await gesellschafter(tx, company, year, partnerNumber);
    const vereinbart = row.gesellschafter.einlagen.filter((e) => e.validFrom <= date).at(-1)?.agreed ?? 0;
    const fehlt = vereinbart - (row.konten.fest?.ende ?? 0);
    if (fehlt === 0) throw new UserError("Die vereinbarte Einlage ist schon gebucht.");
    if (fehlt < 0)
      throw new UserError(
        `Gebucht sind ${formatEuro(-fehlt)} mehr als vereinbart. Eine Herabsetzung buchst du als Umbuchung vom festen Kapital auf das Konto, von dem der Betrag ausgezahlt wird.`,
      );
    return post(tx, company, {
      date,
      description: `Vereinbarte Einlage ${row.gesellschafter.name}`,
      sourceType: "manuell",
      sourceId: crypto.randomUUID(),
      gbrPartnerNumber: partnerNumber,
      lines: [zeile(konten.ausstehend, fehlt), zeile(konten.fest, -fehlt)],
    });
  });
}

export const kapitalUmbuchenSchema = z
  .object({
    partnerNumber: gbrPartnerNumberSchema,
    date: datum,
    von: z.enum(KAPITALSTELLEN),
    nach: z.enum(KAPITALSTELLEN),
    amount: betrag,
    text: z.string().trim().max(200).default(""),
  })
  .refine((u) => u.von !== u.nach, { message: "Wähle zwei verschiedene Konten.", path: ["nach"] });

/** Umbuchung zwischen zwei Konten desselben Gesellschafters, etwa eine eingezahlte Einlage vom Verrechnungskonto auf die ausstehende Einlage */
export async function kapitalUmbuchen(actor: string, input: z.input<typeof kapitalUmbuchenSchema>, today: string): Promise<string> {
  const { partnerNumber, date, von, nach, amount, text } = kapitalUmbuchenSchema.parse(input);
  return withActor(actor, async (tx) => {
    const { company, year } = await buchbar(tx, date, today);
    const { row, konten } = await gesellschafter(tx, company, year, partnerNumber);
    return post(tx, company, {
      date,
      description: text || `Umbuchung Kapital ${row.gesellschafter.name}`,
      sourceType: "manuell",
      sourceId: crypto.randomUUID(),
      gbrPartnerNumber: partnerNumber,
      lines: [zeile(konten[von], amount), zeile(konten[nach], -amount)],
    });
  });
}

/**
 * Kapital zum Beginn des Jahres, das keinem Gesellschafter gehört: aus einer Eröffnung für alle zusammen, einer übernommenen
 * Buchhaltung oder Vorjahren ohne Verteilung. Betrag je Konto als Guthaben positiv.
 */
export async function offenesAnfangskapital(year: number, q: Db | Tx = db): Promise<{ account: string; betrag: Cents }[]> {
  const company = await bilanzierendeGesellschaft(q, year);
  const kr = company.kontenrahmen;
  const einstellung = wirtschaftsjahrEinstellung(company);
  const salden = await saldenliste(ledgerRange(einstellung, year), { aufgeloest: true }, q);
  const vortraege = Object.values(ERGEBNISVORTRAG[kr]);
  const offen = new Map<string, Cents>();
  const anfang = [
    ...salden.filter((s) => s.kontenrahmen === kr).map((s) => ({ account: s.account, saldo: s.eroeffnung })),
    ...(await uebernahmen(einstellung, year, kr, q)),
  ];
  for (const { account, saldo } of anfang)
    if (kapitalZuordnung(kr, account) !== null || vortraege.includes(account)) offen.set(account, (offen.get(account) ?? 0) - saldo);
  for (const { partner, zeile: z } of await kapitalzeilen(q, company, wirtschaftsjahrDerFirma(company, year))) {
    if (partner === null || !z.anfang) continue;
    const account = z.entry === "vortrag" ? vortragskonto(kr, z.account) : z.account;
    if (kapitalZuordnung(kr, account)) offen.set(account, (offen.get(account) ?? 0) + z.saldo);
  }
  return [...offen].filter(([, b]) => b !== 0).map(([account, b]) => ({ account, betrag: b }));
}

export const kapitalVerteilenSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  zeilen: z
    .array(
      z.object({
        partnerNumber: gbrPartnerNumberSchema,
        stelle: z.enum(KAPITALSTELLEN),
        /** Guthaben positiv */
        amount: inCents(z.number().int().min(-100_000_000_000).max(100_000_000_000)),
      }),
    )
    .min(1, "Trag mindestens einen Betrag ein.")
    .max(500),
});

/** Verteilt das offene Anfangskapital auf die Gesellschafter: ohne Person gegen 9000 aus, je Gesellschafter gegen 9000 wieder ein */
export async function kapitalVerteilen(actor: string, input: z.input<typeof kapitalVerteilenSchema>): Promise<void> {
  const { year, zeilen } = kapitalVerteilenSchema.parse(input);
  await withActor(actor, async (tx) => {
    // Vor dem Lesen, damit keine zweite Verteilung oder Buchung dazwischenkommt
    await tx.execute(sql`select haben_lock_audit_chain()`);
    const company = await bilanzierendeGesellschaft(tx, year);
    const offen = await offenesAnfangskapital(year, tx);
    if (offen.length === 0) throw new UserError("Das Anfangskapital ist schon ganz auf die Gesellschafter verteilt.");
    const summe = offen.reduce((s, o) => s + o.betrag, 0);
    const verteilt = zeilen.reduce((s, z) => s + z.amount, 0);
    if (summe !== verteilt)
      throw new UserError(
        `Verteilt sind ${formatEuro(verteilt)}, zu verteilen sind ${formatEuro(summe)}. Der Unterschied beträgt ${formatEuro(summe - verteilt)}.`,
      );
    const { rows, jahr } = await kapitalkonten(year, tx);
    const vortrag = ACCOUNTS[company.kontenrahmen].saldenvortrag;
    const herkunft = await eroeffnungAm(tx, jahr.von);
    const buche = (text: string, partner: number | null, lines: PostingLine[]) =>
      post(tx, company, {
        date: jahr.von,
        description: text,
        sourceType: herkunft,
        sourceId: crypto.randomUUID(),
        gbrPartnerNumber: partner,
        lines: lines.filter((l) => l.debit !== 0 || l.credit !== 0),
      });
    await buche("Anfangskapital zur Verteilung auf die Gesellschafter", null, [...offen.map((o) => zeile(o.account, o.betrag)), zeile(vortrag, -summe)]);
    for (const nummer of new Set(zeilen.map((z) => z.partnerNumber))) {
      const row = rows.find((r) => r.gesellschafter.number === nummer);
      if (!row) throw new UserError("Gesellschafter nicht gefunden.");
      const konten = GESELLSCHAFTERKONTEN[company.kontenrahmen][row.gesellschafter.role satisfies GesellschafterRolle];
      const eigene = zeilen.filter((z) => z.partnerNumber === nummer && z.amount !== 0);
      if (eigene.length === 0) continue;
      const gesamt = eigene.reduce((s, z) => s + z.amount, 0);
      await buche(`Anfangskapital ${row.gesellschafter.name}`, nummer, [...eigene.map((z) => zeile(konten[z.stelle], -z.amount)), zeile(vortrag, gesamt)]);
    }
  });
}

/** Als Teil der Eröffnung, wenn die Bücher an dem Tag mit einer beginnen; sonst als Umbuchung, eine Eröffnung sperrte alles davor */
async function eroeffnungAm(tx: Tx, tag: string): Promise<"eroeffnung" | "manuell"> {
  const e = schema.journalEntries;
  const [row] = await tx
    .select({ id: e.id })
    .from(e)
    .where(sql`${eq(e.date, tag)} and ${eq(e.sourceType, "eroeffnung")} and ${e.reversesId} is null
      and not exists (select 1 from journal_entries s where s.reverses_id = ${e.id})`)
    .limit(1);
  return row ? "eroeffnung" : "manuell";
}
