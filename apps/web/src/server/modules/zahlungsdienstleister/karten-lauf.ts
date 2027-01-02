import { addDays, type Cents } from "@haben/core";
import { entscheideKarten, type KartenBuchung, LESARTEN, type Lesart, nachLesart, type PspBewegung } from "@haben/import";
import { formatDate } from "../../../lib/format.ts";
import { db } from "../../db/index.ts";
import { ereignis } from "../../db/openbuch/karten.ts";
import { abrufHindernisse } from "../bank/index.ts";
import { alsImportquelle, alsNennung, istVonHand, type KartenKonto, type KartenZeile, kartenZeilen, type Quelle, unerklaert } from "./karten-stand.ts";

/*
 * Ein Abruf eines Kartenkontos, gerechnet: Was seit dem ersten Guthaben dazukam, gegen das, was es jetzt zeigt. Das Ergebnis nennt zu
 * jeder Buchung, was im Konto stehen soll. Steht dort schon etwas anderes, weil ein Mensch sich anders entschieden hat oder das Guthaben
 * es inzwischen zeigt, gehört es zurückgenommen und neu gelesen.
 */

export interface KartenAnbieter<B extends KartenBuchung> {
  provider: "pleo" | "pliant";
  name: string;
  /** Buchungen ab dem Tag `ab`, die ab `von` vollständig, und das Guthaben vom selben Augenblick; null, wenn der Anbieter keines nennt */
  lies: (ab: string, von: string) => Promise<{ buchungen: readonly B[]; guthaben: Cents | null }>;
  /** Ergänzt, was die Liste nicht nennt, etwa Händler */
  ergaenze?: (buchungen: readonly B[]) => Promise<readonly B[]>;
  bewegung: (buchung: B, betrag: Cents, alle: readonly B[]) => PspBewegung;
}

/** So weit vor dem ersten Tag liest der erste Abruf mit: Was dort steht, war im Guthaben enthalten; was später dazukommt, nicht */
export const VORLAUF_TAGE = 90;

/** Eine gelesene oder von Hand eingetragene Buchung mit ihrer Zeile und ihrer Bewegung */
interface Eintrag {
  b: KartenBuchung;
  z: KartenZeile | undefined;
  /** War schon im ersten bekannten Guthaben enthalten */
  imErsten: boolean;
  bewegung: (betrag: Cents) => PspBewegung;
}

/** Was aus einer Buchung wird */
export interface Ausgang extends Eintrag {
  /** Im Konto; 0: ausgelassen, null: wartet */
  betrag: Cents | null;
  /** Warum sie trotz Betrag wartet oder was an ihr unklar ist */
  grund: string;
  /** Der Betrag kommt von einem Menschen */
  antwort: Cents | null;
  vorlaeufig: boolean;
  lesung: number;
}

export interface KartenLauf {
  von: string;
  guthaben: Cents | null;
  lesarten: readonly Lesart[];
  /** Vor dem ersten Tag, im Anfangsbestand enthalten */
  davor: readonly Eintrag[];
  ausgaenge: readonly Ausgang[];
  /** Stehen schon so im Konto */
  bekannte: readonly Ausgang[];
  /** Bewegungen, deren Umsätze zurückzunehmen sind */
  zurueck: readonly string[];
  /** Antworten, die das Guthaben inzwischen bestätigt */
  bestaetigt: readonly string[];
  /** So weit zurück fehlt etwas: eine Buchung, die dieser Abruf neu lesen muss oder die den Unterschied erklären könnte */
  brauchtAb: string;
}

function vonHand(z: KartenZeile): Eintrag {
  const b: KartenBuchung = {
    ...{ id: z.buchungId, tag: z.tag, name: z.name, genannt: z.genannt, richtung: 0, umkehrbar: false, bewegt: z.bewegt, gebuehr: 0, hinweis: "" },
    als: (betrag) => (betrag > 0 ? z.rein : z.raus),
  };
  return { b, z, imErsten: false, bewegung: (betrag) => ({ id: b.id, tag: b.tag!, betrag, gebuehr: 0, name: b.name, ...b.als(betrag) }) };
}

interface Tage {
  /** So weit liest der Anbieter mit */
  ab: string;
  /** So weit sieht ein zweiter Blick zurück, wenn das Guthaben nicht aufgeht */
  fern: string;
  /** Erster und letzter Tag im Konto */
  start: string;
  bis: string;
}

async function lies<B extends KartenBuchung>(anbieter: KartenAnbieter<B>, quelle: Quelle, stand: KartenKonto | null, tage: Tage, von: string) {
  const { buchungen, guthaben } = await anbieter.lies(tage.ab, von);
  const gelesene = buchungen.filter((b) => b.tag === null || b.tag >= tage.ab);
  const zeilen = await kartenZeilen(
    quelle,
    gelesene.map((b) => b.id),
  );
  const gelesenAb = stand?.ersterTag ? addDays(stand.ersterTag, -VORLAUF_TAGE) : null;
  const imErsten = (b: B) => {
    const z = zeilen.get(b.id);
    if (!stand?.erstesAm) return true;
    return z ? z.gesehenAm <= stand.erstesAm : b.tag !== null && gelesenAb !== null && b.tag < gelesenAb;
  };
  const liegtDavor = (b: B) => b.tag !== null && b.tag < tage.start && imErsten(b);
  // Gebuchtes vor `von` ist bekannt und nur dabei, weil die Seite dort nicht aufhörte
  const gebraucht = gelesene.filter((b) => !liegtDavor(b) && (b.tag === null || b.tag >= von || zeilen.get(b.id)?.stand !== "gebucht"));
  const alle = anbieter.ergaenze ? await anbieter.ergaenze(gebraucht) : gebraucht;
  const eintrag = (b: B): Eintrag => {
    const z = zeilen.get(b.id);
    // Entschieden, aber noch ohne Platz im Konto: Was sie bewegt hat, steht damit fest
    const bewegt = b.bewegt ?? (z?.stand === "wartet" ? z.betrag : null);
    return { b: { ...b, bewegt }, z, imErsten: imErsten(b), bewegung: (betrag) => anbieter.bewegung(b, betrag, alle) };
  };
  const eigene = [...zeilen.values()].filter((z) => istVonHand(z.buchungId)).map(vonHand);
  return { guthaben, zeilen, davor: gelesene.filter(liegtDavor).map(eintrag), eintraege: [...alle.map(eintrag), ...eigene] };
}

/** Warum eine entschiedene Buchung trotzdem nicht ins Konto kann; leer, wenn sie es kann */
function ohnePlatz(name: string, tag: string | null, { start, bis }: { start: string; bis: string }): string {
  if (tag === null) return `${name} nennt für diese Buchung keinen Tag.`;
  if (tag < start) return `Liegt vor dem ersten Tag des Abrufs, dem ${formatDate(start)}. Lege ihn unter „Bearbeiten“ auf den ${formatDate(tag)} oder früher.`;
  return tag > bis ? "Kommt ins Konto, sobald ihr Tag erreicht ist." : "";
}

const summe = (betraege: readonly Cents[]): Cents => betraege.reduce((s, b) => s + b, 0);

/** Sagt über diese Entscheidung nur eine belegte Lesart etwas, kein Guthaben? */
const nurEntschieden = (b: KartenBuchung, betrag: Cents | null) => betrag !== 0 && b.bewegt === null && !istVonHand(b.id);

/** Was anders ins Konto soll, als es dort steht: alles oder nichts. Ist ein Umsatz schon zugeordnet oder verrechnet, bleiben alle */
async function neuGelesen(
  quelle: Quelle,
  liste: readonly { eintrag: Eintrag; soll: Cents; belegt: boolean }[],
  platz: (tag: string | null) => string,
  offen: boolean,
) {
  const gebucht = liste.flatMap(({ eintrag: { z } }) => (z!.stand === "gebucht" ? ereignis(z!.buchungId, z!.lesung) : []));
  const frei = gebucht.length === 0 || (await abrufHindernisse(db, alsImportquelle(quelle), gebucht)).length === 0;
  const ausgaenge = liste.map(({ eintrag, soll, belegt }): Ausgang => {
    const { b, z } = eintrag;
    if (!frei) return { ...eintrag, betrag: z!.betrag, grund: "", antwort: soll, vorlaeufig: false, lesung: z!.lesung };
    const grund = soll === 0 ? "" : platz(b.tag);
    return {
      ...{ ...eintrag, betrag: soll, grund, antwort: belegt ? null : soll, lesung: z!.lesung + (z!.stand === "gebucht" ? 1 : 0) },
      vorlaeufig: offen && !belegt && nurEntschieden(b, soll),
    };
  });
  return { ausgaenge, zurueck: frei ? gebucht : [] };
}

export async function rechneKarten<B extends KartenBuchung>(
  anbieter: KartenAnbieter<B>,
  quelle: Quelle,
  stand: KartenKonto | null,
  von: string,
  tage: Tage,
): Promise<KartenLauf> {
  const { guthaben, zeilen, davor, eintraege } = await lies(anbieter, quelle, stand, tage, von);
  const platz = (tag: string | null) => ohnePlatz(anbieter.name, tag, tage);
  const erledigt = ({ z }: Eintrag) => z?.stand === "gebucht" || z?.stand === "ausgelassen";
  const erledigte = eintraege.filter(erledigt);
  const zuEntscheiden = eintraege.filter((e) => !erledigt(e));
  const { offen, vorzeichen } = await unerklaert(stand);
  const mitMinus = vorzeichen || eintraege.some(({ b }) => (b.genannt ?? 0) < 0 && !istVonHand(b.id));
  const moeglich = stand?.lesarten ?? LESARTEN;
  const geaendert = erledigte.filter(({ z }) => z!.antwort !== null && z!.antwort !== (z!.betrag ?? 0));
  const nachWunsch = await neuGelesen(
    quelle,
    geaendert.map((eintrag) => {
      const { b, z, imErsten } = eintrag;
      // Was im ersten Guthaben steckte, zeigt keine Differenz: Dort gilt eine belegte Lesart auch gegen die neue Entscheidung
      const belegt = imErsten && moeglich.length === 1 && nurEntschieden(b, z!.antwort) ? nachLesart(b, moeglich[0]!, mitMinus) : null;
      return { eintrag, soll: belegt ?? z!.antwort!, belegt: belegt !== null };
    }),
    platz,
    moeglich.length > 1,
  );

  // Der Unterschied zwischen dem Guthaben und dem, was die Buchungen seit dem ersten schon erklären
  const umgelesen = summe(nachWunsch.ausgaenge.flatMap((a) => (a.imErsten || a.b.bewegt !== null ? [] : (a.betrag ?? 0) - (a.z!.betrag ?? 0))));
  const neue = zuEntscheiden.filter((e) => !e.imErsten && !e.z);
  const davorOffen = offen - umgelesen;
  const unterschied =
    guthaben === null || !stand?.erstesAm
      ? null
      : { offene: davorOffen, alle: davorOffen + guthaben - stand.saldo! - summe(neue.flatMap(({ b }) => b.bewegt ?? [])) };
  const { lesarten, betraege, beantwortet } = entscheideKarten(
    {
      erste: zuEntscheiden.filter((e) => e.imErsten).map((e) => e.b),
      offene: zuEntscheiden.filter((e) => !e.imErsten && e.z).map((e) => e.b),
      neue: neue.map((e) => e.b),
      unterschied,
    },
    {
      ...{ lesarten: moeglich, vorzeichen: mitMinus },
      antworten: new Map(zuEntscheiden.flatMap(({ b, z }) => (z?.antwort == null ? [] : [[b.id, z.antwort] as const]))),
    },
  );
  const entschieden = zuEntscheiden.map((eintrag): Ausgang => {
    const { b, z } = eintrag;
    const betrag = betraege.get(b.id) ?? null;
    const passt = beantwortet.get(b.id);
    return {
      ...{ ...eintrag, betrag, grund: betrag ? platz(b.tag) : betrag === 0 ? "" : b.hinweis, lesung: z?.lesung ?? 0 },
      ...{
        antwort: passt === undefined && !istVonHand(b.id) ? null : betrag,
        vorlaeufig: passt !== undefined && lesarten.length > 1 && nurEntschieden(b, betrag),
      },
    };
  });

  // Ist eine Lesart belegt, zählt sie auch für das, was vorher nur eine Antwort ins Konto brachte
  const vorlaeufige = [...zeilen.values()].flatMap((z) => {
    const soll = z.stand === "gebucht" && z.vorlaeufig && lesarten.length === 1 ? nachLesart(alsNennung(z), lesarten[0]!, mitMinus) : null;
    return soll === null ? [] : [{ z, soll }];
  });
  const widerlegt = vorlaeufige.filter(({ z, soll }) => soll !== z.betrag);
  const nachBeleg = await neuGelesen(
    quelle,
    widerlegt.flatMap(({ z, soll }) => eintraege.filter((e) => e.z === z).map((eintrag) => ({ eintrag, soll, belegt: true }))),
    platz,
    false,
  );
  const umgedreht = new Set([...geaendert, ...nachBeleg.ausgaenge].map((e) => e.b.id));
  const dazu = summe(entschieden.flatMap((a) => (a.imErsten || a.b.bewegt !== null ? [] : (a.betrag ?? 0))));
  const bewegt = neue.length > 0 || guthaben !== stand?.saldo;
  return {
    ...{ von, guthaben, lesarten, davor, ausgaenge: [...entschieden, ...nachWunsch.ausgaenge, ...nachBeleg.ausgaenge] },
    bekannte: erledigte.flatMap((e): Ausgang[] => {
      const { b, z } = e;
      if (z!.stand !== "gebucht" || umgedreht.has(b.id)) return [];
      // Nennt der Anbieter einen anderen Betrag als damals, meldet der Importvertrag den Konflikt
      const betrag = z!.antwort !== null || b.genannt === null ? z!.betrag! : Math.sign(z!.betrag!) * Math.abs(b.genannt);
      return [{ ...e, betrag, grund: "", antwort: z!.antwort, vorlaeufig: z!.vorlaeufig, lesung: z!.lesung }];
    }),
    zurueck: [...nachWunsch.zurueck, ...nachBeleg.zurueck],
    bestaetigt: vorlaeufige.flatMap(({ z, soll }) => (soll === z.betrag ? z.buchungId : [])),
    brauchtAb: [von, ...(unterschied && bewegt && unterschied.alle !== dazu ? [tage.fern] : []), ...widerlegt.flatMap(({ z }) => z.tag ?? [])].sort()[0]!,
  };
}
