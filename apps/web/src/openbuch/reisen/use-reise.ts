import { reiseAbrechnen, reiseHinweise, reiseProbleme } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { land } from "../../lib/land.ts";
import { getReiseUmfeld } from "../../server/functions/reisen.ts";
import { formularVon, kopieVon, leeresFormular, type ReiseFormular, reiseVon, tageAnpassen, type Vorgaben } from "./zustand.ts";
import type { getReiseFormular } from "../../server/functions/reisen.ts";

export type Formulardaten = Awaited<ReturnType<typeof getReiseFormular>>;
export type Umfeld = Awaited<ReturnType<typeof getReiseUmfeld>>;

function anfang(data: Formulardaten & Vorgaben, kopie: boolean): ReiseFormular {
  const eingabe = data.vorhanden?.eingabe;
  if (!eingabe) return leeresFormular(data);
  return kopie ? kopieVon(eingabe, data.today) : formularVon(eingabe);
}

const WARTEN_MS = 350;

/** Belege, Fahrten und frühere Reisen zum Zeitraum; lädt nach, wenn sich Person, Ziel oder Tage ändern */
function useUmfeld(f: ReiseFormular): Umfeld | null {
  const laden = useServerFn(getReiseUmfeld);
  const [umfeld, setUmfeld] = useState<Umfeld | null>(null);
  const { id, reisender, employeeId, gbrPartnerNumber, name, ziel, beginn, ende } = f;
  useEffect(() => {
    if (!beginn || ende < beginn) return;
    const frage = { id, reisender, employeeId, gbrPartnerNumber, name, ziel, beginn, ende };
    const lauf = { gilt: true };
    const uhr = setTimeout(() => {
      // Ohne Antwort bleibt der letzte Stand; der Server prüft beim Buchen noch einmal
      laden({ data: frage }).then(
        (antwort) => lauf.gilt && setUmfeld(antwort),
        () => undefined,
      );
    }, WARTEN_MS);
    return () => {
      lauf.gilt = false;
      clearTimeout(uhr);
    };
  }, [laden, id, reisender, employeeId, gbrPartnerNumber, name, ziel, beginn, ende]);
  return umfeld;
}

const ZEITRAUM: readonly (keyof ReiseFormular)[] = ["beginn", "ende", "ohneUebernachtung"];

export function useReise(data: Formulardaten, kopie: boolean) {
  const [f, setF] = useState(() => anfang(data, kopie));
  const umfeld = useUmfeld(f);
  /** Ändert Felder; mit den Tagen der Reise wächst oder schrumpft die Liste der Reisetage */
  const aendern = (teil: Partial<ReiseFormular>) =>
    setF((alt) => {
      const neu = { ...alt, ...teil };
      // Ein Beginn hinter dem Ende zieht das Ende mit, sonst wäre die Reise bis zur nächsten Eingabe leer
      const passend = teil.beginn && neu.ende < teil.beginn ? { ...neu, ende: teil.beginn } : neu;
      return ZEITRAUM.some((feld) => feld in teil) ? tageAnpassen(passend) : passend;
    });
  const reise = useMemo(() => reiseVon(f), [f]);
  const abrechnung = useMemo(() => reiseAbrechnen(reise, new Map(umfeld?.schon ?? []), land.kilometergeld), [reise, umfeld]);
  const belege = umfeld?.belege ?? data.vorhanden?.belege ?? [];
  const hotelbeleg = belege.some((b) => b.unterkunft && f.belege.some((x) => x.documentId === b.documentId));
  return {
    ...{ f, aendern, umfeld, reise, abrechnung, belege },
    probleme: reiseProbleme(reise, land.kilometergeld),
    hinweise: reiseHinweise(reise, abrechnung, hotelbeleg),
  };
}

export type ReiseZustand = ReturnType<typeof useReise>;
