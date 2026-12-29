import { formatEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { ordneKartenauszahlungZuFn } from "../../server/functions/kasse.ts";
import type { Zuordnung } from "./-bank-zuordnung-zustand.ts";

/** Auszahlung eines Kartenanbieters: offene Kartenzahlungen aus der Kasse anhaken, der Abzug wird als Gebühr gebucht */
export function Kartenauszahlung({ z }: { z: Zuordnung }) {
  const ordneZu = useServerFn(ordneKartenauszahlungZuFn);
  const { karten } = z.detail;
  const [gewaehlt, setGewaehlt] = useState<ReadonlySet<string>>(new Set(karten?.vorschlag));
  const [offen, setOffen] = useState(false);
  if (!karten || z.wahl.mode === "split") return null;
  if (!karten.vorschlag && !offen) {
    return (
      <button type="button" className="btn btn-sm karten-oeffnen" onClick={() => setOffen(true)}>
        Auszahlung von Kartenzahlungen …
      </button>
    );
  }
  const brutto = karten.offene.reduce((s, o) => s + (gewaehlt.has(o.id) ? o.betrag : 0), 0);
  const gebuehr = brutto - z.tx.amount;
  const haken = (id: string, an: boolean) => {
    const neu = new Set(gewaehlt);
    if (an) neu.add(id);
    else neu.delete(id);
    setGewaehlt(neu);
  };
  return (
    <section className="beleg-dazu karten-auszahlung" aria-labelledby="karten-auszahlung">
      <h3 id="karten-auszahlung">Auszahlung von Kartenzahlungen</h3>
      <div className="karten-liste">
        {karten.offene.map((o) => (
          <label key={o.id} className="checkbox">
            <input type="checkbox" checked={gewaehlt.has(o.id)} onChange={(e) => haken(o.id, e.target.checked)} />
            <span>
              {o.anbieter}, {formatDate(o.datum)}
            </span>
            <span className="num">{formatEuro(o.betrag)}</span>
          </label>
        ))}
      </div>
      <p className="small muted" role="status">
        {gebuehr < 0
          ? `Es fehlen ${formatEuro(-gebuehr)} bis zur Auszahlung.`
          : gebuehr === 0
            ? "Passt genau zur Auszahlung."
            : `Zusammen ${formatEuro(brutto)}, davon ${formatEuro(gebuehr)} als Gebühr ohne Vorsteuer. Hast du dazu eine Rechnung des Anbieters, teile den Umsatz stattdessen auf.`}
      </p>
      <button
        type="button"
        className="btn btn-sm btn-primary"
        disabled={z.busy || gebuehr < 0 || gewaehlt.size === 0}
        onClick={() => void z.runAndAdvance(() => ordneZu({ data: { transactionId: z.tx.id, zeilen: [...gewaehlt] } }), true)}
      >
        Kartenzahlungen zuordnen
      </button>
    </section>
  );
}
