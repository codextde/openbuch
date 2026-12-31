// Satzspiegel der Belege: 25 mm links und 20 mm rechts (DIN 5008 Form B). Neben dem Briefpapier gelten eigene Ränder
// (#665, look.marginLeft und look.marginRight in mm); der Inhalt wird schmaler, das Anschriftfeld bleibt bei 25 mm und
// damit im Fenster des Umschlags.
#let satzspiegel(look) = {
  let links = look.at("marginLeft", default: 25)
  let rechts = look.at("marginRight", default: 20)
  let breite = 210 - links - rechts
  let eigen = "marginLeft" in look or "marginRight" in look
  // Infoblock rechts neben der Anschrift, ab 125 mm und mindestens 65 mm breit; ein breiterer Rand rechts schiebt ihn nach links
  let info-regel = calc.min(125, 210 - rechts - 65)
  // In größerer oder fetter Schrift (look.type.meta) wächst er mit nach links, damit ein Leistungszeitraum neben seiner Beschriftung
  // bleibt, höchstens bis 5 mm neben das Anschriftfeld
  let neben-anschrift = look.at("addressLeft", default: 25) + 85
  let meta = look.at("type", default: (:)).at("meta", default: (:))
  let faktor = meta.at("size", default: 100) / 100 * if meta.at("weight", default: none) == "fett" { 1.08 } else { 1 }
  let info-links = calc.max(210 - rechts - (210 - rechts - info-regel) * calc.max(1, faktor), calc.min(info-regel, neben-anschrift))
  (
    eigen: eigen,
    links: links * 1mm,
    rechts: rechts * 1mm,
    breite: breite * 1mm,
    // Stelle der Anschrift: 25 mm von links, das Feld beginnt 45 mm von oben (look.addressLeft und look.addressTop)
    anschrift: (look.at("addressLeft", default: 25) - links) * 1mm,
    anschrift-oben: look.at("addressTop", default: 45) * 1mm,
    // Oberer Rand der Seite und Beginn des Texts auf der ersten (look.marginTop und look.contentTop)
    oben: look.at("marginTop", default: 20) * 1mm,
    betreff: look.at("contentTop", default: 98.46) * 1mm,
    info-links: info-links * 1mm,
    info-breite: (210 - rechts - info-links) * 1mm,
    // Käme er dem Anschriftfeld (80 mm breit) näher als 5 mm, stehen alle Angaben zum Beleg darunter
    info-unten: info-regel < neben-anschrift,
    // Zu schmal für eine eigene Spalte „Art.-Nr.“ neben Menge und Beträgen: Die Nummer steht klein über der Beschreibung
    schmal: breite < 145,
    // Flächen und Gitter stehen um ihren Innenabstand über, damit ihr Text bündig mit dem übrigen steht. Neben eigenen Rändern
    // enden sie am Rand, und ihr Text rückt ein
    ueberstand: laenge => if eigen { 0mm } else { laenge },
  )
}

// Letzter Absatz und Gruß einer Mahnung: Neben eigenen Rändern reicht sie öfter auf die zweite Seite, der Gruß steht dort
// nicht allein. Ein langer Schluss bricht um wie sonst; zusammengehalten liefe er unten aus dem Blatt
#let schluss-zusammen(spiegel, schluss) = if not spiegel.eigen { schluss } else {
  context block(breakable: measure(schluss, width: spiegel.breite).height > 60mm, schluss)
}

// Um so viel rückt der Empfänger im Anschriftfeld nach oben, in die Zusatz- und Vermerkzone: Hat er mehr als sechs Zeilen
// (Umbruch oder c/o, #3958), steht die letzte dort, wo sonst die sechste steht, und bleibt im Fenster. Sonst 0 mm. setze setzt
// die Zeilen in eigener Größe (briefkopf.typ), gemessen gegen sechs Zeilen des Layouts
#let anschrift-hub(zeilen, setze: inhalt => inhalt) = {
  let hoehe(zeilen, setze) = measure(block(width: 80mm, { set par(leading: 0.5em); setze(zeilen.join(linebreak())) })).height
  calc.clamp((hoehe(zeilen, setze) - hoehe(("H",) * 6, inhalt => inhalt)) / 1mm, 0, 13) * 1mm
}
