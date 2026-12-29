// AGB oder Widerrufsbelehrung als eigenes Blatt, A4 hoch. Der Text kommt in Absätzen als JSON über sys.inputs.data.

#let d = json(bytes(sys.inputs.data))
#import "barrierefreiheit.typ": titel-h1

#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)

#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)

#set document(title: d.docTitle, author: d.author)
#set text(font: "IBM Plex Sans", size: 10pt, fill: ink, lang: "de", region: "de", number-type: "lining")
#set par(leading: 0.65em)
#set page(
  paper: "a4",
  margin: (top: 25mm, bottom: 20mm, left: 25mm, right: 20mm),
  footer: context text(size: 7.5pt, fill: muted, [#d.company, #d.version #h(1fr) #counter(page).display("1 / 1", both: true)]),
)

#titel-h1[#semibold(text(size: 1.75em, d.title))]
#v(4mm)
#for absatz in d.paragraphs {
  if absatz.heading {
    block(above: 1.6em, below: 0.8em, sticky: true, semibold(absatz.lines.at(0)))
  } else {
    block(above: 1em, below: 1em, absatz.lines.join(linebreak()))
  }
}
