// Kopf eines Belegs: Absenderzeile und Empfänger im Anschriftfeld, das Logo neben oder unter ihm und die Höhe, ab der Infoblock
// und Betreff stehen. Ohne look.logoPlace und ohne eigene Schriftgrößen (look.type) bleibt alles an der Stelle des Layouts.
#import "barrierefreiheit.typ": logo-bild
#import "raender.typ": anschrift-hub
#import "blatt.typ": schrift

// Anschriftfeld 45 mm von oben, 80 × 45 mm, darin die Absenderzeile (leer, wenn abgewählt) und der Empfänger. In größerer
// Schrift passt eine lange Anschrift nicht mehr hinein; dann bleibt sie in der Größe des Layouts und im Fenster
#let anschrift-feld(d, look, farbe, absender, empfaenger, linie: none) = box(width: 80mm, height: 45mm, context {
  set block(spacing: 0pt)
  let eigen = look.at("type", default: (:)).at("recipient", default: (size: 100)).size
  let setze = schrift.with(d, look, "recipient")
  if eigen > 100 and anschrift-hub(empfaenger, setze: setze) >= 13mm { setze = inhalt => inhalt }
  box(height: 17.7mm - anschrift-hub(empfaenger, setze: setze), width: 80mm, align(bottom, pad(bottom: 2mm, {
    schrift(d, look, "sender", text(size: 7pt, fill: farbe, absender))
    if linie != none { v(1mm); line(length: 75mm, stroke: linie) }
  })))
  set par(leading: 0.5em)
  setze(empfaenger.join(linebreak()))
})

// Platz rechts neben dem Anschriftfeld bis zum Rand
#let neben-breite(spiegel) = 210mm - spiegel.rechts - spiegel.links - spiegel.anschrift - 85mm

// „neben“ oder „unter“ dem Anschriftfeld; none = oben im Briefkopf oder kein Logo. Lassen eigene Ränder daneben keinen Platz, darunter
#let logo-platz(d, look, spiegel) = {
  let wahl = look.at("logoPlace", default: none)
  if wahl == none or d.at("logo", default: none) == none { none } else if wahl == "neben" and (spiegel.info-unten or neben-breite(spiegel) < 30mm) { "unter" } else { wahl }
}

#let logo-unter-oben(spiegel) = spiegel.anschrift-oben + 47mm
#let logo-gesetzt(d, look, breite) = logo-bild(d.logo, d.author, look.logoHeight * 1mm, calc.min(look.logoWidth * 1mm, breite))

// Neben der Anschrift steht das Logo rechtsbündig mit Infoblock und Tabelle, seine Unterkante immer gleich hoch
#let logo-an-anschrift(d, look, spiegel) = {
  let platz = logo-platz(d, look, spiegel)
  if platz == "neben" {
    place(top + right, dy: spiegel.anschrift-oben - spiegel.oben, box(height: look.logoHeight * 1mm, align(bottom + right, logo-gesetzt(d, look, neben-breite(spiegel)))))
  } else if platz == "unter" {
    place(top + left, dy: logo-unter-oben(spiegel) - spiegel.oben, logo-gesetzt(d, look, spiegel.breite))
  }
}

// Oberkante des Infoblocks: auf Höhe der Absenderzeile, unter einem Logo neben der Anschrift
#let info-beginn(d, look, spiegel) = if logo-platz(d, look, spiegel) == "neben" { calc.max(58mm, spiegel.anschrift-oben + look.logoHeight * 1mm + 4mm) } else { 58mm }

// Betreff ab look.contentTop oder 98,46 mm, unter einem Logo unter der Anschrift. Nur in context
#let betreff-beginn(d, look, spiegel) = {
  if logo-platz(d, look, spiegel) != "unter" { return spiegel.betreff }
  calc.max(spiegel.betreff.to-absolute(), logo-unter-oben(spiegel).to-absolute() + measure(logo-gesetzt(d, look, spiegel.breite)).height + 8mm.to-absolute())
}

// Steht der Infoblock tiefer oder in eigener Größe, kann er über den Betreff hinausreichen: Er meldet dann seine Höhe, und der
// Betreff beginnt darunter
#let info-marke = <openbuch-info-hoehe>
#let info-waechst(d, look, spiegel) = "meta" in look.at("type", default: (:)) or logo-platz(d, look, spiegel) == "neben"
#let info-melden(d, look, spiegel, inhalt) = if info-waechst(d, look, spiegel) { context { let hoehe = metadata(measure(inhalt).height); [#hoehe#info-marke] } }
#let info-gemeldet() = query(info-marke).fold(0pt, (hoehe, m) => calc.max(hoehe, m.value))
