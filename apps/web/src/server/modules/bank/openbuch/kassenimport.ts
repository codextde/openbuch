import { type Cents, kleinunternehmerImMonat, type Tageseinnahme, tageseinnahmeFehler } from "@haben/core";
import { type Kassenabschluss, KassendateiError, type Kassengeraet, leseKassendatei } from "@haben/import";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { kassenNamen, tageseinnahmen } from "../../../db/openbuch/kasse.ts";
import { UserError } from "../../../errors.ts";
import { CashError } from "../cash.ts";
import { bucheTageseinnahme } from "../tageseinnahme.ts";
import { tageseinnahmeGilt, tagMitNummer } from "../tageseinnahme-lesen.ts";

/*
 * Kassenabschlüsse einer Registrierkasse einlesen (DSFinV-K oder CSV): erst zeigen, was die Datei enthält, dann die gewählten
 * Tage nacheinander wie von Hand eingetragene Tageseinnahmen buchen. Beide Schritte lesen dieselbe Datei neu; dem Browser
 * glaubt der Server nur die Auswahl und die Namen.
 */

const name = z.string().trim().max(60);

export const kassenimportSchema = z.object({
  /** Name im Kassenbuch je Kasse und je Zahlart der Datei */
  kassen: z.record(z.string().max(200), name),
  anbieter: z.record(z.string().max(200), name.min(1, "Nenne zu jeder Zahlart den Anbieter.")),
  /** Kennungen der Tage aus der Vorschau */
  tage: z.array(z.string().max(300)).min(1, "Wähle mindestens einen Tag.").max(1000),
});
export type Kassenimport = z.input<typeof kassenimportSchema>;

export interface ImportTag {
  id: string;
  datum: string;
  zNummer: number | null;
  kasse: string;
  umsatz: Cents;
  karten: Cents;
  bar: Cents;
  /** Warum der Tag nicht geht; leer = lässt sich buchen */
  probleme: string[];
  hinweise: string[];
  /** Die Z-Nummer steht schon im Kassenbuch */
  schonDa: boolean;
}

export interface Importvorschau {
  tage: ImportTag[];
  kassen: { id: string; name: string }[];
  zahlarten: { name: string; anbieter: string }[];
  geraete: Kassengeraet[];
}

type KleinStand = Parameters<typeof kleinunternehmerImMonat>[0];

const kennung = (a: Kassenabschluss) => `${a.kasse}|${a.datum}|${a.zNummer ?? ""}`;
const summe = (werte: { betrag: Cents }[]) => werte.reduce((s, w) => s + w.betrag, 0);

function lies(bytes: Uint8Array, klein: KleinStand) {
  try {
    return leseKassendatei(bytes, (tag) => /^\d{4}-\d{2}-\d{2}$/.test(tag) && kleinunternehmerImMonat(klein, tag));
  } catch (error) {
    if (error instanceof KassendateiError) throw new UserError(error.message);
    throw error;
  }
}

async function gemerkteNamen() {
  const zeilen = await db.select().from(kassenNamen);
  const von = (art: "kasse" | "zahlart") => new Map(zeilen.filter((r) => r.art === art).map((r) => [r.schluessel, r.name]));
  return { kasse: von("kasse"), zahlart: von("zahlart") };
}

const einnahme = (a: Kassenabschluss, kasse: string, anbieter: (zahlart: string) => string): Tageseinnahme => {
  const karten = new Map<string, Cents>();
  for (const k of a.karten) karten.set(anbieter(k.zahlart), (karten.get(anbieter(k.zahlart)) ?? 0) + k.betrag);
  return {
    datum: a.datum,
    zNummer: a.zNummer,
    kasse,
    umsaetze: a.umsaetze,
    karten: [...karten].map(([wer, betrag]) => ({ anbieter: wer, betrag })),
    trinkgeld: a.trinkgeld,
    trinkgeldAusgezahlt: a.trinkgeldAusgezahlt,
    privatentnahme: a.privatentnahme,
    zurBank: 0,
  };
};

/** `bekannteAnbieter`: Kartenanbieter aus dem Kassenbuch; steht dort genau einer, ist er der Vorschlag */
export async function zeigeKassenimport(bytes: Uint8Array, klein: KleinStand, today: string, bekannteAnbieter: readonly string[]): Promise<Importvorschau> {
  const datei = lies(bytes, klein);
  const namen = await gemerkteNamen();
  const ids = [...new Set(datei.abschluesse.map((a) => a.kasse))];
  // Bei einer einzigen Kasse bleibt der Name leer wie im Formular; mehrere brauchen einen, sonst stoßen ihre Z-Nummern zusammen
  const nameDer = (id: string) => namen.kasse.get(id) ?? (ids.length === 1 ? "" : id.slice(0, 60));
  const tage = await Promise.all(
    datei.abschluesse.map(async (a): Promise<ImportTag> => {
      const t = einnahme(a, nameDer(a.kasse), (zahlart) => zahlart);
      const fehler = a.probleme.length > 0 ? null : a.datum > today ? "Der Tag liegt in der Zukunft." : tageseinnahmeFehler(t);
      const schon = a.zNummer === null ? undefined : await tagMitNummer(db, t.kasse, a.zNummer);
      const umsatz = summe(a.umsaetze);
      const karten = summe(a.karten);
      return {
        id: kennung(a),
        datum: a.datum,
        zNummer: a.zNummer,
        kasse: a.kasse,
        umsatz,
        karten,
        bar: umsatz + a.trinkgeld - karten - (a.trinkgeldAusgezahlt ? a.trinkgeld : 0),
        probleme: fehler ? [fehler] : a.probleme,
        hinweise: a.hinweise,
        schonDa: schon !== undefined,
      };
    }),
  );
  const zahlarten = [...new Set(datei.abschluesse.flatMap((a) => a.karten.map((k) => k.zahlart)))].sort((a, b) => a.localeCompare(b));
  const vorschlag = bekannteAnbieter.length === 1 ? bekannteAnbieter[0]! : null;
  return {
    tage,
    kassen: ids.map((id) => ({ id, name: nameDer(id) })),
    zahlarten: zahlarten.map((zahlart) => ({ name: zahlart, anbieter: namen.zahlart.get(zahlart) ?? vorschlag ?? zahlart.slice(0, 60) })),
    geraete: datei.geraete,
  };
}

async function merke(actor: string, art: "kasse" | "zahlart", namen: Record<string, string>): Promise<void> {
  const zeilen = Object.entries(namen).map(([schluessel, wert]) => ({ art, schluessel, name: wert }));
  if (zeilen.length === 0) return;
  await withActor(actor, (tx) =>
    tx
      .insert(kassenNamen)
      .values(zeilen)
      .onConflictDoUpdate({
        target: [kassenNamen.art, kassenNamen.schluessel],
        set: { name: sql`excluded.name`, updatedAt: sql`now()` },
        setWhere: sql`${kassenNamen.name} <> excluded.name`,
      }),
  );
}

/**
 * Bucht die gewählten Tage der Reihe nach, jeden für sich. Scheitert einer, bleibt gebucht, was davor steht: Der nächste Lauf
 * erkennt es an der Z-Nummer. Ohne Z-Nummer lässt sich ein Tag nicht wiedererkennen; dann gilt er nur, wenn der Tag noch leer ist.
 */
export async function bucheKassenimport(actor: string, bytes: Uint8Array, input: Kassenimport, klein: KleinStand, today: string) {
  const wahl = kassenimportSchema.parse(input);
  const datei = lies(bytes, klein);
  const gewaehlt = new Set(wahl.tage);
  await merke(actor, "kasse", wahl.kassen);
  await merke(actor, "zahlart", wahl.anbieter);
  const gebucht: string[] = [];
  for (const a of datei.abschluesse) {
    if (!gewaehlt.has(kennung(a))) continue;
    const wo = `${a.datum.split("-").reverse().join(".")}${a.zNummer === null ? "" : ` · Z ${a.zNummer}`}`;
    if (a.probleme.length > 0) return { gebucht: gebucht.length, fehler: `${wo}: ${a.probleme[0]}` };
    const tag = einnahme(a, wahl.kassen[a.kasse] ?? "", (zahlart) => wahl.anbieter[zahlart] ?? zahlart.slice(0, 60));
    if (a.zNummer === null && (await tagOhneNummerDa(tag)))
      return { gebucht: gebucht.length, fehler: `${wo}: Für diesen Tag steht schon eine Tageseinnahme im Kassenbuch.` };
    try {
      await bucheTageseinnahme(actor, { ...tag, umsaetze: [...tag.umsaetze], karten: [...tag.karten] }, today);
      gebucht.push(kennung(a));
    } catch (error) {
      if (error instanceof CashError || error instanceof UserError) return { gebucht: gebucht.length, fehler: `${wo}: ${error.message}` };
      throw error;
    }
  }
  return { gebucht: gebucht.length, fehler: null };
}

async function tagOhneNummerDa({ datum, kasse }: Tageseinnahme): Promise<boolean> {
  const [row] = await db
    .select({ id: tageseinnahmen.id })
    .from(tageseinnahmen)
    .where(and(eq(tageseinnahmen.date, datum), sql`lower(${tageseinnahmen.kasse}) = lower(${kasse})`, tageseinnahmeGilt))
    .limit(1);
  return row !== undefined;
}
