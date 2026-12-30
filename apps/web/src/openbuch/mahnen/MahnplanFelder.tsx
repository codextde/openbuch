import { DUNNING_LEVELS, formatDecimal, MAHN_MODI, MAHN_MODUS_TEXT, MAHNABSTAND_VORGABE, type Mahnplan, mahnplanLuecke } from "@haben/core";
import { Field } from "../../components/Field.tsx";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { useRecht } from "../rechte/use-recht.tsx";
import type { Einstellungen } from "./daten.ts";
import { type MahnplanTexte, planAusTexten, STUFEN, type Stufe, type StufenTexte } from "./mahnplan-form.ts";

const VERZUG: Record<Mahnplan["verzug"], { label: string; hint: string }> = {
  gesetz: {
    label: "nach dem Gesetz",
    hint: "Ein Unternehmen kommt 30 Tage nach Fälligkeit und Zugang der Rechnung in Verzug, spätestens mit Ablauf der Frist der Zahlungserinnerung. Bei Privatkunden zählt nur diese Frist.",
  },
  vereinbart: {
    label: "ab Fälligkeit, das Zahlungsziel ist vereinbart",
    hint: "Nur wählen, wenn das Zahlungsziel im Vertrag oder in wirksam einbezogenen AGB steht. Eine Frist, die nur auf der Rechnung steht, reicht nicht.",
  },
};

/** Was gilt, solange ein Feld leer ist */
function vorgaben(stufe: Stufe, { deadlineDays, reminderAfterDays, fees }: Einstellungen, firma: Mahnplan | null) {
  const eigene = firma?.stufen[stufe];
  return {
    tage: String((stufe === "1" ? reminderAfterDays : eigene?.tage) ?? MAHNABSTAND_VORGABE),
    frist: String(deadlineDays),
    gebuehr: formatDecimal(fees[stufe]),
  };
}

/** Die drei Stufen mit Zeitpunkt, Frist und Kosten; für die Firma und für einen Kunden mit eigenem Plan */
export function MahnplanFelder({
  texte,
  onChange,
  einstellungen,
  firma = null,
  error,
}: {
  texte: MahnplanTexte;
  onChange: (texte: MahnplanTexte) => void;
  einstellungen: Einstellungen;
  /** Am Kunden der Plan der Firma, aus dem leere Tage kommen */
  firma?: Mahnplan | null;
  error: (feld: string) => string | undefined;
}) {
  const plan = planAusTexten(texte);
  const luecke = mahnplanLuecke(plan);
  const automatisch = STUFEN.some((s) => texte.stufen[s].modus === "automatisch");
  const mitZinsen = STUFEN.some((s) => s !== "1" && texte.stufen[s].modus !== "aus" && texte.stufen[s].zinsen);
  const mitKosten = STUFEN.some((s) => s !== "1" && texte.stufen[s].modus !== "aus");
  const setze = (stufe: Stufe, patch: Partial<StufenTexte>) =>
    onChange({ ...texte, stufen: { ...texte.stufen, [stufe]: { ...texte.stufen[stufe], ...patch } } });
  return (
    <div className="stack mahnplan">
      {STUFEN.map((s) => (
        <StufenFelder
          key={s}
          stufe={s}
          werte={texte.stufen[s]}
          vorgabe={vorgaben(s, einstellungen, firma)}
          onChange={(patch) => setze(s, patch)}
          error={(feld) => error(`mahnplan-${feld}-${s}`)}
        />
      ))}
      {mitKosten && (
        <Field label="Verzug beginnt" hint={VERZUG[texte.verzug].hint} announceHint>
          {(control) => (
            <select
              {...control}
              value={texte.verzug}
              onChange={(e) => onChange({ ...texte, verzug: e.target.value === "vereinbart" ? "vereinbart" : "gesetz" })}
            >
              {(["gesetz", "vereinbart"] as const).map((v) => (
                <option key={v} value={v}>
                  {VERZUG[v].label}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {luecke && (
        <div className="banner banner-warn" role="status">
          {luecke}
        </div>
      )}
      {mitZinsen && einstellungen.baseRate === null && (
        <div className="banner banner-warn" role="status">
          Für Verzugszinsen fehlt der Basiszinssatz in den Firmendaten. Ohne ihn hält OpenBuch die Stufe an.
        </div>
      )}
      {mitZinsen && einstellungen.baseRate !== null && !einstellungen.basiszinsAktuell && (
        <div className="banner banner-warn" role="status">
          Der Basiszinssatz in den Firmendaten ist nicht für das laufende Halbjahr bestätigt. Bis dahin hält OpenBuch Stufen mit Zinsen an.
        </div>
      )}
      {automatisch && (
        <div className="banner banner-warn" role="status">
          Automatische Stufen gehen werktags zwischen 8 und 18 Uhr ohne Rückfrage an den Kunden. OpenBuch lässt aus, was bezahlt oder vom Mahnen ausgenommen
          ist, und hält an, solange die Umsätze des Kontos nicht aktuell sind.
        </div>
      )}
    </div>
  );
}

function StufenFelder({
  stufe,
  werte,
  vorgabe,
  onChange,
  error,
}: {
  stufe: Stufe;
  werte: StufenTexte;
  vorgabe: ReturnType<typeof vorgaben>;
  onChange: (patch: Partial<StufenTexte>) => void;
  error: (feld: "tage" | "frist" | "gebuehr") => string | undefined;
}) {
  const { label } = DUNNING_LEVELS[Number(stufe) as 1 | 2 | 3];
  // Ohne Freigabe zu senden darf nur einstellen, wer auch selbst mahnen darf (saveMahnplan)
  const darfAutomatik = useRecht("festschreiben");
  return (
    <fieldset className="mahnplan-stufe">
      <legend>{label}</legend>
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Im Mahnlauf">
          {(control) => (
            <select {...control} value={werte.modus} onChange={(e) => onChange({ modus: MAHN_MODI.find((m) => m === e.target.value) ?? "aus" })}>
              {MAHN_MODI.filter((m) => m !== "automatisch" || darfAutomatik || werte.modus === m).map((m) => (
                <option key={m} value={m}>
                  {MAHN_MODUS_TEXT[m]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {werte.modus !== "aus" && (
          <>
            <div className={`form-row ${stufe === "1" ? "cols-2" : "cols-3"}`}>
              <Field label={stufe === "1" ? "Tage nach Fälligkeit" : "Tage nach letzter Frist"} error={error("tage")}>
                {(control) => (
                  <input {...control} inputMode="numeric" placeholder={vorgabe.tage} value={werte.tage} onChange={(e) => onChange({ tage: e.target.value })} />
                )}
              </Field>
              <Field label="Neue Frist in Tagen" error={error("frist")}>
                {(control) => (
                  <input
                    {...control}
                    inputMode="numeric"
                    placeholder={vorgabe.frist}
                    value={werte.frist}
                    onChange={(e) => onChange({ frist: e.target.value })}
                  />
                )}
              </Field>
              {stufe !== "1" && (
                <Field label="Gebühr in €" error={error("gebuehr")}>
                  {(control) => (
                    <input
                      {...control}
                      inputMode="decimal"
                      placeholder={vorgabe.gebuehr}
                      value={werte.gebuehr}
                      onChange={(e) => onChange({ gebuehr: e.target.value })}
                    />
                  )}
                </Field>
              )}
            </div>
            {stufe === "1" ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Immer kostenlos: Was die erste Mahnung kostet, muss der Kunde nicht ersetzen.
              </p>
            ) : (
              <FieldGroup label="Dazu verlangen" hint="Die Pauschale gibt es nur gegenüber Unternehmen, die Gebühr wird darauf angerechnet.">
                <div style={{ display: "flex", flexWrap: "wrap", columnGap: 24 }}>
                  <label className="checkbox">
                    <input type="checkbox" checked={werte.zinsen} onChange={(e) => onChange({ zinsen: e.target.checked })} />
                    Verzugszinsen
                  </label>
                  <label className="checkbox">
                    <input type="checkbox" checked={werte.pauschale} onChange={(e) => onChange({ pauschale: e.target.checked })} />
                    Pauschale von 40 €
                  </label>
                </div>
              </FieldGroup>
            )}
          </>
        )}
      </div>
    </fieldset>
  );
}
