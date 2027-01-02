import type { Cents } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { ladenkasseKartengeraete, ladenkasseKartenzahlungen } from "../../../db/openbuch/ladenkasse-karte.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { LadenkasseError } from "../fehler.ts";
import { anbieterZu } from "./anbieter.ts";
import { geltendeKartenzahlung, type KartengeraetRow, type KartenzahlungRow, ladeKartenzahlung } from "./lesen.ts";

/* Fragt den Anbieter, wie eine Kartenzahlung ausging, und hält das Ergebnis fest. Was er nicht weiß, entscheidet nur ein Mensch am Gerät */

export interface Kartenergebnis {
  id: string;
  vorgangId: string;
  betrag: Cents;
  stand: "laeuft" | "unklar" | "bezahlt" | "gescheitert";
  /** Was der Kassierer wissen muss; leer, solange alles normal läuft */
  hinweis: string;
}

const OHNE_ANTWORT = "Ob das Gerät den Betrag bekommen hat, ist unklar. Sieh auf das Gerät.";

const alsErgebnis = (z: KartenzahlungRow, stand: Kartenergebnis["stand"] = z.stand, hinweis = z.grund): Kartenergebnis => ({
  id: z.id,
  vorgangId: z.vorgangId,
  betrag: z.betrag,
  stand,
  hinweis,
});

export async function ladeMitGeraet(id: string): Promise<{ zahlung: KartenzahlungRow; geraet: KartengeraetRow }> {
  const [row] = await db
    .select({ zahlung: ladenkasseKartenzahlungen, geraet: ladenkasseKartengeraete })
    .from(ladenkasseKartenzahlungen)
    .innerJoin(ladenkasseKartengeraete, eq(ladenkasseKartengeraete.id, ladenkasseKartenzahlungen.geraetId))
    .where(eq(ladenkasseKartenzahlungen.id, id));
  if (!row) throw new LadenkasseError("Diese Kartenzahlung gibt es nicht.");
  return row;
}

/** Hält das Ende fest. War ein anderer schneller, gilt dessen Ergebnis */
export async function beendeKartenzahlung(
  actor: string,
  id: string,
  ende: { stand: "bezahlt" | "gescheitert"; grund?: string; entschiedenVon?: string },
  jetzt = new Date(),
): Promise<Kartenergebnis> {
  const z = ladenkasseKartenzahlungen;
  await withActor(actor, (tx) =>
    tx
      .update(z)
      .set({ stand: ende.stand, grund: ende.grund ?? "", entschiedenVon: ende.entschiedenVon ?? null, beendetAm: jetzt })
      .where(and(eq(z.id, id), eq(z.stand, "laeuft"))),
  );
  return alsErgebnis((await ladeKartenzahlung(id))!);
}

export async function klaere(actor: string, id: string, jetzt = new Date()): Promise<Kartenergebnis> {
  const { zahlung, geraet } = await ladeMitGeraet(id);
  if (zahlung.stand !== "laeuft") return alsErgebnis(zahlung);
  const anbieter = anbieterZu(geraet);
  if (!zahlung.kennung) {
    if (!anbieter.ohneKennungNichtGestartet) return alsErgebnis(zahlung, "unklar", OHNE_ANTWORT);
    return beendeKartenzahlung(actor, id, { stand: "gescheitert", grund: "Der Betrag ist nicht am Gerät angekommen." }, jetzt);
  }
  // Ein Fehler beim Nachfragen sagt nichts über die Zahlung
  const stand = await anbieter
    .stand({ kennung: zahlung.kennung, betrag: zahlung.betrag })
    .catch((error: unknown) => ({ stand: "unklar" as const, hinweis: fehlertext(error) }));
  if (stand.stand === "laeuft" || stand.stand === "unklar") return alsErgebnis(zahlung, stand.stand, stand.hinweis);
  return beendeKartenzahlung(actor, id, stand, jetzt);
}

/** Vor dem Tagesabschluss: Hat ein liegengebliebener Verkauf eine Kartenzahlung, muss feststehen, wie sie ausging */
export async function klaereVerkauf(actor: string, vorgangId: string, jetzt = new Date()): Promise<Cents | null> {
  const offen = await geltendeKartenzahlung(vorgangId);
  if (!offen) return null;
  const { stand, betrag } = await klaere(actor, offen.id, jetzt);
  if (stand === "gescheitert") return null;
  if (stand !== "bezahlt")
    throw new LadenkasseError("An der Kasse ist eine Kartenzahlung offen, und ihr Ausgang steht nicht fest. Öffne den Verkauf und kläre sie dort.");
  return betrag;
}
