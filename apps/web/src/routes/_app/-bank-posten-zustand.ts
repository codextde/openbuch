import { amountError, anteiligVerteilen, formatDecimal, formatEuro, parseEuro, verteilungsstand } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { suchePostenFn } from "../../server/functions/bank-abgleich.ts";
import type { Detail } from "./-bank-daten.ts";
import type { Aufrufe } from "./-bank-zuordnung-aufrufe.ts";

/*
 * Auswahl offener Posten am Bankumsatz: suchen, einen oder mehrere anhaken, je Posten den Teil der Zahlung und Skonto. Mit
 * einem Posten bucht der übliche Weg (`zuordnung` in -bank-zuordnung-buchung.ts), ab zwei die Sammelzuordnung.
 */

export type Posten = Detail["posten"]["treffer"][number];

export interface GewaehlterPosten {
  posten: Posten;
  /** Teil der Zahlung ohne Vorzeichen, wie eingegeben */
  betrag: string;
  /** Der Rest des Postens wird als Skonto ausgebucht */
  skonto: boolean;
}

type Umsatz = Pick<Detail["transaction"], "id" | "open" | "amount" | "bookingDate">;

export const postenSchluessel = (p: Pick<Posten, "type" | "id">) => `${p.type}:${p.id}`;

const gleicheRichtung = (umsatz: Umsatz, posten: Pick<Posten, "open">) => Math.sign(posten.open) === Math.sign(umsatz.amount);

/** Teil mit dem Vorzeichen auf dem Konto; null, wenn die Eingabe kein Betrag ist */
export function teilbetrag({ posten, betrag }: Pick<GewaehlterPosten, "posten" | "betrag">): number | null {
  const eingabe = parseEuro(betrag);
  return eingabe === null ? null : Math.sign(posten.open) * Math.abs(eingabe);
}

/** Skonto gibt es auf eine Rechnung ohne offene Korrektur und auf eine Ausgabe, beides in Euro */
export function skontoAngeboten(posten: Posten): boolean {
  if ((posten.currency ?? "EUR") !== "EUR") return false;
  if (posten.type === "invoice") return posten.open > 0 && (posten.openCorrections?.length ?? 0) === 0;
  return posten.type === "document" && posten.open < 0;
}

/** Die Stufe, deren Frist die Zahlung noch wahrt; ohne sie die nächste, damit die Zeile das Fristende nennen kann */
export const skontofrist = (posten: Posten, tag: string) => posten.skonto?.find((s) => tag <= s.paidBy) ?? null;

const summeVon = (gewaehlt: readonly GewaehlterPosten[]) => gewaehlt.reduce((s, g) => s + (teilbetrag(g) ?? 0), 0);

/**
 * Betrag eines Postens, wenn sein Rest Skonto wird: der Zahlbetrag der vereinbarten Stufe, sonst der offene Betrag minus das,
 * was die Auswahl zusammen zu viel hat. Bleibt beides ohne Ergebnis, gilt weiter, was dasteht.
 */
export function betragMitSkonto(umsatz: Umsatz, gewaehlt: readonly GewaehlterPosten[], posten: Posten): string | null {
  const frist = skontofrist(posten, umsatz.bookingDate);
  if (frist) return formatDecimal(frist.payable);
  const ganz = gewaehlt.map((g) => (g.posten === posten ? { ...g, betrag: formatDecimal(Math.abs(posten.open)) } : g));
  const stand = verteilungsstand(summeVon(ganz), umsatz.open);
  return stand.art === "zuViel" && stand.betrag < Math.abs(posten.open) ? formatDecimal(Math.abs(posten.open) - stand.betrag) : null;
}

/** Fehler je gewähltem Posten und für die Auswahl; nur ab zwei Posten */
export function postenFehler(umsatz: Umsatz, gewaehlt: readonly GewaehlterPosten[]): Record<string, string | null> {
  const stand = verteilungsstand(summeVon(gewaehlt), umsatz.open);
  const nurGegen = gewaehlt.every(({ posten }) => !gleicheRichtung(umsatz, posten));
  return {
    candidate: nurGegen
      ? "Wähle dazu einen Posten in Richtung der Zahlung."
      : stand.art === "zuViel"
        ? `Zusammen ${formatEuro(stand.betrag)} zu viel für diesen Umsatz.`
        : null,
    ...Object.fromEntries(
      gewaehlt.map((g) => {
        const teil = teilbetrag(g);
        const zuHoch = teil !== null && Math.abs(teil) > Math.abs(g.posten.open);
        return [
          `posten-${g.posten.id}`,
          teil === null
            ? amountError("den Betrag", 12_050)
            : teil === 0
              ? "Der Betrag darf nicht 0 sein."
              : zuHoch
                ? `Offen sind nur ${formatEuro(Math.abs(g.posten.open))}.`
                : g.skonto && teil === g.posten.open
                  ? "Für Skonto muss weniger gezahlt sein, als offen ist."
                  : null,
        ];
      }),
    ),
  };
}

function teilFuerServer(g: GewaehlterPosten) {
  const amount = teilbetrag(g)!;
  const skonto = g.skonto ? g.posten.open - amount : undefined;
  if (g.posten.type === "invoice") return { kind: "invoice" as const, invoiceId: g.posten.id, amount, skonto };
  if (g.posten.type === "document") return { kind: "document" as const, documentId: g.posten.id, amount, skonto };
  return { kind: "ustva" as const, vatReturnId: g.posten.id, amount };
}

interface Einzelwahl {
  setCandidate: (schluessel: string) => void;
  /** Der Posten selbst, falls ihn die Seite nicht mitgeladen hat */
  setGesucht: (posten: Posten) => void;
  setAmount: (betrag: string) => void;
}

/** Der beste Vorschlag ist angehakt, wenn jemand von ihm zur Auswahl wechselt */
function vorgewaehlt({ suggestions, posten }: Detail): GewaehlterPosten[] {
  const item = suggestions[0]?.item;
  if (!item) return [];
  const treffer = posten.treffer.find((p) => p.id === item.id) ?? { ...item, gesamt: null, gruende: suggestions[0]!.reasons };
  return [{ posten: treffer, betrag: formatDecimal(Math.abs(item.open)), skonto: false }];
}

export function usePostenWahl(detail: Detail, einzel: Einzelwahl) {
  const umsatz = detail.transaction;
  const [gewaehlt, setGewaehlt] = useState<GewaehlterPosten[]>(() => vorgewaehlt(detail));
  // Ein Posten allein in Gegenrichtung lässt sich nicht zuordnen; er wartet auf einen zweiten
  const mehrere = gewaehlt.length > 1 || (gewaehlt[0] !== undefined && !gleicheRichtung(umsatz, gewaehlt[0].posten));

  function setze(neu: GewaehlterPosten[]) {
    setGewaehlt(neu);
    const [erster] = neu;
    const allein = neu.length === 1 && erster && gleicheRichtung(umsatz, erster.posten) ? erster.posten : null;
    einzel.setCandidate(allein ? postenSchluessel(allein) : "");
    if (!allein) return;
    einzel.setGesucht(allein);
    einzel.setAmount(formatDecimal(Math.min(Math.abs(allein.open), Math.abs(umsatz.open))));
  }

  const aendere = (id: string, teil: Partial<GewaehlterPosten>) => setGewaehlt((alt) => alt.map((g) => (g.posten.id === id ? { ...g, ...teil } : g)));

  return {
    gewaehlt,
    mehrere,
    stand: verteilungsstand(summeVon(gewaehlt), umsatz.open),
    summe: summeVon(gewaehlt),
    /** Mehr als eine Aufhebung am Umsatz: Jeder Teil braucht dann seinen Bezug, das geht nur in der Aufteilung */
    nurAufteilen: mehrere && detail.reassignment.length > 0,
    knopf: detail.reassignment.length > 0 ? "Weiter zum Aufteilen" : `${gewaehlt.length} Posten zuordnen`,
    fehler: mehrere ? postenFehler(umsatz, gewaehlt) : {},
    umschalten(posten: Posten) {
      setze(
        gewaehlt.some((g) => g.posten.id === posten.id)
          ? gewaehlt.filter((g) => g.posten.id !== posten.id)
          : [...gewaehlt, { posten, betrag: formatDecimal(Math.abs(posten.open)), skonto: false }],
      );
    },
    setBetrag: (id: string, betrag: string) => aendere(id, { betrag }),
    setSkonto(posten: Posten, skonto: boolean) {
      const betrag = skonto ? betragMitSkonto(umsatz, gewaehlt, posten) : formatDecimal(Math.abs(posten.open));
      aendere(posten.id, { skonto, ...(betrag !== null && { betrag }) });
    },
    verteilen() {
      const teile = anteiligVerteilen(
        umsatz.open,
        gewaehlt.map((g) => g.posten),
      );
      if (teile) setGewaehlt(gewaehlt.map((g, i) => ({ ...g, betrag: formatDecimal(Math.abs(teile[i]!)), skonto: false })));
    },
    /** Zeilen für die Aufteilung: jeder gewählte Posten mit seinem Betrag, dazu eine für den Rest */
    alsZeilen(): { target: string; amount: number }[] {
      const zeilen = gewaehlt.map((g) => ({ target: postenSchluessel(g.posten), amount: teilbetrag(g) ?? g.posten.open }));
      const rest = umsatz.open - zeilen.reduce((s, zeile) => s + zeile.amount, 0);
      return rest === 0 ? zeilen : [...zeilen, { target: "", amount: rest }];
    },
    buchen:
      ({ ordneMehrereZuFn }: Pick<Aufrufe, "ordneMehrereZuFn">, partnerNumber: number | undefined) =>
      () =>
        ordneMehrereZuFn({ data: { transactionId: umsatz.id, offen: umsatz.open, partnerNumber, teile: gewaehlt.map(teilFuerServer) } }),
  };
}

export type PostenWahl = ReturnType<typeof usePostenWahl>;

/** Treffer zum Suchtext: ohne Text die mitgelieferten, sonst nach kurzer Tipp-Pause vom Server */
export function usePostenSuche(detail: Detail) {
  const [suche, setSuche] = useState("");
  const [stand, setStand] = useState({ zu: "", ergebnis: detail.posten, fehler: false });
  const sucheFn = useServerFn(suchePostenFn);
  const text = suche.trim();
  const transactionId = detail.transaction.id;
  useEffect(() => {
    if (!text) return;
    const vorbei = new AbortController();
    const uhr = setTimeout(() => {
      sucheFn({ data: { transactionId, suche: text } }).then(
        (ergebnis) => vorbei.signal.aborted || setStand({ zu: text, ergebnis, fehler: false }),
        () => vorbei.signal.aborted || setStand({ zu: text, ergebnis: { treffer: [], gesamt: 0 }, fehler: true }),
      );
    }, 200);
    return () => {
      clearTimeout(uhr);
      vorbei.abort();
    };
  }, [text, transactionId, sucheFn]);
  return text ? { suche, setSuche, ...stand, laedt: stand.zu !== text } : { suche, setSuche, ergebnis: detail.posten, fehler: false, laedt: false };
}
