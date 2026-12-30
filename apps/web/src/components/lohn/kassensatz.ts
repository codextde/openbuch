import { type BasisPoints, formatHundredths, type Kassensatz, parsePercent, type U1Tarif, u1Satz } from "@haben/core";
import type { FieldErrors } from "../../lib/use-submit-check.ts";

/* Sätze einer Krankenkasse im Formular: Texte, Prüfung und die Zusammenfassung in einem Satz */

export interface TarifText {
  erstattung: string;
  satz: string;
}

export interface SatzTexte {
  /** JJJJ-MM */
  monat: string;
  zusatzbeitrag: string;
  u2: string;
  tarife: TarifText[];
  /** Stelle des gewählten Tarifs; null ohne U1 */
  gewaehlt: number | null;
}

export type SatzFeld = "zusatzbeitrag" | "u2" | `erstattung${number}` | `satz${number}`;

const LEERER_TARIF: TarifText = { erstattung: "", satz: "" };

/** 8000 → „80“, 245 → „2,45“ */
export const prozent = (bp: BasisPoints): string =>
  formatHundredths(bp)
    .replace(/,00$/, "")
    .replace(/(,\d)0$/, "$1");

export function satzTexte(satz: Kassensatz | null, monat: string): SatzTexte {
  if (!satz) return { monat, zusatzbeitrag: "", u2: "", tarife: [LEERER_TARIF], gewaehlt: 0 };
  const stelle = satz.u1Tarife.findIndex((t) => t.erstattung === satz.u1Erstattung);
  return {
    monat,
    zusatzbeitrag: prozent(satz.zusatzbeitrag),
    u2: prozent(satz.u2),
    tarife: satz.u1Tarife.length > 0 ? satz.u1Tarife.map((t) => ({ erstattung: prozent(t.erstattung), satz: prozent(t.satz) })) : [LEERER_TARIF],
    gewaehlt: stelle < 0 ? null : stelle,
  };
}

const lies = (text: string) => {
  const bp = parsePercent(text);
  return bp !== null && bp >= 0 && bp <= 10_000 ? bp : null;
};

/** Werte für den Server und je Feld die Meldung; leere Tarife fallen weg */
export function satzLesen(t: SatzTexte): { werte: Kassensatz; fehler: FieldErrors<SatzFeld> } {
  const zusatzbeitrag = lies(t.zusatzbeitrag);
  const u2 = lies(t.u2);
  const fehler: Partial<FieldErrors<SatzFeld>> = {
    zusatzbeitrag: zusatzbeitrag === null ? "Trag den Zusatzbeitrag ein, etwa 2,69." : null,
    u2: u2 === null ? "Trag die Umlage U2 ein, etwa 0,44." : null,
  };
  const tarife: U1Tarif[] = [];
  for (const [i, zeile] of t.tarife.entries()) {
    if (!zeile.erstattung.trim() && !zeile.satz.trim()) continue;
    const [erstattung, satz] = [lies(zeile.erstattung), lies(zeile.satz)];
    fehler[`erstattung${i}`] =
      erstattung === null ? "Trag die Erstattung ein, etwa 80." : tarife.some((x) => x.erstattung === erstattung) ? "Diese Erstattung steht schon da." : null;
    fehler[`satz${i}`] = satz === null ? "Trag den Umlagesatz ein, etwa 1,6." : null;
    if (erstattung === null || satz === null) continue;
    tarife.push({ erstattung, satz });
  }
  const erstattung = t.gewaehlt === null ? null : lies(t.tarife[t.gewaehlt]?.erstattung ?? "");
  const gewaehlt = tarife.find((x) => x.erstattung === erstattung)?.erstattung ?? null;
  return {
    werte: { gueltigAb: `${t.monat}-01`, zusatzbeitrag: zusatzbeitrag ?? 0, u1Tarife: tarife, u1Erstattung: gewaehlt, u2: u2 ?? 0 },
    fehler: fehler as FieldErrors<SatzFeld>,
  };
}

/** „Zusatzbeitrag 2,69 %, U1 1,6 % (Erstattung 70 %), U2 0,44 %“ */
export function satzText(s: Omit<Kassensatz, "gueltigAb">): string {
  const u1 = u1Satz(s);
  return [
    `Zusatzbeitrag ${prozent(s.zusatzbeitrag)} %`,
    u1 === null ? "ohne U1-Tarif" : `U1 ${prozent(u1)} % (Erstattung ${prozent(s.u1Erstattung!)} %)`,
    `U2 ${prozent(s.u2)} %`,
  ].join(", ");
}
