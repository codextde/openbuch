import {
  type Cents,
  type GebuchterTag,
  isPersonengesellschaft,
  kassentagStand,
  kleinunternehmerImMonat,
  sphaerenAktiv,
  type Tageseinnahme,
  tageseinnahmeFehler,
} from "@haben/core";
import { type Kassenabschluss, KassendateiError, type Kassengeraet, leseKassendatei } from "@haben/import";
import { and, between, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { kassenNamen, tageseinnahmen, tageseinnahmeZeilen } from "../../../db/openbuch/kasse.ts";
import { UserError } from "../../../errors.ts";
import { datumGesperrt, openBooks, periodReported } from "../../buchhaltung/index.ts";
import { lockCash } from "../cash-lock.ts";
import { bucheTageseinnahmeIn, tageseinnahmeSchema } from "../tageseinnahme.ts";
import { tageseinnahmeGilt } from "../tageseinnahme-lesen.ts";

/*
 * Kassenabschlüsse einer Registrierkasse einlesen (DSFinV-K oder CSV): erst zeigen, was die Datei enthält, dann die gewählten
 * Tage wie von Hand eingetragene Tageseinnahmen buchen, alle oder keinen. Beide Schritte lesen dieselbe Datei neu und prüfen
 * dasselbe; dem Browser glaubt der Server nur die Auswahl und die Namen.
 */

const name = z.string().trim().max(60);

export const kassenimportSchema = z.object({
  /** Name im Kassenbuch je Kasse und je Zahlart der Datei */
  kassen: z.record(z.string().max(200), name),
  anbieter: z.record(z.string().max(200), name.min(1, "Nenne zu jeder Zahlart den Anbieter.")),
  /** Kennungen der Tage aus der Vorschau */
  tage: z.array(z.string().max(300)).min(1, "Wähle mindestens einen Tag.").max(1000, "Buche höchstens 1000 Tage auf einmal."),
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
  /** Was zu diesem Tag oder dieser Z-Nummer im Kassenbuch steht; ob es derselbe Abschluss ist, sagt kassentagStand */
  gebuchte: GebuchterTag[];
  /** Voranmeldung oder Jahreserklärung für diesen Tag sind schon abgegeben */
  gemeldet: boolean;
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

/** Geltende Tageseinnahmen und einzelne Bareinnahmen zu den Tagen und Z-Nummern der Datei */
async function gebuchteTage(tx: Tx, abschluesse: readonly Kassenabschluss[]): Promise<GebuchterTag[]> {
  const tage = abschluesse
    .map((a) => a.datum)
    .filter((tag) => tag !== "")
    .sort();
  if (tage.length === 0) return [];
  const [von, bis] = [tage[0]!, tage.at(-1)!];
  const nummern = abschluesse.flatMap((a) => (a.zNummer === null ? [] : [a.zNummer]));
  const [t, zeile, kasse] = [tageseinnahmen, tageseinnahmeZeilen, schema.cashEntries];
  const eingetragen = await tx
    .select({
      datum: t.date,
      zNummer: t.zNummer,
      kasse: t.kasse,
      kassenId: t.kassenId,
      umsatz: sql<Cents>`(select coalesce(sum(c.amount), 0) from openbuch_tageseinnahme_zeilen z join cash_entries c on c.id = z.cash_entry_id
        where z.tageseinnahme_id = ${t}.id and c.kind = 'einnahme')`.mapWith(Number),
    })
    .from(t)
    .where(and(tageseinnahmeGilt, or(between(t.date, von, bis), inArray(t.zNummer, nummern))));
  const einzeln = await tx
    .select({ datum: kasse.date, umsatz: kasse.amount })
    .from(kasse)
    .leftJoin(zeile, eq(zeile.cashEntryId, kasse.id))
    .where(
      and(
        between(kasse.date, von, bis),
        eq(kasse.kind, "einnahme"),
        isNull(zeile.cashEntryId),
        isNull(kasse.reversesId),
        sql`not exists (select 1 from cash_entries r where r.reverses_id = ${kasse}.id)`,
      ),
    );
  return [...eingetragen, ...einzeln.map((e) => ({ ...e, zNummer: null, kasse: null, kassenId: null }))];
}

interface GeprueftTag {
  abschluss: Kassenabschluss;
  probleme: string[];
  gebuchte: GebuchterTag[];
  gemeldet: boolean;
}

/** Was sich an einem Tag nicht buchen lässt oder eine Entscheidung braucht, vor dem Buchen und in der Vorschau gleich */
async function pruefeTage(tx: Tx, abschluesse: readonly Kassenabschluss[], today: string, anbieter: (zahlart: string) => string): Promise<GeprueftTag[]> {
  const books = await openBooks(tx);
  const gebuchte = await gebuchteTage(tx, abschluesse);
  const tage = [...new Set(abschluesse.map((a) => a.datum))].filter((tag) => tag !== "");
  const gesperrt = new Map<string, string | null>();
  for (const tag of tage) gesperrt.set(tag, await datumGesperrt(tx, books, tag));
  const gemeldet = new Map<string, boolean>();
  for (const monat of new Set(tage.map((tag) => tag.slice(0, 7)))) gemeldet.set(monat, await periodReported(tx, `${monat}-01`));
  const grund = (a: Kassenabschluss): string | null => {
    if (a.datum > today) return "Der Tag liegt in der Zukunft.";
    const sperre = gesperrt.get(a.datum);
    if (sperre) return sperre;
    if (a.privatentnahme > 0 && isPersonengesellschaft(books.rechtsform)) return "Die Entnahme braucht einen Gesellschafter; trag den Tag von Hand ein.";
    if (a.umsaetze.length > 0 && sphaerenAktiv(books)) return "Die Einnahme braucht eine Kostenstelle mit Sphäre; trag den Tag von Hand ein.";
    const t = einnahme(a, "", anbieter);
    return tageseinnahmeFehler(t) ?? tageseinnahmeSchema.safeParse(t).error?.issues[0]?.message ?? null;
  };
  return abschluesse.map((abschluss) => {
    const fehler = abschluss.probleme.length > 0 ? null : grund(abschluss);
    return {
      abschluss,
      probleme: fehler ? [fehler] : abschluss.probleme,
      gebuchte: gebuchte.filter((g) => g.datum === abschluss.datum || (g.zNummer !== null && g.zNummer === abschluss.zNummer)),
      gemeldet: gemeldet.get(abschluss.datum.slice(0, 7)) ?? false,
    };
  });
}

/** Steht im Kassenbuch schon eine andere Kasse als diese? Dann braucht sie einen eigenen Namen, sonst stoßen die Z-Nummern zusammen */
async function andereKasse(id: string, namen: ReadonlyMap<string, string>): Promise<boolean> {
  if ([...namen.keys()].some((bekannt) => bekannt !== "" && bekannt !== id)) return true;
  const t = tageseinnahmen;
  const [row] = await db
    .select({ id: t.id })
    .from(t)
    .where(and(tageseinnahmeGilt, sql`coalesce(nullif(${t.kassenId}, ''), ${t.kasse}) not in ('', ${id})`))
    .limit(1);
  return row !== undefined;
}

/** `bekannteAnbieter`: Kartenanbieter aus dem Kassenbuch; steht dort genau einer, ist er der Vorschlag */
export async function zeigeKassenimport(bytes: Uint8Array, klein: KleinStand, today: string, bekannteAnbieter: readonly string[]): Promise<Importvorschau> {
  const datei = lies(bytes, klein);
  const namen = await gemerkteNamen();
  const ids = [...new Set(datei.abschluesse.map((a) => a.kasse))];
  // Bei einer einzigen Kasse bleibt der Name leer wie im Formular
  const kassen: Importvorschau["kassen"] = [];
  for (const id of ids) {
    const mehrere = ids.length > 1 || (await andereKasse(id, namen.kasse));
    kassen.push({ id, name: namen.kasse.get(id) ?? (mehrere ? id.slice(0, 60) : "") });
  }
  const zahlarten = [...new Set(datei.abschluesse.flatMap((a) => a.karten.map((k) => k.zahlart)))].sort((a, b) => a.localeCompare(b));
  const vorschlag = bekannteAnbieter.length === 1 ? bekannteAnbieter[0]! : null;
  const anbieter = new Map(zahlarten.map((zahlart) => [zahlart, namen.zahlart.get(zahlart) ?? vorschlag ?? zahlart.slice(0, 60)]));
  const geprueft = await db.transaction((tx) => pruefeTage(tx, datei.abschluesse, today, (zahlart) => anbieter.get(zahlart)!));
  return {
    tage: geprueft.map(({ abschluss: a, ...pruefung }) => {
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
        hinweise: a.hinweise,
        ...pruefung,
      };
    }),
    kassen,
    zahlarten: [...anbieter].map(([name, wer]) => ({ name, anbieter: wer })),
    geraete: datei.geraete,
  };
}

async function merke(tx: Tx, art: "kasse" | "zahlart", namen: Record<string, string>): Promise<void> {
  const zeilen = Object.entries(namen).map(([schluessel, wert]) => ({ art, schluessel, name: wert }));
  if (zeilen.length === 0) return;
  await tx
    .insert(kassenNamen)
    .values(zeilen)
    .onConflictDoUpdate({
      target: [kassenNamen.art, kassenNamen.schluessel],
      set: { name: sql`excluded.name`, updatedAt: sql`now()` },
      setWhere: sql`${kassenNamen.name} <> excluded.name`,
    });
}

/** Bucht die gewählten Tage der Reihe nach in einer Transaktion: Geht einer nicht, bleibt das Kassenbuch, wie es war */
export async function bucheKassenimport(actor: string, bytes: Uint8Array, input: Kassenimport, klein: KleinStand, today: string): Promise<{ gebucht: number }> {
  const wahl = kassenimportSchema.parse(input);
  const gewaehlt = new Set(wahl.tage);
  const abschluesse = lies(bytes, klein).abschluesse.filter((a) => gewaehlt.has(kennung(a)));
  if (abschluesse.length !== gewaehlt.size) throw new UserError("Die Auswahl passt nicht zur Datei. Wähle die Datei noch einmal.");
  const anbieter = (zahlart: string) => wahl.anbieter[zahlart] ?? zahlart.slice(0, 60);
  await withActor(actor, async (tx) => {
    await lockCash(tx);
    for (const { abschluss: a, probleme, gebuchte } of await pruefeTage(tx, abschluesse, today, anbieter)) {
      const kasse = wahl.kassen[a.kasse] ?? "";
      const stand = kassentagStand({ ...a, kasse, kassenId: a.kasse, umsatz: summe(a.umsaetze) }, gebuchte);
      const grund = probleme[0] ?? (stand.art === "da" ? "Der Abschluss steht schon im Kassenbuch." : stand.art === "konflikt" ? stand.text : null);
      const wo = `${a.datum.split("-").reverse().join(".")}${a.zNummer === null ? "" : ` · Z ${a.zNummer}`}`;
      const nichts = (text: string) => new UserError(`${wo}: ${text} Gebucht ist deshalb keiner der Tage.`);
      if (grund) throw nichts(grund);
      const { umsaetze, karten, ...tag } = einnahme(a, kasse, anbieter);
      try {
        const nachtrag = "Eingelesen aus dem Export einer anderen Kasse";
        await bucheTageseinnahmeIn(tx, actor, { ...tag, umsaetze: [...umsaetze], karten: [...karten], nachtrag }, today, { kassenId: a.kasse });
      } catch (error) {
        throw error instanceof UserError ? nichts(error.message) : error;
      }
    }
    await merke(tx, "kasse", wahl.kassen);
    await merke(tx, "zahlart", wahl.anbieter);
  });
  return { gebucht: abschluesse.length };
}
