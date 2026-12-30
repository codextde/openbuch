import { CustomerMessage, encode, type FinTSClient, HttpClient, type Message, type Segment } from "lib-fints";
import "../austausch.ts";
import { ursacheOhnePin } from "../sitzung.ts";
import type { Rohsegment } from "./rohsegment.ts";

/*
 * Dialog für Zahlungsaufträge. lib-fints 1.7.0 kennt keine Aufträge, die Geld bewegen, und schickt eigene Segmente nicht
 * mit. Die Hülle der Nachricht (Signatur, Verschlüsselungskopf) und die bekannten Segmente kommen weiter von dort, ebenso
 * das Lesen der Antwort. Jede Nachricht geht genau einmal hinaus; nach einem Fehler gilt der Dialog als beendet.
 */

export interface Zahlungsdialog {
  client: FinTSClient;
  /** Vergibt die Bank in ihrer ersten Antwort */
  dialogId: string;
  nachricht: number;
  beendet: boolean;
}

type Bekannt = Segment & Record<string, unknown>;
export type Auftragssegment = Bekannt | Rohsegment;

/** Segmentkopf eines Segments, das lib-fints kennt; die Nummer vergibt `verschluesselt` */
export const kopf = (segId: string, version: number) => ({ segId, segNr: 0, version });

const istRoh = (s: Auftragssegment): s is Rohsegment => "text" in s && "id" in s;

/** Bankleitzahl und Land, wie sie in Signatur und Verschlüsselungskopf stehen */
type Schluessel = { bank: { country: number; bankId: string }; userId: string };

/**
 * Wie CustomerMessage.encode in lib-fints (dist/message.js), nur dass die Auftragssegmente hinter den Signaturkopf und vor den
 * Signaturabschluss kommen und eigene als fertiger Text.
 */
function verschluesselt(nachricht: CustomerMessage, auftraege: readonly Auftragssegment[]): string {
  const [hnhbk, hnshk, hnsha, hnhbs] = nachricht.segments as [Bekannt, Bekannt, Bekannt, Bekannt];
  const innen = [hnshk, ...auftraege, hnsha].map((s, i) => {
    if (istRoh(s)) return `${s.id}:${i + 2}:${s.version}${s.text && `+${s.text}`}'`;
    s.header.segNr = i + 2;
    return encode(s);
  });
  const jetzt = new Date();
  const { bank, userId } = hnshk.key as Schluessel;
  const hnvsk = {
    header: { segId: "HNVSK", segNr: 998, version: 3 },
    secProfile: hnshk.secProfile,
    secFunc: 998,
    secRole: 1,
    secId: hnshk.secId,
    dateTime: { type: 1, date: jetzt, time: jetzt },
    encryption: { use: 2, mode: 2, algorithm: 13, keyParamValue: "00000000", keyParamName: 5, initParamName: 1 },
    key: { bank, userId, keyType: "S", keyNr: 0, keyVersion: 0 },
    compressMethod: 0,
  } as Segment;
  const hnvsd = { header: { segId: "HNVSD", segNr: 999, version: 1 }, encryptedData: innen.join("") } as Segment;
  hnhbk.header.segNr = 1;
  hnhbs.header.segNr = innen.length + 2;
  const laenge = [hnhbk, hnvsk, hnvsd, hnhbs].map((s) => encode(s)).join("").length;
  hnhbk.messageLength = laenge;
  return [hnhbk, hnvsk, hnvsd, hnhbs].map((s) => encode(s)).join("");
}

/** Schickt eine Nachricht mit diesen Segmenten; ein Fehler beim Austausch wirft und beendet den Dialog */
export async function senden(d: Zahlungsdialog, segmente: readonly Auftragssegment[], tan?: string): Promise<Message> {
  if (d.beendet) throw new Error("Der Dialog mit der Bank ist beendet");
  const { config } = d.client;
  if (!config.userId || !config.pin) throw new Error("Anmeldename und PIN fehlen");
  d.nachricht++;
  const nachricht = new CustomerMessage(d.dialogId, d.nachricht);
  nachricht.sign(config.countryCode, config.bankId, config.userId, config.pin, config.bankingInformation.systemId, config.tanMethodId, tan);
  const text = verschluesselt(nachricht, segmente);
  // Kein Debug-Log von lib-fints: Es schriebe Empfänger und Beträge auf die Konsole
  const antwort = await new HttpClient(config.bankingUrl, false).sendMessage(Object.assign(nachricht, { encode: () => text })).catch((error: unknown) => {
    d.beendet = true;
    throw ursacheOhnePin(d.client, error);
  });
  const id = (antwort.findSegment("HNHBK") as Bekannt | undefined)?.dialogId;
  if (typeof id === "string" && id) d.dialogId = id;
  // Beendet nach der Liste der Rückmeldungscodes: 0100 Dialog beendet, 9000 Nachricht abgewiesen, 9800 Dialog abgebrochen
  if ([100, 9000, 9800].some((code) => antwort.hasReturnCode(code))) d.beendet = true;
  return antwort;
}

/**
 * HKTAN zum Auftrag (Prozess 4), mit TAN (2) oder als Statusabfrage nach der Freigabe in der App (S), FinTS 3.0
 * PIN/TAN Kap. B.5.1. `segId` ist der Auftrag, den die Freigabe betrifft, nie der Namensabgleich daneben.
 */
export function hktan({ client: { config } }: Zahlungsdialog, prozess: "4" | "2" | "S", segId: string, referenz?: string): Auftragssegment {
  const verfahren = config.selectedTanMethod;
  if (!verfahren) throw new Error("Zu diesem Zugang ist kein TAN-Verfahren gewählt");
  // Bezeichnung des TAN-Mediums (HITANS): 0 = nicht erlaubt, 2 = Pflicht; ohne eigenes Medium verlangt die Spezifikation einen Füllwert
  const medium = verfahren.tanMediaRequirement === 0 ? undefined : (config.tanMediaName ?? (verfahren.tanMediaRequirement === 2 ? "default" : undefined));
  return {
    header: kopf("HKTAN", verfahren.version),
    tanProcess: prozess,
    segId,
    ...(referenz ? { orderRef: referenz, nextTan: false } : {}),
    tanMedia: medium,
  } as Bekannt;
}

/** Eröffnet den Dialog; mit BPD-Version 0 schickt die Bank ihre Parameter samt denen der Zahlungsaufträge neu */
export function eroeffnen(client: FinTSClient): { dialog: Zahlungsdialog; segmente: Auftragssegment[] } {
  const { config } = client;
  const dialog: Zahlungsdialog = { client, dialogId: "0", nachricht: 0, beendet: false };
  const segmente = [
    {
      header: kopf("HKIDN", 2),
      bank: { country: config.countryCode, bankId: config.bankId },
      customerId: config.customerId ?? config.userId,
      systemId: config.bankingInformation.systemId,
      systemIdRequired: 1,
    } as Bekannt,
    {
      header: kopf("HKVVB", 3),
      bpdVersion: 0,
      updVersion: 0,
      dialogLanguage: 0,
      productId: config.productId,
      productVersion: config.productVersion,
    } as Bekannt,
    hktan(dialog, "4", "HKIDN"),
  ];
  return { dialog, segmente };
}

/** Beendet den Dialog; scheitert es, läuft er bei der Bank ab */
export async function beenden(d: Zahlungsdialog): Promise<void> {
  if (d.beendet) return;
  await senden(d, [{ header: kopf("HKEND", 1), dialogId: d.dialogId } as Bekannt]).catch(() => undefined);
  d.beendet = true;
}
