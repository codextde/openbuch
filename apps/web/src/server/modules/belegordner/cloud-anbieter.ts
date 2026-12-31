import { z } from "zod";
import { type Anmeldeclient, type Anmeldedienst, erneuereToken, kontoAus, type tauscheCode, widerrufeGoogle } from "../../anbieter-anmeldung.ts";
import { ausgehend } from "../../ausgehend.ts";
import type { CloudArt } from "../../db/openbuch/belegordner.ts";
import { env } from "../../env.ts";
import { type CloudHttp, type CloudOrdner, cloudHttp } from "./cloud-http.ts";
import { dropbox } from "./dropbox.ts";
import { googledrive } from "./googledrive.ts";
import { onedrive } from "./onedrive.ts";
import { OrdnerError, type Quelle } from "./quelle.ts";

/*
 * Was OneDrive, Google Drive und Dropbox unterscheidet: Adressen, Umfang des Zugriffs, Konto und Widerruf. Der Umfang ist der kleinste,
 * mit dem OpenBuch Dateien holen und in den Unterordner verschieben kann; docs/belegordner.md nennt ihn je Anbieter und warum.
 */

const adresse = (sonst: string) => env().BELEGORDNER_CLOUD_URL ?? sonst;

export interface Cloud {
  /** Unterordner zum Auswählen; null: ganz oben */
  ordner(eltern: string | null): Promise<CloudOrdner[]>;
  quelle(ordner: { adresse: string; ziel: string }): Quelle;
}

type Tausch = Awaited<ReturnType<typeof tauscheCode>>;

interface Anbieter {
  name: string;
  /** Bei wem man sich anmeldet */
  bei: string;
  dienst: (tenant: string) => Omit<Anmeldedienst, "name" | "worum" | "fehler">;
  /** Rechte, ohne die es nicht geht */
  rechte: readonly string[];
  basis: () => string;
  gruende: readonly (readonly [RegExp, string])[];
  cloud: (http: CloudHttp) => Cloud;
  konto: (tausch: Tausch) => Promise<{ address: string; accountId: string } | null>;
  /** Beendet den Zugriff auch beim Anbieter; false: Das geht dort nicht oder ist gescheitert */
  widerrufen: (client: Anmeldeclient, refreshToken: string) => Promise<boolean>;
}

const microsoft = (tenant: string) => `${adresse("https://login.microsoftonline.com")}/${encodeURIComponent(tenant || "common")}/oauth2/v2.0`;
const DATEIEN = "https://graph.microsoft.com/Files.ReadWrite";
const DRIVE = "https://www.googleapis.com/auth/drive";
const DROPBOX = ["files.metadata.read", "files.content.read", "files.content.write"];
const dropboxApi = () => `${adresse("https://api.dropboxapi.com")}/2`;

/** Anfrage ohne Inhalt an die Dropbox-API außerhalb eines Laufs */
const beiDropbox = (pfad: string, token: string) =>
  ausgehend(`${dropboxApi()}/${pfad}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) }).catch(
    () => null,
  );

export const ANBIETER: Record<CloudArt, Anbieter> = {
  onedrive: {
    ...{ name: "OneDrive", bei: "Microsoft", rechte: [DATEIEN] },
    dienst: (tenant) => ({
      ...{ anmeldung: `${microsoft(tenant)}/authorize`, token: `${microsoft(tenant)}/token`, pkce: true },
      parameter: { scope: `openid email profile offline_access ${DATEIEN}`, prompt: "select_account" },
      beimErneuern: { scope: `offline_access ${DATEIEN}` },
    }),
    basis: () => `${adresse("https://graph.microsoft.com")}/v1.0`,
    gruende: [
      [/SPO license|mysite not found|ResourceNotFound.*User's mysite/i, "Zu diesem Microsoft-Konto gehört kein OneDrive."],
      [/quotaLimitReached|insufficientStorage/i, "In OneDrive ist kein Platz mehr."],
    ],
    cloud: onedrive,
    konto: async ({ idToken }) => kontoAus("microsoft", idToken),
    widerrufen: async () => false,
  },
  googledrive: {
    ...{ name: "Google Drive", bei: "Google", rechte: [DRIVE] },
    dienst: () => ({
      ...{ anmeldung: `${adresse("https://accounts.google.com")}/o/oauth2/v2/auth`, token: `${adresse("https://oauth2.googleapis.com")}/token`, pkce: true },
      // Google gibt den dauerhaften Zugriff (Refresh-Token) nur mit „offline“ und nach erneuter Zustimmung heraus
      parameter: { scope: `openid email ${DRIVE}`, access_type: "offline", prompt: "consent" },
    }),
    basis: () => `${adresse("https://www.googleapis.com")}/drive/v3`,
    gruende: [
      [/accessNotConfigured|SERVICE_DISABLED/, "Die Google Drive API ist in deinem Projekt bei Google noch nicht eingeschaltet."],
      [/insufficientFilePermissions/, "Dieses Google-Konto darf Dateien in dem Ordner nicht verschieben. Gib ihm dort das Recht zum Bearbeiten."],
      [/storageQuotaExceeded/, "In Google Drive ist kein Platz mehr."],
    ],
    cloud: googledrive,
    konto: async ({ idToken }) => kontoAus("google", idToken),
    widerrufen: (_client, refreshToken) => widerrufeGoogle(adresse("https://oauth2.googleapis.com"), refreshToken),
  },
  dropbox: {
    ...{ name: "Dropbox", bei: "Dropbox", rechte: DROPBOX },
    dienst: () => ({
      ...{ anmeldung: `${adresse("https://www.dropbox.com")}/oauth2/authorize`, token: `${adresse("https://api.dropboxapi.com")}/oauth2/token` },
      // PKCE beschreibt Dropbox nur für Apps ohne Clientschlüssel
      pkce: false,
      parameter: { token_access_type: "offline", scope: ["account_info.read", ...DROPBOX].join(" ") },
    }),
    basis: dropboxApi,
    gruende: [
      [/missing_scope/, "Der App fehlt bei Dropbox ein Recht. Setz dort unter „Permissions“ die drei Rechte für Dateien und melde dich neu an."],
      [/not_found/, "Dropbox findet den Ordner oder die Datei nicht mehr."],
      [/insufficient_space/, "In Dropbox ist kein Platz mehr."],
    ],
    cloud: dropbox,
    async konto({ zugriffstoken }) {
      const response = await beiDropbox("users/get_current_account", zugriffstoken);
      const konto = z
        .object({ account_id: z.string().min(1), email: z.string().min(1) })
        .safeParse(response?.ok ? await response.json().catch(() => null) : null);
      return konto.success ? { address: konto.data.email, accountId: konto.data.account_id } : null;
    },
    /** Dropbox beendet mit dem Zugriffstoken auch den Refresh-Token */
    async widerrufen(client, refreshToken) {
      const neu = await erneuereToken(dienstVon("dropbox", ""), client, refreshToken).catch(() => null);
      return neu !== null && ((await beiDropbox("auth/token/revoke", neu.access_token))?.ok ?? false);
    },
  },
};

export const dienstVon = (art: CloudArt, tenant: string): Anmeldedienst => ({
  ...ANBIETER[art].dienst(tenant),
  name: ANBIETER[art].bei,
  worum: { was: "das Konto", recht: "der Zugriff auf Dateien" },
  fehler: (text) => new OrdnerError(text),
});

export const cloudVon = (art: CloudArt, token: (abgelehnt?: string) => Promise<string>): Cloud => {
  const { name, basis, gruende, cloud } = ANBIETER[art];
  return cloud(cloudHttp({ name, basis: basis(), gruende, token }));
};
