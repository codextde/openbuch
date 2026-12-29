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

interface Stand {
  status: ZahlungStatus;
  betrag: number;
  wartet: boolean;
  fehler: string;
  erstattet: number;
}

/** Zustand einer Online-Zahlung; eingegangen und gebucht sind zweierlei, solange der Umsatz fehlt oder sich nicht buchen lässt */
export function zahlungLook({ status, betrag, wartet, fehler, erstattet }: Stand): StatusLook {
  if (wartet) return { text: "Eingegangen, noch nicht gebucht", ...(fehler ? { tone: "warn", emphasis: "notice" } : { tone: "info" }) };
  return erstattet >= betrag ? { text: "Erstattet" } : LOOK[status];
}
