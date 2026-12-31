import { addDays, compactIban, ibanMitteilung, isValidBic, isValidIban, type Zahlungspartner, zahlungspartner } from "@haben/core";
import { blattPdf, companyFilename, girocodeSvg } from "@haben/dokumente";
import { and, desc, eq, gte, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { formatDate, groupedIban } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { ibanMeldungen, kontenOhneSumme, kontoIbans } from "../../db/openbuch/konten.ts";
import { KONTEN_OHNE_BANK } from "../../db/openbuch/konten-ohne-geld.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { ibanFrei } from "./accounts.ts";
import { BankError } from "./bank-error.ts";
import { fruehereIbans } from "./konto-ibans.ts";

/*
 * Ein Konto zieht zu einer anderen Bank um oder bekommt nach einer Bankfusion eine neue IBAN. Es bleibt dasselbe Konto mit seinem
 * Sachkonto, seinen Umsätzen und Zuordnungen; die alte IBAN bleibt gespeichert (konto-ibans.ts). Weil Umsätze am Konto hängen,
 * erkennt der Import Dubletten auch über den Wechsel hinweg, und die Verbindung zur neuen Bank löst die alte ab, sobald sie
 * dieses Konto abruft.
 */

const b = schema.bankAccounts;

const iban = z.string().transform(compactIban).refine(isValidIban, "IBAN ist ungültig (Prüfziffer oder Länge)");
export const bankwechselSchema = z.object({
  id: z.uuid(),
  iban,
  ab: z.iso.date("Datum ungültig"),
  /** Auch die Firmendaten bzw. das weitere Zahlungskonto umstellen, das die alte IBAN trägt */
  rechnungen: z.boolean(),
  bank: z.string().trim().max(100).default(""),
  bic: z
    .string()
    .trim()
    .transform((bic) => bic.toUpperCase())
    .refine((bic) => bic === "" || isValidBic(bic), "BIC hat 8 oder 11 Zeichen")
    .default(""),
});

async function kontoMitIban(tx: Tx, id: string) {
  const [konto] = await tx.select().from(b).where(eq(b.id, id)).for("update");
  if (!konto) throw new BankError("Konto nicht gefunden.");
  if (!konto.iban || KONTEN_OHNE_BANK.includes(id)) throw new BankError("Nur ein Konto mit IBAN kann zu einer anderen Bank wechseln.");
  if (konto.excludedAt || konto.closedOn) throw new BankError(`${konto.name} ist stillgelegt oder ausgeschlossen. Nimm es erst wieder auf.`);
  return { ...konto, iban: konto.iban };
}

/** Stellt Firmendaten und weiteres Zahlungskonto um, soweit sie die alte IBAN tragen; festgeschriebene Rechnungen behalten ihren Stand */
async function zahlungsangabenUmstellen(tx: Tx, alt: string, neu: { iban: string; bank: string; bic: string }) {
  const [firma] = await tx.select({ id: schema.company.id, iban: schema.company.iban }).from(schema.company);
  if (firma && compactIban(firma.iban) === alt) await tx.update(schema.company).set(neu).where(eq(schema.company.id, firma.id));
  await tx.update(schema.bankverbindungen).set(neu).where(eq(schema.bankverbindungen.iban, alt));
}

/** Gibt dem Konto ab dem Tag `ab` eine neue IBAN */
export async function bankWechseln(actor: string, input: z.input<typeof bankwechselSchema>, heute: string): Promise<void> {
  const { id, iban: neu, ab, rechnungen, bank, bic } = bankwechselSchema.parse(input);
  await withActor(actor, async (tx) => {
    const konto = await kontoMitIban(tx, id);
    if (neu === konto.iban) throw new BankError("Das ist die bisherige IBAN.");
    if (ab > heute) throw new BankError("Trag den Wechsel ein, sobald das neue Konto läuft: Der Tag liegt in der Zukunft.");
    const [letzter] = await tx.select({ bis: kontoIbans.bis }).from(kontoIbans).where(eq(kontoIbans.bankAccountId, id)).orderBy(desc(kontoIbans.bis)).limit(1);
    if (letzter && ab <= letzter.bis) throw new BankError(`Der vorige Wechsel war erst nach dem ${formatDate(letzter.bis)}.`);
    await ibanFrei(tx, neu);
    await tx.insert(kontoIbans).values({ bankAccountId: id, iban: konto.iban, bis: addDays(ab, -1) });
    await tx.update(b).set({ iban: neu }).where(eq(b.id, id));
    if (rechnungen) await zahlungsangabenUmstellen(tx, konto.iban, { iban: neu, bank, bic });
  });
}

/** Nimmt den letzten Wechsel zurück, etwa nach einem Tippfehler: Das Konto trägt wieder die vorige IBAN */
export async function bankwechselZuruecknehmen(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const konto = await kontoMitIban(tx, id);
    const [letzter] = await tx.select().from(kontoIbans).where(eq(kontoIbans.bankAccountId, id)).orderBy(desc(kontoIbans.bis)).limit(1);
    if (!letzter) throw new BankError("Dieses Konto hat keinen früheren Stand.");
    await tx.delete(kontoIbans).where(eq(kontoIbans.id, letzter.id));
    await tx.update(b).set({ iban: letzter.iban }).where(eq(b.id, id));
    // Bank und BIC der vorigen Verbindung sind nicht gespeichert; leer ist besser als falsch
    await zahlungsangabenUmstellen(tx, konto.iban, { iban: letzter.iban, bank: "", bic: "" });
    await tx.delete(ibanMeldungen).where(and(eq(ibanMeldungen.bankAccountId, id), eq(ibanMeldungen.iban, konto.iban)));
  });
}

/** Einzüge und Zahler der letzten 13 Monate: So weit reichen auch jährliche Abbuchungen */
async function partnerDesKontos(id: string, heute: string): Promise<Zahlungspartner[]> {
  const t = schema.bankTransactions;
  const [umsaetze, konten, alte] = await Promise.all([
    db
      .select({
        counterpartyName: t.counterpartyName,
        counterpartyIban: t.counterpartyIban,
        type: t.type,
        purpose: t.purpose,
        amount: t.amount,
        bookingDate: t.bookingDate,
      })
      .from(t)
      .where(and(eq(t.bankAccountId, id), gte(t.bookingDate, sql`${heute}::date - interval '13 months'`))),
    db.select({ iban: b.iban }).from(b),
    fruehereIbans(),
  ]);
  return zahlungspartner(umsaetze, new Set([...konten, ...alte].flatMap((k) => k.iban ?? [])));
}

/** E-Mail-Adresse und Kontakt, soweit IBAN oder Name genau zu einem Kontakt gehören */
async function kontakteZu(partner: readonly Zahlungspartner[]) {
  const c = schema.contacts;
  const ibans = partner.flatMap((p) => p.iban ?? []);
  const namen = partner.map((p) => p.name.toLowerCase());
  if (partner.length === 0) return () => null;
  const kontakte = await db
    .select({ id: c.id, name: c.name, email: c.email, iban: c.iban })
    .from(c)
    .where(or(ibans.length > 0 ? inArray(c.iban, ibans) : undefined, inArray(sql`lower(${c.name})`, namen)));
  return (p: Zahlungspartner) => {
    const treffer = kontakte.filter((k) => (p.iban !== null && compactIban(k.iban) === p.iban) || k.name.toLowerCase() === p.name.toLowerCase());
    return treffer.length === 1 ? { id: treffer[0]!.id, email: treffer[0]!.email } : null;
  };
}

/** Alles für die Seite „Bank wechseln“; ohne Angabe das älteste Konto mit IBAN, das in Gebrauch ist */
export async function bankwechselStand(gewaehlt: string | null, heute: string) {
  const [konto] = await db
    .select({ id: b.id, name: b.name, iban: b.iban })
    .from(b)
    .where(and(ne(b.iban, ""), notInArray(b.id, [...KONTEN_OHNE_BANK]), isNull(b.closedOn), isNull(b.excludedAt), gewaehlt ? eq(b.id, gewaehlt) : undefined))
    .orderBy(b.createdAt)
    .limit(1);
  if (!konto?.iban) return null;
  const { id } = konto;
  const [company, frueher, erledigt, partner, weitere] = await Promise.all([
    loadCompany(),
    db.select({ iban: kontoIbans.iban, bis: kontoIbans.bis }).from(kontoIbans).where(eq(kontoIbans.bankAccountId, id)).orderBy(desc(kontoIbans.bis)),
    db
      .select({ partner: ibanMeldungen.partner })
      .from(ibanMeldungen)
      .where(and(eq(ibanMeldungen.bankAccountId, id), eq(ibanMeldungen.iban, konto.iban))),
    partnerDesKontos(id, heute),
    db.$count(schema.bankverbindungen, eq(schema.bankverbindungen.iban, konto.iban)),
  ]);
  const fertig = new Set(erledigt.map((e) => e.partner));
  const kontaktZu = await kontakteZu(partner);
  const [letzter] = frueher;
  return {
    heute,
    konto: { id: konto.id, name: konto.name, iban: konto.iban },
    frueher,
    /** Die geltende IBAN steht in den Firmendaten oder an einem weiteren Zahlungskonto, also auf Rechnungen */
    aufRechnungen: compactIban(company.iban) === konto.iban || weitere > 0,
    partner: partner.map((p) => ({
      ...p,
      kontakt: kontaktZu(p),
      erledigt: fertig.has(p.schluessel),
      mitteilung: letzter ? mitteilung(p, company, konto.iban!, letzter) : null,
    })),
  };
}

function mitteilung(
  { art }: Pick<Zahlungspartner, "art">,
  company: Awaited<ReturnType<typeof loadCompany>>,
  neu: string,
  letzter: { iban: string; bis: string },
) {
  return ibanMitteilung({
    art,
    firma: company.name,
    alt: groupedIban(letzter.iban),
    neu: groupedIban(neu),
    ab: formatDate(addDays(letzter.bis, 1)),
    kontoinhaber: company.kontoinhaber || company.name,
  });
}

export const partnerErledigtSchema = z.object({ id: z.uuid(), partner: z.string().min(1).max(200), erledigt: z.boolean() });

/** Hakt einen Zahlungspartner ab, der die geltende IBAN hat, oder nimmt den Haken zurück */
export async function partnerErledigt(actor: string, { id, partner, erledigt }: z.infer<typeof partnerErledigtSchema>): Promise<void> {
  await withActor(actor, async (tx) => {
    const { iban: geltend } = await kontoMitIban(tx, id);
    const m = ibanMeldungen;
    if (erledigt) await tx.insert(m).values({ bankAccountId: id, iban: geltend, partner }).onConflictDoNothing();
    else await tx.delete(m).where(and(eq(m.bankAccountId, id), eq(m.iban, geltend), eq(m.partner, partner)));
  });
}

/** Brief zum Unterschreiben an einen Zahlungspartner */
export async function bankwechselBrief(id: string, schluessel: string, heute: string): Promise<{ pdf: Uint8Array; filename: string } | null> {
  const stand = await bankwechselStand(id, heute);
  const partner = stand?.partner.find((p) => p.schluessel === schluessel);
  if (!stand || !partner?.mitteilung) return null;
  const company = await loadCompany();
  const pdf = await blattPdf({
    titel: "Neue Bankverbindung",
    firma: { name: company.name, strasse: company.strasse, plz: company.plz, ort: company.ort },
    einleitung: `An ${partner.name}\n\n${partner.mitteilung.text}`,
    angaben: [],
    unterschrift: ["Ort, Datum", "Unterschrift"],
    stand: heute,
  });
  return { pdf, filename: companyFilename(`Neue-Bankverbindung-${partner.name}`, company.name, "pdf") };
}

/** Welche Konten im Gesamtstand zählen: gespeichert werden die anderen, ein neues Konto zählt also mit */
export async function summeSetzen(actor: string, ids: readonly string[]): Promise<void> {
  await withActor(actor, async (tx) => {
    const alle = await tx.select({ id: b.id }).from(b);
    const aus = alle.filter((k) => !ids.includes(k.id)).map((k) => ({ bankAccountId: k.id }));
    await tx.delete(kontenOhneSumme).where(ids.length > 0 ? inArray(kontenOhneSumme.bankAccountId, [...ids]) : sql`false`);
    if (aus.length > 0) await tx.insert(kontenOhneSumme).values(aus).onConflictDoNothing();
  });
}

export const einzahlungSchema = z.object({ id: z.uuid(), betrag: z.number().int().min(1).max(99_999_999_999), zweck: z.string().trim().max(140) });

/** GiroCode, mit dem du von einem anderen Konto auf dieses einzahlst */
export async function einzahlungsCode({ id, betrag, zweck }: z.infer<typeof einzahlungSchema>): Promise<{ svg: string }> {
  const [konto] = await db.select({ iban: b.iban }).from(b).where(eq(b.id, id));
  const company = await loadCompany();
  const svg = konto?.iban && girocodeSvg({ name: (company.kontoinhaber || company.name).slice(0, 70), iban: konto.iban, amount: betrag, text: zweck });
  if (!svg) throw new BankError("Aus diesen Angaben lässt sich kein GiroCode erzeugen.");
  return { svg };
}
