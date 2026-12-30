import { useCallback, useEffect, useRef, useState } from "react";
import { aendereSeiten, angefangeneSeiten, merkeSeite, type Seite } from "./ablage.ts";
import type { Besitzer } from "./einstellung.ts";
import { vorschau } from "./verarbeiten.ts";

/** Eine Seite in der Durchsicht; `bild` ist das fertige Aussehen, sobald es gerechnet ist */
export type Blatt = Seite & { bild?: string };

const ohneFoto = ({ id, ecken, drehung, filter }: Seite) => ({ id, ecken, drehung, filter });

/**
 * Seiten des angefangenen Belegs. Mit `geraet` steht jede sofort auf dem Gerät und ist nach einem Absturz noch da; scheitert
 * das, etwa weil der Speicher voll ist, bleibt sie im Fenster, und `onSpeicherfehler` sagt es.
 */
export function useSeiten(wer: Besitzer, geraet: boolean, onSpeicherfehler: () => void) {
  const [seiten, setSeiten] = useState<Blatt[]>([]);
  const [geladen, setGeladen] = useState(false);
  const stand = useRef<Blatt[]>([]);
  // Nacheinander: Eine Änderung darf ihr Foto nicht überholen
  const kette = useRef(Promise.resolve());
  const fehler = useRef(onSpeicherfehler);
  fehler.current = onSpeicherfehler;

  const setze = useCallback((neu: Blatt[]) => {
    stand.current = neu;
    setSeiten(neu);
  }, []);

  const merke = useCallback(
    (tun: () => Promise<void>) => {
      if (geraet) kette.current = kette.current.then(tun).catch(() => fehler.current());
    },
    [geraet],
  );

  const rechne = useCallback(
    async (seite: Blatt) => {
      const blob = await vorschau(seite).catch(() => null);
      const jetzt = stand.current.find((s) => s.id === seite.id);
      // Inzwischen geändert oder gelöscht: Das nächste Bild kommt schon
      if (!blob || !jetzt || jetzt.ecken !== seite.ecken || jetzt.drehung !== seite.drehung || jetzt.filter !== seite.filter) return;
      if (jetzt.bild) URL.revokeObjectURL(jetzt.bild);
      const bild = URL.createObjectURL(blob);
      setze(stand.current.map((s) => (s.id === seite.id ? { ...s, bild } : s)));
    },
    [setze],
  );

  // Geladen wird nur beim Öffnen; beim Einschalten von „Ohne Netz scannen“ liegt schon alles im Fenster
  // biome-ignore lint/correctness/useExhaustiveDependencies: läuft deshalb nur einmal
  useEffect(() => {
    if (!geraet) {
      setGeladen(true);
      return;
    }
    const ende = new AbortController();
    angefangeneSeiten(wer)
      .then((alte) => {
        if (ende.signal.aborted || alte.length === 0) return;
        setze([...alte, ...stand.current]);
        for (const seite of alte) void rechne(seite);
      })
      .catch(() => fehler.current())
      .finally(() => !ende.signal.aborted && setGeladen(true));
    return () => ende.abort();
  }, []);

  function hinzufuegen(neu: Seite) {
    const stelle = stand.current.length;
    setze([...stand.current, neu]);
    merke(() => merkeSeite(wer, neu, stelle));
    void rechne(neu);
  }

  function aendern(id: string, angaben: Partial<Pick<Seite, "ecken" | "drehung" | "filter">>) {
    const neu = stand.current.map((s) => (s.id === id ? { ...s, ...angaben } : s));
    setze(neu);
    merke(() => aendereSeiten(wer, neu.map(ohneFoto)));
    void rechne(neu.find((s) => s.id === id)!);
  }

  function ordnen(neu: Blatt[]) {
    for (const weg of stand.current) if (weg.bild && !neu.some((s) => s.id === weg.id)) URL.revokeObjectURL(weg.bild);
    setze(neu);
    merke(() => aendereSeiten(wer, neu.map(ohneFoto)));
  }

  /** Nach dem Fertigstellen: Die Ablage hat die Seiten schon mit dem Beleg getauscht */
  function vergessen() {
    for (const { bild } of stand.current) if (bild) URL.revokeObjectURL(bild);
    setze([]);
  }

  /** Beim Einschalten von „Ohne Netz scannen“ mitten im Beleg */
  const aufsGeraet = async () => {
    for (const [stelle, seite] of stand.current.entries()) await merkeSeite(wer, { ...ohneFoto(seite), foto: seite.foto }, stelle);
  };

  return { seiten, geladen, hinzufuegen, aendern, ordnen, vergessen, aufsGeraet, vorhanden: () => stand.current.length > 0, gespeichert: () => kette.current };
}
