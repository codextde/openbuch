import { DUNNING_LEVELS, dunningDaysError, dunningFeeError, formatDecimal, MAHNPLAN_AUS, type Mahnplan, type Mahnstufenplan, parseEuro } from "@haben/core";

/* Mahnplan als Formular: Zahlen als Text, leer = Vorgabe */

export type Stufe = keyof Mahnplan["stufen"];
export const STUFEN = ["1", "2", "3"] as const satisfies readonly Stufe[];

export type StufenTexte = Omit<Mahnstufenplan, "tage" | "frist" | "gebuehr"> & Record<"tage" | "frist" | "gebuehr", string>;
export type MahnplanTexte = { stufen: Record<Stufe, StufenTexte>; verzug: Mahnplan["verzug"] };

const jeStufe = <T>(wert: (stufe: Stufe) => T): Record<Stufe, T> => ({ "1": wert("1"), "2": wert("2"), "3": wert("3") });

export function planTexte(plan: Mahnplan | null): MahnplanTexte {
  const { stufen, verzug } = plan ?? MAHNPLAN_AUS;
  return {
    verzug,
    stufen: jeStufe((s) => {
      const { tage, frist, gebuehr, ...rest } = stufen[s];
      return {
        ...rest,
        tage: tage === null ? "" : String(tage),
        frist: frist === null ? "" : String(frist),
        gebuehr: gebuehr === null ? "" : formatDecimal(gebuehr),
      };
    }),
  };
}

const zahl = (text: string) => (text.trim() === "" ? null : Number(text));

export const planAusTexten = ({ stufen, verzug }: MahnplanTexte): Mahnplan => ({
  verzug,
  stufen: jeStufe((s) => {
    const { tage, frist, gebuehr, ...rest } = stufen[s];
    return { ...rest, tage: zahl(tage), frist: zahl(frist), gebuehr: gebuehr.trim() === "" ? null : parseEuro(gebuehr) };
  }),
});

/** Fehler je Feld, `mahnplan-tage-2`; Felder einer ausgeschalteten Stufe stehen nicht da und zählen nicht */
export function planFehler({ stufen }: MahnplanTexte): Record<string, string | null> {
  return Object.fromEntries(
    STUFEN.filter((s) => stufen[s].modus !== "aus").flatMap((s) => [
      [`mahnplan-tage-${s}`, dunningDaysError(stufen[s].tage)],
      [`mahnplan-frist-${s}`, dunningDaysError(stufen[s].frist)],
      [`mahnplan-gebuehr-${s}`, s === "1" ? null : dunningFeeError(stufen[s].gebuehr)],
    ]),
  );
}

/** Unlesbares in einer ausgeschalteten Stufe hält das Speichern nicht auf und geht als Vorgabe hinein */
export const ohneFehlerInAusgeschalteten = (texte: MahnplanTexte): MahnplanTexte => ({
  ...texte,
  stufen: jeStufe((s) => {
    const stufe = texte.stufen[s];
    if (stufe.modus !== "aus") return stufe;
    const gut = (text: string, fehler: (text: string) => string | null) => (fehler(text) ? "" : text);
    return { ...stufe, tage: gut(stufe.tage, dunningDaysError), frist: gut(stufe.frist, dunningDaysError), gebuehr: gut(stufe.gebuehr, dunningFeeError) };
  }),
});

const NAMEN: Record<Stufe, string> = { "1": DUNNING_LEVELS[1].label, "2": DUNNING_LEVELS[2].label, "3": DUNNING_LEVELS[3].label };

/** „Zahlungserinnerung und 1. Mahnung zur Freigabe, Letzte Mahnung automatisch“ */
export function planKurz(plan: Mahnplan): string {
  const teile = (["vorbereiten", "automatisch"] as const).flatMap((modus) => {
    const mit = STUFEN.filter((s) => plan.stufen[s].modus === modus).map((s) => NAMEN[s]);
    return mit.length > 0 ? [`${mit.join(", ").replace(/, ([^,]+)$/, " und $1")} ${modus === "automatisch" ? "automatisch" : "zur Freigabe"}`] : [];
  });
  return teile.join(", ") || "keine Stufe im Mahnlauf";
}

export const istAutomatisch = (plan: Mahnplan): boolean => STUFEN.some((s) => plan.stufen[s].modus === "automatisch");

/** „Mit diesem Plan gehen von selbst 40 E-Mails an 38 Kunden hinaus, höchstens 25 je Stunde.“ */
export function automatikText({ mails, kunden, jeLauf }: { mails: number; kunden: number; jeLauf: number }): string {
  const an = `${mails === 1 ? "geht von selbst eine E-Mail" : `gehen von selbst ${mails} E-Mails`} an ${kunden === 1 ? "einen Kunden" : `${kunden} Kunden`} hinaus`;
  return `Mit diesem Plan ${an}${mails > jeLauf ? `, höchstens ${jeLauf} je Stunde` : ""}.`;
}
