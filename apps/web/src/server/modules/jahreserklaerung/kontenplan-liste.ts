import {
  type Bericht,
  berichtCsv,
  BILANZ_POSTEN,
  type EuerLineKey,
  EUER_LABELS,
  euerZuordnung,
  gewinnermittlungImJahr,
  GUV_POSTEN,
  isBilanz,
  type KontoAngaben,
  kontoAngaben,
  type Kontenrahmen,
  postenForSaldo,
  resolveOwnAccount,
  wirtschaftsjahrZu,
} from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { EUER_FIELDS } from "@haben/elster";
import { eq } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { KONTENPLAN_ARTEN, type KontenplanSuche, kontenplanTreffer } from "../../../lib/kontenplan-auswahl.ts";
import { db, schema } from "../../db/index.ts";
import { kontenZurAuswahl } from "../buchhaltung/index.ts";
import { listOwnAccounts, refreshOwnAccountNames } from "../eigene-konten/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { euerFigures } from "./euer-figuren.ts";

/*
 * Der Kontenplan der Firma: alle Konten des eingestellten Kontenrahmens, die OpenBuch kennt, dazu die eigenen und die aus einem Umzug
 * bebuchten. Jedes mit Zweck, Umsatzsteuer, Kategorie und der Zeile der Anlage EÜR bzw. dem Posten in Bilanz oder GuV.
 */

export interface KontenplanZeile extends KontoAngaben {
  account: string;
  name: string;
  /** Zeile der Anlage EÜR bzw. Posten in Bilanz oder GuV; null, wo das Konto dort nicht steht */
  zeile: string | null;
  eigen: boolean;
  archiviert: boolean;
  bebucht: boolean;
}

export interface Kontenplan {
  kontenrahmen: Kontenrahmen;
  /** Überschrift der Spalte `zeile` */
  zeileTitel: string;
  zeilen: KontenplanZeile[];
}

const OHNE_WERT = { year: 0, ausgaben: [], totalEinnahmen: 0, totalAusgaben: 0, gewinn: 0, monthly: { einnahmen: [], ausgaben: [] } };

/** Die Zeile der Anlage EÜR, in die ein Betrag dieser EÜR-Zeile geht, nach derselben Zuordnung wie die Erklärung */
function vordruckZeile(key: EuerLineKey): string {
  const felder = euerFigures({
    ...OHNE_WERT,
    einnahmen: [{ key, label: "", amount: 1 }],
    bewirtungNichtAbziehbar: 0,
    geschenkeNichtAbziehbar: 0,
    barzahlungNichtAbziehbar: 0,
    gewerbesteuerNichtAbziehbar: 0,
  });
  const [feld] = Object.keys(felder) as (keyof typeof EUER_FIELDS)[];
  return feld ? EUER_FIELDS[feld].label : "";
}

function euerZeile(kr: Kontenrahmen, account: string, kleinunternehmer: boolean): string | null {
  const zuordnung = euerZuordnung(kr, account, "sonst", kleinunternehmer);
  if (zuordnung === null) return null;
  if (zuordnung === "nichtAbziehbar" || zuordnung === "barzahlung") return "Nicht abziehbar, nur nachrichtlich";
  if (zuordnung === "ustZahlung") return EUER_LABELS.gezahlteUst;
  if (zuordnung === "ausgabe:geschenkeNichtAbziehbar") return EUER_FIELDS.geschenkeNichtAbziehbar.label;
  return vordruckZeile(zuordnung) || null;
}

/** Posten nach § 266 und § 275 HGB; wechselt er mit dem Saldo, stehen beide da */
function abschlussPosten(kr: Kontenrahmen, account: string): string | null {
  const posten = [...new Set([postenForSaldo(kr, account, 1), postenForSaldo(kr, account, -1)])].filter((p) => p !== null);
  const texte = posten.map((p) => (isBilanz(p) ? `${p.startsWith("aktiva") ? "Aktiva" : "Passiva"} ${BILANZ_POSTEN[p]}` : `GuV ${GUV_POSTEN[p]}`));
  return texte.join(" oder ") || null;
}

export async function kontenplan(heute: string): Promise<Kontenplan> {
  await refreshOwnAccountNames();
  const company = await loadCompany();
  const { kontenrahmen: kr, kleinunternehmer } = company;
  const [bekannt, eigene, gebucht] = await Promise.all([
    kontenZurAuswahl(kr),
    listOwnAccounts(),
    db
      .selectDistinct({ account: schema.journalLines.account })
      .from(schema.journalLines)
      .innerJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.journalLines.entryId))
      .where(eq(schema.journalEntries.kontenrahmen, kr)),
  ]);
  const eigen = new Map(eigene.filter((k) => k.kontenrahmen === kr).map((k) => [k.account, k]));
  const eltern = new Map([...eigen].map(([account, k]) => [account, k.parentCategory]));
  const bebucht = new Set(gebucht.map((g) => g.account));
  const bilanz = gewinnermittlungImJahr(company, wirtschaftsjahrZu(heute, wirtschaftsjahrEinstellung(company)).jahr) === "bilanz";
  // Personenkonten stehen unter Konten › Kunden und Lieferanten
  const konten = [...new Set([...Object.keys(bekannt), ...eigen.keys(), ...bebucht])].filter((k) => /^\d{4}$/.test(k)).sort();
  return {
    kontenrahmen: kr,
    zeileTitel: bilanz ? "Posten im Abschluss" : "Zeile der Anlage EÜR",
    zeilen: konten.map((account) => {
      const aufgeloest = resolveOwnAccount(kr, account, eltern);
      return {
        account,
        name: bekannt[account] ?? eigen.get(account)?.name ?? "",
        ...kontoAngaben(kr, account, eigen.get(account)?.parentCategory),
        zeile: bilanz ? abschlussPosten(kr, aufgeloest) : euerZeile(kr, aufgeloest, kleinunternehmer),
        eigen: eigen.has(account),
        archiviert: (eigen.get(account)?.archivedAt ?? null) !== null,
        bebucht: bebucht.has(account),
      };
    }),
  };
}

export async function kontenplanDatei(format: "csv" | "pdf", suche: KontenplanSuche, heute: string) {
  const plan = await kontenplan(heute);
  const { name: firma } = await loadCompany();
  const zeilen = kontenplanTreffer(plan.zeilen, suche);
  const klassen = [...new Set(zeilen.map((z) => z.klasse))];
  const csv = format === "csv";
  const auswahl = [
    suche.nur === "bebucht" ? "nur bebuchte" : suche.nur === "eigene" ? "nur eigene" : "",
    suche.art ? KONTENPLAN_ARTEN[suche.art] : "",
    suche.suche ? `Suche „${suche.suche}“` : "",
  ].filter(Boolean);
  const bericht: Bericht = {
    titel: `Kontenplan ${plan.kontenrahmen}`,
    firma,
    quer: true,
    kopf: [["Stand", formatDate(heute)], ...(auswahl.length > 0 ? [["Auswahl", auswahl.join(", ")] as [string, string]] : [])],
    tabellen: [
      {
        spalten: [
          { titel: "Konto", breite: "4em" },
          { titel: "Bezeichnung" },
          { titel: "Wofür" },
          { titel: "Art", breite: "5em" },
          { titel: "Umsatzsteuer", breite: "7em" },
          { titel: "Kategorie" },
          { titel: plan.zeileTitel },
          ...(csv ? [{ titel: "Eigenes Konto" }, { titel: "Bebucht" }] : []),
        ],
        zeilen: klassen.flatMap((klasse) => [
          // In der CSV stünde die Klasse zwischen den Konten im Weg
          ...(csv ? [] : [{ zellen: ["", klasse, "", "", "", "", ""], art: "gruppe" as const }]),
          ...zeilen
            .filter((z) => z.klasse === klasse)
            .map((z) => ({
              zellen: [
                z.account,
                z.name,
                z.wofuer,
                KONTENPLAN_ARTEN[z.art],
                z.steuer,
                z.kategorie,
                z.zeile,
                ...(csv ? [z.eigen ? "ja" : "", z.bebucht ? "ja" : ""] : []),
              ],
            })),
        ]),
        leer: "Kein Konto passt zur Auswahl.",
      },
    ],
    hinweise: [],
  };
  const filename = companyFilename(`Kontenplan-${plan.kontenrahmen}`, firma, format);
  return csv ? { format, csv: berichtCsv(bericht), filename } : { format, pdf: await buildBerichtPdf(bericht, heute), filename };
}
