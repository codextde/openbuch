import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { freiUnbekannt } from "../../lib/freies-geld.ts";
import { bankstandZeile } from "../../lib/letzter-bankstand.ts";
import { useAction } from "../../lib/use-action.ts";
import { KONTEN_NUR_AN_DER_RECHNUNG } from "../../server/db/openbuch/konten-ohne-geld.ts";
import { aktualisiereKonten } from "../../server/functions/uebersicht.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";
import type { getFreiesGeld } from "../../server/functions/toepfe.ts";
import type { UebersichtDaten } from "../UebersichtKennzahlen.tsx";

type Rechnungen = UebersichtDaten["invoices"];
type Konto = Rechnungen["bank"][number];
type Ergebnis = Awaited<ReturnType<typeof aktualisiereKonten>>;

const RANG: Record<string, number> = { geschaeft: 0, steuer: 1, kreditkarte: 3, zahlungsdienstleister: 4 };
const rang = (konto: Konto) => RANG[konto.purpose] ?? 2;

function standText({ balance, bankstand, abgerufenAm, balanceDate, balanceFromOpening }: Konto): string {
  if (balance === null) return abgerufenAm ? "Kontostand unbekannt" : "Noch keine Umsätze";
  if (bankstand) return bankstandZeile(bankstand);
  if (balanceFromOpening) return "Anfangsbestand plus Umsätze";
  return balanceDate ? `Stand ${formatDate(balanceDate)}` : abgerufenAm ? `Abgerufen ${formatDateTime(abgerufenAm)}` : "Stand letzter Import";
}

export const ohneKonten = ({ bank, kasse }: Pick<Rechnungen, "bank" | "kasse">) => bank.length === 0 && kasse === null;

/** Alle Geldkonten und das Kassenbuch mit Stand und offenen Umsätzen; „Aktualisieren“ ruft jede Verbindung ohne Rückfragen der Bank ab */
export function KontenKarte({
  bank,
  kasse,
  abrufbar,
  frei,
}: Pick<Rechnungen, "bank" | "kasse" | "abrufbar"> & {
  /** Stand der Töpfe; null ohne Töpfe */
  frei: Awaited<ReturnType<typeof getFreiesGeld>>;
}) {
  const router = useRouter();
  const aktualisieren = useServerFn(aktualisiereKonten);
  const { busy, notice, setNotice, run } = useAction();
  const [offen, setOffen] = useState<Ergebnis["verbindungen"]>([]);
  const konten = bank.filter((k) => !KONTEN_NUR_AN_DER_RECHNUNG.includes(k.id)).toSorted((a, b) => rang(a) - rang(b));
  // Ohne ein gewähltes Konto keine Summe, auch nicht für die Kasse allein
  const gezaehlt = konten.filter((k) => k.inSumme);
  const staende = gezaehlt.length > 0 ? [...gezaehlt.map((k) => k.balance), kasse].filter((stand) => stand !== null) : [];

  const abrufen = () =>
    run(async () => {
      setOffen([]);
      const { neu, verbindungen } = await aktualisieren();
      const gescheitert = verbindungen.filter((v) => !v.abgerufen);
      setOffen(gescheitert);
      if (gescheitert.length < verbindungen.length)
        setNotice({ tone: "ok", text: neu === 0 ? "Keine neuen Umsätze." : neu === 1 ? "1 neuer Umsatz." : `${neu} neue Umsätze.` });
      await router.invalidate();
    });

  return (
    <section className="card" aria-labelledby="konten-heading">
      <div className="karten-kopf">
        <h2 id="konten-heading">Konten</h2>
        {abrufbar && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void abrufen()}>
            {busy ? "Rufe ab …" : "Aktualisieren"}
          </button>
        )}
      </div>
      <NoticeBanner notice={notice} />
      {offen.map((v) => (
        <p key={`${v.weg}-${v.verbindung}`} className="banner banner-info" role="status">
          {v.verbindung}: {v.meldung}{" "}
          <Link to="/bank" search={{ konto: "alle" }}>
            Zur Bank
          </Link>
        </p>
      ))}
      <div>
        {konten.map((konto) => (
          <div key={konto.id} className="history-row">
            <div className="karten-zeile">
              <Link to="/bank" search={{ konto: konto.id }}>
                {konto.name}
              </Link>
              <span className="small muted">
                {standText(konto)}
                {konto.openCount > 0 && ` · ${konto.openCount} ohne Zuordnung`}
              </span>
            </div>
            <span className={konto.balance !== null && konto.balance < 0 ? "amount betrag-negativ" : "amount"}>
              {konto.balance === null ? "–" : formatEuro(konto.balance)}
            </span>
          </div>
        ))}
        {kasse !== null && (
          <div className="history-row">
            <div className="karten-zeile">
              <Link to="/kasse">Kasse</Link>
              <span className="small muted">Bestand laut Kassenbuch</span>
            </div>
            <span className="amount">{formatEuro(kasse)}</span>
          </div>
        )}
        {staende.length > 1 && (
          <div className="history-row karten-summe">
            <span>
              Zusammen
              {gezaehlt.length < konten.length && (
                <span className="small muted">
                  {" "}
                  · {gezaehlt.length} von {konten.length} Konten
                </span>
              )}
            </span>
            <span className="amount">{formatEuro(staende.reduce((s, stand) => s + stand, 0))}</span>
          </div>
        )}
        {frei && (
          <div className="history-row">
            <div className="karten-zeile">
              <Link to="/bank/toepfe">Frei verfügbar</Link>
              <span className="small muted">
                {frei.frei === null ? freiUnbekannt(frei.ohneStand) : `auf den Geschäftskonten, ohne ${formatEuro(frei.inToepfen)} in Töpfen`}
              </span>
            </div>
            <span className={frei.frei !== null && frei.frei < 0 ? "amount betrag-negativ" : "amount"}>{frei.frei === null ? "–" : formatEuro(frei.frei)}</span>
          </div>
        )}
      </div>
    </section>
  );
}
