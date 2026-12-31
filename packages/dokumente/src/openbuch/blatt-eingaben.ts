import { type Blatt, BLATT_GRENZEN, blattZahl, DEFAULT_BLATT, LOGO_SIZES, type LogoSize, SCHRIFT_BEREICHE } from "@haben/core";

/* Was die Feinheiten des Blatts (packages/core/src/openbuch/blatt.ts) der Vorlage mitgeben: `look` und die Zeile über den Folgeseiten */

/** Größte Maße des Logos in mm: S, M oder L, mit eigener Größe in Prozent von M */
export function logoMasse(size: LogoSize, blatt: Blatt = DEFAULT_BLATT): { height: number; width: number } {
  const prozent = blattZahl(blatt, "logoProzent");
  if (prozent === null) return LOGO_SIZES[size];
  const zehntel = (wert: number) => Math.round((wert * prozent) / 10) / 10;
  return { height: zehntel(LOGO_SIZES.m.height), width: zehntel(LOGO_SIZES.m.width) };
}

/** Ränder oben und unten neben dem Briefpapier; leer, solange keiner gesetzt ist */
export function blattRaender(blatt: Blatt = DEFAULT_BLATT): object {
  const [oben, textAb, erste, folge] = (["randObenFolge", "textAb", "randUnten", "randUntenFolge"] as const).map((key) => blattZahl(blatt, key));
  const unten = erste ?? BLATT_GRENZEN.randUnten.leer;
  return {
    ...(oben === null ? {} : { marginTop: oben }),
    ...(textAb === null ? {} : { contentTop: textAb }),
    ...(erste === null && folge === null ? {} : { marginBottom: unten, marginBottomNext: folge ?? unten }),
  };
}

/** Felder von look, die von den Vorgaben des Layouts abweichen; ohne eigene Wahl leer, bis auf keepRows */
export function blattLook(blatt: Blatt = DEFAULT_BLATT): object {
  const links = blattZahl(blatt, "anschriftLinks");
  const oben = blattZahl(blatt, "anschriftOben");
  const type = SCHRIFT_BEREICHE.flatMap((bereich) => {
    const { groesse, schnitt } = blatt.schrift[bereich];
    return groesse === 100 && schnitt === "layout" ? [] : [[bereich, { size: groesse, weight: schnitt }] as const];
  });
  return {
    keepRows: blatt.zusammenhalten,
    ...(blatt.seitenzahl === "rechts" ? {} : { pageNumber: blatt.seitenzahl }),
    ...(links === null ? {} : { addressLeft: links }),
    ...(oben === null ? {} : { addressTop: oben }),
    ...(type.length === 0 ? {} : { type: Object.fromEntries(type) }),
  };
}

/** Der Kopf der Folgeseite ist eine Zeile; auf der ersten Seite steht alles ungekürzt */
const gekuerzt = (text: string, zeichen: number) => (text.length > zeichen ? `${[...text].slice(0, zeichen - 1).join("")}…` : text);

/** „Rechnung 2026-001 · Muster GmbH“ über jeder Folgeseite */
export function folgekopfZeile(data: object, blatt: Blatt = DEFAULT_BLATT): { followHeader?: string } {
  const { docTitle, recipient } = data as { docTitle?: unknown; recipient?: unknown };
  if (!blatt.folgekopf || typeof docTitle !== "string") return {};
  const kunde: unknown = Array.isArray(recipient) ? recipient[0] : undefined;
  return { followHeader: [gekuerzt(docTitle, 60), gekuerzt(typeof kunde === "string" ? kunde : "", 50)].filter(Boolean).join(" · ") };
}
