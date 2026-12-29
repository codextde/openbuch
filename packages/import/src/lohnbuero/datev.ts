import type { Kontenrahmen, LohnbueroPosten } from "@haben/core";
import { datevSteuerHinweise, datevZeilen } from "../datev-steuer.ts";
import { parseDatevBuchungsstapel } from "../datev.ts";
import { lohnbueroPosten } from "./summen.ts";

export interface LohnbueroStapel {
  /** Kontenrahmen der Kopfzeile; fehlt er dort, der eigene */
  kontenrahmen: Kontenrahmen;
  bezeichnung: string;
  /** Je Kalendermonat der Buchungen, der früheste zuerst */
  monate: { monat: string; posten: LohnbueroPosten[] }[];
  hinweise: string[];
}

const kontenrahmenAus = (wert: string, eigener: Kontenrahmen): Kontenrahmen => (wert === "SKR03" || wert === "SKR04" ? wert : eigener);

/**
 * Buchungsstapel eines Lohnprogramms: Summen je Konto, wie DATEV sie bucht. Auf einem Automatikkonto (Firmenwagen SKR03 8611,
 * SKR04 4947) steht der Betrag brutto in der Datei, die Umsatzsteuer teilt datevZeilen ab.
 */
export function lohnbueroDatev(bytes: Uint8Array, eigener: Kontenrahmen): LohnbueroStapel {
  const { header, bookings, warnings } = parseDatevBuchungsstapel(bytes);
  const kontenrahmen = kontenrahmenAus(header.kontenrahmen, eigener);
  const mitLaenge = bookings.map((b) => ({ ...b, accountLength: header.accountLength }));
  const monate = [...new Set(bookings.map((b) => b.date.slice(0, 7)))].sort();
  return {
    kontenrahmen,
    bezeichnung: header.description,
    monate: monate.map((monat) => ({
      monat,
      posten: lohnbueroPosten(
        mitLaenge
          .filter((b) => b.date.startsWith(monat))
          .flatMap((b) =>
            datevZeilen(b, kontenrahmen).zeilen.map((z) => ({
              konto: z.account,
              bezeichnung: b.text.trim() || null,
              saldo: z.saldo,
              kost1: z.steuer ? null : b.costCenter1 || null,
              kost2: z.steuer ? null : b.costCenter2 || null,
            })),
          ),
        kontenrahmen,
      ),
    })),
    hinweise: [...warnings, ...datevSteuerHinweise(mitLaenge, kontenrahmen)],
  };
}
