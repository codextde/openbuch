import {
  type Cents,
  geltendeZmWechsel,
  istZmMonat,
  isZmJahr,
  MONTHS,
  monthIndex,
  monthsOfPeriod,
  periodKey,
  periodLabel,
  quarterOfMonth,
  type VatFrequencySetting,
  type VatPeriod,
  vierQuartaleDavor,
  ZM_QUARTAL_BIS,
  zmGrenzmonat,
  zmJaehrlich,
  zmMonatlichAb,
  type ZmWechsel,
  zmZeitraumDesMonats,
} from "@haben/core";
import { and, asc, eq, gt, gte, or } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { type Db, db, type Tx } from "../../db/index.ts";
import { zmWechsel } from "../../db/openbuch/zm.ts";
import { sendesperrenFreiHalten, SPERRE } from "../elster/index.ts";
import { loadFrequencies } from "../stammdaten/index.ts";
import { vatFiguresContext } from "./vat-figures.ts";
import { VatError } from "./vat.ts";
import { gemeldeteZmZeitraeume } from "./zm-gemeldet.ts";
import { zmQuellen } from "./zm-quellen.ts";

/* Monatlich oder je Quartal melden (§ 18a Abs. 1 UStG, UStAE 18a.2): Einstellung, Grenze von 50.000 € und Wechsel */

export async function ladeZmWechsel(q: Db | Tx = db): Promise<ZmWechsel[]> {
  return q
    .select({ year: zmWechsel.jahr, month: zmWechsel.monat, monatlich: zmWechsel.monatlich })
    .from(zmWechsel)
    .orderBy(asc(zmWechsel.jahr), asc(zmWechsel.monat));
}

export interface ZmGrenze {
  /** Der Monat, mit dem die Lieferungen des Quartals 50.000 € übersteigen */
  grenzmonat: VatPeriod | null;
  /** Vorangegangene Quartale über der Grenze, das jüngste zuerst */
  davor: VatPeriod[];
}

/** Lieferungen des Quartals je Monat und der vier davor gegen die Grenze (§ 18a Abs. 1 Satz 2 und 3 UStG) */
export async function zmGrenze(period: VatPeriod, q: Db | Tx = db, context = vatFiguresContext(q)): Promise<ZmGrenze> {
  const quartal = istZmMonat(period) ? { year: period.year, month: quarterOfMonth(period.month) } : period;
  const lieferungen = async (zeitraum: VatPeriod): Promise<Cents> =>
    (await zmQuellen(zeitraum, q, context)).reduce((s, quelle) => (quelle.art === "S" ? s : s + quelle.base), 0);
  const monate: Cents[] = [];
  for (const monat of monthsOfPeriod(quartal)) monate.push(await lieferungen(monat));
  const davor: VatPeriod[] = [];
  for (const frueher of vierQuartaleDavor(quartal)) if ((await lieferungen(frueher)) > ZM_QUARTAL_BIS) davor.push(frueher);
  return { grenzmonat: zmGrenzmonat(quartal, monate), davor };
}

const GRENZE = "50.000 €";

export interface ZmRhythmusHinweis {
  tone: "error" | "info";
  text: string;
  /** Vorschlag für die Einstellung, die Seite übernimmt ihn mit einem Klick */
  wechsel?: ZmWechsel;
  /** Wo die Meldung stattdessen steht, wenn dieser Zeitraum nicht gemeldet wird */
  zeitraum?: VatPeriod;
}

/** Monat, Quartal oder Kalenderjahr, je nach Einstellung; für einen anderen Zeitraum nur noch Berichtigungen */
export function zmZeitraumProblem(settings: readonly VatFrequencySetting[], period: VatPeriod, wechsel: readonly ZmWechsel[] = []): ZmRhythmusHinweis | null {
  const jaehrlich = zmJaehrlich(settings, period.year);
  const monatlich = !jaehrlich && !isZmJahr(period) && zmMonatlichAb(wechsel, period) !== null;
  if (jaehrlich === isZmJahr(period) && monatlich === istZmMonat(period)) return null;
  const text = jaehrlich
    ? `Für ${period.year} ist die jährliche Zusammenfassende Meldung eingestellt (§ 18a Abs. 9 UStG); ${istZmMonat(period) ? "den Monat" : "das Quartal"} meldest du nicht einzeln.`
    : monatlich
      ? `Im ${periodLabel(period)} ist die monatliche Zusammenfassende Meldung eingestellt (§ 18a Abs. 1 UStG); du meldest jeden Monat einzeln.`
      : `Für ${isZmJahr(period) ? period.year : periodLabel(period)} ist die Zusammenfassende Meldung je Quartal eingestellt.`;
  return { tone: "error", text, zeitraum: zmZeitraumDesMonats(settings, monthsOfPeriod(period)[0]!, wechsel) };
}

/** Passt der eingestellte Rhythmus zur Grenze? Nur solange der Zeitraum nicht gemeldet ist */
export function zmRhythmusHinweise(period: VatPeriod, wechsel: readonly ZmWechsel[], { grenzmonat, davor }: ZmGrenze): ZmRhythmusHinweis[] {
  const monatlich = zmMonatlichAb(wechsel, period);
  const quartal = istZmMonat(period) ? { year: period.year, month: quarterOfMonth(period.month) } : period;
  const [erster, , letzter] = monthsOfPeriod(quartal) as [VatPeriod, VatPeriod, VatPeriod];
  if (monatlich) {
    // Zurück geht es erst mit einem Quartal, dem vier Quartale unter der Grenze vorausgehen
    if (davor.length > 0 || grenzmonat || monthIndex(monatlich) > monthIndex(erster)) return [];
    return [
      {
        tone: "info",
        text: `In diesem und in den vier Quartalen davor lagen die innergemeinschaftlichen Lieferungen laut Buchungen nicht über ${GRENZE}. Du darfst wieder je Quartal melden (§ 18a Abs. 1 Satz 2 UStG).`,
        wechsel: { ...erster, monatlich: false },
      },
    ];
  }
  if (davor.length > 0) {
    return [
      {
        tone: "error",
        text: `Im ${davor.map(periodLabel).join(" und im ")} lagen die innergemeinschaftlichen Lieferungen über ${GRENZE}. In den vier Quartalen danach ist monatlich zu melden (§ 18a Abs. 1 Satz 2 UStG).`,
        wechsel: { ...erster, monatlich: true },
      },
    ];
  }
  if (!grenzmonat) return [];
  const name = `${MONTHS[grenzmonat.month - 1]} ${grenzmonat.year}`;
  if (grenzmonat.month === letzter.month) {
    const danach = letzter.month === 12 ? { year: letzter.year + 1, month: 1 } : { year: letzter.year, month: letzter.month + 1 };
    // Die Frist ist dieselbe; UStAE 18a.2 Abs. 2 Satz 3 lässt die Meldung für das Quartal zu
    return [
      {
        tone: "info",
        text: `Die innergemeinschaftlichen Lieferungen übersteigen ${GRENZE} erst im ${name}: Dieses Quartal meldest du noch in einer Meldung, danach monatlich (§ 18a Abs. 1 UStG).`,
        wechsel: { ...danach, monatlich: true },
      },
    ];
  }
  return [
    {
      tone: "error",
      text: `Die innergemeinschaftlichen Lieferungen übersteigen seit ${name} ${GRENZE} im Quartal. Die Meldung ist monatlich abzugeben${grenzmonat.month === erster.month ? "" : `, auch für den ${MONTHS[erster.month - 1]}`} (§ 18a Abs. 1 Satz 3 UStG).`,
      wechsel: { ...grenzmonat, monatlich: true },
    },
  ];
}

/**
 * Speichert den Wechsel; er ersetzt, was ab diesem Monat eingestellt war. Gemeldete Zeiträume bleiben: Was dazu nicht passt, lehnt Haben ab,
 * ebenso die Rückkehr zum Quartal, solange eines der vier davor über der Grenze lag.
 */
export async function speichereZmWechsel(actor: string, neu: ZmWechsel): Promise<void> {
  if (!neu.monatlich && neu.month % 3 !== 1) throw new VatError("Zurück zum Quartal geht es nur mit dessen Beginn.");
  if (!neu.monatlich) {
    const { davor } = await zmGrenze({ year: neu.year, month: quarterOfMonth(neu.month) });
    if (davor.length > 0) {
      throw new VatError(
        `Im ${davor.map(periodLabel).join(" und im ")} lagen die innergemeinschaftlichen Lieferungen über ${GRENZE}. So lange meldest du monatlich (§ 18a Abs. 1 Satz 2 UStG).`,
      );
    }
  }
  await withActor(actor, async (tx) => {
    const [bisher, settings, gemeldet] = [await ladeZmWechsel(tx), await loadFrequencies(tx), await gemeldeteZmZeitraeume(tx)];
    if (neu.monatlich && zmJaehrlich(settings, neu.year)) {
      throw new VatError(
        `Für ${neu.year} ist die jährliche Zusammenfassende Meldung eingestellt (§ 18a Abs. 9 UStG). Ändere zuerst den Voranmeldungszeitraum.`,
      );
    }
    const danach = geltendeZmWechsel([...bisher, neu]);
    const ab = monthIndex({ year: neu.year, month: neu.month - ((neu.month - 1) % 3) });
    const unpassend = gemeldet.filter((p) => !isZmJahr(p) && monthIndex(monthsOfPeriod(p)[0]!) >= ab && istZmMonat(p) !== (zmMonatlichAb(danach, p) !== null));
    if (unpassend.length > 0) {
      throw new VatError(
        `Für ${unpassend.map(periodLabel).join(", ")} ist schon eine Zusammenfassende Meldung abgegeben, die nicht dazu passt. Wähle einen späteren Beginn.`,
      );
    }
    // Eine Meldung, die gerade hinausgeht, käme sonst zweimal: für den Monat und für das Quartal
    const quartale = [0, 1, 2, 3].map((n) => ({ year: Math.floor((ab + n * 3) / 12), month: 41 + Math.floor(((ab + n * 3) % 12) / 3) }));
    const zeitraeume = quartale.flatMap((quartal) => [quartal, ...monthsOfPeriod(quartal)]);
    await sendesperrenFreiHalten(tx, [...new Map(zeitraeume.map((p) => [periodKey(p), SPERRE.zm(p)])).values()]);
    await tx.delete(zmWechsel).where(or(gt(zmWechsel.jahr, neu.year), and(eq(zmWechsel.jahr, neu.year), gte(zmWechsel.monat, neu.month))));
    await tx.insert(zmWechsel).values({ jahr: neu.year, monat: neu.month, monatlich: neu.monatlich });
  });
}
