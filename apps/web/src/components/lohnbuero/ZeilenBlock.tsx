import { formatEuro, formatPercent, type LohnbueroArt, lohnbueroArt, type LohnbueroFirma, lohnbueroUst, parseEuro } from "@haben/core";
import { useId, useState } from "react";
import { AddButton } from "../AddButton.tsx";
import { Field } from "../Field.tsx";
import { Icon } from "../Icon.tsx";
import { kostenstellenEintraege, type KostenstellenWahlwert } from "../KostenstelleWahl.tsx";
import { Select } from "../Select.tsx";
import { artGruppen, centsAus, type FormFeld, type FormZeile } from "./zeilen.ts";

/*
 * Eine Seite der Lohnbuchung: links die Kosten, darunter was zu zahlen ist. Nur die erste Zeile zeigt die Feldnamen als
 * Spaltenköpfe, die übrigen tragen sie für Screenreader (styles/openbuch.css).
 */

const OHNE_KOSTENSTELLE: readonly string[] = ["auszahlung", "abzug"];
const mitKostenstelle = (art: LohnbueroArt) => !OHNE_KOSTENSTELLE.includes(lohnbueroArt(art).gruppe) && art !== "aagForderung" && art !== "kugForderung";

type Aendern = (key: number, patch: Partial<FormZeile>) => void;
type Meldung = (schluessel: string) => string | undefined;

/**
 * Umsatzsteuer, die in einem Sachbezug steckt; ein Elektroauto oder Dienstrad hat für sie einen höheren Wert als für die Lohnsteuer.
 * Bei Kleinunternehmern (Satz 0) zählt der Wert zur Umsatzgrenze
 */
function UstZeile({ z, satz, aendern, meldung }: { z: FormZeile; satz: number; aendern: Aendern; meldung: Meldung }) {
  const [offen, setOffen] = useState(z.ustBrutto !== "");
  const steuer = lohnbueroUst({ art: z.art as LohnbueroArt, betrag: centsAus(z.betrag), ustBrutto: z.ustBrutto ? parseEuro(z.ustBrutto) : null });
  const zweck = satz === 0 ? "Umsatzgrenze" : "Umsatzsteuer";
  return (
    <div className="lohnzeile-ust">
      <p className="small muted">
        {satz === 0 ? "Zählt zur Umsatzgrenze der Kleinunternehmer" : `Darin ${formatEuro(steuer)} Umsatzsteuer (${formatPercent(satz)})`}
        {!offen && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOffen(true)}>
            Anderer Wert für die {zweck}
          </button>
        )}
      </p>
      {offen && (
        <Field
          label={`Bruttowert für die ${zweck}`}
          hint="Bei Elektroauto und Dienstrad 1 % vom vollen Listenpreis, nicht der ermäßigte Wert der Lohnsteuer. Leer: wie der Betrag"
          error={meldung(`${z.key}.ustBrutto`)}
        >
          {(control) => <input {...control} inputMode="decimal" value={z.ustBrutto} onChange={(e) => aendern(z.key, { ustBrutto: e.target.value })} />}
        </Field>
      )}
    </div>
  );
}

function Kostenstellen({ z, stellen, aendern }: { z: FormZeile; stellen: readonly KostenstellenWahlwert[]; aendern: Aendern }) {
  if (z.art !== "" && !mitKostenstelle(z.art)) return <div className="lohnzeile-kost" />;
  return (
    <div className="lohnzeile-kost">
      {(["kost1", "kost2"] as const).map((dimension) => {
        if (!stellen.some((s) => s.dimension === dimension)) return null;
        return (
          <Field key={dimension} label={dimension === "kost1" ? "Kostenstelle" : "Kostenstelle 2"}>
            {(control) => (
              <Select
                {...control}
                options={kostenstellenEintraege(stellen, z[dimension], dimension)}
                value={z[dimension]}
                onChange={(id) => aendern(z.key, { [dimension]: id })}
              />
            )}
          </Field>
        );
      })}
    </div>
  );
}

function Zeile(props: {
  z: FormZeile;
  nummer: number;
  firma: LohnbueroFirma;
  stellen: readonly KostenstellenWahlwert[];
  aendern: Aendern;
  entfernen: (key: number) => void;
  meldung: Meldung;
}) {
  const { z, nummer, firma, stellen, aendern, entfernen, meldung } = props;
  const satz = z.art === "" ? undefined : lohnbueroArt(z.art).ust;
  const fehler = (feld: FormFeld) => meldung(`${z.key}.${feld}`);
  return (
    <div role="group" aria-label={`Zeile ${nummer}`} className={stellen.length > 0 ? "lohnzeile mit-kost" : "lohnzeile"}>
      <Field label="Art" className="lohnzeile-art" error={fehler("art")}>
        {(control) => (
          <Select
            {...control}
            groups={artGruppen(z.seite, firma, z.art)}
            value={z.art || null}
            placeholder="Art wählen"
            onChange={(art) => aendern(z.key, { art: art as LohnbueroArt })}
          />
        )}
      </Field>
      <Field label="Text" className="lohnzeile-text">
        {(control) => (
          <input
            {...control}
            value={z.text}
            maxLength={120}
            placeholder={z.art === "sozialversicherung" ? "Krankenkasse" : "Freiwillig"}
            onChange={(e) => aendern(z.key, { text: e.target.value })}
          />
        )}
      </Field>
      {stellen.length > 0 && <Kostenstellen z={z} stellen={stellen} aendern={aendern} />}
      <Field label="Betrag" className="lohnzeile-betrag" error={fehler("betrag")}>
        {(control) => <input {...control} className="num" inputMode="decimal" value={z.betrag} onChange={(e) => aendern(z.key, { betrag: e.target.value })} />}
      </Field>
      <button type="button" className="btn btn-ghost btn-icon btn-danger" aria-label={`Zeile ${nummer} entfernen`} onClick={() => entfernen(z.key)}>
        <Icon name="trash" size={16} />
      </button>
      {satz !== undefined && <UstZeile z={z} satz={satz} aendern={aendern} meldung={meldung} />}
    </div>
  );
}

export function ZeilenBlock(props: {
  titel: string;
  hinweis: string;
  /** Alle Zeilen beider Seiten, damit die Nummern durchlaufen */
  zeilen: readonly FormZeile[];
  seite: FormZeile["seite"];
  summe: number;
  firma: LohnbueroFirma;
  stellen: readonly KostenstellenWahlwert[];
  aendern: Aendern;
  entfernen: (key: number) => void;
  hinzufuegen: () => void;
  meldung: Meldung;
}) {
  const { titel, hinweis, zeilen, seite, summe, hinzufuegen, ...rest } = props;
  const titelId = useId();
  const offene = props.stellen.filter((s) => !s.archivedAt || zeilen.some((z) => z.kost1 === s.id || z.kost2 === s.id));
  return (
    <section className="form-section lohnblock" aria-labelledby={titelId}>
      <h2 id={titelId}>{titel}</h2>
      <p className="small muted">{hinweis}</p>
      <div className="lohnzeilen">
        {zeilen.map((z, i) => (z.seite === seite ? <Zeile key={z.key} z={z} nummer={i + 1} {...rest} stellen={offene} /> : null))}
      </div>
      <div className="lohnblock-fuss">
        <AddButton
          flush
          onClick={hinzufuegen}
          fokus={() => document.querySelector<HTMLElement>(`[aria-labelledby="${titelId}"] .lohnzeile:last-child .lohnzeile-art button`)}
        >
          Zeile hinzufügen
        </AddButton>
        <p className="lohnblock-summe">
          Summe <strong className="amount">{formatEuro(summe)}</strong>
        </p>
      </div>
    </section>
  );
}
