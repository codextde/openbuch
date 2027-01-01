/*
 * Flickergrafik für chipTAN optisch: Die Bank schickt Start-Code und Datenelemente als Text (Challenge HHD_UC), der TAN-Generator liest
 * sie als Bytes mit Längen und Prüfsumme vom Bildschirm. Aufbau nach „HHD-Erweiterung für unidirektionale Kopplung“ V1.4 vom
 * 07.05.2010, B.2 (https://sources.debian.org/data/main/h/hbci4java/3.1.29%2Bdfsg-1%2Bdeb10u1/docs/tan_hhd_uc_v14.pdf); HHD 1.3 hat zwei
 * statt drei Stellen Gesamtlänge und keine Steuerbytes.
 */

interface Bauart {
  hhd: "1.3" | "1.4";
  /** Stellen der Gesamtlänge und der Länge eines Datenelements */
  gesamt: number;
  element: number;
}

/** Einzelne Banken schreiben auch die Länge der Datenelemente mit drei Stellen */
const BAUARTEN: readonly Bauart[] = [
  { hhd: "1.4", gesamt: 3, element: 2 },
  { hhd: "1.4", gesamt: 3, element: 3 },
  { hhd: "1.3", gesamt: 2, element: 2 },
];

interface Teile {
  bauart: Bauart;
  steuerbytes: number[];
  startcode: string;
  elemente: string[];
}

const hex = (zahl: number, stellen = 2) => zahl.toString(16).toUpperCase().padStart(stellen, "0");

/** Zerlegt den Text nach einer Bauart; null, wenn die Längen nicht aufgehen */
function zerlegt(code: string, bauart: Bauart): Teile | null {
  if (Number(code.slice(0, bauart.gesamt)) !== code.length - bauart.gesamt) return null;
  // let: Leseposition im Text, sie wandert mit jedem Feld weiter
  let stelle = bauart.gesamt;
  const nimm = (laenge: number) => {
    stelle += laenge;
    return code.slice(stelle - laenge, stelle);
  };
  const laengenfeld = Number.parseInt(nimm(2), 16);
  if (Number.isNaN(laengenfeld)) return null;
  const steuerbytes: number[] = [];
  // Bit 7: Ein Steuerbyte folgt, wieder mit Bit 7 für das nächste
  if (bauart.hhd === "1.4" && laengenfeld & 0x80)
    do {
      const byte = Number.parseInt(nimm(2), 16);
      if (Number.isNaN(byte)) return null;
      steuerbytes.push(byte);
    } while (steuerbytes.at(-1)! & 0x80);
  const startcode = nimm(laengenfeld & 0x3f);
  const elemente: string[] = [];
  while (stelle < code.length && elemente.length < 3) {
    const laenge = nimm(bauart.element);
    if (!/^\d+$/.test(laenge) || stelle + Number(laenge) > code.length) return null;
    elemente.push(nimm(Number(laenge)));
  }
  return /^\d+$/.test(startcode) && stelle === code.length ? { bauart, steuerbytes, startcode, elemente } : null;
}

/** Ziffern je zwei in ein Byte, eine ungerade mit F aufgefüllt; alles andere als ASCII */
function feld(text: string): { daten: string; ascii: boolean } {
  if (/^\d*$/.test(text)) return { daten: text.length % 2 === 1 ? `${text}F` : text, ascii: false };
  return { daten: [...text].map((zeichen) => hex(zeichen.charCodeAt(0))).join(""), ascii: true };
}

const quersumme = (zahl: number) => Math.floor(zahl / 10) + (zahl % 10);

/** Luhn über die Daten ohne Längenfelder: jede zweite Stelle doppelt, ein Halbbyte zählt mit seinem Wert (C = 12) */
function luhn(daten: string): number {
  const summe = [...daten].reduce((s, zeichen, i) => {
    const wert = Number.parseInt(zeichen, 16);
    return s + (i % 2 === 1 ? quersumme(2 * wert) : wert);
  }, 0);
  return (10 - (summe % 10)) % 10;
}

function bytes({ bauart, steuerbytes, startcode, elemente }: Teile): string {
  const laenge = (daten: string, ascii: boolean) => {
    const anzahl = daten.length / 2;
    if (!ascii) return hex(anzahl);
    return bauart.hhd === "1.4" ? hex(anzahl | 0x40) : `1${hex(anzahl, 1)}`;
  };
  const start = feld(startcode);
  const steuer = steuerbytes.map((byte) => hex(byte)).join("");
  const felder = elemente.map(feld);
  const kopf = hex((start.daten.length / 2) | (steuerbytes.length > 0 ? 0x80 : 0)) + steuer + start.daten;
  const inhalt = kopf + felder.map((f) => laenge(f.daten, f.ascii) + f.daten).join("");
  // Die Gesamtlänge zählt das Prüfbyte am Ende mit
  const mitLaenge = hex(inhalt.length / 2 + 1) + inhalt;
  const xor = [...mitLaenge].reduce((x, zeichen) => x ^ Number.parseInt(zeichen, 16), 0);
  return mitLaenge + hex(luhn(steuer + start.daten + felder.map((f) => f.daten).join("")), 1) + hex(xor, 1);
}

/** Bytes der Flickergrafik als Hex-Text; null, wenn die Bank keinen Flickercode geschickt hat (photoTAN, chipTAN manuell) */
export function flickercode(hhduc: string | undefined): string | null {
  const code = hhduc?.trim() ?? "";
  if (!/^[\x20-\x7e]{8,200}$/.test(code)) return null;
  for (const bauart of BAUARTEN) {
    const teile = zerlegt(code, bauart);
    if (teile) return bytes(teile);
  }
  return null;
}

/** Ältere Verfahren schicken den Flickercode im Text der Anfrage, zwischen CHLGUC mit vier Stellen Länge und CHLGTEXT mit vier Stellen */
export function flickercodeImText(challenge: string): { code: string | null; text: string } {
  const [ganz, code] = /CHLGUC\s*\d{4}(.+?)CHLGTEXT\d{4}/s.exec(challenge) ?? [];
  return ganz && code ? { code: flickercode(code), text: challenge.replace(ganz, "").trim() } : { code: null, text: challenge };
}
