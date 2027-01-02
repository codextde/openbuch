import { randomInt } from "node:crypto";
import { z } from "zod";
import { FiskalyAbgelehntError, type FiskalyZugang, fiskalyAnfrage, mitAnmeldung } from "./fiskaly-http.ts";
import { TseError } from "./schnittstelle.ts";

/*
 * Eine TSE bei fiskaly anlegen: TSS erzeugen, PIN setzen, in Betrieb nehmen. Jeder Schritt sieht zuerst nach, wie weit die
 * TSS ist; nach einem Abbruch geht es dort weiter, und es entsteht nie eine zweite, die der Inhaber bezahlen müsste.
 */

/** Anlegen und Personalisieren dauern bei fiskaly bis zu einer halben Minute */
const ZEITGRENZE = 90_000;

/** Ohne Zeichen, die sich beim Abschreiben verwechseln */
const ZEICHEN = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const zufallszeichen = (anzahl: number): string => Array.from({ length: anzahl }, () => ZEICHEN[randomInt(ZEICHEN.length)]).join("");

/** Führt `work` als Administrator der TSE aus und meldet ihn danach wieder ab */
export async function mitAdmin<T>(zugang: FiskalyZugang, tssId: string, work: (token: string, signal: AbortSignal) => Promise<T>): Promise<T> {
  const signal = AbortSignal.timeout(ZEITGRENZE);
  return mitAnmeldung(zugang, signal, async (token) => {
    await fiskalyAnfrage({ method: "POST", pfad: `/tss/${tssId}/admin/auth`, body: { admin_pin: zugang.adminPin }, token, signal });
    try {
      return await work(token, signal);
    } finally {
      await fiskalyAnfrage({ method: "POST", pfad: `/tss/${tssId}/admin/logout`, body: {}, token, signal }).catch(() => undefined);
    }
  });
}

const zustandSchema = z.object({ state: z.string() });

/**
 * Richtet die TSS ein, so weit noch nötig. `merke` speichert PUK und PIN, bevor der nächste Schritt sie braucht: fiskaly
 * zeigt die PUK nur, solange die TSS noch leer ist.
 */
export async function richteFiskalyEin(zugang: FiskalyZugang, tssId: string, merke: (zugang: FiskalyZugang) => Promise<void>): Promise<void> {
  const signal = AbortSignal.timeout(ZEITGRENZE);
  const pfad = `/tss/${tssId}`;
  const frage = (anfrage: { method?: "GET" | "PUT" | "PATCH"; pfad: string; body?: object }) =>
    mitAnmeldung(zugang, signal, (token) => fiskalyAnfrage({ ...anfrage, token, signal }));

  async function zustand(): Promise<string> {
    const antwort = await frage({ pfad }).catch((error: unknown) => {
      if (error instanceof FiskalyAbgelehntError && error.status === 404) return { state: "FEHLT" };
      throw error;
    });
    return zustandSchema.catch({ state: "unbekannt" }).parse(antwort).state;
  }

  /** Solange die TSS leer ist, nennt fiskaly bei jedem Anlegen dieselbe PUK */
  async function legeAn(): Promise<string> {
    const angelegt = z.object({ admin_puk: z.string().min(1) }).safeParse(await frage({ method: "PUT", pfad, body: {} }));
    if (!angelegt.success) throw new TseError("fiskaly hat beim Anlegen der TSE keine PUK genannt.");
    const puk = angelegt.data.admin_puk;
    await merke({ ...zugang, puk });
    await frage({ method: "PATCH", pfad, body: { state: "UNINITIALIZED" } });
    return puk;
  }

  async function nimmInBetrieb(puk: string | undefined): Promise<void> {
    if (!puk) throw new TseError("Die PUK dieser TSE fehlt. Leg eine neue an und schalte diese bei fiskaly ab.");
    await frage({ method: "PATCH", pfad: `${pfad}/admin`, body: { admin_puk: puk, new_admin_pin: zugang.adminPin } });
    await mitAdmin(zugang, tssId, (token) => fiskalyAnfrage({ method: "PATCH", pfad, body: { state: "INITIALIZED" }, token, signal }));
  }

  const bisher = await zustand();
  if (bisher === "INITIALIZED") return;
  if (!["FEHLT", "CREATED", "UNINITIALIZED"].includes(bisher))
    throw new TseError(`Diese TSE ist bei fiskaly im Zustand ${bisher} und lässt sich nicht einrichten.`);
  await nimmInBetrieb(bisher === "UNINITIALIZED" ? zugang.puk : await legeAn());
  if ((await zustand()) !== "INITIALIZED") throw new TseError("fiskaly hat die TSE noch nicht in Betrieb genommen. Versuch es gleich noch einmal.");
}
