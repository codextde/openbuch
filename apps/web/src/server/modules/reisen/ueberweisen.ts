import { type Cents, formatEuro } from "@haben/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { posten } from "../../db/openbuch/posten.ts";
import { reisen, reiseUeberweisungen } from "../../db/openbuch/reisen.ts";
import { ueberweisungen } from "../../db/openbuch/zahlungen.ts";
import { buchePostenBarIn, lockCash } from "../bank/index.ts";
import { postenBestand, sperrePosten } from "../posten/index.ts";
import {
  erledigteZahlungen,
  nurEineErzeugung,
  reiseerstattungen,
  type UeberweisungPosten,
  ueberweisungPosten,
  ueberweisungVorbereitenIn,
  zahlungszielSchema,
} from "../zahlungen/index.ts";
import { ReisenError } from "./fehler.ts";
import { reiseSichtbar } from "./person.ts";

/*
 * Erstattung an Beschäftigte: eine vorbereitete Überweisung unter „Zahlungen“ (SEPA-Datei oder Auftrag an die Bank) oder bar. Was noch
 * hinausgeht oder schon abging, ohne dass die Abbuchung im Bankabgleich steht, zählt der Posten der Reise nicht; darauf passt diese Datei
 * auf. Eine Korrektur schuldet dasselbe Geld noch einmal, deshalb zählen auch die Überweisungen der Reisen, die sie ersetzt.
 */

export interface ReiseUeberweisung {
  id: string;
  betrag: Cents;
  iban: string | null;
  /** Nummer der Reise, für die sie erzeugt ist: diese oder eine, die sie ersetzt */
  nummer: string;
  /** vorbereitet: steht unter „Zahlungen“; sonst der Stand laut Kontoauszug */
  stand: "vorbereitet" | UeberweisungPosten["stand"];
  /** Der Umsatz ist im Bankabgleich zugeordnet; dann steht die Zahlung am Posten */
  zugeordnet: boolean;
  /** Zu dieser Reise, nicht zu einer, die sie ersetzt */
  eigene: boolean;
}

/** Die Reise und die stornierten, die sie ersetzt */
const kette = (reiseId: string) => sql`(
  with recursive k(id) as (
    select ${reiseId}::uuid union select r.ersetzt_id from openbuch_reisen r join k on k.id = r.id where r.ersetzt_id is not null
  ) select id from k)`;

/** Alle Überweisungen der Kette, älteste zuerst */
async function ueberweisungenDer(reiseId: string, q: Db | Tx): Promise<(ReiseUeberweisung & { seit: Date })[]> {
  const u = ueberweisungen;
  const rows = await q
    .select({ id: u.id, betrag: u.betrag, iban: u.iban, status: u.status, seit: u.createdAt, nummer: reisen.nummer, reiseId: reisen.id })
    .from(reiseUeberweisungen)
    .innerJoin(u, eq(u.id, reiseUeberweisungen.ueberweisungId))
    .innerJoin(reisen, eq(reisen.id, reiseUeberweisungen.reiseId))
    .where(sql`${reiseUeberweisungen.reiseId} in ${kette(reiseId)}`)
    .orderBy(u.createdAt);
  const mitStand: (ReiseUeberweisung & { seit: Date })[] = [];
  for (const { status, nummer, reiseId: von, ...r } of rows) {
    // Eine vorbereitete, die jemand als überwiesen vermerkt hat, steht nicht mehr zum Überweisen da
    const [p] = status === "erzeugt" ? await ueberweisungPosten(sql`u.ueberweisung_id = ${r.id}`, { limit: 1, q }) : [];
    const vermerkt = status === "vorbereitet" && (await erledigteZahlungen(`frei:${r.id}`)).length > 0;
    const stand = p?.stand ?? (vermerkt ? "ausgefuehrt" : status === "vorbereitet" ? status : "erzeugt");
    mitStand.push({ ...r, nummer: nummer!, eigene: von === reiseId, stand, zugeordnet: p?.zugeordnet ?? false });
  }
  return mitStand;
}

/**
 * Abbuchungen auf den Posten der Kette, die keine Referenz aus OpenBuch nennen: Ihre Überweisung findet der Kontoauszug nicht. Was vor
 * `seit` zugeordnet ist, hat eine andere bezahlt, etwa eine, deren Geld zurückkam.
 */
async function ohneReferenzZugeordnet(reiseId: string, seit: Date, q: Db | Tx): Promise<Cents> {
  const [row] = await q.execute<{ summe: string }>(sql`
    select coalesce(sum(-a.amount), 0) as summe
      from openbuch_posten p join openbuch_posten_bewegungen b on b.posten_id = p.id join allocations a on a.id = b.allocation_id
      join bank_transactions t on t.id = a.transaction_id
     where p.reise_id in ${kette(reiseId)} and a.amount < 0 and a.created_at > ${seit.toISOString()}::timestamptz
       and not exists (select 1 from allocations r where r.reverses_id = a.id)
       and coalesce(t.end_to_end_id, '') not like 'HABEN-%' and t.purpose not like '%HABEN-%'`);
  return Number(row!.summe);
}

const OHNE_ZAHLUNG: readonly ReiseUeberweisung["stand"][] = ["nicht_ausgefuehrt", "zurueck"];
const laeuft = (u: ReiseUeberweisung) => !OHNE_ZAHLUNG.includes(u.stand) && !(u.stand === "gefunden" && u.zugeordnet);

/** Die Überweisung, deren Geld noch hinausgeht oder schon weg ist, ohne dass der Posten der Reise es weiß; null, wenn er stimmt */
export async function laufendeUeberweisung(reiseId: string, q: Db | Tx = db): Promise<ReiseUeberweisung | null> {
  const laufende = (await ueberweisungenDer(reiseId, q)).filter(laeuft);
  const [erste] = laufende;
  if (!erste) return null;
  const unterwegs = laufende.reduce((s, u) => s + u.betrag, 0) - (await ohneReferenzZugeordnet(reiseId, erste.seit, q));
  return unterwegs > 0 ? laufende.at(-1)! : null;
}

/** Warum die Reise jetzt nicht noch einmal bezahlt wird */
function schonUnterwegsText({ stand, betrag, nummer }: ReiseUeberweisung): string {
  if (stand === "vorbereitet") return "Für diese Reise gibt es schon eine Überweisung. Lösche sie zuerst unter „Überweisungen“.";
  return stand === "erzeugt"
    ? `Für ${nummer} gibt es schon eine Überweisung über ${formatEuro(betrag)}. Vermerke unter „Überweisungen“ bei den erzeugten, ob die Bank sie ausgeführt hat.`
    : `Für ${nummer} sind schon ${formatEuro(betrag)} überwiesen. Ordne die Abbuchung in der Bank dieser Reise zu.`;
}

/** Bereitet die Überweisung des offenen Betrags vor; ein zweiter Klick findet sie wieder */
export async function reiseUeberweisen(actor: string, reiseId: string): Promise<{ id: string }> {
  return withActor(actor, async (tx) => {
    await nurEineErzeugung(tx);
    const { r, offen } = await offeneReise(tx, reiseId);
    const vorhanden = await laufendeUeberweisung(reiseId, tx);
    if (vorhanden?.stand === "vorbereitet") return { id: vorhanden.id };
    if (vorhanden) throw new ReisenError(schonUnterwegsText(vorhanden));
    const e = schema.employees;
    const [person] = await tx.select({ iban: e.iban }).from(e).where(eq(e.id, r.employeeId!));
    const ziel = zahlungszielSchema.safeParse({ empfaenger: r.name.slice(0, 70), iban: person?.iban ?? "", zweck: `Reisekosten ${r.nummer}` });
    if (!ziel.success) throw new ReisenError("In den Stammdaten der Person fehlt eine gültige IBAN. Trage sie unter „Lohn“ ein.");
    const id = await ueberweisungVorbereitenIn(tx, actor, { ...ziel.data, betrag: offen, notiz: "", lohn: true });
    await tx.insert(reiseUeberweisungen).values({ ueberweisungId: id, reiseId });
    return { id };
  });
}

/** Bis die Zahlung aus der Kasse gebucht ist, geht keine Überweisung hinaus; sonst zahlte beides zugleich doppelt */
async function sperreAuszahlung(tx: Tx): Promise<void> {
  await nurEineErzeugung(tx);
  await lockCash(tx);
}

async function nichtsUnterwegs(tx: Tx, reiseId: string): Promise<void> {
  const unterwegs = await laufendeUeberweisung(reiseId, tx);
  if (unterwegs) throw new ReisenError(schonUnterwegsText(unterwegs));
}

/** Zahlt den offenen Betrag aus der Kasse */
export const reiseBarAuszahlen = (actor: string, { id, date }: { id: string; date: string }, heute: string): ReturnType<typeof buchePostenBarIn> =>
  withActor(actor, async (tx) => {
    await sperreAuszahlung(tx);
    const { postenId, offen } = await offeneReise(tx, id);
    await nichtsUnterwegs(tx, id);
    return buchePostenBarIn(tx, { postenId, date, amount: -offen }, heute);
  });

/** Ein sonstiger Posten im Kassenbuch; steht dahinter eine Reise, gilt dasselbe wie bei ihrer Auszahlung */
export const postenBarBuchen = (actor: string, eingabe: Parameters<typeof buchePostenBarIn>[1], heute: string): ReturnType<typeof buchePostenBarIn> =>
  withActor(actor, async (tx) => {
    await sperreAuszahlung(tx);
    const [zeile] = await tx.select({ reiseId: posten.reiseId }).from(posten).where(eq(posten.id, eingabe.postenId));
    if (zeile?.reiseId && eingabe.amount < 0) await nichtsUnterwegs(tx, zeile.reiseId);
    return buchePostenBarIn(tx, eingabe, heute);
  });

/** Posten und offener Betrag der Reise einer beschäftigten Person, gesperrt bis zum Ende der Transaktion */
async function offeneReise(tx: Tx, reiseId: string): Promise<{ r: typeof reisen.$inferSelect; postenId: string; offen: Cents }> {
  const [zeile] = await tx
    .select({ r: reisen, postenId: posten.id })
    .from(reisen)
    .innerJoin(posten, eq(posten.reiseId, reisen.id))
    .where(eq(reisen.id, reiseId));
  if (!zeile || !reiseSichtbar(zeile.r.reisender)) throw new ReisenError("Zu dieser Reise gibt es nichts auszuzahlen.");
  await sperrePosten(tx, [zeile.postenId]);
  const { bestand: offen } = await postenBestand(zeile.postenId, tx);
  if (offen <= 0) throw new ReisenError("Die Reise ist schon ausgezahlt.");
  return { ...zeile, offen };
}

/** Vor dem Storno: Eine nur vorbereitete Überweisung geht mit weg; bei einer erzeugten muss klar sein, ob die Bank sie ausgeführt hat */
export async function ueberweisungZuruecknehmen(tx: Tx, reiseId: string): Promise<void> {
  const eigene = (await ueberweisungenDer(reiseId, tx)).filter((u) => u.eigene);
  const unklar = eigene.find((u) => u.stand === "erzeugt");
  if (unklar) throw new ReisenError(schonUnterwegsText(unklar));
  const ids = eigene.filter((u) => u.stand === "vorbereitet").map((u) => u.id);
  if (ids.length > 0) await tx.delete(ueberweisungen).where(and(inArray(ueberweisungen.id, ids), eq(ueberweisungen.status, "vorbereitet")));
}

/** Was die Seite der Reise zu ihrer Überweisung sagt; eine vorbereitete auch, wenn sich seitdem etwas geändert hat */
export async function ueberweisungFuerDieSeite(reiseId: string): Promise<(ReiseUeberweisung & { hinweise: string[] }) | null> {
  const laufende = await laufendeUeberweisung(reiseId);
  if (!laufende) return null;
  const stand = laufende.stand === "vorbereitet" ? (await reiseerstattungen([laufende])).get(laufende.id) : undefined;
  return { ...laufende, hinweise: stand ? [...(stand.problem ? [stand.problem] : []), ...stand.hinweise] : [] };
}
