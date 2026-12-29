import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDateTime, groupedIban } from "../../lib/format.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { qontoAbrufenFn, trenneQontoFn } from "../../server/functions/qonto.ts";
import type { QontoVerbindung } from "./QontoFormular.tsx";

type Props = { verbindung: QontoVerbindung /** Ergebnis des ersten Abrufs */; verbunden: Notice; onDone: () => Promise<unknown> };

export function QontoStand({ verbindung: v, verbunden, onDone }: Props) {
  const abrufen = useServerFn(qontoAbrufenFn);
  const trennen = useServerFn(trenneQontoFn);
  const { busy, notice: eigene, setNotice, run } = useAction();
  const notice = eigene ?? verbunden;
  const [fragt, setFragt] = useState(false);
  const holen = () =>
    void run(async () => {
      const { ok, meldung } = await abrufen();
      await onDone();
      setNotice({ tone: ok ? "ok" : "danger", text: meldung });
    });
  return (
    <section className="card stack" aria-labelledby="qonto-stand">
      <h2 id="qonto-stand">{v.organisation}</h2>
      {v.lastError && !notice && <div className="banner banner-danger">{v.lastError}</div>}
      <ul className="stack" style={{ margin: 0, padding: 0, listStyle: "none", gap: 8 }}>
        {v.konten.map((k) => (
          <li key={k.uid}>
            {k.bankAccountId ? (
              <Link to="/bank" search={{ konto: k.bankAccountId }}>
                {k.name}
              </Link>
            ) : (
              k.name
            )}{" "}
            <span className="small muted">
              <span className="mono">{groupedIban(k.iban)}</span> ·{" "}
              {[v.belege && "Belege", k.umsaetze && "Umsätze"].filter(Boolean).join(" und ") || "kein Abruf"}
            </span>
          </li>
        ))}
      </ul>
      <p className="small muted" style={{ margin: 0 }}>
        {v.lastSyncAt ? `Zuletzt abgerufen ${formatDateTime(v.lastSyncAt)}` : "Noch nicht abgerufen"}
      </p>
      <NoticeBanner notice={notice} />
      <div className="actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={holen}>
          {busy ? "Ruft ab …" : "Jetzt abrufen"}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => setFragt(true)}>
          Trennen
        </button>
      </div>
      {v.zuletzt.length > 0 && (
        <>
          <h3 style={{ margin: "8px 0 0" }}>Zuletzt geholt</h3>
          <ul className="stack" style={{ margin: 0, padding: 0, listStyle: "none", gap: 8 }}>
            {v.zuletzt.map((b) => (
              <li key={b.id} style={{ overflowWrap: "anywhere" }}>
                {b.documentId ? (
                  <Link to="/belege/$id" params={{ id: b.documentId }}>
                    {b.supplierName || b.name}
                  </Link>
                ) : (
                  b.name
                )}{" "}
                <span className="small muted">{b.hinweis || (b.documentId ? (b.status === "gebucht" ? "gebucht" : "zu prüfen") : "in OpenBuch gelöscht")}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {fragt && (
        <ConfirmDialog
          open
          title="Qonto trennen?"
          confirmLabel="Trennen"
          onClose={() => setFragt(false)}
          onConfirm={() => {
            void run(async () => {
              await trennen();
              await onDone();
            });
          }}
        >
          OpenBuch löscht den Schlüssel. Umsätze und Belege bleiben. Lösch den Schlüssel danach auch bei Qonto.
        </ConfirmDialog>
      )}
    </section>
  );
}
