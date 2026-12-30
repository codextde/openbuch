import { formatDecimal, formatHundredths, isKommanditgesellschaft, parseEuro, type Rechtsform, VERWENDUNG, VORAB_ARTEN, type VorabArt } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { AddButton } from "../../components/AddButton.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { Icon } from "../../components/Icon.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { saveVerteilungFn } from "../../server/functions/gesellschafter-kapital.ts";
import type { VerteilungDaten } from "./VerteilungTabelle.tsx";

type VorabZeile = { id: string; partner: number; art: VorabArt; betrag: string };
const zahl = (text: string) => (text.trim() === "" ? 0 : parseEuro(text));

/** Was der Gesellschaftsvertrag zur Verteilung sagt; gilt ab diesem Jahr weiter, bis ein späteres es ändert */
export function VertragDialog({
  rechtsform,
  daten,
  onClose,
  onDone,
}: {
  rechtsform: Rechtsform;
  daten: VerteilungDaten;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const speichern = useServerFn(saveVerteilungFn);
  const { busy, notice, run } = useAction();
  const { regel, vorab } = daten.vertrag;
  const kg = isKommanditgesellschaft(rechtsform);
  const [gewichte, setGewichte] = useState<Record<number, string>>(
    // Leer, wenn die Anteile neu zu vereinbaren sind oder sich das Verhältnis der Einlagen nicht als kurze Zahl schreiben lässt
    Object.fromEntries(daten.rows.map((r) => [r.number, daten.gewichtSumme === 0 || daten.rows.some((x) => x.gewicht > 1_000_000) ? "" : String(r.gewicht)])),
  );
  const [zins, setZins] = useState(regel.zins ? formatHundredths(regel.zins) : "");
  const [f, setF] = useState(regel);
  const [zeilen, setZeilen] = useState<VorabZeile[]>(
    vorab.map((v) => ({ id: crypto.randomUUID(), partner: v.partner, art: v.art, betrag: formatDecimal(v.betrag) })),
  );
  const setzeZeile = (id: string, teil: Partial<VorabZeile>) => setZeilen((alle) => alle.map((z) => (z.id === id ? { ...z, ...teil } : z)));
  const gewicht = (nummer: number) => (/^\d{1,7}$/.test(gewichte[nummer]?.trim() ?? "") ? Number(gewichte[nummer]) : null);
  const satz = zahl(zins);
  const doppelt = new Set(zeilen.map((z) => `${z.partner}:${z.art}`)).size !== zeilen.length;
  const { form, error, check } = useSubmitCheck({
    gewicht: daten.rows.some((r) => gewicht(r.number) === null)
      ? "Anteile als ganze Zahlen eintragen, etwa 60 und 40."
      : daten.rows.some((r) => (gewicht(r.number) ?? 0) > 0)
        ? null
        : "Mindestens ein Anteil muss größer als null sein.",
    zins: satz === null || satz < 0 || satz > 10_000 ? "Prozent wie 4 oder 2,5 eintragen." : null,
    vorab: zeilen.some((z) => !((zahl(z.betrag) ?? 0) > 0))
      ? "Jeder feste Betrag braucht einen Wert wie 2.500,00."
      : doppelt
        ? "Jede Art je Gesellschafter einmal eintragen."
        : null,
  });
  const titel = `Gewinnverteilung ab ${daten.year}`;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await speichern({
        data: {
          year: daten.year,
          regel: { ...f, zins: satz ?? 0 },
          vorab: zeilen.map((z) => ({ partner: z.partner, art: z.art, betrag: zahl(z.betrag) ?? 0 })),
          schluessel: daten.rows.map((r) => ({ partnerNumber: r.number, weight: gewicht(r.number) ?? 0 })),
        },
      });
      await onDone();
    }).then((gut) => gut && onClose());
  }

  const konto = (feld: "gewinnVollhafter" | "gewinnTeilhafter", label: string, frei: string) => (
    <Field label={label}>
      {(control) => (
        <select {...control} value={f[feld]} onChange={(e) => setF({ ...f, [feld]: e.target.value as "variabel" | "darlehen" })}>
          <option value="variabel">Kapitalanteil (gesetzliche Regel)</option>
          <option value="darlehen">{frei}</option>
        </select>
      )}
    </Field>
  );
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <div>
          <fieldset className="fieldset-plain stack">
            <legend className="field-label">Anteile am Ergebnis</legend>
            <div className="form-row cols-2">
              {daten.rows.map((r, i) => (
                <Field key={r.number} label={r.name} error={i === 0 ? error("gewicht") : undefined}>
                  {(control) => (
                    <input
                      {...control}
                      className="num"
                      inputMode="numeric"
                      value={gewichte[r.number] ?? ""}
                      onChange={(e) => setGewichte({ ...gewichte, [r.number]: e.target.value })}
                    />
                  )}
                </Field>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="form-row cols-2">
          <Field
            label="Zinsen auf das Kapital (%)"
            error={error("zins")}
            hint={`Auf ${daten.bilanz ? "den Stand" : "die vereinbarte Einlage"} zu Jahresbeginn. Leer, wenn der Vertrag keine vorsieht.`}
          >
            {(control) => <input {...control} className="num" inputMode="decimal" value={zins} onChange={(e) => setZins(e.target.value)} />}
          </Field>
          {daten.bilanz && (
            <Field label="Verzinst wird">
              {(control) => (
                <select {...control} value={f.zinsBasis} onChange={(e) => setF({ ...f, zinsBasis: e.target.value as "fest" | "gesamt" })}>
                  <option value="fest">das eingezahlte feste Kapital</option>
                  <option value="gesamt">der ganze Kapitalanteil</option>
                </select>
              )}
            </Field>
          )}
        </div>
        <fieldset className="fieldset-plain stack">
          <legend className="field-label">Feste Beträge vorweg</legend>
          {zeilen.map((z, i) => (
            <div key={z.id} className="form-row cols-3" style={{ alignItems: "end" }}>
              <Field label="Für" error={i === 0 ? error("vorab") : undefined}>
                {(control) => (
                  <select {...control} value={z.partner} onChange={(e) => setzeZeile(z.id, { partner: Number(e.target.value) })}>
                    {daten.rows.map((r) => (
                      <option key={r.number} value={r.number}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Wofür">
                {(control) => (
                  <select {...control} value={z.art} onChange={(e) => setzeZeile(z.id, { art: e.target.value as VorabArt })}>
                    {VORAB_ARTEN.map((art) => (
                      <option key={art} value={art}>
                        {VERWENDUNG[art].label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <div style={{ display: "flex", gap: 8, alignItems: "end" }}>
                <div style={{ flex: 1 }}>
                  <Field label="Betrag im Jahr (€)">
                    {(control) => (
                      <input {...control} className="num" inputMode="decimal" value={z.betrag} onChange={(e) => setzeZeile(z.id, { betrag: e.target.value })} />
                    )}
                  </Field>
                </div>
                <button
                  type="button"
                  className="btn btn-icon btn-danger"
                  aria-label={`Festen Betrag ${i + 1} entfernen`}
                  onClick={() => setZeilen((alle) => alle.filter((x) => x.id !== z.id))}
                >
                  <Icon name="trash" size={16} />
                </button>
              </div>
            </div>
          ))}
          <AddButton
            onClick={() => setZeilen((alle) => [...alle, { id: crypto.randomUUID(), partner: daten.rows[0]?.number ?? 1, art: "haftung", betrag: "" }])}
          >
            Festen Betrag hinzufügen
          </AddButton>
        </fieldset>
        <label className="checkbox">
          <input type="checkbox" checked={!f.nurAusGewinn} onChange={(e) => setF({ ...f, nurAusGewinn: !e.target.checked })} />
          <span>Zinsen und feste Beträge auch dann, wenn der Gewinn nicht reicht</span>
        </label>
        {daten.bilanz && (
          <>
            <div className="form-row cols-2">
              {konto("gewinnVollhafter", kg ? "Gewinne der persönlich Haftenden auf" : "Gewinne auf", "Darlehenskonto")}
              {kg && konto("gewinnTeilhafter", "Gewinne der Kommanditisten auf", "Verrechnungskonto")}
            </div>
            <label className="checkbox">
              <input type="checkbox" checked={f.verlustkonto} onChange={(e) => setF({ ...f, verlustkonto: e.target.checked })} />
              <span>{kg ? "Verluste der persönlich Haftenden" : "Verluste"} auf ein eigenes Verlustkonto statt vom Kapitalanteil</span>
            </label>
          </>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
