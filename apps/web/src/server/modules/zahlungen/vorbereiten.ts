import { compactIban, kontaktBankverbindungen } from "@haben/core";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { ueberweisungen, ueberweisungPosten } from "../../db/openbuch/zahlungen.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { belegGesamt } from "../bank/index.ts";
import { addKontaktBankverbindung } from "../stammdaten/index.ts";
import { betragSchema, zahlungszielSchema, zweckSchema } from "./eingabe.ts";
import { siehtNachLohnAus } from "./lohn-erkennen.ts";
import { ZahlungError } from "./zahlung-error.ts";

/* Vorbereitete Überweisungen, solange sie in keiner Datei stehen: frei, zwischen eigenen Konten, mit eigenem Betrag zu einem Beleg */

const gemeinsam = {
  id: z.uuid().nullable(),
  betrag: betragSchema,
  faellig: z.iso.date().nullable(),
  notiz: z.string().trim().max(500, "Notiz: höchstens 500 Zeichen").default(""),
};

export const freieUeberweisungSchema = zahlungszielSchema.extend({
  ...gemeinsam,
  imKontaktSpeichern: z.boolean().default(false),
  /** Gehört zum Lohn: Ohne das Recht dazu ist sie nirgends zu sehen */
  lohn: z.boolean().default(false),
});

export const umbuchungSchema = z
  .object({ ...gemeinsam, vonKontoId: z.uuid(), nachKontoId: z.uuid(), zweck: zweckSchema })
  .refine((u) => u.vonKontoId !== u.nachKontoId, { message: "Wähle zwei verschiedene Konten.", path: ["nachKontoId"] });

export const belegzahlungSchema = z.object({ ...gemeinsam, id: z.never().optional(), documentId: z.uuid(), zweck: zweckSchema });

/** Eine neue Bankverbindung am Kontakt; eine bekannte bleibt, wie sie ist */
async function imKontaktSpeichern(tx: Tx, contactId: string, iban: string, bic: string): Promise<void> {
  const c = schema.contacts;
  const [kontakt] = await tx
    .select({ version: c.version, iban: c.iban, bankverbindungen: c.bankverbindungen })
    .from(c)
    .where(eq(c.id, contactId))
    .for("update");
  if (!kontakt) throw new ZahlungError("Kontakt nicht gefunden.");
  if (kontaktBankverbindungen(kontakt).some((b) => compactIban(b.iban) === iban)) return;
  const neu = { iban, bic, kontoinhaber: "", bezeichnung: "", bevorzugt: kontakt.iban === "" };
  await addKontaktBankverbindung(tx, { id: contactId, version: kontakt.version }, neu);
}

/** Was zum Lohn gehört, ändert und löscht nur, wer es sehen darf */
const sichtbar = () => (sichtDerAnfrage()("lohn") ? undefined : eq(ueberweisungen.lohn, false));

async function speichern(tx: Tx, actor: string, id: string | null, werte: Omit<typeof ueberweisungen.$inferInsert, "createdBy" | "id">): Promise<string> {
  if (!id) {
    const [neu] = await tx
      .insert(ueberweisungen)
      .values({ ...werte, createdBy: actor })
      .returning({ id: ueberweisungen.id });
    return neu!.id;
  }
  const geaendert = await tx
    .update(ueberweisungen)
    .set({ ...werte, updatedAt: new Date() })
    .where(and(eq(ueberweisungen.id, id), eq(ueberweisungen.status, "vorbereitet"), eq(ueberweisungen.art, werte.art), sichtbar()))
    .returning({ id: ueberweisungen.id });
  if (geaendert.length === 0) throw new ZahlungError("Die Überweisung ist nicht mehr vorbereitet. Lade die Seite neu.");
  return id;
}

export async function freieUeberweisungSpeichern(actor: string, eingabe: z.output<typeof freieUeberweisungSchema>): Promise<string> {
  const { id, imKontaktSpeichern: merken, ...rest } = eingabe;
  const siehtLohn = sichtDerAnfrage()("lohn");
  if (rest.lohn && !siehtLohn) throw new ZahlungError("Dafür fehlt dir das Recht „Lohn“.");
  // Auch ohne das Häkchen: Name und Betrag einer angestellten Person sähe sonst jeder, der überweisen darf
  const lohn = rest.lohn || (siehtLohn && (await siehtNachLohnAus([rest]))[0]!);
  const werte = { ...rest, lohn };
  return withActor(actor, async (tx) => {
    if (merken && werte.contactId) await imKontaktSpeichern(tx, werte.contactId, werte.iban, werte.bic);
    return speichern(tx, actor, id, { art: "frei", ...werte });
  });
}

/** Freie Überweisung aus einem anderen Bereich, etwa die Erstattung einer Reise; in dessen Transaktion */
export const ueberweisungVorbereitenIn = (
  tx: Tx,
  actor: string,
  werte: z.output<typeof zahlungszielSchema> & { betrag: number; notiz: string; lohn: boolean },
): Promise<string> => speichern(tx, actor, null, { art: "frei", ...werte });

type Umbuchung = Omit<z.output<typeof umbuchungSchema>, "id">;

async function umbuchungPruefen(werte: Umbuchung, q: Db | Tx = db): Promise<void> {
  const a = schema.bankAccounts;
  const konten = await q
    .select()
    .from(a)
    .where(inArray(a.id, [werte.vonKontoId, werte.nachKontoId]));
  for (const kontoId of [werte.vonKontoId, werte.nachKontoId]) {
    const konto = konten.find((k) => k.id === kontoId);
    if (!konto?.iban || konto.excludedAt || konto.closedOn)
      throw new ZahlungError("Umbuchen geht nur zwischen eigenen Konten mit IBAN, die noch geführt werden.");
  }
}

export async function umbuchungSpeichern(actor: string, { id, ...werte }: z.output<typeof umbuchungSchema>): Promise<string> {
  await umbuchungPruefen(werte);
  return withActor(actor, (tx) => speichern(tx, actor, id, { art: "eigen", ...werte }));
}

/** Umbuchung aus einem anderen Bereich, etwa ein Topf aufs Rücklagekonto; in dessen Transaktion */
export async function umbuchungVorbereitenIn(tx: Tx, actor: string, werte: Umbuchung): Promise<string> {
  await umbuchungPruefen(werte, tx);
  return speichern(tx, actor, null, { art: "eigen", ...werte });
}

/** Eigener Betrag, Termin oder Text zu einem Beleg; es gibt je Beleg höchstens eine vorbereitete Angabe */
export async function belegzahlungSpeichern(actor: string, eingabe: z.output<typeof belegzahlungSchema>): Promise<void> {
  await withActor(actor, (tx) => belegzahlungSpeichernIn(tx, actor, eingabe));
}

/** `ziel`: Empfänger und IBAN, wie sie die Person zu einem noch nicht gebuchten Beleg eintrug (vorab.ts) */
export async function belegzahlungSpeichernIn(
  tx: Tx,
  actor: string,
  { documentId, betrag, zweck, faellig, notiz }: z.output<typeof belegzahlungSchema>,
  ziel?: { empfaenger: string; iban: string },
): Promise<void> {
  const d = schema.documents;
  const [beleg] = await tx.select({ betrag: belegGesamt, lieferant: d.supplierName }).from(d).where(eq(d.id, documentId));
  if (!beleg) throw new ZahlungError("Beleg nicht gefunden.");
  const werte = {
    betrag,
    zweck,
    faellig,
    notiz,
    belegBetrag: beleg.betrag && beleg.betrag > 0 ? beleg.betrag : null,
    ...(ziel && { ...ziel, belegEmpfaenger: beleg.lieferant.trim() }),
  };
  await tx
    .insert(ueberweisungen)
    .values({ art: "beleg", documentId, ...werte, createdBy: actor })
    .onConflictDoUpdate({
      target: ueberweisungen.documentId,
      targetWhere: sql`art = 'beleg' and status = 'vorbereitet'`,
      set: { ...werte, updatedAt: new Date() },
    });
}

export async function vorbereiteteLoeschen(actor: string, ids: readonly string[]): Promise<void> {
  await withActor(actor, async (tx) => {
    const weg = await tx
      .delete(ueberweisungen)
      .where(and(inArray(ueberweisungen.id, [...ids]), eq(ueberweisungen.status, "vorbereitet"), sichtbar()))
      .returning({ id: ueberweisungen.id });
    if (weg.length !== ids.length) throw new ZahlungError("Eine Überweisung ist nicht mehr vorbereitet. Lade die Seite neu.");
  });
}

/** Nimmt vorbereitete aus der Liste, wenn sie in einer Datei stehen; zwei Klicks erzeugen so nie zwei Überweisungen */
export async function alsErzeugtMerken(tx: Tx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const erzeugt = await tx
    .update(ueberweisungen)
    .set({ status: "erzeugt", updatedAt: new Date() })
    .where(and(inArray(ueberweisungen.id, [...ids]), eq(ueberweisungen.status, "vorbereitet")))
    .returning({ id: ueberweisungen.id });
  if (erzeugt.length !== ids.length) throw new ZahlungError("Eine Überweisung wurde gerade schon erzeugt. Lade die Seite neu.");
}

/** Was vorbereitet ist; `auftrag` (transfer_id): auch, was in diesem Auftrag steht */
export const vorbereitete = (auftrag?: string) =>
  db
    .select()
    .from(ueberweisungen)
    .where(
      or(
        eq(ueberweisungen.status, "vorbereitet"),
        auftrag
          ? inArray(
              ueberweisungen.id,
              db.select({ id: ueberweisungPosten.ueberweisungId }).from(ueberweisungPosten).where(eq(ueberweisungPosten.transferId, auftrag)),
            )
          : undefined,
      ),
    )
    .orderBy(asc(ueberweisungen.createdAt));

export type Vorbereitete = Awaited<ReturnType<typeof vorbereitete>>[number];
