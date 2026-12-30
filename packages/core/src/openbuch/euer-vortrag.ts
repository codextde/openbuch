import { type OwnAccountParent, resolveOwnAccount } from "../elternkonto.ts";
import { INHABERKAPITAL } from "../inhaberkapital.ts";
import { euerZuordnung } from "../journal-euer.ts";
import { isPrivateAccount } from "../manual.ts";
import type { Cents } from "../money.ts";
import { ACCOUNTS, type Kontenrahmen } from "../posting.ts";
import { carriesForward, type KontoSaldo, VORTRAG_ACCOUNTS } from "../vortrag.ts";

/*
 * Saldenvortrag bei der Einnahmenüberschussrechnung. Sie braucht keinen (§ 4 Abs. 3 EStG), aber ohne ihn stimmt kein Konto mit
 * Kontoauszug, offenen Posten oder Darlehen überein. OpenBuch rechnet ihn deshalb für die Anzeige und bucht nichts: Er ist
 * nach jeder Nachbuchung im Vorjahr von selbst richtig und ändert weder EÜR noch Voranmeldung.
 */

/** Selbst geschuldete Umsatzsteuer und die Vorsteuer daraus: ohne Zeile in der EÜR, beginnen aber jedes Jahr bei null wie die übrige Umsatzsteuer */
function erwerbsteuer(kontenrahmen: Kontenrahmen): ReadonlySet<string> {
  const a = ACCOUNTS[kontenrahmen];
  return new Set([a.ustRc, a.vorsteuerRc, ...Object.values(a.ustIge), ...Object.values(a.vorsteuerIge)]);
}

const ERWERBSTEUER = { SKR03: erwerbsteuer("SKR03"), SKR04: erwerbsteuer("SKR04") };

/**
 * Zählt das Bestandskonto in der EÜR und beginnt deshalb bei null? Umsatzsteuer, Vorsteuer und sofort abgezogene Geräte ja. Zwei
 * Ausnahmen, die beide erst eine Zahlung auflöst: offene Löhne und Abgaben und die Umsatzsteuer offener Rechnungen bei Ist.
 */
function zaehltInDerEuer(kontenrahmen: Kontenrahmen, konto: string): boolean {
  if (Object.values(ACCOUNTS[kontenrahmen].ustNichtFaellig).includes(konto as never)) return false;
  const zeile = euerZuordnung(kontenrahmen, konto);
  return ERWERBSTEUER[kontenrahmen].has(konto) || (zeile !== null && zeile !== "personal");
}

/**
 * Trägt das Konto bei der EÜR seinen Saldo ins nächste Jahr? Geld, Geldtransit, Darlehen, Anlagen, Forderungen, Verbindlichkeiten,
 * Anzahlungen und offene Löhne ja; was in der EÜR zählt (auch Umsatzsteuer und Vorsteuer), Privat- und Kapitalkonten nein.
 */
export function traegtInDerEuerVor(kontenrahmen: Kontenrahmen, konto: string): boolean {
  return (
    carriesForward(kontenrahmen, konto) &&
    !konto.startsWith("9") &&
    !isPrivateAccount(kontenrahmen, konto) &&
    ![INHABERKAPITAL[kontenrahmen], ...Object.values(VORTRAG_ACCOUNTS[kontenrahmen])].includes(konto) &&
    !zaehltInDerEuer(kontenrahmen, konto)
  );
}

/**
 * Vorträge aus den Salden der Vorjahre und den Anfangsbeständen von Bankkonten und Darlehen. Das Gegenkonto Saldenvorträge
 * (9000) gleicht sie aus, die Summe ist null.
 */
export function euerVortrag(
  kontenrahmen: Kontenrahmen,
  salden: readonly KontoSaldo[],
  anfangsbestaende: readonly KontoSaldo[] = [],
  eigene: ReadonlyMap<string, OwnAccountParent> = new Map(),
): Map<string, Cents> {
  const vortrag = new Map<string, Cents>();
  const vorgetragen = salden.filter(({ account }) => traegtInDerEuerVor(kontenrahmen, resolveOwnAccount(kontenrahmen, account, eigene)));
  for (const { account, saldo } of [...vorgetragen, ...anfangsbestaende]) vortrag.set(account, (vortrag.get(account) ?? 0) + saldo);
  for (const [account, saldo] of vortrag) if (saldo === 0) vortrag.delete(account);
  const summe = [...vortrag.values()].reduce((s, saldo) => s + saldo, 0);
  if (summe !== 0) vortrag.set(ACCOUNTS[kontenrahmen].saldenvortrag, -summe);
  return vortrag;
}
