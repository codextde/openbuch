import { UEBERWEISUNGSZWECK_MAX } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { topfUeberweisungen } from "../../db/openbuch/toepfe.ts";
import { sperreTopf } from "../liquiditaet/index.ts";
import { umbuchungVorbereitenIn } from "./vorbereiten.ts";
import { ZahlungError } from "./zahlung-error.ts";

export const topfUeberweisungSchema = z.object({ topfId: z.uuid(), vonKontoId: z.uuid() });

/**
 * Legt den Stand eines Topfs als vorbereitete Umbuchung aufs Rücklagekonto unter „Überweisungen“. Hinaus geht sie wie jede
 * andere erst, wenn eine Person sie sendet oder die Datei hochlädt. Der Topf bleibt gesperrt, bis sie dasteht: Zwei Klicks
 * oder zwei Personen bereiten sie nur einmal vor.
 */
export async function topfUeberweisungVorbereiten(actor: string, { topfId, vonKontoId }: z.output<typeof topfUeberweisungSchema>): Promise<string> {
  return withActor(actor, async (tx) => {
    const { name, kontoId, frei, unterwegs } = await sperreTopf(tx, topfId);
    if (frei <= 0) throw new ZahlungError(unterwegs > 0 ? "Für diesen Topf ist schon eine Überweisung vorbereitet oder unterwegs." : "Der Topf ist leer.");
    if (!kontoId) throw new ZahlungError("Wähl beim Topf ein eigenes Konto mit IBAN, auf das überwiesen wird.");
    if (kontoId === vonKontoId) throw new ZahlungError("Wähle ein anderes Konto als das Rücklagekonto.");
    const id = await umbuchungVorbereitenIn(tx, actor, {
      ...{ vonKontoId, nachKontoId: kontoId, betrag: frei, faellig: null, notiz: "" },
      zweck: `Rücklage ${name}`.slice(0, UEBERWEISUNGSZWECK_MAX),
    });
    await tx.insert(topfUeberweisungen).values({ ueberweisungId: id, topfId });
    return id;
  });
}

/** Eine wieder geöffnete Überweisung gehört zum selben Topf wie die beendete: Sonst böte er eine zweite an und leerte sich nie */
export async function topfUebernehmen(tx: Tx, von: string, nach: string): Promise<void> {
  const t = topfUeberweisungen;
  const [alt] = await tx.select({ topfId: t.topfId }).from(t).where(eq(t.ueberweisungId, von));
  if (alt) await tx.insert(t).values({ ueberweisungId: nach, topfId: alt.topfId });
}
