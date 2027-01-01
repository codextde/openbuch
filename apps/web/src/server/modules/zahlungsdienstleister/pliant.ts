import {
  lesartWiderlegt,
  pliantBetraege,
  pliantBewegungen,
  type PliantBuchung,
  type PliantClient,
  pliantClient,
  pliantFrage,
  pliantKette,
  type PliantKonto,
  PspApiError,
} from "@haben/import";
import { z } from "zod";
import { env } from "../../env.ts";
import type { Lieferung, PspAdapter } from "./adapter.ts";
import { type KartenAbruf, kartenLieferung, lieferungMitFrage } from "./karten-lieferung.ts";
import { anfangsbestandAusGuthaben, type KartenKonto, kartenStand, merkeKartenStand } from "./karten-stand.ts";
import { PspZugangError } from "./mollie-sumup-gocardless.ts";
import { minusDays, utcDay } from "./regeln.ts";

/*
 * Adapter für Pliant: Umsätze und Guthaben eines Kartenkontos. Betrag und Richtung belegt das Guthaben nach jeder Buchung; nur wo es
 * das nicht tut, fragt OpenBuch wie bei Pleo nach, bevor etwas ins Konto kommt.
 */

const zugangSchema = z.object({ art: z.literal("client"), clientId: z.string().min(1), clientSecret: z.string().min(1) });
type Zugang = z.infer<typeof zugangSchema>;

const configSchema = z.object({ kartenkonto: z.string().trim().max(200).default("") }).strict();
type Config = z.infer<typeof configSchema>;

const PLIANT = { provider: "pliant", name: "Pliant" } as const;

/** Für Tests austauschbar */
export const pliantZugriff = {
  client: ({ clientId, clientSecret }: Zugang): PliantClient =>
    pliantClient({ zugang: { clientId, clientSecret }, baseUrl: env().PLIANT_API_URL, tokenUrl: env().PLIANT_TOKEN_URL }),
};

/** Pliant kann eine Buchung nachtragen, deren Tag schon abgerufen ist */
const UEBERLAPPUNG_TAGE = 7;

const genannt = (konten: readonly PliantKonto[]) => konten.map((k) => `„${k.name}“`).join(", ");

/** Das gewünschte Kartenkonto nach Name oder Kennung, ohne Angabe das Standardkonto */
function waehle(konten: readonly PliantKonto[], wunsch: string): PliantKonto {
  const offene = konten.filter((k) => k.status !== "SUPERSEDED");
  const gleich = (k: PliantKonto) => [k.id, k.name.trim().toLowerCase()].includes(wunsch.toLowerCase());
  const konto = wunsch ? (offene.find(gleich) ?? konten.find(gleich)) : (offene.find((k) => k.defaultAccount) ?? offene[0]);
  if (!konto) {
    if (!wunsch) throw new PspZugangError("Pliant nennt zu diesem Zugang kein Kartenkonto.");
    throw new PspZugangError(`Dieses Kartenkonto gibt es bei Pliant nicht. Vorhanden: ${genannt(offene) || "keines"}.`, { felder: ["kartenkonto"] });
  }
  if (konto.currency !== "EUR") throw new PspZugangError(`Das Kartenkonto bei Pliant läuft in ${konto.currency}, OpenBuch übernimmt nur Euro.`);
  return konto;
}

/** Rückfrage, solange das Guthaben nicht jede Buchung belegt und niemand geantwortet hat, oder wenn neue Buchungen gegen die Antwort sprechen */
function offeneFrage(stand: KartenKonto | null, buchungen: PliantBuchung[]) {
  if (!stand?.lesart) return pliantFrage(buchungen);
  return lesartWiderlegt(pliantBetraege(buchungen), stand.lesart)
    ? pliantFrage(buchungen, "Neue Buchungen von Pliant passen nicht zur bestätigten Richtung.")
    : null;
}

async function holen(zugang: Zugang, _config: Config, abruf: KartenAbruf): Promise<Lieferung> {
  const { accountId, dateFrom, dateTo, now } = abruf;
  const client = pliantZugriff.client(zugang);
  const kette = pliantKette(await client.kartenkonten(), accountId);
  if (kette.length === 0) throw new PspZugangError("Pliant nennt das Kartenkonto dieser Verbindung nicht mehr.");
  const stand = await kartenStand("pliant", accountId);
  const { buchungen, guthaben } = await client.buchungen(kette, dateFrom);
  const saldo = { saldo: guthaben, saldoAm: now };
  const frage = offeneFrage(stand, buchungen);
  if (frage) return lieferungMitFrage(PLIANT, abruf, frage, saldo);
  const lesart = stand?.lesart ?? "minus";
  const gelesen = pliantBewegungen(buchungen, lesart, dateTo);
  return {
    ...kartenLieferung(PLIANT, abruf, gelesen),
    gespeichert: async (actor, bankAccountId) => {
      await merkeKartenStand(actor, "pliant", accountId, { ...saldo, frage: null });
      if (gelesen.unklar.length > 0 || lesart !== "minus" || guthaben === null) return [];
      return anfangsbestandAusGuthaben(actor, bankAccountId, { name: PLIANT.name, guthaben, gelesen, von: dateFrom });
    },
  };
}

const ZUGANG = ["clientId", "clientSecret"];

export const pliantAdapter: PspAdapter<Zugang, Config> = {
  ...PLIANT,
  beschreibung:
    "OpenBuch holt jede Buchung deines Kartenkontos: Käufe, Erstattungen, Aufladungen, bezahlte Abrechnungen und Gebühren, dazu das Guthaben. Dafür braucht es einen API-Zugang mit Leserecht auf „financial-accounts“ und „spend“. Pliant gibt ihn nur im Tarif „Custom“ auf Anfrage.",
  link: { url: "https://customer-api.getpliant.com/docs", text: "Pliant: Customer API" },
  zugangName: "Client-ID",
  felder: [
    { name: "clientId", label: "Client-ID", art: "geheim", hint: "Steht bei Pliant neben dem Zugang." },
    { name: "clientSecret", label: "Client-Secret", art: "geheim", hint: "Liegt verschlüsselt in der Datenbank." },
    {
      name: "kartenkonto",
      label: "Kartenkonto",
      art: "text",
      config: true,
      standard: "",
      hint: "Name wie bei Pliant; leer nimmt OpenBuch das Standardkonto. Weitere Konten verbindest du einzeln.",
    },
  ],
  zugangLesen: (text) => zugangSchema.parse(JSON.parse(text)),
  configSchema: configSchema as z.ZodType<Config>,
  zugangAusEingabe(eingabe, _config, bisher) {
    const clientId = eingabe.clientId?.trim() || bisher?.zugang.clientId;
    const clientSecret = eingabe.clientSecret?.trim() || bisher?.zugang.clientSecret;
    if (!clientId) throw new PspZugangError("Die Client-ID fehlt.", { felder: ["clientId"] });
    if (!clientSecret) throw new PspZugangError("Das Client-Secret fehlt.", { felder: ["clientSecret"] });
    if (clientId === bisher?.zugang.clientId && clientSecret === bisher.zugang.clientSecret) return null;
    return { art: "client", clientId, clientSecret };
  },
  async pruefen(zugang, { kartenkonto }) {
    const client = pliantZugriff.client(zugang);
    try {
      const konten = await client.kartenkonten();
      const konto = waehle(konten, kartenkonto);
      await client.probe(konto);
      const kette = pliantKette(konten, konto.id);
      const weitere = konten.filter((k) => k.status !== "SUPERSEDED" && !kette.includes(k));
      const hinweise = weitere.length > 0 ? [`OpenBuch nimmt das Kartenkonto „${konto.name}“. Weitere bei Pliant: ${genannt(weitere)}.`] : [];
      return { accountId: kette[0]!.id, keyHint: zugang.clientId.slice(-4), hinweise };
    } catch (error) {
      if (error instanceof PspZugangError) throw error;
      const abgelehnt = error instanceof PspApiError && error.status === 401;
      throw new PspZugangError(
        `Pliant nimmt den Zugang nicht an: ${error instanceof Error ? error.message : String(error)}`,
        abgelehnt ? { felder: ZUGANG } : {},
      );
    }
  },
  fenster(fetchFrom, now) {
    const dateTo = utcDay(now);
    return { dateFrom: [fetchFrom, dateTo].sort()[0]!, dateTo };
  },
  holen,
  naechsterStart: ({ fetchFrom }, now) => [minusDays(utcDay(now), UEBERLAPPUNG_TAGE), fetchFrom].sort().at(-1)!,
  standNachFehler: "bisher",
};
