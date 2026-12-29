import { z } from "zod";
import { ZAHLUNGSANBIETER } from "../../db/openbuch/online-zahlung.ts";

/* Was die öffentliche Seite schickt, geprüft an der Grenze. Eine Meldung ist der Name des Felds, die Seite hat den Text dazu. */

/**
 * Einzeiliger Text ohne Webadressen: Name und Umfang stehen in E-Mails an eine Adresse, die der Absender selbst nennt, und
 * dürfen dort nicht zum Link werden. Abgelehnt wird deshalb nichts, ein Widerruf geht immer durch.
 */
const zeile = (text: string) =>
  text
    .replace(/[\p{Cc}\s]+/gu, " ")
    .replaceAll("://", ": ")
    .replace(/\.(?=\p{L})/gu, ". ")
    .trim();

const auswahl = z.array(z.number().int().min(1).max(10_000)).max(500);
const name = z.string().transform(zeile).pipe(z.string().min(2, "name").max(120, "name"));
const email = z.email("email").trim().max(200, "email");

const unterschriftSchema = z
  .object({
    breite: z.number().int().min(100).max(4000),
    hoehe: z.number().int().min(50).max(4000),
    striche: z
      .array(
        z
          .array(z.tuple([z.number().min(0).max(4000), z.number().min(0).max(4000)]))
          .min(1)
          .max(2000),
      )
      .min(1)
      .max(200),
  })
  .refine((u) => u.striche.reduce((n, s) => n + s.length, 0) <= 8000, "unterschrift")
  .refine((u) => u.hoehe <= u.breite, "unterschrift");

export const annahmeSchema = z.object({
  auswahl,
  gesamt: z.number().int(),
  name,
  email,
  ort: z.string().trim().max(120).default(""),
  kundenart: z.enum(["privat", "unternehmen"]),
  sofortBeginnen: z.boolean().default(false),
  unterschrift: unterschriftSchema.nullable().default(null),
  /** Rechtstexte, die die Seite gezeigt hat; gilt inzwischen eine andere Fassung, nimmt der Server nichts an */
  agb: z.uuid().nullable(),
  widerruf: z.uuid().nullable(),
});

/** Vor Ort: mit Unterschrift und Ort, die E-Mail nur, wenn der Kunde die Bestätigung so bekommt */
export const vorOrtSchema = annahmeSchema.extend({
  email: z.union([z.literal(""), email]),
  ort: z.string().trim().min(2, "ort").max(120, "ort"),
  unterschrift: unterschriftSchema,
});

/** Beginn einer Online-Zahlung mit den Beträgen, die die Seite gezeigt hat */
export const zahlungSchema = z.object({ provider: z.enum(ZAHLUNGSANBIETER), betrag: z.number().int().positive(), offen: z.number().int().positive() });

export const ablehnungSchema = z.object({ grund: z.string().trim().max(1000).default("") });

export const widerrufSchema = z.object({ name, email, umfang: z.string().max(500).transform(zeile).default("") });
