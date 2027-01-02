import { addDays } from "@haben/core";
import { type ImportBatch, type KartenBuchung, pspLieferung } from "@haben/import";
import { and, eq } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { db, schema } from "../../db/index.ts";
import { ereignis } from "../../db/openbuch/karten.ts";
import { fehlertext } from "../../fehlertext.ts";
import { abrufAb, berlinTimestamp, nimmAbrufZurueck } from "../bank/index.ts";
import { belegeNachNeuemLesen } from "../belege/index.ts";
import type { Fenster, Lieferung } from "./adapter.ts";
import { pflegeAnfangsbestand } from "./karten-anfang.ts";
import { kartenMeldungen } from "./karten-ansicht.ts";
import { type Ausgang, type KartenAnbieter, type KartenLauf, rechneKarten, VORLAUF_TAGE } from "./karten-lauf.ts";
import {
  alsImportquelle,
  alsZeile,
  bestaetige,
  kartenStand,
  type KartenKonto,
  merkeKonto,
  merkeZeilen,
  offenAb,
  type Quelle,
  vergissVerschwundene,
  zweifleAn,
} from "./karten-stand.ts";

/*
 * Abruf eines Kartenanbieters, für alle gleich. karten-lauf.ts rechnet, was im Konto stehen soll; hier kommt es hinein: Anderes geht
 * zurück, der Anfangsbestand wird neu gerechnet, und was wartet, steht mit seinem Grund da. Denselben Weg geht ein früherer erster Tag.
 */

export type KartenFenster = Fenster & { accountId: string; now: Date };

/** Der gewählte erste Tag, aber nie später als der bisherige und nicht hinter Umsätze aus einer Datei oder von Hand */
async function ersterTag(quelle: Quelle, stand: KartenKonto | null, dateFrom: string): Promise<{ start: string; hinweise: string[] }> {
  const c = schema.pspConnections;
  const [verbindung] = await db
    .select({ ab: c.abrufStart, kontoId: c.bankAccountId })
    .from(c)
    .where(and(eq(c.provider, quelle.anbieter), eq(c.accountId, quelle.konto)));
  const gewaehlt = verbindung?.ab ?? dateFrom;
  const moeglich = verbindung?.kontoId ? await abrufAb(db, alsImportquelle(quelle), verbindung.kontoId, gewaehlt) : gewaehlt;
  const start = [moeglich, stand?.ersterTag ?? moeglich].sort()[0]!;
  return {
    start,
    hinweise: start > gewaehlt ? [`Der Abruf beginnt am ${formatDate(start)}: Bis zum Tag davor stehen schon andere Umsätze im Konto.`] : [],
  };
}

const UNKLAR = "Ob das Geld hinaus- oder hereinging, zeigt das Guthaben noch nicht.";

/** Ein Betrag, den der Anbieter so nicht nannte, bleibt am Umsatz erkennbar */
const markiert = ({ b, antwort, betrag }: Ausgang) => antwort !== null && Math.abs(betrag!) !== Math.abs(b.genannt ?? 0);

function bewegungen({ ausgaenge, bekannte }: KartenLauf) {
  return [...ausgaenge, ...bekannte].flatMap((a) => {
    if (!a.betrag || a.grund) return [];
    const { text, ...rest } = a.bewegung(a.betrag);
    return [{ ...rest, id: ereignis(a.b.id, a.lesung), text: markiert(a) ? `${text} · Betrag von Hand eingetragen` : text }];
  });
}

export async function kartenAbruf<B extends KartenBuchung>(
  anbieter: KartenAnbieter<B>,
  { accountId, dateFrom, dateTo, now }: KartenFenster,
  danach: (actor: string, start: string, belegeBis: Date | null) => Promise<string[]> = async () => [],
): Promise<Lieferung> {
  const { provider, name } = anbieter;
  const quelle: Quelle = { anbieter: provider, konto: accountId };
  const stand = await kartenStand(quelle);
  const { start, hinweise } = await ersterTag(quelle, stand, dateFrom);
  const ab = addDays(start, -VORLAUF_TAGE);
  const weiterZurueck = !stand?.ersterTag || start < stand.ersterTag;
  const tage = { ab, fern: [ab, addDays(dateTo, -VORLAUF_TAGE)].sort()[1]!, start, bis: dateTo };
  const rechne = async (von: string): Promise<KartenLauf> => {
    const ergebnis = await rechneKarten(anbieter, quelle, stand, von, tage);
    return ergebnis.brauchtAb < von ? rechne(ergebnis.brauchtAb) : ergebnis;
  };
  const lauf = await rechne(weiterZurueck ? ab : [dateFrom, (await offenAb(quelle)) ?? dateFrom].sort()[0]!);

  const wartend = lauf.ausgaenge.filter((a) => a.betrag === null);
  const unklar = wartend.map(({ b, grund }): ImportBatch["unsupported"][number] => ({
    ...{ sourceEventId: b.id, reason: grund || UNKLAR },
    ...(b.tag ? { bookingDate: b.tag } : {}),
  }));
  const umsaetze = bewegungen(lauf);
  const { batch, statement, eventOf } = pspLieferung({
    ...{ provider, name, accountId, dateFrom, dateTo, bewegungen: umsaetze, unklar },
    ...{ fetchedAt: berlinTimestamp(now), fetchId: `${provider}-${dateFrom}-${now.toISOString()}` },
  });
  const fruehestes = wartend.flatMap((a) => a.b.tag ?? []).sort()[0];
  const belegeBis = weiterZurueck ? null : (stand?.belegeBis ?? null);
  const erstes = stand?.erstesAm ?? (lauf.guthaben === null ? null : now);

  return {
    ...{ input: { batch, statement, eventOf, abWann: start }, inhalt: statement.transactions, eintraege: umsaetze.length + wartend.length },
    ...{ hinweise, meldungen: [], leer: umsaetze.length === 0, wartet: wartend.length > 0 },
    offenSeit: fruehestes ? [fruehestes, start].sort()[1]! : null,
    vorSpeichern: async (tx, actor, kontoId) => {
      await tx.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(eq(schema.bankAccounts.id, kontoId)).for("update");
      await nimmAbrufZurueck(tx, actor, alsImportquelle(quelle), lauf.zurueck);
      await merkeZeilen(tx, [
        ...lauf.davor.map(({ b, z }) => alsZeile(quelle, b, { stand: "davor", gesehenAm: z?.gesehenAm ?? erstes ?? now })),
        ...lauf.ausgaenge.map(({ b, z, imErsten, betrag, grund, antwort, vorlaeufig, lesung }) =>
          alsZeile(quelle, b, {
            stand: betrag === null || grund ? "wartet" : betrag === 0 ? "ausgelassen" : "gebucht",
            ...{ betrag, grund, antwort, vorlaeufig, lesung, gesehenAm: z?.gesehenAm ?? (imErsten ? (erstes ?? now) : now) },
          }),
        ),
      ]);
      await bestaetige(tx, quelle, lauf.bestaetigt);
      await vergissVerschwundene(tx, quelle, lauf.von, new Set([...lauf.davor, ...lauf.ausgaenge].map((e) => e.b.id)));
      await merkeKonto(tx, quelle, {
        ...{ lesarten: [...lauf.lesarten], ersterTag: start, belegeBis },
        ...(lauf.guthaben === null ? {} : { saldo: lauf.guthaben, saldoAm: now }),
        ...(stand?.erstesAm || lauf.guthaben === null ? {} : { erstesGuthaben: lauf.guthaben, erstesAm: now }),
      });
      if (stand && lauf.lesarten.length === 1 && !stand.lesarten.includes(lauf.lesarten[0]!)) await zweifleAn(tx, quelle);
      return pflegeAnfangsbestand(tx, actor, quelle, kontoId, name);
    },
    gespeichert: async (actor, kontoId) => {
      const belege = await belegeNachNeuemLesen(actor, provider).then(
        () => [],
        (error: unknown) => [`Belege hängen noch am zurückgenommenen Umsatz, der nächste Abruf versucht es wieder: ${fehlertext(error)}`],
      );
      return [...(await kartenMeldungen(quelle, name, kontoId)), ...belege, ...(await danach(actor, start, belegeBis))];
    },
  };
}
