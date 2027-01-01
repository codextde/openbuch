import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { texterkennung } from "./dienst.ts";

/* Der HTTP-Dienst um Tesseract; das Programm ersetzt hier ein kleines Skript, damit der Test überall läuft */

const ordner = mkdtempSync(join(tmpdir(), "openbuch-texterkennung-"));
const offen: ReturnType<typeof texterkennung>[] = [];
afterEach(() => {
  for (const server of offen.splice(0)) server.closeAllConnections();
});
afterAll(() => rmSync(ordner, { recursive: true, force: true }));

async function starte(skript: string, dauer?: number) {
  const befehl = join(ordner, `befehl-${offen.length}-${Date.now()}`);
  writeFileSync(befehl, `#!/bin/sh\n${skript}\n`);
  chmodSync(befehl, 0o755);
  const server = texterkennung({ befehl, ...(dauer !== undefined && { dauer }) });
  offen.push(server);
  await new Promise<void>((fertig) => server.listen(0, "127.0.0.1", fertig));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const KOPF = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n1\t1\t0\t0\t0\t0\t0\t0\t1240\t1754\t-1\t\n";
const tabelle = (...woerter: [text: string, sicherheit: number][]) =>
  KOPF + woerter.map(([text, conf], nr) => `5\t1\t1\t1\t1\t${nr}\t0\t0\t9\t9\t${conf}\t${text}\n`).join("");

/** Ein Tesseract, das je nach `--psm` eine andere Tabelle liefert und seine Läufe mitschreibt */
async function liest(tabellen: { block: string; richtung: string | null }) {
  const ort = mkdtempSync(join(ordner, "liest-"));
  writeFileSync(join(ort, "6"), tabellen.block);
  if (tabellen.richtung !== null) writeFileSync(join(ort, "1"), tabellen.richtung);
  const adresse = await starte(`cat > /dev/null; echo "$6" >> ${ort}/laeufe; exec cat "${ort}/$6"`);
  const antwort = await seite(adresse);
  return { status: antwort.status, text: await antwort.text(), laeufe: readFileSync(join(ort, "laeufe"), "utf8").trim().split("\n") };
}

const seite = (adresse: string, body: BodyInit = "bild") => fetch(`${adresse}/seite`, { method: "POST", body });

describe("Texterkennung als HTTP-Dienst", () => {
  it("gibt das Bild an Tesseract und die Tabelle zurück", async () => {
    const adresse = await starte('echo "$*"; cat');
    const antwort = await seite(adresse, "inhalt des bilds");
    expect(antwort.status).toBe(200);
    expect(await antwort.text()).toBe("stdin stdout -l deu+eng --psm 6 --dpi 300 tsv\ninhalt des bilds");
  });

  it("meldet sich gesund und kennt nur seine zwei Wege", async () => {
    const adresse = await starte("cat");
    expect((await fetch(`${adresse}/gesund`)).status).toBe(200);
    expect((await fetch(`${adresse}/seite`)).status).toBe(404);
    expect((await fetch(`${adresse}/andere`, { method: "POST", body: "x" })).status).toBe(404);
  });

  it("sagt, warum es nicht ging: kein Bild, unlesbar, zu lange", async () => {
    expect((await seite(await starte("cat"), "")).status).toBe(400);
    expect((await seite(await starte("cat > /dev/null; exit 1"))).status).toBe(422);
    expect((await seite(await starte("exec sleep 30", 200))).status).toBe(504);
  });

  it("sagt 503, wenn Tesseract gar nicht erst startet: Dann gilt die Seite nicht als unlesbar", async () => {
    const server = texterkennung({ befehl: join(ordner, "fehlt") });
    offen.push(server);
    await new Promise<void>((fertig) => server.listen(0, "127.0.0.1", fertig));
    expect((await seite(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)).status).toBe(503);
  });

  it("liest eine Seite nach der anderen und lässt höchstens vier warten", async () => {
    const adresse = await starte(`cat > /dev/null; mkdir ${ordner}/belegt || exit 1; sleep 0.2; rmdir ${ordner}/belegt; echo ok`);
    const status = (await Promise.all(Array.from({ length: 6 }, () => seite(adresse)))).map((antwort) => antwort.status);
    expect(status.toSorted()).toEqual([200, 200, 200, 200, 503, 503]);
  });
});

describe("Seite in der falschen Richtung", () => {
  const RICHTIG = tabelle(["Rechnung", 96], ["732,45", 91]);

  it("liest eine sicher gelesene Seite nur einmal", async () => {
    const block = tabelle(["Rechnung", 96], ["732,45", 91], ["€", 41]);
    expect(await liest({ block, richtung: RICHTIG })).toEqual({ status: 200, text: block, laeufe: ["6"] });
  });

  it("liest eine unsichere noch einmal mit Suche nach der Richtung und nimmt das bessere", async () => {
    const unsinn = tabelle(["Sunuysey", 52], ["“SE", 12], ["9000", 88], ["ÖLLZP", 41]);
    expect(await liest({ block: unsinn, richtung: RICHTIG })).toEqual({ status: 200, text: RICHTIG, laeufe: ["6", "1"] });
  });

  it("bleibt beim ersten Lauf, wenn der zweite weniger sicher liest, auch bei besserem Mittel; unsichere Wörter fallen weg", async () => {
    const block = tabelle(["Hafenkontor", 92], ["RE-2026-0815", 91], ["Kundereusverer", 2], ["47110", 61]);
    const gelesen = await liest({ block, richtung: tabelle(["Hafenkontor", 96]) });
    expect(gelesen.text).toBe(tabelle(["Hafenkontor", 92], ["RE-2026-0815", 91], ["47110", 61]).replace("\t1\t2\t0", "\t1\t3\t0"));
  });

  it("sagt 503, wenn für den zweiten Lauf kein Platz ist: Die App fragt später wieder", async () => {
    const adresse = await starte('cat > /dev/null; rm "$0"; echo nichts');
    expect((await seite(adresse)).status).toBe(503);
  });

  it("gibt keine erfundenen Wörter zurück, wenn beide Läufe nur raten", async () => {
    const raten = tabelle(["uepuaßjo", 11], ["9000", 88], ["»ssıe", 0]);
    expect((await liest({ block: raten, richtung: raten })).text).toBe(KOPF);
    expect(await liest({ block: raten, richtung: null })).toMatchObject({ status: 200, text: KOPF });
  });
});
