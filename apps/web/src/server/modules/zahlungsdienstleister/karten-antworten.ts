import type { Antwort, Lesart } from "@haben/import";
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { kartenBuchungen, kartenKonten } from "../../db/openbuch/karten.ts";
import { dienstleisterSaldo, dreheUmsaetze, type Hindernis, type NeueRichtung } from "../bank/index.ts";
import { anfangNachUmdrehen } from "./karten-anfang.ts";
import { dasKonto, dieBuchungen, type KartenKonto, type KartenZeileDb, type Quelle } from "./karten-stand.ts";
import { ZahlungsdienstleisterError } from "./psp-error.ts";

/*
 * Antworten zur Richtung bei Firmenkarten: die Lesart aller Beträge, eine Richtung für eine Art und eine für einzelne Buchungen. Jede
 * lässt sich ändern. Was schon im Konto steht, dreht OpenBuch dabei um; steht etwas im Weg, bleibt alles, wie es ist, und die Antwort
 * nennt, was zuerst zu lösen ist.
 */

export interface AntwortErgebnis {
  /** Diese Zuordnungen oder Verrechnungen stehen im Weg; geändert ist dann nichts */
  hindernisse: Hindernis[];
  umgedreht: number;
}

const k = kartenBuchungen;

/** Sperrt erst das Bankkonto wie ein Abruf, dann den Stand des Kartenkontos */
async function gesperrt(tx: Tx, quelle: Quelle): Promise<{ stand: KartenKonto; kontoId: string | null }> {
  const s = schema.importSources;
  const [bindung] = await tx
    .select({ kontoId: s.bankAccountId })
    .from(s)
    .where(and(eq(s.provider, quelle.anbieter), eq(s.externalAccountId, quelle.konto)));
  if (bindung) await tx.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(eq(schema.bankAccounts.id, bindung.kontoId)).for("update");
  const [stand] = await tx.select().from(kartenKonten).where(dasKonto(quelle)).for("update");
  if (!stand) throw new ZahlungsdienstleisterError("Zu diesem Konto gibt es noch keine Frage. Rufe es zuerst ab.");
  return { stand, kontoId: bindung?.kontoId ?? null };
}

const inRichtung = (z: KartenZeileDb, richtung: 1 | -1): NeueRichtung => ({
  betrag: richtung * Math.abs(z.genannt ?? 0),
  ...(richtung > 0 ? z.rein : z.raus),
});

async function umdrehen(
  tx: Tx,
  actor: string,
  quelle: Quelle,
  stand: KartenKonto,
  kontoId: string | null,
  neu: Map<string, NeueRichtung>,
): Promise<AntwortErgebnis> {
  if (!kontoId || neu.size === 0) return { hindernisse: [], umgedreht: 0 };
  const ergebnis = await dreheUmsaetze(tx, actor, { provider: quelle.anbieter, externalAccountId: quelle.konto }, neu);
  if ("hindernisse" in ergebnis) return { hindernisse: ergebnis.hindernisse, umgedreht: 0 };
  await anfangNachUmdrehen(tx, actor, quelle, stand, kontoId, ergebnis.umgedreht);
  return { hindernisse: [], umgedreht: ergebnis.umgedreht.length };
}

const GEAENDERT = "Die Umsätze haben sich geändert. Lade die Seite neu und sieh sie dir noch einmal an.";

/**
 * Bestätigt oder ändert, wie alle Beträge zu lesen sind. Auf eine offene Frage gilt nur, was sie anbot: Was dem Guthaben widerspricht,
 * stand nicht zur Wahl. Umsätze, die nach der alten Lesart im Konto stehen, dreht OpenBuch um
 */
export async function bestaetigeRichtung(actor: string, anbieter: string, konto: string, lesart: Lesart): Promise<AntwortErgebnis> {
  const quelle = { anbieter, konto };
  return withActor(actor, async (tx) => {
    const { stand, kontoId } = await gesperrt(tx, quelle);
    const gewaehlt = stand.frage?.antworten.find((a) => a.lesart === lesart);
    if (stand.frage ? !gewaehlt : stand.lesart === null) throw new ZahlungsdienstleisterError(GEAENDERT);
    const gelesen = await tx
      .select()
      .from(k)
      .where(and(dieBuchungen(quelle), eq(k.stand, "gebucht"), eq(k.beleg, "lesart")));
    const richtung = (z: KartenZeileDb): 1 | -1 => (lesart === "ohne" ? -1 : (z.genannt ?? 0) < 0 === (lesart === "minus") ? -1 : 1);
    const ergebnis = await umdrehen(tx, actor, quelle, stand, kontoId, new Map(gelesen.map((z) => [z.buchungId, inRichtung(z, richtung(z))])));
    if (ergebnis.hindernisse.length > 0) return ergebnis;
    const arten = Object.fromEntries((gewaehlt?.zeilen ?? []).flatMap((z) => (z.art ? [[z.art, Math.sign(z.betrag) as Antwort]] : [])));
    await einzelneAntworten(tx, quelle, lesart, gewaehlt?.zeilen.flatMap((z) => (z.einzeln ? z.id : [])) ?? [], gelesen);
    await tx
      .update(kartenKonten)
      .set({
        ...{ lesart, lesartBelegt: stand.frage?.belegt === lesart, antworten: { ...stand.antworten, ...arten }, frage: null },
        ...{ bestaetigtAm: new Date(), bestaetigtVon: actor },
        // Die gezeigten Buchungen sind beantwortet; ob die Antwort zum Guthaben passt, prüft `proben`. Ohne Vorzeichen belegt es die neuen selbst
        ...(lesart === "ohne" ? {} : { basis: stand.saldo, basisAm: stand.saldoAm }),
      })
      .where(dasKonto(quelle));
    return ergebnis;
  });
}

/** Ohne Vorzeichen gehört jede Richtung zu ihrer Buchung: die gerade bestätigten und die, die schon im Konto stehen */
async function einzelneAntworten(tx: Tx, quelle: Quelle, lesart: Lesart, bestaetigte: string[], gelesen: readonly KartenZeileDb[]) {
  if (lesart !== "ohne") return;
  if (bestaetigte.length > 0)
    await tx
      .update(k)
      .set({ antwort: -1 })
      .where(and(dieBuchungen(quelle), eq(k.stand, "wartet"), inArray(k.buchungId, bestaetigte)));
  if (gelesen.length > 0)
    await tx
      .update(k)
      .set({ antwort: -1, beleg: "antwort" })
      .where(and(dieBuchungen(quelle), eq(k.stand, "gebucht"), eq(k.beleg, "lesart")));
}

/** Antwort zu einer Art (`art`) oder zu einzelnen Buchungen (`ids`): 1 Geld rein, -1 Geld raus, 0 nicht übernehmen */
export type KartenAntwort = { art: string; richtung: Antwort } | { ids: string[]; richtung: Antwort };

export async function beantworteBuchungen(actor: string, anbieter: string, konto: string, antwort: KartenAntwort): Promise<AntwortErgebnis> {
  const quelle = { anbieter, konto };
  const { richtung } = antwort;
  return withActor(actor, async (tx) => {
    const { stand, kontoId } = await gesperrt(tx, quelle);
    const gemeint =
      "art" in antwort
        ? and(eq(k.art, antwort.art), isNull(k.antwort), or(eq(k.braucht, "art"), eq(k.beleg, "antwort"), eq(k.stand, "ausgelassen")))
        : inArray(k.buchungId, antwort.ids);
    const zeilen = await tx
      .select()
      .from(k)
      .where(and(dieBuchungen(quelle), gemeint));
    if (zeilen.length === 0 || ("ids" in antwort && zeilen.length < new Set(antwort.ids).size)) throw new ZahlungsdienstleisterError(GEAENDERT);
    const gebucht = zeilen.filter((z) => z.stand === "gebucht");
    pruefeAntwort(zeilen, richtung);
    const ergebnis =
      richtung === 0
        ? { hindernisse: [], umgedreht: 0 }
        : await umdrehen(tx, actor, quelle, stand, kontoId, new Map(gebucht.map((z) => [z.buchungId, inRichtung(z, richtung)])));
    if (ergebnis.hindernisse.length > 0) return ergebnis;
    // Ausgelassenes holt der nächste Abruf wieder, wenn die Antwort jetzt eine Richtung nennt
    await tx
      .update(k)
      .set({
        ...("ids" in antwort ? { antwort: richtung } : {}),
        ...{ stand: sql`case when ${k.stand} = 'ausgelassen' and ${richtung} <> 0 then 'wartet' else ${k.stand} end` },
        ...{ braucht: sql`case when ${k.stand} = 'ausgelassen' and ${richtung} <> 0 then 'art' else ${k.braucht} end` },
      })
      .where(and(dieBuchungen(quelle), gemeint));
    await tx
      .update(kartenKonten)
      .set({ ...("art" in antwort ? { antworten: { ...stand.antworten, [antwort.art]: richtung } } : {}), bestaetigtAm: new Date(), bestaetigtVon: actor })
      .where(dasKonto(quelle));
    return ergebnis;
  });
}

function pruefeAntwort(zeilen: readonly KartenZeileDb[], richtung: Antwort) {
  if (richtung === 0) {
    if (zeilen.some((z) => z.stand === "gebucht"))
      throw new ZahlungsdienstleisterError("Ein Umsatz davon steht schon im Konto. Er lässt sich umdrehen, aber nicht auslassen.");
    return;
  }
  // Welche Art oder Buchung das Guthaben belegt, dreht keine Antwort um
  if (zeilen.some((z) => z.stand === "gebucht" && z.beleg !== "antwort")) throw new ZahlungsdienstleisterError("Die Richtung dieser Buchung ist schon belegt.");
  if (zeilen.some((z) => z.braucht === "hand"))
    throw new ZahlungsdienstleisterError("Ohne Betrag in Euro und Tag lässt sich die Buchung nicht übernehmen. Trage sie am Konto von Hand ein.");
  if (zeilen.some((z) => z.unterschied !== null && Math.sign(z.unterschied) !== richtung))
    throw new ZahlungsdienstleisterError("Das Guthaben hat sich bei dieser Buchung andersherum verändert. Dem widerspricht keine Antwort.");
}

/** So viele Buchungen zeigt die Oberfläche je Frage und bei den gegebenen Antworten */
const GEZEIGT = 50;

const zeile = (z: KartenZeileDb) => ({
  id: z.buchungId,
  tag: z.tag,
  name: z.name,
  text: z.raus.text,
  genannt: z.genannt,
  unterschied: z.unterschied,
  antwort: z.antwort,
});
export type WartendeBuchung = ReturnType<typeof zeile>;

/** Wartende Buchungen nach dem, was sie brauchen und welcher Art sie sind; die zur Lesart zeigt schon die Frage */
function gruppen(wartend: readonly KartenZeileDb[]) {
  const nach = new Map<string, KartenZeileDb[]>();
  for (const z of wartend) nach.set(`${z.braucht} ${z.art}`, [...(nach.get(`${z.braucht} ${z.art}`) ?? []), z]);
  return [...nach.values()].map((liste) => ({
    ...{ braucht: liste[0]!.braucht!, art: liste[0]!.art, grund: liste[0]!.grund, anzahl: liste.length, ids: liste.map((z) => z.buchungId) },
    zeilen: liste.slice(0, GEZEIGT).map(zeile),
  }));
}

/** Für die Oberfläche je Verbindung: was wartet, was beantwortet ist und das Guthaben beim Anbieter neben dem in OpenBuch */
export async function kartenAnsichten(verbindungen: readonly { id: string; provider: string; accountId: string; bankAccountId: string | null }[]) {
  const alle = await db.select().from(kartenKonten);
  const ansichten = alle.flatMap((stand) =>
    verbindungen
      .filter((v) => v.provider === stand.anbieter && v.accountId === stand.konto)
      .map(async (v) => [v.id, await kartenAnsicht(stand, v.bankAccountId)] as const),
  );
  return new Map(await Promise.all(ansichten));
}

async function kartenAnsicht(stand: KartenKonto, bankAccountId: string | null) {
  const { anbieter, konto, frage, saldo, saldoAm, lesart, lesartBelegt, bestaetigtAm, antworten } = stand;
  const quelle = { anbieter, konto };
  const wartend = await db
    .select()
    .from(k)
    .where(and(dieBuchungen(quelle), eq(k.stand, "wartet"), ne(k.braucht, "lesart"), isNull(k.antwort)))
    .orderBy(desc(k.tag), k.buchungId);
  const einzelne = await db
    .select()
    .from(k)
    .where(and(dieBuchungen(quelle), isNotNull(k.antwort), or(isNull(k.unterschied), eq(k.antwort, 0))))
    .orderBy(desc(k.tag), k.buchungId)
    .limit(GEZEIGT);
  const uebernommen = bankAccountId ? await dienstleisterSaldo(bankAccountId) : null;
  return {
    /** Frage, wie alle Beträge zu lesen sind */
    frage,
    /** Buchungen, die auf eine andere Antwort warten */
    wartend: gruppen(wartend.filter((z) => antworten[z.art] === undefined || z.braucht !== "art")),
    /** Gegebene Antworten; jede lässt sich ändern */
    antworten: {
      lesart: lesart && !frage ? { lesart, belegt: lesartBelegt, am: bestaetigtAm?.toISOString() ?? null } : null,
      arten: Object.entries(antworten).map(([art, richtung]) => ({ art, richtung })),
      einzelne: einzelne.map(zeile),
    },
    guthaben: saldo !== null && saldoAm ? { betrag: saldo, am: saldoAm.toISOString() } : null,
    /** Ohne Anfangsbestand ist die Summe der Umsätze kein Stand, der sich vergleichen lässt */
    inOpenBuch: uebernommen?.anfangsbestand ? uebernommen.saldo : null,
  };
}
