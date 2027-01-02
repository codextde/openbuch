import { KASSEN_STEUER_KEYS, type KassenSteuerSumme, type Tagesabschluss } from "@haben/core";
import { buildTagesabschlussPdf } from "@haben/dokumente";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { ladenkasseAbschluesse, ladenkasseTage } from "../../db/openbuch/ladenkasse.ts";
import { ladePrueftage, ladeTseVon, type Pruefbon } from "./pruefung/lesen.ts";

/* Ein Abschluss als Blatt, aus denselben Aufzeichnungen wie der Export für das Finanzamt (pruefung/dsfinvk.ts) */

const summe = (werte: readonly number[]): number => werte.reduce((bisher, wert) => bisher + wert, 0);

/** Woher das Bargeld kam oder wohin es ging; ein Storno zählt zu dem, was er zurücknimmt */
const BARGELD = { Umsatz: "Umsatz bar", Forderungsaufloesung: "Rechnungen bar bezahlt", Auszahlung: "An Kunden erstattet" } as const;
const fall = (bon: Pruefbon) => bon.positionen.find((p) => !p.gestrichen)!;
const bargeldName = (bon: Pruefbon) => {
  const { gvTyp, gvName, text } = fall(bon);
  return gvTyp in BARGELD ? BARGELD[gvTyp as keyof typeof BARGELD] : gvName || text;
};

function jeName(posten: readonly { name: string; betrag: number }[]) {
  const je = new Map<string, number>();
  for (const { name, betrag } of posten) je.set(name, (je.get(name) ?? 0) + betrag);
  return [...je].map(([name, betrag]) => ({ name, betrag }));
}

const jeSteuer = (steuern: readonly KassenSteuerSumme[]): KassenSteuerSumme[] =>
  KASSEN_STEUER_KEYS.flatMap((steuer) => {
    const teile = steuern.filter((s) => s.steuer === steuer);
    return teile.length > 0
      ? [{ steuer, brutto: summe(teile.map((t) => t.brutto)), netto: summe(teile.map((t) => t.netto)), ust: summe(teile.map((t) => t.ust)) }]
      : [];
  });

/** null, wenn es ihn nicht gibt. Mit `nurVon` findet nur, wer den Tag abgeschlossen hat: Der Kassierer kennt dessen Summen schon */
export async function ladeTagesabschluss(tagId: string, nurVon?: string): Promise<Tagesabschluss | null> {
  const gefunden = await db
    .select({ tag: ladenkasseTage, abschluss: ladenkasseAbschluesse })
    .from(ladenkasseAbschluesse)
    .innerJoin(ladenkasseTage, eq(ladenkasseTage.id, ladenkasseAbschluesse.tagId))
    .where(and(eq(ladenkasseAbschluesse.tagId, tagId), nurVon === undefined ? undefined : eq(ladenkasseAbschluesse.createdBy, nurVon)));
  const tage = await ladePrueftage(gefunden);
  const [eintrag] = tage;
  if (!eintrag) return null;
  const { tag, abschluss, bons } = eintrag;
  const tse = [...(await ladeTseVon(tage)).values()];
  const belege = bons.filter(({ bon }) => bon.ergebnis === "beleg");
  const verkauft = belege.filter((bon) => fall(bon).gvTyp === "Umsatz");
  const stornos = belege.filter(({ vorgang }) => vorgang.art === "storno");
  const bar = belege
    .filter((bon) => fall(bon).gvTyp !== "DifferenzSollIst")
    .flatMap((bon) => bon.zahlungen.filter(({ art }) => art === "Bar").map(({ betrag }) => ({ name: bargeldName(bon), betrag })));
  return {
    firma: tag.stammdaten.firma,
    kasse: tag.stammdaten.kasse,
    zNummer: tag.zNummer,
    tag: tag.tag,
    erstelltAm: abschluss.erstelltAm.toISOString(),
    belege: abschluss.erster !== null && abschluss.letzter !== null ? { erster: abschluss.erster, letzter: abschluss.letzter } : null,
    umsatz: {
      steuern: jeSteuer(verkauft.flatMap(({ steuern }) => steuern)),
      zahlungen: jeName(verkauft.flatMap(({ zahlungen }) => zahlungen)),
    },
    bargeld: { anfang: tag.anfangsbestand, bewegungen: jeName(bar), gezaehlt: abschluss.gezaehlt },
    stornos: { anzahl: stornos.length, betrag: summe(stornos.map(({ bon }) => bon.summe)) },
    abbrueche: bons.length - belege.length,
    ohneSignatur: bons.filter(({ bon }) => bon.ausfallId !== null).length,
    tse: tse.flatMap(({ seriennummer }) => seriennummer ?? []),
    test: tse.some(({ umgebung }) => umgebung !== "echt"),
  };
}

export async function tagesabschlussDatei(abschluss: Tagesabschluss): Promise<{ bytes: Uint8Array; filename: string; mimeType: string }> {
  const filename = `Tagesabschluss-${abschluss.zNummer}-${abschluss.tag}.pdf`;
  return { bytes: await buildTagesabschlussPdf(abschluss), filename, mimeType: "application/pdf" };
}
