import { closeSync, openSync, writeSync } from "node:fs";
import type { Ecken } from "../src/openbuch/scanner/geometrie.ts";
import { testFoto } from "../src/openbuch/scanner/test-foto.ts";

const BREITE = 480;
const HOEHE = 640;
const JE_SEKUNDE = 10;
const ecken = (z: number[]) => [0, 2, 4, 6].map((i) => ({ x: z[i]!, y: z[i + 1]! })) as Ecken;

/** Zwei verschiedene Belege: ein schräges A4-Blatt und ein schmaler Bon */
const BLATT = ecken([0.2, 0.14, 0.82, 0.1, 0.9, 0.86, 0.12, 0.88]);
const BON = ecken([0.3, 0.06, 0.68, 0.08, 0.7, 0.94, 0.28, 0.92]);
const DANEBEN = ecken([2, 2, 3, 2, 3, 3, 2, 3]);

/**
 * Bild der Kamera für Chromium (`--use-file-for-fake-video-capture`, YUV4MPEG2), es läuft in einer Schleife: leerer Tisch,
 * Blatt, leerer Tisch, Bon. Jede Phase ist lang genug, damit der Scanner von selbst auslöst.
 */
export function schreibeKamerabild(datei: string): void {
  const f = openSync(datei, "w");
  writeSync(f, `YUV4MPEG2 W${BREITE} H${HOEHE} F${JE_SEKUNDE}:1 Ip A1:1 C420mpeg2\n`);
  const farbe = new Uint8Array((BREITE * HOEHE) / 2).fill(128);
  for (const [lage, sekunden] of [
    [DANEBEN, 1],
    [BLATT, 4],
    [DANEBEN, 1],
    [BON, 4],
  ] as const) {
    const { daten } = testFoto({ groesse: { breite: BREITE, hoehe: HOEHE }, ecken: lage });
    const helligkeit = Uint8Array.from({ length: BREITE * HOEHE }, (_, i) => 16 + (daten[i * 4]! * 219) / 255);
    for (let n = 0; n < sekunden * JE_SEKUNDE; n++) {
      writeSync(f, "FRAME\n");
      writeSync(f, helligkeit);
      writeSync(f, farbe);
    }
  }
  closeSync(f);
}
