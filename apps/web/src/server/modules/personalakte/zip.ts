import { AKTE_ARTEN } from "@haben/core";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { personalakte } from "../../db/openbuch/personalakte.ts";
import { loadFile } from "../../storage.ts";
import { type ArchiveFile, toReadableStream, zipArchive } from "../archiv/index.ts";
import { abrechnungDatei, lohnkontoDatei, lstbAusdruck, meldebescheinigungPdf } from "../lohn/index.ts";
import { loadProtokoll } from "../sv-meldungen/index.ts";
import { type AkteDokument, type AkteFilter, gefiltert, ladeDokumente } from "./dokumente.ts";
import { fehler } from "./fehler.ts";
import { gegenstandVon, protokolliere } from "./zugriff.ts";

/* Dokumente der Personalakte als ZIP, mit den Dateinamen, die eine Betriebsprüfung erwartet */

/** Erzeugte Dokumente setzt Typst für jeden Abruf neu; mehr auf einmal hielte die App zu lange auf */
const HOECHSTENS = 500;

async function inhalt(d: AkteDokument, heute: string): Promise<Uint8Array | null> {
  if (d.id) {
    const [zeile] = await db.select({ sha256: personalakte.sha256 }).from(personalakte).where(eq(personalakte.id, d.id));
    return zeile ? new Uint8Array(await loadFile(zeile.sha256)) : null;
  }
  const [, schluessel = ""] = d.schluessel.split(":");
  if (d.art === "entgeltabrechnung") return (await abrechnungDatei(schluessel, heute))?.data ?? null;
  if (d.art === "meldebescheinigung") return (await meldebescheinigungPdf(schluessel, heute))?.pdf ?? null;
  if (d.art === "svprotokoll") return new Uint8Array((await loadProtokoll(schluessel))?.bytes ?? []);
  if (d.art === "lstb") return (await lstbAusdruck(d.employeeId, Number(d.zeit), heute))?.pdf ?? null;
  const konto = await lohnkontoDatei(d.employeeId, Number(d.zeit), "pdf", heute);
  return konto?.format === "pdf" ? konto.pdf : null;
}

/** Gleiche Namen bekommen eine Nummer: „Lohn-1-Beispiel_Lena-03-2026-2.pdf“ */
export function eindeutig(namen: readonly string[]): string[] {
  return namen.map((name, i) => {
    const davor = namen.slice(0, i).filter((n) => n === name).length;
    return davor === 0 ? name : name.replace(/(\.[^.]+)$/, `-${davor + 1}$1`);
  });
}

export async function akteZip(actor: string, auswahl: { schluessel: readonly string[] } | { filter: AkteFilter }, heute: string) {
  const alle = await ladeDokumente();
  const dokumente = "filter" in auswahl ? gefiltert(alle, auswahl.filter) : alle.filter((d) => auswahl.schluessel.includes(d.schluessel));
  if (dokumente.length === 0) throw fehler("Zu dieser Auswahl gibt es keine Dokumente.");
  if (dokumente.length > HOECHSTENS) throw fehler(`Das sind ${dokumente.length} Dokumente. Auf einmal gehen höchstens ${HOECHSTENS}; grenz die Liste ein.`);
  await protokolliere(
    actor,
    dokumente.map((d) => ({ employeeId: d.employeeId, ...(d.id ? { dokumentId: d.id } : {}), gegenstand: gegenstandVon(d.art, d.zeit) })),
    true,
  );
  const namen = eindeutig(dokumente.map((d) => `${AKTE_ARTEN[d.art].kategorie}/${d.dateiname}`));
  async function* dateien(): AsyncGenerator<ArchiveFile> {
    for (const [i, d] of dokumente.entries()) {
      const bytes = await inhalt(d, heute);
      if (bytes && bytes.byteLength > 0) yield { path: namen[i]!, content: bytes, compress: false };
    }
  }
  return { strom: toReadableStream(zipArchive(dateien(), new Date())), filename: `Personalakte-${heute}.zip` };
}
