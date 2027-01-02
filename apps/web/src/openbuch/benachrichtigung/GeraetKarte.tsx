import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { suggestPasskeyName } from "../../lib/passkey-name.ts";
import { useAction } from "../../lib/use-action.ts";
import { type holeBenachrichtigungen, probiereGeraete, schalteGeraetAus, schalteGeraetEin } from "../../server/functions/benachrichtigungen.ts";
import { aktuellesAbo, hashVon, istAppleMobil, kannMitteilungen, meldeGeraetAn, merkePerson, schalteHierAus } from "./geraet.ts";

type Push = Awaited<ReturnType<typeof holeBenachrichtigungen>>["push"];

/** Was dieser Browser kann; null, bis er es gesagt hat */
type Browser = { kann: true; gesperrt: boolean; hash: string | null } | { kann: false; apple: boolean } | null;

async function befrage(): Promise<Browser> {
  if (!kannMitteilungen()) return { kann: false, apple: istAppleMobil() };
  const abo = await aktuellesAbo();
  return { kann: true, gesperrt: Notification.permission === "denied", hash: abo && (await hashVon(abo.endpoint)) };
}

/** Mitteilungen auf dem Gerät, an dem man gerade sitzt, und die anderen Geräte der Person */
export function GeraetKarte({ push: { schluessel, geraete } }: { push: Push }) {
  const router = useRouter();
  const { busy, notice, setNotice, run } = useAction();
  const ein = useServerFn(schalteGeraetEin);
  const aus = useServerFn(schalteGeraetAus);
  const probiere = useServerFn(probiereGeraete);
  const [browser, setBrowser] = useState<Browser>(null);
  useEffect(() => void befrage().then(setBrowser), []);
  const dieses = browser?.kann ? geraete.find(({ hash }) => hash === browser.hash) : undefined;
  const neuesGeraet = browser?.kann && !browser.gesperrt && !dieses;
  const neuLaden = async () => {
    setBrowser(await befrage());
    await router.invalidate({ sync: true });
  };

  const einschalten = () =>
    void run(async () => {
      const abo = await meldeGeraetAn(schluessel);
      if (abo) {
        const { person } = await ein({ data: { abo: { ...abo, geraet: suggestPasskeyName() }, fuer: null, wo: "hier" } });
        if (person) merkePerson(person);
      }
      await neuLaden();
      if (!abo) setNotice({ tone: "info", text: "Dein Browser hat Mitteilungen nicht erlaubt." });
    });
  const ausschalten = (id: string) =>
    void run(async () => {
      if (id === dieses?.id) await schalteHierAus();
      await aus({ data: { id } });
      await neuLaden();
    });

  return (
    <section className="card stack nicht-in-der-app" id="geraete" aria-labelledby="geraete-heading">
      <h2 id="geraete-heading">Mitteilungen auf deinen Geräten</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Sie erscheinen auch, wenn OpenBuch zu ist, solange du hier angemeldet bist. Was du so erfährst, wählst du unter „Gerät“.
      </p>
      <NoticeBanner notice={notice} />
      {geraete.length > 0 && (
        <ul className="mail-dateien">
          {geraete.map(({ id, geraet, erstelltAt, gestoert }) => (
            <li key={id}>
              <span>
                {geraet || "Browser"}{" "}
                <span className="small muted">
                  {id === dieses?.id ? "dieses Gerät" : `seit ${formatDate(erstelltAt)}`}
                  {gestoert && ", zuletzt nicht erreicht"}
                </span>
              </span>
              <button
                type="button"
                className="link-button"
                disabled={busy}
                onClick={() => ausschalten(id)}
                aria-label={`Mitteilungen auf ${geraet || "Browser"} ausschalten`}
              >
                Ausschalten
              </button>
            </li>
          ))}
        </ul>
      )}
      <Hinweis browser={browser} />
      {(geraete.length > 0 || neuesGeraet) && (
        <div className="actions">
          {geraete.length > 0 && (
            <button type="button" className="btn" disabled={busy} onClick={() => void run(() => probiere(), "Unterwegs. Es kann ein paar Sekunden dauern.")}>
              Ausprobieren
            </button>
          )}
          {neuesGeraet && (
            <button type="button" className="btn" disabled={busy} onClick={einschalten}>
              Auf diesem Gerät einschalten
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Hinweis({ browser }: { browser: Browser }) {
  const text = !browser
    ? null
    : browser.kann
      ? browser.gesperrt && "Dein Browser sperrt Mitteilungen von OpenBuch. Erlaube sie in seinen Einstellungen für diese Seite und lade neu."
      : browser.apple
        ? "Auf iPhone und iPad gehen Mitteilungen erst, wenn OpenBuch auf dem Home-Bildschirm liegt: in Safari auf Teilen, dann „Zum Home-Bildschirm“, und dort öffnen."
        : "Dieser Browser kann keine Mitteilungen, oder OpenBuch läuft ohne HTTPS.";
  return text ? (
    <p className="small" style={{ margin: 0 }}>
      {text}
    </p>
  ) : null;
}
