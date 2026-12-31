import { constants } from "node:fs";
import { access, lstat, mkdir, open, readdir, realpath, rename } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { env } from "../../env.ts";
import { MAX_DOCUMENT_SIZE } from "../../grenzen.ts";
import { namensfolge, OrdnerError, type OrdnerDatei, type Quelle, uebersprungen } from "./quelle.ts";

/*
 * Ordner auf dem Server, nur unterhalb des Ordners, den der Betreiber mit OPENBUCH_BELEGORDNER freigibt. Symbolische Links zählen nicht:
 * weder als Datei noch auf dem Weg zum Ordner, sonst läse ein Link Dateien außerhalb, etwa die Schlüssel des Containers.
 */

/** So lange nach der letzten Änderung wartet OpenBuch: Der Scanner schreibt womöglich noch */
const RUHE_MS = 10_000;
/** Mehrere Firmen: Die Ordner der übrigen liegen hier, für die erste sind sie gesperrt (firmen/ablage.ts) */
const ANDERE_FIRMEN = "firmen";

const code = (error: unknown): string => (error as { code?: string } | null)?.code ?? "";

function meldung(error: unknown, ort: string): OrdnerError {
  if (error instanceof OrdnerError) return error;
  const grund: Record<string, string> = {
    ENOENT: `Den Ordner „${ort}“ gibt es nicht.`,
    EACCES: `OpenBuch darf in „${ort}“ nicht lesen oder schreiben. Gib dem Benutzer des Containers Rechte an dem Ordner.`,
    EPERM: `OpenBuch darf in „${ort}“ nicht lesen oder schreiben. Gib dem Benutzer des Containers Rechte an dem Ordner.`,
    EROFS: `„${ort}“ ist schreibgeschützt eingebunden. OpenBuch kann übernommene Dateien dort nicht verschieben.`,
    ENOTDIR: `„${ort}“ ist kein Ordner.`,
    ENOSPC: `Auf dem Laufwerk von „${ort}“ ist kein Platz mehr.`,
  };
  return new OrdnerError(grund[code(error)] ?? `„${ort}“ ließ sich nicht lesen (${code(error) || "unbekannter Fehler"}).`, { cause: error });
}

export const basisOrdner = (): string | null => env().OPENBUCH_BELEGORDNER ?? null;

/** Echter Pfad des Ordners; wirft, wenn er außerhalb des freigegebenen liegt oder über einen Link führt */
export async function ordnerPfad(unterordner: string): Promise<string> {
  const basis = basisOrdner();
  if (!basis) throw new OrdnerError("Auf diesem Server ist kein Belegordner freigegeben. Setz OPENBUCH_BELEGORDNER oder nimm WebDAV.");
  const teile = unterordner.split("/").filter(Boolean);
  if (isAbsolute(unterordner) || teile.some((teil) => teil === ".." || teil === "." || teil.includes("\\") || teil.includes("\0")))
    throw new OrdnerError("Der Ordner muss unter dem freigegebenen Ordner liegen.");
  if (teile[0]?.toLowerCase() === ANDERE_FIRMEN) throw new OrdnerError("Diesen Ordner nutzen weitere Firmen.");
  try {
    const wurzel = await realpath(basis);
    const gewuenscht = join(wurzel, ...teile);
    const echt = await realpath(gewuenscht);
    if (echt !== gewuenscht) throw new OrdnerError(`„${unterordner}“ führt über einen symbolischen Link. Nimm den Ordner selbst.`);
    if (!(await lstat(echt)).isDirectory()) throw new OrdnerError(`„${unterordner}“ ist kein Ordner.`);
    return echt;
  } catch (error) {
    throw meldung(error, unterordner || basis);
  }
}

/** Ordner zur Auswahl, zwei Ebenen tief, ohne versteckte und Links */
export async function unterordner(): Promise<string[]> {
  const wurzel = await ordnerPfad("");
  const ebene = async (pfad: string): Promise<string[]> =>
    (await readdir(pfad, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => join(pfad, e.name));
  const erste = (await ebene(wurzel)).filter((pfad) => relative(wurzel, pfad).toLowerCase() !== ANDERE_FIRMEN);
  const zweite = (await Promise.all(erste.map(ebene))).flat();
  return [...erste, ...zweite]
    .map((pfad) => relative(wurzel, pfad).split(sep).join("/"))
    .sort((a, b) => a.localeCompare(b, "de"))
    .slice(0, 500);
}

/** Öffnet ohne Links zu folgen und prüft an der offenen Datei, damit sie danach niemand austauscht */
async function lesenOhneLink(pfad: string): Promise<Uint8Array> {
  const datei = await open(pfad, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stand = await datei.stat();
    if (!stand.isFile()) throw new OrdnerError("ist keine Datei");
    if (stand.size > MAX_DOCUMENT_SIZE) throw new OrdnerError("ist größer als 20 MB");
    return new Uint8Array(await datei.readFile());
  } finally {
    await datei.close();
  }
}

export function lokaleQuelle({ adresse, ziel }: { adresse: string; ziel: string }, jetzt: () => number = Date.now): Quelle {
  const ort = adresse || "Belegordner";

  /** Legt den Unterordner an; ein Link an seiner Stelle führte die Dateien woandershin */
  async function zielordner(pfad: string): Promise<string> {
    const unter = join(pfad, ziel);
    await mkdir(unter).catch((error: unknown) => {
      if (code(error) !== "EEXIST") throw error;
    });
    if (!(await lstat(unter)).isDirectory()) throw new OrdnerError(`„${ziel}“ in „${ort}“ ist kein Ordner.`);
    return unter;
  }

  const kennzeichenVon = (stand: { size: number; mtimeMs: number }) => `${stand.size}-${Math.round(stand.mtimeMs)}`;

  async function freierName(unter: string, name: string): Promise<string> {
    // let: zählt, bis ein Name frei ist
    for (let nr = 1; ; nr++) {
      const kandidat = join(unter, namensfolge(name, nr));
      if (!(await lstat(kandidat).catch(() => null))) return kandidat;
    }
  }

  return {
    async liste() {
      try {
        const pfad = await ordnerPfad(adresse);
        const dateien = (await readdir(pfad, { withFileTypes: true })).filter((e) => e.isFile() && !uebersprungen(e.name));
        const gelesen = await Promise.all(
          dateien.map(async ({ name }): Promise<OrdnerDatei | null> => {
            const stand = await lstat(join(pfad, name)).catch(() => null);
            if (!stand?.isFile()) return null;
            return { name, groesse: stand.size, kennzeichen: kennzeichenVon(stand), frisch: jetzt() - stand.mtimeMs < RUHE_MS };
          }),
        );
        return gelesen.filter((d) => d !== null).sort((a, b) => a.name.localeCompare(b.name, "de"));
      } catch (error) {
        throw meldung(error, ort);
      }
    },
    async lesen(name) {
      return lesenOhneLink(join(await ordnerPfad(adresse), name));
    },
    async ablegen({ name, kennzeichen }) {
      try {
        const pfad = await ordnerPfad(adresse);
        const unter = await zielordner(pfad);
        const frei = await freierName(unter, name);
        if (kennzeichenVon(await lstat(join(pfad, name))) !== kennzeichen) return false;
        await rename(join(pfad, name), frei);
        return true;
      } catch (error) {
        throw meldung(error, ort);
      }
    },
  };
}

/** Prüft beim Speichern, ob OpenBuch lesen und verschieben kann */
export async function lokalPruefen(adresse: string): Promise<void> {
  const pfad = await ordnerPfad(adresse);
  await access(pfad, constants.R_OK | constants.W_OK | constants.X_OK).catch((error: unknown) => {
    throw meldung(error, adresse || "Belegordner");
  });
}
