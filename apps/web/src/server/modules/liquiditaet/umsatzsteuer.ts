import {
  lastMonthOfPeriod,
  offeneUstZeitraeume,
  parsePeriodKey,
  periodKey,
  sondervorauszahlungsPosten,
  umsatzsteuerPosten,
  type Cents,
  type LiquiditaetsPosten,
  type UstZeitraum,
  kalenderjahr,
} from "@haben/core";
import { db } from "../../db/index.ts";
import {
  abgegebeneZeitraeume,
  computedValues,
  ersterBuchungsmonat,
  ersterVoranmeldungszeitraum,
  kleinunternehmerAmMonatsende,
  ladeSelbstGeschuldet,
  loadDauerfrist,
  loadFrequencies,
  sondervorauszahlungsBuchungen,
} from "../umsatzsteuer/index.ts";
import { ladeKontext, type Kontext } from "./kontext.ts";

/*
 * Umsatzsteuer der noch nicht abgegebenen Zeiträume (#1381): Kz 83, wie die Voranmeldung des Zeitraums heute
 * stünde (`computedValues`, auch für künftige Zeiträume), plus die Steuer der erwarteten Posten, die im Zeitraum entsteht (`umsatzsteuerPosten` im Kern).
 * Abgegebene Voranmeldungen kommen als offene Posten (offene-posten.ts). Kleinunternehmer geben nur für Zeiträume eine ab, in
 * denen sie selbst Steuer schulden (§ 18 Abs. 4a UStG).
 */

/**
 * Noch nicht abgegebene Zeiträume ab dem ersten Buchungsmonat oder einem früheren Beginn, spätestens ab dem laufenden.
 * Der Beginn der Fristen (`voranmeldungenAb`, #3662) nimmt nur überfällige davor heraus: Was noch fällig wird, geht vom
 * Konto ab, wer auch meldet.
 */
async function zeitraeume(k: Kontext): Promise<(UstZeitraum & { gebucht: Cents })[]> {
  const [frequencies, dauerfrist, abgegeben, buchungsmonat, erster, kleinunternehmerAm, { imZeitraum: schuldetSelbst }] = await Promise.all([
    loadFrequencies(),
    loadDauerfrist(),
    abgegebeneZeitraeume(),
    ersterBuchungsmonat(k.heute),
    ersterVoranmeldungszeitraum(k.heute),
    kleinunternehmerAmMonatsende(),
    ladeSelbstGeschuldet(),
  ]);
  const beginn = periodKey(erster);
  const ab = parsePeriodKey([beginn, buchungsmonat, k.heute.slice(0, 7)].sort()[0]!)!;
  const { bis, bundesland } = k;
  const liste = offeneUstZeitraeume({ ab, bis, frequencies, dauerfrist, abgegeben, bundesland, kleinunternehmerAm, schuldetSelbst }).filter(
    (z) => z.faellig >= k.heute || periodKey(lastMonthOfPeriod(z.zeitraum)) >= beginn,
  );
  const ergebnis: (UstZeitraum & { gebucht: Cents })[] = [];
  // Nacheinander: jede Rechnung liest das ganze Journal des Zeitraums
  for (const z of liste) {
    // Auch ein Zeitraum nach heute: Bei Sollversteuerung steht die Steuer einer Rechnung schon zum Ende der Leistung im
    // Journal bzw. im Plan der Anzahlungen (§ 13 Abs. 1 Nr. 1 Buchst. a UStG); im Dezember mit Abzug der Sondervorauszahlung
    ergebnis.push({ ...z, gebucht: (await computedValues(z.zeitraum)).kz83 });
  }
  return ergebnis;
}

/** Sondervorauszahlungen im Horizont, soweit noch nicht gezahlt; Kleinunternehmer haben keine */
async function sondervorauszahlungen(k: Kontext): Promise<(LiquiditaetsPosten & { gezahlt: Cents })[]> {
  if (k.kleinunternehmer(k.heute)) return [];
  const [frequencies, dauerfrist] = await Promise.all([loadFrequencies(), loadDauerfrist()]);
  const gezahlt = new Map<number, Cents>();
  for (const { date, debit } of await sondervorauszahlungsBuchungen(kalenderjahr(k.heute), db))
    gezahlt.set(kalenderjahr(date), (gezahlt.get(kalenderjahr(date)) ?? 0) + debit);
  const { heute, bis, bundesland, bankdatenAb, foundedOn } = k;
  // Eine geschätzte ist mit jeder Zahlung erledigt, von einer angemeldeten bleibt nach einer Teilzahlung der Rest. Eine erst im
  // Januar danach fällige deckt eine Zahlung vor der ihres eigenen Jahres (#2788)
  return sondervorauszahlungsPosten({ heute, bis, frequencies, dauerfrist, gezahlt: new Set(), bundesland, bankdatenAb, foundedOn }).flatMap((p) => {
    // let: jeder Topf deckt, was der vorige offen ließ
    let schon = 0;
    for (const jahr of new Set([Number(p.quelle.id), kalenderjahr(p.datum)])) {
      const davon = Math.min(gezahlt.get(jahr) ?? 0, p.betrag - schon);
      gezahlt.set(jahr, (gezahlt.get(jahr) ?? 0) - davon);
      schon += davon;
    }
    const rest = schon > 0 && p.sicherheit !== "fest" ? 0 : p.betrag - schon;
    return rest > 0 ? [{ ...p, betrag: rest, gezahlt: schon }] : [];
  });
}

/** Angemeldete, noch nicht ganz gezahlte Sondervorauszahlungen der nächsten zwölf Monate je Jahr, für Steuer-Rücklage (#1629) und Zahlungsliste */
export async function angemeldeteSondervorauszahlungen(heute: string): Promise<{ jahr: number; faellig: string; betrag: Cents; gezahlt: Cents }[]> {
  const posten = await sondervorauszahlungen(await ladeKontext(heute, "12m"));
  return posten.filter((p) => p.sicherheit === "fest").map((p) => ({ jahr: Number(p.quelle.id), faellig: p.datum, betrag: p.betrag, gezahlt: p.gezahlt }));
}

/**
 * Geschätzte Umsatzsteuer je offenem Zeitraum aus den übrigen Posten der Vorschau und die Sondervorauszahlung. Lädt einmal und
 * gibt die Rechnung zurück, damit ein Szenario mit verschobenen Posten nicht noch einmal das Journal liest (#2539); deren
 * Steuer (`steuer`) geht in den Zeitraum, in dem sie entsteht.
 */
export async function ladeUmsatzsteuer(k: Kontext): Promise<(posten: readonly LiquiditaetsPosten[]) => LiquiditaetsPosten[]> {
  const liste = await zeitraeume(k);
  const svz = await sondervorauszahlungen(k);
  return (posten) => [...umsatzsteuerPosten(liste, posten), ...svz];
}
