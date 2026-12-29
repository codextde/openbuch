import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { ssoFetch } from "../../lib/sso-erneuerung.ts";
import { inTeilenHochladen } from "../../lib/teil-upload-transfer.ts";
import { holeMailUnterlagen } from "../../server/functions/mail-zusatz.ts";

type Geladen = Awaited<ReturnType<typeof holeMailUnterlagen>>;
type Ziel = Parameters<typeof holeMailUnterlagen>[0]["data"];

export type MailZusatzStand = ReturnType<typeof useMailZusatz>;

/** Unterlagen des Kontakts und Dateien nur für diese E-Mail, die im Versandformular dazukommen */
export function useMailZusatz(kind: Ziel["kind"], id: string) {
  const hole = useServerFn(holeMailUnterlagen);
  const [geladen, setGeladen] = useState<Geladen>({ darf: false, unterlagen: [], geplant: [] });
  const [gewaehlt, setGewaehlt] = useState<string[]>([]);
  const [dateien, setDateien] = useState<File[]>([]);
  /** Schon hochgeladen: Scheitert der Versand, gehen sie beim nächsten Versuch nicht noch einmal über die Leitung */
  const uploads = useRef(new Map<File, string>());

  useEffect(() => {
    // let: false, sobald das Formular zu einem anderen Dokument gehört
    let aktiv = true;
    // Ohne die Unterlagen lässt sich trotzdem senden
    hole({ data: { kind, id } }).then(
      (stand) => {
        if (!aktiv) return;
        setGeladen(stand);
        setGewaehlt(stand.geplant);
      },
      () => null,
    );
    return () => {
      aktiv = false;
    };
  }, [hole, kind, id]);

  /** Lädt die eigenen Dateien hoch und nennt, was mitgeht */
  async function vorbereiten(): Promise<{ unterlagen: string[]; dateien: string[] }> {
    for (const datei of dateien) {
      if (!uploads.current.has(datei)) uploads.current.set(datei, await inTeilenHochladen(datei, ssoFetch));
    }
    return { unterlagen: gewaehlt, dateien: dateien.map((datei) => uploads.current.get(datei)!) };
  }

  return {
    ...geladen,
    gewaehlt,
    setGewaehlt,
    dateien,
    hinzufuegen: (neu: File[]) =>
      setDateien((alt) => [
        ...alt,
        ...neu.filter(
          (datei) => !alt.some(({ name, size, lastModified }) => name === datei.name && size === datei.size && lastModified === datei.lastModified),
        ),
      ]),
    entfernen: (datei: File) => setDateien((alt) => alt.filter((andere) => andere !== datei)),
    vorbereiten,
  };
}
