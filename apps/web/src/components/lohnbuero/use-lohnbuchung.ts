import { type LohnbueroZeile, lohnbueroSummen } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import type { getLohnbuchungFormular } from "../../server/functions/lohnbuero.ts";
import { zahltagFuerFn } from "../../server/functions/lohnbuero.ts";
import type { Uebernahme } from "./DateiDialog.tsx";
import { ausZeilen, type FormZeile, leereZeile, startZeilen, zuBuchen } from "./zeilen.ts";

export type FormularDaten = Awaited<ReturnType<typeof getLohnbuchungFormular>>;

/** Woher die Zeilen im Formular kommen; steht als Hinweis darüber */
export type Herkunft = { art: "vorlage"; monat: string } | { art: "datei"; name: string } | null;

/** Stand beim Öffnen: die zu korrigierende Buchung, sonst die Zeilen des letzten Monats, sonst die üblichen Zeilen ohne Betrag */
function anfang({ ersetzt, vorlage, kostenstellen }: FormularDaten) {
  const quelle: { zeilen: LohnbueroZeile[] } | null = ersetzt ?? vorlage.letzte;
  return {
    monat: ersetzt?.monat ?? vorlage.monat,
    zahltag: ersetzt?.zahltag ?? vorlage.zahltag,
    bezeichnung: ersetzt?.bezeichnung ?? "",
    herkunft: (!ersetzt && vorlage.letzte ? { art: "vorlage", monat: vorlage.letzte.monat } : null) as Herkunft,
    ...(quelle ? ausZeilen(quelle.zeilen, kostenstellen) : { zeilen: startZeilen(), fehlend: [] }),
  };
}

/** Eingaben des Formulars; das Absenden steht in LohnbuchungForm.tsx */
export function useLohnbuchung(data: FormularDaten) {
  const zahltagFuer = useServerFn(zahltagFuerFn);
  const [start] = useState(() => anfang(data));
  const [id] = useState(() => crypto.randomUUID());
  const [monat, setMonat] = useState(start.monat);
  const [zahltag, setZahltag] = useState(start.zahltag);
  const [zahltagVonHand, setZahltagVonHand] = useState(data.ersetzt !== null);
  const [bezeichnung, setBezeichnung] = useState(start.bezeichnung);
  const [grund, setGrund] = useState("");
  const [zeilen, setZeilen] = useState<FormZeile[]>(start.zeilen);
  const [fehlend, setFehlend] = useState(start.fehlend);
  const [herkunft, setHerkunft] = useState<Herkunft>(start.herkunft);
  const [quelle, setQuelle] = useState<"manuell" | "datev" | "csv">("manuell");
  const [importDatei, setImportDatei] = useState<File | null>(null);

  const monatWaehlen = (neu: string) => {
    setMonat(neu);
    if (zahltagVonHand || !neu) return;
    // Der Zahltag ist nur ein Vorschlag; ohne Antwort bleibt der bisherige stehen
    void zahltagFuer({ data: { monat: neu } })
      .then(setZahltag)
      .catch(() => {});
  };
  const naechsterKey = (bisher: readonly FormZeile[]) => Math.max(0, ...bisher.map((z) => z.key)) + 1;

  const gebucht = zuBuchen(zeilen, data.kostenstellen);
  return {
    id,
    monat,
    monatWaehlen,
    zahltag,
    setZahltag: (wert: string) => {
      setZahltag(wert);
      setZahltagVonHand(true);
    },
    bezeichnung,
    setBezeichnung,
    grund,
    setGrund,
    zeilen,
    fehlend,
    herkunft,
    quelle,
    importDatei,
    gebucht,
    summen: lohnbueroSummen(gebucht),
    aendern: (key: number, patch: Partial<FormZeile>) => setZeilen((bisher) => bisher.map((z) => (z.key === key ? { ...z, ...patch } : z))),
    entfernen: (key: number) => setZeilen((bisher) => bisher.filter((z) => z.key !== key)),
    hinzufuegen: (seite: FormZeile["seite"]) => setZeilen((bisher) => [...bisher, leereZeile(naechsterKey(bisher), seite)]),
    betraegeLeeren: () => {
      setZeilen((bisher) => bisher.map((z) => ({ ...z, betrag: "", ustBrutto: "" })));
      setHerkunft(null);
    },
    uebernehmen: (file: File, neu: Uebernahme) => {
      const gelesen = ausZeilen(neu.zeilen, data.kostenstellen, naechsterKey(zeilen));
      setZeilen(gelesen.zeilen);
      setFehlend(gelesen.fehlend);
      setQuelle(neu.quelle);
      setImportDatei(file);
      setHerkunft({ art: "datei", name: file.name });
      if (neu.monat && neu.monat !== monat) monatWaehlen(neu.monat);
    },
  };
}

export type LohnbuchungFormular = ReturnType<typeof useLohnbuchung>;
