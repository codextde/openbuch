import {
  type Anmeldeclient,
  type Anmeldedienst,
  kontoAus,
  adressProblem as problem,
  anmeldefehler as scheitern,
  tauscheCode as tausche,
  widerrufeGoogle,
} from "../../../anbieter-anmeldung.ts";
import { env } from "../../../env.ts";
import { MailError } from "../errors.ts";

/*
 * Anmeldung bei Google und Microsoft für das Postfach (anbieter-anmeldung.ts), nur mit dem Recht zu senden. Die Adresse kommt aus dem
 * ID-Token; das Recht, das Postfach zu lesen, braucht OpenBuch dafür nicht.
 */

export type Postfachanbieter = "google" | "microsoft";
export const ANBIETER_NAME: Record<Postfachanbieter, string> = { google: "Google", microsoft: "Microsoft" };

const SENDERECHT = { google: "https://www.googleapis.com/auth/gmail.send", microsoft: "https://graph.microsoft.com/Mail.Send" };

const google = (sonst: string) => env().MAILPOSTFACH_URL ?? sonst;
const microsoft = (tenant: string) => `${env().MAILPOSTFACH_URL ?? "https://login.microsoftonline.com"}/${encodeURIComponent(tenant || "common")}/oauth2/v2.0`;

export function dienstVon(anbieter: Postfachanbieter, tenant: string): Anmeldedienst {
  const gemeinsam = {
    name: ANBIETER_NAME[anbieter],
    pkce: true,
    worum: { was: "das Postfach", recht: "das Senden" },
    fehler: (text: string) => new MailError(text),
  };
  if (anbieter === "microsoft")
    return {
      ...gemeinsam,
      ...{ anmeldung: `${microsoft(tenant)}/authorize`, token: `${microsoft(tenant)}/token` },
      parameter: { scope: `openid email profile offline_access ${SENDERECHT.microsoft}`, prompt: "select_account" },
      beimErneuern: { scope: `offline_access ${SENDERECHT.microsoft}` },
    };
  return {
    ...gemeinsam,
    ...{ anmeldung: `${google("https://accounts.google.com")}/o/oauth2/v2/auth`, token: `${google("https://oauth2.googleapis.com")}/token` },
    // Google gibt den dauerhaften Zugriff (Refresh-Token) nur mit „offline“ und nach erneuter Zustimmung heraus
    parameter: { scope: `openid email ${SENDERECHT.google}`, access_type: "offline", prompt: "consent" },
  };
}

export const anmeldefehler = (anbieter: Postfachanbieter, grund: { error: string; error_description: string }) => scheitern(dienstVon(anbieter, ""), grund);

/** Code gegen Tokens; liefert das Postfach nur, wenn der Zugriff dauerhaft ist und das Senden erlaubt wurde */
export async function tauscheCode(anbieter: Postfachanbieter, client: Anmeldeclient, anfrage: { code: string; verifier: string; redirectUrl: string }) {
  const name = ANBIETER_NAME[anbieter];
  const { rechte, refreshToken, idToken } = await tausche(dienstVon(anbieter, client.tenant), client, anfrage);
  // Bei Google lässt sich das Häkchen zum Senden einzeln abwählen
  if (!rechte.some((recht) => recht === SENDERECHT[anbieter] || (anbieter === "microsoft" && recht === "Mail.Send")))
    throw new MailError(`Das Senden ist bei ${name} nicht erlaubt worden. Verbinde noch einmal und lass das Häkchen beim Senden gesetzt.`);
  if (!refreshToken) throw new MailError(`${name} hat keinen dauerhaften Zugriff gegeben. Bitte noch einmal verbinden.`);
  const konto = kontoAus(anbieter, idToken);
  if (!konto) throw new MailError(`${name} hat keine E-Mail-Adresse zum Konto genannt. Hat das Konto ein Postfach?`);
  return { refreshToken, ...konto };
}

/** Den Zugriff bei Google auch dort beenden; Microsoft bietet das Apps nicht an */
export const widerrufe = async (anbieter: Postfachanbieter, refreshToken: string): Promise<boolean> =>
  anbieter === "google" && (await widerrufeGoogle(google("https://oauth2.googleapis.com"), refreshToken));

export const adressProblem = (anbieter: Postfachanbieter, redirectUrl: string) => problem(ANBIETER_NAME[anbieter], redirectUrl);
