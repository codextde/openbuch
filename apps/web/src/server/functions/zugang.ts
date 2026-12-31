import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { openInvitation } from "../anmeldung.ts";
import { offenerKontoLink } from "../konto-link.ts";
import { openPasswordLink } from "../passwort-link.ts";
import { prueftOnline, setzeOnlinePruefung } from "../passwort-pruefung.ts";
import { env } from "../env.ts";
import { linksZurueckziehen } from "../firmen/eigener-zugang.ts";
import { inFirma, inZentrale, mehrereFirmen } from "../firmen/kontext.ts";
import { firmaDerEinladung, verlangeInstallation, zugangAbgleichen } from "../firmen/zugang.ts";
import { requireFreshLogin } from "../frische-anmeldung.ts";
import { archivJahre } from "../modules/archiv/index.ts";
import { einladungSchema, ladeEin, postBereit } from "../modules/konto/index.ts";
import {
  aendereRechte,
  changesSinceLastVisit,
  EINLADUNG_GUELTIG_STUNDEN,
  listInvitations,
  listSsoAccounts,
  lockAccount,
  PASSWORT_LINK_GUELTIG_STUNDEN,
  passwortAnmeldungErlauben,
  passwortLinkErzeugen,
  passwortLinkZurueckziehen,
  rechteInputSchema,
  rechteUebersicht,
  removeAccount,
  requireFreshForOwner,
  revokeInvitation,
  unlockAccount,
  unterlagenJeZugang,
  zugaengeMitLinks,
} from "../modules/zugang/index.ts";
import { authMiddleware, readMiddleware } from "../middleware.ts";
import { hatRecht } from "../rechte/konto.ts";
import { ssoOnly } from "../sso-policy.ts";

/**
 * Standardmodus, Einstellungen → Sicherheit: Konten mit Rolle und letzter Anmeldung, Einladungen.
 * SSO-Modus, Einstellungen → Zugänge: nur die bisher per SSO angemeldeten Konten mit zuletzt bestätigter Rolle.
 */
export const getZugaenge = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const mitLohn = hatRecht(context.user, "lohn", "lesen");
    if (ssoOnly()) return { mode: "sso" as const, ssoAccounts: await listSsoAccounts(env().OIDC_ISSUER!), rechte: await rechteUebersicht(mitLohn) };
    const [{ accounts, passwordLinks }, invitations, rechte, post, passwortOnline, unterlagen] = await Promise.all([
      zugaengeMitLinks(),
      listInvitations(),
      rechteUebersicht(mitLohn),
      postBereit(),
      inZentrale(prueftOnline),
      mitLohn ? unterlagenJeZugang() : {},
    ]);
    return {
      mode: "lokal" as const,
      accounts,
      invitations,
      passwordLinks,
      rechte,
      /** Zugang oder Einladung zu „Meine Unterlagen“ mit dem Namen des Mitarbeiters */
      unterlagen: unterlagen as Record<string, string>,
      gueltigStunden: EINLADUNG_GUELTIG_STUNDEN,
      linkGueltigStunden: PASSWORT_LINK_GUELTIG_STUNDEN,
      /** Einladungen lassen sich per E-Mail senden */
      post,
      passwortOnline,
    };
  });

const baseUrl = () => env().BETTER_AUTH_URL.replace(/\/$/, "");

/** Neue Einladung mit ihrer Rolle, auf Wunsch gleich per E-Mail; der Link kommt nur in dieser Antwort vor */
export const createInvitationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(einladungSchema)
  .handler(async ({ data, context }) => {
    requireFreshLogin(context.user.signedInAt, "Einladungen erzeugst du");
    return ladeEin(context.user.id, data);
  });

export const revokeInvitationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await revokeInvitation(context.user.id, data);
    return { ok: true };
  });

const userIdSchema = z.string().min(1).max(100);

/** Link, mit dem die Steuerberatung oder „vertrieb“ ein neues Passwort setzt (#2300); er kommt nur in dieser Antwort vor */
export const createPasswordLinkFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(userIdSchema)
  .handler(async ({ data, context }) => {
    requireFreshLogin(context.user.signedInAt, "Links für ein neues Passwort erzeugst du");
    const { token, expiresAt } = await passwortLinkErzeugen(context.user.id, data);
    return { url: `${inZentrale(baseUrl)}/passwort-neu/${token}`, expiresAt };
  });

export const revokePasswordLinkFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(userIdSchema)
  .handler(async ({ data, context }) => {
    await passwortLinkZurueckziehen(context.user.id, data);
    return { ok: true };
  });

const accountAction = z.object({ userId: userIdSchema, action: z.enum(["sperren", "entsperren", "entfernen", "passwortErlauben"]) });

/** Einen anderen Zugang sperren, wieder freigeben, entfernen oder die Anmeldung mit Passwort wieder zulassen (#2280) */
export const changeAccountFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(accountAction)
  .handler(async ({ data, context }) => {
    const run = { sperren: lockAccount, entsperren: unlockAccount, entfernen: removeAccount, passwortErlauben: passwortAnmeldungErlauben }[data.action];
    await requireFreshForOwner(context.user.signedInAt, data.userId);
    await run(context.user.id, data.userId);
    await zugangAbgleichen(context.user.id, data.userId);
    return { ok: true };
  });

/** Neue Passwörter auch bei Have I Been Pwned nachschlagen */
export const setPasswortOnlineFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.boolean())
  .handler(async ({ data, context }) => {
    await verlangeInstallation(context.user.id);
    await inZentrale(() => setzeOnlinePruefung(context.user.id, data));
    return { ok: true };
  });

/** Rolle und Rechte eines anderen Zugangs ändern; seine Sitzungen enden dabei */
export const changeRightsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(rechteInputSchema)
  .handler(async ({ data, context }) => {
    const ergebnis = await aendereRechte(context.user, data);
    if (ergebnis.geaendert) await linksZurueckziehen(context.user.id, data.userId);
    return ergebnis;
  });

/**
 * Öffentlich für die Seite /einladung/<token>: ob der Link noch gilt, ohne etwas zu verändern. Im SSO-Modus gibt es
 * keine Einladungen; ob der Link je galt, verrät die Antwort dann nicht.
 */
export const checkInvitation = createServerFn({ method: "GET" })
  .validator(z.string().max(200))
  .handler(async ({ data }) => {
    if (ssoOnly()) return { valid: false as const, unavailable: true as const };
    const firma = mehrereFirmen() ? await firmaDerEinladung(data) : null;
    const invitation = firma ? await inFirma(firma, () => openInvitation(data)) : mehrereFirmen() ? null : await openInvitation(data);
    return invitation
      ? {
          valid: true as const,
          role: invitation.role,
          label: invitation.label,
          expiresAt: invitation.expiresAt,
          bearbeitet: invitation.bearbeitet,
          // Mehrere Firmen: Wer schon einen Zugang hat, nimmt die Einladung mit ihm an
          firma: firma?.name ?? null,
        }
      : { valid: false as const, unavailable: false as const };
  });

/**
 * Öffentlich für die Seite /passwort-neu/<token>: ob der Link noch gilt und für welches Konto, ohne etwas zu verändern.
 * Die E-Mail steht dort für den Passwortmanager. Im SSO-Modus gibt es kein Passwort in Haben.
 */
export const checkPasswordLink = createServerFn({ method: "GET" })
  .validator(z.string().max(200))
  .handler(async ({ data }) => {
    if (ssoOnly()) return { valid: false as const, unavailable: true as const };
    const [perMail, vonInhaber] = await inZentrale(() => Promise.all([offenerKontoLink(data), openPasswordLink(data)]));
    const link = vonInhaber ?? (perMail?.art === "passwort" ? { email: perMail.anmeldeadresse, expiresAt: perMail.expiresAt } : null);
    return link
      ? { valid: true as const, email: link.email, expiresAt: link.expiresAt, eigener: vonInhaber?.eigener ?? false }
      : { valid: false as const, unavailable: false as const };
  });

/** Startseite der Steuerberatung: was sich seit dem letzten Besuch geändert hat, und die Jahre für die Exporte; eine Auswahl für alle, deshalb die des Jahresarchivs */
export const getSteuerberatungStart = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .handler(async ({ context }) => {
    const [aenderungen, years] = await Promise.all([changesSinceLastVisit(context.user.id), archivJahre()]);
    return { aenderungen, years, role: context.user.role };
  });
