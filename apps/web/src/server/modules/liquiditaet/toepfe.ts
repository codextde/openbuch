import { type Cents, fuelleToepfe, inBasisPoints, inCents, MAX_TOEPFE, type Topf, TOPF_ARTEN, type TopfRegel } from "@haben/core";
import { girocodeSvg } from "@haben/dokumente";
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { UserError } from "../../errors.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { toepfe, topfBewegungen, topfRegeln } from "../../db/openbuch/toepfe.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { kontostaende } from "./konten.ts";
import { TOPF_EINNAHMEN, topfEingaenge } from "./toepfe-eingaenge.ts";

/* Töpfe (GK-012, GK-013): Regeln und Bewegungen speichern, Stände und frei verfügbares Geld rechnen. Gebucht wird nichts. */

export class TopfError extends UserError {}

const euro = inCents(z.number().int().min(1).max(100_000_000_00));

export const topfSchema = z
  .object({
    id: z.uuid().nullable(),
    name: z.string().trim().min(1, "Gib dem Topf einen Namen.").max(60),
    ziel: euro.nullable(),
    kontoId: z.uuid().nullable(),
    /** Nur beim Anlegen: auch Eingänge seit diesem Tag verteilen */
    ab: z.iso.date().nullable(),
    art: z.enum(TOPF_ARTEN),
    satz: inBasisPoints(z.number().int().min(1).max(10_000)).nullable(),
    betrag: euro.nullable(),
    konten: z.array(z.uuid()).max(50),
    kontakte: z.array(z.uuid()).max(200),
    arten: z.array(z.string().max(60)).max(40),
    aktiv: z.boolean(),
  })
  .refine((t) => (t.art === "prozent" || t.art === "netto" ? t.satz !== null : true), { message: "Gib den Prozentsatz an.", path: ["satz"] })
  .refine((t) => (t.art === "betrag" ? t.betrag !== null : true), { message: "Gib den Betrag an.", path: ["betrag"] });
export type TopfEingabe = z.infer<typeof topfSchema>;

export const topfBewegungSchema = z.object({
  topfId: z.uuid(),
  /** Hinein (+) oder heraus (−) */
  betrag: inCents(z.number().int().min(-100_000_000_00).max(100_000_000_00)).refine((b) => b !== 0, "Gib einen Betrag an."),
  notiz: z.string().trim().max(200),
});

type Zeile = typeof toepfe.$inferSelect;
type Stand = Topf & Pick<Zeile, "name" | "kontoId"> & { regel: TopfRegel; bewegungsListe: { id: string; datum: string; betrag: Cents; notiz: string }[] };

async function ladeToepfe(q: Tx | typeof db = db): Promise<Stand[]> {
  const [zeilen, regeln, bewegungen] = [
    await q.select().from(toepfe).orderBy(asc(toepfe.position), asc(toepfe.createdAt), asc(toepfe.id)),
    await q.select().from(topfRegeln).orderBy(asc(topfRegeln.ab), asc(topfRegeln.lfd)),
    await q.select().from(topfBewegungen).orderBy(asc(topfBewegungen.datum), asc(topfBewegungen.createdAt)),
  ];
  return zeilen.flatMap(({ id, name, kontoId }) => {
    const eigene = regeln.filter((r) => r.topfId === id);
    const regel = eigene.at(-1);
    const bewegungsListe = bewegungen.filter((b) => b.topfId === id).map(({ id: b, datum, betrag, notiz }) => ({ id: b, datum, betrag, notiz }));
    return regel ? [{ id, name, kontoId, regeln: eigene, regel, bewegungen: bewegungsListe, bewegungsListe }] : [];
  });
}

async function staende(liste: readonly Stand[], q: Tx | typeof db = db) {
  const ab = liste
    .flatMap((t) => t.regeln.map((r) => r.ab))
    .sort()
    .at(0);
  return fuelleToepfe(liste, ab ? await topfEingaenge(ab, q) : []);
}

interface FreiesGeld {
  inToepfen: Cents;
  bestand: Cents | null;
  frei: Cents | null;
  /** Namen der Konten, deren Stand OpenBuch nicht kennt; mit ihnen bleiben `bestand` und `frei` offen */
  ohneStand: string[];
}

/** Kurz für die Übersicht: Summe der Töpfe und was auf den Geschäftskonten frei bleibt; null ohne Töpfe */
export async function freiesGeld(heute: string): Promise<FreiesGeld | null> {
  const liste = await ladeToepfe();
  if (liste.length === 0) return null;
  const { stand } = await staende(liste);
  return rechneFrei(await kontostaende(heute), stand);
}

function rechneFrei({ konten, bestandIds }: Awaited<ReturnType<typeof kontostaende>>, stand: ReadonlyMap<string, Cents>): FreiesGeld {
  // Steuer- und Rücklagekonten sind schon beiseitegelegt; eine Kreditkarte steht mit ihrer Schuld darin
  const zaehlt = konten.filter((k) => k.zweck !== "steuer" && k.zweck !== "ruecklage");
  const inToepfen = [...stand.values()].reduce((s, b) => s + b, 0);
  // Fehlt ein Stand, wäre die Summe der übrigen falsch: zu klein ohne ein Girokonto, zu groß ohne die Schuld einer Kreditkarte
  const ohneStand = zaehlt.filter((k) => !bestandIds.includes(k.id)).map((k) => k.name);
  const bestand = zaehlt.length === 0 || ohneStand.length > 0 ? null : zaehlt.reduce((s, k) => s + k.stand!, 0);
  return { inToepfen, bestand, frei: bestand === null ? null : bestand - inToepfen, ohneStand };
}

/** Alles für die Seite „Töpfe“, je Topf seine letzten Zugänge und Bewegungen */
export async function topfBericht(heute: string) {
  const liste = await ladeToepfe();
  const { stand, anteile } = await staende(liste);
  const konten = await kontostaende(heute);
  const b = schema.bankAccounts;
  const eigeneKonten = await db.select({ id: b.id, name: b.name, purpose: b.purpose, iban: b.iban }).from(b).orderBy(asc(b.name));
  const namen = await umsatzNamen(liste.flatMap((t) => anteile.filter((a) => a.topfId === t.id).slice(-ZULETZT)));
  return {
    ...rechneFrei(konten, stand),
    toepfe: liste.map(({ id, name, kontoId, regel, bewegungsListe }) => ({
      ...{ id, name, ziel: regel.ziel, kontoId, regel: { ...regel }, stand: stand.get(id)! },
      verlauf: [
        ...anteile
          .filter((a) => a.topfId === id)
          .slice(-ZULETZT)
          .map((a) => ({ key: a.umsatzId, datum: a.datum, betrag: a.betrag, text: namen.get(a.umsatzId) ?? "", bewegungId: null as string | null })),
        ...bewegungsListe.slice(-ZULETZT).map((w) => ({ key: w.id, datum: w.datum, betrag: w.betrag, text: w.notiz, bewegungId: w.id })),
      ]
        .sort((x, y) => y.datum.localeCompare(x.datum))
        .slice(0, ZULETZT),
    })),
    konten: eigeneKonten.map((k) => ({ id: k.id, name: k.name, zweck: k.purpose, mitIban: k.iban !== null })),
    kontakte: await kunden(),
    arten: TOPF_EINNAHMEN,
  };
}
export type TopfBericht = Awaited<ReturnType<typeof topfBericht>>;

const ZULETZT = 5;

/** Kontakte mit Rechnungen: Nur an ihnen erkennt eine Regel den Zahler */
async function kunden() {
  const c = schema.contacts;
  return db
    .select({ id: c.id, name: c.name })
    .from(c)
    .where(sql`exists (select 1 from invoices i where i.contact_id = ${c.id})`)
    .orderBy(asc(c.name), asc(c.id));
}

async function umsatzNamen(anteile: readonly { umsatzId: string }[]): Promise<Map<string, string>> {
  const ids = [...new Set(anteile.map((a) => a.umsatzId))];
  if (ids.length === 0) return new Map();
  const rows = await db.execute<{ id: string; name: string; purpose: string }>(
    sql`select id, counterparty_name as name, purpose from bank_transactions where id in ${ids}`,
  );
  return new Map(rows.map((r) => [r.id, r.name || r.purpose]));
}

const gleicheRegel = (a: TopfRegel, b: Omit<TopfRegel, "ab">) =>
  (["art", "satz", "betrag", "ziel", "aktiv"] as const).every((k) => a[k] === b[k]) &&
  (["konten", "kontakte", "arten"] as const).every((k) => JSON.stringify([...a[k]].sort()) === JSON.stringify([...b[k]].sort()));

/** Legt an oder ändert. Eine geänderte Regel, auch ein neues Ziel, gilt ab heute; was vorher verteilt wurde, bleibt. */
export async function topfSpeichern(actor: string, eingabe: TopfEingabe, heute: string): Promise<string> {
  const { id, name, ziel, kontoId, ab, art, konten, kontakte, arten, aktiv } = topfSchema.parse(eingabe);
  const prozentual = art === "prozent" || art === "netto";
  const regel = { art, satz: prozentual ? eingabe.satz : null, betrag: art === "betrag" ? eingabe.betrag : null, ziel, konten, kontakte, arten, aktiv };
  if (ab && ab > heute) throw new TopfError("Der Tag, ab dem verteilt wird, liegt in der Zukunft.");
  return withActor(actor, async (tx) => {
    // Hält gleichzeitiges Anlegen auf, damit es bei höchstens 20 bleibt
    await tx.execute(sql`lock table openbuch_toepfe in share row exclusive mode`);
    const liste = await ladeToepfe(tx);
    if (liste.some((t) => t.id !== id && t.name.toLowerCase() === name.toLowerCase())) throw new TopfError(`Einen Topf „${name}“ gibt es schon.`);
    if (!id) {
      if (liste.length >= MAX_TOEPFE) throw new TopfError(`Mehr als ${MAX_TOEPFE} Töpfe gehen nicht.`);
      const [neu] = await tx.insert(toepfe).values({ name, kontoId, position: liste.length }).returning({ id: toepfe.id });
      await tx.insert(topfRegeln).values({ topfId: neu!.id, ab: ab ?? heute, ...regel });
      return neu!.id;
    }
    const alt = liste.find((t) => t.id === id);
    if (!alt) throw new TopfError("Den Topf gibt es nicht mehr.");
    await tx.update(toepfe).set({ name, kontoId }).where(eq(toepfe.id, id));
    // Nach einem Beginn in der Zukunft gibt es keine Fassung mit heute; sonst gälte die alte weiter
    if (!gleicheRegel(alt.regel, regel)) await tx.insert(topfRegeln).values({ topfId: id, ab: heute, ...regel });
    return id;
  });
}

/** Neue Reihenfolge; der erste Topf bekommt zuerst */
export async function toepfeOrdnen(actor: string, ids: readonly string[]): Promise<void> {
  await withActor(actor, async (tx) => {
    for (const [position, id] of ids.entries()) await tx.update(toepfe).set({ position }).where(eq(toepfe.id, id));
  });
}

export async function topfLoeschen(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(toepfe).where(eq(toepfe.id, id)));
}

/** Hinein oder heraus von Hand; heraus höchstens, was darin ist */
export async function topfBewegen(actor: string, eingabe: z.infer<typeof topfBewegungSchema>, heute: string): Promise<void> {
  const { topfId, betrag, notiz } = topfBewegungSchema.parse(eingabe);
  await withActor(actor, async (tx) => {
    await tx.select({ id: toepfe.id }).from(toepfe).where(eq(toepfe.id, topfId)).for("update");
    const liste = await ladeToepfe(tx);
    if (!liste.some((t) => t.id === topfId)) throw new TopfError("Den Topf gibt es nicht mehr.");
    if (betrag < 0 && -betrag > (await staende(liste, tx)).stand.get(topfId)!) throw new TopfError("So viel ist nicht im Topf.");
    await tx.insert(topfBewegungen).values({ topfId, datum: heute, betrag, notiz });
  });
}

export async function topfBewegungLoeschen(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(topfBewegungen).where(eq(topfBewegungen.id, id)));
}

/** Überweisung des ganzen Topfs auf sein Konto: Angaben und GiroCode für die Banking-App */
export async function topfUeberweisung(
  id: string,
): Promise<{ topf: string; konto: string; name: string; iban: string; betrag: Cents; zweck: string; svg: string }> {
  const liste = await ladeToepfe();
  const topf = liste.find((t) => t.id === id);
  if (!topf) throw new TopfError("Den Topf gibt es nicht mehr.");
  const betrag = (await staende(liste)).stand.get(id)!;
  if (betrag <= 0) throw new TopfError("Der Topf ist leer.");
  const b = schema.bankAccounts;
  const [konto] = topf.kontoId ? await db.select({ name: b.name, iban: b.iban }).from(b).where(eq(b.id, topf.kontoId)) : [];
  if (!konto?.iban) throw new TopfError("Wähl beim Topf ein eigenes Konto mit IBAN, auf das überwiesen wird.");
  const name = (await loadCompany()).name.slice(0, 70);
  const zweck = `Rücklage ${topf.name}`;
  const svg = girocodeSvg({ name, iban: konto.iban, amount: betrag, text: zweck });
  if (!svg) throw new TopfError("Aus diesen Angaben lässt sich kein GiroCode erzeugen.");
  return { topf: topf.name, konto: konto.name, name, iban: konto.iban, betrag, zweck, svg };
}
