import zlib from 'node:zlib';

const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB raw PDF cap
const MAX_STREAM_OUTPUT_BYTES = 2 * 1024 * 1024; // 2 MB decompressed cap per stream
const MAX_RESUME_CHARS = 24_000;

export interface ParsedPdfResult {
  text: string;
  pageCount: number;
  characterCount: number;
  warning?: string;
}

const WIN_ANSI_EXTRA: Record<number, string> = {
  0x80: '\u20ac',
  0x82: '\u201a',
  0x84: '\u201e',
  0x85: '\u2026',
  0x86: '\u2020',
  0x87: '\u2021',
  0x89: '\u2030',
  0x91: '\u2018',
  0x92: '\u2019',
  0x93: '\u201c',
  0x94: '\u201d',
  0x95: '\u2022',
  0x96: '\u2013',
  0x97: '\u2014',
  0x99: '\u2122',
  0xa0: ' ',
};

interface CMapSet {
  oneByte: Map<number, string>;
  twoByte: Map<number, string>;
}

function decodeByteString(
  bytes: Uint8Array,
  cmaps: CMapSet | undefined,
  isHexToken: boolean,
): string {
  // Check UTF-16BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      if (code >= 0x09) out += String.fromCharCode(code);
    }
    return out;
  }

  // Apply 2-byte CID ToUnicode CMap only to even-length hex strings (matches CID/Type0 PDFs)
  if (isHexToken && cmaps && cmaps.twoByte.size > 0 && bytes.length >= 2 && bytes.length % 2 === 0) {
    let out = '';
    let matched = 0;
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      const mapped = cmaps.twoByte.get(code);
      if (mapped !== undefined) {
        out += mapped;
        matched += 1;
      } else if (code >= 0x20 && code <= 0x7e) {
        out += String.fromCharCode(code);
      }
    }
    if (matched > 0 || out.trim().length > 0) return out;
  }

  // Apply 1-byte CMap only when present and matches single-byte encoding
  if (cmaps && cmaps.oneByte.size > 0 && !isHexToken) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) {
      const b = bytes[i];
      const mapped = cmaps.oneByte.get(b);
      if (mapped !== undefined) {
        out += mapped;
      } else {
        out += WIN_ANSI_EXTRA[b] ?? (b >= 0x20 || b === 0x09 || b === 0x0a ? String.fromCharCode(b) : '');
      }
    }
    return out;
  }

  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b === 0x09 || b === 0x0a || b === 0x0d || b >= 0x20) {
      out += WIN_ANSI_EXTRA[b] ?? String.fromCharCode(b);
    }
  }
  return out;
}

function decodeHexToBytes(hex: string): Uint8Array {
  const cleaned = hex.replace(/\s+/g, '');
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const bytes = new Uint8Array(padded.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(padded.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return bytes;
}

function decodeHexUtf16OrAscii(hex: string): string {
  const bytes = decodeHexToBytes(hex);
  if (bytes.length === 0) return '';
  if (bytes.length % 2 === 0) {
    let out = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return String.fromCharCode(...bytes);
}

function parseToUnicodeCMap(content: string): CMapSet {
  const result: CMapSet = {
    oneByte: new Map<number, string>(),
    twoByte: new Map<number, string>(),
  };
  if (!content.includes('beginbfchar') && !content.includes('beginbfrange')) {
    return result;
  }

  const bfCharBlocks = content.match(/beginbfchar[\s\S]*?endbfchar/g) ?? [];
  for (const block of bfCharBlocks) {
    const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let m: RegExpExecArray | null;
    while ((m = pairRe.exec(block)) !== null) {
      const code = Number.parseInt(m[1], 16);
      const val = decodeHexUtf16OrAscii(m[2]);
      if (!Number.isNaN(code) && val) {
        if (m[1].length >= 4) result.twoByte.set(code, val);
        else result.oneByte.set(code, val);
      }
    }
  }

  const bfRangeBlocks = content.match(/beginbfrange[\s\S]*?endbfrange/g) ?? [];
  for (const block of bfRangeBlocks) {
    const simpleRangeRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let m: RegExpExecArray | null;
    while ((m = simpleRangeRe.exec(block)) !== null) {
      const start = Number.parseInt(m[1], 16);
      const end = Number.parseInt(m[2], 16);
      let dest = Number.parseInt(m[3], 16);
      if (Number.isNaN(start) || Number.isNaN(end) || Number.isNaN(dest) || end - start > 512) {
        continue;
      }
      const target = m[1].length >= 4 ? result.twoByte : result.oneByte;
      for (let code = start; code <= end; code += 1, dest += 1) {
        target.set(code, String.fromCharCode(dest));
      }
    }

    const arrayRangeRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([\s\S]*?)\]/g;
    while ((m = arrayRangeRe.exec(block)) !== null) {
      const start = Number.parseInt(m[1], 16);
      const end = Number.parseInt(m[2], 16);
      if (Number.isNaN(start) || Number.isNaN(end) || end - start > 512) continue;
      const target = m[1].length >= 4 ? result.twoByte : result.oneByte;
      const targets = m[3].match(/<([0-9A-Fa-f]+)>/g) ?? [];
      for (let i = 0; i < targets.length && start + i <= end; i += 1) {
        const hex = targets[i].slice(1, -1);
        target.set(start + i, decodeHexUtf16OrAscii(hex));
      }
    }
  }

  return result;
}

function inflateSafely(data: Buffer): string | null {
  const attempts: Array<() => Buffer> = [
    () => zlib.inflateSync(data, { maxOutputLength: MAX_STREAM_OUTPUT_BYTES }),
    () => zlib.inflateRawSync(data, { maxOutputLength: MAX_STREAM_OUTPUT_BYTES }),
  ];
  for (const fn of attempts) {
    try {
      return fn().toString('latin1');
    } catch {
      // try next deflate framing
    }
  }
  return null;
}

function readPdfLiteralString(stream: string, startIndex: number): { bytes: Uint8Array; nextIndex: number } {
  const out: number[] = [];
  let i = startIndex + 1; // skip opening '('
  let depth = 1;

  while (i < stream.length && depth > 0) {
    const ch = stream[i];
    if (ch === '\\') {
      i += 1;
      if (i >= stream.length) break;
      const esc = stream[i];
      if (esc === 'n') out.push(0x0a);
      else if (esc === 'r') out.push(0x0d);
      else if (esc === 't') out.push(0x09);
      else if (esc === 'b') out.push(0x08);
      else if (esc === 'f') out.push(0x0c);
      else if (esc === '(' || esc === ')' || esc === '\\') out.push(esc.charCodeAt(0));
      else if (esc === '\r' || esc === '\n') {
        if (esc === '\r' && stream[i + 1] === '\n') i += 1;
      } else if (esc >= '0' && esc <= '7') {
        let octal = esc;
        if (i + 1 < stream.length && stream[i + 1] >= '0' && stream[i + 1] <= '7') {
          octal += stream[++i];
          if (i + 1 < stream.length && stream[i + 1] >= '0' && stream[i + 1] <= '7') {
            octal += stream[++i];
          }
        }
        out.push(Number.parseInt(octal, 8) & 0xff);
      } else {
        out.push(esc.charCodeAt(0));
      }
      i += 1;
      continue;
    }
    if (ch === '(') {
      depth += 1;
      out.push(ch.charCodeAt(0));
    } else if (ch === ')') {
      depth -= 1;
      if (depth > 0) out.push(ch.charCodeAt(0));
    } else {
      out.push(ch.charCodeAt(0) & 0xff);
    }
    i += 1;
  }

  return { bytes: Uint8Array.from(out), nextIndex: i };
}

function extractTextFromContentStream(stream: string, cmaps: CMapSet): string {
  const blocks = stream.match(/BT\b[\s\S]*?\bET\b/g);
  if (!blocks || blocks.length === 0) return '';

  const chunks: string[] = [];

  for (const block of blocks) {
    let i = 0;
    let lastY: number | null = null;
    const numStack: number[] = [];
    let pendingText: string | null = null;
    let inArray = false;
    let arrayText = '';

    const pushLineBreakIfNeeded = () => {
      const prev = chunks[chunks.length - 1];
      if (prev && !prev.endsWith('\n')) {
        chunks.push('\n');
      }
    };

    while (i < block.length) {
      const ch = block[i];

      // Skip comments
      if (ch === '%') {
        while (i < block.length && block[i] !== '\n' && block[i] !== '\r') i += 1;
        continue;
      }

      // Skip whitespace
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }

      // Literal string
      if (ch === '(') {
        const { bytes, nextIndex } = readPdfLiteralString(block, i);
        const decoded = decodeByteString(bytes, cmaps, false);
        if (inArray) arrayText += decoded;
        else pendingText = decoded;
        i = nextIndex;
        continue;
      }

      // Hex string
      if (ch === '<' && block[i + 1] !== '<') {
        const end = block.indexOf('>', i + 1);
        if (end === -1) break;
        const hex = block.slice(i + 1, end);
        const decoded = decodeByteString(decodeHexToBytes(hex), cmaps, true);
        if (inArray) arrayText += decoded;
        else pendingText = decoded;
        i = end + 1;
        continue;
      }

      // Dictionary delimiter (skip inline dict in BDC/etc.)
      if (ch === '<' && block[i + 1] === '<') {
        const end = block.indexOf('>>', i + 2);
        if (end === -1) break;
        i = end + 2;
        continue;
      }

      if (ch === '[') {
        inArray = true;
        arrayText = '';
        i += 1;
        continue;
      }

      if (ch === ']') {
        inArray = false;
        pendingText = arrayText;
        arrayText = '';
        i += 1;
        continue;
      }

      // Name token
      if (ch === '/') {
        i += 1;
        while (i < block.length && !/[\s()<>\[\]{}/%]/.test(block[i])) i += 1;
        continue;
      }

      // Number token
      if (ch === '-' || ch === '+' || ch === '.' || (ch >= '0' && ch <= '9')) {
        let end = i + 1;
        while (end < block.length && /[0-9.]/.test(block[end])) end += 1;
        const val = Number(block.slice(i, end));
        if (!Number.isNaN(val)) {
          if (inArray) {
            // Kerning adjustment in TJ array: negative values shift right (add space when wide enough)
            if (val <= -140 && arrayText.length > 0 && !arrayText.endsWith(' ')) {
              arrayText += ' ';
            }
          } else {
            numStack.push(val);
            if (numStack.length > 8) numStack.shift();
          }
        }
        i = end;
        continue;
      }

      // Operator token
      let end = i;
      while (end < block.length && !/[\s()<>\[\]{}/%]/.test(block[end])) end += 1;
      const op = block.slice(i, end);
      i = end;

      if (op === 'Tj' || op === 'TJ') {
        if (pendingText !== null) {
          chunks.push(pendingText);
          pendingText = null;
        }
        numStack.length = 0;
      } else if (op === "'" || op === '"') {
        pushLineBreakIfNeeded();
        if (pendingText !== null) {
          chunks.push(pendingText);
          pendingText = null;
        }
        numStack.length = 0;
      } else if (op === 'T*') {
        pushLineBreakIfNeeded();
        numStack.length = 0;
      } else if (op === 'Td' || op === 'TD') {
        const ty = numStack.length >= 2 ? numStack[numStack.length - 1] : 0;
        const tx = numStack.length >= 2 ? numStack[numStack.length - 2] : 0;
        if (Math.abs(ty) >= 4) {
          pushLineBreakIfNeeded();
        } else if (Math.abs(tx) >= 8) {
          const prev = chunks[chunks.length - 1];
          if (prev && !prev.endsWith(' ') && !prev.endsWith('\n')) chunks.push(' ');
        }
        numStack.length = 0;
      } else if (op === 'Tm') {
        if (numStack.length >= 6) {
          const y = numStack[numStack.length - 1];
          if (lastY !== null && Math.abs(y - lastY) >= 4) {
            pushLineBreakIfNeeded();
          } else if (lastY !== null) {
            const prev = chunks[chunks.length - 1];
            if (prev && !prev.endsWith(' ') && !prev.endsWith('\n')) chunks.push(' ');
          }
          lastY = y;
        }
        numStack.length = 0;
      } else if (op === 'BT' || op === 'ET') {
        numStack.length = 0;
      } else {
        numStack.length = 0;
      }
    }

    pushLineBreakIfNeeded();
  }

  return chunks.join('');
}

function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractTextFromPdfBuffer(buffer: Buffer): ParsedPdfResult {
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded PDF file is empty.');
  }
  if (buffer.length > MAX_PDF_BYTES) {
    throw new Error('PDF file exceeds the 5 MB upload limit.');
  }

  const headerSlice = buffer.subarray(0, Math.min(buffer.length, 1024)).toString('latin1');
  if (!headerSlice.includes('%PDF-')) {
    throw new Error('Invalid PDF file. Please upload a standard .pdf resume document.');
  }

  const rawLatin1 = buffer.toString('latin1');
  if (/\/Encrypt\b/.test(rawLatin1)) {
    throw new Error('This PDF is password-protected or encrypted. Please export an unlocked copy and try again.');
  }

  const pageMatches = rawLatin1.match(/\/Type\s*\/Page\b(?!s)/g);
  const pageCount = Math.max(1, pageMatches ? pageMatches.length : 1);

  const decodedStreams: Array<{ dict: string; text: string }> = [];
  const globalCMaps: CMapSet = {
    oneByte: new Map<number, string>(),
    twoByte: new Map<number, string>(),
  };

  let searchFrom = 0;
  while (searchFrom < buffer.length) {
    const streamTokenIdx = buffer.indexOf('stream', searchFrom);
    if (streamTokenIdx === -1) break;

    // Ensure 'stream' is followed by EOL
    let dataStart = streamTokenIdx + 6;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) dataStart += 1;
    else {
      searchFrom = streamTokenIdx + 6;
      continue;
    }

    const endStreamIdx = buffer.indexOf('endstream', dataStart);
    if (endStreamIdx === -1) break;

    // Inspect preceding dictionary header (up to 600 bytes before 'stream')
    const dictStart = Math.max(0, streamTokenIdx - 600);
    const dictChunk = buffer.subarray(dictStart, streamTokenIdx).toString('latin1');
    const lastDictOpen = dictChunk.lastIndexOf('<<');
    const dict = lastDictOpen !== -1 ? dictChunk.slice(lastDictOpen) : dictChunk;

    let dataEnd = endStreamIdx;
    while (dataEnd > dataStart && (buffer[dataEnd - 1] === 0x0a || buffer[dataEnd - 1] === 0x0d)) {
      dataEnd -= 1;
    }

    searchFrom = endStreamIdx + 9;

    // Skip image/metadata binary streams (keep Form XObjects which may contain text)
    if (/\/Subtype\s*\/(Image|XML)\b/.test(dict)) {
      continue;
    }
    if (/\/Type\s*\/(XRef|ObjStm|Metadata)\b/.test(dict)) {
      continue;
    }

    const slice = buffer.subarray(dataStart, dataEnd);
    const isFlate = /\/FlateDecode\b|\/Fl\b/.test(dict);
    const text = isFlate ? inflateSafely(slice) : slice.toString('latin1');
    if (!text) continue;

    // Gather ToUnicode CMaps first
    if (text.includes('beginbfchar') || text.includes('beginbfrange')) {
      const streamMap = parseToUnicodeCMap(text);
      for (const [k, v] of streamMap.oneByte.entries()) {
        globalCMaps.oneByte.set(k, v);
      }
      for (const [k, v] of streamMap.twoByte.entries()) {
        globalCMaps.twoByte.set(k, v);
      }
      continue;
    }

    if (text.includes('BT') && text.includes('ET')) {
      decodedStreams.push({ dict, text });
    }
  }

  const parts: string[] = [];
  for (const s of decodedStreams) {
    const extracted = extractTextFromContentStream(s.text, globalCMaps);
    if (extracted.trim()) {
      parts.push(extracted.trim());
    }
  }

  const normalized = normalizeExtractedText(parts.join('\n\n'));
  if (!normalized || normalized.replace(/\s+/g, '').length < 10) {
    throw new Error(
      'No selectable text found in this PDF. It may be a scanned/image-only document—please export a text-based PDF or paste your resume text.',
    );
  }

  const truncated = normalized.length > MAX_RESUME_CHARS;
  const finalText = truncated ? normalized.slice(0, MAX_RESUME_CHARS) : normalized;

  return {
    text: finalText,
    pageCount,
    characterCount: finalText.length,
    warning: truncated
      ? `Resume text was trimmed to the ${MAX_RESUME_CHARS.toLocaleString()}-character vault limit.`
      : undefined,
  };
}
