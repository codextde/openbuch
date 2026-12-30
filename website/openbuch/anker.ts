/** Anker wie auf der gebauten Seite (@speicherstadt/docs, Option anchors: "unicode"), auch für die Tests der App ohne die Pakete der Website */

const OHNE_AUSZEICHNUNG: readonly [RegExp, string][] = [
  [/!\[[^\]]*\]\([^)]*\)/g, ""],
  [/\[([^\]]*)\]\([^)]*\)/g, "$1"],
  [/<[^>]+>/g, ""],
  [/`|\*+|__/g, ""],
];

export function anker(ueberschrift: string, vergeben: ReadonlySet<string> = new Set()): string {
  const text = OHNE_AUSZEICHNUNG.reduce((stand, [muster, ersatz]) => stand.replace(muster, ersatz), ueberschrift);
  const stamm = text
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\- ]/gu, "")
    .replaceAll(" ", "-");
  const frei = (nummer: number): string => (vergeben.has(`${stamm}_${nummer}`) ? frei(nummer + 1) : `${stamm}_${nummer}`);
  return vergeben.has(stamm) ? frei(1) : stamm;
}

/** Überschriften einer Markdown-Datei mit Stufe, Text und Anker, ohne Code und Front Matter */
export function ueberschriften(markdown: string): { stufe: number; text: string; id: string }[] {
  const koerper = markdown.replace(/^---\r?\n[\s\S]*?\n---\r?\n/, "").replace(/^ *(`{3,}|~{3,})[\s\S]*?^ *\1 *$/gm, "");
  const vergeben = new Set<string>();
  return [...koerper.matchAll(/^(#{1,6}) +(.+?)\s*(?:\{([^{}]*)\})?\s*$/gm)].map(([, zeichen, text, angaben]) => {
    const id = /#([^\s}]+)/.exec(angaben ?? "")?.[1] ?? anker(text!, vergeben);
    vergeben.add(id);
    return { stufe: zeichen!.length, text: text!, id };
  });
}

/** Alles, worauf ein Link in dieser Datei zeigen kann: Überschriften und eigene Anker im HTML */
export function sprungziele(markdown: string): Set<string> {
  return new Set([...ueberschriften(markdown).map(({ id }) => id), ...[...markdown.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id!)]);
}
