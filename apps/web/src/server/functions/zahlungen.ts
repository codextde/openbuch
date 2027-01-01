import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { listSepaTransfers } from "../modules/bank/index.ts";
import { listContactChoices } from "../modules/stammdaten/index.ts";
import {
  alsUeberwiesenVermerken,
  alsVerschiedenMerken,
  ausfuehrungVermerken,
  auswahlSchema,
  belegzahlungSchema,
  belegzahlungSpeichern,
  entsperren,
  erledigteZahlungen,
  erledigtSchema,
  erledigtZuruecknehmen,
  ERZEUGT_LIMIT,
  erzeugteUeberweisungen,
  erzeugtFilterSchema,
  freieUeberweisungSchema,
  freieUeberweisungSpeichern,
  kontaktZahlungsziele,
  listSperren,
  sammelbuchungSetzen,
  sperren,
  sperrenCsvSchema,
  sperrenEinlesen,
  sperreSchema,
  steuerwegeListe,
  steuerwegSchema,
  steuerwegSpeichern,
  ueberweisungsdateiErzeugen,
  umbuchungSchema,
  umbuchungSpeichern,
  vermerkSchema,
  verschiedenSchema,
  vorbereiteteLoeschen,
  vorbereiteteZahlungen,
  vorlageLoeschen,
  offenZuZahlen,
  topfUeberweisungSchema,
  topfUeberweisungVorbereiten,
  vorabFormular,
  vorabSchema,
  vorabSpeichern,
  vorlagenFuer,
  vorlageSchema,
  vorlageSpeichern,
  zahlungGirocode,
  zahlungskontenListe,
  zahlungszielPruefen,
} from "../modules/zahlungen/index.ts";
import { hatRecht } from "../rechte/konto.ts";
import { today } from "../today.ts";

/** Seite „Überweisungen“: was zu überweisen ist, aus allen Quellen */
export const getVorbereitet = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const [zeilen, erledigt, accounts, transfers] = await Promise.all([
      vorbereiteteZahlungen(),
      erledigteZahlungen(),
      zahlungskontenListe(),
      listSepaTransfers(5),
    ]);
    const lohn = hatRecht(context.user, "lohn", "lesen");
    return { zeilen, erledigt, accounts, transfers: transfers.filter((t) => lohn || !t.lohn), today: today() };
  });

export const erzeugeUeberweisungenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(auswahlSchema)
  .handler(({ data, context }) => ueberweisungsdateiErzeugen(context.user.id, data));

export const getErzeugt = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(erzeugtFilterSchema)
  .handler(async ({ data }) => ({ posten: await erzeugteUeberweisungen(data), limit: ERZEUGT_LIMIT, accounts: await zahlungskontenListe(), today: today() }));

export const vermerkeAusfuehrungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(vermerkSchema)
  .handler(async ({ data, context }) => {
    await ausfuehrungVermerken(context.user.id, data);
    return { ok: true };
  });

/** Bezahlt, ohne dass OpenBuch oder das Bankkonto davon weiß: GiroCode vom privaten Konto, Verrechnung durch das Finanzamt */
export const vermerkeUeberwiesenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(erledigtSchema)
  .handler(async ({ data, context }) => {
    await alsUeberwiesenVermerken(context.user.id, data);
    return { ok: true };
  });

/** Zwei Zahlungen sehen gleich aus und sind es nicht */
export const zahlungenVerschiedenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(verschiedenSchema)
  .handler(async ({ data, context }) => {
    await alsVerschiedenMerken(context.user.id, data);
    return { ok: true };
  });

export const nimmUeberwiesenZurueckFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ schluessel: z.string().min(1).max(200) }))
  .handler(async ({ data, context }) => {
    await erledigtZuruecknehmen(context.user.id, data.schluessel);
    return { ok: true };
  });

/** Was das Formular der freien Überweisung zur Auswahl braucht */
export const getZahlungsformular = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const [lieferanten, kunden, vorlagen] = await Promise.all([listContactChoices("lieferant"), listContactChoices("kunde"), vorlagenFuer(context.user.id)]);
    const bekannt = new Set(lieferanten.map((k) => k.id));
    return { kontakte: [...lieferanten, ...kunden.filter((k) => !bekannt.has(k.id))], vorlagen };
  });

export const getKontaktZahlungsziele = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ contactId: z.uuid() }))
  .handler(({ data }) => kontaktZahlungsziele(data.contactId));

export const pruefeZahlungszielFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ iban: z.string().max(60), contactId: z.uuid().nullable(), empfaenger: z.string().max(140) }))
  .handler(({ data }) => zahlungszielPruefen(data));

export const speichereFreieUeberweisungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(freieUeberweisungSchema)
  .handler(async ({ data, context }) => ({ id: await freieUeberweisungSpeichern(context.user.id, data) }));

export const speichereUmbuchungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(umbuchungSchema)
  .handler(async ({ data, context }) => ({ id: await umbuchungSpeichern(context.user.id, data) }));

/** Den Stand eines Topfs als Umbuchung aufs Rücklagekonto vorbereiten */
export const bereiteTopfUeberweisungVorFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(topfUeberweisungSchema)
  .handler(async ({ data, context }) => ({ id: await topfUeberweisungVorbereiten(context.user.id, data) }));

export const speichereBelegzahlungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(belegzahlungSchema)
  .handler(async ({ data, context }) => {
    await belegzahlungSpeichern(context.user.id, data);
    return { ok: true };
  });

/** Einen Beleg überweisen, bevor er gebucht ist: das Formular, aus Kontakt und Auslesung ausgefüllt */
export const getVorabFormular = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.uuid() }))
  .handler(({ data }) => vorabFormular(data.documentId));

/** Offener Rest eines gerade gebuchten Belegs, null, wenn es nichts zu überweisen gibt */
export const getOffenZuZahlen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.uuid() }))
  .handler(({ data }) => offenZuZahlen(data.documentId));

export const speichereVorabFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(vorabSchema)
  .handler(async ({ data, context }) => {
    await vorabSpeichern(context.user.id, data);
    return { ok: true };
  });

export const loescheVorbereiteteFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ ids: z.array(z.uuid()).min(1).max(500) }))
  .handler(async ({ data, context }) => {
    await vorbereiteteLoeschen(context.user.id, data.ids);
    return { ok: true };
  });

export const getVorlagen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => ({ vorlagen: await vorlagenFuer(context.user.id), today: today() }));

export const speichereVorlageFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(vorlageSchema)
  .handler(async ({ data, context }) => {
    await vorlageSpeichern(context.user.id, data);
    return { ok: true };
  });

export const loescheVorlageFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await vorlageLoeschen(context.user.id, data.id);
    return { ok: true };
  });

export const getGirocode = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ key: z.string().min(1).max(200) }))
  .handler(({ data }) => zahlungGirocode(data.key));

/** Einstellungen zum Bezahlen: Zahlungsweg je Steuer, Sammelbuchung je Konto und Sperrliste */
export const getZahlungseinstellungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({ steuern: await steuerwegeListe(), konten: await zahlungskontenListe(), sperren: await listSperren() }));

export const speichereSteuerwegFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(steuerwegSchema)
  .handler(async ({ data, context }) => {
    await steuerwegSpeichern(context.user.id, data);
    return { ok: true };
  });

export const setzeSammelbuchungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), sammelbuchung: z.boolean() }))
  .handler(async ({ data, context }) => {
    await sammelbuchungSetzen(context.user.id, data);
    return { ok: true };
  });

export const sperreIbanFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(sperreSchema)
  .handler(async ({ data, context }) => {
    await sperren(context.user.id, data);
    return { ok: true };
  });

export const entsperreIbanFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await entsperren(context.user.id, data.id);
    return { ok: true };
  });

export const leseSperrenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(sperrenCsvSchema)
  .handler(({ data, context }) => sperrenEinlesen(context.user.id, data.text));
