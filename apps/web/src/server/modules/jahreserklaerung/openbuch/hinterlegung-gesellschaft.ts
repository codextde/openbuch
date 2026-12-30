import { type Abschluss, type BilanzVermerk, type Fehlbetrag, type HinterlegungBilanz, isGmbhOderUg, kapitalausweis, type Rechtsform } from "@haben/core";
import type { Company } from "../../stammdaten/index.ts";
import { jahresBilanzen } from "../bilanzen.ts";
import { bilanzVermerkeFuer } from "../restlaufzeiten.ts";
import { groessenklasseStand } from "./groessenklasse.ts";
import { kapitalanteile, kapitalkonten, vermerkeZusammen } from "./kapital.ts";

/*
 * Hinterlegung einer GmbH & Co. KG: Ohne natürliche Person als Vollhafter gelten für sie die Regeln der Kapitalgesellschaft
 * (§ 264a Abs. 1 HGB), auch die Erleichterung für Kleinstgesellschaften (§ 267a, § 326 Abs. 2 HGB). Negative Kapitalanteile stehen je Rolle
 * am Schluss der Aktivseite (§ 264c Abs. 2 Satz 5 und 6 HGB).
 */

/** Rechtsformen, die ihre Bilanz hinterlegen */
export const hinterlegt = (rechtsform: Rechtsform): boolean => isGmbhOderUg(rechtsform) || rechtsform === "gmbh_co_kg";

const HINWEIS =
  "Die Gesellschaft hat keine natürliche Person als persönlich haftenden Gesellschafter (§\u00a0264a HGB) und ist eine Kleinstgesellschaft (§\u00a0267a HGB). Ein Anhang wird nicht aufgestellt (§\u00a0264 Abs.\u00a01 Satz\u00a05 HGB).";

interface Bilanzen {
  report: Abschluss;
  vorjahr: Abschluss | null;
  vermerke: { jahr: BilanzVermerk[]; vorjahr: BilanzVermerk[] | null };
  maengel: string[];
  /** Fehlbeträge und Hinweis auf dem fertigen Blatt */
  ergaenze: (blatt: HinterlegungBilanz) => HinterlegungBilanz;
}

/** Kapital steht in der Hinterlegung als ein Posten (§ 264c Abs. 5 HGB), seine Gliederung bleibt weg */
const ohneKapital = (vermerke: BilanzVermerk[]) => vermerke.filter((v) => v.posten !== "passiva.A");

/** Bilanzen beider Jahre mit Vermerken, wie sie hinterlegt werden; bei der KG mit dem Kapital je Gesellschafter */
export async function hinterlegungsBilanzen(year: number, company: Company): Promise<Bilanzen> {
  const kr = company.kontenrahmen;
  const [{ report, vorjahr }, { maengel, ...vermerke }] = [await jahresBilanzen(year, kr), await bilanzVermerkeFuer(year, kr)];
  if (company.rechtsform !== "gmbh_co_kg") return { report, vorjahr, vermerke, maengel, ergaenze: (blatt) => blatt };
  const konten = await kapitalkonten(year);
  const jetzt = kapitalausweis(kr, report, kapitalanteile(konten));
  const davor = vorjahr && kapitalausweis(kr, vorjahr, kapitalanteile(konten, "anfang"));
  const klasse = (await groessenklasseStand(year))?.klasse.mindestens;
  return {
    report: jetzt.report,
    vorjahr: davor?.report ?? null,
    vermerke: {
      jahr: ohneKapital(vermerkeZusammen(vermerke.jahr, jetzt)),
      vorjahr: davor && ohneKapital(vermerkeZusammen(vermerke.vorjahr ?? [], davor)),
    },
    maengel: [
      ...maengel,
      ...(konten.ohneZuordnung.length > 0 ? ["Kapital ohne Gesellschafter: Ordne die Buchungen unter Gesellschafter, Kapitalkonten zu."] : []),
      ...(jetzt.kapital.ergebnis !== 0 ? ["Das Ergebnis ist noch nicht auf die Gesellschafter verteilt."] : []),
      ...(klasse && klasse !== "kleinst"
        ? ["Die Gesellschaft liegt über den Grenzen des § 267a HGB. Sie braucht einen Anhang und legt den Abschluss offen; das macht die Steuerberatung."]
        : []),
    ],
    ergaenze: (blatt) => mitFehlbetraegen({ ...blatt, hinweis: HINWEIS }, jetzt.fehlbetraege, davor?.fehlbetraege ?? null),
  };
}

function mitFehlbetraegen(blatt: HinterlegungBilanz, jahr: Fehlbetrag[], vorjahr: Fehlbetrag[] | null): HinterlegungBilanz {
  const labels = [...new Set([...jahr, ...(vorjahr ?? [])].map((f) => f.label))];
  const betrag = (liste: Fehlbetrag[], label: string) => liste.find((f) => f.label === label)?.betrag ?? 0;
  const zeilen = labels.map((label) => ({ label, betrag: betrag(jahr, label), vorjahr: vorjahr && betrag(vorjahr, label) }));
  const { summeAktiva } = blatt;
  return {
    ...blatt,
    aktiva: [...blatt.aktiva, ...zeilen],
    summeAktiva: {
      ...summeAktiva,
      betrag: summeAktiva.betrag + zeilen.reduce((s, z) => s + z.betrag, 0),
      vorjahr: summeAktiva.vorjahr === null ? null : summeAktiva.vorjahr + zeilen.reduce((s, z) => s + (z.vorjahr ?? 0), 0),
    },
  };
}
