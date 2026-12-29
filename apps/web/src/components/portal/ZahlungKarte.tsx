import { useEffect, useState } from "react";
import type { PortalAnsicht, PortalZahlung } from "../../lib/kundenportal.ts";
import { type PortalFehler, portalSenden } from "../../lib/portal-senden.ts";
import type { PortalFormat, PortalTexte } from "../../lib/portal-texte.ts";
import { rueckwegMerken } from "../../lib/portal-rueckweg.ts";
import { zahlungsartNamen } from "../../lib/zahlungsarten.ts";

interface Teil {
  ansicht: PortalAnsicht;
  token: string;
  t: PortalTexte;
  format: PortalFormat;
}

/** Bezahlen beim Zahlungsdienstleister des Verkäufers oder der Stand der Zahlung */
export function ZahlungKarte(teil: Teil) {
  const { ansicht, t, format } = teil;
  const { zahlung } = ansicht;
  if (!zahlung) return null;
  const betrag = format.geld(zahlung.betrag, "EUR");
  return (
    <section className="card" aria-labelledby="bezahlen">
      <h2 id="bezahlen">{t.zahlung.titel}</h2>
      {zahlung.art === "in_bearbeitung" && <p>{t.zahlung.inBearbeitung(betrag)}</p>}
      {zahlung.art === "bezahlt" && <p>{t.zahlung.bezahlt(betrag, format.tag(zahlung.am ?? new Date()))}</p>}
      {zahlung.art === "moeglich" && <Bezahlen {...teil} zahlung={zahlung} />}
    </section>
  );
}

function Bezahlen({ ansicht: { beleg }, zahlung, token, t, format }: Teil & { zahlung: Extract<PortalZahlung, { art: "moeglich" }> }) {
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<PortalFehler | null>(null);
  const { anbieter, skonto, raten } = zahlung;
  const betrag = format.geld(zahlung.betrag, "EUR");

  // Kommt der Kunde mit „Zurück“ wieder, zeigt der Browser die Seite, wie er sie verlassen hat
  useEffect(() => {
    const zeigen = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload();
    };
    addEventListener("pageshow", zeigen);
    return () => removeEventListener("pageshow", zeigen);
  }, []);

  const bezahlen = async (provider: string) => {
    setBusy(true);
    setFehler(null);
    const antwort = await portalSenden<{ url: string }>(token, "bezahlen", { provider, betrag: zahlung.betrag, offen: zahlung.offen });
    if (antwort.ok) {
      rueckwegMerken();
      return location.assign(antwort.daten.url);
    }
    setBusy(false);
    setFehler(antwort.fehler);
  };

  return (
    <>
      {zahlung.gescheitert && !fehler && <p className="banner banner-warn">{t.zahlung.gescheitert}</p>}
      {zahlung.eingegangen.map((z, i) => (
        <p key={i}>{t.zahlung.bezahlt(format.geld(z.betrag, "EUR"), format.tag(z.am ?? new Date()))}</p>
      ))}
      {raten && <p>{t.zahlung.raten(raten.nummern, raten.von)}</p>}
      {skonto && <p>{t.zahlung.skonto(format.geld(skonto.abzug, "EUR"), format.tag(skonto.bis))}</p>}
      {beleg.art === "mahnung" && <p className="small muted">{t.zahlung.ohneGebuehren}</p>}
      {anbieter.map(({ provider, name, methods }, i) => (
        <div key={provider} className="portal-anbieter">
          <button type="button" className={i === 0 ? "btn btn-primary" : "btn"} disabled={busy} onClick={() => void bezahlen(provider)}>
            {anbieter.length === 1 ? t.zahlung.knopf(betrag) : t.zahlung.knopfMit(betrag, name)}
          </button>
          <span className="small muted">
            {[t.zahlung.beiAnbieter(name), provider === "paypal" ? "" : zahlungsartNamen(methods, beleg.sprache).join(" · ")].filter(Boolean).join(" ")}
          </span>
        </div>
      ))}
      {fehler && (
        <p className="banner banner-danger" role="alert">
          <span>{fehler === "abgelaufen" ? t.abgelaufenText : t.fehler[fehler]}</span>
          {(fehler === "veraltet" || fehler === "zugang") && (
            <button type="button" className="link-button" onClick={() => location.reload()}>
              {t.neuLaden}
            </button>
          )}
        </p>
      )}
    </>
  );
}
