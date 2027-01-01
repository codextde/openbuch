import { compactIban, skontoAusText } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ibansImText } from "../../openbuch/belege/wortwert.ts";
import { authMiddleware } from "../middleware.ts";
import {
  belegzahlungSchema,
  listAccounts,
  bucheBarzahlungUm,
  hebeBarzahlungUmbuchungAuf,
  setzeAbbuchung,
  setzeZahlungsangaben,
  storniereBelegzahlung,
  zahlungsangabenSchema,
  zahlungshinweise,
} from "../modules/bank/index.ts";
import { belegText } from "../modules/belege/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { mitVoranmeldungFrage } from "../modules/umsatzsteuer/index.ts";
import { belegzahlungErfassen } from "../modules/zahlungen/index.ts";
import { today } from "../today.ts";
import { detailId, voranmeldungenSchema } from "./schemas.ts";

export const setzeZahlungsangabenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(zahlungsangabenSchema)
  .handler(async ({ data, context }) => {
    await setzeZahlungsangaben(context.user.id, data);
    return { ok: true };
  });

/** „Wird abgebucht“ in der Auswahl „Bezahlung“ */
export const setzeAbbuchungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.uuid(), abbuchung: z.boolean() }))
  .handler(async ({ data, context }) => {
    await setzeAbbuchung(context.user.id, data.documentId, data.abbuchung);
    return { ok: true };
  });

/** Skonto aus dem Text des Belegs, als Vorschlag im Formular; null ohne lesbaren Text oder bei mehreren Stufen */
export const getSkontoVorschlag = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => skontoAusText(await belegText(data)));

/** IBAN im Text des Belegs, ohne die eigenen: Bei einer Abbuchung nennt die Rechnung oft das Konto, von dem sie abgeht */
export const getIbanVorschlaege = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const eigene = new Set([...(await listAccounts()).map((konto) => konto.iban), (await loadCompany()).iban].map((iban) => compactIban(iban ?? "")));
    return ibansImText(await belegText(data)).filter((iban) => !eigene.has(iban));
  });

export const erfasseBelegzahlungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(belegzahlungSchema.and(voranmeldungenSchema))
  .handler(({ data, context }) => mitVoranmeldungFrage(data.voranmeldungen, () => belegzahlungErfassen(context.user.id, data, today())));

export const storniereBelegzahlungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    await storniereBelegzahlung(context.user.id, data, today());
    return { ok: true };
  });

/** Barzahlung über 10.000 €: Aufwand am Beleg als nicht abziehbar umbuchen oder das aufheben */
export const bucheBarzahlungUmFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.uuid(), aufheben: z.boolean(), privatBar: z.boolean() }))
  .handler(async ({ data: { documentId, aufheben, privatBar }, context }) => {
    await (aufheben ? hebeBarzahlungUmbuchungAuf(context.user.id, documentId, today()) : bucheBarzahlungUm(context.user.id, documentId, today(), privatBar));
    return { ok: true };
  });

/** Ausbleibende Abbuchungen für die Übersicht */
export const getZahlungshinweise = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => zahlungshinweise(today()));
