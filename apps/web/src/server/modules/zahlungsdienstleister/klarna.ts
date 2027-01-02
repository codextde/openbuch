import { klarnaBewegungen, klarnaClient, type KlarnaClient, PspApiError, pspLieferung } from "@haben/import";
import { z } from "zod";
import { env } from "../../env.ts";
import { berlinTimestamp } from "../bank/index.ts";
import type { PspAdapter } from "./adapter.ts";
import { deutschesFenster } from "./deutsches-fenster.ts";
import { PspZugangError } from "./mollie-sumup-gocardless.ts";
import { minusDays, utcDay } from "./regeln.ts";

/* Adapter für Klarna: Auszahlungen mit ihren Bewegungen aus der Settlements API; die Lesart steht in packages/import/src/openbuch/klarna.ts */

const zugangSchema = z.object({ art: z.literal("schluessel"), schluessel: z.string().min(1) });
type Zugang = z.infer<typeof zugangSchema>;

const configSchema = z.object({ benutzer: z.string().trim().max(100).default("") }).strict();
type Config = z.infer<typeof configSchema>;

const AM_SCHLUESSEL = { felder: ["schluessel"] };

/** Für Tests austauschbar */
export const klarnaZugriff = {
  client: ({ schluessel }: Zugang, { benutzer }: Config): KlarnaClient =>
    klarnaClient({ zugang: schluessel, baseUrl: env().KLARNA_API_URL, ...(benutzer && { benutzer }) }),
};

export const klarnaAdapter: PspAdapter<Zugang, Config> = {
  provider: "klarna",
  name: "Klarna",
  beschreibung:
    "OpenBuch holt jede Auszahlung von Klarna mit ihren Zahlungen, Gebühren, Erstattungen und Rückbelastungen. Dafür braucht es einen API-Schlüssel deines Shops aus dem Klarna-Portal.",
  link: { url: "https://portal.klarna.com", text: "Klarna-Portal" },
  zugangName: "Schlüssel",
  felder: [
    { name: "schluessel", label: "API-Schlüssel", art: "geheim", hint: "Beginnt mit klarna_live_api_; er liegt verschlüsselt in der Datenbank." },
    {
      name: "benutzer",
      label: "Benutzername",
      art: "text",
      config: true,
      standard: "",
      hint: "Nur bei älteren Zugangsdaten aus Benutzername und Passwort; das Passwort kommt dann ins Feld darüber",
    },
  ],
  zugangLesen: (text) => zugangSchema.parse(JSON.parse(text)),
  configSchema: configSchema as z.ZodType<Config>,
  zugangAusEingabe(eingabe, config, bisher) {
    const schluessel = eingabe.schluessel?.trim();
    if (!schluessel) {
      if (!bisher) throw new PspZugangError("Der API-Schlüssel fehlt.", AM_SCHLUESSEL);
      if (bisher.config.benutzer !== config.benutzer) throw new PspZugangError("Trag zum neuen Benutzernamen auch das Passwort ein.", AM_SCHLUESSEL);
      return null;
    }
    if (schluessel.startsWith("klarna_test_"))
      throw new PspZugangError("Das ist ein Schlüssel für die Testumgebung (klarna_test_). Sie liefert keine echten Auszahlungen.", AM_SCHLUESSEL);
    if (/\s/.test(schluessel) || (!config.benutzer && !/^klarna_live_\S{8,}$/.test(schluessel)))
      throw new PspZugangError("Das ist kein API-Schlüssel von Klarna (er beginnt mit klarna_live_api_).", AM_SCHLUESSEL);
    return { art: "schluessel", schluessel };
  },
  async pruefen(zugang, config) {
    const heute = utcDay(new Date());
    try {
      const auszahlungen = await klarnaZugriff.client(zugang, config).liste(minusDays(heute, 365), heute);
      // Klarna nennt die Händlernummer nur an einer Auszahlung
      const [letzte] = auszahlungen.toSorted((a, b) => b.payout_date.localeCompare(a.payout_date));
      if (!letzte) throw new PspZugangError("Klarna nennt im letzten Jahr noch keine Auszahlung. Richte die Verbindung ein, sobald die erste da ist.");
      return { accountId: letzte.merchant_id, keyHint: zugang.schluessel.slice(-4) };
    } catch (error) {
      if (error instanceof PspZugangError) throw error;
      const abgelehnt = error instanceof PspApiError && [401, 403].includes(error.status);
      throw new PspZugangError(`Klarna nimmt den Zugang nicht an: ${error instanceof Error ? error.message : String(error)}`, abgelehnt ? AM_SCHLUESSEL : {});
    }
  },
  fenster: deutschesFenster,
  async holen(zugang, config, { accountId, dateFrom, dateTo, now }) {
    const alle = await klarnaZugriff.client(zugang, config).auszahlungen(dateFrom, dateTo);
    const andere = [...new Set(alle.map((a) => a.haendler).filter((h) => h !== accountId))];
    const { bewegungen, unklar, hinweise } = klarnaBewegungen(alle.filter((a) => a.haendler === accountId));
    const { batch, statement, eventOf } = pspLieferung({
      ...{
        provider: "klarna",
        name: "Klarna",
        accountId,
        dateFrom,
        dateTo,
        fetchedAt: berlinTimestamp(now),
        fetchId: `klarna-${dateFrom}-${now.toISOString()}`,
        bewegungen,
        unklar,
      },
    });
    return {
      input: { batch, statement: { ...statement, haendler: accountId }, eventOf },
      inhalt: statement.transactions,
      eintraege: bewegungen.length + unklar.length,
      hinweise: [],
      meldungen: [
        ...new Set([
          ...unklar.map((u) => u.reason),
          ...hinweise,
          ...andere.map((h) => `Klarna nennt auch Auszahlungen des Händlers ${h}. Diese Verbindung holt nur ${accountId}, für ${h} brauchst du eine zweite.`),
        ]),
      ],
      leer: batch.movements.length === 0 && unklar.length === 0,
    };
  },
  // Klarna zahlt höchstens täglich aus und ändert eine Auszahlung nicht mehr
  naechsterStart: ({ fetchFrom }, now) => [minusDays(utcDay(now), 7), fetchFrom].sort().at(-1)!,
  standNachFehler: "bisher",
};
