import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { lieferscheinKopierenFn } from "../../server/functions/openbuch-ablage.ts";
import { useRecht } from "../rechte/use-recht.tsx";

/** Neuer freier Entwurf mit Empfänger und Positionen; null ohne das Recht dazu */
export function useLieferscheinKopieren(run: ReturnType<typeof useAction>["run"]): ((id: string) => void) | null {
  const navigate = useNavigate();
  const kopieren = useServerFn(lieferscheinKopierenFn);
  if (!useRecht("verkauf")) return null;
  return (id) =>
    void run(async () => {
      const kopie = await kopieren({ data: id });
      await navigate({ to: "/lieferscheine/$id", params: { id: kopie.id } });
    });
}

/** Knopf am festgeschriebenen Lieferschein */
export function LieferscheinKopieren({ id }: { id: string }) {
  const { busy, notice, run } = useAction();
  const kopieren = useLieferscheinKopieren(run);
  if (!kopieren) return null;
  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={() => kopieren(id)}>
        Kopieren
      </button>
      {notice && (
        <div style={{ flexBasis: "100%" }}>
          <NoticeBanner notice={notice} />
        </div>
      )}
    </>
  );
}
