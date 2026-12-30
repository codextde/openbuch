import { redirect } from "@tanstack/react-router";
import { getAuthState } from "../../server/functions/setup.ts";
import { firmenPfad } from "./pfad.ts";

/** Für die Seiten ohne Firma: angemeldet, und nie unter der Adresse einer Firma, auch nicht nach einem Klick in ihr */
export async function ohneFirmaPruefen(pathname: string): Promise<void> {
  if (firmenPfad()) throw redirect({ href: pathname, reloadDocument: true });
  const { initialized, user, ohneFirma } = await getAuthState();
  if (!initialized) throw redirect({ to: "/setup" });
  if (!user && !ohneFirma) throw redirect({ href: `/login?weiter=${encodeURIComponent(pathname)}` });
}
