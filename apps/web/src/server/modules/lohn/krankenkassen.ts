import {
  germanDay,
  gruppeNebenAnderen,
  inBasisPoints,
  kalenderjahr,
  kalenderjahrZeitraum,
  kassensatzAm,
  MINIJOB_ZENTRALE,
  u1Pruefung,
  type U1Pruefung,
  u1Satz,
} from "@haben/core";
import { isValidIban } from "@haben/elster";
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { krankenkassen, krankenkassenSaetze } from "../../db/openbuch/krankenkassen.ts";
import { type LohnWerte, mitarbeiterVersionen, openbuchEinstellungen } from "../../db/openbuch/lohn.ts";
import { UserError } from "../../errors.ts";

/*
 * Krankenkassen (docs/lohn-krankenkassen.md): Ein Zusatzbeitrag oder Umlagesatz steht einmal bei der Kasse und gilt ab seinem
 * Monat für alle, die dort versichert sind. Eine Person, deren Kasse hier nicht steht, rechnet mit den Sätzen aus ihren
 * eigenen Lohndaten. Die Teilnahme am U1-Verfahren gilt je Kalenderjahr für den ganzen Betrieb (§ 3 Abs. 1 AAG).
 */

export type Krankenkasse = typeof krankenkassen.$inferSelect;
export type KassenSatz = typeof krankenkassenSaetze.$inferSelect;

const BEREICH_UMLAGE = "umlage-u1";
const umlageSchema = z.object({ jahre: z.record(z.string().regex(/^\d{4}$/), z.boolean()).default({}) });

type KassenWerte = Pick<LohnWerte, "art" | "krankenkasse" | "krankenkasseBetriebsnummer" | "zusatzbeitrag" | "u1Satz" | "u2Satz">;

export interface Kassendaten {
  /** Lohndaten mit Name und Sätzen der hinterlegten Kasse; unverändert, wenn sie nicht hinterlegt ist */
  mitSaetzen: <T extends KassenWerte>(werte: T, jahr: number, monat: number) => T;
  /** Sätze der Kasse am Tag, vor ihren ersten die ersten; null, wenn sie nicht hinterlegt ist */
  saetzeAm: (betriebsnummer: string, tag: string) => Pick<LohnWerte, "zusatzbeitrag" | "u1Satz" | "u2Satz"> | null;
  /** Teilnahme am U1-Verfahren im Jahr; null, solange nichts dazu angegeben ist */
  u1Teilnahme: (jahr: number) => boolean | null;
  /** Wann sich zuletzt geändert hat, was im Monat für die Kasse gilt */
  geaendertAm: (betriebsnummer: string, jahr: number, monat: number) => Date | null;
}

const monatsanfang = (jahr: number, monat: number) => `${jahr}-${String(monat).padStart(2, "0")}-01`;

export async function ladeKassen(q: Db | Tx = db): Promise<Kassendaten> {
  const kassen = await q.select().from(krankenkassen);
  const saetze = await q.select().from(krankenkassenSaetze).orderBy(asc(krankenkassenSaetze.gueltigAb));
  const [umlage] = await q.select().from(openbuchEinstellungen).where(eq(openbuchEinstellungen.bereich, BEREICH_UMLAGE));
  const { jahre } = umlageSchema.parse(umlage?.werte ?? {});
  const jeNummer = new Map(kassen.map((k) => [k.betriebsnummer, { kasse: k, saetze: saetze.filter((s) => s.kasseId === k.id) }]));
  // Eine Angabe gilt weiter, bis eine neue da ist; vor der ersten gelten die Lohndaten
  const u1Teilnahme = (jahr: number) => {
    const letzte = Object.keys(jahre)
      .sort()
      .findLast((j) => Number(j) <= jahr);
    return letzte ? jahre[letzte]! : null;
  };
  // Vor den ersten Sätzen der Kasse gelten weiter die aus den Lohndaten: Mit ihnen sind die alten Monate gerechnet
  const satzFuer = (betriebsnummer: string, jahr: number, monat: number) =>
    jeNummer.get(betriebsnummer)?.saetze.findLast((s) => s.gueltigAb <= monatsanfang(jahr, monat));
  return {
    saetzeAm(betriebsnummer, tag) {
      const satz = kassensatzAm(jeNummer.get(betriebsnummer)?.saetze ?? [], tag);
      return satz ? { zusatzbeitrag: satz.zusatzbeitrag, u1Satz: u1Satz(satz), u2Satz: satz.u2 } : null;
    },
    u1Teilnahme,
    mitSaetzen(werte, jahr, monat) {
      const teilnahme = u1Teilnahme(jahr);
      if (werte.art === "minijob") return teilnahme === null ? werte : { ...werte, u1Satz: teilnahme ? (werte.u1Satz ?? 0) : null };
      const satz = werte.art === "beschaeftigt" ? satzFuer(werte.krankenkasseBetriebsnummer, jahr, monat) : undefined;
      if (!satz) return teilnahme === false ? { ...werte, u1Satz: null } : werte;
      return {
        ...werte,
        krankenkasse: jeNummer.get(werte.krankenkasseBetriebsnummer)!.kasse.name,
        zusatzbeitrag: satz.zusatzbeitrag,
        u1Satz: teilnahme === false ? null : u1Satz(satz),
        u2Satz: satz.u2,
      };
    },
    geaendertAm(betriebsnummer, jahr, monat) {
      const zeiten = [satzFuer(betriebsnummer, jahr, monat)?.updatedAt, umlage?.geaendertAt].filter((t) => t !== undefined);
      return zeiten.length === 0 ? null : new Date(Math.max(...zeiten.map(Number)));
    },
  };
}

export interface KasseAuswahl {
  name: string;
  betriebsnummer: string;
  /** Beginn der genannten Sätze: der heute gültigen, sonst der ersten */
  gueltigAb: string;
  zusatzbeitrag: number;
  u1: number | null;
  u2: number;
}

/** Für das Formular des Mitarbeiters: Kassen zur Auswahl und ob der Betrieb am U1-Verfahren teilnimmt */
export async function kassenAuswahl(q: Db | Tx = db): Promise<{ kassen: KasseAuswahl[]; u1Teilnahme: boolean | null }> {
  const heute = germanDay(new Date());
  const kassen = (await listKassen(q)).flatMap((k) => {
    const satz = kassensatzAm(k.saetze, heute);
    return satz
      ? [{ name: k.name, betriebsnummer: k.betriebsnummer, gueltigAb: satz.gueltigAb, zusatzbeitrag: satz.zusatzbeitrag, u1: u1Satz(satz), u2: satz.u2 }]
      : [];
  });
  return { kassen, u1Teilnahme: (await ladeKassen(q)).u1Teilnahme(kalenderjahr(heute)) };
}

/** Krankenkassen mit ihren Sätzen, die Minijob-Zentrale ohne */
export async function listKassen(q: Db | Tx = db) {
  const kassen = await q
    .select()
    .from(krankenkassen)
    .orderBy(asc(sql`lower(${krankenkassen.name})`));
  const saetze = await q.select().from(krankenkassenSaetze).orderBy(asc(krankenkassenSaetze.gueltigAb));
  return kassen.map((k) => ({ ...k, saetze: saetze.filter((s) => s.kasseId === k.id) }));
}

/** Beschäftigte mit einer Kasse, je Betriebsnummer; `ohneEintrag` sind Kassen, die nur in den Lohndaten stehen */
async function versicherte(q: Db | Tx) {
  const zeilen = await q
    .select({ id: schema.employees.id, vorname: schema.employees.vorname, nachname: schema.employees.nachname, werte: schema.employees })
    .from(schema.employees)
    .where(eq(schema.employees.art, "beschaeftigt"));
  const heute = germanDay(new Date());
  return zeilen.filter((z) => z.werte.austritt === null || z.werte.austritt >= heute);
}

/** Seite Personal › Krankenkassen: Kassen, die Teilnahme am U1-Verfahren und Kassen, die nur in Lohndaten stehen */
export async function kassenSeite(jahr: number) {
  const [kassen, personen, daten, vorjahr] = await Promise.all([listKassen(), versicherte(db), ladeKassen(), u1Vorjahr(jahr)]);
  const bekannt = new Set(kassen.map((k) => k.betriebsnummer));
  const ohneEintrag = new Map<string, { name: string; betriebsnummer: string; zusatzbeitrag: number; u1: number | null; u2: number }>();
  for (const { werte } of personen) {
    const nummer = werte.krankenkasseBetriebsnummer;
    if (!nummer || bekannt.has(nummer) || ohneEintrag.has(nummer)) continue;
    ohneEintrag.set(nummer, {
      name: werte.krankenkasse,
      betriebsnummer: nummer,
      zusatzbeitrag: werte.zusatzbeitrag,
      u1: werte.u1Satz,
      u2: werte.u2Satz,
    });
  }
  const heute = germanDay(new Date());
  return {
    jahr,
    kassen: kassen.map((k) => ({
      id: k.id,
      name: k.name,
      betriebsnummer: k.betriebsnummer,
      zahlungsart: k.zahlungsart,
      iban: k.iban,
      minijob: k.betriebsnummer === MINIJOB_ZENTRALE.betriebsnummer,
      satz: kassensatzAm(k.saetze, heute) ?? null,
      /** Sätze des Jahres stehen schon fest */
      fuerDasJahr: k.saetze.some((s) => s.gueltigAb >= kalenderjahrZeitraum(jahr).von),
      personen: personen.filter((p) => p.werte.krankenkasseBetriebsnummer === k.betriebsnummer).length,
    })),
    ohneEintrag: [...ohneEintrag.values()],
    u1: { teilnahme: daten.u1Teilnahme(jahr), ...vorjahr },
  };
}

/** Anrechenbare Beschäftigte im Vorjahr; Geschäftsführer sind keine Arbeitnehmer, Auszubildende zählen nicht (§ 1 Abs. 1 AAG) */
async function u1Vorjahr(jahr: number): Promise<U1Pruefung & { ohneArbeitszeit: number }> {
  const e = schema.employees;
  const zeilen = await db.select({ id: e.id, eintritt: e.eintritt, austritt: e.austritt, art: e.art }).from(e);
  const versionen = await db.select().from(mitarbeiterVersionen).orderBy(asc(mitarbeiterVersionen.gueltigAb));
  const personen = zeilen
    .filter((z) => z.art !== "ggf")
    .flatMap((z) => {
      const werte = versionen.findLast((v) => v.employeeId === z.id && v.gueltigAb <= kalenderjahrZeitraum(jahr - 1).bis)?.werte;
      const gruppe = werte?.gruppe ?? "";
      if (gruppe === "geschaeftsfuehrung" || gruppeNebenAnderen(gruppe).ausbildung) return [];
      return [{ eintritt: z.eintritt, austritt: z.austritt, wochenstunden: (werte?.arbeitszeit ?? []).reduce((s, n) => s + n, 0) }];
    });
  const imVorjahr = personen.filter(
    (p) => p.eintritt <= kalenderjahrZeitraum(jahr - 1).bis && (p.austritt === null || p.austritt >= kalenderjahrZeitraum(jahr - 1).von),
  );
  return { ...u1Pruefung(jahr, personen), ohneArbeitszeit: imVorjahr.filter((p) => p.wochenstunden === 0).length };
}

export const u1TeilnahmeSchema = z.object({ jahr: z.number().int().min(2025).max(2100), teilnahme: z.boolean() });

export async function saveU1Teilnahme(actor: string, input: z.input<typeof u1TeilnahmeSchema>): Promise<void> {
  const { jahr, teilnahme } = u1TeilnahmeSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [zeile] = await tx.select().from(openbuchEinstellungen).where(eq(openbuchEinstellungen.bereich, BEREICH_UMLAGE)).for("update");
    const werte = { jahre: { ...umlageSchema.parse(zeile?.werte ?? {}).jahre, [jahr]: teilnahme } };
    await tx
      .insert(openbuchEinstellungen)
      .values({ bereich: BEREICH_UMLAGE, werte })
      .onConflictDoUpdate({ target: openbuchEinstellungen.bereich, set: { werte, geaendertAt: new Date() } });
  });
}

export async function getKasse(id: string) {
  const kasse = (await listKassen()).find((k) => k.id === id);
  if (!kasse) return null;
  const personen = (await versicherte(db)).filter((p) => p.werte.krankenkasseBetriebsnummer === kasse.betriebsnummer);
  return { ...kasse, personen: personen.map((p) => ({ id: p.id, name: `${p.vorname} ${p.nachname}` })) };
}

const satz = (label: string) =>
  inBasisPoints(
    z
      .number({ error: `${label} fehlt` })
      .int()
      .min(0)
      .max(10_000),
  );

export const kasseSchema = z
  .object({
    id: z.uuid().nullable(),
    name: z.string().trim().min(1, "Name der Krankenkasse fehlt").max(100),
    betriebsnummer: z
      .string()
      .trim()
      .regex(/^\d{8}$/, "Die Betriebsnummer der Krankenkasse hat 8 Ziffern"),
    zahlungsart: z.enum(["ueberweisung", "lastschrift"]).default("ueberweisung"),
    mandatAm: z.iso.date("Datum im Format JJJJ-MM-TT").nullable().default(null),
    iban: z
      .string()
      .transform((s) => s.replace(/\s+/g, "").toUpperCase())
      .refine((s) => s === "" || isValidIban(s), "Die IBAN ist ungültig")
      .default(""),
    umlagekasse: z.string().trim().max(100).default(""),
    notiz: z.string().trim().max(500).default(""),
  })
  .refine((k) => k.zahlungsart !== "lastschrift" || k.mandatAm !== null, { message: "Wann hast du das SEPA-Mandat erteilt?", path: ["mandatAm"] });

const kassensatzFelder = z
  .object({
    gueltigAb: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-01$/, "Beginn ist der Erste eines Monats"),
    zusatzbeitrag: satz("Zusatzbeitrag"),
    u1Tarife: z
      .array(z.object({ erstattung: satz("Erstattung"), satz: satz("Umlagesatz U1") }))
      .max(6)
      .default([]),
    u1Erstattung: satz("Gewählter U1-Tarif").nullable().default(null),
    u2: satz("Umlagesatz U2"),
  })
  .refine((s) => new Set(s.u1Tarife.map((t) => t.erstattung)).size === s.u1Tarife.length, {
    message: "Zwei U1-Tarife haben dieselbe Erstattung",
    path: ["u1Tarife"],
  })
  .refine((s) => s.u1Erstattung === null || s.u1Tarife.some((t) => t.erstattung === s.u1Erstattung), {
    message: "Wähle einen der eingetragenen U1-Tarife",
    path: ["u1Erstattung"],
  });

/** Sätze ab einem Monat ohne ihre Kasse, wie beim Anlegen einer neuen */
export const ersteSaetzeSchema = kassensatzFelder;
export const kassensatzSchema = kassensatzFelder.and(z.object({ kasseId: z.uuid() }));

class KassenError extends UserError {}

export async function saveKasse(actor: string, input: z.input<typeof kasseSchema>): Promise<string> {
  const { id, ...werte } = kasseSchema.parse(input);
  return withActor(actor, async (tx) => {
    const [andere] = await tx
      .select({ id: krankenkassen.id, name: krankenkassen.name })
      .from(krankenkassen)
      .where(eq(krankenkassen.betriebsnummer, werte.betriebsnummer));
    if (andere && andere.id !== id) throw new KassenError(`Die Betriebsnummer gehört schon zu ${andere.name}.`);
    if (!id) {
      const [neu] = await tx.insert(krankenkassen).values(werte).returning({ id: krankenkassen.id });
      return neu!.id;
    }
    const [vorher] = await tx.select().from(krankenkassen).where(eq(krankenkassen.id, id)).for("update");
    if (!vorher) throw new KassenError("Die Krankenkasse gibt es nicht.");
    if (vorher.betriebsnummer !== werte.betriebsnummer && (await benutzt(tx, vorher.betriebsnummer))) {
      throw new KassenError(
        "Mit dieser Betriebsnummer ist schon jemand angelegt. Lege die Kasse mit der neuen Nummer an und trag den Wechsel bei der Person ein.",
      );
    }
    await tx
      .update(krankenkassen)
      .set({ ...werte, updatedAt: new Date() })
      .where(eq(krankenkassen.id, id));
    return id;
  });
}

/** Ob die Kasse in Lohndaten steht, auch in früheren */
async function benutzt(q: Db | Tx, betriebsnummer: string): Promise<boolean> {
  const [r] = await q.execute<{ belegt: boolean }>(sql`select
    exists (select from ${schema.employees} where krankenkasse_betriebsnummer = ${betriebsnummer})
    or exists (select from ${mitarbeiterVersionen} where werte ->> 'krankenkasseBetriebsnummer' = ${betriebsnummer}) as belegt`);
  return r?.belegt === true;
}

/**
 * Sätze ab einem Monat; derselbe Beginn ersetzt sie. Der U1-Tarif lässt sich nur für ein ganzes Kalenderjahr wählen, deshalb
 * gilt eine Wahl in allen Fassungen dieses Jahres.
 */
export async function saveKassensatz(actor: string, input: z.input<typeof kassensatzSchema>): Promise<void> {
  const { kasseId, ...satz } = kassensatzSchema.parse(input);
  await withActor(actor, (tx) => speichereSaetze(tx, kasseId, [satz]));
}

export async function speichereSaetze(tx: Tx, kasseId: string, saetze: readonly z.output<typeof kassensatzFelder>[]): Promise<void> {
  const [kasse] = await tx.select({ id: krankenkassen.id }).from(krankenkassen).where(eq(krankenkassen.id, kasseId)).for("update");
  if (!kasse) throw new KassenError("Die Krankenkasse gibt es nicht.");
  for (const { gueltigAb, ...werte } of saetze) {
    await tx
      .insert(krankenkassenSaetze)
      .values({ kasseId, gueltigAb, ...werte })
      .onConflictDoUpdate({ target: [krankenkassenSaetze.kasseId, krankenkassenSaetze.gueltigAb], set: { ...werte, updatedAt: new Date() } });
  }
  const alle = await tx.select().from(krankenkassenSaetze).where(eq(krankenkassenSaetze.kasseId, kasseId));
  for (const { gueltigAb, u1Erstattung } of saetze) {
    const imJahr = alle.filter(
      (s) => kalenderjahr(s.gueltigAb) === kalenderjahr(gueltigAb) && !saetze.some((x) => x.gueltigAb === s.gueltigAb) && s.u1Erstattung !== u1Erstattung,
    );
    for (const s of imJahr) {
      if (u1Erstattung !== null && !s.u1Tarife.some((t) => t.erstattung === u1Erstattung)) {
        throw new KassenError(
          `Den U1-Tarif wählst du für das ganze Jahr. Ab ${s.gueltigAb.split("-").reverse().join(".")} fehlt der Tarif mit dieser Erstattung.`,
        );
      }
      await tx.update(krankenkassenSaetze).set({ u1Erstattung, updatedAt: new Date() }).where(eq(krankenkassenSaetze.id, s.id));
    }
  }
}

export async function loescheKassensatz(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [zeile] = await tx.select().from(krankenkassenSaetze).where(eq(krankenkassenSaetze.id, id));
    if (!zeile) throw new KassenError("Diese Sätze gibt es nicht.");
    const alle = await tx.select({ id: krankenkassenSaetze.id }).from(krankenkassenSaetze).where(eq(krankenkassenSaetze.kasseId, zeile.kasseId)).for("update");
    if (alle.length === 1) throw new KassenError("Die einzigen Sätze der Kasse lassen sich nur ändern.");
    // Ab jetzt gelten auch für ihre Monate die Sätze davor
    await tx.update(krankenkassenSaetze).set({ updatedAt: new Date() }).where(eq(krankenkassenSaetze.kasseId, zeile.kasseId));
    await tx.delete(krankenkassenSaetze).where(eq(krankenkassenSaetze.id, id));
  });
}

export async function loescheKasse(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [kasse] = await tx.select().from(krankenkassen).where(eq(krankenkassen.id, id)).for("update");
    if (!kasse) throw new KassenError("Die Krankenkasse gibt es nicht.");
    if (await benutzt(tx, kasse.betriebsnummer)) throw new KassenError("Die Kasse steht in den Lohndaten eines Mitarbeiters und lässt sich nicht löschen.");
    await tx.delete(krankenkassen).where(eq(krankenkassen.id, id));
  });
}

/** Beim Speichern eines Mitarbeiters: legt eine Kasse an, die es noch nicht gibt, mit den Sätzen aus dem Formular */
export async function kasseAusLohndaten(tx: Tx, werte: KassenWerte, gueltigAb: string): Promise<void> {
  if (werte.art !== "beschaeftigt" || !werte.krankenkasse || !/^\d{8}$/.test(werte.krankenkasseBetriebsnummer)) return;
  const [neu] = await tx
    .insert(krankenkassen)
    .values({ name: werte.krankenkasse, betriebsnummer: werte.krankenkasseBetriebsnummer })
    .onConflictDoNothing()
    .returning({ id: krankenkassen.id });
  if (!neu) return;
  // Welche Erstattung zum eingetragenen Satz gehört, steht nicht im Formular; 80 % ist der gesetzliche Regelfall (§ 1 Abs. 1 AAG)
  const u1 = werte.u1Satz === null ? { u1Tarife: [], u1Erstattung: null } : { u1Tarife: [{ erstattung: 8000, satz: werte.u1Satz }], u1Erstattung: 8000 };
  await tx.insert(krankenkassenSaetze).values({ kasseId: neu.id, gueltigAb, zusatzbeitrag: werte.zusatzbeitrag, ...u1, u2: werte.u2Satz });
}
