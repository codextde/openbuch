import {
  type Cents,
  GEWST_HINZURECHNUNG_STANDARDKONTEN,
  gewinnermittlungImJahr,
  type GewstHinzurechnung,
  type HinzurechnungArt,
  hinzurechnungAusEuer,
  hinzurechnungAusSalden,
} from "@haben/core";
import { firmaImJahr } from "../../buchhaltung/index.ts";
import { euerMitZinskonten } from "../../auswertungen/index.ts";
import { saldenMitKonto } from "../../koerperschaft/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { euerYear } from "../annual.ts";
import { einzelBilanzgewinn } from "../bilanzgewinn.ts";

type Sonderverguetungen = Partial<Record<HinzurechnungArt, Cents>>;

/** Steuerlicher Gewinn der Gesamthand: mit Bilanz aus dem Abschluss, sonst laut EÜR */
export async function gesamthandsgewinn(year: number): Promise<Cents> {
  const bilanz = gewinnermittlungImJahr(await loadCompany(), year) === "bilanz";
  return (bilanz ? await einzelBilanzgewinn(year) : await euerYear(year)).gewinn;
}

/**
 * Gewinn und Hinzurechnung einer Personengesellschaft. Mit Bilanz zählen die Salden der Konten; Vergütungen an Mitunternehmer haben
 * dort eigene Konten ohne Hinzurechnung. Was außerhalb der Bücher erfasst ist, geht je Gruppe ab (Vergütungen) und dazu (Zinsen
 * im Sonderbetrieb), wie bei der EÜR.
 */
export async function gewerbesteuerGrundlage(
  year: number,
): Promise<{ gewinn: Cents; hinzurechnungen: (sonderzinsen: Cents, verguetungen: Sonderverguetungen) => GewstHinzurechnung[] }> {
  const company = await loadCompany();
  if (gewinnermittlungImJahr(company, year) === "bilanz") {
    const firma = await firmaImJahr(year);
    const kr = firma.kontenrahmen;
    const [{ gewinn }, salden] = await Promise.all([einzelBilanzgewinn(year), saldenMitKonto(firma, year)]);
    const auf = (art: string, saldo: Cents) => ({ account: GEWST_HINZURECHNUNG_STANDARDKONTEN[kr][art]?.[0] ?? "", saldo });
    return {
      gewinn,
      hinzurechnungen: (sonderzinsen, verguetungen) =>
        hinzurechnungAusSalden(kr, year, [...salden, auf("zinsen", sonderzinsen), ...Object.entries(verguetungen).map(([art, betrag]) => auf(art, -betrag))]),
    };
  }
  const [{ euer, gebuehren, steuerzinsen }, { gewinn }] = await Promise.all([euerMitZinskonten(year), euerYear(year)]);
  return {
    gewinn,
    hinzurechnungen: (sonderzinsen, verguetungen) =>
      hinzurechnungAusEuer(company.kontenrahmen, year, euer.ausgaben, gebuehren, sonderzinsen, verguetungen, steuerzinsen),
  };
}
