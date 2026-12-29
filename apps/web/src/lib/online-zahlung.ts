import type { StatusLook } from "../components/Status.tsx";
import type { ZahlungStatus } from "../server/db/openbuch/online-zahlung.ts";

export const ANBIETER_NAME = { stripe: "Stripe", mollie: "Mollie", paypal: "PayPal" } as const;

const LOOK: Record<ZahlungStatus, StatusLook> = {
  offen: { text: "Begonnen" },
  in_bearbeitung: { text: "In Bearbeitung", tone: "info" },
  bezahlt: { text: "Eingegangen", tone: "ok" },
  fehlgeschlagen: { text: "Fehlgeschlagen", tone: "danger" },
  abgelaufen: { text: "Abgebrochen" },
};

/** Zustand einer Online-Zahlung; eingegangen und gebucht sind zweierlei, solange der Umsatz noch nicht da ist */
export const zahlungLook = ({ status, gebucht }: { status: ZahlungStatus; gebucht: boolean }): StatusLook =>
  status === "bezahlt" && !gebucht ? { text: "Eingegangen, noch nicht gebucht", tone: "info" } : LOOK[status];
