import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { clientIp } from "../client-ip.ts";
import { reportInternalError, userMessage } from "../errors.ts";
import { inZentrale } from "../firmen/kontext.ts";
import { withLogComponent } from "../log-kontext.ts";
import { kontoLinkAnsicht, loeseKontoLinkEin, passwortVergessen, postMoeglich } from "../modules/konto/index.ts";
import { nurLeseHinweis } from "../nur-lesen.ts";

/* Öffentlich, ohne Anmeldung: „Passwort vergessen?“ und die Links aus den E-Mails zum eigenen Zugang */

/** Ob es „Passwort vergessen?“ gibt: nur mit einem E-Mail-Versand und nicht im SSO-Modus; für jede Person dieselbe Antwort */
export const canResetPassword = createServerFn({ method: "GET" }).handler(() => inZentrale(postMoeglich));

/** Die Antwort sagt nie, ob es den Zugang gibt; `ok: false` heißt nur „zu viele Versuche“ */
export const requestPasswordFn = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.string().max(200) }))
  .handler(({ data }) => ({ ok: nurLeseHinweis() === null && inZentrale(() => passwortVergessen(data.email, clientIp(getRequest()))) }));

const token = z.string().min(1).max(200);

export const checkKontoLink = createServerFn({ method: "GET" })
  .validator(token)
  .handler(({ data }) => inZentrale(() => kontoLinkAnsicht(data)));

/** Ohne Middleware übersetzt hier niemand Fehler für den Browser: Der Handler gibt sie als Satz zurück */
export const redeemKontoLink = createServerFn({ method: "POST" })
  .validator(token)
  .handler(({ data }) =>
    withLogComponent("server", async () => {
      const gesperrt = nurLeseHinweis();
      if (gesperrt) return { fehler: gesperrt };
      try {
        return (await inZentrale(() => loeseKontoLinkEin(data))) ?? { fehler: "Der Link gilt nicht mehr." };
      } catch (error) {
        return { fehler: userMessage(error) ?? reportInternalError("Link zum eigenen Zugang", error) };
      }
    }),
  );
