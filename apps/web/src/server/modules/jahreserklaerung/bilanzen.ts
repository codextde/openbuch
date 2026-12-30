import {
  abschluss,
  gewinnermittlungImJahr,
  isPersonengesellschaft,
  type Abschluss,
  type Kontenrahmen,
  type KontoSaldo,
  verrechnungZusammen,
} from "@haben/core";
import { ledgerRange, saldenliste, uebernahmen } from "../buchhaltung/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";

/**
 * Bilanz zum 31.12. des Jahres und die Vorjahresspalte, wie Hinterlegung und Restlaufzeiten sie zeigen. Die Vorjahresspalte
 * (§ 265 Abs. 2 HGB) kommt aus der Spalte „Eröffnung“ der Saldenliste: Die Salden zum 1. Januar sind die Schlussbilanz des
 * Vorjahres (Bilanzidentität, § 252 Abs. 1 Nr. 1 HGB), ob vorgetragen oder per Eröffnungsbuchung übernommen; dazu kommt,
 * was im Jahr gegen 9000 übernommen ist (Umzug, Anlagen). Ohne Salden zum 1. Januar gibt es keine (erstes Geschäftsjahr).
 */
export async function jahresBilanzen(year: number, kontenrahmen: Kontenrahmen): Promise<{ report: Abschluss; vorjahr: Abschluss | null }> {
  const company = await loadCompany();
  const einstellung = wirtschaftsjahrEinstellung(company);
  const rows = (await saldenliste(ledgerRange(einstellung, year), { aufgeloest: true })).filter((r) => r.kontenrahmen === kontenrahmen);
  const salden = (liste: KontoSaldo[]) => (isPersonengesellschaft(company.rechtsform) ? verrechnungZusammen(kontenrahmen, liste) : liste);
  const report = abschluss(kontenrahmen, salden(rows.map((r) => ({ account: r.account, saldo: r.saldo }))));
  // Eine geprüfte Übergangseröffnung ist keine Bilanz des vorherigen EÜR-Jahres (#418).
  if (gewinnermittlungImJahr(company, year - 1) !== "bilanz") return { report, vorjahr: null };
  const anfang = new Map<string, number>();
  for (const { account, saldo } of [
    ...rows.map((r) => ({ account: r.account, saldo: r.eroeffnung })),
    ...(await uebernahmen(einstellung, year, kontenrahmen)),
  ]) {
    anfang.set(account, (anfang.get(account) ?? 0) + saldo);
  }
  const eroeffnung = salden([...anfang].map(([account, saldo]) => ({ account, saldo }))).filter(({ saldo }) => saldo !== 0);
  return { report, vorjahr: eroeffnung.length > 0 ? abschluss(kontenrahmen, eroeffnung) : null };
}
