import {
  type Bericht,
  berichtCsv,
  type BwaForm,
  bwaZeitraumText,
  gewinnermittlungImZeitraum,
  monatsendeVon,
  planAnsicht,
  planAusgenommen,
  planBestandteile,
  planKostenartText,
} from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { formatDate } from "../../../lib/format.ts";
import { HERKUNFT_TEXT, postenName } from "../../../lib/plan-posten.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { planLadenNachId } from "./plan-speicher.ts";

/** Ein Plan als CSV oder PDF (AU-061): die Zeilen der BWA je Monat und woraus sie bestehen; null, wenn es ihn nicht gibt */
export async function planDatei(id: string, format: "csv" | "pdf", heute: string) {
  const plan = await planLadenNachId(id);
  if (!plan) return null;
  const company = await loadCompany();
  const { von, bis } = plan.zeitraum;
  const form: BwaForm = gewinnermittlungImZeitraum(company, von, bis) === "bilanz" ? "form01" : "form43";
  const ansicht = planAnsicht(form, plan.zeilen, plan.monate);
  const betrag = { rechts: true, breite: "7em" } as const;
  const bericht: Bericht = {
    titel: `Planung ${plan.jahr}`,
    firma: company.name,
    quer: true,
    kopf: [
      ["Plan", `${plan.name}${plan.aktiv ? "" : " (nicht aktiv)"}`],
      ["Zeitraum", `${formatDate(von)} bis ${formatDate(bis)}`],
      ["Stand", formatDate(heute)],
    ],
    tabellen: [
      {
        spalten: [
          { titel: "Position" },
          { titel: "Jahr", ...betrag },
          ...plan.monate.map((monat) => ({ titel: bwaZeitraumText({ von: monat, bis: monatsendeVon(monat) }, true), ...betrag })),
        ],
        zeilen: ansicht.map((z) => ({ zellen: [z.label, z.jahr, ...z.monate], ...(z.art === "zeile" ? {} : { art: "summe" as const }) })),
      },
      {
        titel: "Woraus die Positionen bestehen",
        spalten: [{ titel: "Bezeichnung" }, { titel: "Kostenart" }, { titel: "Herkunft" }, { titel: "Jahr", rechts: true, breite: "10em" }],
        zeilen: ansicht
          .filter((z) => z.art === "zeile")
          .flatMap((z) => [
            { zellen: [z.label, null, null, z.jahr], art: "gruppe" as const },
            ...planBestandteile(form, plan.zeilen, z.key).map(({ zeile, jahr }) => ({
              zellen: [postenName(zeile), planKostenartText(zeile.kostenart), HERKUNFT_TEXT[zeile.herkunft], jahr],
              art: "unter" as const,
            })),
          ]),
      },
      ...(planAusgenommen(form, plan.zeilen).length > 0
        ? [
            {
              titel: "Nicht eingeplant",
              spalten: [{ titel: "Bezeichnung" }, { titel: "Position" }, { titel: "Grund" }, { titel: "Jahr", rechts: true, breite: "10em" as const }],
              zeilen: planAusgenommen(form, plan.zeilen).map(({ zeile, jahr, label }) => ({ zellen: [postenName(zeile), label, zeile.ausgenommen, jahr] })),
            },
          ]
        : []),
    ],
    hinweise: ["Beträge in Euro, ohne Umsatzsteuer.", "Beträge von Hand ersetzen in ihren Monaten die übrigen einer Kostenart."],
  };
  const filename = companyFilename(`Planung-${plan.jahr}-${plan.name}`, company.name, format);
  return format === "csv" ? { format, csv: berichtCsv(bericht), filename } : { format, pdf: await buildBerichtPdf(bericht, heute), filename };
}
