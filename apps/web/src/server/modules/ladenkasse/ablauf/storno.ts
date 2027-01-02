import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../../../db/index.ts";
import { ladenkasseBonZahlungen, ladenkasseVorgaenge } from "../../../db/openbuch/ladenkasse.ts";
import { LadenkasseError } from "../fehler.ts";
import { schliesseVortag } from "./abschluss.ts";
import { bucheRechnungsbon } from "./buchen.ts";
import { type Einzelvorgang, fuehreAus } from "./einzelvorgang.ts";
import { type Bediener, geltendePositionen, ladeBon, ladeVorgang } from "./lesen.ts";

/*
 * Ein Storno ist ein eigener Beleg mit umgekehrten Vorzeichen und einem Verweis auf den ersten (DSFinV-K 2.4, Tz. 4.2.2).
 * Der erste Beleg bleibt, wie er ist. Storniert wird immer der ganze Beleg, mit derselben Zahlart: Nur so passt das Geld.
 */

export const stornierenSchema = z.object({
  id: z.uuid(),
  vorgangId: z.uuid(),
  grund: z.string().trim().min(3, "Schreib kurz dazu, warum.").max(200),
});

async function vorbereiten(tx: Tx, vorgangId: string, grund: string): Promise<Omit<Einzelvorgang, "id">> {
  const [vorgang, bon] = [await ladeVorgang(vorgangId, tx), await ladeBon(vorgangId, tx)];
  if (!vorgang || bon?.ergebnis !== "beleg") throw new LadenkasseError("Diesen Beleg gibt es nicht.");
  if (vorgang.art === "storno" || vorgang.art === "differenz") throw new LadenkasseError("Dieser Beleg lässt sich nicht stornieren.");
  const [schon] = await tx.select({ nummer: ladenkasseVorgaenge.nummer }).from(ladenkasseVorgaenge).where(eq(ladenkasseVorgaenge.storniertId, vorgangId));
  if (schon) throw new LadenkasseError(`Beleg ${vorgang.nummer} ist schon storniert, mit Beleg ${schon.nummer}.`);
  const [zahlung] = await tx.select().from(ladenkasseBonZahlungen).where(eq(ladenkasseBonZahlungen.vorgangId, vorgangId));
  const positionen = await geltendePositionen(vorgangId, tx);
  return {
    art: "storno",
    storniertId: vorgangId,
    rechnungId: vorgang.rechnungId,
    notiz: grund,
    positionen: positionen.map(({ artikelId, artikelnummer, gtin, text, einheit, einzelpreis, steuer, gvTyp, gvName, menge, betrag }) => ({
      ...{ artikelId, artikelnummer, gtin, text, einheit, einzelpreis, steuer, gvTyp, gvName },
      menge: -menge,
      betrag: -betrag,
    })),
    zahlung: zahlung ? { art: zahlung.art, name: zahlung.name, betrag: -zahlung.betrag } : { art: "Bar", name: "Bar", betrag: 0 },
  };
}

export async function storniere(bediener: Bediener, input: z.input<typeof stornierenSchema>, jetzt = new Date()): Promise<{ vorgangId: string }> {
  const { id, vorgangId, grund } = stornierenSchema.parse(input);
  const vorgang = await ladeVorgang(vorgangId);
  if (!vorgang) throw new LadenkasseError("Diesen Beleg gibt es nicht.");
  await schliesseVortag(vorgang.kasseId, jetzt);
  const ergebnis = await fuehreAus(
    bediener,
    vorgang.kasseId,
    id,
    { art: "storno", storniertId: vorgangId, notiz: grund },
    (tx) => vorbereiten(tx, vorgangId, grund),
    jetzt,
  );
  await bucheRechnungsbon(bediener.id, id, jetzt);
  return ergebnis;
}
