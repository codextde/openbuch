// Kassenbeleg für 80 mm breites Papier, Länge nach Inhalt. Die Zeilen kommen fertig aus kassenbonZeilen (@haben/core) als
// JSON über sys.inputs.data, dieselben wie auf dem Bildschirm.

#let d = json(bytes(sys.inputs.data))
#import "barrierefreiheit.typ": titel-h1

#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)

#set document(title: d.docTitle, author: d.author)
#set text(font: "IBM Plex Sans", size: 9pt, fill: black, lang: "de", region: "de", number-type: "lining", hyphenate: false)
#set page(width: 80mm, height: auto, margin: (x: 4mm, y: 5mm))
#set par(spacing: 0.55em, leading: 0.45em)

#let stil = z => z.at("stil", default: "")
#let klein(body) = text(size: 7pt, body)

#let zeile-fuer-sich(body) = block(above: 0.5em, below: 0.5em, body)

// Lange Kennungen wie der Prüfwert haben keine Leerzeichen und brechen sonst nicht um
#let brechbar(t) = t.split(" ").map(wort => if wort.len() > 28 { wort.clusters().join(sym.zws) } else { wort }).join(" ")

#for (i, z) in d.zeilen.enumerate() {
  if z.art == "strich" {
    block(above: 0.7em, below: 0.7em, line(length: 100%, stroke: 0.5pt))
  } else if z.art == "qr" {
    block(above: 1em, below: 1em, width: 100%, align(center, image(bytes(z.svg), format: "svg", width: 48mm, alt: d.qrAlt)))
  } else if z.art == "paar" {
    let zeile = grid(columns: (1fr, auto), column-gutter: 3mm, z.links, align(right + bottom, z.rechts))
    if stil(z) == "summe" { semibold(text(size: 13pt, zeile)) } else if stil(z) == "klein" { klein(zeile) } else { zeile }
  } else if stil(z) == "titel" {
    align(center, if i == d.titel { titel-h1(semibold(text(size: 12pt, z.text))) } else { semibold(text(size: 12pt, z.text)) })
  } else if stil(z) == "fett" {
    zeile-fuer-sich(semibold(z.text))
  } else if stil(z) == "mitte" {
    align(center, z.text)
  } else if stil(z) == "klein" {
    zeile-fuer-sich(klein(brechbar(z.text)))
  } else { zeile-fuer-sich(z.text) }
}
