// The inventory as a CSV file (ADR 0048): its columns, reading and writing the
// format, and what the import's preview tells the review dialog.

/**
 * The columns, in the order of the export. The import finds them by name, in
 * any order. The names are the same in every language.
 */
export const INVENTORY_FILE_COLUMNS = [
  'card_id', 'card_name', 'set_code', 'rarity', 'artwork_id', 'cardmarket_product_id', 'collection', 'quantity', 'note',
] as const

export type InventoryFileColumn = typeof INVENTORY_FILE_COLUMNS[number]

/** Only for people to read: the import never looks a card up by its name. */
export const INVENTORY_FILE_OPTIONAL_COLUMN = 'card_name' satisfies InventoryFileColumn

export const INVENTORY_IMPORT_MAX_BYTES = 5_000_000
export const INVENTORY_IMPORT_MAX_ROWS = 20_000

/**
 * More than `MAX_OWNED_QUANTITY`, because stacks that were merged can hold
 * more (ADR 0017) and a backup has to bring them back.
 */
export const INVENTORY_IMPORT_MAX_QUANTITY = 99_999

/** `;` is what a German Excel writes and expects, a tab what it copies. */
const DELIMITERS = [',', ';', '\t'] as const
export type CsvDelimiter = typeof DELIMITERS[number]

// A spreadsheet runs a cell that starts like this as a formula. Quotes in front
// count too: that way exactly one is added on the way out and taken off on the
// way in, and a note that really starts with '= survives.
const FORMULA = /^'*\s*[=+\-@＝＋－＠]/

function csvCell(value: string | number | null): string {
  if (value === null || typeof value === 'number') {
    return value === null ? '' : String(value)
  }
  const text = FORMULA.test(value) ? `'${value}` : value
  return /[",;\t\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/** The text of a cell as `writeCsv` got it. */
export function csvCellText(cell: string): string {
  return cell.startsWith('\'') && FORMULA.test(cell) ? cell.slice(1) : cell
}

/** RFC 4180, with a byte order mark: without it Excel reads umlauts wrong. */
export function writeCsv(rows: Array<Array<string | number | null>>, delimiter: CsvDelimiter = ','): string {
  return `\uFEFF${rows.map(row => `${row.map(csvCell).join(delimiter)}\r\n`).join('')}`
}

export interface CsvRecord {
  /** The line the record starts on, as a text editor counts. */
  line: number
  cells: string[]
}

/**
 * A quote that is opened on `line` and never closed, or closed in the middle of
 * a cell. Then it was most likely never closed either and has swallowed the
 * lines up to the next quote, so nothing from there on can be trusted.
 */
export class CsvOpenQuoteError extends Error {
  constructor(readonly line: number) {
    super(`The quotes from line ${line} on don't match up`)
  }
}

/**
 * Reads a CSV text with any of the three delimiters, the one the first line with
 * text has most of. Empty records are left out. Stops after `maxRecords`.
 */
export function readCsv(text: string, maxRecords = Number.POSITIVE_INFINITY): CsvRecord[] {
  let pos = text.startsWith('\uFEFF') ? 1 : 0
  const counts = new Map<string, number>(DELIMITERS.map(delimiter => [delimiter, 0]))
  for (let index = Math.max(text.search(/\S/), 0); index < text.length && !/[\r\n]/.test(text[index]!); index += 1) {
    if (counts.has(text[index]!)) {
      counts.set(text[index]!, counts.get(text[index]!)! + 1)
    }
  }
  const delimiter = DELIMITERS.reduce((best, candidate) => counts.get(candidate)! > counts.get(best)! ? candidate : best)
  const cellEnd = new RegExp(`[${delimiter}\r\n]`, 'g')

  const records: CsvRecord[] = []
  let line = 1
  while (pos < text.length && records.length < maxRecords) {
    const record: CsvRecord = { line, cells: [] }
    for (;;) {
      let cell = ''
      const quotedFrom = text[pos] === '"' ? line : null
      if (quotedFrom !== null) {
        pos += 1
        for (;;) {
          const quote = text.indexOf('"', pos)
          if (quote === -1) {
            throw new CsvOpenQuoteError(line)
          }
          cell += text.slice(pos, quote)
          pos = quote + 1
          if (text[pos] !== '"') {
            break
          }
          cell += '"'
          pos += 1
        }
        line += cell.match(/\r\n?|\n/g)?.length ?? 0
      }
      cellEnd.lastIndex = pos
      const end = cellEnd.exec(text)?.index ?? text.length
      const rest = text.slice(pos, end)
      if (quotedFrom !== null && rest.trim() !== '') {
        throw new CsvOpenQuoteError(quotedFrom)
      }
      record.cells.push(cell + rest)
      pos = end
      if (text[pos] !== delimiter) {
        break
      }
      pos += 1
    }
    pos += text.startsWith('\r\n', pos) ? 2 : 1
    line += 1
    if (record.cells.some(cell => cell.trim() !== '')) {
      records.push(record)
    }
  }
  return records
}

/** Why a line can't be imported; it is left out. `value` is what the file says. */
export type ImportProblemCode =
  | 'too_many_cells' | 'card_id_invalid' | 'card_unknown' | 'set_code_invalid' | 'rarity_unknown'
  | 'artwork_invalid' | 'product_invalid' | 'collection_too_long' | 'quantity_invalid'

/** What to know about a line that is imported. */
export type ImportNoticeCode =
  | 'card_renumbered' | 'set_code_unlisted' | 'artwork_unlisted' | 'quantity_large' | 'same_entry'

export interface ImportRemark<Code extends string> {
  line: number
  code: Code
  value: string
  /** The card's name, from the catalog or else from the file. */
  card: { name: string, nameDe: string | null } | null
}

/** An entry of the file, as the review shows it. */
export interface ImportEntry {
  line: number
  name: string
  nameDe: string | null
  setCode: string | null
  rarity: string | null
  /** `null` = the standard artwork, or one the catalog doesn't list. */
  artworkNumber: number | null
  productId: number | null
  /** `null` = no collection. */
  collection: string | null
  quantity: number
}

/** An entry that is in the inventory already, with another quantity or note. */
export interface ImportDifference extends ImportEntry {
  ownedQuantity: number
  /** What the file would do to the note. */
  note: 'same' | 'added' | 'replaced' | 'removed'
}

/** The first few of a list, and how many there are. */
export interface ImportList<T> {
  total: number
  items: T[]
}

/** The answer of `POST /api/inventory/import/preview`: what the import would do. Nothing is written. */
export interface InventoryImportPreview {
  /** Stands for exactly this plan: the import refuses to do anything else. */
  token: string
  added: ImportList<ImportEntry>
  addedCopies: number
  different: ImportList<ImportDifference>
  /** Entries that are in the inventory exactly like in the file. */
  same: number
  /** Entries of the inventory the file doesn't have. They always stay. */
  notInFile: number
  newCollections: string[]
  problems: ImportList<ImportRemark<ImportProblemCode>>
  notices: ImportList<ImportRemark<ImportNoticeCode>>
}

/** The answer of `POST /api/inventory/import`. */
export interface InventoryImportResult {
  added: number
  updated: number
}
