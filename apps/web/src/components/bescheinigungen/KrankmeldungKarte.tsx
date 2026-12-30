import { EAU_ANTWORTEN, type EauStand, kalenderjahr, monatsname } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { saveAbwesenheitFn } from "../../server/functions/lohn-abwesenheiten.ts";
import { loescheKrankmeldungFn } from "../../server/functions/krankmeldungen.ts";
import { NewTabLink } from "../NewTabLink.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Status, type StatusTone } from "../Status.tsx";
import { AntwortDialog } from "./AntwortDialog.tsx";
import type { Krankheit } from "./typen.ts";

export function eauText(s: EauStand, privat: boolean): { wort: string; ton: StatusTone; text: string } {
  switch (s.stand) {
    case "unnoetig":
      return { wort: "Nicht nötig", ton: "neutral", text: "So kurz krank braucht es kein Attest." };
    case "geplant":
      return {
        wort: "Geplant",
        ton: "neutral",
        text: privat
          ? `Bis ${formatDate(s.ab)} sollte die Bescheinigung auf Papier da sein.`
          : `Ab ${formatDate(s.ab)} kann die Krankenkasse antworten. Früher bringt die Abfrage nichts.`,
      };
    case "faellig":
      return {
        wort: "Fällig",
        ton: "warn",
        text: privat ? "Lass dir die Bescheinigung auf Papier geben." : `Seit ${formatDate(s.ab)} lässt sich die Krankmeldung abfragen.`,
      };
    case "angefragt":
      return { wort: "Angefragt", ton: "info", text: `Am ${formatDate(s.am)}. Meist antwortet die Krankenkasse am nächsten Arbeitstag.` };
    case "zwischenbescheid":
      return { wort: "In Prüfung", ton: "info", text: `Die Krankenkasse meldet sich bis ${formatDate(s.bis)} von selbst.` };
    case "fehlt":
      return { wort: "Nicht vorhanden", ton: "danger", text: EAU_ANTWORTEN.fehlt.hilfe };
    case "da":
      return s.offenAb
        ? {
            wort: "Folgebescheinigung fehlt",
            ton: "warn",
            text: `Ab ${formatDate(s.offenAb)} ist keine Zeit belegt.${s.naechsteAbfrage ? ` Abfragen lohnt ab ${formatDate(s.naechsteAbfrage)}.` : ""}`,
          }
        : s.unterschiede.length > 0
          ? { wort: "Weicht ab", ton: "warn", text: "Die gemeldete Zeit passt nicht zu der eingetragenen." }
          : { wort: "Liegt vor", ton: "ok", text: "" };
  }
}

const UNTERSCHIED: Record<string, string> = {
  beginn: "Die Krankmeldung beginnt später, als das Attest nötig war. Für die Tage davor fehlt der Nachweis; frag die Person danach.",
  frueher: "Die Krankmeldung beginnt vor dem ersten Tag, den du eingetragen hast.",
  laenger: "Die Krankmeldung dauert länger, als du eingetragen hast. Kam die Person früher zurück, ist das in Ordnung.",
};

/** Übernimmt den Beginn des Attests und, solange das Ende offen ist, den letzten gemeldeten Tag */
function Uebernehmen({ stand }: { stand: Krankheit }) {
  const router = useRouter();
  const speichern = useServerFn(saveAbwesenheitFn);
  const { busy, notice, run } = useAction();
  const [zuKorrigieren, setZuKorrigieren] = useState<string[]>([]);
  const { abwesenheit: a, antworten } = stand;
  const belegt = antworten.filter((k) => k.von !== null && k.bis !== null);
  const ab = belegt.map((k) => k.von!).sort()[0];
  const bis = belegt
    .map((k) => k.bis!)
    .sort()
    .at(-1);
  const neu = { von: ab && ab < a.von ? ab : a.von, bescheinigungAb: ab ?? null, bis: a.bis ?? bis ?? null };
  if (!ab || (neu.von === a.von && neu.bescheinigungAb === a.bescheinigungAb && neu.bis === a.bis)) {
    return zuKorrigieren.length > 0 ? (
      <NoticeBanner notice={{ tone: "info", text: `Übernommen. Schon festgeschrieben und mit einer Korrektur zu ändern: ${zuKorrigieren.join(", ")}.` }} />
    ) : null;
  }
  return (
    <div className="stack" style={{ gap: 8 }}>
      <NoticeBanner notice={notice} />
      <p className="small" style={{ margin: 0 }}>
        Neu wäre: {formatDate(neu.von)} bis {neu.bis ? formatDate(neu.bis) : "offen"}, Attest ab {formatDate(ab)}.
        {a.bis === null && neu.bis && " Übernimm das erst, wenn die Person wieder da ist: Es trägt auch das Ende ein."}
      </p>
      <div>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setZuKorrigieren((await speichern({ data: { ...a, ...neu } })).zuKorrigieren);
              await router.invalidate({ sync: true });
            })
          }
        >
          In die Abwesenheit übernehmen
        </button>
      </div>
    </div>
  );
}

function Antworten({ stand, darf }: { stand: Krankheit; darf: boolean }) {
  const router = useRouter();
  const loeschen = useServerFn(loescheKrankmeldungFn);
  const { busy, notice, run } = useAction();
  if (stand.antworten.length === 0) return null;
  return (
    <>
      <NoticeBanner notice={notice} />
      <ul className="lohn-verlauf">
        {stand.antworten.toReversed().map((k) => (
          <li key={k.id}>
            <div>
              <strong>{EAU_ANTWORTEN[k.antwort].label}</strong>
              <p className="small">
                {[k.von && k.bis ? `krankgeschrieben ${formatDate(k.von)} bis ${formatDate(k.bis)}` : "", `eingetragen für ${formatDate(k.am)}`, k.notiz]
                  .filter(Boolean)
                  .join(", ")}
              </p>
            </div>
            {darf && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await loeschen({ data: { id: k.id } });
                    await router.invalidate({ sync: true });
                  })
                }
              >
                Entfernen<span className="visually-hidden">: {EAU_ANTWORTEN[k.antwort].label}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Stand der Krankmeldung: was die Krankenkasse geantwortet hat und was noch fehlt */
export function KrankmeldungKarte({ stand, darf }: { stand: Krankheit; darf: boolean }) {
  const [offen, setOffen] = useState(false);
  const { eau, person } = stand;
  const { wort, ton, text } = eauText(eau, person.privat);
  return (
    <section className="card stack" aria-labelledby="eau-heading">
      <h2 id="eau-heading" style={{ margin: 0 }}>
        Krankmeldung
      </h2>
      <Status tone={ton} {...(ton === "warn" || ton === "danger" ? { emphasis: "notice" as const } : {})} detail={text || undefined}>
        {wort}
      </Status>
      {eau.stand === "da" &&
        eau.unterschiede.map((u) => (
          <p key={u} className="small" style={{ margin: 0 }}>
            {UNTERSCHIED[u]}
          </p>
        ))}
      {darf && eau.stand === "da" && <Uebernehmen stand={stand} />}
      <Antworten stand={stand} darf={darf} />
      {stand.dokumente.length > 0 && (
        <p className="small" style={{ margin: 0 }}>
          In der Personalakte:{" "}
          {stand.dokumente.map((d, i) => (
            <span key={d.id}>
              {i > 0 && ", "}
              <NewTabLink href={`/api/personalakte/${d.id}`}>{d.filename}</NewTabLink>
            </span>
          ))}
        </p>
      )}
      {darf && (
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => setOffen(true)}>
            Krankmeldung eintragen
          </button>
        </div>
      )}
      {offen && <AntwortDialog stand={stand} onClose={() => setOffen(false)} />}
    </section>
  );
}

/** Frühere Krankheiten, die die sechs Wochen verkürzen können */
export function VorerkrankungHinweis({ stand }: { stand: Krankheit }) {
  const dieselben = stand.frueher.filter((f) => f.dieselbe);
  return (
    <p className="small" style={{ margin: 0 }}>
      {dieselben.length > 0
        ? `Als dieselbe Krankheit eingetragen: ${dieselben.map((f) => `${formatDate(f.von)} bis ${formatDate(f.bis)}`).join(", ")}. `
        : "Bisher zählt keine davon als dieselbe Krankheit. "}
      Ob die Tage zusammenzählen, sagt nur die Krankenkasse. In der Regel antwortet sie erst, wenn alle Krankheiten zusammen mindestens 30 Tage dauern. Die
      Antwort trägst du bei der Abwesenheit unter „Dieselbe Krankheit wie“ ein:{" "}
      <Link to="/lohn/abwesenheiten/$id" params={{ id: stand.person.id }}>
        Abwesenheiten von {stand.person.name}
      </Link>
      .
    </p>
  );
}

/** Wozu die Verdienstbescheinigung dient und ob die Monate dafür da sind */
export function VerdienstHinweis({ stand }: { stand: Krankheit }) {
  const { fortzahlung: f, anlass, monate, abwesenheit: a } = stand;
  const monat = monatsname(kalenderjahr(a.von), Number(a.von.slice(5, 7)));
  return (
    <div className="stack" style={{ gap: 8 }}>
      <p className="small" style={{ margin: 0 }}>
        {anlass === "krank"
          ? f?.lohnBis
            ? `Nötig, wenn die Krankheit über den ${formatDate(f.lohnBis)} hinaus dauert. Dann zahlt die Krankenkasse Krankengeld.`
            : "Ohne Lohnfortzahlung zahlt die Krankenkasse von Anfang an Krankengeld."
          : anlass === "kind_krank"
            ? "Die Krankenkasse zahlt Kinderkrankengeld aus dem ausgefallenen Netto."
            : "Die Krankenkasse zahlt bis 13 Euro am Tag, die Firma stockt bis zum Netto der letzten drei Monate auf (§ 20 MuSchG)."}
      </p>
      {monate === 0 && (
        <p className="small" style={{ margin: 0 }}>
          {anlass === "kind_krank"
            ? `Für ${monat} gibt es noch keine festgeschriebene Abrechnung.`
            : `Vor ${monat} gibt es keine festgeschriebene Abrechnung in OpenBuch.`}{" "}
          Nimm die Werte aus dem bisherigen Programm.
        </p>
      )}
    </div>
  );
}
