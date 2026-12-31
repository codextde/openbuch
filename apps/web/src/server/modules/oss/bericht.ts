import {
  type Bericht,
  berichtCsv,
  type BerichtZeile,
  formatEuro,
  formatPercent,
  landName,
  ossImportdatei,
  type OssBehandlung,
  ossQuartalKey,
  type OssQuartal,
  ossQuartalText,
  toCsv,
} from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { and, asc, inArray, isNull } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { rechnungZahlungen } from "../rechnungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { ossMeldung, type OssMeldungAnsicht } from "./meldung.ts";
import { OssError } from "./teilnahme.ts";
import { ossUmsaetze } from "./umsaetze.ts";

const LEISTUNG: Record<OssBehandlung, string> = { oss_ware: "Ware", oss_digital: "Digitale Leistung", oss_dienst: "Andere Leistung" };
const ART = {
  rechnung: "Rechnung",
  storno: "Storno",
  korrektur: "Korrektur",
  skonto: "Skonto",
  forderungsausfall: "Forderungsausfall",
  zahlung: "Zahlung vom",
  bareinnahme: "Bareinnahme vom",
} as const;

const rechts = (titel: string, breite: `${number}em`) => ({ titel, rechts: true, breite });

/** Die Meldung zum Abschreiben und Ablegen: je Land und Satz, Berichtigungen als eigene Zeilen, darunter die Rechnungen */
export function ossBericht(m: OssMeldungAnsicht, firma: string): Bericht {
  const zeilen = m.zeilen.map(
    (z): BerichtZeile => ({
      zellen: [
        landName(z.land),
        z.satzart === 3 ? "Ware" : "Dienstleistung",
        formatPercent(z.satz),
        z.typ === "STANDARD" ? "Regelsatz" : "ermäßigt",
        z.netto,
        z.steuer,
      ],
    }),
  );
  return {
    titel: `One-Stop-Shop ${ossQuartalText(m)}`,
    firma,
    quer: false,
    kopf: [
      ["Zeitraum", `${formatDate(m.von)} bis ${formatDate(m.bis)}`],
      ["Abgabe und Zahlung bis", formatDate(m.frist)],
      ...(m.meldung ? [["Abgegeben am", formatDate(m.meldung.abgegebenAm)] as [string, string]] : []),
      ["Zu zahlen an das BZSt", formatEuro(m.zahlung.betrag)],
      ...m.zahlung.erstattungen.map((e): [string, string] => [`Guthaben ${landName(e.land)}`, `${formatEuro(e.betrag)}, erstattet das Land`]),
    ],
    tabellen: [
      {
        titel: "Umsätze je Land und Steuersatz",
        leer: "Keine Umsätze: Nullmeldung.",
        spalten: [
          { titel: "Land" },
          { titel: "Art", breite: "9em" },
          rechts("Satz", "5em"),
          { titel: "Satzart", breite: "7em" },
          rechts("Netto", "8em"),
          rechts("Steuer", "8em"),
        ],
        zeilen:
          zeilen.length === 0
            ? []
            : [
                ...zeilen,
                { art: "summe", zellen: ["Gesamt", null, null, null, m.zeilen.reduce((s, z) => s + z.netto, 0), m.zeilen.reduce((s, z) => s + z.steuer, 0)] },
              ],
      },
      ...(m.berichtigungen.length > 0
        ? [
            {
              titel: "Berichtigungen früherer Quartale",
              spalten: [{ titel: "Quartal" }, { titel: "Land" }, rechts("Bisher erklärt", "8em"), rechts("Richtig", "8em"), rechts("Unterschied", "8em")],
              zeilen: m.berichtigungen.map((b) => ({ zellen: [ossQuartalText(b), landName(b.land), b.bisher, b.berichtigt, b.berichtigt - b.bisher] })),
            },
          ]
        : []),
      {
        titel: "Belege",
        leer: "Keine Umsätze.",
        spalten: [
          { titel: "Beleg" },
          { titel: "Leistung", breite: "6em" },
          { titel: "Land", breite: "8em" },
          rechts("Satz", "5em"),
          rechts("Netto", "7em"),
          rechts("Steuer", "7em"),
        ],
        zeilen: m.belege.map((b) => ({
          zellen: [`${b.art === "rechnung" ? "" : `${ART[b.art]} `}${b.nummer}`, formatDate(b.tag), landName(b.land), formatPercent(b.satz), b.netto, b.steuer],
        })),
      },
    ],
    hinweise: ["Beträge in Euro. Die Steuer schuldest du dem Land, das dort steht; in der deutschen Voranmeldung steht nur das Netto in Kz 45."],
  };
}

export type OssFormat = "datei" | "csv" | "pdf";

export async function ossDatei(quartal: OssQuartal, format: OssFormat, heute: string) {
  const [m, { name: firma }] = [await ossMeldung(quartal, heute), await loadCompany()];
  if (!m) return null;
  if (format === "datei") {
    const inhalt = ossImportdatei(m.zeilen, m.berichtigungen);
    if (inhalt === null) throw new OssError("Ohne Umsätze gibt es keine Datei: Gib die Nullmeldung im Formular des Portals ab.");
    return { format, inhalt, filename: `OSS-${ossQuartalKey(quartal)}.csv` };
  }
  const bericht = ossBericht(m, firma);
  const filename = companyFilename(`One-Stop-Shop-${ossQuartalKey(quartal)}`, firma, format);
  return format === "csv" ? { format, inhalt: berichtCsv(bericht), filename } : { format, inhalt: await buildBerichtPdf(bericht, heute), filename };
}

const AUFZEICHNUNG = [
  "Beleg",
  "Nummer",
  "Zu Rechnung",
  "Belegdatum",
  "Leistung am",
  "Art der Leistung",
  "Bezeichnung und Menge",
  "Mitgliedstaat",
  "Beginn der Beförderung",
  "Ende der Beförderung oder Ort des Kunden",
  "Steuersatz %",
  "Entgelt netto",
  "Umsatzsteuer",
  "Währung",
  "Zahlungen (Datum und Betrag)",
];

const anschrift = (a: { name?: string; strasse?: string; plz?: string; ort?: string; land?: string } | null | undefined) =>
  a ? [a.name, a.strasse, [a.plz, a.ort].filter(Boolean).join(" "), a.land].filter(Boolean).join(", ") : "";

/**
 * Aufzeichnungen je Umsatz eines Jahres (§ 22 Abs. 1 Satz 4 UStG, Art. 63c Abs. 1 der Durchführungsverordnung (EU)
 * Nr. 282/2011), elektronisch auf Anforderung; die Belege dazu bleiben im Buch und lassen sich nicht löschen.
 */
export async function ossAufzeichnungen(jahr: number, q: Db | Tx = db): Promise<{ inhalt: string; filename: string }> {
  const umsaetze = (await ossUmsaetze(q)).filter((u) => u.quartal.jahr === jahr);
  const ids = [...new Set(umsaetze.flatMap((u) => (u.invoiceId ? [u.invoiceId, u.ursprungId] : [])))];
  const i = schema.invoices;
  const l = schema.invoiceLines;
  const rechnungen =
    ids.length === 0 ? [] : await q.select({ id: i.id, number: i.number, buyer: i.buyer, delivery: i.deliveryAddress }).from(i).where(inArray(i.id, ids));
  const zeilen =
    ids.length === 0
      ? []
      : await q
          .select({ invoiceId: l.invoiceId, description: l.description, quantity: l.quantity, unit: l.unit, taxRate: l.taxRate })
          .from(l)
          .where(and(inArray(l.invoiceId, ids), isNull(l.deductionOf)))
          .orderBy(asc(l.position));
  const je = new Map(rechnungen.map((r) => [r.id, r]));
  const zahlungen = new Map<string, string>();
  for (const u of umsaetze) {
    if (u.art !== "rechnung" || !u.invoiceId || zahlungen.has(u.invoiceId)) continue;
    const liste = (await rechnungZahlungen(u.invoiceId)).filter((z) => z.kind === "bank" || z.kind === "kasse");
    zahlungen.set(u.invoiceId, liste.map((z) => `${formatDate(z.date)}: ${formatEuro(z.amount)}`).join("; "));
  }
  const reihen = umsaetze.map((u) => {
    const ursprung = je.get(u.ursprungId);
    const eigene = zeilen.filter((z) => z.invoiceId === u.invoiceId && z.taxRate === u.satz);
    const ausbuchung = u.art === "skonto" || u.art === "forderungsausfall";
    return [
      ART[u.art],
      u.nummer,
      u.art === "rechnung" ? "" : (ursprung?.number ?? ""),
      u.datum,
      u.tag,
      LEISTUNG[u.behandlung],
      ausbuchung ? "" : eigene.map((z) => `${z.quantity / 1000} ${z.unit} ${z.description}`).join("; "),
      u.land,
      u.behandlung === "oss_ware" ? "DE" : "",
      ursprung ? anschrift(u.behandlung === "oss_ware" && ursprung.delivery ? ursprung.delivery : ursprung.buyer) : u.kunde,
      u.satz,
      u.netto,
      u.steuer,
      "EUR",
      u.invoiceId === null ? `${formatDate(u.datum)}: ${formatEuro(u.netto + u.steuer)}` : u.art === "rechnung" ? (zahlungen.get(u.ursprungId) ?? "") : "",
    ];
  });
  return { inhalt: toCsv([AUFZEICHNUNG, ...reihen]), filename: `OSS-Aufzeichnungen-${jahr}.csv` };
}
