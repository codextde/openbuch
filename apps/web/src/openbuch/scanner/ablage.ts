import type { Filter } from "./bild.ts";
import { type Besitzer, gehoert } from "./einstellung.ts";
import type { Drehung, Ecken } from "./geometrie.ts";

/*
 * Was der Scanner auf dem Gerät aufbewahrt, bis es hochgeladen ist: Seiten eines angefangenen Belegs und fertige Belege in
 * der Reihe. Alles steht verschlüsselt in IndexedDB und überlebt damit das Beenden des Browsers. Der Schlüssel bleibt im
 * selben Browser und ist nicht auslesbar: Er schützt Dateien, die jemand vom Gerät kopiert, nicht das entsperrte Telefon.
 *
 * Nie verloren, nie doppelt: Ein fertiger Beleg wechselt in einer einzigen Transaktion von den Seiten in die Reihe und
 * verlässt sie erst, wenn der Server ihn bestätigt hat. Bricht etwas dazwischen ab, geht er noch einmal hin, mit derselben
 * Kennung und denselben Bytes, und der Server legt ihn nicht zweimal an (routes/api/belege/scan.ts).
 *
 * Alle Firmen und Zugänge eines Browsers teilen sich diese Ablage. Jeder Satz nennt deshalb seinen Besitzer. Auch zwei Fenster
 * scannen gleichzeitig: Jede Seite nennt ihren Beleg, und an einem Beleg arbeitet nur das Fenster, das ihn hält (`halte`).
 */

/** Eine aufgenommene Seite: das Foto bleibt, wie es war, Zuschnitt und Filter sind Angaben dazu */
export interface Seite {
  id: string;
  foto: Blob;
  ecken: Ecken;
  drehung: Drehung;
  filter: Filter;
}

/** Ein fertiger Beleg in der Reihe, ohne seine Datei */
export interface Wartender extends Besitzer {
  id: string;
  name: string;
  erstellt: number;
  seiten: number;
  groesse: number;
  /** Warum er zuletzt nicht angenommen wurde; ohne Grund wartet er nur auf eine Verbindung */
  fehler?: string;
}

interface Verschluesselt {
  iv: Uint8Array<ArrayBuffer>;
  daten: ArrayBuffer;
}
type SeitenSatz = Omit<Seite, "foto"> & Verschluesselt & Besitzer & { beleg: string; stelle: number; typ: string };
type WartenderSatz = Wartender & Verschluesselt;

const DATENBANK = "openbuch-scanner";
const SEITEN = "seiten";
const REIHE = "reihe";
const SCHLUESSEL = "schluessel";

const fertig = <T>(anfrage: IDBRequest<T>) =>
  new Promise<T>((ok, fehler) => {
    anfrage.onsuccess = () => ok(anfrage.result);
    anfrage.onerror = () => fehler(anfrage.error ?? new Error("Speicher des Browsers"));
  });

/** Erst `complete` heißt gespeichert; ein voller Speicher bricht die Transaktion noch nach dem letzten `put` ab */
const abgeschlossen = (tx: IDBTransaction) =>
  new Promise<void>((ok, fehler) => {
    tx.oncomplete = () => ok();
    tx.onabort = () => fehler(tx.error ?? new Error("Speicher des Browsers"));
  });

// let: eine Verbindung für alle Zugriffe, neu geöffnet, wenn der Browser sie trennt
let offen: Promise<IDBDatabase> | undefined;

function datenbank(): Promise<IDBDatabase> {
  offen ??= new Promise<IDBDatabase>((ok, fehler) => {
    const anfrage = indexedDB.open(DATENBANK, 1);
    anfrage.onupgradeneeded = () => {
      for (const name of [SEITEN, REIHE, SCHLUESSEL]) anfrage.result.createObjectStore(name, name === SCHLUESSEL ? {} : { keyPath: "id" });
    };
    anfrage.onerror = () => fehler(anfrage.error ?? new Error("Speicher des Browsers"));
    anfrage.onsuccess = () => {
      // iOS trennt die Verbindung, wenn die App lange im Hintergrund lag; der nächste Zugriff öffnet sie neu
      anfrage.result.onclose = () => {
        offen = undefined;
      };
      ok(anfrage.result);
    };
  }).catch((fehler: unknown) => {
    offen = undefined;
    throw fehler;
  });
  return offen;
}

/** Schreibt und wartet, bis der Browser die Daten wirklich gesichert hat, nicht nur das Betriebssystem */
async function schreibe(speicher: string[], tun: (tx: IDBTransaction) => unknown): Promise<void> {
  const tx = (await datenbank()).transaction(speicher, "readwrite", { durability: "strict" });
  const ende = abgeschlossen(tx);
  tun(tx);
  await ende;
}

async function lies<T>(speicher: string, abfrage: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return fertig(abfrage((await datenbank()).transaction(speicher).objectStore(speicher)));
}

async function schluessel(): Promise<CryptoKey> {
  const vorhanden = await lies<CryptoKey | undefined>(SCHLUESSEL, (s) => s.get(1));
  if (vorhanden) return vorhanden;
  const neu = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  // Legt ein zweiter Tab ihn gleichzeitig an, gilt der erste: `add` scheitert beim zweiten, und beide lesen denselben
  await schreibe([SCHLUESSEL], (tx) => tx.objectStore(SCHLUESSEL).add(neu, 1)).catch(() => {});
  return (await lies<CryptoKey | undefined>(SCHLUESSEL, (s) => s.get(1))) ?? neu;
}

async function verschluesselt(bytes: ArrayBuffer): Promise<Verschluesselt> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, daten: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await schluessel(), bytes) };
}

const entschluesselt = async ({ iv, daten }: Verschluesselt) => crypto.subtle.decrypt({ name: "AES-GCM", iv }, await schluessel(), daten);

const KANAL = "openbuch-scanner";

/** Sagt anderen Tabs, der App und dem Service Worker, dass sich die Reihe geändert hat */
function melde(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const kanal = new BroadcastChannel(KANAL);
  kanal.postMessage("reihe");
  kanal.close();
}

/** Ruft `tun` bei jeder Änderung der Reihe auf, auch durch den Service Worker; gibt das Abmelden zurück */
export function beiAenderung(tun: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const kanal = new BroadcastChannel(KANAL);
  kanal.onmessage = tun;
  return () => kanal.close();
}

/** So lange wartet ein Fenster auf einen Beleg, den ein anderes gerade erst freigibt, etwa beim Neuladen */
const FREIGABE_MS = 1000;

/** Hält einen angefangenen Beleg für dieses Fenster und gibt die Freigabe zurück; `null`, wenn ein anderes ihn offen hat */
export function halte(beleg: string): Promise<(() => void) | null> {
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise((ok) => {
    const bis = AbortSignal.timeout(FREIGABE_MS);
    navigator.locks.request(`openbuch-scanner-beleg-${beleg}`, { signal: bis }, () => new Promise<void>((frei) => ok(frei))).catch(() => ok(null));
  });
}

/** Seiten eines angefangenen Belegs: Stehen sie hier, kann der Browser jederzeit beendet werden */
export async function merkeSeite({ konto, firma }: Besitzer, beleg: string, { foto, ...seite }: Seite, stelle: number): Promise<void> {
  const satz: SeitenSatz = { ...seite, konto, firma, beleg, stelle, typ: foto.type, ...(await verschluesselt(await foto.arrayBuffer())) };
  await schreibe([SEITEN], (tx) => tx.objectStore(SEITEN).put(satz));
}

/** Zuschnitt, Drehung, Filter und Reihenfolge ändern sich ohne neues Foto */
export async function aendereSeiten(beleg: string, seiten: Omit<Seite, "foto">[]): Promise<void> {
  const vorhanden = await seitenSaetze(beleg);
  await schreibe([SEITEN], (tx) => {
    const speicher = tx.objectStore(SEITEN);
    for (const satz of vorhanden) {
      const stelle = seiten.findIndex((s) => s.id === satz.id);
      const neu = seiten[stelle];
      if (neu) speicher.put({ ...satz, ecken: neu.ecken, drehung: neu.drehung, filter: neu.filter, stelle });
      else speicher.delete(satz.id);
    }
  });
}

const alleSeiten = () => lies<SeitenSatz[]>(SEITEN, (s) => s.getAll());
const seitenSaetze = async (beleg: string) => (await alleSeiten()).filter((satz) => satz.beleg === beleg).sort((a, b) => a.stelle - b.stelle);

/** Belege, zu denen hier Seiten liegen, auch solche, an denen gerade ein anderes Fenster arbeitet */
export const angefangeneBelege = async (wer: Besitzer): Promise<string[]> => [
  ...new Set((await alleSeiten()).filter((satz) => gehoert(satz, wer)).map(({ beleg }) => beleg)),
];

export async function seitenVon(beleg: string): Promise<Seite[]> {
  return Promise.all(
    (await seitenSaetze(beleg)).map(async (satz) => ({
      id: satz.id,
      foto: new Blob([await entschluesselt(satz)], { type: satz.typ }),
      ecken: satz.ecken,
      drehung: satz.drehung,
      filter: satz.filter,
    })),
  );
}

/** Fertige Belege, die auf den Server warten: auf dem Gerät oder, ohne „Ohne Netz scannen“, nur im offenen Fenster */
export interface Reihe {
  /** Stellt den fertigen Beleg an und verwirft im selben Zug die Seiten, aus denen er entstand (`beleg`): entweder beides oder nichts */
  ein(wartender: Wartender, datei: Uint8Array<ArrayBuffer>, beleg?: string): Promise<void>;
  /** In der Folge, in der gescannt wurde; auch Belege anderer Zugänge und Firmen auf diesem Gerät */
  wartende(): Promise<Wartender[]>;
  datei(id: string): Promise<Uint8Array<ArrayBuffer> | null>;
  vermerke(id: string, fehler: string): Promise<void>;
  entferne(id: string): Promise<void>;
}

const nachAlter = (a: Wartender, b: Wartender) => a.erstellt - b.erstellt;

export const reiheAufDemGeraet: Reihe = {
  async ein(wartender, datei, beleg) {
    const [seiten, inhalt] = await Promise.all([beleg ? seitenSaetze(beleg) : [], verschluesselt(datei.buffer)]);
    const satz: WartenderSatz = { ...wartender, ...inhalt };
    const verwerfen = (tx: IDBTransaction) => {
      for (const { id } of seiten) tx.objectStore(SEITEN).delete(id);
    };
    await schreibe([SEITEN, REIHE], (tx) => {
      tx.objectStore(REIHE).put(satz);
      verwerfen(tx);
    }).catch(async () => {
      // Speicher voll: Die Fotos sind viel größer als das PDF. Ohne sie ist Platz, und das PDF steht hier noch bereit
      await schreibe([SEITEN], verwerfen);
      await schreibe([REIHE], (tx) => tx.objectStore(REIHE).put(satz));
    });
    melde();
  },
  async wartende() {
    const saetze = await lies<WartenderSatz[]>(REIHE, (s) => s.getAll());
    return saetze.map(({ iv: _iv, daten: _daten, ...wartender }) => wartender).sort(nachAlter);
  },
  async datei(id) {
    const satz = await lies<WartenderSatz | undefined>(REIHE, (s) => s.get(id));
    return satz ? new Uint8Array(await entschluesselt(satz)) : null;
  },
  async vermerke(id, fehler) {
    const satz = await lies<WartenderSatz | undefined>(REIHE, (s) => s.get(id));
    if (!satz || satz.fehler === fehler) return;
    await schreibe([REIHE], (tx) => tx.objectStore(REIHE).put({ ...satz, fehler }));
    melde();
  },
  async entferne(id) {
    await schreibe([REIHE], (tx) => tx.objectStore(REIHE).delete(id));
    melde();
  },
};

export function reiheImFenster(): Reihe {
  const reihe = new Map<string, { wartender: Wartender; datei: Uint8Array<ArrayBuffer> }>();
  return {
    ein: async (wartender, datei) => void reihe.set(wartender.id, { wartender, datei }),
    wartende: async () => [...reihe.values()].map(({ wartender }) => wartender).sort(nachAlter),
    datei: async (id) => reihe.get(id)?.datei ?? null,
    async vermerke(id, fehler) {
      const satz = reihe.get(id);
      if (satz) reihe.set(id, { ...satz, wartender: { ...satz.wartender, fehler } });
    },
    entferne: async (id) => void reihe.delete(id),
  };
}

/** Nach dem Ausschalten: verwirft angefangene Seiten dieses Besitzers; liegt danach nichts mehr da, auch den Schlüssel */
export async function raeumeAblage(wer: Besitzer): Promise<void> {
  const [seiten, reihe] = await Promise.all([alleSeiten(), lies<WartenderSatz[]>(REIHE, (s) => s.getAll())]);
  await schreibe([SEITEN, SCHLUESSEL], (tx) => {
    for (const satz of seiten) if (gehoert(satz, wer)) tx.objectStore(SEITEN).delete(satz.id);
    if ([...seiten, ...reihe].every((satz) => gehoert(satz, wer))) tx.objectStore(SCHLUESSEL).clear();
  });
}
