import { getRouteApi, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { PasskeysCard } from "../../components/PasskeysCard.tsx";
import { PasswordCard } from "../../components/PasswordCard.tsx";
import { TwoFactorCard } from "../../components/TwoFactorCard.tsx";
import { ZugaengeCard } from "../../components/ZugaengeCard.tsx";
import { useAction } from "../../lib/use-action.ts";
import { type getZugaenge, setPasswortOnlineFn } from "../../server/functions/zugang.ts";
import { MeinZugangKarte } from "./MeinZugangKarte.tsx";

type Zugaenge = Extract<Awaited<ReturnType<typeof getZugaenge>>, { mode: "lokal" }>;

const app = getRouteApi("/_app");

/** Einstellungen › Sicherheit im Standardmodus: der eigene Zugang, dann die der anderen */
export function SicherheitBereich({ zugaenge }: { zugaenge: Zugaenge }) {
  const inhaber = app.useRouteContext().user.konto === "inhaber";
  return (
    <>
      <MeinZugangKarte />
      <PasskeysCard />
      <TwoFactorCard />
      <PasswordCard />
      <ZugaengeCard data={zugaenge} />
      {inhaber && <PasswortPruefung an={zugaenge.passwortOnline} />}
    </>
  );
}

function PasswortPruefung({ an }: { an: boolean }) {
  const router = useRouter();
  const setze = useServerFn(setPasswortOnlineFn);
  const { busy, notice, run } = useAction();
  return (
    <section className="card" aria-labelledby="passwortpruefung-heading">
      <h2 id="passwortpruefung-heading">Bekannte Passwörter ablehnen</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Neue Passwörter vergleicht OpenBuch mit einer mitgelieferten Liste der häufigsten, ohne Netz.
      </p>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={an}
          disabled={busy}
          onChange={(event) => {
            const wert = event.target.checked;
            void run(async () => {
              await setze({ data: wert });
              await router.invalidate();
            });
          }}
        />
        <span>
          Zusätzlich bei Have I Been Pwned nachsehen
          <span className="small muted" style={{ display: "block" }}>
            Der Dienst kennt Hunderte Millionen Passwörter aus Datenlecks. Er bekommt fünf Zeichen einer Prüfsumme, nie das Passwort, und die Adresse deines
            Servers.
          </span>
        </span>
      </label>
      <NoticeBanner notice={notice} />
    </section>
  );
}
