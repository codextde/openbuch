import { expect, test } from "vitest";
import { offen, umstellen } from "./bezug.ts";

test("keine Vorlage und keine Anleitung lädt Haben statt OpenBuch (bun scripts/openbuch/bezug.ts)", () => {
  expect(offen().map(({ datei }) => datei)).toEqual([]);
});

test.each([
  ["image: tristanteu/haben-db:latest", "image: ghcr.io/codextde/openbuch-db:latest"],
  ["Image=docker.io/tristanteu/haben:0.9.0", "Image=ghcr.io/codextde/openbuch:0.9.0"],
  ['docker pull "tristanteu/haben-$i:latest"', 'docker pull "ghcr.io/codextde/openbuch-$i:latest"'],
  ["ghcr.io/speicherstadt/haben-backup:next", "ghcr.io/codextde/openbuch-backup:next"],
  ["https://raw.githubusercontent.com/Speicherstadt/haben/$TAG/deploy", "https://raw.githubusercontent.com/codextde/openbuch/$TAG/deploy"],
  ["git clone https://github.com/Speicherstadt/haben.git", "git clone https://github.com/codextde/openbuch.git"],
  ["siehe https://haben.app/unraid.html#reverse-proxy", "siehe https://github.com/codextde/openbuch/blob/main/docs/unraid.md#reverse-proxy"],
  ["home: https://haben.app/", "home: https://github.com/codextde/openbuch"],
  ["(https://github.com/Speicherstadt/haben/issues)", "(https://github.com/codextde/openbuch/issues)"],
])("%s", (alt, neu) => {
  expect(umstellen(alt)).toBe(neu);
});

test.each([
  "https://haben.app/ns/sync/1",
  "https://github.com/Speicherstadt/haben",
  "https://github.com/Speicherstadt/haben/issues/1239",
  "https://github.com/Speicherstadt/haben/pull/7#issuecomment-1",
  "https://github.com/Speicherstadt/haben-normen/blob/main/spiegel.py",
  "ghcr.io/speicherstadt/haben-ci:1",
  "ghcr.io/speicherstadt/backup:0.2",
])("%s bleibt beim Original", (text) => {
  expect(umstellen(text)).toBe(text);
});
