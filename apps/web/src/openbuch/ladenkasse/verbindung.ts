import { errorMessage } from "../../lib/format.ts";

/*
 * Kommt auf eine Anfrage an OpenBuch keine Antwort, weiß der Bildschirm nicht, ob sie ankam. Jede Anfrage der Kasse trägt ihre
 * Kennung, der Server führt sie nur einmal aus: Noch einmal geschickt schadet sie nie.
 */

/** So endet fetch ohne Antwort, mit einem englischen Text, der in jedem Browser anders lautet */
const ohneAntwort = (error: unknown): boolean => error instanceof TypeError;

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
