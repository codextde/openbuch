import { browserspeicher } from "../speicher.ts";

/** Nach so vielen Minuten ohne Bedienung sperrt sich ein Browser mit eingeschalteter App-Sperre */
export const SPERRE_MINUTEN = 10;

/** Letzte Bedienung in Millisekunden, für alle Tabs dieses Browsers */
const SCHLUESSEL = "openbuch-bedienung";
const PAUSE_MS = SPERRE_MINUTEN * 60_000;

export const merkeBedienung = (jetzt = Date.now()) => browserspeicher.merke(SCHLUESSEL, String(jetzt));
export const zuLangeStill = () => Date.now() - (Number(browserspeicher.lies(SCHLUESSEL)) || 0) >= PAUSE_MS;

/** Meldet der Scanner bei jedem Foto: Löst die Kamera selbst aus, berührt minutenlang niemand den Bildschirm */
const FOTO = "openbuch-foto";
export const meldeFoto = () => dispatchEvent(new Event(FOTO));
/** Was als Bedienung zählt */
export const BEDIENUNG = ["pointerdown", "keydown", "scroll", FOTO];
