import { DARLEHEN_LAUFZEIT_KEYS, FREIE_ARTEN, gewinnermittlungAmTag, inCents, mitZinssatz, POSTEN_ARTEN, postenArtenFuer } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { posten, postenBewegungen, postenDateien } from "../../db/openbuch/posten.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { ladePosten, postenBewegung } from "./buchung.ts";
import { PostenError } from "./fehler.ts";

/* Sonstige Posten anlegen, ändern und löschen. Gebucht wird dabei nichts: Das tun Bank, Kasse, Beleg und eigene Buchungen */

const betrag = inCents(z.number().int().min(1, "Der Betrag fehlt.").max(100_000_000_00));

export const postenSchema = z
  .object({
    id: z.uuid(),
    art: z.enum(FREIE_ARTEN),
    bezeichnung: z.string().trim().min(1, "Die Bezeichnung fehlt.").max(200),
    partner: z.string().trim().max(200).default(""),
    contactId: z.uuid().nullable().default(null),
    beginn: z.iso.date("Der Beginn fehlt."),
    ende: z.iso.date().nullable().default(null),
    betrag: betrag.nullable().default(null),
    laufzeit: z.enum(DARLEHEN_LAUFZEIT_KEYS).default("ohne"),
    /** Zinssatz im Jahr in Basispunkten */
    zinssatz: z.number().int().min(0).max(10_000).nullable().default(null),
    notiz: z.string().trim().max(2000).default(""),
  })
  .refine((p) => p.ende === null || p.ende >= p.beginn, { path: ["ende"], message: "Das Ende liegt vor dem Beginn." });

/** Was schon offen war, bevor OpenBuch die Buchhaltung führte; bei einem Posten ohne feste Seite mit Vorzeichen */
export const uebernahmeSchema = z.object({
  datum: z.iso.date(),
  betrag: inCents(
    z
      .number()
      .int()
      .min(-100_000_000_00)
      .max(100_000_000_00)
      .refine((b) => b !== 0, "Der Betrag fehlt."),
  ),
});

export type PostenEingabe = z.input<typeof postenSchema>;

const werteVon = ({ id: _, ...p }: z.output<typeof postenSchema>) => ({ ...p, ...(!mitZinssatz(p.art) && { laufzeit: "ohne" as const, zinssatz: null }) });

async function artErlaubt(tx: Tx, { art, beginn }: z.output<typeof postenSchema>): Promise<void> {
  const firma = await loadCompany(tx);
  if (postenArtenFuer(firma.rechtsform, gewinnermittlungAmTag(firma, beginn) === "bilanz").includes(art)) return;
  throw new PostenError(`„${POSTEN_ARTEN[art].label}“ gibt es nur ${POSTEN_ARTEN[art].nur === "bilanz" ? "mit Bilanz" : "bei GmbH und UG"}.`);
}

/** `null`, wenn es ihn schon gibt */
export async function postenAnlegenIn(tx: Tx, actor: string, eingabe: PostenEingabe): Promise<{ id: string } | null> {
  const p = postenSchema.parse(eingabe);
  await artErlaubt(tx, p);
  const [neu] = await tx
    .insert(posten)
    .values({ id: p.id, ...werteVon(p), createdBy: actor })
    .onConflictDoNothing()
    .returning({ id: posten.id });
  return neu ?? null;
}

/** Legt einen Posten an; dieselbe id legt nur einmal an */
export async function postenAnlegen(
  actor: string,
  eingabe: PostenEingabe,
  uebernahme: z.input<typeof uebernahmeSchema> | null = null,
): Promise<{ id: string }> {
  const offen = uebernahme && uebernahmeSchema.parse(uebernahme);
  return withActor(actor, async (tx) => {
    const p = postenSchema.parse(eingabe);
    const neu = await postenAnlegenIn(tx, actor, p);
    if (neu && offen) {
      const { seite } = POSTEN_ARTEN[p.art];
      const vorzeichen = seite === "beide" ? offen.betrag : seite === "forderung" ? -Math.abs(offen.betrag) : Math.abs(offen.betrag);
      await postenBewegung(tx, { postenId: neu.id }, { datum: offen.datum, betrag: vorzeichen, text: "Schon vor OpenBuch offen" });
    }
    return { id: p.id };
  });
}

/** Ändert die Angaben; Art und Laufzeit stehen fest, sobald etwas gebucht ist, denn sie bestimmen das Konto */
export async function postenAendern(actor: string, eingabe: PostenEingabe): Promise<void> {
  const p = postenSchema.parse(eingabe);
  await withActor(actor, async (tx) => {
    const alt = await ladePosten(tx, p.id);
    if (alt.art === "reisekosten") throw new PostenError("Reisekosten änderst du an der Reise.");
    const werte = werteVon(p);
    const [bebucht] = await tx.select({ id: postenBewegungen.id }).from(postenBewegungen).where(eq(postenBewegungen.postenId, p.id)).limit(1);
    if (bebucht && (alt.art !== werte.art || alt.laufzeit !== werte.laufzeit))
      throw new PostenError("Auf den Posten ist schon gebucht. Art und Restlaufzeit bestimmen das Konto und bleiben.");
    if (alt.art !== werte.art) await artErlaubt(tx, p);
    await tx
      .update(posten)
      .set({ ...werte, updatedAt: new Date() })
      .where(eq(posten.id, p.id));
  });
}

/** Löscht einen Posten, auf den nie etwas gebucht wurde */
export async function postenLoeschen(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const alt = await ladePosten(tx, id);
    const [bebucht] = await tx.select({ id: postenBewegungen.id }).from(postenBewegungen).where(eq(postenBewegungen.postenId, id)).limit(1);
    if (bebucht || alt.art === "reisekosten") throw new PostenError("Auf den Posten ist schon gebucht, er bleibt stehen.");
    const [datei] = await tx.select({ id: postenDateien.id }).from(postenDateien).where(eq(postenDateien.postenId, id)).limit(1);
    if (datei) throw new PostenError("Lösche zuerst die Unterlagen zu diesem Posten.");
    await tx.delete(posten).where(eq(posten.id, id));
  });
}
