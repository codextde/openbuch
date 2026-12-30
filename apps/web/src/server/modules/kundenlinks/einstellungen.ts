import { sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { portalSettings } from "../../db/openbuch/kundenportal.ts";
import { firmenPfad } from "../../firmen/kontext.ts";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import { portalHostVergessen } from "../../portal-host.ts";

/* Einstellungen des Kundenportals. Ab Werk aus: Viele Instanzen sind von außen nicht erreichbar. */

export class PortalError extends UserError {}

export type PortalSettings = Omit<typeof portalSettings.$inferSelect, "id" | "updatedAt">;

const VORGABE: PortalSettings = { active: false, baseUrl: "", linkInMails: false, validDays: 90, imprintUrl: "", privacyUrl: "" };

const webadresse = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    if (v === "") return true;
    if (!URL.canParse(v)) return false;
    const url = new URL(v);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  }, "Trag eine Adresse mit https:// ein.");

/** Eigener Name für die Kundenlinks: nur Schema, Name und Port, der Pfad ist fest */
const eigeneAdresse = webadresse
  .refine((v) => v === "" || new URL(v).pathname === "/", "Nur die Adresse ohne Pfad, etwa https://kunden.example.de.")
  .transform((v) => (v === "" ? "" : new URL(v).origin));

export const portalSettingsSchema = z.object({
  active: z.boolean(),
  baseUrl: eigeneAdresse,
  linkInMails: z.boolean(),
  validDays: z.number().int().min(7, "Mindestens 7 Tage.").max(730, "Höchstens 730 Tage."),
  imprintUrl: webadresse,
  privacyUrl: webadresse,
});

export async function loadPortalSettings(q: Db | Tx = db): Promise<PortalSettings> {
  const [row] = await q.select().from(portalSettings);
  if (!row) return VORGABE;
  const { id: _id, updatedAt: _updatedAt, ...settings } = row;
  return settings;
}

export async function savePortalSettings(actor: string, input: z.input<typeof portalSettingsSchema>): Promise<PortalSettings> {
  const settings = portalSettingsSchema.parse(input);
  await withActor(actor, (tx) =>
    tx
      .insert(portalSettings)
      .values({ id: 1, ...settings })
      .onConflictDoUpdate({ target: portalSettings.id, set: { ...settings, updatedAt: sql`now()` } }),
  );
  portalHostVergessen();
  return settings;
}

/** Anfang der Links: mit mehreren Firmen samt dem der Firma, denn ein Host-Name kann für alle gelten */
export const portalBasis = (settings: PortalSettings) => portalOrigin(settings) + firmenPfad();

/** Adresse, unter der Kunden das Portal öffnen */
export const portalOrigin = (settings: PortalSettings) => settings.baseUrl || new URL(env().BETTER_AUTH_URL).origin;
