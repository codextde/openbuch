import { EXPENSE_CATEGORIES, formatEuro, parseEuro, type ZuwendungArt, zuwendungsarten } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type KeyboardEvent, useCallback, useEffect, useId, useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { addZuwendung, getZuwendungen, removeZuwendung } from "../../server/functions/zuwendungen.ts";
import { Field } from "../Field.tsx";
import { Icon } from "../Icon.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

type Daten = Awaited<ReturnType<typeof getZuwendungen>>;
type Zeile = Daten["zeilen"][number];

const TITEL: Record<ZuwendungArt, string> = { geschenk: "Wer hat das Geschenk bekommen?", mitarbeiter: "Welche Mitarbeiter haben das bekommen?" };

/**
 * Empfänger je Beleg mit Geschenken oder freiwilligen Leistungen: OpenBuch zählt je Person zusammen und warnt über der
 * Freigrenze (packages/core/src/zuwendungen.ts). Steht im Belegformular, speichert aber für sich; an der Buchung ändert sich
 * nichts.
 */
export function BelegEmpfaenger({
  documentId,
  kategorien,
  gebucht,
  readOnly,
}: {
  documentId: string;
  /** Kategorien der Positionen, wie sie im Formular stehen */
  kategorien: readonly string[];
  gebucht: boolean;
  readOnly: boolean;
}) {
  const laden = useServerFn(getZuwendungen);
  const [daten, setDaten] = useState<Daten | null>(null);
  const [ladefehler, setLadefehler] = useState<string | null>(null);
  const arten = zuwendungsarten(kategorien);
  const noetig = arten.length > 0;
  const holen = useCallback(async () => {
    try {
      setDaten(await laden({ data: documentId }));
      setLadefehler(null);
    } catch (error) {
      setLadefehler((error as Error).message);
    }
  }, [laden, documentId]);
  useEffect(() => {
    if (noetig) void holen();
  }, [noetig, holen]);

  if (!noetig) return null;
  if (ladefehler) return <p className="banner banner-danger">{ladefehler}</p>;
  if (!daten) return null;
  return arten.map((art) => {
    const zeilen = daten.zeilen.filter((zeile) => zeile.art === art);
    if (readOnly && zeilen.length === 0) return null;
    return (
      <Karte
        key={art}
        art={art}
        documentId={documentId}
        daten={daten}
        zeilen={zeilen}
        geschenkBis={kategorien.includes("geschenke")}
        gebucht={gebucht}
        readOnly={readOnly}
        neuLaden={holen}
      />
    );
  });
}

function Karte(props: {
  art: ZuwendungArt;
  documentId: string;
  daten: Daten;
  zeilen: Zeile[];
  /** Dieser Beleg steht in „Geschenke bis 50 €“ */
  geschenkBis: boolean;
  gebucht: boolean;
  readOnly: boolean;
  neuLaden: () => Promise<void>;
}) {
  const { art, documentId, daten, zeilen, geschenkBis, gebucht, readOnly, neuLaden } = props;
  const { zeitraum, grenze } = daten.arten[art];
  const { notice, busy, run } = useAction();
  const entfernen = useServerFn(removeZuwendung);
  const loeschen = (zeile: Zeile) =>
    void run(async () => {
      await entfernen({ data: { id: zeile.id } });
      await neuLaden();
    }, `${zeile.empfaenger} entfernt.`);
  return (
    <fieldset className="card empfaenger" style={{ margin: 0 }}>
      <legend className="card-legend">{TITEL[art]}</legend>
      <p className="small muted">
        {art === "geschenk"
          ? `Bis ${formatEuro(grenze)} je Person und Wirtschaftsjahr sind Geschenke abziehbar. OpenBuch zählt für ${zeitraum} zusammen.`
          : `Bis ${formatEuro(grenze)} je Person und Monat bleiben Sachbezüge lohnsteuerfrei. OpenBuch zählt für ${zeitraum} zusammen. Eine Betriebsfeier zählt nicht dazu, trag sie hier nicht ein.`}
      </p>
      {zeilen.length > 0 && (
        <ul className="empfaenger-liste">
          {zeilen.map((zeile) => (
            <li key={zeile.id}>
              <div className="empfaenger-zeile">
                <span className="empfaenger-name">{zeile.empfaenger}</span>
                <span className="amount">{formatEuro(zeile.betrag)}</span>
                {!readOnly && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    aria-label={`${zeile.empfaenger} entfernen`}
                    disabled={busy}
                    onClick={() => loeschen(zeile)}
                  >
                    <Icon name="trash" />
                  </button>
                )}
              </div>
              <Summe zeile={zeile} zeitraum={zeitraum} geschenkBis={geschenkBis} gebucht={gebucht} />
            </li>
          ))}
        </ul>
      )}
      {!readOnly && <Neu art={art} documentId={documentId} brutto={art === "mitarbeiter" || daten.brutto} namen={daten.arten[art].namen} neuLaden={neuLaden} />}
      <NoticeBanner notice={notice} />
    </fieldset>
  );
}

/** Was die Person im Zeitraum zusammen bekommen hat; über der Freigrenze, was daraus folgt */
function Summe({ zeile, zeitraum, geschenkBis, gebucht }: { zeile: Zeile; zeitraum: string; geschenkBis: boolean; gebucht: boolean }) {
  const { zusammen, grenze, weitere, art } = zeile;
  const summe = `${formatEuro(zusammen)} in ${zeitraum}`;
  if (zusammen <= grenze) return weitere.length > 0 && <p className="small muted">Zusammen {summe}</p>;
  if (art === "mitarbeiter")
    return (
      <p className="small empfaenger-warnung">
        <Icon name="alert" size={16} />
        <span>
          Zusammen {summe}, mehr als {formatEuro(grenze)}. Dann ist der ganze Betrag Arbeitslohn (§ 8 Abs. 2 Satz 11 EStG): Gib ihn ans Lohnbüro.
          <Weitere zeile={zeile} />
        </span>
      </p>
    );
  if (!geschenkBis && !weitere.some((beleg) => beleg.abgezogen)) return <p className="small muted">Zusammen {summe}, nicht abziehbar</p>;
  const kategorie = `„${EXPENSE_CATEGORIES.geschenkeNichtAbziehbar.label}“`;
  return (
    <p className="small empfaenger-warnung">
      <Icon name="alert" size={16} />
      <span>
        Zusammen {summe}, mehr als {formatEuro(grenze)}. Dann ist kein Geschenk an diese Person abziehbar (§ 4 Abs. 5 Satz 1 Nr. 1 EStG).{" "}
        {weitere.length > 0 ? `Nimm auf allen Belegen dafür die Kategorie ${kategorie}.` : `Nimm die Kategorie ${kategorie}.`}
        {(gebucht || weitere.length > 0) && " Einen gebuchten Beleg stornierst du dazu und erfasst ihn neu."}
        <Weitere zeile={zeile} />
      </span>
    </p>
  );
}

function Weitere({ zeile }: { zeile: Zeile }) {
  if (zeile.weitere.length === 0) return null;
  return (
    <>
      {" "}
      Weitere Belege:{" "}
      {zeile.weitere.map((beleg, i) => (
        <span key={beleg.documentId}>
          {i > 0 && ", "}
          <Link to="/belege/$id" params={{ id: beleg.documentId }}>
            {[beleg.lieferant || "ohne Lieferant", beleg.datum && formatDate(beleg.datum)].filter(Boolean).join(", ")}
          </Link>
        </span>
      ))}
    </>
  );
}

/** Kein eigenes `<form>`: Der Abschnitt steht im Belegformular, Enter fügt hier hinzu, statt den Beleg zu speichern */
function Neu(props: { art: ZuwendungArt; documentId: string; brutto: boolean; namen: string[]; neuLaden: () => Promise<void> }) {
  const { art, documentId, brutto, namen, neuLaden } = props;
  const listenId = useId();
  const [empfaenger, setEmpfaenger] = useState("");
  const [betrag, setBetrag] = useState("");
  const { notice, busy, run } = useAction();
  const hinzufuegen = useServerFn(addZuwendung);
  const cents = parseEuro(betrag);
  const { form, error, check } = useSubmitCheck({
    empfaenger: empfaenger.trim() ? null : "Trag den Empfänger ein.",
    betrag: cents !== null && cents > 0 ? null : "Trag einen Betrag wie 25,00 ein.",
  });
  const speichern = () => {
    if (busy || !check()) return;
    void run(async () => {
      await hinzufuegen({ data: { documentId, art, empfaenger, betrag: cents! } });
      await neuLaden();
      setEmpfaenger("");
      setBetrag("");
      document.getElementById(`${listenId}-name`)?.focus();
    });
  };
  const enter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    speichern();
  };
  return (
    <div ref={form} className="stack">
      <div className="empfaenger-neu">
        <Field id={`${listenId}-name`} label="Empfänger" error={error("empfaenger")}>
          {(control) => (
            <>
              <input
                {...control}
                list={listenId}
                maxLength={120}
                autoComplete="off"
                autoCapitalize="words"
                value={empfaenger}
                onKeyDown={enter}
                onChange={(e) => setEmpfaenger(e.target.value)}
              />
              <datalist id={listenId}>
                {namen.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field label={brutto ? "Wert mit Umsatzsteuer (€)" : "Wert netto (€)"} error={error("betrag")}>
          {(control) => (
            <input
              {...control}
              className="num"
              inputMode="decimal"
              autoComplete="off"
              value={betrag}
              onKeyDown={enter}
              onChange={(e) => setBetrag(e.target.value)}
            />
          )}
        </Field>
        <button type="button" className="btn" disabled={busy} onClick={speichern}>
          Hinzufügen
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </div>
  );
}
