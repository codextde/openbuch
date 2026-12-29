import {
  formatEuro,
  LOHNBUERO_ART_KEYS,
  LOHNBUERO_GRUPPEN,
  lohnbueroArt,
  lohnbueroAusImport,
  type LohnbueroFirma,
  type LohnbueroGruppe,
  type LohnbueroPosten,
  lohnbueroUstKonto,
  lohnbueroVorschlag,
  type LohnbueroZeile,
  type LohnbueroZiel,
  type LohnbueroZuordnung,
} from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { lohnbueroDateiFn, lohnbueroZuordnungFn } from "../../server/functions/lohnbuero.ts";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Select, type SelectGroup } from "../Select.tsx";
import { monatTitel } from "./posten.ts";
import { passtZurFirma } from "./zeilen.ts";

/*
 * Vorschau einer Datei des Lohnbüros: Jede Summe bekommt eine Zeilenart, bei einer CSV vorher die Spalten ihre Bedeutung. Erst
 * „Zeilen übernehmen“ füllt das Formular; gebucht wird dort.
 */

export type Lohndatei = Awaited<ReturnType<typeof lohnbueroDateiFn>>;

export interface Uebernahme {
  zeilen: LohnbueroZeile[];
  /** JJJJ-MM; eine CSV nennt keinen Monat */
  monat: string | null;
  quelle: "datev" | "csv";
  zuordnung: LohnbueroZuordnung;
}

const zielGruppen = (firma: LohnbueroFirma): SelectGroup[] => [
  { title: "Ohne Buchung", options: [{ value: "weglassen", label: "Nicht übernehmen" }] },
  ...(Object.keys(LOHNBUERO_GRUPPEN) as LohnbueroGruppe[]).map((gruppe) => ({
    title: LOHNBUERO_GRUPPEN[gruppe].titel,
    options: LOHNBUERO_ART_KEYS.filter((art) => lohnbueroArt(art).gruppe === gruppe && passtZurFirma(art, firma)).map((art) => ({
      value: art,
      label: lohnbueroArt(art).label,
    })),
  })),
];

function Spalten({
  datei,
  onWahl,
  busy,
}: {
  datei: Extract<Lohndatei, { art: "csv" }>;
  onWahl: (spalten: Record<string, number | null>) => void;
  busy: boolean;
}) {
  const eintraege = [
    { value: "", label: "Nicht in der Datei" },
    ...datei.header.map((name, i) => {
      const beispiel = datei.beispiel.map((zeile) => zeile[i]?.trim()).find(Boolean);
      return { value: String(i), label: name || `Spalte ${i + 1}`, ...(beispiel ? { description: `etwa ${beispiel.slice(0, 40)}` } : {}) };
    }),
  ];
  return (
    <section className="form-section" aria-labelledby="lohndatei-spalten">
      <h3 id="lohndatei-spalten">Spalten der Datei</h3>
      <div className="form-grid">
        {datei.felder.map(({ key, label }) => (
          <Field key={key} label={label}>
            {(control) => (
              <Select
                {...control}
                options={eintraege}
                value={datei.spalten[key] == null ? "" : String(datei.spalten[key])}
                disabled={busy}
                onChange={(wert) => onWahl({ ...datei.spalten, [key]: wert === "" ? null : Number(wert) })}
              />
            )}
          </Field>
        ))}
      </div>
    </section>
  );
}

function PostenZeile(props: {
  posten: LohnbueroPosten;
  ziel: LohnbueroZiel | null;
  imSachbezug: boolean;
  gruppen: SelectGroup[];
  fehler: string | undefined;
  onWahl: (ziel: LohnbueroZiel) => void;
}) {
  const { posten, ziel, imSachbezug, gruppen, fehler, onWahl } = props;
  const name = [posten.konto, posten.bezeichnung].filter(Boolean).join(" ");
  const seite = posten.saldo >= 0 ? "Soll" : "Haben";
  return (
    <li className="lohnposten">
      <div className="lohnposten-kopf">
        <span>{name}</span>
        <span className="small muted">
          {seite} <span className="amount">{formatEuro(Math.abs(posten.saldo))}</span>
          {(posten.kost1 || posten.kost2) && ` · Kostenstelle ${[posten.kost1, posten.kost2].filter(Boolean).join(", ")}`}
        </span>
      </div>
      {imSachbezug ? (
        <p className="small muted">Umsatzsteuer, steckt im Betrag der Sachbezüge</p>
      ) : (
        <Field label={`Zeilenart für ${name}`} hideLabel error={fehler}>
          {(control) => <Select {...control} groups={gruppen} value={ziel} placeholder="Art wählen" onChange={(wert) => onWahl(wert as LohnbueroZiel)} />}
        </Field>
      )}
    </li>
  );
}

/**
 * Vorschlag, den es in der Firma gibt; ein Ehegattengehalt in der GmbH wählt der Mensch neu. Ebenso bei Kleinunternehmern, ob ein
 * Sachbezug zur Umsatzgrenze zählt: Das Konto ist für Firmenwagen und Gutschein dasselbe
 */
function passend(ziel: LohnbueroZiel | null, firma: LohnbueroFirma, gewaehlt: boolean): LohnbueroZiel | null {
  if (ziel === null || ziel === "weglassen") return ziel;
  return passtZurFirma(ziel, firma) && (gewaehlt || !firma.kleinunternehmer || ziel !== "sachbezugFrei") ? ziel : null;
}

export function DateiDialog(props: {
  file: File;
  start: Lohndatei;
  firma: LohnbueroFirma;
  gemerkt: LohnbueroZuordnung;
  /** Monat des Formulars, im Stapel vorgewählt, wenn es ihn dort gibt */
  monat: string;
  onClose: () => void;
  onUebernehmen: (uebernahme: Uebernahme) => void;
}) {
  const { file, start, firma, gemerkt, onClose, onUebernehmen } = props;
  const lesen = useServerFn(lohnbueroDateiFn);
  const merken = useServerFn(lohnbueroZuordnungFn);
  const { busy, notice, run } = useAction();
  const [datei, setDatei] = useState(start);
  const [wahl, setWahl] = useState<Record<string, LohnbueroZiel>>({});
  const monate = datei.art === "datev" ? datei.monate.map((m) => m.monat) : [];
  const [monat, setMonat] = useState(monate.includes(props.monat) ? props.monat : (monate.at(-1) ?? null));
  const posten = datei.art === "datev" ? (datei.monate.find((m) => m.monat === monat)?.posten ?? []) : datei.posten;
  const zuordnung = { ...gemerkt, ...wahl };
  const ziel = (p: LohnbueroPosten) => passend(lohnbueroVorschlag(p, datei.kontenrahmen, zuordnung), firma, p.schluessel in zuordnung);
  const imSachbezug = (p: LohnbueroPosten) => lohnbueroUstKonto(datei.kontenrahmen, p.konto) !== null && !zuordnung[p.schluessel];
  const { form, error, check } = useSubmitCheck<string>(
    Object.fromEntries(posten.map((p) => [p.schluessel, imSachbezug(p) || ziel(p) ? null : "Wähle, wofür die Summe steht, oder „Nicht übernehmen“."])),
  );
  const ergebnis = lohnbueroAusImport(posten, zuordnung, datei.kontenrahmen);
  const spaltenFehlt = datei.art === "csv" ? datei.fehlt : null;

  const spaltenWaehlen = (spalten: Record<string, number | null>) =>
    void run(async () => {
      const data = new FormData();
      data.set("file", file);
      data.set("spalten", JSON.stringify(spalten));
      setDatei(await lesen({ data }));
    });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (spaltenFehlt || !check()) return;
    void run(async () => {
      const spalten = datei.art === "csv" ? { header: datei.header, spalten: datei.spalten } : {};
      if (Object.keys(wahl).length > 0 || datei.art === "csv") await merken({ data: { konten: wahl, ...spalten } });
      onUebernehmen({ zeilen: ergebnis.zeilen, monat, quelle: datei.art, zuordnung });
    });
  };

  const gruppen = zielGruppen(firma);
  return (
    <FormDialog open title="Datei des Lohnbüros übernehmen" onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <p className="small muted">
          {datei.art === "datev" ? `„${file.name}“, DATEV-Buchungsstapel im ${datei.kontenrahmen}.` : `„${file.name}“, gelesen als CSV.`} OpenBuch merkt sich
          deine Zuordnung für den nächsten Monat.
        </p>
        {monate.length > 1 && (
          <Field label="Monat" hint="Die Datei enthält mehrere Monate. Jeder wird eine eigene Buchung.">
            {(control) => (
              <Select {...control} options={monate.map((m) => ({ value: m, label: monatTitel(m) }))} value={monat} onChange={(wert) => setMonat(wert)} />
            )}
          </Field>
        )}
        {datei.art === "csv" && <Spalten datei={datei} onWahl={spaltenWaehlen} busy={busy} />}
        {spaltenFehlt && (
          <p className="banner" role="status">
            {spaltenFehlt}
          </p>
        )}
        {[...datei.hinweise, ...ergebnis.hinweise].map((text) => (
          <p key={text} className="banner" role="note">
            {text}
          </p>
        ))}
        {posten.length > 0 && (
          <section className="form-section" aria-labelledby="lohndatei-summen">
            <h3 id="lohndatei-summen">Summen und ihre Zeilenart</h3>
            <ul className="lohnposten-liste">
              {posten.map((p) => (
                <PostenZeile
                  key={`${p.schluessel}|${p.kost1 ?? ""}|${p.kost2 ?? ""}`}
                  posten={p}
                  ziel={ziel(p)}
                  imSachbezug={imSachbezug(p)}
                  gruppen={gruppen}
                  fehler={error(p.schluessel)}
                  onWahl={(neu) => setWahl((bisher) => ({ ...bisher, [p.schluessel]: neu }))}
                />
              ))}
            </ul>
          </section>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Zeilen übernehmen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
