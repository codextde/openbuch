import { UserError } from "../errors.ts";

/** Postgres: Verklemmung, nicht gleichzeitig ausführbar, Sperre nicht bekommen. Die Transaktion ist dann ganz zurückgenommen */
const KONFLIKT = ["40P01", "40001", "55P03"];

/** Trifft eine Transaktion auf eine andere an denselben Zeilen, sagt eine Meldung, was zu tun ist, statt des Fehlers der Datenbank */
export async function mitSperrkonflikt<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const { code, cause } = error as { code?: string; cause?: { code?: string } };
    if (!KONFLIKT.includes(cause?.code ?? code ?? "")) throw error;
    throw new UserError("Daran wird gerade noch an anderer Stelle gebucht. Geändert ist nichts. Lade die Seite neu und versuche es noch einmal.", {
      cause: error,
    });
  }
}
