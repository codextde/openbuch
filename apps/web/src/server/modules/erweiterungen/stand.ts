import type { ErweiterungId } from "../../../openbuch/erweiterungen/katalog.ts";
import { archiveTargetSummary, deleteArchiveTarget } from "../ablage/index.ts";
import { einkaufszugangTrennen, einkaufsuebersicht } from "../amazon-einkauf/index.ts";
import { amazonSpSummary, amazonZugangEntfernen } from "../amazon/index.ts";
import {
  listConnections,
  listFintsConnections,
  listVividConnections,
  qontoVerbindung,
  removeConnection,
  removeFintsConnection,
  removeVividConnection,
  trenneQonto,
} from "../bank/index.ts";
import { deleteInboxSettings, inboxSummary } from "../belege/index.ts";
import { ordnerEntfernen, ordnerUebersicht } from "../belegordner/index.ts";
import { disconnectEtsyConnection, etsySummary } from "../etsy/index.ts";
import { MailError, verbundenesKonto } from "../mail/index.ts";
import { listMcpTokens, mcpEnabled, revokeMcpToken } from "../mcp/index.ts";
import { anbieterUebersicht, entferneZugang } from "../online-zahlung/index.ts";
import { shopTrennen, shopUebersicht } from "../shops/index.ts";
import { deleteStoreConnection, storeConnectionsSummary } from "../stores/index.ts";
import { deleteWebhook, listWebhooks, mitAufgegebenen } from "../webhooks/index.ts";
import { entferneVerbindung, verbindungenUebersicht } from "../zahlungsdienstleister/index.ts";

/* Sammelt den Stand aller Verbindungen für Einstellungen › Erweiterungen. Jede Quelle liest und trennt über ihr eigenes Modul. */

export interface Verbindung {
  erweiterung: ErweiterungId;
  /** Quelle, die sie trennt */
  quelle: QuelleName;
  /** Kennung in der Quelle; leer, wo es nur eine gibt */
  id: string;
  name: string;
  /** Was über diese Verbindung läuft, wenn es am Anbieter mehrere Wege gibt */
  zweck: string;
  /** Letzter Abruf oder letzte Nutzung */
  zuletzt: string | null;
  fehler: string;
  /** Von Hand oder durch den Betreiber angehalten */
  pause: boolean;
  /** Hier nichts zu trennen: vom Betreiber eingestellt oder nur auf der eigenen Seite, weil es eine frische Anmeldung braucht */
  fest: boolean;
}

type Teil = Pick<Verbindung, "erweiterung" | "name"> & Partial<Omit<Verbindung, "quelle" | "zuletzt">> & { zuletzt?: Date | string | null };

interface Quelle {
  liste: () => Promise<Teil[]>;
  trennen: (actor: string, id: string) => Promise<unknown>;
}

/** Jeder Dienst mit Adapter ist auch eine Erweiterung (erweiterungen.test.ts) */
type DienstleisterId = Extract<
  ErweiterungId,
  "paypal" | "stripe" | "ebay" | "shopify" | "woocommerce" | "shopware" | "epages" | "mollie" | "sumup" | "gocardless" | "klarna" | "pleo" | "pliant"
>;

const UMSAETZE = "Umsätze abrufen";
const rechner = (url: string): string => (URL.canParse(url) ? new URL(url).host : url);
const kontonamen = (konten: { name: string }[]): string => konten.map((k) => k.name).join(", ");

type Token = Awaited<ReturnType<typeof listMcpTokens>>[number];

/** Wofür ein Token da ist, sagen Name und Rechte; ein Feld dafür gibt es nicht */
function tokenZweck({ name, scopes }: Token): ErweiterungId {
  if (/\bn8n\b/i.test(name)) return "n8n";
  if (/kimai/i.test(name)) return "kimai";
  if (scopes.length > 0 && scopes.every((recht) => recht === "adressbuch:lesen")) return "carddav";
  return scopes.some((recht) => recht.startsWith("haben:")) ? "mcp" : "api";
}

const QUELLEN = {
  enablebanking: {
    liste: async () =>
      (await listConnections()).map((v) => ({
        erweiterung: "enablebanking",
        id: v.id,
        name: v.aspspName,
        zuletzt: v.lastSyncAt,
        fehler: v.status === "abgelaufen" ? "Die Freigabe ist abgelaufen. Melde dich neu an." : (v.lastError ?? ""),
      })),
    trennen: removeConnection,
  },
  fints: {
    liste: async () =>
      (await listFintsConnections()).map((v) => ({ erweiterung: "fints", id: v.id, name: v.bankName, zuletzt: v.lastSyncAt, fehler: v.lastError ?? "" })),
    trennen: removeFintsConnection,
  },
  vivid: {
    liste: async () =>
      (await listVividConnections()).map((v) => ({
        ...{ erweiterung: "vivid", id: v.id, name: kontonamen(v.accounts) || "Vivid" },
        ...{ zuletzt: v.lastSyncAt, fehler: v.lastError ?? "" },
      })),
    trennen: removeVividConnection,
  },
  qonto: {
    liste: async () => {
      const q = await qontoVerbindung();
      return q ? [{ erweiterung: "qonto", name: kontonamen(q.konten) || "Qonto", zuletzt: q.lastSyncAt, fehler: q.lastError }] : [];
    },
    trennen: trenneQonto,
  },
  dienstleister: {
    // Die Zahlungen eines Webshops gehören zu seinem Shop und werden mit ihm getrennt
    liste: async () => {
      const [{ verbindungen }, { shops }] = await Promise.all([verbindungenUebersicht(), shopUebersicht()]);
      const vomShop = new Set(shops.map((s) => s.konto?.id));
      return verbindungen
        .filter((v) => !v.bankAccountId || !vomShop.has(v.bankAccountId))
        .map((v) => ({
          ...{ erweiterung: v.provider as DienstleisterId, id: v.id, name: v.name, zweck: UMSAETZE },
          ...{ zuletzt: v.lastSyncAt, fehler: v.lastError ?? "" },
        }));
    },
    trennen: entferneVerbindung,
  },
  bezahlen: {
    liste: async () =>
      (await anbieterUebersicht()).flatMap(({ provider, verbindung: v }) =>
        v ? [{ erweiterung: provider, id: provider, name: v.accountName || v.accountId, zweck: "Rechnungen online bezahlen", fehler: v.lastError ?? "" }] : [],
      ),
    trennen: async (actor, id) => {
      const anbieter = (await anbieterUebersicht()).find((a) => a.provider === id);
      if (anbieter) await entferneZugang(actor, anbieter.provider);
    },
  },
  shop: {
    liste: async () =>
      (await shopUebersicht()).shops
        .filter((s) => s.verbunden)
        .map((s) => ({ erweiterung: s.anbieter, id: s.id, name: s.name, zuletzt: s.letzterAbruf, fehler: s.letzterFehler || (s.konto?.fehler ?? "") })),
    trennen: shopTrennen,
  },
  etsy: {
    liste: async () => {
      const e = await etsySummary();
      return e.connected ? [{ erweiterung: "etsy", name: e.shopName || e.shopId, zuletzt: e.lastSyncAt, fehler: e.lastError ?? "" }] : [];
    },
    trennen: disconnectEtsyConnection,
  },
  amazon: {
    liste: async () => {
      const a = await amazonSpSummary();
      return a.configured ? [{ erweiterung: "amazon", name: "Verkäuferkonto", zuletzt: a.lastCheckAt, fehler: a.lastError ?? "", pause: !a.aktiv }] : [];
    },
    trennen: amazonZugangEntfernen,
  },
  store: {
    liste: async () =>
      (await storeConnectionsSummary()).map((s) => ({ erweiterung: s.store, id: s.store, name: s.label, zuletzt: s.lastSyncAt, fehler: s.lastError ?? "" })),
    trennen: async (actor, id) => {
      const store = (await storeConnectionsSummary()).find((s) => s.store === id);
      if (store) await deleteStoreConnection(actor, store.store);
    },
  },
  postfach: {
    liste: async () => {
      const { settings: s } = await inboxSummary();
      return s
        ? [
            {
              erweiterung: "postfach",
              name: s.username || s.host || "Postfach",
              zuletzt: s.lastRunAt,
              fehler: s.lastError ?? "",
              pause: !s.enabled,
              fest: s.managed,
            },
          ]
        : [];
    },
    trennen: deleteInboxSettings,
  },
  ordner: {
    liste: async () =>
      (await ordnerUebersicht()).ordner.map((o) => ({
        erweiterung: o.art,
        id: o.id,
        name: o.name,
        zuletzt: o.letzterLauf,
        fehler: o.letzterFehler,
        pause: !o.aktiv,
      })),
    trennen: ordnerEntfernen,
  },
  einkauf: {
    liste: async () => {
      const { zugang } = await einkaufsuebersicht();
      return zugang?.verbunden ? [{ erweiterung: "amazon-business", name: "Einkäufe", zuletzt: zugang.letzterAbruf, fehler: zugang.letzterFehler }] : [];
    },
    trennen: einkaufszugangTrennen,
  },
  archiv: {
    liste: async () => {
      const { target } = await archiveTargetSummary();
      return target ? [{ erweiterung: "paperless", name: rechner(target.url), pause: !target.enabled }] : [];
    },
    trennen: deleteArchiveTarget,
  },
  mailkonto: {
    liste: async () => {
      const konto = await verbundenesKonto();
      const fehler = konto?.revokedAt ? "Der Zugriff wurde beendet. Verbinde das Postfach neu." : "";
      return konto ? [{ erweiterung: "mailkonto", name: konto.address!, fehler, fest: true }] : [];
    },
    trennen: () => Promise.reject(new MailError("Das Postfach für den Versand trennst du unter Einstellungen › E-Mail.")),
  },
  webhook: {
    liste: async () => {
      const [webhooks, gescheitert] = await Promise.all([listWebhooks(), mitAufgegebenen()]);
      return webhooks
        .filter((w) => /n8n/i.test(w.url))
        .map((w) => ({
          ...{ erweiterung: "n8n", id: w.id, name: rechner(w.url), zweck: "Webhook", pause: !w.enabled },
          fehler: gescheitert.includes(w.id) ? "Meldungen kamen nicht an." : "",
        }));
    },
    trennen: (actor, id) => deleteWebhook(actor, id),
  },
  token: {
    liste: async () => {
      const [tokens, an] = await Promise.all([listMcpTokens(), mcpEnabled()]);
      return tokens.filter((t) => t.status === "aktiv").map((t) => ({ erweiterung: tokenZweck(t), id: t.id, name: t.name, zuletzt: t.lastUsedAt, pause: !an }));
    },
    trennen: (actor, id) => revokeMcpToken(actor, id),
  },
} as const satisfies Record<string, Quelle>;

export type QuelleName = keyof typeof QUELLEN;
export const QUELLNAMEN = Object.keys(QUELLEN) as [QuelleName, ...QuelleName[]];

export async function erweiterungenStand(): Promise<Verbindung[]> {
  const listen = await Promise.all(
    QUELLNAMEN.map(async (quelle) =>
      ((await QUELLEN[quelle].liste()) as Teil[]).map((v) => ({
        ...{ id: "", zweck: "", fehler: "", pause: false, fest: false },
        ...v,
        ...{ quelle, zuletzt: v.zuletzt ? new Date(v.zuletzt).toISOString() : null },
      })),
    ),
  );
  return listen.flat();
}

export async function erweiterungTrennen(actor: string, quelle: QuelleName, id: string): Promise<void> {
  await QUELLEN[quelle].trennen(actor, id);
}
