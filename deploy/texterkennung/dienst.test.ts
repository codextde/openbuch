import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
