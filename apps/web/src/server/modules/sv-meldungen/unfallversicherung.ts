import {
  type Bericht,
  berichtCsv,
  type BerichtZeile,
  kalenderjahr,
  type LohnnachweisPerson,
  lohnnachweisPersonen,
  UV_TRAEGER,
  uvTeilText,
  uvBezeichnung,
  uvTarifstellenImJahr,
  uvTeileVon,
} from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { formatDate } from "../../../lib/format.ts";
import { ladeUv } from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { alleEingaben, alleLohnnachweise, listenDaten, type ListenDaten, werteVon } from "./liste.ts";
import { listVermerke, vermerkStand } from "./vermerke.ts";

/* Seite Lohn › Unfallversicherung: Tarifstellen, Zuordnung und Lohnnachweis eines Jahres (docs/lohn-unfallversicherung.md) */

const gerechnet = (teile: readonly LohnnachweisPerson[]) => ({
  teile: teile.flatMap((p) => (p.teile ?? []).map((t) => ({ tarifstelle: uvBezeichnung(t.tarifstelle), euro: t.euro, stunden: t.stunden }))),
  offen: [...new Set(teile.flatMap((p) => p.stand.offen))],
  abgerechnet: teile.length > 0,
});

const nachweise = (d: ListenDaten, jahr: number) => alleLohnnachweise(d, jahr).filter((n) => kalenderjahr(n.anlass) === jahr);

const personenVon = (d: ListenDaten, jahr: number) => {
  const eingaben = alleEingaben(d);
  return uvTeileVon(d.uv, jahr).flatMap((teil) => lohnnachweisPersonen(eingaben, teil).map((p) => ({ ...p, teil })));
};

/** Entgelt und Stunden je Person und Tarifstelle eines Jahres */
export const uvPersonen = async (jahr: number): Promise<LohnnachweisPerson[]> => personenVon(await listenDaten(), jahr);

export async function unfallversicherungSeite(jahr: number, heute: string) {
  const [d, uv, vermerke] = await Promise.all([listenDaten(), ladeUv(), listVermerke()]);
  const personen = personenVon(d, jahr);
  const traeger = UV_TRAEGER[d.uv.betriebsnummer];
  const imJahr = d.mitarbeiter.filter((m) => {
    const { art, eintritt, austritt } = m.person.lohn;
    return art !== "ggf" && kalenderjahr(eintritt) <= jahr && (austritt === null || kalenderjahr(austritt) >= jahr);
  });
  return {
    jahr,
    heute,
    traeger: {
      betriebsnummer: d.uv.betriebsnummer,
      unternehmensnummer: uvTeileVon(d.uv, jahr)[0]!.unternehmensnummer,
      name: traeger?.name ?? "",
      ohneLohnnachweis: traeger?.ohneLohnnachweis ?? null,
      hoechstbetrag: d.uv.hoechstbetrag(jahr),
    },
    tarifstellen: uv.tarifstellen,
    imJahr: uvTarifstellenImJahr(uv.tarifstellen, jahr).map((t) => t.id),
    mitarbeiter: imJahr.map((m) => ({
      id: m.id,
      name: `${m.person.vorname} ${m.person.nachname}`,
      zuordnungen: uv.zuordnungen.filter((z) => z.employeeId === m.id),
      stunden: m.stundenJahr(jahr),
      ...gerechnet(personen.filter((p) => p.employeeId === m.id)),
    })),
    nachweise: nachweise(d, jahr).map((n) => ({ ...n, stand: vermerkStand(vermerke, n.gegenstand, werteVon(n), d.verzichte) })),
  };
}

/** Lohnnachweis mit den Werten je Person, als Beleg für die Prüfung (§ 165 Abs. 4 SGB VII) */
export async function lohnnachweisDatei(jahr: number, format: "pdf" | "csv", heute: string) {
  const [d, company] = await Promise.all([listenDaten(), loadCompany()]);
  const alle = nachweise(d, jahr);
  if (alle.length === 0) return null;
  const zeilen: BerichtZeile[] = personenVon(d, jahr).flatMap((p) =>
    (p.teile ?? []).map((t) => ({
      zellen: [`${p.name}${uvTeilText(p.teil)}`, uvBezeichnung(t.tarifstelle), t.euro * 100, t.stunden === null ? "fehlt" : String(t.stunden)],
    })),
  );
  const bericht: Bericht = {
    titel: `Lohnnachweis ${jahr} an die Unfallversicherung`,
    firma: company.name,
    kopf: [["Stand", formatDate(heute)]],
    tabellen: [
      ...alle.map((n) => ({
        titel: alle.length > 1 ? `Werte für das SV-Meldeportal: ${n.titel}` : "Werte für das SV-Meldeportal",
        spalten: [{ titel: "Abschnitt" }, { titel: "Feld" }, { titel: "Eintragen", rechts: true }],
        zeilen: werteVon(n).map((w) => ({ zellen: [w.abschnitt, w.name, w.wert || "fehlt"] })),
        leer: "",
      })),
      {
        titel: "Je Person",
        spalten: [{ titel: "Name" }, { titel: "Gefahrtarifstelle" }, { titel: "Entgelt in Euro", rechts: true }, { titel: "Stunden", rechts: true }],
        zeilen,
        leer: "Keine Zuordnung zu Gefahrtarifstellen.",
      },
    ],
    quer: false,
    hinweise: ["Von OpenBuch gerechnet, nicht übermittelt. Abgegeben wird der Lohnnachweis im SV-Meldeportal.", ...new Set(alle.flatMap((n) => n.hinweise))],
  };
  const filename = companyFilename(`Lohnnachweis-${jahr}`, company.name, format);
  return format === "csv" ? { format, filename, csv: berichtCsv(bericht) } : { format, filename, pdf: await buildBerichtPdf(bericht, heute) };
}
