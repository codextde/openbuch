import { ONLINE_HINDERNISSE } from "@haben/core";
import { desc, eq, inArray } from "drizzle-orm";
import type { PortalZahlung } from "../../../lib/kundenportal.ts";
import { db, schema } from "../../db/index.ts";
import { paymentRequests } from "../../db/openbuch/online-zahlung.ts";
import { schreibsperre } from "../../nur-lesen.ts";
import { onlineErlaubt, onlineZahlungEingerichtet } from "../kundenlinks/index.ts";
import { nachfragen } from "./lauf.ts";
import { zahlbar } from "./rechnungsstand.ts";
import { type Zahlung, zahlungenZur } from "./zahlungen.ts";
import { verbundeneAnbieter } from "./zugaenge.ts";

/* Online-Zahlungen auf der Seite des Kunden, an der Rechnung und in den Einstellungen */

/** Kommt der Kunde gerade zurück, weiß der Anbieter schon mehr als die Datenbank, auch zu einer Seite, die OpenBuch ersetzt hat */
async function auffrischen(invoiceId: string): Promise<void> {
  if (schreibsperre()) return;
  for (const zahlung of await zahlungenZur(invoiceId)) {
    if (zahlung.settled || !zahlung.providerRef) continue;
    // Ist der Anbieter nicht erreichbar, zeigt die Seite den letzten Stand; der Fehler steht an der Verbindung
    await nachfragen(zahlung).catch((error: unknown) => console.error("Online-Zahlung nachfragen", error));
  }
}

const wartet = (z: Zahlung) => z.status === "bezahlt" && z.cleared === null;

/** Was der Kunde auf der Seite der Rechnung zum Bezahlen sieht; null, wenn es dort nichts zu bezahlen gibt */
export async function portalZahlung(invoiceId: string): Promise<PortalZahlung | null> {
  await auffrischen(invoiceId);
  const [stand, zahlungen] = await Promise.all([zahlbar(invoiceId), zahlungenZur(invoiceId)]);
  if (!stand) return null;
  const angaben = ({ amount, paidAt }: Zahlung) => ({ betrag: amount, am: paidAt });
  const unterwegs = zahlungen.find((z) => z.status === "in_bearbeitung");
  if (unterwegs) return { art: "in_bearbeitung", ...angaben(unterwegs) };
  // Eingegangen, aber noch nicht zugeordnet: Der Kunde zahlt nur noch, was danach offen bleibt
  const eingegangen = zahlungen.filter(wartet);
  if (!stand.betrag || schreibsperre()) return eingegangen[0] && stand.offen > 0 ? { art: "bezahlt", ...angaben(eingegangen[0]), offen: stand.rest } : null;
  return {
    art: "moeglich",
    ...stand.betrag,
    offen: stand.rest,
    eingegangen: eingegangen.map(angaben),
    gescheitert: zahlungen[0]?.status === "fehlgeschlagen",
    anbieter: await verbundeneAnbieter(),
  };
}

export type RechnungOnlineZahlung = Awaited<ReturnType<typeof onlineZahlungZur>>;

/** Karte an der Rechnung: Schalter, warum es nicht geht, und bisherige Zahlungen; null, solange nichts eingerichtet und nichts gezahlt ist */
export async function onlineZahlungZur(invoiceId: string) {
  const [eingerichtet, erlaubt, stand, zahlungen] = await Promise.all([
    onlineZahlungEingerichtet(),
    onlineErlaubt(invoiceId),
    zahlbar(invoiceId),
    zahlungenZur(invoiceId),
  ]);
  const sichtbar = zahlungen.filter((z) => z.status !== "offen" && z.status !== "abgelaufen");
  if (!eingerichtet && sichtbar.length === 0) return null;
  return {
    eingerichtet,
    erlaubt,
    hindernis: stand?.hindernis ? { grund: stand.hindernis, text: ONLINE_HINDERNISSE[stand.hindernis] } : null,
    zahlungen: sichtbar.map(oeffentlich),
  };
}

const oeffentlich = (z: Zahlung) => ({
  id: z.id,
  provider: z.provider,
  betrag: z.amount,
  skonto: z.discount,
  status: z.status,
  methode: z.method,
  grund: z.failure,
  begonnen: z.createdAt,
  bezahltAm: z.paidAt,
  /** Eingegangen, aber noch nicht zugeordnet; `fehler` sagt, woran das Buchen scheitert */
  wartet: wartet(z),
  fehler: z.bookingError,
  erstattet: z.refunded,
});

/** Die letzten Zahlungen aller Rechnungen für die Einstellungen, ohne abgebrochene */
export async function letzteZahlungen(limit = 20) {
  const t = paymentRequests;
  const rows = await db
    .select({ zahlung: t, nummer: schema.invoices.number })
    .from(t)
    .innerJoin(schema.invoices, eq(schema.invoices.id, t.invoiceId))
    .where(inArray(t.status, ["in_bearbeitung", "bezahlt", "fehlgeschlagen"]))
    .orderBy(desc(t.createdAt))
    .limit(limit);
  return rows.map(({ zahlung, nummer }) => ({ ...oeffentlich(zahlung), rechnungId: zahlung.invoiceId, nummer: nummer ?? "" }));
}
