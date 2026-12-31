import { useCallback, useEffect, useRef, useState } from "react";
import { aendereSeiten, angefangeneBelege, halte, merkeSeite, type Seite, seitenVon } from "./ablage.ts";
import type { Besitzer } from "./einstellung.ts";
import { neueKennung } from "./kennung.ts";
import { vorschau } from "./verarbeiten.ts";

/** Eine Seite in der Durchsicht; `bild` ist das fertige Aussehen, sobald es gerechnet ist */
export type Blatt = Seite & { bild?: string };

const ohneFoto = ({ id, ecken, drehung, filter }: Seite) => ({ id, ecken, drehung, filter });

/**
 * Seiten des angefangenen Belegs. Mit `geraet` steht jede sofort auf dem Gerät und ist nach einem Absturz noch da; scheitert
 * das, etwa weil der Speicher voll ist, bleibt sie im Fenster, und `onSpeicherfehler` sagt es. Weiter geht es mit einem Beleg, den
 * kein anderes Fenster offen hat; `gesperrt` beginnt immer einen neuen.
 */
export function useSeiten(wer: Besitzer, geraet: boolean, gesperrt: boolean, onSpeicherfehler: () => void) {
  const [seiten, setSeiten] = useState<Blatt[]>([]);
  const [geladen, setGeladen] = useState(false);
  const stand = useRef<Blatt[]>([]);
  // Der Beleg dieses Fensters; `frei` gibt ihn her, sobald seine Seiten auf dem Gerät liegen können
  const beleg = useRef<{ id: string; frei?: () => void }>(null);
  beleg.current ??= { id: neueKennung() };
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
    async function fortsetzen() {
      for (const id of gesperrt ? [] : await angefangeneBelege(wer)) {
        const frei = await halte(id);
        if (!frei) continue;
        // Während des Wartens kann das andere Fenster ihn fertiggestellt haben
        const alte = await seitenVon(id);
        if (ende.signal.aborted || alte.length === 0) {
          frei();
          continue;
        }
        beleg.current = { id, frei };
        setze([...alte, ...stand.current]);
        for (const seite of alte) void rechne(seite);
        return;
      }
    }
    // In der Kette: Was die Kamera inzwischen aufnimmt, gehört zu dem Beleg, der hier weitergeht
    kette.current = kette.current
      .then(fortsetzen)
      .catch(() => fehler.current())
      .finally(() => !ende.signal.aborted && setGeladen(true));
    return () => ende.abort();
  }, []);
  // Beim Schließen erst, wenn das Letzte gespeichert ist
  useEffect(() => () => void kette.current.then(() => beleg.current?.frei?.()), []);

  /** Schreibt eine Seite aufs Gerät, an die Stelle, an der sie dann steht; bis dahin gelöschte nicht mehr */
  async function sichere(id: string) {
    const eigener = beleg.current!;
    eigener.frei ??= (await halte(eigener.id)) ?? undefined;
    const stelle = stand.current.findIndex((s) => s.id === id);
    const seite = stand.current[stelle];
    if (seite) await merkeSeite(wer, eigener.id, { ...ohneFoto(seite), foto: seite.foto }, stelle);
  }

  function hinzufuegen(neu: Seite) {
    setze([...stand.current, neu]);
    merke(() => sichere(neu.id));
    void rechne(neu);
  }

  function aendern(id: string, angaben: Partial<Pick<Seite, "ecken" | "drehung" | "filter">>) {
    const neu = stand.current.map((s) => (s.id === id ? { ...s, ...angaben } : s));
    setze(neu);
    merke(() => aendereSeiten(beleg.current!.id, stand.current.map(ohneFoto)));
    void rechne(neu.find((s) => s.id === id)!);
  }

  function ordnen(neu: Blatt[]) {
    for (const weg of stand.current) if (weg.bild && !neu.some((s) => s.id === weg.id)) URL.revokeObjectURL(weg.bild);
    setze(neu);
    merke(() => aendereSeiten(beleg.current!.id, stand.current.map(ohneFoto)));
  }

  /** Nach dem Fertigstellen: Die Ablage hat die Seiten schon mit dem Beleg getauscht */
  function vergessen() {
    for (const { bild } of stand.current) if (bild) URL.revokeObjectURL(bild);
    setze([]);
    beleg.current!.frei?.();
    beleg.current = { id: neueKennung() };
  }

  /** Beim Einschalten von „Ohne Netz scannen“ mitten im Beleg */
  const aufsGeraet = async () => {
    for (const { id } of stand.current) await sichere(id);
  };

  return {
    seiten,
    geladen,
    hinzufuegen,
    aendern,
    ordnen,
    vergessen,
    aufsGeraet,
    beleg: () => beleg.current!.id,
    vorhanden: () => stand.current.length > 0,
    gespeichert: () => kette.current,
  };
}
