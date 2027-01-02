import { type Cents, formatEuro } from "@haben/core";
import { and, inArray, sql } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { inBloecken } from "../../db/in-bloecken.ts";
import { kartenBuchungen } from "../../db/openbuch/karten.ts";
import { today } from "../../today.ts";
import { kartenAnsicht } from "./karten-ansicht.ts";
import { dieBuchungen, istVonHand, kartenStand, type KartenZeile, type Quelle, unerklaert, vonHandId } from "./karten-stand.ts";
import { ZahlungsdienstleisterError } from "./psp-error.ts";

/*
 * Entscheidungen zu Buchungen eines Kartenkontos. Hier steht nur, was ein Mensch will; ins Konto bringt es der nächste Abruf, der es am
 * Guthaben prüft und zurücknimmt, was anders darin steht (karten-lauf.ts).
 */

export interface KartenEntscheidung {
  id: string;
  /** Betrag im Konto, Eingang positiv; 0 heißt nicht übernehmen */
  betrag: Cents;
}

const k = kartenBuchungen;
const GEAENDERT = "Die Umsätze haben sich geändert. Lade die Seite neu und sieh sie dir noch einmal an.";

/** Warum dieser Betrag für die Buchung nicht geht; null, wenn er geht */
function einwand(z: KartenZeile, betrag: Cents): string | null {
  if (z.stand === "davor" || (z.stand !== "wartet" && z.antwort === null)) return GEAENDERT;
  if (betrag !== 0 && z.tag === null) return "Ohne Tag kommt die Buchung nicht ins Konto. Lass sie aus und trag den Betrag von Hand ein.";
  const frei = z.genannt === null || z.bewegt !== null;
  return betrag === 0 || frei || Math.abs(betrag) === Math.abs(z.genannt!) ? null : `Der Anbieter nennt ${formatEuro(Math.abs(z.genannt!))}.`;
}

export async function entscheideBuchungen(actor: string, { anbieter, konto }: Quelle, entscheidungen: readonly KartenEntscheidung[]): Promise<void> {
  const quelle = { anbieter, konto };
  const betraege = new Map(entscheidungen.map((e) => [e.id, e.betrag]));
  await withActor(actor, async (tx) => {
    const zeilen = await inBloecken(
      [...betraege.keys()],
      (block): Promise<KartenZeile[]> =>
        tx
          .select()
          .from(k)
          .where(and(dieBuchungen(quelle), inArray(k.buchungId, block)))
          .for("update"),
    );
    if (zeilen.length < betraege.size) throw new ZahlungsdienstleisterError(GEAENDERT);
    for (const z of zeilen) {
      const fehler = einwand(z, betraege.get(z.buchungId)!);
      if (fehler) throw new ZahlungsdienstleisterError(fehler);
    }
    for (const betrag of new Set(betraege.values())) {
      const ids = zeilen.filter((z) => betraege.get(z.buchungId) === betrag).map((z) => z.buchungId);
      const eigene = ids.filter(istVonHand);
      await tx
        .update(k)
        .set({ antwort: betrag })
        .where(and(dieBuchungen(quelle), inArray(k.buchungId, ids)));
      // Mit einem selbst eingetragenen Betrag ändert sich, was er am Guthaben erklärt
      if (eigene.length > 0)
        await tx
          .update(k)
          .set({ genannt: betrag, bewegt: sql`case when ${k.bewegt} = 0 then 0 else ${k.bewegt} + ${betrag}::bigint - ${k.genannt} end` })
          .where(and(dieBuchungen(quelle), inArray(k.buchungId, eigene)));
    }
  });
}

/** Trägt einen Betrag ein, zu dem der Anbieter keine Buchung nennt. Am Umsatz steht, dass er von Hand kommt */
export async function trageFehlendesEin(
  actor: string,
  quelle: Quelle,
  kontoId: string | null,
  { id, tag, betrag, text }: { id: string; tag: string; betrag: Cents; text: string },
): Promise<void> {
  const stand = await kartenStand(quelle);
  if (!stand?.ersterTag || tag < stand.ersterTag || tag > today())
    throw new ZahlungsdienstleisterError(
      stand?.ersterTag ? `Wähle einen Tag zwischen dem ${formatDate(stand.ersterTag)} und heute.` : "Rufe das Konto zuerst ab.",
    );
  const [{ offen }, { differenz, wartend }] = await Promise.all([unerklaert(stand), kartenAnsicht(stand, kontoId)]);
  // Ersetzt der Betrag eine ausgelassene Buchung, deren Wirkung schon bekannt ist, bewegt er das Guthaben kein zweites Mal
  const bewegt = offen === 0 || wartend.some((g) => g.art === "abschnitt") ? 0 : betrag === differenz ? offen : betrag;
  const imKonto = { kind: "adjustment" as const, text: `${text} · von Hand eingetragen` };
  // Nach dem letzten Guthaben, auch wenn die Uhr inzwischen nachgestellt wurde: Im ersten steckte er nie
  const gesehenAm = new Date(Math.max(Date.now(), (stand.saldoAm?.getTime() ?? 0) + 1));
  await withActor(actor, (tx) =>
    tx
      .insert(k)
      .values({
        ...{ anbieter: quelle.anbieter, konto: quelle.konto, buchungId: vonHandId(id), stand: "wartet", tag, genannt: betrag, bewegt, antwort: betrag },
        ...{ richtung: 0, umkehrbar: false, raus: imKonto, rein: imKonto, gesehenAm },
      })
      .onConflictDoNothing(),
  );
}
