import {
  type Cents,
  ebilanzZuordnung,
  EIGENKAPITAL_STELLEN,
  eigenkapitalkonten,
  type Eigenkapitalkonto,
  formatEuro,
  gesellschaftPosition,
  istErgebnisverwendung,
  type Kapitalperson,
  kapitalpositionen,
  kapitalZuordnung,
  restlaufzeitPositionen,
  vortragskonto,
} from "@haben/core";
import { type EbilanzGesellschafter, ebilanzPositionen, type EbilanzTaxonomie } from "@haben/elster";
import { db } from "../../../db/index.ts";
import type { Company } from "../../stammdaten/index.ts";
import type { EbilanzHinweis } from "../ebilanz.ts";
import { bestaetigteRestlaufzeiten } from "../restlaufzeiten.ts";
import { beteiligt } from "./gewinnverteilung.ts";
import { type KapitalJeGesellschafter, type Kapitalkonten, kapitalkonten, kapitalzeilen } from "./kapital.ts";
import { type GesellschafterSteuern, gesellschafterSteuern } from "./steuern.ts";

/*
 * Gesamthandsbilanz einer Personengesellschaft für die E-Bilanz (§ 5b EStG): Kapital, Forderungen und Verbindlichkeiten je
 * Gesellschafter, Entwicklung der Eigenkapitalkonten (KKE) und der Betriebsvermögensvergleich daraus. Sonder- und
 * Ergänzungsbilanzen sind eigene Datensätze, die OpenBuch nicht sendet.
 */

/** Salden der Kapitalkonten je Person; Vorjahre stehen auf dem Konto, auf das sie vorgetragen sind */
async function kapitalpersonen(company: Company, { jahr, rows }: Kapitalkonten): Promise<Kapitalperson[]> {
  const kr = company.kontenrahmen;
  const zeilen = await kapitalzeilen(db, company, jahr);
  const salden = (gehoert: (z: (typeof zeilen)[number]) => boolean) => {
    const je = new Map<string, Cents>();
    for (const { zeile } of zeilen.filter(gehoert)) {
      const account = zeile.entry === "vortrag" ? vortragskonto(kr, zeile.account) : zeile.account;
      je.set(account, (je.get(account) ?? 0) + zeile.saldo);
    }
    return [...je].map(([account, saldo]) => ({ account, saldo }));
  };
  return [
    ...rows.map((r) => ({ rolle: r.gesellschafter.role, salden: salden((z) => z.partner === r.gesellschafter.number) })),
    // Ohne Gesellschafter gebucht: nach der Rolle, die das Konto nennt
    ...(["vollhafter", "teilhafter"] as const).map((rolle) => ({
      rolle,
      salden: salden((z) => z.partner === null && kapitalZuordnung(kr, z.zeile.account)?.rolle === rolle),
    })),
  ];
}

/** Ein Gesellschafter in Stammdaten und KKE; Beteiligungsschlüssel ist der Schlüssel des Jahres für den Restgewinn */
function gesellschafterDaten({ gesellschafter: g, konten }: KapitalJeGesellschafter, s: GesellschafterSteuern): EbilanzGesellschafter {
  const zeile = s.rows.find((r) => r.number === g.number);
  return {
    nummer: g.number,
    name: g.name,
    rolle: g.role,
    person: g.person,
    steuernummer13: /^\d{13}$/.test(g.taxNumber) ? g.taxNumber : null,
    idNr: g.taxId || null,
    anteil: { zaehler: zeile?.gewicht ?? 0, nenner: s.gewichtSumme || 1 },
    sonderbilanz:
      s.vermoegen.some((v) => v.partnerNumber === g.number) ||
      s.verguetungen.some((v) => v.partnerNumber === g.number) ||
      (zeile?.sonderbetrieb.ergebnis ?? 0) !== 0,
    ergaenzungsbilanz: Boolean(zeile?.angaben?.ergaenzungsergebnis || zeile?.angaben?.ergaenzungskapital),
    konten: eigenkapitalkonten(konten),
  };
}

const bewegt = (konten: readonly Eigenkapitalkonto[]) => konten.some(({ art: _, ...k }) => Object.values(k).some((betrag) => betrag !== 0));

function hinweise(kapital: Kapitalkonten, liste: readonly EbilanzGesellschafter[], taxonomie: EbilanzTaxonomie): EbilanzHinweis[] {
  const fehler = (text: string): EbilanzHinweis => ({ tone: "fehler", text });
  const ohne = kapital.ohneZuordnung.flatMap((o) => EIGENKAPITAL_STELLEN.flatMap((stelle) => o.konten[stelle] ?? []));
  const ausgeschieden = kapital.rows.filter((r) => !liste.some((g) => g.nummer === r.gesellschafter.number) && bewegt(eigenkapitalkonten(r.konten)));
  const weitere = liste.filter((g) => g.sonderbilanz || g.ergaenzungsbilanz).map((g) => g.name);
  return [
    ...(ohne.some((k) => k.anfang !== 0 || k.ende !== 0)
      ? [fehler(`Kapital ohne Gesellschafter (${formatEuro(ohne.reduce((s, k) => s + k.ende, 0))}). Ordne es unter Gesellschafter › Kapitalkonten zu.`)]
      : []),
    ...ausgeschieden.map(({ gesellschafter: g }) => fehler(`${g.name} war im Jahr nicht mehr beteiligt, hat aber noch Eigenkapital. Buche es um.`)),
    // Technischer Leitfaden 6.10, Tz. B.14.3.1.19
    ...(taxonomie === "6.9" ? [] : liste)
      .filter((g) => !g.steuernummer13 && !g.idNr)
      .map((g) => fehler(`Für ${g.name} fehlt die IdNr. oder die Steuernummer mit 13 Ziffern. Trag sie unter Gesellschafter ein.`)),
    ...(weitere.length > 0
      ? [
          {
            tone: "hinweis" as const,
            text: `Sonder- und Ergänzungsbilanzen sind eigene E-Bilanzen. Für ${weitere.join(", ")} sendet sie die Steuerberatung; die Beträge stehen in der Übergabe unter Gesellschafter › Steuern.`,
          },
        ]
      : []),
  ];
}

export async function ebilanzGesellschaft(year: number, company: Company, rows: readonly { account: string; saldo: Cents }[], taxonomie: EbilanzTaxonomie) {
  const kr = company.kontenrahmen;
  const kapital = await kapitalkonten(year);
  const steuern = await gesellschafterSteuern(year);
  const gesellschafter = kapital.rows.filter((r) => beteiligt(r.gesellschafter, kapital.jahr)).map((r) => gesellschafterDaten(r, steuern));
  const { zuordnung, fehlend } = ebilanzZuordnung(
    kr,
    rows.filter((r) => kapitalZuordnung(kr, r.account) === null && !istErgebnisverwendung(r.account)),
  );
  const betrieblich = zuordnung.map((z) => ({ ...z, position: gesellschaftPosition(kr, z) }));
  // Nicht: Konten einer Kapitalgesellschaft, etwa Gehälter der Gesellschafter-Geschäftsführer, und Eigenkapital, das niemandem gehört
  const positionen = ebilanzPositionen(taxonomie, "personen");
  const zulaessig = ({ position }: { position: string }) => Boolean(positionen[position]) && !position.startsWith("bs.eqLiab.equity.");
  const konten = gesellschafter.flatMap((g) => g.konten);
  const summe = (feld: "anfang" | "einlagen" | "entnahmen") => konten.reduce((s, k) => s + k[feld], 0);
  const alle = [...betrieblich.filter(zulaessig), ...kapitalpositionen(kr, await kapitalpersonen(company, kapital))];
  const ueber1Jahr = await bestaetigteRestlaufzeiten(year, kr);
  const davon = ueber1Jahr ? Object.entries(restlaufzeitPositionen(kr, alle, ueber1Jahr)) : [];
  return {
    zuordnung: alle,
    // Ausstehende Einlagen haben in der Taxonomie keine Davon-Position
    davon: Object.fromEntries(davon.filter(([position]) => positionen[position])),
    fehlend: [...fehlend, ...betrieblich.filter((z) => !zulaessig(z))],
    bvv: { eigenkapitalVorjahr: summe("anfang"), einlagen: summe("einlagen"), ausschuettungen: -summe("entnahmen") || 0 },
    gesellschafter,
    issues: hinweise(kapital, gesellschafter, taxonomie),
  };
}
