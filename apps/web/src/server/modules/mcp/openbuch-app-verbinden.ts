import { APP_RECHTE, type AppRecht } from "../../../openbuch/app/vertrag.ts";
import { appRechte, verbindeGeraet } from "../../app-geraete.ts";
import { freshLogin } from "../../frische-anmeldung.ts";
import type { SessionUser } from "../../rollen.ts";
import { checkAuthorizeRequest, fehlerZurueck, mitCode, type AuthorizeCheck, type AuthorizeParams } from "./oauth.ts";
import { OAuthError } from "./oauth-clients.ts";
import { issueTokens } from "./oauth-refresh.ts";

/*
 * Zustimmung für die OpenBuch-App auf derselben Seite wie für andere Programme (/oauth/autorisieren), mit zwei Unterschieden: Jeder
 * Zugang darf sein eigenes Gerät verbinden, und die Verbindung kann nie mehr als er selbst.
 */

/** Die in `scope` verlangten Rechte, ohne Angabe alle; null bei einem, das die App nicht kennt */
function verlangt(scope: string | undefined): AppRecht[] | null {
  const genannt = (scope ?? "").split(/\s+/).filter(Boolean);
  if (genannt.length === 0) return [...APP_RECHTE];
  const rechte = APP_RECHTE.filter((recht) => genannt.includes(recht));
  return genannt.every((name) => rechte.some((recht) => recht === name)) ? rechte : null;
}

/** Prüft eine Anfrage der App wie jede andere; nur ihre Rechte kennt die allgemeine Prüfung nicht */
export async function pruefeAppAnfrage({ scope, ...params }: AuthorizeParams): Promise<AuthorizeCheck & { app: AppRecht[] }> {
  const check = await checkAuthorizeRequest(params);
  const app = verlangt(scope);
  if (app || check.kind !== "ok") return { ...check, app: app ?? [] };
  return { kind: "zurueck", url: fehlerZurueck(check.redirectUri, check.state, "invalid_scope", "Unbekanntes Recht."), app: [] };
}

/** Wer zustimmt. Aus der App heraus verbindet niemand ein weiteres Gerät: Dafür meldet man sich im Browser an */
export type Zustimmender = Pick<SessionUser, "id" | "role" | "konto" | "rechte" | "schwach" | "signedInAt" | "stark" | "inApp"> & {
  /** Sitzung, aus der sie zustimmt; endet sie vor dem Einlösen, entsteht keine Verbindung */
  sitzung: string;
};

export const darfVerbinden = ({ signedInAt, inApp }: Pick<SessionUser, "signedInAt" | "inApp">, now = Date.now()): boolean =>
  !inApp && freshLogin(signedInAt, now);

/** Entscheidung auf der Zustimmungsseite; zurück kommt die Adresse, mit der der Browser wieder die App öffnet */
export async function entscheideAppAnfrage(
  params: AuthorizeParams,
  geraet: string,
  person: Zustimmender,
  zulassen: boolean,
  now = Date.now(),
): Promise<string> {
  const check = await pruefeAppAnfrage(params);
  if (check.kind === "fehler") throw new OAuthError("invalid_request", check.message);
  if (check.kind === "zurueck") return check.url;
  if (!zulassen) return fehlerZurueck(check.redirectUri, check.state, "access_denied", "Abgelehnt.");
  // Wer einen Link zum Verbinden unterschiebt, bekäme sonst mit einem Klick in einer offenen Sitzung ein Gerät im fremden Konto
  if (!darfVerbinden(person, now)) throw new OAuthError("login_required", "Bitte zum Verbinden erneut im Browser anmelden.", 403);
  const abschluss = async (jetzt: Date) => {
    const tokens = issueTokens(jetzt, appRechte(person, check.app));
    const angaben = { geraet, stark: person.stark === true, sitzung: person.sitzung };
    const id = await verbindeGeraet(person.id, angaben, { ...tokens.columns, scopes: check.app }, jetzt);
    if (!id) throw new OAuthError("invalid_grant", "Die Zustimmung gilt nicht mehr.");
    return { id, response: tokens.response };
  };
  const erteilt = { scopes: [], finalizeSource: null, finalizeUnpaid: false };
  return mitCode(check, { userId: person.id, erteilt, app: true, abschluss }, now);
}
