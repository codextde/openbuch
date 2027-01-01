import { getRouteApi, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { formatDateTime } from "../lib/format.ts";
import { type EinladbareRolle, ROLLEN_LABEL } from "../lib/rollen.ts";
import { ersteRechte, type Grenze, vergebbareRollen, zugangLabel } from "../openbuch/rechte/auswahl.ts";
import { type Rechte, rechteLesen } from "../openbuch/rechte/bereiche.ts";
import { RechteDialog } from "../openbuch/rechte/RechteDialog.tsx";
import { RechteFelder } from "../openbuch/rechte/RechteFelder.tsx";
import { EinladungPerMail, EinladungsText, VersandErgebnis } from "../openbuch/zugang/EinladungPerMail.tsx";
import { Select } from "./Select.tsx";
import { useAction } from "../lib/use-action.ts";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { changeAccountFn, createInvitationFn, revokeInvitationFn, type getZugaenge } from "../server/functions/zugang.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import { Status, type StatusLook } from "./Status.tsx";
import { type Account, type Aktion, ZugangZeile } from "./ZugangZeile.tsx";
import { nachPruefung } from "../lib/felder-pruefen.ts";
import { NewTabLink } from "./NewTabLink.tsx";

type Data = Extract<Awaited<ReturnType<typeof getZugaenge>>, { mode: "lokal" }>;

const INVITATION_STATUS: Record<"offen" | "eingeloest" | "zurueckgezogen" | "abgelaufen", StatusLook> = {
  offen: { text: "Offen", tone: "info" },
  eingeloest: { text: "Eingelöst", tone: "ok" },
  zurueckgezogen: { text: "Zurückgezogen" },
  abgelaufen: { text: "Abgelaufen", tone: "warn" },
};

/** Eingeladen von der Karte am Mitarbeiter; dort wird die Einladung auch erneuert */
const NUR_UNTERLAGEN = "sieht nur die eigenen Unterlagen";

/** Was der Zugang je Rolle darf, am Feld, an dem die Wahl fällt */
const ROLLEN_HINWEIS: Record<EinladbareRolle, string> = {
  mitarbeiter: "Ein Mitarbeiter sieht und ändert nur, was du ihm unter Rechte gibst.",
  steuerberatung:
    "Die Steuerberatung liest Auswertungen, Journal, Kontenblätter, Belege und Rechnungen und lädt Dateien, DATEV-Export und Jahresarchiv herunter. Bearbeiten darf sie, was du ihr unter Rechte dazugibst.",
  vertrieb: "Mitarbeiter schreiben und versenden Angebote und bereiten Rechnungen als Entwurf vor, ohne Zahlungen und Buchhaltung.",
  inhaber: "Ein Inhaber hat dieselben Rechte wie du: buchen, festschreiben, an ELSTER senden, Einstellungen ändern, auch deinen Zugang sperren oder entfernen.",
};

export const STEUERBERATUNG_DOCS = "https://haben.app/steuerberatung.html";

const app = getRouteApi("/_app");

/** Einstellungen → Sicherheit: Zugänge mit Rolle, Einladung, Link für ein neues Passwort, Sperren und Entfernen */
export function ZugaengeCard({ data }: { data: Data }) {
  const router = useRouter();
  const change = useServerFn(changeAccountFn);
  const { user } = app.useRouteContext();
  const grenze: Grenze = user.konto === "inhaber" ? null : user.rechte;
  const { busy, notice, setNotice, run } = useAction();
  const [rechteVon, setRechteVon] = useState<Account | null>(null);
  /** Wonach der Dialog gerade fragt: Entfernen immer, Sperren nur bei einem Inhaber, dessen Tokens dabei enden */
  const [question, setQuestion] = useState<{ account: Account; action: "sperren" | "entfernen" } | null>(null);

  const act: Aktion = (userId, action, success, danach) =>
    void run(async () => {
      await change({ data: { userId, action } });
      await router.invalidate();
      danach?.();
    }, success);
  const lock = (account: Account) => act(account.id, "sperren", `${account.name} gesperrt.`);
  const remove = (account: Account) => act(account.id, "entfernen", `Zugang ${account.name} entfernt.`);

  return (
    <section className="card" aria-labelledby="zugaenge-heading">
      <h2 id="zugaenge-heading">Zugänge</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Steuerberatung, Mitarbeiter und weitere Inhaber bekommen per Einladungslink einen eigenen Zugang; was er darf, bestimmen Rolle und Rechte. Jede
        Anmeldung steht im Änderungsprotokoll. <NewTabLink href={STEUERBERATUNG_DOCS}>Mehr dazu</NewTabLink>
      </p>

      {data.accounts.map((account) => (
        <ZugangZeile
          key={account.id}
          account={account}
          eigener={account.id === user.id}
          link={data.passwordLinks.find((link) => link.userId === account.id)}
          gueltigStunden={data.linkGueltigStunden}
          busy={busy}
          run={run}
          act={act}
          onLock={() => (account.role === "inhaber" ? setQuestion({ account, action: "sperren" }) : lock(account))}
          onRemove={() => setQuestion({ account, action: "entfernen" })}
          rechte={data.rechte.konten[account.id]}
          unterlagen={account.id in data.unterlagen}
          onRechte={() => setRechteVon(account)}
        />
      ))}
      {rechteVon?.role && rechteVon.role !== "inhaber" && (
        <RechteDialog
          konto={{ id: rechteVon.id, name: rechteVon.name, role: rechteVon.role, rechte: rechteLesen(rechteVon.role, data.rechte.konten[rechteVon.id] ?? {}) }}
          grenze={grenze}
          onClose={() => setRechteVon(null)}
          onDone={(text) => {
            setRechteVon(null);
            setNotice({ tone: "ok", text });
          }}
        />
      )}

      <ConfirmDialog
        open={question?.action === "sperren"}
        title={`Zugang ${question?.account.name} sperren?`}
        confirmLabel="Sperren"
        onConfirm={() => question && lock(question.account)}
        onClose={() => setQuestion(null)}
      >
        <p>Die laufenden Sitzungen enden sofort, eine neue Anmeldung geht erst wieder, wenn ein Inhaber den Zugang freigibt.</p>
        <InhaberFolgen />
      </ConfirmDialog>
      <ConfirmDialog
        open={question?.action === "entfernen"}
        title={`Zugang ${question?.account.name} entfernen?`}
        confirmLabel="Entfernen"
        danger
        onConfirm={() => question && remove(question.account)}
        onClose={() => setQuestion(null)}
      >
        <p>Der Zugang wird mit Passwort, Passkeys und Sitzungen gelöscht. Name, E-Mail und Rolle bleiben im Änderungsprotokoll.</p>
        {question?.account.role === "inhaber" && <InhaberFolgen />}
      </ConfirmDialog>

      <Einladungen data={data} grenze={grenze} busy={busy} run={run} />
      <NoticeBanner notice={notice} />
    </section>
  );
}

/** Was beim Sperren und Entfernen eines Inhabers außer dem Zugang endet (revokeEntrances im Modul zugang) */
const InhaberFolgen = () => (
  <p>
    API-Tokens und Kalender-Abo, für die dieser Inhaber verantwortlich ist, werden deaktiviert, bis ein anderer Inhaber sie übernimmt. Scheidet er aus, widerruf
    sie besser, denn er kennt sie noch. Seine offenen Einladungen und Links für neue Passwörter gelten nicht mehr.
  </p>
);

type NeuerLink = {
  label: string;
  unterlagen?: true;
  role: EinladbareRolle;
  rechte: Rechte;
  url: string;
  expiresAt: Date;
  gesendetAn: string | null;
  fehler: string | null;
};

/** Der eben erzeugte Einladungslink mit seiner Rolle; Haben zeigt ihn nur jetzt */
export function ErzeugterLink({ link, gueltigStunden }: { link: NeuerLink; gueltigStunden: number }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <VersandErgebnis {...link} />
      <Field
        label={
          <>
            Einladungslink für „{link.label}“ · {link.unterlagen ? NUR_UNTERLAGEN : zugangLabel(link.role, link.rechte)} (wird nur jetzt angezeigt, gültig bis{" "}
            {formatDateTime(link.expiresAt)})
          </>
        }
      >
        {(control) => <input {...control} readOnly className="mono" value={link.url} onFocus={(e) => e.currentTarget.select()} />}
      </Field>
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={() => void navigator.clipboard?.writeText(link.url).then(() => setCopied(true))}>
          {copied ? "Kopiert" : "Link kopieren"}
        </button>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        {link.gesendetAn ? "Der Link gilt" : "Schick den Link auf einem sicheren Weg. Er gilt"} einmal und {gueltigStunden} Stunden; wer ihn hat, legt damit den
        Zugang
        {link.role === "inhaber" && " mit allen Rechten"} an.
      </p>
    </div>
  );
}

/** Einladen: Rolle wählen, Link erzeugen und einmal zeigen, offene zurückziehen, frühere Einladungen */
function Einladungen({ data, grenze, busy, run }: { data: Data; grenze: Grenze; busy: boolean; run: ReturnType<typeof useAction>["run"] }) {
  const router = useRouter();
  const create = useServerFn(createInvitationFn);
  const revoke = useServerFn(revokeInvitationFn);
  const { user } = app.useRouteContext();
  const [created, setCreated] = useState<NeuerLink | null>(null);
  const rollen = vergebbareRollen(grenze);
  const vorgabe = rollen.includes("steuerberatung") ? "steuerberatung" : "mitarbeiter";
  const [role, setRole] = useState<EinladbareRolle>(vorgabe);
  const [wahl, setWahl] = useState({ rechte: ersteRechte(vorgabe, grenze), einzeln: false });
  const [email, setEmail] = useState("");
  /** Offene Einladung, die das Formular mit neuem Link ersetzt */
  const [ersetzt, setErsetzt] = useState<{ id: string; label: string } | null>(null);
  const waehleRolle = (rolle: EinladbareRolle) => {
    setRole(rolle);
    setWahl({ rechte: ersteRechte(rolle, grenze), einzeln: false });
  };
  const beginne = (einladung: Data["invitations"][number] | null) => {
    setErsetzt(einladung);
    setCreated(null);
    waehleRolle(einladung?.role ?? vorgabe);
    const gespeichert = einladung && data.rechte.einladungen[einladung.id];
    setEmail(gespeichert?.email ?? "");
    if (gespeichert) setWahl({ rechte: rechteLesen(einladung.role, gespeichert.rechte), einzeln: false });
  };

  function onInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const label = String(values.get("label") ?? "").trim();
    const nachricht = String(values.get("nachricht") ?? "");
    void run(async () => {
      const { expiresAt, ...link } = await create({ data: { label, role, rechte: wahl.rechte, email: email.trim(), nachricht, ersetzt: ersetzt?.id } });
      setCreated({ label, role, rechte: wahl.rechte, ...link, expiresAt: new Date(expiresAt) });
      form.reset();
      setEmail("");
      setErsetzt(null);
      // Die nächste Einladung bekommt alle Rechte nur mit neuer Wahl
      waehleRolle(vorgabe);
      await router.invalidate();
    });
  }

  const open = data.invitations.filter((i) => i.status === "offen");

  return (
    <>
      <h3 id="zugang-einladen" style={{ margin: "8px 0 0", fontSize: 16 }}>
        Zugang einladen
      </h3>
      {/* Je Link neu: „Kopiert“ gilt nur für den Link, der gerade dasteht */}
      {created && <ErzeugterLink key={created.url} link={created} gueltigStunden={data.gueltigStunden} />}
      {open.map((invitation) => (
        <div key={invitation.id} className="history-row">
          <span className="small" style={{ overflowWrap: "anywhere" }}>
            {data.unterlagen[invitation.id]
              ? `${data.unterlagen[invitation.id]} · ${NUR_UNTERLAGEN}`
              : `${invitation.label} · ${zugangLabel(invitation.role, data.rechte.einladungen[invitation.id]?.rechte)}`}{" "}
            <Status tone={INVITATION_STATUS.offen.tone} inline>
              {INVITATION_STATUS.offen.text}
            </Status>
            <span className="small muted" style={{ display: "block" }}>
              {data.rechte.einladungen[invitation.id]?.versandtAt && `gesendet an ${data.rechte.einladungen[invitation.id]?.email}, `}
              gültig bis {formatDateTime(invitation.expiresAt)}
            </span>
          </span>
          <div className="actions">
            {!data.unterlagen[invitation.id] && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => beginne(invitation)}
                aria-label={`Einladung „${invitation.label}“ ändern oder neu senden`}
              >
                Ändern
              </button>
            )}
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await revoke({ data: invitation.id });
                  if (ersetzt?.id === invitation.id) beginne(null);
                  await router.invalidate();
                }, "Einladung zurückgezogen.")
              }
            >
              Zurückziehen
            </button>
          </div>
        </div>
      ))}
      <form noValidate className="form-grid" key={ersetzt?.id} onSubmit={nachPruefung(onInvite)} aria-label="Neue Einladung">
        {ersetzt && (
          <p className="small" style={{ margin: 0, gridColumn: "1 / -1" }}>
            Du änderst die Einladung „{ersetzt.label}“. Dabei entsteht ein neuer Link, der alte gilt nicht mehr.{" "}
            <button type="button" className="link-button" onClick={() => beginne(null)}>
              Abbrechen
            </button>
          </p>
        )}
        <Field label="Rolle" hint={ROLLEN_HINWEIS[role]} announceHint>
          {(control) => (
            <Select
              {...control}
              value={role}
              options={rollen.map((rolle) => ({ value: rolle, label: ROLLEN_LABEL[rolle] }))}
              onChange={(value) => waehleRolle(value as EinladbareRolle)}
            />
          )}
        </Field>
        <Field label="Bezeichnung">
          {(control) => (
            <input
              {...control}
              name="label"
              required
              maxLength={80}
              defaultValue={ersetzt?.label}
              placeholder={role === "steuerberatung" ? "Kanzlei Muster" : "Erika Muster"}
            />
          )}
        </Field>
        {data.post && <EinladungPerMail email={email} onEmail={setEmail} />}
        <RechteFelder role={role} {...wahl} grenze={grenze} onChange={(rechte, einzeln) => setWahl({ rechte, einzeln })} />
        {data.post && email.trim() !== "" && <EinladungsText role={role} name={user.name} />}
        <div className="actions" style={{ alignSelf: "end" }}>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {email.trim() ? "Einladung senden" : "Einladungslink erzeugen"}
          </button>
        </div>
      </form>
      <FruehereEinladungen invitations={data.invitations} />
    </>
  );
}

/** Die letzten zehn eingelösten, zurückgezogenen und abgelaufenen Einladungen */
function FruehereEinladungen({ invitations }: { invitations: Data["invitations"] }) {
  const history = invitations.filter((i) => i.status !== "offen").slice(0, 10);
  if (history.length === 0) return null;
  return (
    <details>
      <summary className="small">Frühere Einladungen</summary>
      {history.map((invitation) => (
        <div key={invitation.id} className="history-row small">
          <span style={{ overflowWrap: "anywhere" }}>
            {invitation.label} · {ROLLEN_LABEL[invitation.role]}
            {invitation.acceptedEmail ? ` · ${invitation.acceptedEmail}` : ""}
          </span>
          <Status tone={INVITATION_STATUS[invitation.status].tone} inline>
            {INVITATION_STATUS[invitation.status].text}
          </Status>
        </div>
      ))}
    </details>
  );
}
