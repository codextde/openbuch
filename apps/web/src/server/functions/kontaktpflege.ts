import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { VERLAUF_GRUPPEN_LISTE } from "../../openbuch/verlauf/arten.ts";
import { authMiddleware } from "../middleware.ts";
import {
  aendereAufgabe,
  aendereKommentar,
  aufgabenKarte,
  aufgabeSchema,
  belegBezugSchema,
  eintragTagsSchema,
  istStelle,
  kommentarAendernSchema,
  kommentarBezugSchema,
  kommentarSchema,
  ladeAufgabe,
  ladeVerlauf,
  legeAufgabeAn,
  listeAufgaben,
  listeKommentare,
  loescheAufgabe,
  loescheKommentar,
  nachfassVorschlaege,
  offeneAufgabenZuBeleg,
  offeneAufgabenZuKontakt,
  schreibeKommentar,
  setzeEintragTags,
  setzeErledigt,
  verwerfeVorschlag,
} from "../modules/kontaktpflege/index.ts";
import { personen } from "../modules/benachrichtigung/index.ts";
import { listContactChoices } from "../modules/stammdaten/index.ts";
import { listTags } from "../modules/tags/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

/** Zeitleiste, Aufgaben und interne Kommentare (docs/kontakte.md); nur für Inhaber, die alle Aufgaben sehen */
const sicht = (user: { id: string }) => ({ userId: user.id, alle: true });

export const holeVerlauf = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      contactId: z.uuid(),
      gruppe: z.enum(VERLAUF_GRUPPEN_LISTE).nullable(),
      tags: z.array(z.uuid()).max(20),
      nach: z.string().max(120).refine(istStelle).nullable(),
    }),
  )
  .handler(({ data: { contactId, ...filter } }) => ladeVerlauf(contactId, filter, today()));

/** Wer Aufgaben bekommen kann, und welche davon man selbst ist */
const zugaenge = async (userId: string) => ({ personen: await personen(), ich: userId });
export type Zugaenge = Awaited<ReturnType<typeof zugaenge>>;

/** Erste Seite der Zeitleiste und was am Kontakt noch zu tun ist */
export const holeKontaktpflege = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data: contactId, context }) => {
    const [verlauf, aufgaben, vorschlaege, tags] = await Promise.all([
      ladeVerlauf(contactId, { gruppe: null, tags: [], nach: null }, today()),
      offeneAufgabenZuKontakt(contactId),
      nachfassVorschlaege(today(), contactId),
      listTags(),
    ]);
    return { verlauf, aufgaben, vorschlaege, tags, ich: context.user.id, heute: today() };
  });

const aufgabenFilterSchema = z.object({
  stand: z.enum(["offen", "erledigt"]),
  zustaendig: z.string().max(200).nullable(),
  tags: z.array(z.string().max(200)).max(20),
  suche: z.string().trim().max(200),
});

export const holeAufgaben = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(aufgabenFilterSchema)
  .handler(async ({ data, context }) => {
    const tags = await listTags();
    const gewaehlt = tags.filter(({ name }) => data.tags.includes(name)).map(({ id }) => id);
    const [aufgaben, vorschlaege, wer] = await Promise.all([
      // Ein Tag, den es nicht mehr gibt, findet nichts, statt den Filter still aufzuheben
      data.tags.length > 0 && gewaehlt.length === 0 ? [] : listeAufgaben(sicht(context.user), { ...data, tags: gewaehlt }),
      data.stand === "offen" ? nachfassVorschlaege(today()) : [],
      zugaenge(context.user.id),
    ]);
    return { aufgaben, vorschlaege, zugaenge: wer, tags, heute: today() };
  });

export const holeAufgabenKarte = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ stand: z.enum(["offen", "erledigt"]) }))
  .handler(async ({ data, context }) => ({ ...(await aufgabenKarte(sicht(context.user), data.stand)), heute: today() }));

/** Auswahl im Formular einer Aufgabe; der Dialog holt sie beim Öffnen */
export const holeAufgabenFormular = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const [wer, tags, kontakte] = await Promise.all([zugaenge(context.user.id), listTags(), listContactChoices("kunde")]);
    // Eine Aufgabe gibt es zu jedem Kontakt; die Auswahl zeigte sonst nur Kunden
    return { ...wer, tags, kontakte: kontakte.map((kontakt) => ({ ...kontakt, isCustomer: true })) };
  });

export const holeAufgabe = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => ladeAufgabe(sicht(context.user), data));

export const speichereAufgabe = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().nullable(), aufgabe: aufgabeSchema }))
  .handler(async ({ data: { id, aufgabe }, context }) => {
    if (id) await aendereAufgabe(sicht(context.user), id, aufgabe);
    return { id: id ?? (await legeAufgabeAn(context.user.id, aufgabe)) };
  });

export const hakeAufgabeAb = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), erledigt: z.boolean() }))
  .handler(async ({ data, context }) => {
    await setzeErledigt(sicht(context.user), data.id, data.erledigt);
    return { ok: true };
  });

export const entferneAufgabe = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await loescheAufgabe(sicht(context.user), data.id);
    return { ok: true };
  });

export const lehneVorschlagAb = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ quoteId: z.uuid() }))
  .handler(async ({ data, context }) => {
    await verwerfeVorschlag(context.user.id, data.quoteId);
    return { ok: true };
  });

export const holeKommentare = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(kommentarBezugSchema)
  .handler(async ({ data, context }) => ({ kommentare: await listeKommentare(data), zugaenge: await zugaenge(context.user.id) }));

/** Kommentare und offene Aufgaben an der Seite eines Belegs */
export const holeBelegpflege = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(belegBezugSchema)
  .handler(async ({ data, context }) => {
    const [kommentare, aufgaben, wer] = await Promise.all([listeKommentare(data), offeneAufgabenZuBeleg(sicht(context.user), data), zugaenge(context.user.id)]);
    return { kommentare, aufgaben, zugaenge: wer, heute: today() };
  });

export const sendeKommentar = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kommentarSchema)
  .handler(async ({ data, context }) => ({ id: await schreibeKommentar(context.user.id, data) }));

export const speichereKommentar = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kommentarAendernSchema)
  .handler(async ({ data, context }) => {
    await aendereKommentar(context.user.id, data);
    return { ok: true };
  });

export const entferneKommentar = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await loescheKommentar(context.user.id, data.id, true);
    return { ok: true };
  });

export const speichereEintragTags = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(eintragTagsSchema)
  .handler(async ({ data, context }) => {
    await setzeEintragTags(context.user.id, data);
    return { ok: true };
  });
