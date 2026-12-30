import { getRequestHeaders } from "@tanstack/react-start/server";
import { auth } from "./auth.ts";

/** Kennung der Sitzung, aus der die Anfrage kommt; leer ohne eine */
export async function sitzungsId(): Promise<string> {
  const current = await auth().api.getSession({ headers: getRequestHeaders(), query: { disableCookieCache: true, disableRefresh: true } });
  return current?.session.id ?? "";
}
