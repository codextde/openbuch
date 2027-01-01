import { type Cents, formatDecimal, formatEuro, KASSEN_STEUERN } from "@haben/core";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { LetzterBeleg } from "./daten.ts";
import type { Warenzeile } from "./use-verkauf.ts";

function Zeile({ zeile, onMenge }: { zeile: Warenzeile; onMenge: (stueck: number) => void }) {
  return (
    <li>
      <div className="lk-zeile-text">
        <span>{zeile.text}</span>
        <small>
          {zeile.stueck} × {formatDecimal(zeile.einzelpreis)} · {KASSEN_STEUERN[zeile.steuer].label}
        </small>
      </div>
      <div className="lk-stueck">
        <button
          type="button"
          onClick={() => onMenge(zeile.stueck - 1)}
          aria-label={zeile.stueck === 1 ? `${zeile.text} entfernen` : `${zeile.text}: einen weniger`}
        >
          <Icon name={zeile.stueck === 1 ? "trash" : "minus"} />
        </button>
        <button type="button" onClick={() => onMenge(zeile.stueck + 1)} aria-label={`${zeile.text}: einen mehr`}>
          <Icon name="plus" />
        </button>
      </div>
      <strong>{formatDecimal(zeile.betrag)}</strong>
    </li>
  );
}

/** Der letzte Verkauf bleibt stehen, bis der nächste beginnt: Rückgeld zum Abzählen und der Beleg, den jeder Kunde angeboten bekommt */
function NachDemVerkauf({ beleg, onDrucken, onQr, busy }: { beleg: LetzterBeleg; onDrucken: () => void; onQr: () => void; busy: boolean }) {
  const rueckgeld = beleg.gegeben === null ? 0 : beleg.gegeben - beleg.summe;
  return (
    <div className="lk-danach" role="status">
      <p>
        Beleg {beleg.nummer}: {formatEuro(Math.abs(beleg.summe))} {beleg.summe < 0 ? "ausgezahlt" : "bezahlt"}
      </p>
      {rueckgeld > 0 && (
        <p className="lk-rueckgeld">
          Rückgeld <strong>{formatEuro(rueckgeld)}</strong>
        </p>
      )}
      {beleg.tseAusgefallen && <p className="lk-warnung">Die TSE war ausgefallen. Das steht auch auf dem Beleg.</p>}
      <div className="lk-danach-knoepfe">
        <button type="button" className="btn" onClick={onDrucken} disabled={busy}>
          <Icon name="printer" /> Beleg drucken
        </button>
        <button type="button" className="btn" onClick={onQr} disabled={busy}>
          Beleg digital
        </button>
      </div>
    </div>
  );
}

interface Props {
  waren: readonly Warenzeile[];
  summe: Cents;
  letzter: LetzterBeleg | null;
  busy: boolean;
  onMenge: (zeile: Warenzeile, stueck: number) => void;
  onAbbrechen: () => void;
  onBar: () => void;
  onKarte: () => void;
  onDrucken: () => void;
  onQr: () => void;
}

export function Warenkorb({ waren, summe, letzter, busy, onMenge, onAbbrechen, onBar, onKarte, onDrucken, onQr }: Props) {
  const [abbrechen, setAbbrechen] = useState(false);
  // Am Handy ist der Warenkorb zugeklappt, damit Platz für die Artikel bleibt; Summe und Bezahlen stehen immer da
  const [offen, setOffen] = useState(false);
  const stueck = waren.reduce((n, z) => n + z.stueck, 0);
  return (
    <section className="card lk-korb" aria-label="Verkauf" data-offen={offen || undefined} data-leer={waren.length === 0 || undefined}>
      <div className="lk-korb-kopf">
        <h2>{stueck === 0 ? "Verkauf" : `${stueck} Artikel`}</h2>
        {waren.length > 0 && (
          <>
            <button type="button" className="btn btn-sm lk-aufklappen" aria-expanded={offen} onClick={() => setOffen(!offen)}>
              {offen ? "Zuklappen" : "Ansehen"}
            </button>
            <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => setAbbrechen(true)}>
              Abbrechen
            </button>
          </>
        )}
      </div>
      {waren.length > 0 ? (
        <ul className="lk-zeilen">
          {waren.map((zeile) => (
            <Zeile key={zeile.schluessel} zeile={zeile} onMenge={(n) => onMenge(zeile, n)} />
          ))}
        </ul>
      ) : letzter ? (
        <NachDemVerkauf beleg={letzter} onDrucken={onDrucken} onQr={onQr} busy={busy} />
      ) : (
        <p className="lk-leer">Tippe auf einen Artikel oder scanne ihn.</p>
      )}
      <div className="lk-bezahlen">
        <p className="lk-summe">
          <span>Summe</span>
          <output aria-label="Summe">{formatEuro(summe)}</output>
        </p>
        <button type="button" className="btn btn-primary" disabled={busy || waren.length === 0} onClick={onBar}>
          Bar
        </button>
        <button type="button" className="btn btn-primary" disabled={busy || waren.length === 0} onClick={onKarte}>
          Karte
        </button>
      </div>
      <ConfirmDialog
        open={abbrechen}
        title="Verkauf abbrechen?"
        confirmLabel="Verkauf abbrechen"
        danger
        onClose={() => setAbbrechen(false)}
        onConfirm={() => {
          setAbbrechen(false);
          onAbbrechen();
        }}
      >
        <p>Es wird nichts verkauft. Der Abbruch bleibt mit seiner Nummer in den Aufzeichnungen der Kasse.</p>
      </ConfirmDialog>
    </section>
  );
}
