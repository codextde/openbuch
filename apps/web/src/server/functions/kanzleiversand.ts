import { createServerFn } from "@tanstack/react-start";
import { requireFreshLogin } from "../frische-anmeldung.ts";
import { authMiddleware } from "../middleware.ts";
import {
  entscheideSendung,
  kanzleiversandGeaendert,
  kanzleiversandSchema,
  kanzleiversandStand,
  sendeAnKanzlei,
  sendungEntscheidungSchema,
  speichereKanzleiversand,
} from "../modules/kanzleiversand/index.ts";

/* Belege per E-Mail an die Kanzlei: Einstellungen › Meine Steuerberatung */

export const getKanzleiversand = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => kanzleiversandStand());

export const saveKanzleiversandFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kanzleiversandSchema)
  .handler(async ({ data, context }) => {
    if (await kanzleiversandGeaendert(data)) requireFreshLogin(context.user.signedInAt, "Wohin OpenBuch deine Belege sendet, änderst du");
    await speichereKanzleiversand(context.user.id, data);
  });

export const sendeAnKanzleiFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(({ context }) => sendeAnKanzlei(context.user.id, true));

export const entscheideSendungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(sendungEntscheidungSchema)
  .handler(({ data, context }) => entscheideSendung(context.user.id, data));
