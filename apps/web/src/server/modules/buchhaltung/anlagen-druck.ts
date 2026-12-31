import { ASSET_KINDS, ASSET_METHODS, type Bericht, berichtCsv, formatDegressiveRate, formatEuro, sichtbareAnlagen } from "@haben/core";
import { buildAnlagenEtikettenPdf, buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { db, schema } from "../../db/index.ts";
import type { Antrieb } from "../../db/openbuch/anlagen.ts";
import { env } from "../../env.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { angabenDerAnlagen, antriebDerAnlage } from "./anlagen-angaben.ts";
import { type AssetRow, getAsset, listAssets } from "./assets.ts";

/* Anlagenverzeichnis, Anlagenkarte und Etiketten zum Drucken */

const ANTRIEB_TEXT = { elektro: "Elektro", hybrid: "Plug-in-Hybrid", andere: "anderer" } as const satisfies Record<Antrieb, string>;

/** Das Verzeichnis eines Jahres, je Art mit Summe, wie die Seite Anlagen */
export async function anlagenverzeichnisDatei(year: number, format: "csv" | "pdf", heute: string) {
  const { name: firma } = await loadCompany();
  const anlagen = sichtbareAnlagen(await listAssets(year), year);
  const angaben = await angabenDerAnlagen();
  type Anlage = (typeof anlagen)[number];
  const betraege = (a: Anlage) => [
    a.anschaffungskosten,
    a.year?.opening ?? a.closing ?? 0,
    a.year?.addition ?? 0,
    (a.year?.depreciation ?? 0) + (a.year?.specialDepreciation ?? 0),
    a.year?.disposal ?? 0,
    a.year?.closing ?? a.closing ?? 0,
  ];
  const summe = (liste: readonly Anlage[]) => liste.map(betraege).reduce<number[]>((s, b) => b.map((x, i) => x + (s[i] ?? 0)), []);
  const arten = Object.entries(ASSET_KINDS).flatMap(([kind, { label }]) => {
    const liste = anlagen.filter((a) => a.kind === kind);
    return liste.length > 0 ? [{ label, liste }] : [];
  });
  const bericht: Bericht = {
    titel: `Anlagenverzeichnis ${year}`,
    quer: true,
    firma,
    kopf: [["Wirtschaftsjahr", String(year)]],
    tabellen: [
      {
        spalten: [
          { titel: "Inventarnr.", breite: "7em" },
          { titel: "Anlage" },
          { titel: "Standort", breite: "8em" },
          { titel: "Anschaffung", breite: "6em" },
          { titel: "Dauer", breite: "5em", rechts: true },
          ...["Kosten", "Buchwert Beginn", "Zugang", "AfA", "Abgang", "Buchwert Ende"].map((titel) => ({ titel, breite: "6.5em" as const, rechts: true })),
        ],
        zeilen: [
          ...arten.flatMap(({ label, liste }) => [
            { art: "gruppe" as const, zellen: ["", label, ...Array<null>(9).fill(null)] },
            ...liste.map((a) => {
              const { inventarnummer, standort } = angaben.get(a.id) ?? { inventarnummer: null, standort: "" };
              const dauer = a.usefulLifeMonths ? `${(a.usefulLifeMonths / 12).toLocaleString("de-DE", { maximumFractionDigits: 1 })} J.` : "";
              return { zellen: [inventarnummer ?? "", a.name, standort, formatDate(a.acquisitionDate), dauer, ...betraege(a)] };
            }),
            { art: "summe" as const, zellen: ["", "Summe", "", "", "", ...summe(liste)] },
          ]),
          ...(arten.length > 1 ? [{ art: "summe" as const, zellen: ["", "Alle Anlagen", "", "", "", ...summe(anlagen)] }] : []),
        ],
        leer: `Keine Anlagen in ${year}.`,
      },
    ],
    hinweise: [],
  };
  const filename = companyFilename(`Anlagenverzeichnis-${year}`, firma, format);
  return format === "csv" ? { format, csv: berichtCsv(bericht), filename } : { format, pdf: await buildBerichtPdf(bericht, heute), filename };
}

async function belegText(documentId: string | null): Promise<string | null> {
  if (!documentId) return null;
  const d = schema.documents;
  const [beleg] = await db.select({ wer: d.supplierName, nummer: d.invoiceNumber, datum: d.documentDate }).from(d).where(eq(d.id, documentId));
  return beleg ? [beleg.wer, beleg.nummer, beleg.datum && formatDate(beleg.datum)].filter(Boolean).join(", ") : null;
}

function dauerText({ usefulLifeMonths, method, degressiveRate, linearFromYear }: AssetRow): string {
  const teile: string[] = [ASSET_METHODS[method]];
  if (degressiveRate) teile.push(formatDegressiveRate(degressiveRate));
  if (linearFromYear) teile.push(`linear ab ${linearFromYear}`);
  if (usefulLifeMonths) teile.push(`${usefulLifeMonths} Monate`);
  return teile.join(", ");
}

/** Eine Anlage mit allen Angaben und dem ganzen Abschreibungsplan; null, wenn es sie nicht gibt */
export async function anlageKartePdf(id: string, heute: string) {
  const detail = await getAsset(id);
  if (!detail) return null;
  const { asset, schedule, bookedYears, angaben, storno } = detail;
  const { name: firma } = await loadCompany();
  const antrieb = antriebDerAnlage(asset, angaben.antrieb);
  const kosten = asset.additions.reduce((s, a) => s + a.amount, asset.cost);
  const kopf: [string, string | null][] = [
    ["Anlage", asset.name],
    ["Inventarnummer", angaben.inventarnummer],
    ["Seriennummer", angaben.seriennummer],
    ["Standort", angaben.standort],
    ["Zuständig", angaben.person],
    ["Art", ASSET_KINDS[asset.kind].label],
    ["Antrieb", antrieb && ANTRIEB_TEXT[antrieb]],
    ["Konto", asset.account],
    ["Anschaffung", formatDate(asset.acquisitionDate)],
    ["Anschaffungskosten", formatEuro(kosten)],
    ["Beleg", await belegText(asset.documentId)],
    ["Übernommen", asset.openingDate ? `am ${formatDate(asset.openingDate)} mit ${formatEuro(asset.openingBookValue ?? 0)}` : null],
    ["Abschreibung", dauerText(asset)],
    ["Abgang", asset.disposalDate ? formatDate(asset.disposalDate) : null],
    ["Storniert", storno ? `am ${formatDate(storno.createdAt)}: ${storno.reason}` : null],
    ["Notiz", asset.note],
  ];
  const betrag = (titel: string) => ({ titel, rechts: true });
  const bericht: Bericht = {
    titel: "Anlagenkarte",
    quer: false,
    firma,
    kopf: kopf.flatMap(([label, wert]): [string, string][] => (wert ? [[label, wert]] : [])),
    tabellen: [
      {
        spalten: [
          { titel: "Jahr", breite: "4em" },
          ...["Buchwert Beginn", "Zugang", "AfA", "Sonder-AfA", "Abgang", "Buchwert Ende"].map(betrag),
          { titel: "", breite: "5em" },
        ],
        zeilen: schedule.map((z) => ({
          zellen: [
            String(z.year),
            ...[z.opening, z.addition, z.depreciation, z.specialDepreciation ?? 0, z.disposal, z.closing],
            bookedYears.includes(z.year) ? "gebucht" : "",
          ],
        })),
        leer: "Der Abschreibungsplan lässt sich nicht berechnen.",
      },
    ],
    hinweise: [],
  };
  return { pdf: await buildBerichtPdf(bericht, heute), filename: companyFilename(`Anlagenkarte-${angaben.inventarnummer ?? asset.name}`, firma, "pdf") };
}

/** Etiketten mit QR-Code für die Anlagen im Bestand des Jahres oder für eine einzelne */
export async function anlagenEtikettenPdf(year: number, id: string | null, heute: string) {
  const { name: firma } = await loadCompany();
  const angaben = await angabenDerAnlagen();
  const anlagen = sichtbareAnlagen(await listAssets(year), year).filter((a) => (id ? a.id === id : a.disposalDate === null));
  if (anlagen.length === 0) return null;
  const adresse = env().BETTER_AUTH_URL.replace(/\/$/, "");
  const etiketten = anlagen.map((a) => {
    const { inventarnummer = null, seriennummer = "", standort = "" } = angaben.get(a.id) ?? {};
    return { name: a.name, inventarnummer, zusatz: seriennummer ? `Seriennr. ${seriennummer}` : standort, adresse: `${adresse}/anlagen/${a.id}` };
  });
  return { pdf: await buildAnlagenEtikettenPdf(firma, etiketten, heute), filename: companyFilename("Anlagen-Etiketten", firma, "pdf") };
}
