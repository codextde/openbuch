import { errorMessage } from "../../lib/format.ts";
import { nichtErreichbar } from "../../lib/vorschau-render.ts";

/*
 * Kommt auf eine Anfrage an OpenBuch keine Antwort, weiß der Bildschirm nicht, ob sie ankam. Jede Anfrage der Kasse trägt ihre
 * Kennung, der Server führt sie nur einmal aus: Noch einmal geschickt schadet sie nie.
 */

/** Ein 502, 503 oder 504 als Text, den nichtErreichbar nicht kennt: leer oder nur mit der Nummer davor */
const NUR_STATUS = /^$|^\s*50[234]\b/;

/** So endet fetch ohne Antwort, mit einem englischen Text je Browser, oder mit der Fehlerseite des Proxys, solange OpenBuch neu startet */
const ohneAntwort = (error: unknown): boolean =>
  error instanceof TypeError || (error instanceof Error && (nichtErreichbar(error) || NUR_STATUS.test(error.message)));

const PAUSE = 1000;

/** Schickt dieselbe Anfrage ein zweites Mal, wenn auf die erste keine Antwort kam */
export async function mitZweitemVersuch<T>(anfrage: () => Promise<T>, pause = PAUSE): Promise<T> {
  try {
    return await anfrage();
  } catch (error) {
    if (!ohneAntwort(error)) throw error;
    await new Promise((weiter) => setTimeout(weiter, pause));
    return anfrage();
  }
}

/** Meldung für den Kassierer; `rat` sagt, was er tut, wenn OpenBuch nicht antwortet */
export const kassenfehler = (error: unknown, rat = "Tippe gleich noch einmal darauf, doppelt kassiert wird dabei nichts."): string =>
  ohneAntwort(error) ? `OpenBuch antwortet nicht. ${rat}` : errorMessage(error);

/** Für Dialoge, die ihren Fehler über useAction zeigen */
export const mitKassenfehler = <T>(anfrage: Promise<T>, rat?: string): Promise<T> =>
  anfrage.catch((error: unknown) => {
    throw new Error(kassenfehler(error, rat), { cause: error });
  });
