import { execFile } from "node:child_process";
import { createServer, type IncomingMessage, type Server } from "node:http";

/*
 * Texterkennung als HTTP-Dienst: `POST /seite` nimmt das Bild einer Seite (JPEG oder PNG) und antwortet mit der Tabelle
 * von Tesseract (`tsv`: jedes Wort mit seiner Lage in Pixeln), `GET /gesund` sagt, ob der Dienst läuft. Er liest eine
 * Seite nach der anderen, speichert nichts und schreibt nichts über den Inhalt ins Log. Die App ruft ihn auf
 * (apps/web/src/server/modules/textebene/openbuch/ocr-dienst.ts); nach außen gehört er nicht.
 */

const PORT = 8080;
const BILD_HOECHSTENS = 40 * 1024 * 1024;
const TABELLE_HOECHSTENS = 20 * 1024 * 1024;
/** Eine dichte Seite braucht auf einem kleinen Rechner um 20 Sekunden */
const DAUER_MS = 120_000;
const WARTENDE_HOECHSTENS = 4;
/**
 * 6: die Seite als ein Block, Zeile für Zeile. Mit 3 sucht Tesseract erst Spalten und verwirft dabei die schmale mit den
 * Beträgen rechts auf Kassenbons und kurzen Rechnungen ganz (deploy/tests/texterkennung.sh). 300 dpi: So rechnet die App
 * die Seiten, ein Foto nennt keine Auflösung
 */
const ALS_BLOCK = "6";
/** 1: erst die Richtung der Schrift suchen, dann Spalten. Nur so wird eine Seite gelesen, die auf der Seite oder auf dem Kopf liegt */
const MIT_RICHTUNG = "1";
const angaben = (modus: string) => ["stdin", "stdout", "-l", "deu+eng", "--psm", modus, "--dpi", "300", "tsv"];

/*
 * Wie sicher Tesseract war, in Prozent. Gemessen: aufrecht 90 bis 95, ein unscharfes Foto 54, in der falschen Richtung
 * gelesen 24 bis 58.
 */
/** Ab hier im Mittel gilt die Seite als richtig herum gelesen */
const SICHER_AB = 70;
/** Darunter im Mittel ist kein Wort zu gebrauchen: Die Seite bleibt ohne Text, statt mit erfundenen Wörtern in der Suche */
const LESBAR_AB = 50;
/** Dazwischen bleiben nur Wörter, die für sich sicher genug sind */
const WORT_AB = 60;

type Antwort = { status: number; text: string };
const antwort = (status: number, text: string): Antwort => ({ status, text });

/** Das Bild der Anfrage; null, wenn es zu groß ist */
async function bildVon(anfrage: IncomingMessage): Promise<Buffer | null> {
  const teile: Buffer[] = [];
  const stand = { bytes: 0 };
  for await (const teil of anfrage as AsyncIterable<Buffer>) {
    stand.bytes += teil.byteLength;
    if (stand.bytes > BILD_HOECHSTENS) return null;
    teile.push(teil);
  }
  return Buffer.concat(teile);
}

/** Spalten der Tabelle: Ebene (5 ist ein Wort) zuerst, Sicherheit und Text zuletzt */
function wortIn(zeile: string): { sicherheit: number; text: string } | null {
  const spalten = zeile.split("\t");
  const text = spalten.slice(11).join(" ").trim();
  return spalten[0] === "5" && text ? { sicherheit: Number(spalten[10]), text } : null;
}
const woerterIn = (tabelle: string) => tabelle.split("\n").flatMap((zeile) => wortIn(zeile) ?? []);

function sicherheit(tabelle: string): number {
  const woerter = woerterIn(tabelle);
  return woerter.length === 0 ? 0 : woerter.reduce((summe, wort) => summe + wort.sicherheit, 0) / woerter.length;
}

/** Wie viel sicher gelesen ist. Das Mittel allein zöge drei gute Wörter einer fast ganz gelesenen Seite vor */
const sichereZeichen = (tabelle: string) => woerterIn(tabelle).reduce((summe, wort) => summe + (wort.sicherheit >= SICHER_AB ? wort.text.length : 0), 0);

function ohneUnsinn(tabelle: string): string {
  const mittel = sicherheit(tabelle);
  if (mittel >= SICHER_AB) return tabelle;
  const ab = mittel < LESBAR_AB ? Number.POSITIVE_INFINITY : WORT_AB;
  return tabelle
    .split("\n")
    .filter((zeile) => (wortIn(zeile)?.sicherheit ?? ab) >= ab)
    .join("\n");
}

/** Liest eine Seite einmal; `ende` bricht ab, wenn niemand mehr auf die Antwort wartet */
function lesen(befehl: string, modus: string, bild: Buffer, dauer: number, ende: AbortSignal): Promise<Antwort> {
  return new Promise((fertig) => {
    if (ende.aborted) return fertig(antwort(499, ""));
    const kind = execFile(
      befehl,
      angaben(modus),
      { timeout: dauer, killSignal: "SIGKILL", maxBuffer: TABELLE_HOECHSTENS, signal: ende, encoding: "utf8" },
      (fehler, tabelle) => {
        if (!fehler) return fertig(antwort(200, tabelle));
        if (fehler.killed) return fertig(antwort(504, "Die Seite brauchte zu lange."));
        // Kein Speicher oder kein Platz für einen weiteren Prozess: Gelesen hat die Seite niemand, die App fragt später wieder
        if ((fehler as NodeJS.ErrnoException).syscall?.startsWith("spawn")) return fertig(antwort(503, "Tesseract ließ sich nicht starten."));
        fertig(antwort(typeof fehler.code === "number" ? 422 : 500, "Die Seite ließ sich nicht lesen."));
      },
    );
    // Endet Tesseract vor dem letzten Byte, meldet schon der Rückruf oben den Fehler
    kind.stdin?.on("error", () => undefined);
    kind.stdin?.end(bild);
  });
}

/** Beide Läufe teilen sich `dauer`: Die App wartet nicht länger */
async function seiteLesen(befehl: string, bild: Buffer, dauer: number, ende: AbortSignal): Promise<Antwort> {
  const bis = Date.now() + dauer;
  const erste = await lesen(befehl, ALS_BLOCK, bild, dauer, ende);
  if (erste.status !== 200 || sicherheit(erste.text) >= SICHER_AB) return erste;
  const zweite = await lesen(befehl, MIT_RICHTUNG, bild, Math.max(1, bis - Date.now()), ende);
  if (zweite.status === 503) return zweite;
  const besser = zweite.status === 200 && sichereZeichen(zweite.text) > sichereZeichen(erste.text) ? zweite : erste;
  return antwort(200, ohneUnsinn(besser.text));
}

export function texterkennung({ befehl = "tesseract", dauer = DAUER_MS } = {}): Server {
  const schlange = { ende: Promise.resolve(), wartende: 0 };

  function einreihen(bild: Buffer, ende: AbortSignal): Promise<Antwort> {
    if (schlange.wartende >= WARTENDE_HOECHSTENS) return Promise.resolve(antwort(503, "Gerade warten schon zu viele Seiten."));
    schlange.wartende++;
    const ergebnis = schlange.ende.then(() => seiteLesen(befehl, bild, dauer, ende)).finally(() => schlange.wartende--);
    schlange.ende = ergebnis.then(() => undefined);
    return ergebnis;
  }

  async function bearbeiten(anfrage: IncomingMessage, ende: AbortSignal): Promise<Antwort> {
    if (anfrage.method === "GET" && anfrage.url === "/gesund") return antwort(200, "ok");
    if (anfrage.method !== "POST" || anfrage.url !== "/seite") return antwort(404, "Nicht gefunden.");
    const bild = await bildVon(anfrage);
    if (!bild) return antwort(413, "Das Bild ist zu groß.");
    if (bild.byteLength === 0) return antwort(400, "Das Bild fehlt.");
    return einreihen(bild, ende);
  }

  return createServer((anfrage, ausgabe) => {
    const ende = new AbortController();
    ausgabe.on("close", () => ende.abort());
    void bearbeiten(anfrage, ende.signal)
      .catch(() => antwort(400, "Die Anfrage brach ab."))
      .then(({ status, text }) => {
        ausgabe.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...(status === 413 && { Connection: "close" }) });
        ausgabe.end(text);
      });
  });
}

if (import.meta.main) {
  const server = texterkennung().listen(PORT, () => console.log(`Texterkennung bereit, Port ${PORT}`));
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => server.close(() => process.exit(0)));
}
