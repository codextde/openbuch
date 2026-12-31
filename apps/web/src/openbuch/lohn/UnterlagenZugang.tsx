import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { Status } from "../../components/Status.tsx";
import { ErzeugterLink } from "../../components/ZugaengeCard.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import {
  getMitarbeiterZugang,
  inviteMitarbeiterFn,
  linkMitarbeiterFn,
  setMitarbeiterEndeFn,
  unlinkMitarbeiterFn,
} from "../../server/functions/unterlagen-zugang.ts";
import { revokeInvitationFn } from "../../server/functions/zugang.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { EinladungPerMail } from "../zugang/EinladungPerMail.tsx";

type Stand = Awaited<ReturnType<typeof getMitarbeiterZugang>>;
type Person = { id: string; vorname: string; nachname: string };
type Teil = { person: Person; stand: Stand; neuLaden: () => Promise<void> };

/** Karte am Mitarbeiter: ein Zugang, der nur die eigenen Abrechnungen und Bescheinigungen sieht („Meine Unterlagen“) */
export function UnterlagenZugang({ person }: { person: Person }) {
  const darf = [useRecht("lohn"), useRecht("zugaenge")].every(Boolean);
  return darf ? <Karte key={person.id} person={person} /> : null;
}

function Karte({ person }: { person: Person }) {
  const laden = useServerFn(getMitarbeiterZugang);
  const { notice, run } = useAction();
  const [stand, setStand] = useState<Stand | null>(null);
  const neuLaden = async () => setStand(await laden({ data: person.id }));
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal beim Öffnen
  useEffect(() => void run(neuLaden), []);
  return (
    <section className="card stack" aria-labelledby="unterlagen-zugang-heading">
      <h2 id="unterlagen-zugang-heading">Meine Unterlagen</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Mit einem eigenen Zugang lädt {person.vorname} die eigenen Abrechnungen und Lohnsteuerbescheinigungen selbst herunter und sieht sonst nichts.
      </p>
      <NoticeBanner notice={notice} />
      {stand?.konto && <Verbunden key={stand.konto.userId} person={person} stand={stand} konto={stand.konto} neuLaden={neuLaden} />}
      {stand && !stand.konto && <Freigeben person={person} stand={stand} neuLaden={neuLaden} />}
      {!stand && !notice && (
        <p className="muted" role="status" style={{ margin: 0 }}>
          Zugang wird geladen …
        </p>
      )}
    </section>
  );
}

function BisFeld({ bis, onChange }: { bis: string; onChange: (bis: string) => void }) {
  return (
    <Field label="Zugriff bis (optional)" hint="Leer heißt ohne Ende. Nach dem letzten Arbeitstag folgt noch die Lohnsteuerbescheinigung.">
      {(control) => <DatumFeld {...control} name="bis" value={bis} onChange={onChange} />}
    </Field>
  );
}

function Verbunden({ person, stand, konto, neuLaden }: Teil & { konto: NonNullable<Stand["konto"]> }) {
  const setzeEnde = useServerFn(setMitarbeiterEndeFn);
  const trennen = useServerFn(unlinkMitarbeiterFn);
  const { busy, notice, run } = useAction();
  const [bis, setBis] = useState(konto.bis ?? "");
  const [fragt, setFragt] = useState(false);
  const beendet = konto.bis !== null && konto.bis < stand.heute;
  const zustand = konto.gesperrt
    ? ({ tone: "warn", text: "Gesperrt" } as const)
    : beendet
      ? ({ tone: "neutral", text: `Beendet am ${formatDate(konto.bis!)}` } as const)
      : ({ tone: "ok", text: "Verbunden" } as const);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await setzeEnde({ data: { employeeId: person.id, bis: bis || null } });
      await neuLaden();
    }, "Gespeichert.");
  }

  return (
    <>
      <div className="history-row">
        <span style={{ overflowWrap: "anywhere" }}>
          {konto.name} · {konto.email} <Status tone={zustand.tone}>{zustand.text}</Status>
        </span>
        <button type="button" className="btn" disabled={busy} onClick={() => setFragt(true)}>
          Trennen
        </button>
      </div>
      <form className="form-grid" onSubmit={nachPruefung(onSubmit)} noValidate aria-label="Zugriff auf die Unterlagen">
        <BisFeld bis={bis} onChange={setBis} />
        <div className="actions" style={{ gridColumn: "1 / -1" }}>
          <button type="submit" className="btn" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={fragt}
        title={`Zugang von ${konto.name} trennen?`}
        confirmLabel="Trennen"
        onClose={() => setFragt(false)}
        onConfirm={() =>
          void run(async () => {
            await trennen({ data: person.id });
            await neuLaden();
          })
        }
      >
        <p>Der Zugang sieht danach keine Abrechnungen mehr. Ihn selbst sperrst oder entfernst du unter Einstellungen › Sicherheit.</p>
      </ConfirmDialog>
    </>
  );
}

type NeuerLink = Awaited<ReturnType<typeof inviteMitarbeiterFn>>;

const NACHRICHT = (vorname: string) =>
  `Hallo ${vorname},\n\nab jetzt findest du deine Abrechnungen in OpenBuch. Über den Link unten legst du dir einen eigenen Zugang an.\n\nViele Grüße`;

function Freigeben({ person, stand, neuLaden }: Teil) {
  const einladen = useServerFn(inviteMitarbeiterFn);
  const zurueckziehen = useServerFn(revokeInvitationFn);
  const { busy, notice, run } = useAction();
  const [link, setLink] = useState<NeuerLink | null>(null);
  const [email, setEmail] = useState("");
  const [bis, setBis] = useState("");
  const { einladung } = stand;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nachricht = String(new FormData(event.currentTarget).get("nachricht") ?? "");
    void run(async () => {
      setLink(await einladen({ data: { employeeId: person.id, bis: bis || null, email: email.trim(), nachricht } }));
      setEmail("");
      await neuLaden();
    });
  }

  return (
    <>
      {link && (
        <ErzeugterLink
          key={link.url}
          link={{
            ...link,
            label: `${person.vorname} ${person.nachname}`,
            role: "mitarbeiter",
            rechte: {},
            unterlagen: true,
            expiresAt: new Date(link.expiresAt),
          }}
          gueltigStunden={stand.gueltigStunden}
        />
      )}
      {einladung && (
        <div className="history-row">
          <span className="small">Eingeladen, der Link gilt bis {formatDateTime(einladung.expiresAt)}. Ein neuer ersetzt ihn.</span>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await zurueckziehen({ data: einladung.id });
                setLink(null);
                await neuLaden();
              }, "Einladung zurückgezogen.")
            }
          >
            Zurückziehen
          </button>
        </div>
      )}
      <NoticeBanner notice={notice} />
      {!stand.sso && (
        <form className="form-grid" onSubmit={nachPruefung(onSubmit)} noValidate aria-label="Zu den eigenen Unterlagen einladen">
          {stand.post && <EinladungPerMail email={email} onEmail={setEmail} />}
          <BisFeld bis={bis} onChange={setBis} />
          {email.trim() !== "" && (
            <Field label="Nachricht" hint="Der Link steht darunter." style={{ gridColumn: "1 / -1" }}>
              {(control) => <textarea {...control} name="nachricht" rows={6} maxLength={2000} defaultValue={NACHRICHT(person.vorname)} />}
            </Field>
          )}
          <div className="actions" style={{ gridColumn: "1 / -1" }}>
            <button type="submit" className="btn" disabled={busy}>
              {email.trim() ? "Einladung senden" : "Einladungslink erzeugen"}
            </button>
          </div>
        </form>
      )}
      <Verbinden person={person} stand={stand} neuLaden={neuLaden} />
    </>
  );
}

/** Wer schon einen Zugang hat, etwa im Büro, sieht die eigenen Unterlagen damit */
function Verbinden({ person, stand: { frei }, neuLaden }: Teil) {
  const verbinden = useServerFn(linkMitarbeiterFn);
  const { busy, notice, run } = useAction();
  const [userId, setUserId] = useState("");
  const [offen, setOffen] = useState(false);
  const { form, error, check } = useSubmitCheck({ userId: userId ? null : "Zugang fehlt." });
  if (frei.length === 0) return null;
  return (
    <EinklappAbschnitt id="zugang-verbinden" titel="Vorhandenen Zugang verbinden" offen={offen} onOffen={setOffen} ebene={3}>
      <form
        ref={form}
        className="form-grid"
        noValidate
        aria-label="Vorhandenen Zugang verbinden"
        onSubmit={(event) => {
          event.preventDefault();
          if (!check()) return;
          void run(async () => {
            await verbinden({ data: { employeeId: person.id, userId, bis: null } });
            await neuLaden();
          });
        }}
      >
        <Field label="Zugang" error={error("userId")}>
          {(control) => (
            <Select
              {...control}
              value={userId}
              options={[{ value: "", label: "Zugang wählen" }, ...frei.map(({ id, name, email }) => ({ value: id, label: `${name} · ${email}` }))]}
              onChange={setUserId}
            />
          )}
        </Field>
        <div className="actions" style={{ gridColumn: "1 / -1" }}>
          <button type="submit" className="btn" disabled={busy}>
            Verbinden
          </button>
        </div>
      </form>
      <NoticeBanner notice={notice} />
    </EinklappAbschnitt>
  );
}
