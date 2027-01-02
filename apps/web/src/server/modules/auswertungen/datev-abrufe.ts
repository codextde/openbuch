import { addDays } from "@haben/core";
import { db } from "../../db/index.ts";
import { datevAbrufe } from "../../db/openbuch/datev-verbindung.ts";
import { ledgerRangeDerFirma } from "../buchhaltung/index.ts";

/*
 * Jede Datei für die Kanzlei, wer auch immer sie lädt. Das Protokoll der Exporte (datev-stand.ts) kennt nur die des Inhabers; vor einer
 * Übertragung an DATEV zählt aber auch, was ein Mitarbeiter oder die Steuerberatung selbst geholt hat. Ohne Audit-Akteur, damit es auch
 * mit einem Zugang geht, der nur liest.
 */

export async function merkeStapelabruf(person: string | undefined, { periodFrom, periodTo }: { periodFrom: string; periodTo: string }, buchungen: string[]) {
  await db.insert(datevAbrufe).values({ person, art: "stapel", von: periodFrom, bis: periodTo, buchungen });
}

export async function merkeBelegabruf(person: string, jahr: number, zeitraum: string | undefined): Promise<void> {
  const { from, to } = await ledgerRangeDerFirma(jahr, zeitraum);
  await db.insert(datevAbrufe).values({ person, art: "belege", von: from, bis: addDays(to, -1) });
}
