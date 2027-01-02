import { type Entscheidung, type ImportBatch, type KartenBuchung, type KartenFrage, type PspBewegung, pspLieferung } from "@haben/import";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { berlinTimestamp } from "../bank/index.ts";
import type { Fenster, Lieferung } from "./adapter.ts";
import { type Bestand, pflegeAnfangsbestand } from "./karten-anfang.ts";
import { type KartenKonto, merkeBuchungen, merkeKonto, type Quelle, seitdemBeantwortet } from "./karten-stand.ts";
import { ZahlungsdienstleisterError } from "./psp-error.ts";

/*
 * Lieferung eines Abrufs bei einem Kartenanbieter: Belegte Buchungen gehen ins Konto, die übrigen warten sichtbar mit ihrem Grund und
 * halten den Zeitraum offen, bis jemand antwortet.
 */

export type KartenAbruf = Fenster & { accountId: string; now: Date };
type Buchung = KartenBuchung & { unterschied?: number | null };

export interface KartenLauf<B extends Buchung> {
  anbieter: { provider: "pleo" | "pliant"; name: string };
  abruf: KartenAbruf;
  /** Stand vor diesem Abruf */
  stand: KartenKonto | null;
  /** Erster gewählter Tag */
  start: string;
  buchungen: readonly B[];
  entscheidungen: ReadonlyMap<string, Entscheidung>;
  bewegung: (buchung: B, entscheidung: Extract<Entscheidung, { ergebnis: "gebucht" }>) => PspBewegung;
  frage: KartenFrage | null;
  /** Was sich das Konto zusätzlich merkt */
  merken: Parameters<typeof merkeKonto>[2];
  bestand: Pick<Bestand, "guthaben" | "davor">;
  hinweise: string[];
  /** Nach den Umsätzen, etwa die Belege dazu; gibt Meldungen zurück */
  danach?: (actor: string) => Promise<string[]>;
}

const wartetText = (anzahl: number, name: string) =>
  `${anzahl === 1 ? "Eine Buchung wartet" : `${anzahl} Buchungen warten`} auf deine Antwort, bevor OpenBuch sie übernimmt: auf der Seite „Bank“ bei ${name}.`;

export function kartenLieferung<B extends Buchung>(lauf: KartenLauf<B>): Lieferung {
  const { anbieter, abruf, stand, start, buchungen, entscheidungen, frage } = lauf;
  const { accountId, dateFrom, dateTo, now } = abruf;
  const quelle: Quelle = { anbieter: anbieter.provider, konto: accountId };
  const wartend = buchungen.filter((b) => entscheidungen.get(b.id)?.ergebnis === "wartet");
  const bewegungen = buchungen.flatMap((b) => {
    const e = entscheidungen.get(b.id);
    return e?.ergebnis === "gebucht" ? [lauf.bewegung(b, e)] : [];
  });
  const unklar = buchungen.flatMap((b): ImportBatch["unsupported"] => {
    const e = entscheidungen.get(b.id);
    if (!e || e.ergebnis === "gebucht") return [];
    return [
      { sourceEventId: b.id, ...(b.tag ? { bookingDate: b.tag } : {}), reason: e.grund, ...(e.ergebnis === "ausgelassen" ? { final: true as const } : {}) },
    ];
  });
  const { batch, statement, eventOf } = pspLieferung({
    ...{
      ...anbieter,
      accountId,
      dateFrom,
      dateTo,
      fetchedAt: berlinTimestamp(now),
      fetchId: `${anbieter.provider}-${dateFrom}-${now.toISOString()}`,
      bewegungen,
      unklar,
    },
  });
  const offenSeit = wartend.flatMap((b) => b.tag ?? []).sort()[0] ?? null;

  const merke = async (tx: Tx) => {
    await merkeBuchungen(tx, quelle, buchungen, entscheidungen, now);
    await merkeKonto(tx, quelle, { ...lauf.merken, frage, ersterTag: start });
  };
  return {
    input: { batch, statement, eventOf, abWann: start },
    inhalt: statement.transactions,
    eintraege: bewegungen.length + unklar.length,
    hinweise: [...lauf.hinweise, ...(wartend.length > 0 ? [wartetText(wartend.length, anbieter.name)] : [])],
    meldungen: frage ? [] : [...new Set(wartend.map((b) => (entscheidungen.get(b.id) as { grund: string }).grund))],
    leer: bewegungen.length === 0 && wartend.length === 0,
    offenSeit,
    ...(bewegungen.length === 0 && wartend.length > 0
      ? {
          rueckfrage: (actor: string) =>
            withActor(actor, async (tx) => {
              if (!(await seitdemBeantwortet(tx, quelle, stand))) await merke(tx);
            }),
        }
      : {}),
    vorSpeichern: async (tx) => {
      if (await seitdemBeantwortet(tx, quelle, stand))
        throw new ZahlungsdienstleisterError("Während des Abrufs kam eine Antwort zur Richtung der Beträge; übernommen ist nichts. Rufe noch einmal ab.");
    },
    gespeichert: async (actor, bankAccountId) => {
      const meldungen = await withActor(actor, async (tx) => {
        // Eine Antwort eben nach dem Speichern: Ihr eigener Abruf rechnet mit ihr und holt das hier nach
        if (await seitdemBeantwortet(tx, quelle, stand)) return [];
        // Erst der alte Stand: Ob der Anfangsbestand von OpenBuch ist und ob der erste Tag zurückging, steht dort
        const texte = await pflegeAnfangsbestand(tx, actor, quelle, stand, bankAccountId, {
          ...lauf.bestand,
          name: anbieter.name,
          von: start,
          wartetAb: offenSeit,
        });
        await merke(tx);
        return texte;
      });
      return [...meldungen, ...((await lauf.danach?.(actor)) ?? [])];
    },
  };
}
