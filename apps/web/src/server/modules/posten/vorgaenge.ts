import {
  EINBEHALT_KATEGORIEN,
  entgeltName,
  formatEuro,
  gewinnermittlungAmTag,
  inCents,
  POSTEN_ARTEN,
  POSTEN_VORGANG_KEYS,
  type PostenArt,
  postenOffen,
  type PostenVorgang,
  vorgaengeFuer,
  vorgangBetrag,
  vorgangPosting,
} from "@haben/core";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { postenBewegungen } from "../../db/openbuch/posten.ts";
import { openBooks, post, postReversalOf } from "../buchhaltung/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { postenBestand } from "./bestand.ts";
import { ladePosten, postenBewegung } from "./buchung.ts";
import { PostenError } from "./fehler.ts";

/* Eigene Buchungen ohne Geldbewegung: einen Teil der Kaution einbehalten, Zinsen dem Darlehen zuschreiben */

export const vorgangSchema = z.object({
  postenId: z.uuid(),
  vorgang: z.enum(POSTEN_VORGANG_KEYS),
  datum: z.iso.date(),
  betrag: inCents(z.number().int().min(1, "Der Betrag fehlt.").max(100_000_000_00)),
  kategorie: z.enum(EINBEHALT_KATEGORIEN as [(typeof EINBEHALT_KATEGORIEN)[number], ...typeof EINBEHALT_KATEGORIEN]).optional(),
  text: z.string().trim().max(300).default(""),
});

const vorgangText = (art: PostenArt, vorgang: PostenVorgang): string =>
  vorgang === "einbehalt" ? "Einbehalten" : `${entgeltName(art)} ${art === "stilleBeteiligung" ? "gutgeschrieben" : "zugeschrieben"}`;

export async function vorgangBuchen(actor: string, eingabe: z.input<typeof vorgangSchema>, heute: string): Promise<{ id: string }> {
  const a = vorgangSchema.parse(eingabe);
  if (a.datum > heute) throw new PostenError("Das Datum liegt in der Zukunft.");
  return withActor(actor, async (tx) => {
    const posten = await ladePosten(tx, a.postenId);
    const bilanz = gewinnermittlungAmTag(await loadCompany(tx), a.datum) === "bilanz";
    if (!vorgaengeFuer(posten.art, bilanz).includes(a.vorgang)) throw new PostenError("Das gibt es bei dieser Art von Posten nicht.");
    if (a.vorgang === "einbehalt" && a.text.length < 3) throw new PostenError("Schreib dazu, wofür der Betrag einbehalten wird.");
    const { bestand } = await postenBestand(posten.id, tx);
    const offen = postenOffen(posten.art, bestand);
    if (a.vorgang === "einbehalt" && a.betrag > offen) throw new PostenError(`Offen sind ${formatEuro(offen)}.`);
    const books = await openBooks(tx);
    const was = vorgangText(posten.art, a.vorgang);
    const text = a.text || was;
    const journalEntryId = await post(tx, books, {
      date: a.datum,
      description: `${posten.bezeichnung} · ${was}${a.text ? `: ${a.text}` : ""}`,
      sourceType: "posten",
      sourceId: posten.id,
      lines: vorgangPosting(posten, a, books.kontenrahmen),
    });
    await postenBewegung(tx, { postenId: posten.id }, { journalEntryId, datum: a.datum, betrag: vorgangBetrag(posten, a), text });
    return { id: journalEntryId };
  });
}

/** Hebt eine eigene Buchung mit einer Gegenbuchung am selben Tag auf */
export async function vorgangStornieren(actor: string, bewegungId: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const b = postenBewegungen;
    const [zeile] = await tx
      .select()
      .from(b)
      .where(and(eq(b.id, bewegungId), isNull(b.reversesId)));
    if (!zeile?.journalEntryId) throw new PostenError("Die Buchung gibt es nicht.");
    const posten = await ladePosten(tx, zeile.postenId);
    if (posten.art === "reisekosten") throw new PostenError("Reisekosten stornierst du an der Reise.");
    const [schon] = await tx.select({ id: b.id }).from(b).where(eq(b.reversesId, bewegungId));
    if (schon) throw new PostenError("Die Buchung ist schon storniert.");
    // Zugeschriebene Zinsen, die schon zurückgezahlt sind, hebt erst die Zahlung auf
    const danach = (await postenBestand(posten.id, tx)).bestand - zeile.betrag!;
    const { seite } = POSTEN_ARTEN[posten.art];
    if (seite === "verbindlichkeit" ? danach < 0 : danach > 0) throw new PostenError("Davon ist schon etwas zurückgezahlt. Hebe zuerst die Zahlung auf.");
    const journalEntryId = await postReversalOf(tx, await openBooks(tx), zeile.journalEntryId);
    await postenBewegung(
      tx,
      { postenId: posten.id },
      { journalEntryId, datum: zeile.datum!, betrag: -zeile.betrag!, text: `Storno: ${zeile.text}`, reversesId: zeile.id },
    );
  });
}
