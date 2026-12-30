import { type Cents, formatEuro } from "@haben/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { posten } from "../../db/openbuch/posten.ts";
import { reisen, reiseUeberweisungen } from "../../db/openbuch/reisen.ts";
import { ueberweisungen } from "../../db/openbuch/zahlungen.ts";
import { postenBestand, sperrePosten } from "../posten/index.ts";
import { type UeberweisungPosten, ueberweisungPosten, ueberweisungVorbereitenIn, zahlungszielSchema } from "../zahlungen/index.ts";
import { ReisenError } from "./fehler.ts";
import { reiseSichtbar } from "./person.ts";

/* Erstattung an Beschäftigte: eine vorbereitete Überweisung unter „Zahlungen“ (SEPA-Datei oder Auftrag an die Bank) */

export interface ReiseUeberweisung {
  id: string;
  betrag: Cents;
  /** vorbereitet: steht unter „Zahlungen“; sonst der Stand laut Kontoauszug */
  stand: "vorbereitet" | UeberweisungPosten["stand"];
}

/** Überweisungen zur Reise, die gelten oder unterwegs sind; eine nicht ausgeführte zählt nicht mehr */
export async function reiseUeberweisungenVon(reiseId: string, q: Db | Tx = db): Promise<ReiseUeberweisung[]> {
  const u = ueberweisungen;
  const rows = await q
    .select({ id: u.id, betrag: u.betrag, status: u.status })
    .from(reiseUeberweisungen)
    .innerJoin(u, eq(u.id, reiseUeberweisungen.ueberweisungId))
    .where(eq(reiseUeberweisungen.reiseId, reiseId));
  const erzeugt = rows.filter((r) => r.status === "erzeugt").map((r) => r.id);
  const staende = erzeugt.length > 0 ? await staendeVon(erzeugt, q) : new Map<string, UeberweisungPosten["stand"]>();
  return rows
    .map(({ id, betrag, status }) => ({ id, betrag, stand: status === "vorbereitet" ? ("vorbereitet" as const) : (staende.get(id) ?? "erzeugt") }))
    .filter((r) => r.stand !== "nicht_ausgefuehrt");
}

async function staendeVon(ids: readonly string[], q: Db | Tx): Promise<Map<string, UeberweisungPosten["stand"]>> {
  const paare = await Promise.all(
    ids.map(async (id) => [id, (await ueberweisungPosten(sql`u.ueberweisung_id = ${id}`, { limit: 1, q }))[0]?.stand ?? "erzeugt"] as const),
  );
  return new Map(paare);
}

/** Bereitet die Überweisung des offenen Betrags vor; ein zweiter Klick findet sie wieder */
export async function reiseUeberweisen(actor: string, reiseId: string): Promise<{ id: string }> {
  return withActor(actor, async (tx) => {
    const [r] = await tx.select().from(reisen).where(eq(reisen.id, reiseId));
    const [p] = await tx.select({ id: posten.id }).from(posten).where(eq(posten.reiseId, reiseId));
    if (!r?.employeeId || !p || !reiseSichtbar(r.reisender)) throw new ReisenError("Zu dieser Reise gibt es nichts zu überweisen.");
    await sperrePosten(tx, [p.id]);
    const [vorhanden] = await reiseUeberweisungenVon(reiseId, tx);
    if (vorhanden) return { id: vorhanden.id };
    const { bestand } = await postenBestand(p.id, tx);
    if (bestand <= 0) throw new ReisenError("Die Reise ist schon ausgezahlt.");
    const e = schema.employees;
    const [person] = await tx.select({ iban: e.iban }).from(e).where(eq(e.id, r.employeeId));
    const ziel = zahlungszielSchema.safeParse({ empfaenger: r.name.slice(0, 70), iban: person?.iban ?? "", zweck: `Reisekosten ${r.nummer}` });
    if (!ziel.success) throw new ReisenError("In den Stammdaten der Person fehlt eine gültige IBAN. Trage sie unter „Lohn“ ein.");
    const id = await ueberweisungVorbereitenIn(tx, actor, { ...ziel.data, betrag: bestand, notiz: "", lohn: true });
    await tx.insert(reiseUeberweisungen).values({ ueberweisungId: id, reiseId });
    return { id };
  });
}

/** Vor dem Storno: Eine nur vorbereitete Überweisung geht mit weg, eine erzeugte hält das Storno auf */
export async function ueberweisungZuruecknehmen(tx: Tx, reiseId: string): Promise<void> {
  const alle = await reiseUeberweisungenVon(reiseId, tx);
  const unterwegs = alle.find((u) => u.stand !== "vorbereitet");
  if (unterwegs) {
    throw new ReisenError(
      `Über ${formatEuro(unterwegs.betrag)} gibt es schon eine Überweisung. Hat die Bank sie nicht ausgeführt, vermerke das unter „Zahlungen“ bei den erzeugten.`,
    );
  }
  const ids = alle.map((u) => u.id);
  if (ids.length > 0) await tx.delete(ueberweisungen).where(and(inArray(ueberweisungen.id, ids), eq(ueberweisungen.status, "vorbereitet")));
}

/** Posten und offener Betrag der Reise einer beschäftigten Person */
export async function reiseAuszahlung(reiseId: string): Promise<{ postenId: string; offen: Cents }> {
  const [zeile] = await db.select({ postenId: posten.id }).from(posten).where(eq(posten.reiseId, reiseId));
  const offen = zeile ? (await postenBestand(zeile.postenId)).bestand : 0;
  if (!zeile || offen <= 0 || !reiseSichtbar("mitarbeiter")) throw new ReisenError("Zu dieser Reise ist nichts auszuzahlen.");
  const [unterwegs] = await reiseUeberweisungenVon(reiseId);
  if (unterwegs) throw new ReisenError("Für diese Reise gibt es schon eine Überweisung. Lösche sie zuerst unter „Zahlungen“.");
  return { postenId: zeile.postenId, offen };
}
