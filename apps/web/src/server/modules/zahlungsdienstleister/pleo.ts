import type { Cents } from "@haben/core";
import { pleoBewegung, pleoClient, type PleoClient, type PleoKarte, pleoKarten, PspApiError } from "@haben/import";
import { z } from "zod";
import { dateiVomAnbieter } from "../../ausgehend.ts";
import { env } from "../../env.ts";
import { today } from "../../today.ts";
import type { PspAdapter } from "./adapter.ts";
import { deutschesFenster } from "./deutsches-fenster.ts";
import { kartenAbruf } from "./karten-abruf.ts";
import { PspZugangError } from "./mollie-sumup-gocardless.ts";
import { holePleoBelege } from "./pleo-belege.ts";
import { minusDays } from "./regeln.ts";

/*
 * Adapter für Pleo: Ausgaben der Firmenkarten, Guthaben und Belege. Welches Vorzeichen Pleo seinen Beträgen gibt, steht in keiner
 * Beschreibung; der Abruf liest es am Guthaben ab (karten-lauf.ts).
 */

const zugangSchema = z.object({ art: z.literal("schluessel"), schluessel: z.string().min(1) });
type Zugang = z.infer<typeof zugangSchema>;

const configSchema = z.object({ belege: z.boolean().default(true) }).strict();
type Config = z.infer<typeof configSchema>;

const PLEO = { provider: "pleo", name: "Pleo" } as const;
const AM_SCHLUESSEL = { felder: ["schluessel"] };

/** Für Tests austauschbar */
export const pleoZugriff = {
  client: ({ schluessel }: Zugang): PleoClient => {
    const baseUrl = env().PLEO_API_URL;
    return pleoClient({ zugang: schluessel, baseUrl, ...(baseUrl ? {} : { dateiFetch: dateiVomAnbieter }) });
  },
};

const UEBERLAPPUNG_TAGE = 7;

/** Buchungen und Guthaben vom selben Augenblick: Ändert es sich beim Lesen, liest OpenBuch noch einmal */
async function lies(client: PleoClient, firma: string, von: string, nochmal = true): Promise<{ buchungen: PleoKarte[]; guthaben: Cents }> {
  const vorher = await client.guthaben(firma);
  const buchungen = await client.abgeschlossene(firma, von);
  const nachher = await client.guthaben(firma);
  if (nochmal && vorher.value !== nachher.value) return lies(client, firma, von, false);
  return { buchungen: pleoKarten(buchungen), guthaben: nachher.value };
}

export const pleoAdapter: PspAdapter<Zugang, Config> = {
  ...PLEO,
  beschreibung:
    "OpenBuch holt, was das Guthaben deiner Firmenkarten bewegt: Käufe, Erstattungen, Aufladungen und Gebühren, dazu die Belege. Dafür braucht es einen API-Schlüssel mit den Rechten „accounting-entries:read“ und „company-balance:read“. Ist die Seite bei Pleo gesperrt, schaltet der Support sie frei.",
  link: { url: "https://app.pleo.io/access", text: "Pleo: API-Schlüssel" },
  zugangName: "Schlüssel",
  felder: [
    { name: "schluessel", label: "API-Schlüssel", art: "geheim", hint: "Pleo zeigt ihn nur einmal. Er liegt verschlüsselt in der Datenbank." },
    {
      name: "belege",
      label: "Belege",
      art: "auswahl",
      config: true,
      standard: true,
      optionen: [
        { wert: true, label: "Abrufen und unter „Zu prüfen“ ablegen" },
        { wert: false, label: "Nicht abrufen" },
      ],
    },
  ],
  zugangLesen: (text) => zugangSchema.parse(JSON.parse(text)),
  configSchema: configSchema as z.ZodType<Config>,
  zugangAusEingabe(eingabe, _config, bisher) {
    const schluessel = eingabe.schluessel?.trim();
    if (!schluessel) {
      if (!bisher) throw new PspZugangError("Der API-Schlüssel fehlt.", AM_SCHLUESSEL);
      return null;
    }
    if (!/^[\x21-\x7e]{8,}$/.test(schluessel))
      throw new PspZugangError("Das ist kein API-Schlüssel von Pleo: Er hat keine Leerzeichen und Umlaute.", AM_SCHLUESSEL);
    return { art: "schluessel", schluessel };
  },
  async pruefen(zugang) {
    const client = pleoZugriff.client(zugang);
    try {
      const firma = await client.firma();
      const { currency } = await client.guthaben(firma);
      if (currency !== "EUR") throw new PspZugangError(`Das Guthaben bei Pleo läuft in ${currency}, OpenBuch übernimmt nur Euro.`);
      await client.neueste(firma, 1);
      return { accountId: firma, keyHint: zugang.schluessel.slice(-4) };
    } catch (error) {
      if (error instanceof PspZugangError) throw error;
      const abgelehnt = error instanceof PspApiError && [401, 403].includes(error.status);
      throw new PspZugangError(`Pleo nimmt den Zugang nicht an: ${error instanceof Error ? error.message : String(error)}`, abgelehnt ? AM_SCHLUESSEL : {});
    }
  },
  fenster: deutschesFenster,
  async holen(zugang, config, abruf) {
    const client = pleoZugriff.client(zugang);
    const { accountId: firma, now } = abruf;
    return kartenAbruf({ ...PLEO, lies: (_ab, von) => lies(client, firma, von), bewegung: pleoBewegung }, abruf, async (actor, start, belegeBis) =>
      config.belege ? holePleoBelege(actor, client, { firma, start, belegeBis, now }) : [],
    );
  },
  naechsterStart: ({ fetchFrom }, now, { offenSeit }) => {
    const naechster = [minusDays(today(now), UEBERLAPPUNG_TAGE), fetchFrom].sort().at(-1)!;
    return [naechster, offenSeit ?? naechster].sort()[0]!;
  },
  standNachFehler: "bisher",
};
