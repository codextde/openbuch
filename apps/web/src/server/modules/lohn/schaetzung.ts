import { abrechnungszeitraum, einzugsstelle, type GeschaetzteAbrechnung } from "@haben/core";
import { db, type Db, type Tx } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { berechneMonat, vermerkImMonat } from "./berechnung.ts";
import { payslipMitarbeiter } from "./employees.ts";
import type { Employee } from "./lohndaten.ts";
import { beschaeftigteImMonat, type PayslipMitStorno, payslipsImMonat } from "./payroll.ts";

/*
 * Voraussichtliche Beiträge eines Monats, solange er nicht festgeschrieben ist (§ 23 Abs. 1 Satz 2 und 3 SGB IV): der Entwurf,
 * sonst die Rechnung aus den Lohndaten, sonst der letzte Monat ohne Einmalzahlung (Satz 4 lässt sie weg). Wer den ganzen Monat ohne
 * Lohn fehlt, etwa in Elternzeit, ist nicht dabei: Beiträge sind nur aus dem Lohn der Arbeit zu erwarten, die geleistet wird.
 */

export type Beitragsschaetzung = { employeeId: string; name: string } & ({ abrechnung: GeschaetzteAbrechnung } | { abrechnung: null });

const VORMONATE = 6;

const ohneLohn = (e: Employee, jahr: number, monat: number): boolean =>
  abrechnungszeitraum(jahr, monat, e.eintritt, e.austritt, e.fehlzeiten)?.lohnzeiten.length === 0;

/** Letzte festgeschriebene Abrechnung vor dem Monat ohne Einmalzahlung, bei derselben Einzugsstelle */
function letzte(e: Employee, frueher: PayslipMitStorno[]): PayslipMitStorno | undefined {
  const stelle = einzugsstelle(payslipMitarbeiter(e))?.betriebsnummer;
  return frueher.find(
    (p) =>
      p.employeeId === e.id &&
      p.lockedAt &&
      !p.storno &&
      p.bestandteile.every((b) => b.laufend && b.wirkung !== "netto") &&
      einzugsstelle(p.mitarbeiter)?.betriebsnummer === stelle,
  );
}

export async function beitragsschaetzung(jahr: number, monat: number, q: Db | Tx = db): Promise<Beitragsschaetzung[]> {
  const { bundesland } = await loadCompany(q);
  const payslips = await payslipsImMonat(jahr, monat, q);
  const aktiv = (e: Employee) => payslips.find((p) => p.employeeId === e.id && !p.storno);
  const offen = (await beschaeftigteImMonat(jahr, monat, q)).filter((e) => e.art !== "ggf" && !vermerkImMonat(e, jahr, monat) && !aktiv(e)?.lockedAt);
  const quelle = (p: Pick<PayslipMitStorno, "mitarbeiter" | "svBrutto" | "sv">, grundlage: GeschaetzteAbrechnung["grundlage"]): GeschaetzteAbrechnung => ({
    jahr,
    monat,
    person: p.mitarbeiter,
    svBrutto: p.svBrutto,
    sv: p.sv,
    grundlage,
  });
  const alle = await Promise.all(
    offen.map(async (e) => {
      const entwurf = aktiv(e);
      if (entwurf) return { e, abrechnung: quelle(entwurf, "entwurf") };
      const r = bundesland ? await berechneMonat(q, e, jahr, monat, bundesland) : null;
      return { e, abrechnung: r?.ok ? quelle(r, "lohndaten") : null };
    }),
  );
  const ausMonat = alle.filter((x) => x.abrechnung || !ohneLohn(x.e, jahr, monat));
  const frueher = ausMonat.some((x) => !x.abrechnung) ? await vormonate(jahr, monat, q) : [];
  return ausMonat.map(({ e, abrechnung }) => {
    const p = abrechnung ? undefined : letzte(e, frueher);
    return { employeeId: e.id, name: `${e.vorname} ${e.nachname}`, abrechnung: p ? quelle(p, "vormonat") : abrechnung };
  });
}

/** Abrechnungen der letzten Monate, neueste zuerst */
async function vormonate(jahr: number, monat: number, q: Db | Tx): Promise<PayslipMitStorno[]> {
  const monate = Array.from({ length: VORMONATE }, (_, i) => jahr * 12 + monat - 2 - i);
  return (await Promise.all(monate.map((n) => payslipsImMonat(Math.floor(n / 12), (n % 12) + 1, q)))).flat();
}
