import type { Cents } from "@haben/core";
import type { Entscheidung, KartenBuchung } from "./karten-lesart.ts";

/*
 * Antworten zu einzelnen Buchungen gegen das Guthaben: Was wartende Buchungen zusammen daran änderten, steht schon fest, bevor jemand
 * antwortet. Passt eine Antwort nicht dazu, obwohl eine andere passte, wartet die Buchung weiter.
 */

/** Wartende Buchungen und was sie zusammen am Guthaben änderten */
export interface OffeneProbe {
  rest: Cents;
  ids: string[];
}

/** Mehr Buchungen ergäben zu viele Möglichkeiten */
const HOECHSTENS = 16;

/** Ergeben diese Buchungen den Betrag, jede in der passenden Richtung? */
function erreichbar(buchungen: readonly Cents[], ziel: Cents): boolean {
  // let: alle Summen, die mit den Buchungen bis hierher möglich sind
  let summen = new Set<Cents>([0]);
  for (const betrag of buchungen) summen = new Set([...summen].flatMap((s) => [s + betrag, s - betrag]));
  return summen.has(ziel);
}

const summe = (werte: readonly Cents[]) => werte.reduce((s, w) => s + w, 0);

/** Hält fest, was die wartenden unter den neuen Buchungen zusammen bewegt haben; null, wenn es keine gibt oder einer der Betrag fehlt */
export function offeneProbe(neue: readonly KartenBuchung[], entscheidungen: ReadonlyMap<string, Entscheidung>, unterschied: Cents): OffeneProbe | null {
  const mit = neue.map((b) => ({ b, e: entscheidungen.get(b.id)! }));
  const wartend = mit.filter(({ e }) => e.ergebnis === "wartet");
  if (wartend.length === 0 || wartend.some(({ b }) => b.genannt === null) || mit.some(({ e }) => e.ergebnis === "ausgelassen")) return null;
  return { rest: unterschied - summe(mit.flatMap(({ e }) => (e.ergebnis === "gebucht" ? e.betrag : []))), ids: wartend.map(({ b }) => b.id) };
}

/** Können die wartenden Buchungen ergeben, was das Guthaben zeigt? */
export const loesbar = ({ rest, ids }: OffeneProbe, karten: ReadonlyMap<string, KartenBuchung>): boolean =>
  ids.length > HOECHSTENS ||
  erreichbar(
    ids.map((id) => Math.abs(karten.get(id)?.genannt ?? 0)),
    rest,
  );

export interface Probenergebnis {
  /** Was sich nach der Probe ändert: Das Guthaben belegt alle Antworten, oder es widerspricht ihnen */
  entscheidungen: [id: string, entscheidung: Entscheidung][];
  /** Weiter offen, solange eine Buchung wartet */
  offen: OffeneProbe | null;
  /** Was sich am Guthaben änderte, ohne dass die beantworteten Buchungen es ergeben können */
  unerklaert: Cents;
}

export function pruefeAntworten(
  probe: OffeneProbe,
  karten: ReadonlyMap<string, KartenBuchung>,
  entscheidungen: ReadonlyMap<string, Entscheidung>,
  uebernommen: ReadonlyMap<string, Cents>,
): Probenergebnis {
  const liste = probe.ids.flatMap((id) => {
    const [b, e] = [karten.get(id), entscheidungen.get(id)];
    return b?.genannt && e ? [{ id, betrag: Math.abs(b.genannt), e }] : [];
  });
  const erledigt: Probenergebnis = { entscheidungen: [], offen: null, unerklaert: 0 };
  // Pleo nennt eine davon nicht mehr oder anders: Dann ist nichts mehr zu vergleichen
  if (liste.length < probe.ids.length) return erledigt;
  const beantwortet = liste.flatMap(({ id, e }) => (e.ergebnis === "gebucht" ? [{ id, e }] : []));
  const uebrige = liste.filter(({ e }) => e.ergebnis !== "gebucht").map((b) => b.betrag);
  const weiter: Probenergebnis = { ...erledigt, offen: liste.some(({ e }) => e.ergebnis === "wartet") ? probe : null };
  if (beantwortet.length === 0) return weiter;
  const rest = probe.rest - summe(beantwortet.map(({ e }) => e.betrag));
  if (uebrige.length > HOECHSTENS) return weiter;
  if (erreichbar(uebrige, rest))
    return uebrige.length > 0 ? weiter : { ...erledigt, entscheidungen: beantwortet.map(({ id, e }) => [id, { ...e, beleg: "guthaben" }]) };
  const neue = beantwortet.filter(({ id }) => !uebernommen.has(id));
  const andersMoeglich =
    liste.length <= HOECHSTENS &&
    erreichbar(
      liste.map((b) => b.betrag),
      probe.rest,
    );
  if (!andersMoeglich || neue.length === 0) return { ...weiter, unerklaert: weiter.offen ? 0 : rest };
  const grund = "Deine Antwort passt nicht dazu, wie sich das Guthaben verändert hat.";
  return { ...erledigt, offen: probe, entscheidungen: neue.map(({ id }) => [id, { ergebnis: "wartet", braucht: "einzeln", grund }]) };
}
