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
const ANGABEN = ["stdin", "stdout", "-l", "deu+eng", "--psm", "6", "--dpi", "300", "tsv"];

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

/** Liest eine Seite; `ende` bricht ab, wenn niemand mehr auf die Antwort wartet */
function lesen(befehl: string, bild: Buffer, dauer: number, ende: AbortSignal): Promise<Antwort> {
  return new Promise((fertig) => {
    if (ende.aborted) return fertig(antwort(499, ""));
    const kind = execFile(
      befehl,
      ANGABEN,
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

export function texterkennung({ befehl = "tesseract", dauer = DAUER_MS } = {}): Server {
  const schlange = { ende: Promise.resolve(), wartende: 0 };

  function einreihen(bild: Buffer, ende: AbortSignal): Promise<Antwort> {
    if (schlange.wartende >= WARTENDE_HOECHSTENS) return Promise.resolve(antwort(503, "Gerade warten schon zu viele Seiten."));
    schlange.wartende++;
    const ergebnis = schlange.ende.then(() => lesen(befehl, bild, dauer, ende)).finally(() => schlange.wartende--);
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
