import { Fragment, useId, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import type { TokenScope } from "../server/modules/mcp/index.ts";
import { useHeute } from "../lib/heute.ts";
import type { GueltigTage } from "../lib/token-gueltigkeit.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { Accordion } from "./Accordion.tsx";
import { Field } from "./Field.tsx";
import { EinklappAbschnitt } from "./firma/EinklappAbschnitt.tsx";
import {
  bereichStufe,
  ERWEITERTE_RECHTE,
  erweiterteKurzstatus,
  FESTSCHREIBEN_SCOPE,
  istQuellenScope,
  leseHinweis,
  MCP_BEREICH,
  MCP_SCOPE,
  rechteZaehlerText,
  REST_BEREICHE,
  setzeBereichStufe,
  setzeScope,
  type RestBereich,
} from "./mcp-token-rechte.ts";
import { Segmented } from "./Segmented.tsx";
import { DienstQuelle } from "./McpTokenQuelle.tsx";
import { GUELTIG_START, gueltigkeitEingabe, gueltigkeitFehler, TokenGueltigkeit } from "./TokenGueltigkeit.tsx";
import "./mcp-token-anlegen.css";

export interface NeuesTokenEingabe {
  name: string;
  days?: GueltigTage;
  /** Statt days: letzter gültiger Tag */
  until?: string;
  scopes: TokenScope[];
  finalizeSource: string | null;
  /** Auch Entwürfe ohne „Bereits bezahlt“ festschreiben (#3558); ab Werk aus */
  finalizeUnpaid: boolean;
}

/**
 * Neues Token: Name, Gültigkeit und nach Bereichen geordnete Rechte (#3585). Die Rechte der Quelle (Festschreiben, Mahnen)
 * gelten für eine Quelle, aus der schon Rechnungen kommen (#1918, #3562), oder ausdrücklich für alle Belege. Unbezahlte
 * Entwürfe schreibt das Token nur mit dem Haken dafür fest (#3558).
 */
export function TokenAnlegen({ quellen, busy, onCreate }: { quellen: string[]; busy: boolean; onCreate: (eingabe: NeuesTokenEingabe) => Promise<boolean> }) {
  const [name, setName] = useState("");
  const heute = useHeute();
  const [gueltig, setGueltig] = useState(GUELTIG_START);
  const [selected, setSelected] = useState<Set<TokenScope>>(() => new Set([MCP_SCOPE]));
  const [finalizeSource, setFinalizeSource] = useState("");
  const [finalizeUnpaid, setFinalizeUnpaid] = useState(false);
  const [erweitertOffen, setErweitertOffen] = useState(false);

  const hatFestschreiben = selected.has(FESTSCHREIBEN_SCOPE);
  const mitQuelle = [...selected].some(istQuellenScope);
  const {
    form,
    error: fieldError,
    check,
  } = useSubmitCheck({
    name: name.trim() === "" ? "Name fehlt." : null,
    until: gueltigkeitFehler(gueltig, heute),
    scopes: selected.size === 0 ? "Bitte mindestens ein Recht wählen." : null,
    finalizeSource: mitQuelle && !finalizeSource ? "Quelle des Dienstes fehlt." : null,
  });

  useFokusNachSperre(busy);
  const scopesErrorId = useId();
  const scopesError = fieldError("scopes");

  function onBereichChange(bereich: RestBereich, stufe: "aus" | TokenScope) {
    setSelected((aktuell) => setzeBereichStufe(aktuell, bereich, stufe));
  }

  function onScopeToggle(scope: TokenScope, aktiv: boolean) {
    const neu = setzeScope(selected, scope, aktiv);
    setSelected(neu);
    if (!neu.has(FESTSCHREIBEN_SCOPE)) setFinalizeUnpaid(false);
    if (![...neu].some(istQuellenScope)) setFinalizeSource("");
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mitQuelle && !finalizeSource && !erweitertOffen) {
      flushSync(() => setErweitertOffen(true));
    }
    if (!check()) return;
    const ok = await onCreate({
      name: name.trim(),
      ...gueltigkeitEingabe(gueltig),
      scopes: [...selected],
      finalizeSource: mitQuelle ? finalizeSource : null,
      finalizeUnpaid: hatFestschreiben && finalizeUnpaid,
    });
    if (!ok) return;
    setName("");
    setGueltig(GUELTIG_START);
    setSelected(new Set([MCP_SCOPE]));
    setFinalizeSource("");
    setFinalizeUnpaid(false);
    setErweitertOffen(false);
  }

  return (
    <form ref={form} noValidate onSubmit={onSubmit} aria-label="Neues Token">
      <fieldset className="form-grid fieldset-plain" disabled={busy}>
        <Field label="Name" error={fieldError("name")}>
          {(control) => (
            <input
              {...control}
              name="name"
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              required
              maxLength={80}
              placeholder="Claude Code am Laptop"
            />
          )}
        </Field>
        <TokenGueltigkeit value={gueltig} error={fieldError("until")} busy={busy} onChange={setGueltig} />
        <fieldset
          className="token-rechte fieldset-plain"
          aria-invalid={scopesError ? true : undefined}
          aria-describedby={scopesError ? scopesErrorId : undefined}
        >
          <legend className="small token-rechte-legende">Rechte</legend>
          <McpBereichZeile selected={selected} busy={busy} onChange={onBereichChange} />
          <RestApiMatrix selected={selected} busy={busy} onChange={onBereichChange} />
          <ErweiterteRechteAbschnitt
            selected={selected}
            quellen={quellen}
            finalizeSource={finalizeSource}
            finalizeSourceError={fieldError("finalizeSource")}
            finalizeUnpaid={finalizeUnpaid}
            offen={erweitertOffen}
            busy={busy}
            onOffen={setErweitertOffen}
            onToggle={onScopeToggle}
            onFinalizeSourceChange={setFinalizeSource}
            onFinalizeUnpaidChange={setFinalizeUnpaid}
          />
        </fieldset>
        <div className="token-fuss">
          {scopesError && (
            <p id={scopesErrorId} className="field-error" role="alert">
              {scopesError}
            </p>
          )}
          <p className="small muted token-zaehler">{rechteZaehlerText(selected.size)}</p>
          <div className="actions">
            <button type="submit" className="btn" disabled={busy}>
              Token anlegen
            </button>
          </div>
        </div>
      </fieldset>
    </form>
  );
}

function McpBereichZeile({
  selected,
  busy,
  onChange,
}: {
  selected: ReadonlySet<TokenScope>;
  busy: boolean;
  onChange: (bereich: RestBereich, stufe: "aus" | TokenScope) => void;
}) {
  const hinweisId = useId();
  const hinweis = leseHinweis(selected, MCP_BEREICH);
  return (
    <div className="token-rechte-gruppe">
      <h3 className="token-rechte-kopf">KI-Assistent (MCP)</h3>
      <div className="token-matrix">
        <div className="token-matrix-zeile" data-stufen={MCP_BEREICH.stufen.length}>
          <div className="token-matrix-text">
            <span className="token-matrix-bereich">{MCP_BEREICH.label}</span>
            <span className="small muted">
              Für Claude Code, Claude Desktop oder lokale Modelle. „Entwürfe“ liest auch, legt Rechnungen und Angebote als Entwurf an und ändert die selbst
              angelegten. Bankabruf, Kontakte, Artikel, Aufträge und Belege erlaubst du unter „Weitere Rechte“.
            </span>
            <div className="field-hint" id={hinweisId} aria-live="polite">
              {hinweis}
            </div>
          </div>
          <Segmented
            label={`KI-Assistent (MCP): ${MCP_BEREICH.label}`}
            options={[...MCP_BEREICH.stufen]}
            value={bereichStufe(selected, MCP_BEREICH)}
            onChange={(stufe) => onChange(MCP_BEREICH, stufe)}
            disabled={busy}
            describedBy={hinweis ? hinweisId : undefined}
          />
        </div>
      </div>
    </div>
  );
}

function RestApiMatrix({
  selected,
  busy,
  onChange,
}: {
  selected: ReadonlySet<TokenScope>;
  busy: boolean;
  onChange: (bereich: RestBereich, stufe: "aus" | TokenScope) => void;
}) {
  const basisId = useId();
  return (
    <div className="token-rechte-gruppe">
      <h3 className="token-rechte-kopf">REST-API</h3>
      <p className="small muted token-rechte-hinweis">Schreibrechte schließen das Leserecht ihres Bereichs automatisch mit ein.</p>
      <div className="token-matrix">
        {REST_BEREICHE.map((bereich) => {
          const hinweis = leseHinweis(selected, bereich);
          const hinweisId = `${basisId}-${bereich.id}`;
          return (
            <div key={bereich.id} className="token-matrix-zeile" data-stufen={bereich.stufen.length}>
              <div className="token-matrix-text">
                <span className="token-matrix-bereich">{bereich.label}</span>
                {/* Steht leer bereit, damit der Screenreader den Hinweis ansagt, sobald ein Haken weiter unten ihn auslöst */}
                <div className="field-hint" id={hinweisId} aria-live="polite">
                  {hinweis}
                </div>
              </div>
              <Segmented
                label={bereich.label}
                options={[...bereich.stufen]}
                value={bereichStufe(selected, bereich)}
                onChange={(stufe) => onChange(bereich, stufe)}
                disabled={busy}
                describedBy={hinweis ? hinweisId : undefined}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ErweiterteRechteAbschnitt({
  selected,
  quellen,
  finalizeSource,
  finalizeSourceError,
  finalizeUnpaid,
  offen,
  busy,
  onOffen,
  onToggle,
  onFinalizeSourceChange,
  onFinalizeUnpaidChange,
}: {
  selected: ReadonlySet<TokenScope>;
  quellen: string[];
  finalizeSource: string;
  finalizeSourceError: string | undefined;
  finalizeUnpaid: boolean;
  offen: boolean;
  busy: boolean;
  onOffen: (offen: boolean) => void;
  onToggle: (scope: TokenScope, aktiv: boolean) => void;
  onFinalizeSourceChange: (quelle: string) => void;
  onFinalizeUnpaidChange: (aktiv: boolean) => void;
}) {
  const basisId = useId();
  // Die Wahl der Quelle steht unter dem ersten gewählten Recht der Quelle und gilt für alle; mit dem Festschreiben dort wie bisher
  const ersteGewaehlteQuelle = ERWEITERTE_RECHTE.find((recht) => istQuellenScope(recht.scope) && selected.has(recht.scope))?.scope;
  return (
    <Accordion inKarte>
      <EinklappAbschnitt id="mcp-erweiterte-rechte" titel="Weitere Rechte" kurz={erweiterteKurzstatus(selected)} offen={offen} onOffen={onOffen}>
        <div className="token-erweitert-liste">
          {ERWEITERTE_RECHTE.map((recht, index) => {
            const aktiv = selected.has(recht.scope);
            const hintId = `${basisId}-${recht.scope}`;
            const ueberschrift = recht.gruppe !== ERWEITERTE_RECHTE[index - 1]?.gruppe ? recht.gruppe : undefined;
            return (
              <Fragment key={recht.scope}>
                {ueberschrift && <h4 className="token-rechte-kopf">{ueberschrift}</h4>}
                <div className="checkbox-hinted">
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={aktiv}
                      disabled={busy}
                      aria-describedby={hintId}
                      onChange={(e) => onToggle(recht.scope, e.currentTarget.checked)}
                    />
                    <span>
                      {recht.label} <span className="mono small muted">{recht.scope}</span>
                    </span>
                  </label>
                  <span className="field-hint" id={hintId}>
                    {recht.hint}
                  </span>
                  {recht.scope === ersteGewaehlteQuelle && (
                    <DienstQuelle
                      festschreiben={selected.has(FESTSCHREIBEN_SCOPE)}
                      quellen={quellen}
                      finalizeSource={finalizeSource}
                      finalizeSourceError={finalizeSourceError}
                      finalizeUnpaid={finalizeUnpaid}
                      busy={busy}
                      onFinalizeSourceChange={onFinalizeSourceChange}
                      onFinalizeUnpaidChange={onFinalizeUnpaidChange}
                    />
                  )}
                </div>
              </Fragment>
            );
          })}
        </div>
      </EinklappAbschnitt>
    </Accordion>
  );
}
