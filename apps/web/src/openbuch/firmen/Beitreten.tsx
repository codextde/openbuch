import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { joinFirma } from "../../server/functions/firmen.ts";

/** Einladung in eine weitere Firma: ein Klick statt eines zweiten Zugangs mit eigenem Passwort */
export function Beitreten({ token, name, abmelden, gesperrt }: { token: string; name: string | null; abmelden: () => Promise<void>; gesperrt: boolean }) {
  const annehmen = useServerFn(joinFirma);
  const { busy, notice, run } = useAction();
  const [passwortNeu, setPasswortNeu] = useState<string | null>(null);
  const beitreten = () =>
    run(async () => {
      const antwort = await annehmen({ data: token });
      if ("passwortNeu" in antwort) setPasswortNeu(antwort.passwortNeu);
      else window.location.assign(antwort.url);
    });
  if (passwortNeu)
    return (
      <>
        <p className="muted" role="status">
          Das Passwort deines Zugangs kam einmal über einen Link. Damit in deine Firmen wirklich nur du hineinkommst, setz jetzt ein neues. Passkeys und zweite
          Adresse werden dabei entfernt, du kannst sie danach wieder hinzufügen. Melde dich dann an und öffne die Einladung noch einmal, sie gilt weiter.
        </p>
        <a className="btn btn-primary" href={passwortNeu}>
          Neues Passwort setzen
        </a>
      </>
    );
  return (
    <>
      <p className="muted">
        Du bist {name ? `als ${name} ` : ""}angemeldet. Nimm die Einladung mit diesem Zugang an, dann wechselst du zwischen deinen Firmen, ohne dich neu
        anzumelden. Soll jemand anders sie annehmen, melde dich vorher ab.
      </p>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn" onClick={() => void abmelden()} disabled={busy || gesperrt}>
          Abmelden
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void beitreten()} disabled={busy || gesperrt}>
          Einladung annehmen
        </button>
      </div>
    </>
  );
}
