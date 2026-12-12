/**
 * 导出 HTML 里用的最小 .xlsx 写入器（零依赖，纯浏览器）。
 *
 * 为什么不用主项目的 `xlsx` 包：导出的 HTML 必须单文件离线，SheetJS 打进 bundle
 * 会让文件凭空多出几百 KB，而这页只需要「两张纯数据表」。所以照着参考页
 * （《名单快选.html》）的做法手写存储式 ZIP + SpreadsheetML：
 * `[Content_Types].xml` / `_rels/.rels` / `xl/workbook.xml` / `xl/_rels` /
 * `xl/styles.xml` / 每张表一个 `sheetXml`。
 *
 * 只做 store（不压缩）——xlsx 允许不压缩的条目，Excel / WPS / Numbers 都能打开。
 * 表头加粗、首行冻结、列宽固定；单元格一律 `inlineStr`，不需要 sharedStrings。
 */

export interface XlsxSheet {
  name: string
  headers: readonly string[]
  /** 按列给的二维数组（不是按行）：列宽与空单元格处理都以列为单位 */
  columns: readonly (readonly string[])[]
  /** 列宽（字符数），默认 20 */
  width?: number
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function concatBytes(list: Uint8Array[]): Uint8Array {
  const total = list.reduce((sum, item) => sum + item.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const item of list) {
    out.set(item, offset)
    offset += item.length
  }
  return out
}

interface ZipEntry {
  name: string
  data: Uint8Array
}

function makeZip(files: ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder()
  const now = new Date()
  const dosTime =
    ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff
  const dosDate =
    (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0

  for (const file of files) {
    const nameBytes = encoder.encode(file.name)
    const data = file.data
    const crc = crc32(data)

    const local = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0x0800, true) // 文件名按 UTF-8
    lv.setUint16(8, 0, true)
    lv.setUint16(10, dosTime, true)
    lv.setUint16(12, dosDate, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    local.set(nameBytes, 30)
    chunks.push(local, data)

    const cd = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(cd.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, dosTime, true)
    cv.setUint16(14, dosDate, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true)
    cv.setUint16(32, 0, true)
    cv.setUint16(34, 0, true)
    cv.setUint16(36, 0, true)
    cv.setUint32(38, 0, true)
    cv.setUint32(42, offset, true)
    cd.set(nameBytes, 46)
    central.push(cd)

    offset += local.length + data.length
  }

  const centralSize = central.reduce((sum, item) => sum + item.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)

  return concatBytes([...chunks, ...central, eocd])
}

/**
 * XML 1.0 不允许的控制字符（教师从别处粘来的文本里偶尔会有）。
 *
 * 用码点判断而不是正则字符类：`\u0000-\u0008` 这类写法会被 ESLint 的
 * `no-control-regex` 拦下；逐个字符过滤没有这个规则问题，也更好读。
 */
function stripControlChars(value: string): string {
  let out = ''
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    const forbidden =
      code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f)
    if (!forbidden) out += char
  }
  return out
}

function xmlEsc(value: string): string {
  return stripControlChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function colLetter(index: number): string {
  let n = index + 1
  let s = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    s = String.fromCharCode(65 + rem) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

function inlineCell(ref: string, text: string, style: string, esc: (v: string) => string): string {
  return `<c r="${ref}"${style ? ` s="${style}"` : ''} t="inlineStr"><is><t xml:space="preserve">${esc(
    text,
  )}</t></is></c>`
}

function sheetXml(sheet: XlsxSheet, esc: (v: string) => string): string {
  const { headers, columns } = sheet
  const width = sheet.width ?? 20
  const maxRows = columns.reduce((max, column) => Math.max(max, column.length), 0)

  let cols = ''
  for (let c = 0; c < headers.length; c += 1) {
    cols += `<col min="${c + 1}" max="${c + 1}" width="${width}" customWidth="1"/>`
  }

  let head = '<row r="1" ht="22" customHeight="1">'
  for (let h = 0; h < headers.length; h += 1)
    head += inlineCell(`${colLetter(h)}1`, headers[h]!, '1', esc)
  head += '</row>'

  let body = ''
  for (let r = 0; r < maxRows; r += 1) {
    let cells = ''
    for (let ci = 0; ci < headers.length; ci += 1) {
      const value = columns[ci]?.[r]
      if (value === undefined || value === null || value === '') continue
      cells += inlineCell(`${colLetter(ci)}${r + 2}`, value, '0', esc)
    }
    if (cells) body += `<row r="${r + 2}">${cells}</row>`
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>${cols}</cols><sheetData>${head}${body}</sheetData></worksheet>`
}

const CONTENT_TYPES = (count: number): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${Array.from(
    { length: count },
    (_, i) =>
      `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join(
    '',
  )}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`

function workbookXml(sheets: readonly XlsxSheet[], safeName: (name: string) => string): string {
  const entries = sheets
    .map(
      (sheet, index) =>
        `<sheet name="${xmlEsc(safeName(sheet.name))}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${entries}</sheets></workbook>`
}

function workbookRels(count: number): string {
  const sheetRels = Array.from(
    { length: count },
    (_, i) =>
      `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
  ).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRels}<Relationship Id="rId${count + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

/** 工作表名：Excel 不允许 `: \ / ? * [ ]`，且不超过 31 字符 */
export function xlsxSheetName(name: string): string {
  const cleaned = name.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31)
  return cleaned || 'Sheet'
}

/** 生成 .xlsx 字节。空表直接抛错——宁可让按钮报失败，也不要出一个空文件。 */
export function buildXlsxBytes(sheets: readonly XlsxSheet[]): Uint8Array {
  if (!sheets.length) throw new Error('没有可导出的工作表')

  const encoder = new TextEncoder()
  const esc = (value: string) => xmlEsc(value)
  const files: ZipEntry[] = [
    { name: '[Content_Types].xml', data: encoder.encode(CONTENT_TYPES(sheets.length)) },
    { name: '_rels/.rels', data: encoder.encode(ROOT_RELS) },
    {
      name: 'xl/workbook.xml',
      data: encoder.encode(workbookXml(sheets, xlsxSheetName)),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: encoder.encode(workbookRels(sheets.length)),
    },
    { name: 'xl/styles.xml', data: encoder.encode(STYLES) },
    ...sheets.map((sheet, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      data: encoder.encode(sheetXml(sheet, esc)),
    })),
  ]
  return makeZip(files)
}
