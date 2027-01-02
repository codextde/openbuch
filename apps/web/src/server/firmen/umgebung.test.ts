import { afterEach, describe, expect, it } from "vitest";
import { type Env, envSchema } from "../env.ts";
import { inFirma, inZentrale, setzeFirmen } from "./kontext.ts";
import { NUR_HAUPTFIRMA, umgebungDerFirma } from "./umgebung.ts";

const A = { nr: 1, kennung: "alpha", name: "Alpha GmbH", farbe: null };
const B = { nr: 2, kennung: "beta", name: "Beta UG", farbe: null };
const gesamt = {
  DATABASE_URL: "postgres://db/haben",
  DOCUMENTS_DIR: "/belege",
  BETTER_AUTH_URL: "https://buch.example/",
  HABEN_MAIL_SMTP_HOST: "smtp.alpha.example",
  EBAY_DELETION_TOKEN: "geheim",
  HABEN_SYSTEM_MAIL_FROM: "system@example.com",
} as Env;

afterEach(() => setzeFirmen(null));

describe("Umgebung je Firma", () => {
  it("bleibt mit einer Firma dasselbe Objekt", () => expect(umgebungDerFirma(gesamt)).toBe(gesamt));

  it("gibt der zweiten eigene Ablage und Adresse, aber nicht das Postfach der ersten", () => {
    setzeFirmen([A, B]);
    expect(inFirma(A, () => umgebungDerFirma(gesamt))).toBe(gesamt);
    expect(inFirma(B, () => umgebungDerFirma(gesamt))).toEqual({
      ...gesamt,
      DATABASE_URL: "postgres://db/haben_firma_2",
      DOCUMENTS_DIR: "/belege/firmen/2",
      BETTER_AUTH_URL: "https://buch.example/f/beta",
      HABEN_MAIL_SMTP_HOST: undefined,
      EBAY_DELETION_TOKEN: undefined,
    });
    expect(inZentrale(() => umgebungDerFirma(gesamt)).BETTER_AUTH_URL).toBe("https://buch.example/");
  });

  it("nennt ohne gewählte Firma nur, was für alle gilt", () => {
    setzeFirmen([A, B]);
    const ohne = umgebungDerFirma(gesamt);
    expect([ohne.BETTER_AUTH_URL, ohne.HABEN_MAIL_SMTP_HOST]).toEqual([gesamt.BETTER_AUTH_URL, undefined]);
    expect(() => ohne.DOCUMENTS_DIR).toThrow("Zugriff ohne gewählte Firma");
  });

  // Eine neue Variable mit einem Konto, Postfach oder Token dahinter gehört fast immer nur zur ersten Firma
  it("hat jede Variable eingeordnet: nur erste Firma, je Firma abgeleitet oder für alle", () => {
    const abgeleitet = ["DATABASE_URL", "DOCUMENTS_DIR", "BETTER_AUTH_URL", "OPENBUCH_BELEGORDNER"];
    const namen = Object.keys(envSchema.shape);
    expect(NUR_HAUPTFIRMA.filter((name) => !namen.includes(name))).toEqual([]);
    expect(namen.filter((name) => !NUR_HAUPTFIRMA.includes(name) && !abgeleitet.includes(name)).sort()).toMatchInlineSnapshot(`
      [
        "AMAZON_BUSINESS_API_URL",
        "AMAZON_LWA_TOKEN_URL",
        "AMAZON_SP_API_URL",
        "ANTHROPIC_API_KEY",
        "APP_STORE_CONNECT_URL",
        "BELEGORDNER_CLOUD_URL",
        "BETTER_AUTH_SECRET",
        "BRIEFPAPIER_PDF_WORKER_PATH",
        "DATEV_API_URL",
        "EBAY_API_URL",
        "EBAY_AUTH_URL",
        "EBAY_TOKEN_URL",
        "ELSTER_HERSTELLER_ID",
        "ELSTER_SIMULIERT_DAUER_MS",
        "ENABLE_BANKING_API_URL",
        "ENABLE_BANKING_APP_ID",
        "ENABLE_BANKING_KEY",
        "ENABLE_BANKING_KEY_FILE",
        "ERIC_DIR",
        "ERIC_DOWNLOAD_URL",
        "ERIC_HOME",
        "ERIC_LOG_DIR",
        "ERIC_SHA256",
        "ERIC_WORKER_COMMAND",
        "ERIC_WORKER_PATH",
        "ETSY_API_URL",
        "ETSY_AUTH_URL",
        "ETSY_TOKEN_URL",
        "EVATR_API_URL",
        "EXTRACTION_API_KEY",
        "EXTRACTION_BASE_URL",
        "EXTRACTION_EXTRA_BODY",
        "EXTRACTION_INPUT",
        "EXTRACTION_MAX_PAGES",
        "EXTRACTION_MODEL",
        "EXTRACTION_PROVIDER",
        "EXTRACTION_TIMEOUT_SECONDS",
        "FASTBILL_API_URL",
        "FILE_CHECK_TIME",
        "FINTS_LOKALE_TESTBANK",
        "FINTS_PRODUKT_ID",
        "GIROCODE_WORKER_PATH",
        "GOCARDLESS_API_URL",
        "GOOGLE_PLAY_STORAGE_URL",
        "GOOGLE_PLAY_TOKEN_URL",
        "HABEN_BETREIBER_DATENSCHUTZ_URL",
        "HABEN_BETREIBER_DIR",
        "HABEN_BETREIBER_IMPRESSUM_URL",
        "HABEN_BETREIBER_NAME",
        "HABEN_BETREIBER_SUPPORT_URL",
        "HABEN_COMMIT",
        "HABEN_CSP",
        "HABEN_ENCRYPTION_KEY",
        "HABEN_FIRMEN",
        "HABEN_FIRMENPORTAL_URL",
        "HABEN_LOG_FORMAT",
        "HABEN_LOG_LEVEL",
        "HABEN_METRICS_TOKEN",
        "HABEN_NUR_OEFFENTLICHE_ZIELE",
        "HABEN_READONLY",
        "HABEN_READONLY_HINWEIS",
        "HABEN_SETUP_CODE",
        "HABEN_SYSTEM_MAIL_FROM",
        "HABEN_SYSTEM_SMTP_URL",
        "HABEN_TRUSTED_PROXIES",
        "KLARNA_API_URL",
        "LAYOUTS_MAX_COUNT",
        "LAYOUTS_MAX_MB",
        "LAYOUTS_PACKAGES_URL",
        "LEXOFFICE_API_URL",
        "MAILPOSTFACH_URL",
        "MOCO_API_URL",
        "MOLLIE_API_URL",
        "OIDC_CLIENT_ID",
        "OIDC_CLIENT_SECRET",
        "OIDC_DISPLAY_NAME",
        "OIDC_GROUPS_CLAIM",
        "OIDC_GROUP_INHABER",
        "OIDC_GROUP_RECHTE",
        "OIDC_GROUP_STEUERBERATUNG",
        "OIDC_GROUP_VERTRIEB",
        "OIDC_ISSUER",
        "OIDC_ONLY",
        "OIDC_SCOPES",
        "PAYPAL_API_URL",
        "PDF_WORKER_PATH",
        "PLEO_API_URL",
        "PLIANT_API_URL",
        "PLIANT_TOKEN_URL",
        "QONTO_API_URL",
        "SEITEN_WORKER_PATH",
        "SEVDESK_API_URL",
        "SHOP_API_URL",
        "STORAGE_ENCRYPTION_KEY",
        "STRIPE_ALLOW_TEST_KEYS",
        "STRIPE_API_URL",
        "SUMUP_API_URL",
        "TEXTERKENNUNG_URL",
        "VIVID_API_URL",
      ]
    `);
  });
});
