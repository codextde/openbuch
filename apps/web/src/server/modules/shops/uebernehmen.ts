import { kleinunternehmerFuerLeistungstag, ossGiltAm } from "@haben/core";
import type { ShopBestellung } from "@haben/import";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { shopDaten, shopVorgaenge } from "../../db/openbuch/shops.ts";
import { reportInternalError, userMessage } from "../../errors.ts";
import { today } from "../../today.ts";
import { periodReported } from "../buchhaltung/index.ts";
import type { UmsatzStand } from "../rechnungen/index.ts";
import { kleinunternehmerStand, ladeOssWechsel } from "../stammdaten/index.ts";
import { einordnen, type Steuerlage, type Urteil } from "./einordnung.ts";
import { erstattungBuchen } from "./erstattung.ts";
import { rechnungZurBestellung } from "./rechnung.ts";
import { sammelbelegBuchen, type Tagesgruppe, type Tagesposten } from "./sammelbeleg.ts";
import { klaeren, leistungstag, type OffenerVorgang, setzen, type Shop, type Vorgang, VorgangProblem } from "./vorgang.ts";

/*
 * Macht aus aufgenommenen Vorgängen Belege. Was OpenBuch nicht sicher einordnen kann, bucht es nicht: Es steht mit dem Grund unter
 * „Zu klären“, die übrigen laufen weiter.
 */

export const GEMELDET = "Der Zeitraum ist schon ans Finanzamt gemeldet. Übernimmst du die Bestellung trotzdem, musst du die Voranmeldung berichtigen.";
export const WARTET_VERSAND = "Wartet auf den Versand.";
export const WARTET_TAG = "Kommt mit dem Sammelbeleg, sobald der Tag vorbei ist.";
export const WARTET_ZAHLUNG = "Wird mit der Zahlung auf dem Verrechnungskonto gebucht.";

async function lageAm(shop: Shop, tag: string): Promise<Steuerlage> {
  const [stand, wechsel] = [await kleinunternehmerStand(db), await ladeOssWechsel(db)];
  return { leistung: shop.leistung, kleinunternehmer: kleinunternehmerFuerLeistungstag(stand, tag), zielland: ossGiltAm(wechsel, tag), tag };
}

type Einordnung = Extract<Urteil, { ok: true }>;

/** Wie die Bestellung gebucht wird: als eigene Rechnung, mit dem Sammelbeleg des Tages oder direkt mit der Zahlung */
export function weg(belegart: Shop["belegart"], b: ShopBestellung, { behandlung, steuerangaben }: Einordnung): "rechnung" | "sammel" | "zahlung" | "von_hand" {
  if (belegart === "rechnung") return "rechnung";
  const einfach = behandlung === "regulaer" || behandlung === "kleinunternehmer";
  if (belegart === "sammel") return einfach && !steuerangaben && !b.rechnung.firma && !b.ustId ? "sammel" : "rechnung";
  if (einfach) return "sammel";
  return behandlung.startsWith("oss_") ? "zahlung" : "von_hand";
}

type Tagesbestellung = Tagesposten & Pick<Tagesgruppe, "tag" | "behandlung" | "euPrivat">;

async function bestellungUebernehmen(shop: Shop, { vorgang }: OffenerVorgang, b: ShopBestellung, umsatzStand: UmsatzStand): Promise<Tagesbestellung | null> {
  if (b.storniert && b.erstattungen.reduce((s, e) => s + e.brutto, 0) < b.brutto)
    throw new VorgangProblem("Die Bestellung ist im Shop storniert, aber nicht ganz erstattet.");
  const tag = leistungstag(shop, b);
  if (tag === null) {
    if (vorgang.grund !== WARTET_VERSAND) await setzen(vorgang.id, { grund: WARTET_VERSAND });
    return null;
  }
  const urteil = einordnen(b, await lageAm(shop, tag));
  if (!urteil.ok) throw new VorgangProblem(urteil.grund);
  if (vorgang.freigabe !== "gemeldet" && (await periodReported(db, tag))) throw new VorgangProblem(GEMELDET);
  const ziel = weg(shop.belegart, b, urteil);
  if (ziel === "von_hand")
    throw new VorgangProblem("Übernimm die Rechnung aus dem Shop von Hand unter Rechnungen › Rechnung übernehmen: Sie ist ohne deutsche Umsatzsteuer.");
  if (ziel === "zahlung") {
    if (vorgang.grund !== WARTET_ZAHLUNG) await setzen(vorgang.id, { grund: WARTET_ZAHLUNG });
    return null;
  }
  if (ziel === "sammel") {
    const behandlung = urteil.behandlung === "kleinunternehmer" ? "kleinunternehmer" : "regulaer";
    if (tag < today()) return { vorgangId: vorgang.id, bestellung: b, tag, behandlung, euPrivat: urteil.steuerangaben?.euConsumer?.isPrivateCustomer ?? false };
    if (vorgang.grund !== WARTET_TAG) await setzen(vorgang.id, { grund: WARTET_TAG });
    return null;
  }
  const { invoiceId, pruefen } = await rechnungZurBestellung(shop, b, urteil, tag, umsatzStand);
  if (pruefen) await klaeren(vorgang.id, pruefen, invoiceId);
  else await setzen(vorgang.id, { status: "gebucht", grund: "", invoiceId });
  return null;
}

/** Hält fest, warum ein Vorgang nicht ging; ein Fehler von OpenBuch selbst bleibt offen, der nächste Lauf versucht es wieder */
async function gescheitert(vorgaenge: readonly string[], error: unknown): Promise<string | null> {
  const meldung = userMessage(error);
  if (meldung === undefined) return reportInternalError("Webshop", error);
  for (const id of vorgaenge) await klaeren(id, meldung, error instanceof VorgangProblem ? error.invoiceId : null);
  return null;
}

export async function offeneVorgaenge(shopId: string, art: Vorgang["art"]): Promise<OffenerVorgang[]> {
  const t = shopVorgaenge;
  return db
    .select({ vorgang: t, daten: shopDaten.daten })
    .from(t)
    .innerJoin(shopDaten, eq(shopDaten.vorgangId, t.id))
    .where(and(eq(t.shopId, shopId), eq(t.art, art), eq(t.status, "offen")))
    .orderBy(asc(t.tag), asc(t.nummer), asc(t.externId));
}

const gruppen = (posten: Tagesbestellung[]): Tagesgruppe[] => {
  const schluessel = (p: Tagesbestellung) => `${p.tag}|${p.behandlung}|${p.euPrivat}`;
  return [...new Set(posten.map(schluessel))].map((key) => {
    const teil = posten.filter((p) => schluessel(p) === key);
    const { tag, behandlung, euPrivat } = teil[0]!;
    return { tag, behandlung, euPrivat, posten: teil };
  });
};

async function bestellungenUebernehmen(shop: Shop, umsatzStand: UmsatzStand): Promise<string[]> {
  const fehler: (string | null)[] = [];
  const tagesposten: Tagesbestellung[] = [];
  for (const offen of await offeneVorgaenge(shop.id, "bestellung")) {
    if (offen.daten.art !== "bestellung") continue;
    try {
      const posten = await bestellungUebernehmen(shop, offen, offen.daten.bestellung, umsatzStand);
      if (posten) tagesposten.push(posten);
    } catch (error) {
      fehler.push(await gescheitert([offen.vorgang.id], error));
    }
  }
  for (const gruppe of gruppen(tagesposten)) {
    try {
      await sammelbelegBuchen(shop, gruppe, umsatzStand);
    } catch (error) {
      fehler.push(
        await gescheitert(
          gruppe.posten.map((p) => p.vorgangId),
          error,
        ),
      );
    }
  }
  return fehler.filter((f) => f !== null);
}

async function erstattungenUebernehmen(shop: Shop, umsatzStand: UmsatzStand): Promise<string[]> {
  const t = shopVorgaenge;
  const fehler: (string | null)[] = [];
  for (const { vorgang, daten } of await offeneVorgaenge(shop.id, "erstattung")) {
    if (daten.art !== "erstattung") continue;
    const [bestellung] = await db
      .select()
      .from(t)
      .where(and(eq(t.shopId, shop.id), eq(t.art, "bestellung"), eq(t.externId, vorgang.bestellung)));
    try {
      if (bestellung?.status === "uebergangen")
        throw new VorgangProblem("Die Bestellung dazu ist nicht übernommen. Buche die Erstattung von Hand oder übergeh sie auch.");
      // Ohne Beleg der Bestellung wartet die Erstattung; direkt mit der Zahlung gebuchte erledigt zahlung.ts
      if (bestellung?.status !== "gebucht" || !bestellung.invoiceId) continue;
      const invoiceId = await erstattungBuchen(shop, vorgang, daten, bestellung.invoiceId, umsatzStand);
      await setzen(vorgang.id, { status: "gebucht", grund: "", invoiceId });
    } catch (error) {
      fehler.push(await gescheitert([vorgang.id], error));
    }
  }
  return fehler.filter((f) => f !== null);
}

/** Entwürfe, die eine Person prüfen sollte: Hat sie einen festgeschrieben, ist seine Bestellung übernommen */
async function gepruefteEntwuerfe(shop: Shop): Promise<void> {
  const [t, i] = [shopVorgaenge, schema.invoices];
  const fertig = await db
    .select({ id: t.id })
    .from(t)
    .innerJoin(i, eq(i.id, t.invoiceId))
    .where(and(eq(t.shopId, shop.id), eq(t.status, "klaeren"), eq(i.status, "final")));
  for (const { id } of fertig) await setzen(id, { status: "gebucht", grund: "" });
}

export async function uebernehmen(shop: Shop, umsatzStand: UmsatzStand): Promise<string[]> {
  await gepruefteEntwuerfe(shop);
  return [...(await bestellungenUebernehmen(shop, umsatzStand)), ...(await erstattungenUebernehmen(shop, umsatzStand))];
}
