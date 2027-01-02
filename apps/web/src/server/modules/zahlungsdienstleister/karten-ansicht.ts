import { type Cents, formatEuro } from "@haben/core";
import { schlageVor } from "@haben/import";
import { and, desc, eq, isNotNull, or } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { ereignis, kartenBuchungen, kartenKonten } from "../../db/openbuch/karten.ts";
import { abrufHindernisse, dienstleisterSaldo } from "../bank/index.ts";
import { alsImportquelle, alsNennung, dasKonto, dieBuchungen, type KartenKonto, type KartenZeile, type Quelle, unerklaert } from "./karten-stand.ts";

/*
 * Was die Oberfläche und die Meldungen eines Abrufs zu einem Kartenkonto sagen: was wartet, was sich ändern lässt und ob das Konto auf
 * den Stand des Anbieters kommt. Alles steht so lange da, bis es gelöst ist, denn es wird jedes Mal neu gerechnet.
 */

const zeile = (z: KartenZeile, vorschlag: Cents | null) => ({
  ...{ id: z.buchungId, tag: z.tag, name: z.name, text: z.raus.text, genannt: z.genannt, grund: z.grund, vorschlag },
  /** Den Betrag nennt kein Anbieter verlässlich: Er lässt sich eintragen */
  freierBetrag: z.genannt === null || z.bewegt !== null,
  /** Ohne Tag kann sie nicht ins Konto */
  ohneTag: z.tag === null,
});
export type KartenAngabe = ReturnType<typeof zeile>;

/** Buchungen, über die zusammen entschieden wird */
export interface KartenGruppe {
  art: "erste" | "abschnitt" | "einzeln";
  /** Was sie zusammen am Guthaben änderten; null, wenn kein Stand davor bekannt ist */
  unterschied: Cents | null;
  zeilen: KartenAngabe[];
}

function gruppen(wartend: readonly KartenZeile[], stand: KartenKonto, offen: Cents): KartenGruppe[] {
  const ohneStand = wartend.filter((z) => z.bewegt === null);
  const gruppe = (art: KartenGruppe["art"], zeilen: readonly KartenZeile[], unterschied: Cents | null): KartenGruppe[] => {
    if (zeilen.length === 0) return [];
    const vorschlag = schlageVor(zeilen.map(alsNennung), stand.lesarten, unterschied);
    return [{ art, unterschied, zeilen: zeilen.map((z) => zeile(z, z.antwort ?? z.bewegt ?? vorschlag.get(z.buchungId) ?? null)) }];
  };
  const imErsten = (z: KartenZeile) => stand.erstesAm === null || z.gesehenAm <= stand.erstesAm;
  return [
    ...gruppe("erste", ohneStand.filter(imErsten), null),
    ...gruppe(
      "abschnitt",
      ohneStand.filter((z) => !imErsten(z)),
      offen,
    ),
    ...wartend.filter((z) => z.bewegt !== null).flatMap((z) => gruppe("einzeln", [z], z.bewegt)),
  ];
}

export async function kartenAnsicht(stand: KartenKonto, bankAccountId: string | null) {
  const quelle: Quelle = stand;
  const k = kartenBuchungen;
  const zeilen = await db
    .select()
    .from(k)
    .where(and(dieBuchungen(quelle), or(eq(k.stand, "wartet"), isNotNull(k.antwort))))
    .orderBy(desc(k.tag), k.buchungId);
  const wartend = zeilen.filter((z) => z.stand === "wartet");
  const offene = wartend.filter((z) => z.betrag === null);
  const entschieden = zeilen.filter((z) => z.stand !== "wartet");
  const { offen } = await unerklaert(stand);
  const wartet = gruppen(offene, stand, offen);
  const andere = entschieden.filter((z) => z.stand === "gebucht" && z.antwort !== z.betrag);
  const konto = bankAccountId ? await dienstleisterSaldo(bankAccountId) : null;
  const gibt = (art: KartenGruppe["art"]) => wartet.some((g) => g.art === art);
  const anfang = konto?.anfangsbestand ?? null;
  const anfangVonHand = anfang !== null && (anfang.betrag !== stand.anfangBetrag || anfang.stichtag !== stand.anfangTag);
  /** Was im ersten Guthaben steckt, verschiebt den Anfangsbestand noch. Fehlt er danach, standen schon andere Umsätze im Konto */
  const inOpenBuch = konto && (anfangVonHand || !gibt("erste")) ? konto.saldo : null;
  const erklaerbar = wartend.reduce((s, z) => s + (z.bewegt ?? z.betrag ?? 0), 0) + (gibt("abschnitt") ? offen : 0);
  const seitDemErsten = gibt("abschnitt") ? 0 : offen;
  return {
    guthaben: stand.saldo !== null && stand.saldoAm ? { betrag: stand.saldo, am: stand.saldoAm.toISOString() } : null,
    inOpenBuch,
    /** Was am Guthaben weder im Konto steht noch wartet; 0, wenn alles aufgeht, null, wenn der Anbieter keines nennt */
    differenz: stand.saldo === null ? null : inOpenBuch === null ? seitDemErsten : stand.saldo - inOpenBuch - erklaerbar,
    /** Der Anfangsbestand am Konto stammt von einem Menschen */
    anfangVonHand,
    /** Den Anfangsbestand kann nur ein Mensch eintragen */
    anfangFehlt: inOpenBuch !== null && anfang === null,
    ersterTag: stand.ersterTag,
    wartend: wartet,
    /** Entschieden, aber der Tag passt noch nicht ins Konto */
    ohnePlatz: wartend.filter((z) => z.betrag !== null).map((z) => zeile(z, z.betrag)),
    /** Soll anders im Konto stehen, ist dort aber schon verarbeitet */
    imWeg: await abrufHindernisse(
      db,
      alsImportquelle(quelle),
      andere.map((z) => ereignis(z.buchungId, z.lesung)),
    ),
    /** Entscheidungen, die sich ändern lassen */
    entschieden: entschieden.map((z) => zeile(z, z.antwort)),
  };
}
export type KartenAnsicht = Awaited<ReturnType<typeof kartenAnsicht>>;

/** Für die Oberfläche je Verbindung */
export async function kartenAnsichten(verbindungen: readonly { id: string; provider: string; accountId: string; bankAccountId: string | null }[]) {
  const alle = await db.select().from(kartenKonten);
  const ansichten = alle.flatMap((stand) =>
    verbindungen
      .filter((v) => v.provider === stand.anbieter && v.accountId === stand.konto)
      .map(async (v) => [v.id, await kartenAnsicht(stand, v.bankAccountId)] as const),
  );
  return new Map(await Promise.all(ansichten));
}

const standText = (name: string, guthaben: Cents, inOpenBuch: Cents | null) =>
  `${name} nennt ${formatEuro(guthaben)}${inOpenBuch === null ? "" : `, OpenBuch kommt auf ${formatEuro(inOpenBuch)}`}.`;

const buchungen = (anzahl: number) => (anzahl === 1 ? "Eine Buchung wartet" : `${anzahl} Buchungen warten`);

/** Was nach einem Abruf noch zu lösen ist; jeder Abruf sagt es wieder */
export async function kartenMeldungen(quelle: Quelle, name: string, bankAccountId: string): Promise<string[]> {
  const [stand] = await db.select().from(kartenKonten).where(dasKonto(quelle));
  if (!stand) return [];
  const { guthaben, inOpenBuch, differenz, wartend, ohnePlatz, imWeg } = await kartenAnsicht(stand, bankAccountId);
  const anzahl = wartend.reduce((s, g) => s + g.zeilen.length, 0);
  return [
    ...(anzahl > 0 ? [`${buchungen(anzahl)} auf deine Entscheidung: auf der Seite „Bank“ bei ${name}.`] : []),
    ...ohnePlatz.map((z) => `${[z.name || z.text, formatEuro(z.vorschlag!)].join(", ")}: ${z.grund}`),
    ...(imWeg.length > 0
      ? [
          `${imWeg.length === 1 ? "Ein Umsatz steht" : `${imWeg.length} Umsätze stehen`} anders im Konto als entschieden und ${imWeg.length === 1 ? "ist" : "sind"} schon verarbeitet; löse das auf der Seite „Bank“.`,
        ]
      : []),
    ...(differenz ? [`${standText(name, guthaben!.betrag, inOpenBuch)} ${formatEuro(Math.abs(differenz))} Differenz erklärt keine Buchung.`] : []),
  ];
}
