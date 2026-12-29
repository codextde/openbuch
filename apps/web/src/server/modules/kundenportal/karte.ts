import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import type { LinkKind } from "../../db/openbuch/kundenportal.ts";
import { linkEventsFor, linksFor, loadPortalSettings } from "../kundenlinks/index.ts";
import { antworten } from "./angebot.ts";

/* Was die Karte „Kundenlink“ am Beleg zeigt: Links mit Verlauf, beim Angebot die Antworten des Kunden */

export async function kundenlinkKarte(kind: LinkKind, id: string) {
  const [settings, eigene, mahnlinks, verlauf, alle] = await Promise.all([
    loadPortalSettings(),
    linksFor(kind, [id]),
    kind === "rechnung" ? mahnungLinks(id) : [],
    linkEventsFor(kind, id, 20),
    kind === "angebot" ? antworten(id) : [],
  ]);
  return {
    active: settings.active,
    links: [...eigene, ...mahnlinks].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    verlauf,
    antworten: alle.map(({ antwort: a, widerrufe }) => ({
      id: a.id,
      antwort: a.answer,
      weg: a.channel,
      name: a.name,
      ort: a.place,
      email: a.email,
      kundenart: a.customerType,
      grund: a.reason,
      unterschrieben: a.signed,
      sofortBeginnen: a.earlyStart,
      ip: a.ip,
      pdf: a.sha256 !== null,
      am: a.createdAt,
      widerrufe: widerrufe.map((w) => ({ id: w.id, name: w.name, email: w.email, umfang: w.scope, am: w.createdAt })),
    })),
  };
}

export type KundenlinkKarteDaten = Awaited<ReturnType<typeof kundenlinkKarte>>;

async function mahnungLinks(invoiceId: string) {
  const rows = await db.select({ id: schema.dunnings.id }).from(schema.dunnings).where(eq(schema.dunnings.invoiceId, invoiceId));
  return linksFor(
    "mahnung",
    rows.map((r) => r.id),
  );
}
