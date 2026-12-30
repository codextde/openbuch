import { AsyncLocalStorage } from "node:async_hooks";
import type { schema, Tx } from "../../db/index.ts";
import { type AnhangHerkunft, mailDateien } from "../../db/openbuch/mail-dateien.ts";
import { MAX_DOCUMENT_SIZE } from "../../grenzen.ts";
import { sha256Of } from "../../storage.ts";
import { MailError } from "./errors.ts";

/*
 * Dateien, die über das Dokument und seine Anhänge hinaus mit einer E-Mail gehen: Unterlagen des Kontakts und Dateien nur für
 * diese E-Mail. Sie reisen am Aufruf vorbei, damit die Versandarten in rechnungen/ (Rechnung, Angebot, Mahnung, Übersicht …)
 * nichts davon wissen müssen. Zu jeder gesendeten Datei hält das Protokoll Name, Größe und Prüfsumme fest.
 */

export interface MailAnhang {
  filename: string;
  content: Buffer | string;
  contentType: string;
}
export type VersandDatei = MailAnhang & { herkunft: AnhangHerkunft };

/** Alle Anhänge einer E-Mail zusammen; mehr nehmen die meisten Postfächer nicht an */
export const MAX_ANHAENGE = MAX_DOCUMENT_SIZE;

const laufend = new AsyncLocalStorage<{ dateien: readonly VersandDatei[]; vergeben: boolean }>();

/** Führt `senden` aus; die erste E-Mail darin nimmt die Dateien mit */
export const mitZusatz = <T>(dateien: readonly VersandDatei[], senden: () => Promise<T>): Promise<T> =>
  laufend.run({ dateien, vergeben: dateien.length === 0 }, senden);

const bytes = ({ content }: MailAnhang) => (typeof content === "string" ? Buffer.from(content) : content);

/** Was mit dieser E-Mail hinausgeht: die Anhänge des Dokuments, dahinter die zusätzlich gewählten */
export function versandDateien(anhaenge: readonly MailAnhang[] = []): VersandDatei[] {
  const dokument = anhaenge.map((anhang) => ({ ...anhang, herkunft: "dokument" as const }));
  const zusatz = laufend.getStore();
  if (!zusatz || zusatz.vergeben) return dokument;
  zusatz.vergeben = true;
  const alle = [...dokument, ...zusatz.dateien];
  if (alle.reduce((summe, datei) => summe + bytes(datei).byteLength, 0) > MAX_ANHAENGE)
    throw new MailError("Die Anhänge sind zusammen größer als 20 MB. Nimm eine Datei heraus oder verkleinere sie.");
  return alle;
}

/** Trägt die Dateien zu den Zeilen im Versandprotokoll ein */
export async function halteDateienFest(
  tx: Tx,
  mails: readonly Pick<typeof schema.mailLog.$inferSelect, "id">[],
  dateien: readonly VersandDatei[],
): Promise<void> {
  const zeilen = mails.flatMap(({ id }) =>
    dateien.map((datei, position) => ({
      mailId: id,
      position,
      name: datei.filename,
      groesse: bytes(datei).byteLength,
      pruefsumme: sha256Of(bytes(datei)),
      herkunft: datei.herkunft,
    })),
  );
  if (zeilen.length > 0) await tx.insert(mailDateien).values(zeilen);
}
