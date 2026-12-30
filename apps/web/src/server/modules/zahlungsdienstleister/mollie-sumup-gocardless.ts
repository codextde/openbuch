import {
  gocardlessBewegungen,
  gocardlessClient,
  type GocardlessClient,
  mollieBewegungen,
  mollieClient,
  type MollieClient,
  PspApiError,
  type PspBewegung,
  pspLieferung,
  sumupBewegungen,
  sumupClient,
  type SumupClient,
} from "@haben/import";
import { z } from "zod";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import type { Fenster, Lieferung, PspAdapter } from "./adapter.ts";
import { minusDays, utcDay } from "./regeln.ts";

/* Adapter für Mollie, SumUp und GoCardless: ein Zugangstoken je Anbieter, nur lesend. Quellen der Felder in packages/import/src/openbuch */

export class PspZugangError extends UserError {}

const AM_TOKEN = { felder: ["token"] };

/** Für Tests austauschbar */
export const pspClients = {
  mollie: (zugang: string): MollieClient => mollieClient({ zugang, baseUrl: env().MOLLIE_API_URL }),
  sumup: (zugang: string, haendler: string): SumupClient => sumupClient({ zugang, haendler, baseUrl: env().SUMUP_API_URL }),
  gocardless: (zugang: string): GocardlessClient => gocardlessClient({ zugang, baseUrl: env().GOCARDLESS_API_URL }),
};

const zugangSchema = z.object({ art: z.literal("token"), token: z.string().min(1) });
type Zugang = z.infer<typeof zugangSchema>;
const zugangLesen = (text: string): Zugang => zugangSchema.parse(JSON.parse(text));
const ohneConfig = z.object({}).strict();

/** Neues Token aus der Eingabe, null ohne Änderung; `muster` prüft die Form, `falsch` sagt, welches gemeint ist */
function tokenAusEingabe(eingabe: Record<string, string>, bisher: unknown, muster: RegExp, falsch: string): Zugang | null {
  const token = eingabe.token?.trim();
  if (!token) {
    if (!bisher) throw new PspZugangError("Das Zugangstoken fehlt.", AM_TOKEN);
    return null;
  }
  if (!muster.test(token)) throw new PspZugangError(falsch, AM_TOKEN);
  return { art: "token", token };
}

async function gefragt<T>(name: string, fragen: () => Promise<T>, felder = ["token"]): Promise<T> {
  try {
    return await fragen();
  } catch (error) {
    // Am Feld nur, wenn der Anbieter ablehnt, nicht bei Netz- oder Serverfehlern
    const abgelehnt = error instanceof PspApiError && [401, 403, 404].includes(error.status);
    throw new PspZugangError(`${name} nimmt den Zugang nicht an: ${error instanceof Error ? error.message : String(error)}`, abgelehnt ? { felder } : {});
  }
}

/** Der Start ist ein deutscher Tag, das Ende rechnet in UTC: kurz nach Mitternacht beginnt das Fenster höchstens am UTC-Tag */
function fenster(fetchFrom: string, now: Date): Fenster {
  const dateTo = utcDay(now);
  return { dateFrom: [fetchFrom, dateTo].sort()[0]!, dateTo };
}

/** Der nächste Abruf greift `tage` zurück und bis zu einer Auszahlung, die noch unterwegs ist, nie vor den gewählten Start und höchstens `laengstens` Tage */
const mitUeberlappung =
  (tage: number, laengstens = 365): PspAdapter["naechsterStart"] =>
  ({ fetchFrom }, now, { offenSeit }) =>
    [[minusDays(utcDay(now), tage), offenSeit ?? "9999"].sort()[0]!, fetchFrom, minusDays(utcDay(now), laengstens)].sort().at(-1)!;

function lieferung(
  { provider, name }: { provider: "mollie" | "sumup" | "gocardless"; name: string },
  { accountId, dateFrom, dateTo, now }: Fenster & { accountId: string; now: Date },
  { bewegungen, unklar }: { bewegungen: PspBewegung[]; unklar: Parameters<typeof pspLieferung>[0]["unklar"] },
  offenSeit: string | null = null,
): Lieferung {
  const { batch, statement, eventOf } = pspLieferung({ provider, name, accountId, dateFrom, dateTo, fetchedAt: now.toISOString(), bewegungen, unklar });
  const gruende = [...new Set(unklar.map((u) => u.reason))];
  return {
    input: { batch, statement, eventOf },
    inhalt: statement.transactions,
    eintraege: bewegungen.length + unklar.length,
    hinweise: [],
    meldungen: gruende,
    leer: batch.movements.length === 0 && unklar.length === 0,
    offenSeit,
  };
}

const tokenFeld = (hint: string) => ({ name: "token", label: "Zugangstoken", art: "geheim" as const, hint });

export const mollieAdapter: PspAdapter<Zugang, z.infer<typeof ohneConfig>> = {
  provider: "mollie",
  name: "Mollie",
  beschreibung:
    "OpenBuch holt die Bewegungen deines Mollie-Guthabens: Zahlungen, Erstattungen, Rückbelastungen, Gebühren und Auszahlungen. Dafür braucht es ein Zugriffstoken der Organisation mit dem Recht „balances.read“; der API-Schlüssel eines Website-Profils reicht nicht.",
  link: { url: "https://my.mollie.com/dashboard/developers/organization-access-tokens", text: "Mollie-Dashboard" },
  zugangName: "Zugangstoken",
  felder: [tokenFeld("Beginnt mit access_; es liegt verschlüsselt in der Datenbank.")],
  zugangLesen,
  configSchema: ohneConfig,
  zugangAusEingabe: (eingabe, _config, bisher) =>
    tokenAusEingabe(
      eingabe,
      bisher,
      /^access_\S{8,}$/,
      "Das ist kein Zugriffstoken der Organisation (es beginnt mit access_). Ein Schlüssel mit live_ oder test_ darf das Guthaben nicht lesen.",
    ),
  async pruefen({ token }) {
    const guthaben = await gefragt("Mollie", () => pspClients.mollie(token).guthaben());
    if (guthaben.currency !== "EUR") throw new PspZugangError(`Das Mollie-Guthaben läuft in ${guthaben.currency}, OpenBuch übernimmt nur Euro.`);
    return { accountId: guthaben.id, keyHint: token.slice(-4) };
  },
  fenster,
  holen: async ({ token }, _config, f) =>
    lieferung(mollieAdapter as { provider: "mollie"; name: string }, f, mollieBewegungen(await pspClients.mollie(token).bewegungen(f.dateFrom), f.dateTo)),
  naechsterStart: mitUeberlappung(3),
  standNachFehler: "bisher",
};

const haendlerSchema = z
  .object({
    haendler: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{4,20}$/, "Die Händlernummer von SumUp hat nur Buchstaben und Ziffern, etwa MH4H92C7."),
  })
  .strict();

export const sumupAdapter: PspAdapter<Zugang, z.infer<typeof haendlerSchema>> = {
  provider: "sumup",
  name: "SumUp",
  beschreibung:
    "OpenBuch holt die Auszahlungen deines SumUp-Kontos mit jeder Kartenzahlung darin, ihrer Gebühr, Erstattungen und Rückbelastungen. Dafür braucht es einen API-Schlüssel und deine Händlernummer.",
  link: { url: "https://me.sumup.com/settings/api-keys", text: "SumUp-Einstellungen" },
  zugangName: "Schlüssel",
  felder: [
    { ...tokenFeld("Beginnt mit sup_sk_; er liegt verschlüsselt in der Datenbank."), label: "API-Schlüssel" },
    { name: "haendler", label: "Händlernummer", art: "text", config: true, standard: "", hint: "Steht bei SumUp im Profil, etwa MH4H92C7." },
  ],
  zugangLesen,
  configSchema: haendlerSchema as z.ZodType<z.infer<typeof haendlerSchema>>,
  zugangAusEingabe: (eingabe, _config, bisher) =>
    tokenAusEingabe(
      eingabe,
      bisher,
      /^sup_sk_\S{8,}$/,
      "Das ist kein geheimer API-Schlüssel von SumUp (er beginnt mit sup_sk_). Der öffentliche Schlüssel sup_pk_ reicht nicht.",
    ),
  async pruefen({ token }, { haendler }) {
    const heute = utcDay(new Date());
    await gefragt("SumUp", () => pspClients.sumup(token, haendler).auszahlungen(minusDays(heute, 1), heute), ["token", "haendler"]);
    return { accountId: haendler, keyHint: token.slice(-4) };
  },
  fenster,
  holen: async ({ token }, { haendler }, f) => {
    const gelesen = sumupBewegungen(await pspClients.sumup(token, haendler).auszahlungen(f.dateFrom, f.dateTo));
    return lieferung(sumupAdapter as { provider: "sumup"; name: string }, f, gelesen);
  },
  naechsterStart: mitUeberlappung(7),
  standNachFehler: "bisher",
};

/** Die Posten einer Auszahlung nennt GoCardless nur sechs Monate lang */
const GOCARDLESS_TAGE = 180;

export const gocardlessAdapter: PspAdapter<Zugang, z.infer<typeof ohneConfig>> = {
  provider: "gocardless",
  name: "GoCardless",
  beschreibung:
    "OpenBuch holt die Auszahlungen von GoCardless mit jeder eingezogenen Lastschrift, Rückgaben, Erstattungen und Gebühren. Dafür braucht es ein Zugriffstoken, das nur lesen darf.",
  link: { url: "https://manage.gocardless.com/developers", text: "GoCardless-Dashboard" },
  zugangName: "Zugangstoken",
  felder: [tokenFeld("Beginnt mit live_, Berechtigung „Read-only access“; es liegt verschlüsselt in der Datenbank.")],
  zugangLesen,
  configSchema: ohneConfig,
  zugangAusEingabe: (eingabe, _config, bisher) =>
    tokenAusEingabe(
      eingabe,
      bisher,
      /^live_\S{8,}$/,
      "Das ist kein Live-Token von GoCardless (es beginnt mit live_). Ein Token der Sandbox liefert nur Testdaten.",
    ),
  pruefen: async ({ token }) => ({ accountId: await gefragt("GoCardless", () => pspClients.gocardless(token).glaeubiger()), keyHint: token.slice(-4) }),
  einstellungFehler: ({ fetchFrom }, heute) =>
    fetchFrom < minusDays(heute, GOCARDLESS_TAGE)
      ? "GoCardless nennt die einzelnen Lastschriften nur für die letzten sechs Monate. Wähle einen späteren Start."
      : null,
  fenster,
  async holen({ token }, _config, f) {
    const auszahlungen = await pspClients.gocardless(token).auszahlungen(f.dateFrom);
    const unterwegs = auszahlungen.filter((p) => p.status !== "paid").map((p) => p.created_at.slice(0, 10));
    return lieferung(gocardlessAdapter as { provider: "gocardless"; name: string }, f, gocardlessBewegungen(auszahlungen, f.dateTo), unterwegs.sort()[0]);
  },
  naechsterStart: mitUeberlappung(7, GOCARDLESS_TAGE),
  standNachFehler: "bisher",
};
