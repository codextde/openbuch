import { expect, it } from "vitest";
import { genannte } from "./genannt.ts";

const personen = [{ name: "Max Mustermann" }, { name: "Maximilian Groß" }, { name: "Lena Beispiel" }, { name: "Lena Lindner" }];
const namen = (text: string) => genannte(text, personen).map((p) => p.name);

it("findet Personen hinter dem @, mit vollem Namen oder eindeutigem Vornamen", () => {
  expect(namen("@Max schaust du?")).toEqual(["Max Mustermann"]);
  expect(namen("Frag @maximilian, bitte")).toEqual(["Maximilian Groß"]);
  expect(namen("@Lena Lindner weiß das, (@Max auch)")).toEqual(["Max Mustermann", "Lena Lindner"]);
});

it("rät bei einem mehrdeutigen Vornamen nicht und nimmt keine Namen ohne @", () => {
  expect(namen("@Lena")).toEqual([]);
  expect(namen("Max, schreib an max@Mustermann.example")).toEqual([]);
  expect(namen("@Maxi")).toEqual([]);
  expect(genannte("@", [{ name: " " }])).toEqual([]);
});
