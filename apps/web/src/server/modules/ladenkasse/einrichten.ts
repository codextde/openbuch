import { randomInt } from "node:crypto";
import { sphaerenAktiv } from "@haben/core";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Tx } from "../../db/index.ts";
import { ladenkassen, ladenkasseTse } from "../../db/openbuch/ladenkasse.ts";
import { today } from "../../today.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { schliesseVorWechsel } from "./ablauf/abschluss.ts";
import { firmaProblem } from "./ablauf/kassentag.ts";
import { ladeKasse, offenerTag, sperreKasse } from "./ablauf/lesen.ts";
import { LadenkasseError } from "./fehler.ts";
import { nimmGeraetAb } from "./karte/geraete.ts";
import { pruefeEchtheit } from "./tse/echtheit.ts";
import type { EpsonZugang } from "./tse/epson.ts";
import { type EpsonFund, neueEpsonPins, richteEpsonEin, sucheEpson } from "./tse/epson-einrichten.ts";
import { richteFiskalyEin, zufallszeichen } from "./tse/fiskaly-einrichten.ts";
import { type FiskalyZugang, meldeAn } from "./tse/fiskaly-http.ts";
import { signiereZurPruefung } from "./tse/pruefsignatur.ts";
import type { TseStand } from "./tse/schnittstelle.ts";
import { laufendeUhr, oeffne, type TseRow, verbindungZu, versiegle } from "./tse/verbinden.ts";

/*
 * TSE und Kasse einrichten. Eine TSE gilt erst als fertig, wenn Schlüssel, Seriennummer und Zertifikat zusammenpassen und ihr
 * Aussteller bekannt ist (tse/echtheit.ts); was sie über sich sagt, genügt nicht. Eine Kasse gibt es erst, wenn die TSE für sie
 * eine Signatur geliefert hat, die OpenBuch nachrechnen konnte (tse/pruefsignatur.ts). Beides gilt auch beim Wechsel.
 */

export const fiskalyZugangSchema = z.object({
  apiKey: z.string().trim().min(5, "API-Key fehlt").max(200),
  apiSecret: z.string().trim().min(5, "API-Secret fehlt").max(200),
});

/** Fragt fiskaly, zu welcher Umgebung der Zugang gehört; gespeichert wird noch nichts */
export async function pruefeFiskalyZugang(input: z.input<typeof fiskalyZugangSchema>): Promise<{ umgebung: "test" | "echt" }> {
  const { umgebung } = await meldeAn(fiskalyZugangSchema.parse(input), AbortSignal.timeout(15_000));
  return { umgebung };
}

export const tseAnlegenSchema = fiskalyZugangSchema.extend({
  name: z.string().trim().min(1, "Gib der TSE einen Namen.").max(60),
  /** Umgebung, die der Inhaber beim Prüfen gesehen hat */
  umgebung: z.enum(["test", "echt"]),
});

/** Speichert den Zugang, bevor bei fiskaly etwas entsteht: Nach einem Abbruch geht es mit derselben TSE weiter */
export async function legeFiskalyTseAn(actor: string, input: z.input<typeof tseAnlegenSchema>): Promise<{ id: string }> {
  const { name, umgebung, ...zugang } = tseAnlegenSchema.parse(input);
  const gefunden = await pruefeFiskalyZugang(zugang);
  if (gefunden.umgebung !== umgebung) throw new LadenkasseError("Der Zugang gehört inzwischen zu einer anderen Umgebung. Prüfe ihn noch einmal.");
  const vollstaendig: FiskalyZugang = { ...zugang, adminPin: zufallszeichen(10) };
  const [row] = await withActor(actor, (tx) =>
    tx
      .insert(ladenkasseTse)
      .values({ art: "fiskaly", name, umgebung, angaben: { tssId: crypto.randomUUID() }, ciphertext: versiegle(vollstaendig), createdBy: actor })
      .returning({ id: ladenkasseTse.id }),
  );
  await richteTseEin(actor, row!.id);
  return row!;
}

const pin = z
  .string()
  .trim()
  .regex(/^\d{5}$/, "Die PIN hat fünf Ziffern.");
export const epsonGeraetSchema = z.object({
  host: z
    .string()
    .trim()
    .min(1, "Trag die Adresse des Druckers ein.")
    .max(200)
    .regex(/^[\w.:-]+$/, "Trag nur die Adresse ein, etwa 192.168.1.50."),
  port: z.number().int().min(1).max(65_535).default(8009),
  geraet: z
    .string()
    .trim()
    .regex(/^[\w.-]{1,60}$/, "Der Name besteht nur aus Buchstaben, Ziffern, Punkt und Strich, ab Werk „local_TSE“.")
    .default("local_TSE"),
});
export const epsonAnlegenSchema = epsonGeraetSchema.extend({
  name: z.string().trim().min(1, "Gib der TSE einen Namen.").max(60),
  /** Umgebung, die der Inhaber beim Suchen gesehen und bestätigt hat */
  umgebung: z.enum(["test", "echt"]),
  /** Nur für eine TSE, die ein anderes Programm in Betrieb genommen hat */
  pins: z.object({ adminPin: pin, timeAdminPin: pin }).nullable().default(null),
});

export const sucheEpsonTse = (input: z.input<typeof epsonGeraetSchema>): Promise<EpsonFund> => sucheEpson(epsonGeraetSchema.parse(input));

/** TSE im Drucker. PINs und PUK stehen gespeichert, bevor die TSE sie bekommt */
export async function legeEpsonTseAn(actor: string, input: z.input<typeof epsonAnlegenSchema>): Promise<{ id: string }> {
  const { name, umgebung, pins, ...geraet } = epsonAnlegenSchema.parse(input);
  const fund = await sucheEpson(geraet);
  if (fund.umgebung !== umgebung) throw new LadenkasseError("Im Drucker steckt inzwischen eine andere TSE. Such sie noch einmal.");
  if (fund.inBetrieb && !pins)
    throw new LadenkasseError("Diese TSE hat schon ein anderes Programm in Betrieb genommen. Trag die PINs ein, die du damals notiert hast.");
  if (!fund.inBetrieb && pins) throw new LadenkasseError("Diese TSE ist neu, sie hat noch keine PINs. Lass die Felder leer.");
  // Die Admin-PIN einer fremden TSE wird geprüft und nicht gespeichert
  if (pins) await richteEpsonEin(geraet, pins);
  const zugang: EpsonZugang = pins ? { timeAdminPin: pins.timeAdminPin } : neueEpsonPins();
  const [row] = await withActor(actor, (tx) =>
    tx
      .insert(ladenkasseTse)
      .values({ art: "epson", name, umgebung, angaben: geraet, ciphertext: versiegle(zugang), createdBy: actor })
      .returning({ id: ladenkasseTse.id }),
  );
  await richteTseEin(actor, row!.id);
  return row!;
}

export async function ladeTse(id: string): Promise<TseRow> {
  const [row] = await db.select().from(ladenkasseTse).where(eq(ladenkasseTse.id, id));
  if (!row) throw new LadenkasseError("Diese TSE gibt es nicht.");
  return row;
}

/** Was die TSE über sich sagt, für die Zeile in der Datenbank */
const angabenAus = (stand: TseStand) => ({
  umgebung: stand.umgebung,
  seriennummer: stand.seriennummer,
  schluessel: stand.schluessel,
  algorithmus: stand.algorithmus,
  zeitformat: stand.zeitformat,
  zertifikat: stand.zertifikat,
  zertifikatBis: stand.zertifikatBis,
  bsiId: stand.bsiId,
});

/** Übernimmt eine TSE, die bereit und echt ist; danach stehen Seriennummer, Schlüssel und Zertifikat fest */
export async function nimmTseInBetrieb(actor: string, id: string, stand: TseStand): Promise<void> {
  if (!stand.bereit) throw new LadenkasseError(stand.hinweis || "Die TSE ist noch nicht bereit.");
  pruefeEchtheit(stand);
  const werte = { ...angabenAus(stand), stand: "bereit" as const, inBetriebAm: today(), geprueftAm: new Date(), fehler: "" };
  await withActor(actor, (tx) =>
    tx
      .update(ladenkasseTse)
      .set(werte)
      .where(and(eq(ladenkasseTse.id, id), eq(ladenkasseTse.stand, "angelegt"))),
  );
}

/** Richtet eine begonnene TSE fertig ein, von da an, wo sie steht */
export async function richteTseEin(actor: string, id: string): Promise<void> {
  const row = await ladeTse(id);
  if (row.stand !== "angelegt") return;
  if (!("tssId" in row.angaben)) {
    await richteEpsonEin(row.angaben, oeffne<EpsonZugang>(row));
    await nimmTseInBetrieb(actor, id, await verbindungZu(row).stand());
    return;
  }
  const merke = async (zugang: FiskalyZugang) => {
    await withActor(actor, (tx) =>
      tx
        .update(ladenkasseTse)
        .set({ ciphertext: versiegle(zugang) })
        .where(eq(ladenkasseTse.id, id)),
    );
  };
  await richteFiskalyEin(oeffne<FiskalyZugang>(row), row.angaben.tssId, merke);
  await nimmTseInBetrieb(actor, id, await verbindungZu(await ladeTse(id)).stand());
}

/** PINs und PUK, solange sie noch nicht notiert sind; danach kennt sie nur der Inhaber */
export function geheimzahlen(row: TseRow): { label: string; wert: string }[] | null {
  if (row.stand !== "bereit") return null;
  if (row.art === "epson") {
    const { puk, adminPin, timeAdminPin } = oeffne<EpsonZugang>(row);
    if (!puk || !adminPin) return null;
    return [
      { label: "Admin-PIN", wert: adminPin },
      { label: "PUK", wert: puk },
      { label: "PIN für die Uhr (TimeAdmin)", wert: timeAdminPin },
    ];
  }
  const { puk, adminPin } = oeffne<FiskalyZugang>(row);
  return puk
    ? [
        { label: "Admin-PIN", wert: adminPin },
        { label: "PUK", wert: puk },
      ]
    : null;
}

/** Der Inhaber hat sie notiert: OpenBuch löscht, was es nicht jeden Tag braucht. Bei fiskaly bleibt die PIN, mit ihr kommen weitere Kassen dazu */
export async function pukNotiert(actor: string, id: string): Promise<void> {
  const row = await ladeTse(id);
  const { puk: _, adminPin, ...rest } = oeffne<FiskalyZugang | EpsonZugang>(row);
  const bleibt = row.art === "epson" ? rest : { ...rest, adminPin };
  await withActor(actor, (tx) =>
    tx
      .update(ladenkasseTse)
      .set({ ciphertext: versiegle(bleibt) })
      .where(eq(ladenkasseTse.id, id)),
  );
}

/** Löscht eine TSE, die nie fertig wurde. Beim Anbieter oder im Drucker bleibt sie bestehen */
export async function verwirfTse(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const weg = await tx
      .delete(ladenkasseTse)
      .where(and(eq(ladenkasseTse.id, id), eq(ladenkasseTse.stand, "angelegt")))
      .returning({ id: ladenkasseTse.id });
    if (weg.length === 0) throw new LadenkasseError("Eine eingerichtete TSE lässt sich nicht löschen.");
  });
}

const kassenFelder = {
  name: z.string().trim().min(1, "Gib der Kasse einen Namen.").max(50),
  art: z.enum(["pc", "tablet"]),
  geraet: z.string().trim().max(50).default(""),
  fusszeile: z.string().trim().max(200).default(""),
  kartenanbieter: z.string().trim().max(50).default(""),
  angeschafftAm: z.iso.date().nullable().default(null),
};
/** Für eine TSE im Drucker; bei fiskaly leer */
const adminPin = pin.or(z.literal("")).default("");
export const kasseAnlegenSchema = z.object({ tseId: z.uuid(), adminPin, ...kassenFelder });
export const kasseAendernSchema = z.object({ id: z.uuid(), ...kassenFelder });

/** Seriennummer des Aufzeichnungssystems: vergibt OpenBuch, ohne „/“ und „_“ und höchstens 30 Zeichen (DSFinV-K, Epson) */
const neueSeriennummer = () => `OB-${zufallszeichen(11)}${randomInt(10)}`;

/** Warum diese Firma noch keine Ladenkasse betreiben kann; null, wenn nichts fehlt */
export async function einrichtungsProblem(tx: Tx | typeof db = db): Promise<string | null> {
  const c = await loadCompany(tx);
  if (sphaerenAktiv(c)) return "Mit Sphären (gemeinnützige Körperschaft) bucht die Ladenkasse noch nicht. Jeder Umsatz bräuchte eine Sphäre.";
  return firmaProblem({ name: c.name, strasse: c.strasse, plz: c.plz, ort: c.ort, land: "DEU", steuernummer: c.steuernummer, ustId: c.ustId });
}

async function freierName(tx: Tx, name: string, ohne?: string): Promise<void> {
  const gleich = sql`lower(${ladenkassen.name}) = lower(${name})`;
  const [schon] = await tx
    .select({ id: ladenkassen.id })
    .from(ladenkassen)
    .where(ohne ? and(gleich, ne(ladenkassen.id, ohne)) : gleich);
  if (schon) throw new LadenkasseError(`Eine Kasse „${name}“ gibt es schon.`);
}

/** Meldet die Kasse bei ihrer TSE an, lässt diese einmal signieren und legt die Kasse an. Eine echte Kasse ist von da an in Betrieb */
export async function legeKasseAn(actor: string, input: z.input<typeof kasseAnlegenSchema>, jetzt = new Date()): Promise<{ id: string }> {
  const { tseId, adminPin: pinDerTse, ...felder } = kasseAnlegenSchema.parse(input);
  const tse = await ladeTse(tseId);
  if (tse.stand !== "bereit") throw new LadenkasseError("Diese TSE ist noch nicht eingerichtet.");
  const kasse = { seriennummer: neueSeriennummer(), tseKennung: crypto.randomUUID() };
  await withActor(actor, async (tx) => {
    const problem = await einrichtungsProblem(tx);
    if (problem) throw new LadenkasseError(problem);
    await freierName(tx, felder.name);
  });
  const verbindung = verbindungZu(tse, { adminPin: pinDerTse, uhr: laufendeUhr(jetzt) });
  await verbindung.meldeKasseAn({ id: kasse.tseKennung, seriennummer: kasse.seriennummer });
  await signiereZurPruefung({ actor, tse, verbindung, kasse, anlass: "kasse", uhr: laufendeUhr(jetzt) });
  const heute = today(jetzt);
  const werte = { ...felder, kartenanbieter: felder.kartenanbieter || "Karte", angeschafftAm: felder.angeschafftAm ?? heute };
  return withActor(actor, async (tx) => {
    await freierName(tx, felder.name);
    const [row] = await tx
      .insert(ladenkassen)
      .values({ ...kasse, ...werte, tseId, inBetriebAm: tse.umgebung === "echt" ? heute : null, createdBy: actor })
      .returning({ id: ladenkassen.id });
    return row!;
  });
}

/** Ändert Name, Texte und Angaben zum Gerät. Auf den Belegen stehen sie ab dem nächsten Kassentag */
export async function aendereKasse(actor: string, input: z.input<typeof kasseAendernSchema>): Promise<void> {
  const { id, kartenanbieter, angeschafftAm, ...felder } = kasseAendernSchema.parse(input);
  await withActor(actor, async (tx) => {
    await sperreKasse(tx, id);
    await freierName(tx, felder.name, id);
    await tx
      .update(ladenkassen)
      .set({ ...felder, kartenanbieter: kartenanbieter || "Karte", ...(angeschafftAm ? { angeschafftAm } : {}) })
      .where(eq(ladenkassen.id, id));
  });
}

export const ausserBetriebSchema = z.object({ id: z.uuid(), grund: z.string().trim().min(3, "Schreib kurz dazu, warum.").max(200) });

/** Nimmt die Kasse außer Betrieb. Belege und Abschlüsse bleiben; verkaufen kann sie nicht mehr */
export async function nimmAusserBetrieb(actor: string, input: z.input<typeof ausserBetriebSchema>, jetzt = new Date()): Promise<void> {
  const { id, grund } = ausserBetriebSchema.parse(input);
  await withActor(actor, async (tx) => {
    const kasse = await sperreKasse(tx, id);
    if (kasse.ausserBetriebAm) {
      if (kasse.ausserBetriebGrund === grund) return;
      throw new LadenkasseError(`Die Kasse ${kasse.name} ist schon außer Betrieb, mit dem Grund „${kasse.ausserBetriebGrund}“. Dabei bleibt es.`);
    }
    if (await offenerTag(id, tx)) throw new LadenkasseError("Schließe den Kassentag erst ab.");
    await nimmGeraetAb(tx, id, jetzt);
    const heute = today(jetzt);
    await tx
      .update(ladenkassen)
      .set({ ausserBetriebAm: heute, ausserBetriebGrund: grund, inBetriebAm: kasse.inBetriebAm ?? heute })
      .where(eq(ladenkassen.id, id));
  });
}

export const tseWechselSchema = z.object({ id: z.uuid(), tseId: z.uuid(), adminPin });

/**
 * Hängt die Kasse an eine andere TSE, etwa nach einem Defekt oder vor dem Ablauf des Zertifikats. Erst signiert die neue, dann
 * endet der laufende Kassentag an der alten: So kommt auch los, wessen alte TSE gar nichts mehr annimmt
 */
export async function wechsleTse(actor: string, input: z.input<typeof tseWechselSchema>, jetzt = new Date()): Promise<void> {
  const { id, tseId, adminPin: pinDerTse } = tseWechselSchema.parse(input);
  const { kasse, tse: alt } = await ladeKasse(id);
  const neu = await ladeTse(tseId);
  if (kasse.ausserBetriebAm) throw new LadenkasseError(`Die Kasse ${kasse.name} ist außer Betrieb.`);
  if (neu.id === alt.id) throw new LadenkasseError("An dieser TSE hängt die Kasse schon.");
  if (neu.stand !== "bereit") throw new LadenkasseError("Diese TSE ist noch nicht eingerichtet.");
  if (neu.umgebung !== alt.umgebung) throw new LadenkasseError("Aus einer Testkasse wird keine echte Kasse. Leg mit der echten TSE eine neue an.");
  const tseKennung = crypto.randomUUID();
  const verbindung = verbindungZu(neu, { adminPin: pinDerTse, uhr: laufendeUhr(jetzt) });
  await verbindung.meldeKasseAn({ id: tseKennung, seriennummer: kasse.seriennummer });
  await signiereZurPruefung({
    actor,
    tse: neu,
    verbindung,
    kasse: { tseKennung, seriennummer: kasse.seriennummer },
    anlass: "wechsel",
    uhr: laufendeUhr(jetzt),
  });
  await schliesseVorWechsel({ id: actor, name: "" }, id, jetzt);
  await withActor(actor, async (tx) => {
    await sperreKasse(tx, id);
    await tx.update(ladenkassen).set({ tseId, tseKennung }).where(eq(ladenkassen.id, id));
  });
}

export const alleTse = () => db.select().from(ladenkasseTse).orderBy(asc(ladenkasseTse.createdAt));

export const alleKassen = () =>
  db
    .select({ kasse: ladenkassen, tse: ladenkasseTse })
    .from(ladenkassen)
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, ladenkassen.tseId))
    .orderBy(asc(ladenkassen.createdAt));
