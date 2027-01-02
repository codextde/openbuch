import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFreshLogin } from "../frische-anmeldung.ts";
import { authMiddleware, readMiddleware } from "../middleware.ts";
import {
  datevClientSchema,
  datevMonat,
  datevMonate,
  datevSteuerSchema,
  datevUmgebungen,
  datevUngeklaert,
  datevVerbindungStand,
  datevVorschau,
  entscheideUebertragung,
  entscheidungSchema,
  monatSchema,
  pruefeVerbindung,
  runDueDatev,
  speichereDatevSteuer,
  starteDatev,
  starteUebertragung,
  trenneDatev,
  uebertragungSchema,
  umgebungSchema,
  vergissDatevClient,
  vermerkeUebergeben,
  vermerkSchema,
} from "../modules/kanzleiversand/index.ts";

/* Direkte Verbindung zu DATEV: Einstellungen › DATEV und Exporte › DATEV */

const umgebung = z.object({ umgebung: umgebungSchema });

/** Läuft nach der Antwort weiter; bricht der Server ab, nimmt der Minutenlauf die Übertragung wieder auf */
const gleichSenden = () => void runDueDatev().catch((error: unknown) => console.error("Übertragung an DATEV", error));

export const getDatevVerbindung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(umgebung)
  .handler(({ data }) => datevVerbindungStand(data.umgebung));

export const connectDatev = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(datevClientSchema)
  .handler(({ data, context }) => {
    requireFreshLogin(context.user.signedInAt, "Die Verbindung zu DATEV richtest du");
    return starteDatev(context.user.id, data);
  });

export const disconnectDatev = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(umgebung)
  .handler(({ data, context }) => trenneDatev(context.user.id, data.umgebung));

export const removeDatevClient = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(umgebung)
  .handler(({ data, context }) => vergissDatevClient(context.user.id, data.umgebung));

export const saveDatevSteuer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(datevSteuerSchema)
  .handler(({ data, context }) => speichereDatevSteuer(context.user.id, data));

export const checkDatev = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(umgebung)
  .handler(async ({ data }) => {
    await pruefeVerbindung(data.umgebung);
  });

export const getDatevUmgebungen = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .handler(() => datevUmgebungen());

/** Ungeklärtes bei einem früheren Mandanten, auch wenn OpenBuch gerade mit keinem verbunden ist */
export const getDatevUngeklaert = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .handler(() => datevUngeklaert());

export const getDatevMonate = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(monatSchema.pick({ umgebung: true, jahr: true }))
  .handler(({ data }) => datevMonate(data.umgebung, data.jahr));

export const getDatevMonat = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(monatSchema)
  .handler(({ data }) => datevMonat(data));

/** POST, weil die Prüfung DATEV fragt und ihr Ergebnis merkt */
export const previewDatev = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(monatSchema)
  .handler(({ data }) => datevVorschau(data));

export const sendDatev = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(uebertragungSchema)
  .handler(async ({ data, context }) => {
    const ergebnis = await starteUebertragung({ id: context.user.id, role: context.user.role, festhalten: true }, data);
    if (ergebnis.id) gleichSenden();
    return ergebnis;
  });

export const markDatev = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(vermerkSchema)
  .handler(({ data, context }) => vermerkeUebergeben(context.user.id, data));

export const decideDatev = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(entscheidungSchema)
  .handler(async ({ data, context }) => {
    await entscheideUebertragung(context.user.id, data);
    if (data.was === "nachsehen") gleichSenden();
  });
