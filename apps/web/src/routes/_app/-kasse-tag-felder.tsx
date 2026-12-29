import { type BareinnahmeAngabe, bareinnahmeText, formatEuro, parseEuro } from "@haben/core";
import { Field } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";

/* Felder der Tageseinnahme: Umsatz je Steuersatz und Kartenzahlungen je Anbieter */

type Fehler = (key: string) => string | undefined;

const summe = (texte: readonly string[]) => texte.reduce((s, t) => s + (parseEuro(t) ?? 0), 0);

export function UmsatzFelder({
  saetze,
  umsatz,
  schluessel,
  fehler,
  onChange,
}: {
  saetze: readonly BareinnahmeAngabe[];
  umsatz: Record<string, string>;
  schluessel: (s: BareinnahmeAngabe) => string;
  fehler: Fehler;
  onChange: (umsatz: Record<string, string>) => void;
}) {
  return (
    <section className="card" aria-labelledby="tag-umsatz">
      <h2 id="tag-umsatz">Umsatz, bar und Karte zusammen</h2>
      <div className="form-grid">
        {saetze.map((s) => {
          const key = schluessel(s);
          return (
            <Field
              key={key}
              label={`${s.behandlung === "regulaer" ? `Mit ${bareinnahmeText(s)}` : bareinnahmeText(s).replace(/^s/, "S")} (€)`}
              error={fehler(key)}
            >
              {(control) => (
                <input
                  {...control}
                  inputMode="decimal"
                  placeholder="0,00"
                  value={umsatz[key] ?? ""}
                  onChange={(e) => onChange({ ...umsatz, [key]: e.target.value })}
                />
              )}
            </Field>
          );
        })}
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Bruttobeträge vom Z-Bon. Zusammen {formatEuro(summe(saetze.map((s) => umsatz[schluessel(s)] ?? "")))}.
      </p>
    </section>
  );
}

export type Kartenzeile = { id: string; anbieter: string; betrag: string };

export function KartenFelder({
  zeilen,
  anbieter,
  fehler,
  onChange,
}: {
  zeilen: readonly Kartenzeile[];
  anbieter: readonly string[];
  fehler: Fehler;
  onChange: (zeilen: Kartenzeile[]) => void;
}) {
  const setze = (id: string, teil: Partial<Kartenzeile>) => onChange(zeilen.map((z) => (z.id === id ? { ...z, ...teil } : z)));
  return (
    <section className="card" aria-labelledby="tag-karten">
      <h2 id="tag-karten">Davon mit Karte</h2>
      {zeilen.map((z, i) => (
        <div key={z.id} className="tag-karte">
          <Field label={`Anbieter${zeilen.length > 1 ? ` ${i + 1}` : ""}`}>
            {(control) => (
              <input
                {...control}
                maxLength={60}
                list="kartenanbieter"
                placeholder="z. B. SumUp"
                value={z.anbieter}
                onChange={(e) => setze(z.id, { anbieter: e.target.value })}
              />
            )}
          </Field>
          <Field label={`Kartenzahlungen${zeilen.length > 1 ? ` ${i + 1}` : ""} (€)`} error={fehler(z.id)}>
            {(control) => (
              <input {...control} inputMode="decimal" placeholder="0,00" value={z.betrag} onChange={(e) => setze(z.id, { betrag: e.target.value })} />
            )}
          </Field>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-danger"
            aria-label={`${z.anbieter || "Anbieter"} entfernen`}
            onClick={() => onChange(zeilen.filter((a) => a.id !== z.id))}
          >
            <Icon name="close" />
          </button>
        </div>
      ))}
      <datalist id="kartenanbieter">
        {[...new Set([...anbieter, "SumUp", "Zettle", "Nexi", "Payone", "VR Payment"])].map((a) => (
          <option key={a} value={a} />
        ))}
      </datalist>
      <div className="actions">
        <button
          type="button"
          className="btn btn-sm"
          disabled={zeilen.length >= 10}
          onClick={() => onChange([...zeilen, { id: crypto.randomUUID(), anbieter: "", betrag: "" }])}
        >
          {zeilen.length === 0 ? "Kartenzahlungen eintragen" : "Weiterer Anbieter"}
        </button>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Der Betrag vom Terminal, samt Trinkgeld. Buche ihn so, wie der Anbieter ihn auszahlt: je Tag eine Summe.
      </p>
    </section>
  );
}
