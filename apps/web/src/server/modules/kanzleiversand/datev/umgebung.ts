import { env } from "../../../env.ts";
import type { DatevUmgebung } from "../../../db/openbuch/datev-verbindung.ts";

/* Adressen von DATEV. Testumgebung („sandbox“) und Produktion haben eigene Anmeldeseiten, Tokens und Wege; nichts geht von einer in die andere. */

export const UMGEBUNG_NAME: Record<DatevUmgebung, string> = { produktion: "Produktion", sandbox: "Testumgebung" };

export function adressen(umgebung: DatevUmgebung) {
  const test = env().DATEV_API_URL;
  const sandbox = umgebung === "sandbox";
  const plattform = sandbox ? "platform-sandbox" : "platform";
  const api = (name: string, version: string) => `${test ? `${test}/${name}` : `https://${name}.api.datev.de`}/${plattform}/${version}`;
  const anmeldung = test ? `${test}/login` : "https://login.datev.de";
  const zugang = test ? `${test}/zugang${sandbox ? "-sandbox" : ""}` : `https://${sandbox ? "sandbox-api" : "api"}.datev.de`;
  return {
    anmeldung: `${anmeldung}/${sandbox ? "openidsandbox" : "openid"}/authorize`,
    token: `${zugang}/token`,
    person: `${zugang}/userinfo`,
    widerruf: `${zugang}/revoke`,
    mandanten: api("accounting-clients", "v2"),
    belege: api("accounting-documents", "v2"),
    stapel: api("accounting-extf-files", "v3"),
  };
}
