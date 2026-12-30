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
  mitleser,
  nachfassVorschlaege,
  offeneAufgabenZuBeleg,
  offeneAufgabenZuKontakt,
  schreibeKommentar,
  setzeEintragTags,
  setzeErledigt,
  siehtKontakte,
  verwerfeVorschlag,
} from "../modules/kontaktpflege/index.ts";
import { type Zugang, personen } from "../modules/benachrichtigung/index.ts";
import { listContactChoices } from "../modules/stammdaten/index.ts";
import { listTags } from "../modules/tags/index.ts";
import { type Betrachter, betrachter } from "../rechte/betrachter.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

/*
 * Zeitleiste, Aufgaben und interne Kommentare (docs/kontakte-verlauf.md, docs/aufgaben.md). Aufgaben und Kommentare haben
 * keinen eigenen Bereich: funktionen.json lässt jeden mit einem Recht hinein, das Modul zeigt nur, was zu seinen Rechten passt.
 */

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
  .handler(({ data: { contactId, ...filter }, context }) => ladeVerlauf(betrachter(context.user), contactId, filter, today()));

export interface Zugaenge {
  personen: Zugang[];
  ich: string;
}

const nurNamen = (personen: readonly Zugang[]): Zugang[] => personen.map(({ id, name }) => ({ id, name }));

/** Wer Aufgaben bekommen kann: Zugänge, die nur lesen, könnten sie nicht abhaken */
const zugaenge = async ({ id: ich, intern }: Betrachter): Promise<Zugaenge> => ({
  personen: intern ? nurNamen((await personen()).filter(({ schreibt }) => schreibt)) : [],
  ich,
});

const kommentareZu = async (wer: Betrachter, bezug: Parameters<typeof mitleser>[0]) => ({
  kommentare: await listeKommentare(wer, bezug),
  zugaenge: { personen: nurNamen(await mitleser(bezug)), ich: wer.id },
});

/** Vorschläge zum Nachfassen bekommt, wer Angebote bearbeitet */
const vorschlaegeFuer = (wer: Betrachter, contactId?: string) => (wer.intern && wer.bearbeitet("verkauf") ? nachfassVorschlaege(today(), contactId) : []);

/** Erste Seite der Zeitleiste und was am Kontakt noch zu tun ist */
export const holeKontaktpflege = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data: contactId, context }) => {
    const wer = betrachter(context.user);
    const [verlauf, aufgaben, vorschlaege, tags] = await Promise.all([
      ladeVerlauf(wer, contactId, { gruppe: null, tags: [], nach: null }, today()),
      offeneAufgabenZuKontakt(wer, contactId),
      vorschlaegeFuer(wer, contactId),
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
    const ich = betrachter(context.user);
    const tags = await listTags();
    const gewaehlt = tags.filter(({ name }) => data.tags.includes(name)).map(({ id }) => id);
    const [aufgaben, vorschlaege, wer] = await Promise.all([
      // Ein Tag, den es nicht mehr gibt, findet nichts, statt den Filter still aufzuheben
      data.tags.length > 0 && gewaehlt.length === 0 ? [] : listeAufgaben(ich, { ...data, tags: gewaehlt }),
      data.stand === "offen" ? vorschlaegeFuer(ich) : [],
      zugaenge(ich),
    ]);
    return { aufgaben, vorschlaege, zugaenge: wer, tags, heute: today() };
  });

export const holeAufgabenKarte = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ stand: z.enum(["offen", "erledigt"]) }))
  .handler(async ({ data, context }) => ({ ...(await aufgabenKarte(betrachter(context.user), data.stand)), heute: today() }));

/** Auswahl im Formular einer Aufgabe; der Dialog holt sie beim Öffnen */
export const holeAufgabenFormular = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const ich = betrachter(context.user);
    const [wer, tags, kontakte] = await Promise.all([zugaenge(ich), listTags(), siehtKontakte(ich) ? listContactChoices("kunde") : []]);
    // Eine Aufgabe gibt es zu jedem Kontakt; die Auswahl zeigte sonst nur Kunden
    return { ...wer, tags, kontakte: kontakte.map((kontakt) => ({ ...kontakt, isCustomer: true })) };
  });

export const holeAufgabe = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => ladeAufgabe(betrachter(context.user), data));

export const speichereAufgabe = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ vorher: z.object({ id: z.uuid(), stand: z.date() }).nullable(), aufgabe: aufgabeSchema }))
  .handler(async ({ data: { vorher, aufgabe }, context }) => {
    if (!vorher) return { id: await legeAufgabeAn(betrachter(context.user), aufgabe) };
    await aendereAufgabe(betrachter(context.user), vorher.id, aufgabe, vorher.stand);
    return { id: vorher.id };
  });

export const hakeAufgabeAb = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), erledigt: z.boolean() }))
  .handler(async ({ data, context }) => {
    await setzeErledigt(betrachter(context.user), data.id, data.erledigt);
    return { ok: true };
  });

export const entferneAufgabe = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await loescheAufgabe(betrachter(context.user), data.id);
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
  .handler(({ data, context }) => kommentareZu(betrachter(context.user), data));

/** Kommentare und offene Aufgaben an der Seite eines Belegs */
export const holeBelegpflege = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(belegBezugSchema)
  .handler(async ({ data, context }) => {
    const wer = betrachter(context.user);
    const [kommentare, aufgaben] = await Promise.all([kommentareZu(wer, data), offeneAufgabenZuBeleg(wer, data)]);
    return { ...kommentare, aufgaben, heute: today() };
  });

export const sendeKommentar = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kommentarSchema)
  .handler(async ({ data, context }) => ({ id: await schreibeKommentar(betrachter(context.user), data) }));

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
    await loescheKommentar(betrachter(context.user), data.id);
    return { ok: true };
  });

export const speichereEintragTags = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(eintragTagsSchema)
  .handler(async ({ data, context }) => {
    await setzeEintragTags(betrachter(context.user), data);
    return { ok: true };
  });
