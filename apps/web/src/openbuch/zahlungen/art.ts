import { compactIban, isEwrIban, isValidIban, SEPA_AUSSERHALB_EWR } from "@haben/core";
import { FINTS_BANKEN } from "../../lib/fints-banken.ts";
import type { UeberweisungPosten, Zahlungszeile } from "../../server/modules/zahlungen/index.ts";

export const ART_TEXT: Record<Zahlungszeile["art"], string> = {
  beleg: "Belege",
  frei: "Ohne Beleg",
  eigen: "Umbuchungen",
  lohn: "Lohn",
  steuer: "Steuern",
};

export const ARTEN = Object.keys(ART_TEXT) as Zahlungszeile["art"][];

/** Name der Zeile für Kontrollkästchen und Menüs */
export const zeilenName = (z: Zahlungszeile): string =>
  z.beleg ? `${z.titel} ${z.untertitel === "ohne Rechnungsnummer" ? "" : z.untertitel}`.trim() : `${z.titel}, ${z.untertitel}`;

/** Woran man die Bank einer IBAN erkennt: Name, soweit bekannt, sonst Bankleitzahl oder Land; leer bei ungültiger IBAN */
export function bankZurIban(eingabe: string): string {
  const iban = compactIban(eingabe);
  if (!isValidIban(iban)) return "";
  if (!iban.startsWith("DE")) return SEPA_AUSSERHALB_EWR[iban.slice(0, 2)] ?? new Intl.DisplayNames("de", { type: "region" }).of(iban.slice(0, 2)) ?? "";
  const blz = iban.slice(4, 12);
  const bank = FINTS_BANKEN.find((b) => b.kontoBlz === blz) ?? FINTS_BANKEN.find((b) => b.blz === blz && !b.kontoBlz);
  const nummer = `BLZ ${blz.slice(0, 3)} ${blz.slice(3, 6)} ${blz.slice(6)}`;
  return bank ? `${bank.name}, ${nummer}` : nummer;
}

/** Ob das Formular nach der BIC fragt: nur für SEPA-Länder außerhalb des EWR */
export const brauchtBic = (iban: string): boolean => isValidIban(iban) && !isEwrIban(iban);

export const standText = (p: UeberweisungPosten): { text: string; tone: "ok" | "neutral" | "warn" } =>
  p.stand === "gefunden"
    ? { text: "Im Kontoauszug", tone: "ok" }
    : p.stand === "nicht_ausgefuehrt"
      ? { text: "Nicht ausgeführt", tone: "neutral" }
      : { text: "Erzeugt", tone: "warn" };
