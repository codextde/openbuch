import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";

/*
 * Verbindet PDFs aus Typst zu einem und packt sie dabei: Typst schreibt den Strukturbaum für Screenreader unkomprimiert,
 * je Zelle einer Tabelle rund 290 Byte; bei einem Journal sind das 97 % der Datei. Hier stehen alle Objekte ohne eigene
 * Daten in komprimierten Objektströmen (ISO 32000-1, 7.5.7), was PDF/A-3 erlaubt. Der Strukturbaum bleibt vollständig:
 * Die Teile hängen nacheinander unter einem Dokument, jede Tabelle behält ihre Kopfzeile.
 *
 * Gelesen wird nur, was Typst schreibt: eine klassische Querverweistabelle, Objekte in der Reihenfolge ihrer Nummern,
 * bei Strömen /Length als erster Eintrag. Jeder Teil wird gleich geschrieben, im Speicher bleibt nur das Gepackte.
 */

/** Davon gibt es im Ergebnis je eines */
const KATALOG = 1;
const SEITEN = 2;
const STRUKTUR = 3;
const DOKUMENT = 4;
const INFO = 5;
const METADATEN = 6;
/** So viele Objekte packt ein Strom zusammen; ein Leser entpackt für ein Objekt immer den ganzen */
const JE_STROM = 500;

interface Objekt {
  nummer: number;
  /** Ohne „obj“ und „endobj“, bei Strömen nur das Verzeichnis */
  text: string;
  daten?: Uint8Array;
}

interface Anhang {
  id: string;
  info: number;
  objekte: Objekt[];
}

const verweise = (text: string): number[] => [...text.matchAll(/(\d+) 0 R/g)].map(([, n]) => Number(n));
const verweis = (text: string, name: string): number => Number(new RegExp(`/${name} (\\d+) 0 R`).exec(text)?.[1]);

function lies(pdf: Buffer): Anhang {
  const ende = pdf.toString("latin1", Math.max(0, pdf.length - 1024));
  const tabelle = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(ende)?.[1]);
  const kopf = /^xref\n0 (\d+)\n/.exec(pdf.toString("latin1", tabelle, tabelle + 32));
  const id = /\/ID \[\((.+?)\) \((.+?)\)\]/.exec(ende)?.[0];
  if (!kopf || !id) throw new Error("Das PDF eines Teils ist nicht so aufgebaut, wie Typst es schreibt.");
  const anzahl = Number(kopf[1]);
  const stelle = (n: number) => {
    const zeile = tabelle + kopf[0].length + n * 20;
    return n === anzahl ? tabelle : Number(pdf.toString("latin1", zeile, zeile + 10));
  };
  const objekte = Array.from({ length: anzahl - 1 }, (_, i): Objekt => {
    const nummer = i + 1;
    const ab = stelle(nummer) + `${nummer} 0 obj\n`.length;
    const text = pdf.toString("latin1", ab, stelle(nummer + 1));
    const laenge = /^<<\s+\/Length (\d+)/.exec(text)?.[1];
    if (laenge === undefined) return { nummer, text: text.slice(0, text.lastIndexOf("endobj")) };
    const daten = text.indexOf("\nstream\n");
    return { nummer, text: text.slice(0, daten), daten: pdf.subarray(ab + daten + 8, ab + daten + 8 + Number(laenge)) };
  });
  return { id, info: verweis(ende, "Info"), objekte };
}

/** Ende einer Zeichenkette, die bei ab mit „(“ beginnt; Klammern stehen paarweise darin oder mit „\“ davor */
function zeichenkettenEnde(text: string, ab: number): number {
  // let: offene Klammern beim Lesen von vorn
  let tiefe = 0;
  // let: Zeiger in den Text, hinter „\\“ springt er über ein Zeichen
  for (let i = ab; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "(") tiefe++;
    else if (text[i] === ")" && --tiefe === 0) return i + 1;
  }
  throw new Error("Eine Zeichenkette im PDF eines Teils endet nicht.");
}

/** So nennt Typst die Zellen einer Kopfzeile; in jedem Teil von vorn */
const KOPFZELLE = /^\((U\d+x\d+y\d+)\)$/;

/** Schreibt Verweise und die Namen der Kopfzellen um und lässt Leerraum weg, beides nicht in Zeichenketten */
function umschreiben(text: string, neu: (nummer: number) => number, teil: number): string {
  const stueck = /(\d+) 0 R|\(|\s+/g;
  const aus: string[] = [];
  // let: bis hierher ist der Text übernommen
  let ab = 0;
  // let: Zeichenketten überspringt die Suche, das kann matchAll nicht
  for (let treffer = stueck.exec(text); treffer; treffer = stueck.exec(text)) {
    aus.push(text.slice(ab, treffer.index));
    ab = treffer[0] === "(" ? zeichenkettenEnde(text, treffer.index) : stueck.lastIndex;
    if (treffer[1]) aus.push(`${neu(Number(treffer[1]))} 0 R`);
    else aus.push(treffer[0] === "(" ? text.slice(treffer.index, ab).replace(KOPFZELLE, `(T${teil}$1)`) : " ");
    stueck.lastIndex = ab;
  }
  return aus.join("") + text.slice(ab);
}

/** Zeilen einer Querverweistabelle wie in PNG als Abstand zur Zeile davor, so werden sie viel kleiner */
function alsAbstand(zeilen: Buffer, breite: number): Buffer {
  const aus = Buffer.alloc((zeilen.length / breite) * (breite + 1));
  zeilen.forEach((byte, i) => {
    const zeile = Math.floor(i / breite);
    if (i % breite === 0) aus[zeile * (breite + 1)] = 2;
    aus[i + zeile + 1] = byte - (i < breite ? 0 : zeilen[i - breite]!);
  });
  return aus;
}

export class PdfVerbund {
  private readonly stuecke: Buffer[] = [];
  private laenge = 0;
  private readonly hash = createHash("sha256");
  private naechste = METADATEN + 1;
  /** Je Objekt Art (1 in der Datei, 2 in einem Objektstrom), Stelle oder Strom, Platz im Strom */
  private readonly orte: [art: number, stelle: number, platz: number][] = [];
  private paket: { nummer: number; text: string }[] = [];
  /** Schriften und Farbprofile, die mehrere Teile gleich haben */
  private readonly bekannt = new Map<string, number>();
  private readonly seiten: number[] = [];
  private readonly kinder: number[] = [];
  private readonly elternbaum: string[] = [];
  private elternSchluessel = 0;
  private readonly kopfzellen: [name: string, nummer: number][] = [];
  private teile = 0;
  private erster: { id: string; katalog: string; info: string; struktur: string; dokument: string; metadaten: Objekt } | undefined;

  constructor() {
    this.schreibe(Buffer.from("%PDF-1.7\n%\x80\x80\x80\x80\n", "latin1"));
  }

  private schreibe(bytes: Buffer): void {
    this.stuecke.push(bytes);
    this.laenge += bytes.length;
    this.hash.update(bytes);
  }

  private einzeln(nummer: number, text: string, daten?: Uint8Array): void {
    this.orte[nummer] = [1, this.laenge, 0];
    this.schreibe(Buffer.from(`${nummer} 0 obj\n${text}${daten ? "\nstream\n" : ""}`, "latin1"));
    if (daten) this.schreibe(Buffer.from(daten));
    this.schreibe(Buffer.from(`${daten ? "\nendstream" : ""}\nendobj\n`, "latin1"));
  }

  private gepackt(nummer: number, eintraege: string, daten: Buffer): void {
    const klein = deflateSync(daten, { level: 9 });
    this.einzeln(nummer, `<< /Length ${klein.length} /Filter /FlateDecode ${eintraege} >>`, klein);
  }

  private packe(nummer: number, text: string): void {
    this.paket.push({ nummer, text });
    if (this.paket.length === JE_STROM) this.schliessePaket();
  }

  private schliessePaket(): void {
    if (this.paket.length === 0) return;
    const strom = this.naechste++;
    // let: wo das nächste Objekt im Strom beginnt
    let stelle = 0;
    const plaetze = this.paket.map(({ nummer, text }, platz) => {
      this.orte[nummer] = [2, strom, platz];
      const eintrag = `${nummer} ${stelle}`;
      stelle += text.length + 1;
      return eintrag;
    });
    const kopf = `${plaetze.join(" ")}\n`;
    const inhalt = Buffer.from(kopf + this.paket.map(({ text }) => `${text}\n`).join(""), "latin1");
    this.gepackt(strom, `/Type /ObjStm /N ${this.paket.length} /First ${kopf.length}`, inhalt);
    this.paket = [];
  }

  /** Nummer im Ergebnis je Objekt eines Teils; Gleiches steht nur einmal darin, 0 heißt: kommt nicht hinein */
  private nummern({ info, objekte }: Anhang, teil: number): number[] {
    // Die Farbangabe für PDF/A hängt am Katalog, und der kommt aus dem ersten Teil
    const farbangabe = verweis(objekte.find(({ text }) => text.includes("/Type /Catalog"))!.text, "OutputIntents");
    const doppelt = teil > 1 ? [farbangabe, ...verweise(objekte[farbangabe - 1]!.text)] : [];
    const neu: number[] = [];
    for (const { nummer, text, daten } of objekte) {
      const art = /\/Type \/(\w+)/.exec(text)?.[1];
      if (nummer === info) neu[nummer] = INFO;
      else if (art === "Catalog") neu[nummer] = KATALOG;
      else if (art === "Pages") neu[nummer] = SEITEN;
      else if (art === "StructTreeRoot") neu[nummer] = STRUKTUR;
      else if (art === "Metadata") neu[nummer] = METADATEN;
      else if (art === "StructElem" && text.includes("/S /Document")) neu[nummer] = DOKUMENT;
      else if (doppelt.includes(nummer)) neu[nummer] = 0;
      else neu[nummer] = daten ? this.strom(text, daten) : this.naechste++;
    }
    return neu;
  }

  private strom(text: string, daten: Uint8Array): number {
    const schluessel = createHash("sha256").update(text).update(daten).digest("base64");
    const schon = this.bekannt.get(schluessel);
    if (schon) return schon;
    const nummer = this.naechste++;
    this.bekannt.set(schluessel, nummer);
    this.einzeln(nummer, text, daten);
    return nummer;
  }

  /** Hängt das PDF eines Teils an, seine Seiten und im Strukturbaum seinen Inhalt */
  anfuegen(pdf: Uint8Array): void {
    const teil = ++this.teile;
    const anhang = lies(Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength));
    const neu = this.nummern(anhang, teil);
    const finde = (nummer: number) => anhang.objekte[neu.indexOf(nummer) - 1]!;
    const schreibeUm = (text: string) => umschreiben(text, (n) => neu[n]!, teil);

    for (const { nummer, text, daten } of anhang.objekte) {
      if (daten || neu[nummer]! <= METADATEN) continue;
      const seite = /\/Type \/Page\b/.test(text)
        ? text.replace(/\/StructParents (\d+)/, (_, n: string) => `/StructParents ${Number(n) + this.elternSchluessel}`)
        : text;
      this.packe(neu[nummer]!, schreibeUm(seite));
    }
    this.seiten.push(...verweise(finde(SEITEN).text).map((n) => neu[n]!));
    this.kinder.push(...verweise(/\/K \[(.*?)\]/s.exec(finde(DOKUMENT).text)?.[1] ?? "").map((n) => neu[n]!));
    const struktur = finde(STRUKTUR).text;
    for (const [, schluessel, n] of (/\/Nums \[(.*?)\]/s.exec(struktur)?.[1] ?? "").matchAll(/(\d+) (\d+) 0 R/g))
      this.elternbaum.push(`${Number(schluessel) + this.elternSchluessel} ${neu[Number(n)]} 0 R`);
    for (const [, name, n] of struktur.matchAll(/\((U\d+x\d+y\d+)\) (\d+) 0 R/g)) this.kopfzellen.push([`T${teil}${name}`, neu[Number(n)]!]);
    this.elternSchluessel += Number(/\/ParentTreeNextKey (\d+)/.exec(struktur)?.[1]);
    this.erster ??= {
      id: anhang.id,
      katalog: schreibeUm(finde(KATALOG).text),
      info: anhang.objekte[anhang.info - 1]!.text,
      struktur: schreibeUm(struktur),
      dokument: schreibeUm(finde(DOKUMENT).text),
      metadaten: finde(METADATEN),
    };
  }

  fertig(): Uint8Array {
    if (!this.erster) throw new Error("Ohne Teile entsteht kein PDF.");
    const { id, katalog, info, struktur, dokument, metadaten } = this.erster;
    this.packe(SEITEN, `<< /Type /Pages /Count ${this.seiten.length} /Kids [${this.seiten.map((n) => `${n} 0 R`).join(" ")}] >>`);
    this.packe(DOKUMENT, dokument.replace(/\/K \[.*?\]/, `/K [${this.kinder.map((n) => `${n} 0 R`).join(" ")}]`));
    const namen = this.kopfzellen.sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, n]) => `(${name}) ${n} 0 R`);
    this.packe(
      STRUKTUR,
      struktur
        .replace(/\/Nums \[.*?\]/, `/Nums [${this.elternbaum.join(" ")}]`)
        .replace(/\/Names \[.*?\]/, `/Names [${namen.join(" ")}]`)
        .replace(/\/ParentTreeNextKey \d+/, `/ParentTreeNextKey ${this.elternSchluessel}`),
    );
    this.schliessePaket();

    // Die Kennung steht für den Inhalt, hier für den aller Teile: dieselben Eingaben ergeben weiter dasselbe PDF
    const [, dokumentId, teilId] = /\((.+?)\) \((.+?)\)/.exec(id)!;
    const kennung = this.hash.copy().digest().subarray(0, 16).toString("base64");
    const xmp = Buffer.from(metadaten.daten!)
      .toString("utf8")
      .replaceAll(teilId!, kennung)
      .replace(/<xmpTPg:NPages>\d+</, `<xmpTPg:NPages>${this.seiten.length}<`);
    const xmpBytes = Buffer.from(xmp);
    this.einzeln(METADATEN, metadaten.text.replace(/\/Length \d+/, `/Length ${xmpBytes.length}`), xmpBytes);
    this.einzeln(INFO, info.trimEnd());
    this.einzeln(KATALOG, katalog.trimEnd());
    this.querverweise(`/Root ${KATALOG} 0 R /Info ${INFO} 0 R /ID [(${dokumentId}) (${kennung})]`);
    return Buffer.concat(this.stuecke);
  }

  private querverweise(eintraege: string): void {
    const nummer = this.naechste++;
    const beginn = this.laenge;
    this.orte[nummer] = [1, beginn, 0];
    const breite = 7;
    const zeilen = Buffer.alloc(this.naechste * breite);
    zeilen.writeUInt16BE(0xffff, 5);
    this.orte.forEach(([art, stelle, platz], n) => {
      zeilen[n * breite] = art;
      zeilen.writeUInt32BE(stelle, n * breite + 1);
      zeilen.writeUInt16BE(platz, n * breite + 5);
    });
    this.gepackt(
      nummer,
      `/Type /XRef /Size ${this.naechste} /W [1 4 2] /DecodeParms << /Predictor 12 /Columns ${breite} >> ${eintraege}`,
      alsAbstand(zeilen, breite),
    );
    this.schreibe(Buffer.from(`startxref\n${beginn}\n%%EOF\n`));
  }
}
