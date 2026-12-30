import { formatEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { type getBankwechsel, partnerErledigtFn } from "../../server/functions/bankwechsel.ts";
import { NewTabLink } from "../NewTabLink.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

type Stand = NonNullable<Awaited<ReturnType<typeof getBankwechsel>>>;
type Partner = Stand["partner"][number];

const GRUPPEN = [
  ["einzug", "Buchen von diesem Konto ab"],
  ["zahler", "Überweisen auf dieses Konto"],
] as const;

/** Wer die neue IBAN braucht, aus den Umsätzen des Kontos; mit E-Mail oder Brief je Partner und einem Haken, wenn es erledigt ist */
export function WechselPartner({ stand, onDone }: { stand: Stand; onDone: () => Promise<unknown> }) {
  const erledigen = useServerFn(partnerErledigtFn);
  const { busy, notice, run } = useAction();
  const haken = (p: Partner) =>
    void run(async () => {
      await erledigen({ data: { id: stand.konto.id, partner: p.schluessel, erledigt: !p.erledigt } });
      await onDone();
    });
  return (
    <>
      <NoticeBanner notice={notice} />
      {GRUPPEN.map(([art, titel]) => {
        const partner = stand.partner.filter((p) => p.art === art);
        if (partner.length === 0) return null;
        return (
          <section key={art} aria-labelledby={`wechsel-${art}`}>
            <h3 id={`wechsel-${art}`} style={{ margin: 0 }}>
              {titel}
            </h3>
            <ul className="wechsel-partner">
              {partner.map((p) => (
                <li key={p.schluessel} data-erledigt={p.erledigt || undefined}>
                  {p.mitteilung ? (
                    <label className="checkbox">
                      <input type="checkbox" checked={p.erledigt} disabled={busy} onChange={() => haken(p)} aria-label={`${p.name} hat die neue IBAN`} />
                      <Wer partner={p} />
                    </label>
                  ) : (
                    <Wer partner={p} />
                  )}
                  {p.mitteilung && !p.erledigt && (
                    <span className="actions">
                      <a
                        className="btn btn-sm"
                        href={`mailto:${encodeURIComponent(p.kontakt?.email ?? "")}?subject=${encodeURIComponent(p.mitteilung.betreff)}&body=${encodeURIComponent(p.mitteilung.text)}`}
                      >
                        E-Mail<span className="visually-hidden"> an {p.name}</span>
                      </a>
                      <NewTabLink className="btn btn-sm" href={`/api/bank/wechsel-brief?konto=${stand.konto.id}&partner=${encodeURIComponent(p.schluessel)}`}>
                        Brief<span className="visually-hidden"> an {p.name}</span>
                      </NewTabLink>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

const Wer = ({ partner: { name, anzahl, letzte, summe } }: { partner: Partner }) => (
  <span className="wer">
    <span>{name}</span>
    <span className="small muted">
      {anzahl === 1 ? "1 Umsatz" : `${anzahl} Umsätze`}, zuletzt {formatDate(letzte)}, zusammen {formatEuro(Math.abs(summe))}
    </span>
  </span>
);
