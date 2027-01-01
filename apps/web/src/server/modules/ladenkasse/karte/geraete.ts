import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import type { Tx } from "../../../db/index.ts";
import { ladenkassen } from "../../../db/openbuch/ladenkasse.ts";
import { ladenkasseKartengeraete } from "../../../db/openbuch/ladenkasse-karte.ts";
import { ladeKasse, offenerVorgang, sperreKasse } from "../ablauf/lesen.ts";
import { LadenkasseError } from "../fehler.ts";
import { versiegle } from "../tse/verbinden.ts";
import { kartenanbieter, type Kartenzugang } from "./anbieter.ts";
import { geltendeKartenzahlung, geraetDerKasse } from "./lesen.ts";
import type { Kartengeraet } from "./schnittstelle.ts";

/* Kartengerät verbinden und trennen. Der Schlüssel gehört dem Inhaber, liegt verschlüsselt und kommt nie mehr heraus */

export const kartenzugangSchema = z.discriminatedUnion("anbieter", [
  z.object({
    anbieter: z.literal("sumup"),
    schluessel: z
      .string()
      .trim()
      .regex(/^sup_sk_\S{8,}$/, "Der geheime API-Schlüssel von SumUp beginnt mit sup_sk_."),
    haendler: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{4,20}$/, "Die Händlernummer von SumUp hat nur Buchstaben und Ziffern, etwa MH4H92C7."),
  }),
  z.object({
    anbieter: z.literal("stripe"),
    schluessel: z
      .string()
      .trim()
      .regex(/^(rk|sk)_(live|test)_[A-Za-z0-9]{8,}$/, "Der Schlüssel von Stripe beginnt mit rk_ oder sk_."),
    haendler: z.literal("").default(""),
  }),
]);

export const kopplungSchema = z.object({
  zugang: kartenzugangSchema,
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{8,9}$/, "Der Code auf dem Gerät hat acht oder neun Zeichen."),
  name: z.string().trim().min(1, "Gib dem Gerät einen Namen.").max(50),
});

export const kartengeraetSchema = z.object({ kasseId: z.uuid(), geraet: z.string().trim().min(1, "Wähl ein Gerät.").max(100), zugang: kartenzugangSchema });

export const sucheKartengeraete = (zugang: z.input<typeof kartenzugangSchema>): Promise<Kartengeraet[]> =>
  kartenanbieter(kartenzugangSchema.parse(zugang)).geraete();

/** Koppelt ein neues Gerät mit dem Code auf seinem Bildschirm und nennt danach alle */
export async function koppleKartengeraet(input: z.input<typeof kopplungSchema>): Promise<Kartengeraet[]> {
  const { zugang, code, name } = kopplungSchema.parse(input);
  const anbieter = kartenanbieter(zugang);
  if (!anbieter.kopple) throw new LadenkasseError(`Ein neues Gerät verbindest du bei ${anbieter.name} selbst.`);
  await anbieter.kopple(code, name);
  return anbieter.geraete();
}

/** Nimmt das bisherige Gerät von der Kasse; sein Schlüssel ist danach weg */
export async function nimmGeraetAb(tx: Tx, kasseId: string, jetzt: Date): Promise<void> {
  const offen = await offenerVorgang(kasseId, tx);
  if (offen && (await geltendeKartenzahlung(offen.id, tx))) throw new LadenkasseError("Am Kartengerät läuft noch eine Zahlung. Schließ sie erst ab.");
  const bisher = await geraetDerKasse(kasseId, tx);
  if (bisher) await tx.update(ladenkasseKartengeraete).set({ getrenntAm: jetzt, ciphertext: null }).where(eq(ladenkasseKartengeraete.id, bisher.id));
}

/** Verbindet die Kasse mit einem Gerät. Karten heißen auf Beleg und im Kassenbuch danach wie der Anbieter */
export async function verbindeKartengeraet(actor: string, input: z.input<typeof kartengeraetSchema>, jetzt = new Date()): Promise<{ name: string }> {
  const { kasseId, geraet: id, zugang } = kartengeraetSchema.parse(input);
  const { kasse, tse } = await ladeKasse(kasseId);
  if (kasse.ausserBetriebAm) throw new LadenkasseError("Diese Kasse ist außer Betrieb.");
  const anbieter = kartenanbieter(zugang satisfies Kartenzugang);
  const geraet = (await anbieter.geraete()).find((g) => g.id === id);
  if (!geraet) throw new LadenkasseError(`${anbieter.name} kennt dieses Gerät nicht mehr. Such noch einmal.`);
  if (geraet.umgebung !== tse.umgebung)
    throw new LadenkasseError(
      geraet.umgebung === "test"
        ? "Dieses Gerät gehört zum Testmodus. Eine echte Kasse braucht ein echtes Gerät."
        : "Dieses Gerät belastet echte Karten. Eine Testkasse nimmt nur ein Gerät aus dem Testmodus des Anbieters.",
    );
  await withActor(actor, async (tx) => {
    await sperreKasse(tx, kasseId);
    await nimmGeraetAb(tx, kasseId, jetzt);
    await tx.insert(ladenkasseKartengeraete).values({
      kasseId,
      anbieter: zugang.anbieter,
      umgebung: geraet.umgebung,
      name: geraet.name,
      haendler: zugang.haendler,
      geraet: geraet.id,
      ciphertext: versiegle({ schluessel: zugang.schluessel }),
      createdBy: actor,
      createdAt: jetzt,
    });
    await tx.update(ladenkassen).set({ kartenanbieter: anbieter.name }).where(eq(ladenkassen.id, kasseId));
  });
  return { name: geraet.name };
}

export const trenneKartengeraet = (actor: string, kasseId: string, jetzt = new Date()): Promise<void> =>
  withActor(actor, async (tx) => {
    await sperreKasse(tx, kasseId);
    await nimmGeraetAb(tx, kasseId, jetzt);
  });
