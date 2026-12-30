import type { MailLanguage, MailTemplateKind } from "@haben/core";
import { inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../../../db/index.ts";
import { type Dateiherkunft, type GewaehlteDatei, mailFiles } from "../../../db/openbuch/mail.ts";
import { MAX_DOCUMENT_SIZE } from "../../../grenzen.ts";
import { seitenSchlange } from "../../../seiten-schlange.ts";
import { loadFile, sniff } from "../../../storage.ts";
import { dateienFuerArt, ladeMailDateien, MailError, MAX_VERSANDDATEIEN } from "../../mail/index.ts";
import { heutigeKontaktId, listContactFiles, loadContactFile } from "../../stammdaten/index.ts";

/*
 * Dateien, die mit einer E-Mail zum Beleg mitgehen: Anhänge der Vorlage, im Formular hochgeladene und Unterlagen des Kunden. Sie
 * hängen an der E-Mail, nicht am Beleg; bei Angebot und Lieferschein kommen sie auf Wunsch hinter das PDF.
 */

export const dateiwahlFelder = {
  /** Genau diese Dateien; ohne Angabe die der Vorlage, etwa beim automatischen Versand */
  dateien: z
    .array(z.object({ art: z.enum(["datei", "unterlage"]), id: z.uuid() }))
    .max(MAX_VERSANDDATEIEN, `Höchstens ${MAX_VERSANDDATEIEN} Dateien je E-Mail`)
    .optional(),
  /** Alle Anhänge hinter das PDF des Belegs setzen statt als eigene Dateien */
  anPdf: z.boolean().default(false),
};
const dateiwahlSchema = z.object(dateiwahlFelder);
export type Dateiwahl = z.input<typeof dateiwahlSchema>;

export interface Versandbeleg {
  kind: MailTemplateKind;
  language: MailLanguage;
  contactId: string | null;
}

type Anhang = { filename: string; content: Buffer | string; contentType: string; herkunft?: Dateiherkunft };

/** Zusammen nicht mehr als eine Datei allein: Größere E-Mails nehmen viele Postfächer nicht an */
const HOECHSTENS = MAX_DOCUMENT_SIZE;
const ERLAUBT = /\.(pdf|jpe?g|png)$/i;
const anhaengen = seitenSchlange(4, 60_000, (meldung) => new MailError(meldung));

/** Unterlagen des Kunden, die sich verschicken lassen: Word, Excel und PowerPoint weisen viele Postfächer ab */
async function versendbareUnterlagen(contactId: string | null) {
  const kunde = await heutigeKontaktId(contactId);
  return kunde ? (await listContactFiles(kunde)).filter((u) => ERLAUBT.test(u.filename)) : [];
}

/** Fürs Formular: Anhänge der Vorlagen dieser Art und die Unterlagen des Kunden, die sich verschicken lassen */
export async function dateienZurWahl({ kind, language, contactId }: Versandbeleg, mitUnterlagen: boolean) {
  const [vorlagen, unterlagen] = await Promise.all([dateienFuerArt(kind, language), mitUnterlagen ? versendbareUnterlagen(contactId) : []]);
  return {
    vorlagen: vorlagen.map(({ id, templateId, filename, size }) => ({ id, templateId, filename, size })),
    unterlagen: unterlagen.map(({ id, label, filename, size }) => ({ id, label, filename, size })),
  };
}

export type DateienZurWahl = Awaited<ReturnType<typeof dateienZurWahl>>;

/** Namen und Größen gewählter Dateien; was es nicht mehr gibt, fehlt */
export async function ladeNamen(gewaehlt: readonly GewaehlteDatei[]) {
  const m = mailFiles;
  const u = schema.contactFiles;
  const ids = gewaehlt.map((d) => d.id);
  if (ids.length === 0) return [];
  const zeilen = [
    ...(await db.select({ id: m.id, filename: m.filename, size: m.size }).from(m).where(inArray(m.id, ids))),
    ...(await db.select({ id: u.id, filename: u.filename, size: u.size }).from(u).where(inArray(u.id, ids))),
  ];
  return gewaehlt.flatMap(({ art, id }) => zeilen.filter((z) => z.id === id).map((z) => ({ art, ...z })));
}

async function unterlage(id: string, erlaubt: ReadonlySet<string>): Promise<Anhang> {
  const datei = erlaubt.has(id) ? await loadContactFile(id) : null;
  if (!datei)
    throw new MailError(
      "Eine gewählte Unterlage gehört nicht zu diesem Kunden oder ist gelöscht. Öffne das Versandformular neu und wähle die Dateien noch einmal.",
    );
  return { filename: datei.filename, content: Buffer.from(datei.bytes), contentType: datei.mimeType, herkunft: "unterlage" };
}

/** Anhänge, die mit jeder E-Mail dieser Arten mitgehen; dieselbe Datei an zwei Vorlagen nur einmal */
export async function vorlagenAnhaenge(arten: readonly MailTemplateKind[]) {
  const alle = (await Promise.all([...new Set(arten)].map((art) => dateienFuerArt(art, "de")))).flat().filter((d) => d.templateId === null);
  return [...new Map(alle.map((d) => [`${d.filename} ${d.size}`, d])).values()];
}

/** Platz für die Schreiben selbst, die es vor dem Mahnen noch nicht gibt */
const SCHREIBEN = 2 * 1024 * 1024;
/** Warum die Anhänge der Vorlagen nicht zusammen in eine E-Mail passen, sonst null; `bytes` ohne die Schreiben */
export const vorlagenZuGross = (bytes: number): string | null =>
  bytes > HOECHSTENS - SCHREIBEN
    ? "Mit den Anhängen der Vorlagen wird die E-Mail größer als 20 MB. Nimm in den Einstellungen unter E-Mail-Vorlagen eine Datei heraus."
    : null;

/** Prüft und lädt die gewählten Dateien in ihrer Reihenfolge; ohne Wahl die Anhänge, die mit jeder E-Mail der Art mitgehen */
export async function ladeDateien(beleg: Versandbeleg, wahl: Dateiwahl, templateId: string | null = null): Promise<Anhang[]> {
  const gewaehlt =
    wahl.dateien ??
    (await dateienFuerArt(beleg.kind, beleg.language))
      .filter((d) => d.templateId === null || d.templateId === templateId)
      .map(({ id }) => ({ art: "datei" as const, id }));
  const eindeutig = [...new Map(gewaehlt.map((d) => [d.id, d])).values()];
  const eigene = new Set(eindeutig.some((d) => d.art === "unterlage") ? (await versendbareUnterlagen(beleg.contactId)).map((u) => u.id) : []);
  const gespeichert = await ladeMailDateien(eindeutig.filter((d) => d.art === "datei").map((d) => d.id));
  const anhaenge: Anhang[] = [];
  for (const { art, id } of eindeutig) {
    const datei = gespeichert.find((d) => d.id === id);
    if (art === "datei" && datei)
      anhaenge.push({ filename: datei.filename, content: await loadFile(datei.sha256), contentType: datei.mimeType, herkunft: "datei" });
    else anhaenge.push(await unterlage(id, eigene));
  }
  return anhaenge;
}

/** Nur hier dürfen weitere Seiten an das PDF: Rechnungen sind als E-Rechnung versiegelt, Mahnungen stehen für sich */
const AN_PDF: ReadonlySet<MailTemplateKind> = new Set(["angebot", "nachfassen", "lieferschein"]);
export const anPdfMoeglich = (kind: MailTemplateKind) => AN_PDF.has(kind);

const quelle = ({ content }: Anhang) => {
  const bytes = Buffer.from(content);
  return { art: sniff(bytes)?.kind === "pdf" ? ("pdf" as const) : ("bild" as const), bytes: bytes.toString("base64") };
};

/**
 * Alle Anhänge der E-Mail: die des Belegs, dahinter die gewählten Dateien. Mit `anPdf` stehen alle weiteren hinter den Seiten des
 * ersten PDFs; das gespeicherte Dokument bleibt, wie es ist.
 */
export async function mitDateien(beleg: Versandbeleg, wahl: Dateiwahl, eigene: Anhang[]): Promise<Anhang[]> {
  if (wahl.anPdf && !anPdfMoeglich(beleg.kind))
    throw new MailError("Nur an Angebote und Lieferscheine lassen sich Dateien anhängen, die im selben PDF stehen.");
  const gewaehlt = await ladeDateien(beleg, wahl);
  const alle = [...eigene, ...gewaehlt];
  // Der Beleg mit seinen eigenen Anhängen geht hinaus wie bisher; erst was dazukommt, macht die E-Mail zu groß
  if (gewaehlt.length > 0 && alle.reduce((summe, a) => summe + Buffer.byteLength(a.content), 0) > HOECHSTENS)
    throw new MailError("Die Anhänge sind zusammen größer als 20 MB. Nimm eine Datei heraus oder schick sie in einer zweiten E-Mail.");
  const [haupt, ...weitere] = alle;
  if (!wahl.anPdf || !haupt || weitere.length === 0) return alle;
  const content = Buffer.from(await anhaengen({ aktion: "anhaengen", haupt: quelle(haupt), quellen: weitere.map(quelle) }));
  // Steht eine Unterlage des Kontakts mit im PDF, gelten für das Ganze deren Rechte
  const herkunft = weitere.some((d) => d.herkunft === "unterlage") ? "unterlage" : "beleg";
  return [{ ...haupt, content, herkunft }];
}
