import { MAHLZEITEN, NACHT_KEYS, type Reise, REISEKOSTEN_ART_KEYS, REISENDER_KEYS } from "@haben/core";
import { z } from "zod";
import { gbrPartnerNumberSchema } from "../stammdaten/index.ts";

const HOECHSTBETRAG = 1_000_000_00;
const betrag = z.int().min(0).max(HOECHSTBETRAG, "Höchstens 1.000.000 € je Betrag");
const zeit = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Uhrzeit fehlt");

const tagSchema = z.object({
  datum: z.iso.date(),
  ort: z.string().trim().max(120).default(""),
  /** Gestellte Mahlzeiten mit der eigenen Zuzahlung in Cent */
  mahlzeiten: z.partialRecord(z.enum(MAHLZEITEN), betrag).default({}),
  nacht: z.enum(NACHT_KEYS).nullable().default(null),
  privat: z.boolean().default(false),
});

const fahrtSchema = z.object({
  datum: z.iso.date(),
  strecke: z.string().trim().min(1, "Strecke fehlt").max(300),
  /** Gefahrene Kilometer in Tausendsteln */
  km: z.int().min(0).max(20_000_000, "Höchstens 20.000 km je Fahrt"),
  fahrzeug: z.string().min(1).max(40),
  /** Fahrt im Fahrtenbuch, aus der die Angaben stammen */
  tripId: z.uuid().optional(),
});

const ausgabeSchema = z.object({
  datum: z.iso.date(),
  art: z.enum(REISEKOSTEN_ART_KEYS),
  text: z.string().trim().max(300).default(""),
  betrag,
});

export const reiseSchema = z.object({
  /** Vom Formular vergeben: Ein zweites Absenden trifft dieselbe Reise */
  id: z.uuid(),
  reisender: z.enum(REISENDER_KEYS),
  employeeId: z.uuid().nullable().default(null),
  gbrPartnerNumber: gbrPartnerNumberSchema.nullable().default(null),
  /** Name auf der Abrechnung; bei Beschäftigten kommt er aus den Stammdaten */
  name: z.string().trim().max(200).default(""),
  ziel: z.string().trim().max(300).default(""),
  anlass: z.string().trim().max(500).default(""),
  notiz: z.string().trim().max(1000).default(""),
  beginn: z.iso.date(),
  beginnZeit: zeit,
  ende: z.iso.date(),
  endeZeit: zeit,
  uebernachtung: z.boolean(),
  unterbrechung: z.int().min(0).max(1439).default(0),
  tage: z.array(tagSchema).min(1).max(120),
  einsatzortSeit: z.iso.date().nullable().default(null),
  fahrten: z.array(fahrtSchema).max(200).default([]),
  ausgaben: z.array(ausgabeSchema).max(200).default([]),
  belege: z
    .array(z.object({ documentId: z.uuid(), ausgelegt: z.boolean(), bezahltAm: z.iso.date().nullable().default(null) }))
    .max(100)
    .refine((b) => new Set(b.map((x) => x.documentId)).size === b.length, "Ein Beleg steht doppelt an der Reise")
    .default([]),
  kost1Id: z.uuid().nullable().default(null),
});

export type ReiseEingabe = z.input<typeof reiseSchema>;
export type ReiseAngaben = z.output<typeof reiseSchema>;

export const stornoSchema = z.object({
  id: z.uuid(),
  grund: z.string().trim().min(1, "Der Grund fehlt").max(500),
  /** Der Tag einer Buchung ist gesperrt: Die Gegenbuchung steht am heutigen Tag */
  amHeutigenTag: z.boolean().default(false),
});

/** Was die Regeln brauchen, ohne Person, Belege und Texte */
export function alsReise(a: Omit<ReiseAngaben, "belege">): Reise {
  const { reisender, beginn, beginnZeit, ende, endeZeit, uebernachtung, unterbrechung, tage, einsatzortSeit, fahrten, ausgaben } = a;
  return {
    ...{ reisender, beginn, beginnZeit, ende, endeZeit, uebernachtung, unterbrechung, einsatzortSeit },
    // Eine Mahlzeit ohne Betrag heißt „gestellt, nichts dazugezahlt“; undefined aus dem partiellen Record fällt weg
    tage: tage.map((t) => ({ ...t, mahlzeiten: { ...t.mahlzeiten } })),
    ...{ fahrten, ausgaben },
  };
}
