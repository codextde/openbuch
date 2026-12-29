import type { Bereich } from "../../openbuch/rechte/bereiche.ts";
import type { Rolle } from "../../lib/rollen.ts";
import type { PaletteGroup } from "../functions/search-plan.ts";
import { hatRecht, type KontoRechte } from "./konto.ts";

/** Bereich je Gruppe der Schnellsuche: Wer ihn nicht lesen darf, findet dort auch nichts */
export const SUCH_BEREICH: Record<PaletteGroup, Bereich> = {
  contacts: "kontakte",
  articles: "kontakte",
  textBlocks: "kontakte",
  invoices: "verkauf",
  quotes: "verkauf",
  recurringInvoices: "verkauf",
  deliveryNotes: "verkauf",
  serviceEntries: "verkauf",
  documents: "belege",
  recurringDocuments: "belege",
  bankTransactions: "bank",
  cashEntries: "kasse",
  loans: "anlagen",
  assets: "anlagen",
  bookings: "buchhaltung",
  accounts: "buchhaltung",
  pauschalen: "buchhaltung",
  archive: "buchhaltung",
  employees: "lohn",
  vatReturns: "steuern",
  zmSubmissions: "steuern",
  postfachDocuments: "steuern",
};

/** Gruppen, die ein Zugang über seine Rechte hinaus nach der Rolle sieht */
const NACH_ROLLE: Partial<Record<Rolle, readonly PaletteGroup[]>> = { steuerberatung: ["invoices", "documents", "bookings", "accounts"] };

const ART_GRUPPE = { contact: "contacts", invoice: "invoices", quote: "quotes", document: "documents" } as const satisfies Record<string, PaletteGroup>;

/** Womit die Schnellsuche läuft: die erlaubten Gruppen und die Rolle, nach der sie Entwürfe zeigt */
export function sucheFuer(user: { role: Rolle } & KontoRechte) {
  const konto = user.konto ?? user.role;
  if (konto === "inhaber") return { role: konto, gruppen: undefined, sieht: () => true };
  const erlaubt = (Object.keys(SUCH_BEREICH) as PaletteGroup[]).filter(
    (gruppe) => NACH_ROLLE[konto]?.includes(gruppe) || hatRecht(user, SUCH_BEREICH[gruppe], "lesen"),
  );
  return {
    role: hatRecht(user, "verkauf", "lesen") ? ("inhaber" as const) : ("steuerberatung" as const),
    gruppen: erlaubt,
    sieht: (art: keyof typeof ART_GRUPPE) => erlaubt.includes(ART_GRUPPE[art]),
  };
}
