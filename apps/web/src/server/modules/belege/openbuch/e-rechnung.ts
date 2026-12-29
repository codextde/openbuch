import {
  type Befund,
  eRechnungAnhaenge,
  type ERechnungAnsicht,
  type ERechnungGelesen,
  pruefeERechnung,
  PRUEFUNG_FASSUNG,
  readEInvoice,
  readEInvoiceXml,
} from "@haben/dokumente";
import type { AmtlicherBefund } from "@haben/dokumente/amtliche-regeln";
import { and, eq } from "drizzle-orm";
import { isReadOnly, withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { eRechnungPruefungen } from "../../../db/openbuch/belege.ts";
import { loadFile } from "../../../storage.ts";
import { istERechnung } from "../auslesung-merker.ts";
import { pdfTextLines } from "../pdf-text.ts";
import { pdfAbweichungen } from "./e-rechnung-pdf-abgleich.ts";
import { amtlicheBefunde, leseERechnung } from "./seiten-prozess.ts";

/*
 * E-Rechnung am Beleg: lesbare Ansicht, Prüfung nach EN 16931 und XRechnung und die Dateien darin. Geprüft wird beim ersten
 * Öffnen; das Ergebnis steht je Datei und Fassung der Regeln fest, damit man später sieht, was man wusste, als man buchte.
 * Unsere Regeln laufen gleich mit, die amtlichen danach (amtlichPruefen), weil sie Sekunden brauchen. Beide laufen mit
 * Zeitgrenze im eigenen Prozess: Eine Datei von außen darf die App nicht aufhalten.
 */

const PRUEFUNG_ACTOR = "system:e-rechnung";

type Datei = Pick<typeof schema.documents.$inferSelect, "id" | "sha256" | "mimeType" | "filename">;

export interface ERechnungAmBeleg {
  quelle: "zugferd" | "xrechnung";
  /** null, wenn sich die Datei nicht lesen lässt; warum, steht in den Befunden */
  ansicht: ERechnungAnsicht | null;
  befunde: Befund[];
  /** Ob die amtlichen Regeln dabei sind; null, wenn sich nichts festhalten lässt (nur Lesen) */
  amtlich: AmtlichStand | null;
}
type AmtlichStand = (typeof eRechnungPruefungen.$inferSelect)["amtlichStand"];

/** Die Rechnungsdaten aus der Datei; ein PDF ohne eingebettetes XML ergibt null */
export async function eRechnungXml(doc: Datei): Promise<{ xml: string; quelle: "zugferd" | "xrechnung" } | null> {
  if (doc.mimeType !== "application/xml" && doc.mimeType !== "application/pdf") return null;
  const gelesen = await readEInvoiceXml({ bytes: await loadFile(doc.sha256), mimeType: doc.mimeType, filename: doc.filename });
  return gelesen && { xml: gelesen.xml, quelle: gelesen.source };
}

const NICHT_GELESEN: ERechnungGelesen = {
  ansicht: null,
  befunde: [
    {
      regel: "Umfang",
      stufe: "warnung",
      gruppe: "lesbar",
      feld: "Datei",
      wert: "",
      text: "OpenBuch konnte die Rechnung nicht in der vorgesehenen Zeit lesen und prüfen.",
      tun: "Öffne den Beleg später noch einmal oder vergleiche die Beträge selbst mit der Datei, bevor du buchst.",
      vorsteuer: false,
    },
  ],
};
const MERKEN_HOECHSTENS = 30;
/** Nach einem Abbruch erst dann wieder: Sonst startet jedes Öffnen denselben langen Lauf */
const NOCHMAL_NACH_MS = 5 * 60_000;
/** Zuletzt gelesene Rechnungen nach Prüfsumme, die älteste zuerst */
const gemerkt = new Map<string, { gelesen: Promise<ERechnungGelesen>; bis: number }>();

/** Ansicht und Befunde aus dem eigenen Prozess; ein Abbruch ergibt NICHT_GELESEN */
function gelesen(sha256: string, xml: string): Promise<ERechnungGelesen> {
  const bekannt = gemerkt.get(sha256);
  gemerkt.delete(sha256);
  if (bekannt && bekannt.bis > Date.now()) {
    gemerkt.set(sha256, bekannt);
    return bekannt.gelesen;
  }
  const eintrag = { gelesen: leseERechnung(xml), bis: Number.POSITIVE_INFINITY };
  eintrag.gelesen = eintrag.gelesen.catch(() => {
    eintrag.bis = Date.now() + NOCHMAL_NACH_MS;
    return NICHT_GELESEN;
  });
  gemerkt.set(sha256, eintrag);
  const [aelteste] = gemerkt.keys();
  if (gemerkt.size > MERKEN_HOECHSTENS) gemerkt.delete(aelteste!);
  return eintrag.gelesen;
}

async function mitPdf(doc: Datei, befunde: Befund[], quelle: "zugferd" | "xrechnung"): Promise<Befund[]> {
  if (quelle !== "zugferd") return befunde;
  const bytes = await loadFile(doc.sha256);
  const rechnung = await readEInvoice({ bytes, mimeType: doc.mimeType, filename: doc.filename }).catch(() => null);
  return rechnung ? [...pdfAbweichungen(rechnung.invoice, await pdfTextLines(bytes)), ...befunde] : befunde;
}

/** Die Zeile zu dieser Datei und der jetzigen Fassung der Regeln */
const zeileZu = (doc: Datei) =>
  and(eq(eRechnungPruefungen.documentId, doc.id), eq(eRechnungPruefungen.pruefsumme, doc.sha256), eq(eRechnungPruefungen.fassung, PRUEFUNG_FASSUNG));

async function befundeZu(doc: Datei, neu: ERechnungGelesen, quelle: "zugferd" | "xrechnung"): Promise<Pick<ERechnungAmBeleg, "befunde" | "amtlich">> {
  const { befunde: eigene, amtlich, amtlichStand } = eRechnungPruefungen;
  const [bekannt] = await db.select({ eigene, amtlich, amtlichStand }).from(eRechnungPruefungen).where(zeileZu(doc));
  if (bekannt) return { befunde: mitAmtlichen(bekannt.eigene, bekannt.amtlich ?? []), amtlich: bekannt.amtlichStand };
  // Nicht festhalten: Beim nächsten Mal kann es gehen
  if (neu === NICHT_GELESEN) return { befunde: neu.befunde, amtlich: null };
  const befunde = await mitPdf(doc, neu.befunde, quelle);
  if (isReadOnly()) return { befunde, amtlich: null };
  await withActor(PRUEFUNG_ACTOR, (tx) =>
    tx.insert(eRechnungPruefungen).values({ documentId: doc.id, pruefsumme: doc.sha256, fassung: PRUEFUNG_FASSUNG, befunde }).onConflictDoNothing(),
  );
  return { befunde, amtlich: "offen" };
}

/**
 * Unsere Regel mit demselben Kürzel sagt es auf Deutsch, deshalb zählt sie. BR-CO-09 übernehmen wir nie: In Fassung 1.3.17 fehlt
 * das griechische Kürzel EL in der Liste der Länder, obwohl der Text der Regel es nennt; unsere Prüfung kennt es.
 */
function mitAmtlichen(eigene: readonly Befund[], amtliche: readonly AmtlicherBefund[]): Befund[] {
  const bekannt = new Set(["BR-CO-09", ...eigene.map((b) => b.regel)]);
  return [...eigene, ...amtliche.filter((a) => !bekannt.has(a.regel)).map(alsBefund)];
}

const POSITION = /(?:IncludedSupplyChainTradeLineItem|InvoiceLine|CreditNoteLine)(?:\[(\d+)\])?/;

function alsBefund({ regel, stufe, text, sprache, stellen, anzahl }: AmtlicherBefund): Befund {
  const [stelle = ""] = stellen;
  const position = POSITION.exec(stelle);
  const name =
    stelle
      .split("/")
      .at(-1)
      ?.replace(/\[\d+\]$/, "") || "Ganze Datei";
  return {
    regel,
    // Nur Fehler führen beim amtlichen Prüfwerkzeug zur Ablehnung
    stufe: stufe === "fehler" ? "fehler" : "hinweis",
    gruppe: "amtlich",
    feld: position ? `Position ${position[1] ?? 1}: ${name}` : name,
    wert: "",
    text,
    tun: `${anzahl > 1 ? `Betrifft ${anzahl} Stellen, die erste ist` : "Stelle in der Datei:"} ${stelle || name}.`,
    vorsteuer: false,
    ...(sprache === "en" && { sprache }),
  };
}

/** Lässt die amtlichen Regeln laufen und hält das Ergebnis fest; ist es schon da, passiert nichts */
export async function amtlichPruefen(id: string): Promise<void> {
  const doc = await beleg(id);
  const datei = doc && (await eRechnungXml(doc).catch(() => null));
  if (!datei) return;
  const offen = and(zeileZu(doc), eq(eRechnungPruefungen.amtlichStand, "offen"));
  if ((await db.select({ id: eRechnungPruefungen.id }).from(eRechnungPruefungen).where(offen)).length === 0) return;
  const ergebnis = await amtlicheBefunde(datei.xml).then(
    (amtlich): { amtlich: AmtlicherBefund[] | null; amtlichStand: AmtlichStand } => ({ amtlich, amtlichStand: amtlich ? "geprueft" : "entfaellt" }),
    () => ({ amtlich: null, amtlichStand: "abgebrochen" as const }),
  );
  await withActor(PRUEFUNG_ACTOR, (tx) => tx.update(eRechnungPruefungen).set(ergebnis).where(offen));
}

/** null, wenn der Beleg keine E-Rechnung ist */
export async function eRechnungAmBeleg(doc: typeof schema.documents.$inferSelect): Promise<ERechnungAmBeleg | null> {
  if (!istERechnung(doc)) return null;
  const datei = await eRechnungXml(doc).catch(() => null);
  // Eine XML-Datei in unlesbarer Kodierung ist trotzdem eine kaputte E-Rechnung, ein PDF ohne XML dagegen keine
  if (!datei) return doc.mimeType === "application/xml" ? { quelle: "xrechnung", ansicht: null, befunde: pruefeERechnung(""), amtlich: null } : null;
  const { xml, quelle } = datei;
  const neu = await gelesen(doc.sha256, xml);
  return { quelle, ansicht: neu.ansicht, ...(await befundeZu(doc, neu, quelle)) };
}

async function beleg(id: string): Promise<Datei | null> {
  const { sha256, mimeType, filename } = schema.documents;
  const [doc] = await db.select({ id: schema.documents.id, sha256, mimeType, filename }).from(schema.documents).where(eq(schema.documents.id, id));
  return doc ?? null;
}

/** Der XML-Teil allein, auch aus einem ZUGFeRD-PDF */
export async function eRechnungXmlDatei(id: string): Promise<{ xml: string; filename: string } | null> {
  const doc = await beleg(id);
  const datei = doc && (await eRechnungXml(doc).catch(() => null));
  return datei ? { xml: datei.xml, filename: `${doc.filename.replace(/\.(pdf|xml)$/i, "")}.xml` } : null;
}

/** Ein in der E-Rechnung mitgeschickter Anhang (BG-24) */
export async function eRechnungAnhang(id: string, platz: number): Promise<{ bytes: Uint8Array; filename: string; mimeType: string } | null> {
  const doc = await beleg(id);
  const datei = doc && (await eRechnungXml(doc).catch(() => null));
  const anhang = datei ? eRechnungAnhaenge(datei.xml)[platz] : undefined;
  if (!anhang?.content) return null;
  return { bytes: anhang.content, filename: anhang.filename ?? `Anhang-${platz + 1}`, mimeType: anhang.mimeType ?? "application/octet-stream" };
}
