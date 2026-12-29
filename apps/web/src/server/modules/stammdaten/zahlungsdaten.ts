import { compactIban, isValidIban } from "@haben/core";
import { db, schema } from "../../db/index.ts";
import { paymentTerms } from "../../db/openbuch/zahlungsbedingungen.ts";
import { UserError } from "../../errors.ts";
import type { KontoRechte } from "../../rechte/konto.ts";
import { type CompanyInput, loadCompany } from "./company.ts";

/** Wohin Kunden zahlen: Wer hier etwas ändert, leitet das Geld jeder neuen Rechnung um */
const ZAHLUNGSDATEN = ["bank", "iban", "bic", "kontoinhaber", "glaeubigerId", "zahlungslink"] as const;

/** Das Recht auf die Einstellungen reicht dafür nicht, wie bei den weiteren Bankverbindungen; ein fehlendes Feld bleibt unverändert */
export async function zahlungsdatenNurVomInhaber(user: KontoRechte, eingabe: Pick<CompanyInput, (typeof ZAHLUNGSDATEN)[number]>): Promise<void> {
  if (user.konto === "inhaber") return;
  const vorher = await loadCompany();
  const ohneLeerzeichen = (wert: string) => wert.replaceAll(/\s/g, "");
  if (ZAHLUNGSDATEN.some((feld) => eingabe[feld] !== undefined && ohneLeerzeichen(eingabe[feld]) !== ohneLeerzeichen(vorher[feld])))
    throw new UserError("Bankverbindung, Gläubiger-ID und Zahlungslink ändert nur ein Inhaber.");
}

/** Länge der IBAN je Land im SEPA-Raum; ohne sie ließe sich im Fließtext nicht sagen, wo eine endet */
const IBAN_LAENGE: Readonly<Record<string, number>> = Object.fromEntries(
  "AD24 AT20 BE16 BG22 CH21 CY28 CZ24 DE22 DK18 EE20 ES24 FI18 FR27 GB22 GI23 GR27 HR21 HU28 IE22 IS26 IT27 LI21 LT20 LU20 LV21 MC27 MT31 NL18 NO15 PL28 PT25 RO24 SE24 SI19 SK24 SM27 VA22"
    .split(" ")
    .map((eintrag) => [eintrag.slice(0, 2), Number(eintrag.slice(2))]),
);

/** Alle gültigen IBANs in einem Text oder Objekt, auch mit Leerzeichen, Punkten oder Strichen dazwischen */
function ibansIn(wert: unknown): Set<string> {
  const text = compactIban(JSON.stringify(wert) ?? "").replaceAll(/\\[NRT]|[^A-Z0-9]/g, "");
  return new Set(
    [...text.matchAll(/(?=([A-Z]{2})\d{2})/g)].flatMap(({ index, 1: land }) => {
      const iban = text.slice(index, index + (IBAN_LAENGE[land!] ?? 0));
      return iban && isValidIban(iban) ? [iban] : [];
    }),
  );
}

/**
 * Texte und Gestaltung, die auf jeder Rechnung stehen: Ohne Inhaber zu sein trägt niemand dort eine IBAN ein, die nicht schon in
 * den Firmendaten, einem Markenprofil, den weiteren Bankverbindungen oder einem dieser Texte steht. Sonst wäre die Sperre oben mit
 * einem Satz umgangen.
 */
export async function keineFremdeIban(user: KontoRechte, eingabe: unknown): Promise<void> {
  if (user.konto === "inhaber") return;
  const neu = ibansIn(eingabe);
  if (neu.size === 0) return;
  const tabellen = [schema.letterheadProfiles, schema.bankverbindungen, schema.textBlocks, paymentTerms];
  const bekannt = ibansIn([await loadCompany(), ...(await Promise.all(tabellen.map((tabelle) => db.select().from(tabelle))))]);
  if ([...neu].some((iban) => !bekannt.has(iban))) throw new UserError("Eine andere IBAN trägt nur ein Inhaber ein, auch in Texten.");
}
