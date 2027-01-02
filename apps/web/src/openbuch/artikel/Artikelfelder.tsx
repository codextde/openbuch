import { ITEM_NUMBER_MAX, NULLSTEUER, type Nullsteuer, type UnitPrice } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { Segmented } from "../../components/Segmented.tsx";
import { getArticleNumber, getBrauchtNullsteuer } from "../../server/functions/articles.ts";
import { margeText, type Stammfelder } from "./stammfelder.ts";

const ARTEN = [
  { value: "dienstleistung", label: "Dienstleistung", name: "Dienstleistung" },
  { value: "produkt", label: "Produkt", name: "Produkt" },
] as const;

export function ArtikelartFeld({ felder }: { felder: Stammfelder }) {
  return (
    <FieldGroup label="Art" hint="Bei Kunden im Ausland gilt für Ware eine andere Umsatzsteuer als für Leistungen." style={{ gridColumn: "1 / -1" }}>
      <Segmented label="Art" options={[...ARTEN]} value={felder.kind} onChange={felder.setKind} />
    </FieldGroup>
  );
}

const NULLSTEUER_TEXT: Record<Nullsteuer, string> = {
  nullsatz: "Nullsteuersatz nach § 12 Abs. 3 UStG, etwa Solarmodule und Speicher",
  steuerfrei: "Steuerfrei nach § 4 UStG, etwa Briefmarken zum Postwert",
};

/** Nummer eines neuen Artikels mit Vorschlag aus der Nummernreihe; übernommen wird er nur auf Wunsch */
export function ArtikelnummerFeld({
  value,
  onChange,
  neu,
  pflicht,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  neu: boolean;
  pflicht: boolean;
  error: string | undefined;
}) {
  const laden = useServerFn(getArticleNumber);
  const [vorschlag, setVorschlag] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal je Formular
  useEffect(() => {
    // Ohne Vorschlag bleibt das Feld, wie es ist
    if (neu)
      laden().then(
        ({ nummer }) => setVorschlag(nummer),
        () => {},
      );
  }, [neu]);
  return (
    <Field label={pflicht ? "Artikelnummer" : "Artikelnummer (optional)"} error={error}>
      {(control) => (
        <>
          <input {...control} name="number" value={value} onChange={(e) => onChange(e.target.value)} maxLength={ITEM_NUMBER_MAX} required={pflicht} />
          {vorschlag && !value && (
            <button type="button" className="link-button small" style={{ alignSelf: "flex-start" }} onClick={() => onChange(vorschlag)}>
              Nächste Nummer {vorschlag} nehmen
            </button>
          )}
        </>
      )}
    </Field>
  );
}

export function GtinFeld({ felder, error }: { felder: Stammfelder; error: string | undefined }) {
  return (
    <Field label="GTIN / EAN (optional)" hint="Die Nummer unter dem Strichcode. Sie steht in der E-Rechnung an der Position." error={error}>
      {(control) => (
        <input
          {...control}
          name="gtin"
          inputMode="numeric"
          autoComplete="off"
          value={felder.gtin}
          onChange={(e) => felder.setGtin(e.target.value)}
          maxLength={20}
        />
      )}
    </Field>
  );
}

export function EinkaufspreisFeld({
  felder,
  preis,
  steuer,
  brutto,
  error,
}: {
  felder: Stammfelder;
  preis: UnitPrice | null;
  steuer: number;
  brutto: boolean;
  error: string | undefined;
}) {
  const hinweis = margeText(preis, steuer, brutto, felder.werte.purchasePriceExact, felder.unit);
  return (
    <Field label="Einkaufspreis netto (€, optional)" hint={hinweis ?? "Nur für dich, steht auf keinem Beleg."} error={error}>
      {(control) => (
        <input
          {...control}
          name="purchasePrice"
          inputMode="decimal"
          value={felder.einkauf}
          onChange={(e) => felder.setEinkauf(e.target.value)}
          placeholder="0,00"
        />
      )}
    </Field>
  );
}

/** Nur bei 0 % und nur mit einer Ladenkasse: Sie zeichnet Nullsteuersatz und Steuerbefreiung verschieden auf (DSFinV-K, Anlage 2) */
export function NullsteuerFeld({ felder }: { felder: Stammfelder }) {
  const frage = useServerFn(getBrauchtNullsteuer);
  const [braucht, setBraucht] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal je Formular
  useEffect(() => {
    // Ohne Antwort fehlt nur das Feld; die Kasse sagt beim Verkaufen, was sie braucht
    frage().then(setBraucht, () => {});
  }, []);
  return braucht && <Nullsteuerwahl felder={felder} />;
}

export function Nullsteuerwahl({ felder }: { felder: Pick<Stammfelder, "zeroTax" | "setZeroTax"> }) {
  return (
    <Field label="Warum 0 %?" hint="Nur die Ladenkasse braucht das und verkauft den Artikel sonst nicht." style={{ gridColumn: "1 / -1" }}>
      {(control) => (
        <select {...control} value={felder.zeroTax ?? ""} onChange={(e) => felder.setZeroTax((e.target.value || null) as Nullsteuer | null)}>
          <option value="">Nicht angegeben</option>
          {NULLSTEUER.map((art) => (
            <option key={art} value={art}>
              {NULLSTEUER_TEXT[art]}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
