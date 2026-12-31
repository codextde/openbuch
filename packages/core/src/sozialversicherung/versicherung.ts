import { type Cents, formatEuro } from "../money.ts";
import { anteilig, beitrag } from "./rechnen.ts";
import { type Anteile, type Beschaeftigt, KEINE, type SvBeitraege } from "./typen.ts";

/*
 * Abweichungen von der Versicherung in allen Zweigen: Ausbildung, Studium, Rente, Befreiung für ein Versorgungswerk
 * (openbuch/lohn-versicherung.ts). Hier steht nur, was das für die Beiträge heißt.
 */

export interface SvVersicherung {
  /** `ermaessigt` ohne Anspruch auf Krankengeld (§ 243 SGB V); mit `frei` entfällt auch die Pflegeversicherung */
  kv: "voll" | "ermaessigt" | "frei";
  /** `arbeitgeber`: Die Person ist frei, der Betrieb zahlt seinen Anteil weiter (§ 172 Abs. 1 SGB VI); `befreit`: Er zahlt ihn als Zuschuss (§ 172a SGB VI) */
  rv: "voll" | "arbeitgeber" | "befreit" | "frei";
  /** `arbeitgeber` nach der Regelaltersgrenze (§ 346 Abs. 3 SGB III) */
  av: "voll" | "arbeitgeber" | "frei";
  /** Zur Berufsausbildung beschäftigt, auch im vorgeschriebenen Praktikum: nie im Übergangsbereich (§ 20 Abs. 2a Satz 9 SGB IV), kleine Vergütungen trägt der Betrieb allein (Abs. 3) */
  ausbildung?: true;
  /** Ohne Umlage U1 (Geschäftsführung einer GmbH) oder ohne U1 und U2 (praxisintegriertes duales Studium) */
  umlagen?: "ohneU1" | "ohneU1U2";
}

const UEBLICH: SvVersicherung = { kv: "voll", rv: "voll", av: "voll" };
export const versicherung = (e: Pick<Beschaeftigt, "versicherung">): SvVersicherung => e.versicherung ?? UEBLICH;

/** Bis zu diesem Entgelt im Monat trägt der Betrieb die Beiträge der Auszubildenden allein (§ 20 Abs. 3 Satz 1 Nr. 1 SGB IV) */
export const GERINGVERDIENERGRENZE: Cents = 325_00;

/** Entgelt eines Teilmonats auf den ganzen Monat hochgerechnet */
export const aufMonat = (entgelt: Cents, svTage: number): Cents => (svTage === 30 || svTage === 0 ? entgelt : Math.round((entgelt * 30) / svTage));

/** Es entscheidet das laufende Entgelt, auch wenn Einmaliges darüber führt (Satz 2) */
export const geringverdiener = (e: Pick<Beschaeftigt, "versicherung" | "entgelt" | "svTage">): boolean =>
  Boolean(versicherung(e).ausbildung) && aufMonat(e.entgelt, e.svTage ?? 30) <= GERINGVERDIENERGRENZE;

/** Teil einer Einmalzahlung, den der Betrieb allein trägt: bis zur Grenze; vom Rest trägt jeder die Hälfte (§ 20 Abs. 3 Satz 2 SGB IV) */
export const alleinAusEinmaligem = (e: Pick<Beschaeftigt, "entgelt" | "svTage">, pflichtig: Cents): Cents =>
  Math.min(pflichtig, Math.max(anteilig(GERINGVERDIENERGRENZE, e.svTage ?? 30) - e.entgelt, 0));

/** Der Betrieb trägt den ganzen Beitrag; gerechnet wie bei halben Anteilen (§ 2 Abs. 1 Satz 2 BVV) */
export const alleinArbeitgeber = ({ an, ag }: Anteile): Anteile => ({ an: 0, ag: an + ag });

/** Hälftige Anteile nach dem Stand im Zweig */
export const nachStand = (a: Anteile, stand: SvVersicherung["rv"]): Anteile => (stand === "voll" ? a : stand === "arbeitgeber" ? { an: 0, ag: a.ag } : KEINE);

/**
 * Dasselbe im Übergangsbereich: Der Anteil des Betriebs ist dort der halbe Satz auf die Einnahme nach § 20 Abs. 2a Satz 1
 * SGB IV (Gemeinsames Rundschreiben Übergangsbereich vom 20.12.2022, 4.3.3.6)
 */
export const uebergangNachStand = (a: Anteile, stand: SvVersicherung["rv"], gesamt: Cents, satz: number): Anteile =>
  stand === "arbeitgeber" ? { an: 0, ag: beitrag(gesamt, satz, 2) } : nachStand(a, stand);

/** Mindestens ein Prozent der Bezugsgröße zählt in Renten- und Arbeitslosenversicherung (§ 162 Nr. 1 SGB VI, § 342 SGB III); 2026 und 2027 sind das unter 50 € */
const VERGUETUNG_MINDESTENS: Cents = 50_00;

/** Was sich bei Ausbildung und Befreiung nicht rechnen lässt */
export function versicherungNichtRechenbar(e: Beschaeftigt): string | null {
  const v = versicherung(e);
  if (!v.ausbildung || v.rv === "frei") return null;
  if (e.kv.art === "privat" || e.kv.freiwillig)
    return "In der Ausbildung ist man in der gesetzlichen Krankenversicherung pflichtversichert. Auszubildende mit privater oder freiwilliger rechnet OpenBuch nicht. Lass die Person extern abrechnen.";
  if (e.entgelt > 0 && aufMonat(e.entgelt, e.svTage ?? 30) < VERGUETUNG_MINDESTENS)
    return `Eine Vergütung unter ${formatEuro(VERGUETUNG_MINDESTENS)} im Monat rechnet OpenBuch in der Ausbildung nicht: Beiträge fallen dann aus einem Mindestbetrag an (§ 162 Nr. 1 SGB VI, § 342 SGB III).`;
  return null;
}

export type Zweige = Pick<SvBeitraege, "kv" | "kvZusatz" | "pv" | "rv" | "av">;

export const plus = (a: Anteile, b: Anteile): Anteile => ({ an: a.an + b.an, ag: a.ag + b.ag });
export const plusZweige = (a: Zweige, b: Zweige): Zweige => ({
  kv: plus(a.kv, b.kv),
  kvZusatz: plus(a.kvZusatz, b.kvZusatz),
  pv: plus(a.pv, b.pv),
  rv: plus(a.rv, b.rv),
  av: plus(a.av, b.av),
});

/** Zweige ohne Beiträge haben keine Bemessung; die Umlagen sind davor aus dem Entgelt gerechnet, das bei Versicherungspflicht zählte */
export function ohneFreie(b: SvBeitraege, v: SvVersicherung): SvBeitraege {
  if (v.kv !== "frei") return b;
  const { pv: _, ...bemessung } = b.bemessung;
  const rvAv = v.rv === "frei" ? { rvAv: 0 } : {};
  return { ...b, bemessung: { ...bemessung, kvPv: 0, ...rvAv }, ...(b.einmalig ? { einmalig: { ...b.einmalig, kvPv: 0, ...rvAv } } : {}) };
}
