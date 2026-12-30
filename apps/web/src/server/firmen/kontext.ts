import { AsyncLocalStorage } from "node:async_hooks";

/*
 * Mehrere Firmen in einer Installation. Jede Firma hat ihre eigene Datenbank und ihr eigenes Verzeichnis für Belege; welche
 * gerade gilt, steht hier, je Anfrage und je Hintergrundlauf. `db`, `env()` und jeder Merker aus `jeFirma` richten sich danach,
 * deshalb nennt kein Modul die Firma selbst. Gibt es mehrere und ist keine gewählt, wirft jeder Zugriff, statt still die
 * erste zu nehmen.
 *
 * Die erste Firma ist die Datenbank aus DATABASE_URL, mit den Adressen und Dateien von vorher. Zugänge, Passwörter und
 * Sitzungen liegen, sobald es eine zweite gibt, in der Zentrale: einer eigenen Datenbank mit demselben Schema, ohne Buchhaltung.
 */

export interface Firma {
  /** 0 ist die Zentrale, 1 die Firma aus DATABASE_URL; Nummern werden nie neu vergeben */
  nr: number;
  /** Teil der Adresse: /f/<kennung>/… */
  kennung: string;
  name: string;
  farbe: string | null;
}

export const HAUPT_NR = 1;
export const ZENTRALE: Firma = { nr: 0, kennung: "zentrale", name: "Zentrale", farbe: null };
export const HAUPTFIRMA: Firma = { nr: HAUPT_NR, kennung: "firma-1", name: "", farbe: null };

interface Rahmen {
  firma: Firma;
  /** Anfang der Adressen dieser Anfrage, wenn er von dem der Firma abweicht: leer auf Seiten ohne Firma */
  pfad?: string;
}

/** Was je Firma einmal anläuft, etwa die Hintergrundjobs */
interface Starter {
  work: (firma: Firma) => void;
  laeuft: Set<number>;
}

interface Stand {
  rahmen: AsyncLocalStorage<Rahmen>;
  /** Alle Firmen, sobald es mehr als eine gibt; sonst null */
  firmen: readonly Firma[] | null;
  /** Firma eines Befehls auf der Kommandozeile (HABEN_FIRMA) */
  vorgabe: Firma | null;
  merker: Map<number, Record<string, unknown>>;
  starter: Starter[];
}

/** Prozessweit statt je Modul: Im Build bringen Nitro-Plugins und SSR-Bundle je eine eigene Kopie dieser Datei mit */
const STAND = Symbol.for("openbuch.firmen");
const prozessweit = globalThis as { [STAND]?: Stand };
prozessweit[STAND] ??= { rahmen: new AsyncLocalStorage<Rahmen>(), firmen: null, vorgabe: null, merker: new Map(), starter: [] };
const stand = prozessweit[STAND];

const OHNE_FIRMA = "Zugriff ohne gewählte Firma. Der Aufruf braucht inFirma, jeweilsFirma oder inZentrale (server/firmen/kontext.ts).";

export const mehrereFirmen = (): boolean => stand.firmen !== null;

/** Nur für das Verzeichnis (verzeichnis.ts) und Tests: ab hier gibt es diese Firmen, mit null nur die eine */
export function setzeFirmen(firmen: readonly Firma[] | null): void {
  stand.firmen = firmen;
  stand.starter.forEach(anlaufen);
}

export const setzeVorgabe = (firma: Firma | null): void => {
  stand.vorgabe = firma;
};

export const alleFirmen = (): readonly Firma[] => stand.firmen ?? [HAUPTFIRMA];

/** Die gewählte Firma; null, wenn es mehrere gibt und keine gewählt ist */
export function gewaehlteFirma(): Firma | null {
  if (!stand.firmen) return stand.rahmen.getStore()?.firma ?? HAUPTFIRMA;
  const firma = stand.rahmen.getStore()?.firma ?? stand.vorgabe;
  // Ein Hintergrundlauf kann älter sein als der Name im Verzeichnis
  return firma ? (stand.firmen.find(({ nr }) => nr === firma.nr) ?? firma) : null;
}

export function aktuelleFirma(): Firma {
  const firma = gewaehlteFirma();
  if (!firma) throw new Error(OHNE_FIRMA);
  return firma;
}

/** Betreff oder Titel, der auch außerhalb von OpenBuch zeigt, welche von mehreren Firmen gemeint ist */
export const mitFirmenname = (titel: string): string => (mehrereFirmen() ? `${aktuelleFirma().name}: ${titel}` : titel);

/** Ob gerade die Zentrale gilt, also Zugänge statt Buchhaltung */
export const istZentrale = (): boolean => mehrereFirmen() && aktuelleFirma().nr === ZENTRALE.nr;

export const pfadZu = (firma: Firma): string => (mehrereFirmen() && firma.nr !== ZENTRALE.nr ? `/f/${firma.kennung}` : "");

/** Anfang der Adressen dieser Anfrage; außerhalb einer Anfrage der der Firma, für Links in E-Mails */
export function firmenPfad(): string {
  if (!stand.firmen) return "";
  return stand.rahmen.getStore()?.pfad ?? pfadZu(aktuelleFirma());
}

export const inFirma = <T>(firma: Firma, work: () => T, pfad?: string): T => stand.rahmen.run({ firma, pfad }, work);

/** Zugänge, Passwörter und Sitzungen: mit mehreren Firmen in der Zentrale, sonst dort, wo sie immer lagen */
export function inZentrale<T>(work: () => T): T {
  if (!mehrereFirmen()) return work();
  // Ohne gewählte Firma, etwa auf der Anmeldeseite, bleiben die Adressen ohne Anfang
  return inFirma(ZENTRALE, work, stand.rahmen.getStore() ? firmenPfad() : "");
}

/** Für Läufe, die auch Zugänge betreffen: in der gewählten Firma, bei der ersten zusätzlich in der Zentrale */
export async function auchZentral<T>(work: () => Promise<T>): Promise<T[]> {
  const hier = await work();
  return mehrereFirmen() && aktuelleFirma().nr === HAUPT_NR ? [hier, await inZentrale(work)] : [hier];
}

/** Ob die Firma noch geführt wird; Hintergrundläufe einer archivierten setzen damit aus */
export const firmaAktiv = (): boolean => alleFirmen().some(({ nr }) => nr === aktuelleFirma().nr);

function anlaufen({ work, laeuft }: Starter): void {
  for (const firma of alleFirmen()) {
    if (laeuft.has(firma.nr)) continue;
    laeuft.add(firma.nr);
    inFirma(firma, () => work(firma));
  }
}

/** Führt `work` in jeder Firma einmal aus, auch in einer, die erst zur Laufzeit dazukommt; Timer darin gehören zu ihr */
export function fuerJedeFirma(work: (firma: Firma) => void): void {
  const starter: Starter = { work, laeuft: new Set() };
  stand.starter.push(starter);
  anlaufen(starter);
}

/** Nacheinander in jeder Firma; ein Fehler in einer hält die übrigen nicht auf */
export async function jeweilsFirma(work: (firma: Firma) => unknown, bei: (firma: Firma, error: unknown) => void = meldeFehler): Promise<void> {
  for (const firma of alleFirmen()) {
    try {
      await inFirma(firma, () => work(firma));
    } catch (error) {
      bei(firma, error);
    }
  }
}

const meldeFehler = (firma: Firma, error: unknown): void => console.error(`Firma ${firma.nr}:`, error);

/**
 * Merker im Speicher des Servers, je Firma einer: ein Zwischenspeicher, eine Warteschlange, „läuft gerade“. Liest und schreibt
 * sich wie das Objekt selbst. `merker.test.ts` meldet jeden Merker auf Modulebene, der ohne diese Hülle auskommt.
 */
export function jeFirma<T extends object>(neu: () => T): T {
  const haupt = neu();
  const andere = new Map<number, T>();
  const aktuell = (): T => {
    const { nr } = aktuelleFirma();
    if (nr === HAUPT_NR) return haupt;
    const vorhanden = andere.get(nr) ?? neu();
    andere.set(nr, vorhanden);
    return vorhanden;
  };
  return new Proxy(haupt, {
    get(_haupt, name) {
      const ziel = aktuell();
      const wert: unknown = Reflect.get(ziel, name, ziel);
      return typeof wert === "function" ? wert.bind(ziel) : wert;
    },
    set: (_haupt, name, wert) => Reflect.set(aktuell(), name, wert),
    has: (_haupt, name) => Reflect.has(aktuell(), name),
    deleteProperty: (_haupt, name) => Reflect.deleteProperty(aktuell(), name),
  });
}

/** Wie `globalThis` für Merker, die der Code dort ablegt; die erste Firma behält `globalThis` selbst */
export function firmenGlobal(): typeof globalThis {
  const { nr } = aktuelleFirma();
  if (nr === HAUPT_NR) return globalThis;
  const vorhanden = stand.merker.get(nr) ?? {};
  stand.merker.set(nr, vorhanden);
  return vorhanden as typeof globalThis;
}

/** Entfernte Firma: Was der Server von ihr noch im Speicher hält, geht mit; `jeFirma` räumt beim Neustart auf */
export const vergissMerker = (nr: number): void => {
  stand.merker.delete(nr);
};
