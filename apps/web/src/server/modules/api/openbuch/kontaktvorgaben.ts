import { PRICE_MODES } from "@haben/core";
import { z } from "zod";
import type { ContactDefaults } from "../../../db/openbuch/zahlungsbedingungen.ts";
import type { ApiResult } from "../http.ts";
import { genannteBedingung } from "./belegangaben.ts";

/* Vorgaben am Kontakt aus dem Rechnungseditor: Zahlungsbedingung mit Namen, Netto- oder Bruttopreise, QR-Codes auf Rechnungen */

const priceMode = z
  .enum(PRICE_MODES)
  .nullable()
  .describe("Preisart, mit der der Editor neue Belege an diesen Kunden öffnet; null = wie die Firma. Entwürfe über die API nehmen ohne priceMode immer netto");
const giroCode = z.boolean().describe("false: neue Rechnungen an diesen Kunden ohne GiroCode");
const paymentLink = z.boolean().describe("false: neue Rechnungen an diesen Kunden ohne QR-Code zum Zahlungslink");

export const kontaktvorgabenEingabe = {
  paymentTermId: z
    .uuid()
    .nullable()
    .optional()
    .describe("Zahlungsbedingung aus /zahlungsbedingungen: setzt paymentTermDays und das Skonto des Kunden, nicht zusammen mit paymentTermDays; null löst sie"),
  priceMode: priceMode.optional(),
  giroCode: giroCode.optional(),
  paymentLink: paymentLink.optional(),
};
export const kontaktvorgabenAusgabe = {
  paymentTermId: z.uuid().nullable().describe("Zahlungsbedingung des Kunden; null = keine, dann gelten paymentTermDays und die Firmendaten"),
  priceMode,
  giroCode,
  paymentLink,
};

const OHNE: ContactDefaults = { paymentTermId: null, priceMode: null, noGiroCode: false, noPaymentLink: false };

export const kontaktvorgabenOut = ({ paymentTermId, priceMode: art, noGiroCode, noPaymentLink }: ContactDefaults = OHNE) => ({
  paymentTermId,
  priceMode: art,
  giroCode: !noGiroCode,
  paymentLink: !noPaymentLink,
});

/** Genannte Vorgaben; `kontakt` sind Zahlungsziel und Skonto, die mit der Bedingung an den Kontakt gehen */
export async function kontaktvorgabenAus(genannt: {
  paymentTermId?: string | null | undefined;
  paymentTermDays?: number | null | undefined;
  skonto?: unknown;
  priceMode?: ContactDefaults["priceMode"] | undefined;
  giroCode?: boolean | undefined;
  paymentLink?: boolean | undefined;
}): Promise<{ failure: ApiResult } | { kontakt: object; vorgaben: Partial<ContactDefaults> }> {
  const gewaehlt = await genannteBedingung(genannt);
  if ("failure" in gewaehlt) return gewaehlt;
  return {
    kontakt: gewaehlt.zahlung,
    vorgaben: {
      ...(gewaehlt.bedingung === undefined ? {} : { paymentTermId: gewaehlt.bedingung?.id ?? null }),
      ...(genannt.priceMode === undefined ? {} : { priceMode: genannt.priceMode }),
      ...(genannt.giroCode === undefined ? {} : { noGiroCode: !genannt.giroCode }),
      ...(genannt.paymentLink === undefined ? {} : { noPaymentLink: !genannt.paymentLink }),
    },
  };
}
