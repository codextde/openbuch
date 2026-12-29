import type { PortalWahl } from "../../lib/kundenportal.ts";
import type { PortalFormat, PortalTexte } from "../../lib/portal-texte.ts";

function Zeile({ zeile, betrag }: { zeile: PortalWahl; betrag: string }) {
  return (
    <span className="wahl-zeile">
      <span className="wahl-text">
        {zeile.text}
        {zeile.detail && <span className="small muted wahl-detail">{zeile.detail}</span>}
      </span>
      {betrag && <span className="amount">{betrag}</span>}
    </span>
  );
}

/** Auswahl des Kunden: optionale Positionen per Haken, je Hauptposition mit Alternativen eine Variante */
export function AngebotWahl({
  wahl,
  gewaehlt,
  onChange,
  waehrung,
  t,
  format,
  disabled = false,
}: {
  wahl: PortalWahl[];
  gewaehlt: number[];
  onChange: (gewaehlt: number[]) => void;
  waehrung: string;
  t: PortalTexte;
  format: PortalFormat;
  disabled?: boolean;
}) {
  const optional = wahl.filter((w) => w.gruppe === null);
  const haupt = wahl.filter((w) => w.gruppe === w.position);
  const betrag = (w: PortalWahl) => (w.betrag === null ? "" : format.geld(w.betrag, waehrung));
  const waehlen = (gruppe: number, position: number) => {
    const varianten = new Set(wahl.filter((w) => w.gruppe === gruppe).map((w) => w.position));
    onChange([...gewaehlt.filter((p) => !varianten.has(p)), ...(position === gruppe ? [] : [position])]);
  };
  return (
    <>
      {haupt.map((h) => {
        const varianten = wahl.filter((w) => w.gruppe === h.position);
        const aktuell = varianten.find((v) => gewaehlt.includes(v.position))?.position ?? h.position;
        return (
          <fieldset key={h.position} className="choice-group" disabled={disabled}>
            <legend>{t.varianteZu(h.nummer)}</legend>
            {varianten.map((v) => (
              <label key={v.position} className="checkbox">
                <input type="radio" name={`variante-${h.position}`} checked={aktuell === v.position} onChange={() => waehlen(h.position, v.position)} />
                <Zeile zeile={v} betrag={betrag(v)} />
              </label>
            ))}
          </fieldset>
        );
      })}
      {optional.length > 0 && (
        <fieldset className="choice-group" disabled={disabled}>
          <legend>{t.optional}</legend>
          {optional.map((o) => (
            <label key={o.position} className="checkbox">
              <input
                type="checkbox"
                checked={gewaehlt.includes(o.position)}
                onChange={(e) => onChange(e.target.checked ? [...gewaehlt, o.position] : gewaehlt.filter((p) => p !== o.position))}
              />
              <Zeile zeile={o} betrag={betrag(o)} />
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}
