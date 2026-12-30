import { arbeitsweg, arbeitswegBuchung, type ArbeitswegMethode, ACCOUNTS, isEinzelunternehmen, kalenderjahrZeitraum } from "@haben/core";
import { eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { arbeitswegJahre } from "../../db/openbuch/arbeitsweg.ts";
import { openBooks, post, postReversalOf } from "../buchhaltung/index.ts";
import { loadCostCenterCodes } from "../kostenstellen/index.ts";
import { type WegeBuchung, wegeBuchungSchema } from "./eingabe.ts";
import { ArbeitswegError } from "./fehler.ts";
import type { WegeFahrzeug } from "./fahrzeuge.ts";
import { monateDesFahrzeugs, verweisAuf } from "./lesen.ts";
import { fahrzeugImJahr, sperreWege } from "./speichern.ts";

/* Buchung der Wege eines Jahres zum 31.12. und ihr Storno, je eine Buchung und eine Zeile in openbuch_arbeitsweg_jahre */

function methodeVon({ entnahme }: WegeFahrzeug, { gesamtkosten, km }: Pick<WegeBuchung, "gesamtkosten" | "km">): ArbeitswegMethode {
  if (entnahme) return { art: "listenpreis", entnahmeJeMonat: entnahme.jeMonat, entnahmeImJahr: entnahme.imJahr, gesamtkosten };
  if (gesamtkosten === null || !km) throw new ArbeitswegError("Trag die Kosten des Fahrzeugs und die gefahrenen Kilometer ein.");
  if (km.wege > km.gesamt) throw new ArbeitswegError("Die Wege können nicht länger sein als alle Fahrten zusammen.");
  return { art: "kosten", gesamtkosten, kmWege: km.wege, kmGesamt: km.gesamt };
}

async function mitKostenstellen(tx: Tx, { art, id }: WegeFahrzeug) {
  if (art !== "anlage") return {};
  const [anlage] = await tx.select().from(schema.assets).where(eq(schema.assets.id, id));
  return anlage ? loadCostCenterCodes(tx, anlage, { allowArchived: true }) : {};
}

export async function wegeBuchen(actor: string, eingabe: WegeBuchung, heute: string): Promise<{ id: string }> {
  const { fahrzeug: wahl, jahr, gesamtkosten, km, gezeigt } = wegeBuchungSchema.parse(eingabe);
  const { bis } = kalenderjahrZeitraum(jahr);
  if (heute < bis) throw new ArbeitswegError(`Die Wege ${jahr} lassen sich ab dem 31.12.${jahr} buchen, wenn alle Tage feststehen.`);
  return withActor(actor, async (tx) => {
    await sperreWege(tx);
    const books = await openBooks(tx);
    if (!isEinzelunternehmen(books.rechtsform) && books.rechtsform !== "gbr")
      throw new ArbeitswegError("In GmbH und UG sind die Wege Arbeitslohn und gehören in die Lohnabrechnung.");
    const fahrzeug = await fahrzeugImJahr(tx, wahl, jahr);
    if (fahrzeug.offen) throw new ArbeitswegError(`Buche zuerst AfA und Privatnutzung ${jahr} von „${fahrzeug.name}“ unter Anlagen.`);
    const monate = await monateDesFahrzeugs(tx, wahl, jahr);
    const methode = methodeVon(fahrzeug, { gesamtkosten, km });
    const e = arbeitsweg(jahr, monate, methode);
    if (e.kosten === 0) throw new ArbeitswegError(`Für ${jahr} gibt es keine Wege zu buchen.`);
    if (e.kosten !== gezeigt.kosten || e.abziehbar !== gezeigt.abziehbar || e.entnahmeMinderung !== gezeigt.entnahmeMinderung)
      throw new ArbeitswegError("Die Beträge haben sich inzwischen geändert. Gebucht wurde nichts. Lade die Seite neu und prüfe sie noch einmal.");
    const id = crypto.randomUUID();
    const kostenstellen = await mitKostenstellen(tx, fahrzeug);
    const privat = ACCOUNTS[books.kontenrahmen].privatentnahmen;
    const journalEntryId = await post(tx, books, {
      date: bis,
      description: `Wege zwischen Wohnung und Betriebsstätte ${jahr} · ${fahrzeug.name}`,
      sourceType: "arbeitsweg",
      sourceId: id,
      lines: arbeitswegBuchung(e, books.kontenrahmen).map((z) => (z.account === privat ? z : { ...z, ...kostenstellen })),
    });
    const { kosten, pauschale, abziehbar, nichtAbziehbar, entnahmeMinderung } = e;
    await tx.insert(arbeitswegJahre).values({
      id,
      ...verweisAuf(wahl),
      jahr,
      methode: methode.art,
      monate,
      entnahmeJeMonat: fahrzeug.entnahme?.jeMonat ?? null,
      gesamtkosten,
      kmWege: methode.art === "kosten" ? methode.kmWege : null,
      kmGesamt: methode.art === "kosten" ? methode.kmGesamt : null,
      kosten,
      pauschale,
      abziehbar,
      nichtAbziehbar,
      entnahmeMinderung,
      journalEntryId,
    });
    return { id };
  });
}

/** Hebt die Buchung eines Jahres mit Gegenbuchung und Gegenzeile auf; danach lassen sich die Monate wieder ändern */
export async function wegeStornieren(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    await sperreWege(tx);
    const [zeile] = await tx.select().from(arbeitswegJahre).where(eq(arbeitswegJahre.id, id));
    if (!zeile || zeile.reversesId) throw new ArbeitswegError("Die Buchung gibt es nicht.");
    const [schon] = await tx.select({ id: arbeitswegJahre.id }).from(arbeitswegJahre).where(eq(arbeitswegJahre.reversesId, id));
    if (schon) throw new ArbeitswegError("Die Buchung ist schon storniert.");
    const { createdAt: _, kosten, pauschale, abziehbar, nichtAbziehbar, entnahmeMinderung, ...uebrige } = zeile;
    const neueId = crypto.randomUUID();
    const journalEntryId = await postReversalOf(tx, await openBooks(tx), zeile.journalEntryId, neueId);
    await tx.insert(arbeitswegJahre).values({
      ...uebrige,
      id: neueId,
      kosten: -kosten,
      pauschale: -pauschale,
      abziehbar: -abziehbar,
      nichtAbziehbar: -nichtAbziehbar,
      entnahmeMinderung: -entnahmeMinderung,
      journalEntryId,
      reversesId: id,
    });
  });
}
