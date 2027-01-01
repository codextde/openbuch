import { addDays, type Cents, formatEuro } from "@haben/core";
import type { KartenFrage, Lesart, PspBewegung } from "@haben/import";
import { and, eq } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { kartenKonten } from "../../db/openbuch/karten.ts";
import { anfangsbestandEintragen, dienstleisterSaldo } from "../bank/index.ts";
import { ZahlungsdienstleisterError } from "./psp-error.ts";

/*
 * Was OpenBuch sich je Konto bei einem Kartenanbieter merkt: die bestätigte Richtung der Beträge mit der Rückfrage davor, das zuletzt
 * genannte Guthaben und bis wann Belege geholt sind (openbuch_karten_konten).
 */

export type KartenKonto = typeof kartenKonten.$inferSelect;
type Werte = Partial<Omit<typeof kartenKonten.$inferInsert, "anbieter" | "konto" | "createdAt">>;

export async function kartenStand(anbieter: string, konto: string): Promise<KartenKonto | null> {
  const [stand] = await db
    .select()
    .from(kartenKonten)
    .where(and(eq(kartenKonten.anbieter, anbieter), eq(kartenKonten.konto, konto)));
  return stand ?? null;
}

export async function merkeKartenStand(actor: string, anbieter: string, konto: string, werte: Werte): Promise<void> {
  const k = kartenKonten;
  await withActor(actor, (tx) =>
    tx
      .insert(k)
      .values({ anbieter, konto, ...werte })
      .onConflictDoUpdate({ target: [k.anbieter, k.konto], set: werte }),
  );
}

/** Eine neue Rückfrage nimmt die alte Antwort zurück: Bis zur nächsten übernimmt der Abruf nichts */
export const frageStellen = (actor: string, anbieter: string, konto: string, frage: KartenFrage, guthaben: { saldo: Cents | null; saldoAm: Date }) =>
  merkeKartenStand(actor, anbieter, konto, { ...guthaben, frage, lesart: null, bestaetigtAm: null, bestaetigtVon: null });

/** Die Antwort auf die Rückfrage; nur, was sie anbot, und nur auf die Frage, die gerade offen ist */
export async function bestaetigeRichtung(actor: string, anbieter: string, konto: string, lesart: Lesart): Promise<void> {
  const k = kartenKonten;
  await withActor(actor, async (tx) => {
    const [stand] = await tx
      .select({ frage: k.frage })
      .from(k)
      .where(and(eq(k.anbieter, anbieter), eq(k.konto, konto)))
      .for("update");
    if (!stand?.frage) throw new ZahlungsdienstleisterError("Diese Frage ist schon beantwortet.");
    if (lesart !== stand.frage.vorschlag && lesart !== stand.frage.gegenteil?.lesart)
      throw new ZahlungsdienstleisterError("Die Umsätze haben sich geändert. Lade die Seite neu und sieh sie dir noch einmal an.");
    await tx
      .update(k)
      .set({ lesart, frage: null, bestaetigtAm: new Date(), bestaetigtVon: actor })
      .where(and(eq(k.anbieter, anbieter), eq(k.konto, konto)));
  });
}

/** Hat sich das Guthaben genau andersherum bewegt als die Umsätze seit dem letzten Abruf? Das belegt eine falsche Richtung */
export function saldoWiderspricht(
  stand: Pick<KartenKonto, "saldo" | "saldoAm">,
  jetzt: Cents,
  bewegungen: readonly { zeit?: string; betrag: Cents }[],
): boolean {
  const { saldo, saldoAm } = stand;
  if (saldo === null || saldoAm === null) return false;
  const neu = bewegungen.filter((b) => b.zeit && Date.parse(b.zeit) > saldoAm.getTime()).reduce((s, b) => s + b.betrag, 0);
  return neu !== 0 && jetzt - saldo === 0 - neu;
}

/**
 * Anfangsbestand aus dem Guthaben beim Anbieter: Damit zeigt OpenBuch nach dem ersten Abruf denselben Stand. Nur für ein Konto, in dem
 * sonst nichts steht, und nie über einen eingetragenen Anfangsbestand.
 */
export async function anfangsbestandAusGuthaben(
  actor: string,
  bankAccountId: string,
  { name, guthaben, gelesen, von }: { name: string; guthaben: Cents; gelesen: { bewegungen: readonly PspBewegung[]; summe: Cents }; von: string },
): Promise<string[]> {
  const { saldo, anfangsbestand } = await dienstleisterSaldo(bankAccountId);
  // `summe` reicht bis zum Abruf: Kurz nach Mitternacht steht dort schon, was erst der nächste ins Konto holt
  const betrag = guthaben - gelesen.summe;
  if (anfangsbestand || saldo !== gelesen.bewegungen.reduce((s, b) => s + b.betrag + b.gebuehr, 0)) return [];
  const stichtag = addDays(von, -1);
  await withActor(actor, (tx) => anfangsbestandEintragen(tx, actor, bankAccountId, { stichtag, betrag }));
  return [
    `Anfangsbestand am ${formatDate(stichtag)}: ${formatEuro(betrag)}, errechnet aus dem Guthaben, das ${name} jetzt nennt, und den Umsätzen seitdem. Vergleiche ihn mit ${name}; ändern lässt er sich am Konto.`,
  ];
}

/** Für die Oberfläche je Verbindung: offene Frage und das Guthaben beim Anbieter neben dem in OpenBuch */
export async function kartenAnsichten(verbindungen: readonly { id: string; provider: string; accountId: string; bankAccountId: string | null }[]) {
  const alle = await db.select().from(kartenKonten);
  const ansichten = alle.flatMap(({ anbieter, konto, frage, saldo, saldoAm }) =>
    verbindungen
      .filter((v) => v.provider === anbieter && v.accountId === konto)
      .map(async (v) => {
        const uebernommen = v.bankAccountId && !frage ? await dienstleisterSaldo(v.bankAccountId) : null;
        return [
          v.id,
          {
            frage,
            guthaben: saldo !== null && saldoAm ? { betrag: saldo, am: saldoAm.toISOString() } : null,
            /** Ohne Anfangsbestand ist die Summe der Umsätze kein Stand, der sich vergleichen lässt */
            inOpenBuch: uebernommen?.anfangsbestand ? uebernommen.saldo : null,
          },
        ] as const;
      }),
  );
  return new Map(await Promise.all(ansichten));
}
