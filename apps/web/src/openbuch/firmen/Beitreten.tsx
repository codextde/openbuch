import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { joinFirma } from "../../server/functions/firmen.ts";

/** Einladung in eine weitere Firma: ein Klick statt eines zweiten Zugangs mit eigenem Passwort */
export function Beitreten({ token, name, abmelden, gesperrt }: { token: string; name: string | null; abmelden: () => Promise<void>; gesperrt: boolean }) {
  const annehmen = useServerFn(joinFirma);
  const { busy, notice, run } = useAction();
  const beitreten = () =>
    run(async () => {
      const { url } = await annehmen({ data: token });
      window.location.assign(url);
    });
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
