import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { ladenkassen, ladenkasseTse, type TseAngaben } from "../../db/openbuch/ladenkasse.ts";
import { setzeFort } from "./ablauf/fortsetzen.ts";
import { epsonGeraetSchema, fiskalyZugangSchema, ladeTse } from "./einrichten.ts";
import { LadenkasseError } from "./fehler.ts";
import { pruefeEchtheit } from "./tse/echtheit.ts";
import type { EpsonZugang } from "./tse/epson.ts";
import type { FiskalyZugang } from "./tse/fiskaly-http.ts";
import { signiereZurPruefung } from "./tse/pruefsignatur.ts";
import { laufendeUhr, oeffne, type TseRow, verbindungZu, versiegle } from "./tse/verbinden.ts";

/*
 * Neuer Zugang zu derselben TSE: ein neuer API-Key bei fiskaly, eine andere Adresse oder PIN des Druckers. Gespeichert wird er
 * erst, wenn dahinter dieselbe TSE steckt (Seriennummer und Schlüssel) und sie mit ihm für jede ihrer Kassen signiert hat.
 */

export const tseZugangSchema = z.object({
  id: z.uuid(),
  neu: z.union([
    fiskalyZugangSchema,
    epsonGeraetSchema.extend({
      timeAdminPin: z
        .string()
        .trim()
        .regex(/^\d{5}$/, "Die PIN hat fünf Ziffern."),
    }),
  ]),
});

function mitNeuemZugang(row: TseRow, neu: z.output<typeof tseZugangSchema>["neu"]): TseRow {
  if ("apiKey" in neu) {
    if (row.art !== "fiskaly") throw new LadenkasseError("Diese TSE steckt im Drucker, sie hat keinen API-Key.");
    return { ...row, ciphertext: versiegle({ ...oeffne<FiskalyZugang>(row), ...neu }) };
  }
  if (row.art !== "epson") throw new LadenkasseError("Diese TSE liegt bei fiskaly, sie hat keine Adresse.");
  const { timeAdminPin, ...angaben } = neu;
  return { ...row, angaben: angaben satisfies TseAngaben, ciphertext: versiegle({ ...oeffne<EpsonZugang>(row), timeAdminPin }) };
}

export async function aendereTseZugang(actor: string, input: z.input<typeof tseZugangSchema>, jetzt = new Date()): Promise<void> {
  const { id, neu } = tseZugangSchema.parse(input);
  const bisher = await ladeTse(id);
  if (bisher.stand !== "bereit") throw new LadenkasseError("Diese TSE ist noch nicht eingerichtet.");
  const tse = mitNeuemZugang(bisher, neu);
  const uhr = laufendeUhr(jetzt);
  const verbindung = verbindungZu(tse, { uhr });
  const stand = await verbindung.stand();
  if (stand.seriennummer !== bisher.seriennummer || stand.schluessel !== bisher.schluessel)
    throw new LadenkasseError("Dahinter steckt eine andere TSE. Richte sie als neue ein und wechsle die Kasse dorthin.");
  pruefeEchtheit(stand);
  const kassen = await db
    .select({ id: ladenkassen.id, tseKennung: ladenkassen.tseKennung, seriennummer: ladenkassen.seriennummer })
    .from(ladenkassen)
    .where(and(eq(ladenkassen.tseId, id), isNull(ladenkassen.ausserBetriebAm)));
  for (const kasse of kassen) {
    await verbindung.pruefeZugang?.(kasse.seriennummer);
    // Bei fiskaly kann jemand die Kasse abgemeldet haben; im Drucker braucht das Anmelden die Admin-PIN
    if (tse.art === "fiskaly") await verbindung.meldeKasseAn({ id: kasse.tseKennung, seriennummer: kasse.seriennummer });
    await signiereZurPruefung({ actor, tse, verbindung, kasse, anlass: "zugang", uhr });
  }
  await withActor(actor, (tx) => tx.update(ladenkasseTse).set({ angaben: tse.angaben, ciphertext: tse.ciphertext }).where(eq(ladenkasseTse.id, id)));
  // Was wegen des alten Zugangs liegen blieb, bekommt jetzt seinen Beleg; scheitert das, sagt es der nächste Verkauf
  for (const kasse of kassen) await setzeFort({ id: actor, name: "" }, kasse.id, jetzt).catch(() => undefined);
}
