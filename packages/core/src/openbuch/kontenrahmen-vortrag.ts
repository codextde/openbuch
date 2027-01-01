import { postenOf } from "../hgb.ts";
import { kontoImKontenrahmen } from "../kontenrahmen-wechsel.ts";
import type { Cents } from "../money.ts";
import { ACCOUNTS, type Kontenrahmen } from "../posting.ts";
import { isPersonengesellschaft, type Rechtsform } from "../rechtsform.ts";
import { carriesForward, type KontoSaldo } from "../vortrag.ts";
import { bilanzVortrag, istErgebnisverwendung } from "./gesellschafterkapital.ts";

/*
 * Vortrag einer Bilanz in den anderen Kontenrahmen: Jedes Bestandskonto bekommt genau ein neues Konto, also bleibt die Summe aller
 * Vorträge null, und beide stehen im selben Posten der Bilanz (Bilanzidentität, § 252 Abs. 1 Nr. 1 HGB:
 * https://www.gesetze-im-internet.de/hgb/__252.html).
 */

/** Warum der Saldo eines Bestandskontos nicht auf diesem Konto des anderen Kontenrahmens weiterläuft; null = es geht */
export function vortragszielProblem(von: Kontenrahmen, konto: string, nach: Kontenrahmen, ziel: string): string | null {
  // Die Rolle im anderen Rahmen passt immer; nur ein selbst gewähltes Konto kann in einem anderen Posten liegen
  if (kontoImKontenrahmen(von, nach, konto) === ziel) return null;
  if (!/^\d{4}$/.test(ziel)) return `Für Konto ${konto} fehlt eine vierstellige Nummer im ${nach}.`;
  if (!carriesForward(nach, ziel) || postenOf(nach, ziel) === null) return `${ziel} ist im ${nach} kein Bestandskonto. Nimm für ${konto} ein anderes.`;
  if (postenOf(von, konto) === postenOf(nach, ziel)) return null;
  return `${ziel} steht im ${nach} in einem anderen Posten der Bilanz als ${konto} im ${von}. Nimm ein Konto aus demselben Posten.`;
}

/** Vorträge mit den neuen Konten; zwei alte Konten dürfen auf demselben neuen landen. `ziel` null = das Konto fehlt in der Zuordnung */
export function vortraegeUebertragen(vortraege: readonly KontoSaldo[], ziel: (konto: string) => string | null): { salden: KontoSaldo[]; ohne: string[] } {
  const salden = new Map<string, Cents>();
  const ohne: string[] = [];
  for (const { account, saldo } of vortraege) {
    const neu = ziel(account);
    if (neu === null) ohne.push(account);
    else salden.set(neu, (salden.get(neu) ?? 0) + saldo);
  }
  return { salden: [...salden].map(([account, saldo]) => ({ account, saldo })), ohne };
}

/**
 * Salden der Jahre vor einem Wechsel mit den Konten des neuen Rahmens: Bestände stehen auf ihrem neuen Konto, das Ergebnis aller
 * dieser Jahre als eine Zeile auf einem Erlöskonto. So rechnet bilanzVortrag es mit den Jahren danach zusammen, als hätte es den
 * Wechsel nie gegeben.
 */
export function vorjahreImNeuenRahmen(
  rechtsform: Rechtsform,
  von: Kontenrahmen,
  nach: Kontenrahmen,
  salden: readonly KontoSaldo[],
  ziel: (konto: string) => string | null,
): { salden: KontoSaldo[]; ohne: string[] } {
  const imErgebnis = ({ account }: KontoSaldo) => !carriesForward(von, account) || (isPersonengesellschaft(rechtsform) && istErgebnisverwendung(account));
  const bestand = bilanzVortrag(
    rechtsform,
    von,
    salden.filter((s) => !imErgebnis(s)),
  );
  const uebertragen = vortraegeUebertragen(
    [...bestand].map(([account, saldo]) => ({ account, saldo })),
    ziel,
  );
  const ergebnis = salden.filter(imErgebnis).reduce((summe, { saldo }) => summe + saldo, 0);
  return { ...uebertragen, salden: [...uebertragen.salden, ...(ergebnis === 0 ? [] : [{ account: ACCOUNTS[nach].erloese[1900], saldo: ergebnis }])] };
}
