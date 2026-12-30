// Reading a list with commas, semicolons or tabs: a partner's sales on the server, fever's in the browser.

/** what is wrong with the list: the code is for programs, the message is for people */
export class CsvError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

/**
 * Splits CSV text into rows of cells. Fields may be quoted, and a quoted field may hold the separator, line breaks and doubled quotes.
 * Lines may end in any of the usual ways; a byte-order mark at the start is dropped. A blank line comes back as a row with one empty cell.
 */
export function parseCsv(input: string, separator: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false     // inside a quoted field
  let wasQuoted = false  // the field being read began with a quote
  let i = 0
  const endCell = () => { row.push(wasQuoted ? cell : cell.trim()); cell = ''; wasQuoted = false }
  const endRow = () => { endCell(); rows.push(row); row = [] }
  while (i < text.length) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 2; continue }
        quoted = false; i++; continue
      }
      cell += ch; i++; continue
    }
    if (ch === '"' && !wasQuoted && cell.trim() === '') { quoted = true; wasQuoted = true; cell = ''; i++; continue }
    if (ch === separator) { endCell(); i++; continue }
    if (ch === '\r' || ch === '\n') { endRow(); i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1; continue }
    if (!wasQuoted || ch.trim() !== '') cell += ch   // spaces after a closing quote are dropped
    i++
  }
  if (quoted) throw new CsvError('open_quote', `row ${rows.length + 1} opens a quote (") that is never closed: fix that row and try again`)
  if (cell !== '' || wasQuoted || row.length) endRow()
  return rows
}

/** commas, semicolons or tabs: whichever the first line with anything on it uses most, counting only outside quotes */
export function separatorOf(input: string): string {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
  const first = text.split(/\r\n|\r|\n/).find(line => line.trim() !== '') ?? ''
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  let quoted = false
  for (const ch of first) {
    if (ch === '"') quoted = !quoted
    else if (!quoted && ch in counts) counts[ch]++
  }
  return counts[';'] > counts[','] && counts[';'] >= counts['\t'] ? ';' : counts['\t'] > counts[','] ? '\t' : ','
}
