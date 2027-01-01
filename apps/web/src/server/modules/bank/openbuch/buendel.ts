import { db } from "../../../db/index.ts";
import { periodReported } from "../../buchhaltung/index.ts";
import type { AutoLauf, Meldung } from "../auto-meldungen.ts";

/** So viele Umsätze bucht ein Bündel: Jedes lädt einmal alle offenen Posten und Belege, und solange es bucht, warten andere Buchungen */
const BUENDEL = 50;

interface Schritte<T> {
  /** In einer Transaktion; gibt die Zahl der gebuchten zurück */
  buche: (buendel: readonly T[]) => Promise<number>;
  gemeldet: (umsatz: T) => Meldung;
  /** `null`, wenn nichts schiefging */
  gescheitert: (umsatz: T, error: unknown) => Promise<Meldung | null>;
}

/**
 * Ein Lauf der Automatik über beliebig viele Umsätze. Scheitert ein Bündel, versucht er seine Hälften und am Ende jeden Umsatz für
 * sich: So bleiben die anderen gebucht, als hätte jeder seine eigene Transaktion. In einen gemeldeten Zeitraum bucht er nicht.
 */
export async function inBuendeln<T extends { bookingDate: string }>(umsaetze: readonly T[], { buche, gemeldet, gescheitert }: Schritte<T>): Promise<AutoLauf> {
  const meldungen: Meldung[] = [];
  const versuche = async (buendel: readonly T[]): Promise<number> => {
    if (buendel.length === 0) return 0;
    try {
      return await buche(buendel);
    } catch (error) {
      const mitte = Math.ceil(buendel.length / 2);
      if (buendel.length > 1) return (await versuche(buendel.slice(0, mitte))) + (await versuche(buendel.slice(mitte)));
      meldungen.push(...[await gescheitert(buendel[0]!, error)].filter((m) => m !== null));
      return 0;
    }
  };
  const gebucht: number[] = [];
  for (const beginn of Array.from({ length: Math.ceil(umsaetze.length / BUENDEL) }, (_, i) => i * BUENDEL)) {
    const buendel = umsaetze.slice(beginn, beginn + BUENDEL);
    const gesperrt = new Set<string>();
    for (const tag of new Set(buendel.map((u) => u.bookingDate))) if (await periodReported(db, tag)) gesperrt.add(tag);
    meldungen.push(...buendel.filter((u) => gesperrt.has(u.bookingDate)).map(gemeldet));
    gebucht.push(await versuche(buendel.filter((u) => !gesperrt.has(u.bookingDate))));
  }
  return { gebucht: gebucht.reduce((summe, n) => summe + n, 0), meldungen };
}
