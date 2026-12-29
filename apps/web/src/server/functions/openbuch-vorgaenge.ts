import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { LIEFERSCHEINE_JE_RECHNUNG } from "../../lib/lieferscheine-abrechnen.ts";
import { verkaufMiddleware } from "../middleware.ts";
import { listServiceEntries } from "../modules/leistungen/index.ts";
import { offeneAngebote, offeneBestaetigungen, offeneLieferscheine } from "../modules/rechnungen/index.ts";
import { kontaktangaben } from "../modules/stammdaten/index.ts";
import { today } from "../today.ts";

/** Noch nicht berechnete Vorgänge eines Kunden für die neue Rechnung; „vertrieb“ rechnet nur Angebote ab (#607) */
export const getOffeneVorgaenge = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(z.uuid())
  .handler(async ({ data: contactId, context }) => {
    // Die Laufkundschaft teilen sich viele Kunden, ihre Belege gehören nicht zusammen
    if ((await kontaktangaben(contactId)).systemkontakt) return null;
    const alles = context.user.role === "inhaber";
    const [angebote, bestaetigungen, lieferscheine, leistungen] = await Promise.all([
      offeneAngebote(contactId, today()),
      alles ? offeneBestaetigungen(contactId) : [],
      alles ? offeneLieferscheine(contactId) : [],
      alles ? listServiceEntries({ contactId, status: "offen" }) : [],
    ]);
    return {
      angebote,
      bestaetigungen,
      lieferscheine: lieferscheine.slice(0, LIEFERSCHEINE_JE_RECHNUNG).map(({ id, number }) => ({ id, number })),
      leistungen: { ids: leistungen.map((e) => e.id), minuten: leistungen.reduce((summe, e) => summe + (e.billableMinutes ?? e.minutes), 0) },
    };
  });
