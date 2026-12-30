import { createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ausweis, neuesSchluesselpaar, verschluessele } from "./push-krypto.ts";

describe("Web Push", () => {
  it("verschlüsselt wie das Beispiel in RFC 8291, Anhang A", () => {
    const geraet = {
      p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    };
    const koerper = verschluessele(
      "When I grow up, I want to be a watermelon",
      geraet,
      Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"),
      "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
    );
    expect(koerper.toString("base64url")).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("weist sich bei genau dem Dienst der Adresse aus, mit prüfbarer Signatur", () => {
    const paar = neuesSchluesselpaar();
    const punkt = Buffer.from(paar.oeffentlich, "base64url");
    expect([punkt.length, punkt[0]]).toEqual([65, 4]);
    const kopf = ausweis("https://fcm.googleapis.com/fcm/send/abc", paar, "https://buch.example", new Date("2026-12-30T00:00:00Z"));
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(kopf)!;
    expect(k).toBe(paar.oeffentlich);
    const [kopfteil, inhalt, signatur] = token!.split(".");
    expect(JSON.parse(Buffer.from(inhalt!, "base64url").toString())).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: Date.parse("2026-12-30T12:00:00Z") / 1000,
      sub: "https://buch.example",
    });
    const key = createPublicKey({
      format: "jwk",
      key: { kty: "EC", crv: "P-256", x: punkt.subarray(1, 33).toString("base64url"), y: punkt.subarray(33).toString("base64url") },
    });
    expect(verify("sha256", Buffer.from(`${kopfteil}.${inhalt}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signatur!, "base64url"))).toBe(true);
  });
});
