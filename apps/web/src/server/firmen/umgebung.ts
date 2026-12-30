import { type Env, gesamteUmgebung } from "../env.ts";
import { instanceMailEnv } from "../mail-env.ts";
import { belegeVerzeichnis, datenbankAdresse } from "./ablage.ts";
import { aktuelleFirma, gewaehlteFirma, HAUPT_NR, pfadZu, ZENTRALE } from "./kontext.ts";

/**
 * Was der Betreiber für seine eine Firma gesetzt hat und keiner zweiten gehören darf: Ihr Postausgang verschickte sonst
 * Rechnungen unter fremdem Namen, und ihr Belegpostfach landete in fremden Büchern. `umgebung.test.ts` verlangt für jede Variable eine Entscheidung.
 */
export const NUR_HAUPTFIRMA: readonly string[] = [
  ...Object.keys(instanceMailEnv),
  "EBAY_DELETION_URL",
  "EBAY_DELETION_TOKEN",
  "EBAY_DELETION_CONNECTION_ID",
  "EBAY_DELETION_SETUP",
];

const ohneHauptfirma = Object.fromEntries(NUR_HAUPTFIRMA.map((name) => [name, undefined]));

/** Beim Start und in Plugins ist noch keine Firma gewählt: Was für alle gilt, steht bereit, der Rest wirft wie `db` */
function ohneWahl(gesamt: Env): Env {
  const umgebung = { ...gesamt, ...ohneHauptfirma };
  for (const name of ["DATABASE_URL", "DOCUMENTS_DIR"] as const) Object.defineProperty(umgebung, name, { get: () => aktuelleFirma() && gesamt[name] });
  return umgebung;
}

export function umgebungDerFirma(gesamt: Env): Env {
  const firma = gewaehlteFirma();
  if (!firma) return ohneWahl(gesamt);
  const { nr } = firma;
  if (nr === HAUPT_NR) return gesamt;
  return {
    ...gesamt,
    ...ohneHauptfirma,
    DATABASE_URL: datenbankAdresse(gesamt.DATABASE_URL, nr),
    DOCUMENTS_DIR: belegeVerzeichnis(gesamt.DOCUMENTS_DIR, nr),
    ...(gesamt.OPENBUCH_BELEGORDNER ? { OPENBUCH_BELEGORDNER: belegeVerzeichnis(gesamt.OPENBUCH_BELEGORDNER, nr) } : {}),
    // Links in E-Mails und Rückleitungen führen in dieselbe Firma zurück. Die Anmeldung kennt nur die eine Adresse, und die
    // erste Firma behält die ihre: Bei Banken und Plattformen ist sie so eingetragen.
    ...(nr === ZENTRALE.nr ? {} : { BETTER_AUTH_URL: gesamt.BETTER_AUTH_URL.replace(/\/+$/, "") + pfadZu(firma) }),
  };
}

/** Umgebung der gerade gewählten Firma; was der Betreiber gesetzt hat, unabhängig von der Firma, liefert `gesamteUmgebung` */
export const env = (): Env => umgebungDerFirma(gesamteUmgebung());
