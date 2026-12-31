import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import zlib from 'node:zlib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type {
  ChunkMetadata,
  DocumentChunker,
  DocumentNormalizer,
  DocumentParser,
  DocumentSourceInput,
  KnowledgeChunk,
  NormalizedDocument,
  ParsedDocument,
  ParsedPage,
} from './interfaces.ts';

export const MAX_KNOWLEDGE_FILE_BYTES = 120 * 1024 * 1024; // 120 MB

export class DocumentValidationError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'DocumentValidationError';
  }
}

export class DocumentExtractionError extends Error {
  readonly statusCode = 422;

  constructor(message: string) {
    super(message);
    this.name = 'DocumentExtractionError';
  }
}

const SUPPORTED_EXTENSIONS = new Set(['.pdf', '.txt', '.md', '.markdown', '.html', '.htm']);
const SUPPORTED_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'text/html',
]);

function getLowerExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

export function validateDocumentSource(input: DocumentSourceInput): void {
  if (!input.title || !input.title.trim()) {
    throw new DocumentValidationError('Document title is required.');
  }
  const filename = (input.sourceFilename || '').trim();
  if (!filename) {
    throw new DocumentValidationError('Source filename is required.');
  }
  if (input.sourceUrl !== undefined && input.sourceUrl.trim()) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(input.sourceUrl.trim());
    } catch {
      throw new DocumentValidationError('sourceUrl must be a valid HTTP or HTTPS URL.');
    }
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new DocumentValidationError('sourceUrl protocol must be http: or https:.');
    }
  }
  const ext = getLowerExtension(filename);
  const mime = (input.mimeType || '').split(';')[0].trim().toLowerCase();

  if (!SUPPORTED_MIME_TYPES.has(mime) && !SUPPORTED_EXTENSIONS.has(ext)) {
    throw new DocumentValidationError(
      `Unsupported document format (${mime || ext || 'unknown'}). Allowed formats: PDF, TXT, Markdown, HTML.`,
    );
  }

  const isPdf = mime === 'application/pdf' || ext === '.pdf';
  if (isPdf) {
    if (!input.buffer || !Buffer.isBuffer(input.buffer) || input.buffer.length === 0) {
      throw new DocumentValidationError('PDF ingestion requires a non-empty binary PDF buffer.');
    }
    if (input.buffer.length > MAX_KNOWLEDGE_FILE_BYTES) {
      throw new DocumentValidationError(
        `PDF exceeds maximum allowed size of ${MAX_KNOWLEDGE_FILE_BYTES / (1024 * 1024)} MB.`,
      );
    }
    const header = input.buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      throw new DocumentValidationError('Invalid or corrupted PDF file: missing %PDF- header.');
    }
    return;
  }

  const rawText = input.buffer ? input.buffer.toString('utf8') : (input.textContent ?? '');
  if (Buffer.byteLength(rawText, 'utf8') > MAX_KNOWLEDGE_FILE_BYTES) {
    throw new DocumentValidationError('Text document exceeds maximum allowed size.');
  }
  if (!rawText.trim()) {
    throw new DocumentValidationError('Document contains no readable text content.');
  }
}

function mapWinAnsiByte(code: number): string {
  switch (code) {
    case 0x80: return '€';
    case 0x85: return '...';
    case 0x91:
    case 0x92: return "'";
    case 0x93:
    case 0x94: return '"';
    case 0x95: return '-';
    case 0x96:
    case 0x97: return '-';
    case 0xa0: return ' ';
    default: return String.fromCharCode(code);
  }
}

function unescapePdfLiteral(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      const code = ch.charCodeAt(0);
      out += code >= 0x80 && code <= 0xa0 ? mapWinAnsiByte(code) : ch;
      continue;
    }
    const next = raw[i + 1];
    if (next === undefined) break;
    i++;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === '\\' || next === '(' || next === ')') out += next;
    else if (next >= '0' && next <= '7') {
      const oct = raw.slice(i, i + 3).match(/^[0-7]{1,3}/)?.[0] ?? next;
      i += oct.length - 1;
      const code = parseInt(oct, 8);
      out += code >= 0x80 && code <= 0xa0 ? mapWinAnsiByte(code) : String.fromCharCode(code);
    } else if (next === '\r' && raw[i + 1] === '\n') {
      i++;
    } else if (next === '\n' || next === '\r') {
      // Escaped line continuation in PDF literal string
    } else {
      out += next;
    }
  }
  return out;
}

function decodePdfHexString(hex: string): string {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes = Buffer.from(padded, 'hex');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let text = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      text += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return text;
  }
  return bytes.toString('latin1');
}

function extractTextFromPdfContentStream(content: string): string {
  const lines: string[] = [];
  let currentLine = '';
  let lastTmY: number | null = null;
  let lastTmX: number | null = null;

  const flushLine = () => {
    const clean = currentLine.replace(/\s+/g, ' ').trim();
    if (clean) lines.push(clean);
    currentLine = '';
  };

  const btBlocks = content.match(/\bBT\b[\s\S]*?\bET\b/g) ?? [content];
  for (const block of btBlocks) {
    let i = 0;
    let inArray = false;
    while (i < block.length) {
      const ch = block[i];
      if (ch === '[') {
        inArray = true;
        i++;
        continue;
      }
      if (ch === ']') {
        inArray = false;
        i++;
        continue;
      }
      if (ch === '(') {
        let depth = 1;
        let literal = '';
        i++;
        while (i < block.length && depth > 0) {
          const c = block[i];
          if (c === '\\') {
            literal += c + (block[i + 1] ?? '');
            i += 2;
            continue;
          }
          if (c === '(') depth++;
          else if (c === ')') {
            depth--;
            if (depth === 0) {
              i++;
              break;
            }
          }
          literal += c;
          i++;
        }
        const decoded = unescapePdfLiteral(literal);
        if (decoded) {
          if (currentLine && !currentLine.endsWith(' ') && !decoded.startsWith(' ') && !inArray) {
            currentLine += ' ';
          }
          currentLine += decoded;
        }
        continue;
      }

      if (ch === '<' && block[i + 1] !== '<') {
        const end = block.indexOf('>', i + 1);
        if (end > i) {
          const decoded = decodePdfHexString(block.slice(i + 1, end));
          if (decoded) currentLine += decoded;
          i = end + 1;
          continue;
        }
      }

      // Inside TJ arrays, large negative kerning offsets (e.g. -140) indicate word spacing
      if (inArray && (ch === '-' || (ch >= '0' && ch <= '9'))) {
        const numMatch = block.slice(i).match(/^-?\d+(?:\.\d+)?/);
        if (numMatch) {
          const kern = Number(numMatch[0]);
          if (kern <= -120 && currentLine && !currentLine.endsWith(' ')) {
            currentLine += ' ';
          }
          i += numMatch[0].length;
          continue;
        }
      }

      // Check positioning operators Td, TD, T*, Tm, ', "
      if (ch === "'" || ch === '"') {
        flushLine();
        i++;
        continue;
      }

      if (ch === 'T' && (block[i + 1] === 'm' || block[i + 1] === 'd' || block[i + 1] === 'D' || block[i + 1] === '*')) {
        const op = block.slice(i, i + 2);
        if (op === 'Tm') {
          const before = block.slice(Math.max(0, i - 80), i).trim();
          const nums = before.match(/-?\d+(?:\.\d+)?/g);
          if (nums && nums.length >= 6) {
            const x = Number(nums[nums.length - 2]);
            const y = Number(nums[nums.length - 1]);
            if (lastTmY !== null && Math.abs(y - lastTmY) > 2.5) {
              flushLine();
            } else if (lastTmX !== null && Math.abs(x - lastTmX) > 4 && currentLine.trim()) {
              currentLine = `${currentLine.trimEnd()} | `;
            }
            lastTmX = x;
            lastTmY = y;
          }
        } else {
          flushLine();
        }
        i += 2;
        continue;
      }

      if (ch === '\n' && currentLine.trim()) {
        // Keep line open unless positioning operator follows; whitespace separates tokens
        if (!currentLine.endsWith(' ')) currentLine += ' ';
      }
      i++;
    }
    flushLine();
  }

  return lines.join('\n');
}

function decompressPdfStream(rawBytes: Buffer, dictText: string): string {
  const isFlate = /\/Filter\s*(\[[^\]]*\/FlateDecode|\/FlateDecode)/.test(dictText);
  if (!isFlate) {
    return rawBytes.toString('latin1');
  }
  try {
    return zlib.inflateSync(rawBytes).toString('latin1');
  } catch {
    try {
      return zlib.inflateRawSync(rawBytes).toString('latin1');
    } catch {
      return '';
    }
  }
}

export function extractPdfPagesNative(pdfBuffer: Buffer): ParsedPage[] {
  const rawLatin1 = pdfBuffer.toString('latin1');
  if (/\/Encrypt\b/.test(rawLatin1)) {
    throw new DocumentExtractionError(
      'Encrypted PDFs cannot be processed without decryption prior to ingestion.',
    );
  }

  const objectsById = new Map<string, { dict: string; streamBytes?: Buffer; raw: string }>();
  const objRegex = /(\d+)\s+(\d+)\s+obj\b([\s\S]*?)endobj/g;
  let match: RegExpExecArray | null;

  while ((match = objRegex.exec(rawLatin1)) !== null) {
    const objId = match[1];
    const body = match[3];
    const streamIdx = body.indexOf('stream');
    if (streamIdx >= 0) {
      const dict = body.slice(0, streamIdx);
      let startOffset = streamIdx + 'stream'.length;
      if (body[startOffset] === '\r' && body[startOffset + 1] === '\n') startOffset += 2;
      else if (body[startOffset] === '\n' || body[startOffset] === '\r') startOffset += 1;

      const endStreamIdx = body.lastIndexOf('endstream');
      if (endStreamIdx > startOffset) {
        const objStartInBuf = match.index + match[0].indexOf(body);
        const absStreamStart = objStartInBuf + startOffset;
        const absStreamEnd = objStartInBuf + endStreamIdx;
        let trimmedEnd = absStreamEnd;
        if (pdfBuffer[trimmedEnd - 1] === 0x0a) trimmedEnd--;
        if (pdfBuffer[trimmedEnd - 1] === 0x0d) trimmedEnd--;
        objectsById.set(objId, {
          dict,
          streamBytes: pdfBuffer.subarray(absStreamStart, Math.max(absStreamStart, trimmedEnd)),
          raw: body,
        });
        continue;
      }
    }
    objectsById.set(objId, { dict: body, raw: body });
  }

  const pages: ParsedPage[] = [];
  const pageObjRegex = /\/Type\s*\/Page\b(?!s)/;

  // Walk /Pages tree if available for deterministic page ordering
  const orderedPageIds: string[] = [];
  const visitedPagesNodes = new Set<string>();
  const pagesRootEntry = Array.from(objectsById.entries()).find(
    ([, obj]) => /\/Type\s*\/Pages\b/.test(obj.dict) && !/\/Parent\b/.test(obj.dict),
  );

  const collectKids = (nodeId: string) => {
    if (visitedPagesNodes.has(nodeId)) return;
    visitedPagesNodes.add(nodeId);
    const obj = objectsById.get(nodeId);
    if (!obj) return;
    if (pageObjRegex.test(obj.dict)) {
      orderedPageIds.push(nodeId);
      return;
    }
    const kidsMatch = obj.dict.match(/\/Kids\s*\[([\s\S]*?)\]/);
    if (kidsMatch) {
      const refRegex = /(\d+)\s+\d+\s+R/g;
      let refMatch: RegExpExecArray | null;
      while ((refMatch = refRegex.exec(kidsMatch[1])) !== null) {
        collectKids(refMatch[1]);
      }
    }
  };

  if (pagesRootEntry) {
    collectKids(pagesRootEntry[0]);
  }
  if (orderedPageIds.length === 0) {
    for (const [id, obj] of objectsById.entries()) {
      if (pageObjRegex.test(obj.dict)) {
        orderedPageIds.push(id);
      }
    }
  }

  orderedPageIds.forEach((pageId, index) => {
    const pageObj = objectsById.get(pageId);
    if (!pageObj) return;
    const contentRefs: string[] = [];
    const multiMatch = pageObj.dict.match(/\/Contents\s*\[([\s\S]*?)\]/);
    if (multiMatch) {
      const refRegex = /(\d+)\s+\d+\s+R/g;
      let m: RegExpExecArray | null;
      while ((m = refRegex.exec(multiMatch[1])) !== null) {
        contentRefs.push(m[1]);
      }
    } else {
      const singleMatch = pageObj.dict.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
      if (singleMatch) contentRefs.push(singleMatch[1]);
    }

    const pageTexts: string[] = [];
    for (const refId of contentRefs) {
      const streamObj = objectsById.get(refId);
      if (!streamObj?.streamBytes) continue;
      const decompressed = decompressPdfStream(streamObj.streamBytes, streamObj.dict);
      const extracted = extractTextFromPdfContentStream(decompressed);
      if (extracted.trim()) pageTexts.push(extracted.trim());
    }

    const combined = pageTexts.join('\n').trim();
    pages.push({
      pageNumber: index + 1,
      text: combined,
      detectedSection: detectHeading(combined),
    });
  });

  return pages.filter((p) => p.text.length > 0);
}

function tryExtractPdfWithPyPdf2(pdfBuffer: Buffer): ParsedPage[] | null {
  try {
    const script = [
      'import sys, io, json, PyPDF2',
      'data = sys.stdin.buffer.read()',
      'reader = PyPDF2.PdfReader(io.BytesIO(data))',
      'if reader.is_encrypted:',
      '    raise ValueError("ENCRYPTED_PDF")',
      'pages = []',
      'for idx, page in enumerate(reader.pages):',
      '    txt = (page.extract_text() or "").strip()',
      '    if txt:',
      '        pages.append({"pageNumber": idx + 1, "text": txt})',
      'sys.stdout.write(json.dumps(pages))',
    ].join('\n');

    const stdout = execFileSync('python', ['-c', script], {
      input: pdfBuffer,
      maxBuffer: MAX_KNOWLEDGE_FILE_BYTES,
      timeout: 10_000,
    });
    const parsed = JSON.parse(stdout.toString('utf8')) as Array<{
      pageNumber: number;
      text: string;
    }>;
    return parsed.map((p) => ({
      pageNumber: p.pageNumber,
      text: p.text,
      detectedSection: detectHeading(p.text),
    }));
  } catch {
    return null;
  }
}

export function stripHtmlToText(html: string): string {
  return String(html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"');
}

export function detectHeading(text: string): string | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.slice(0, 6)) {
    if (line.startsWith('#')) {
      return line.replace(/^#+\s*/, '').slice(0, 120);
    }
    if (/^\d+(\.\d+)*\s+[A-Z][A-Za-z0-9\s\-/&()]{2,80}$/.test(line)) {
      return line.slice(0, 120);
    }
    if (
      line.length >= 4 &&
      line.length <= 72 &&
      /^[A-Z][A-Z0-9\s\-/&:]{3,}$/.test(line)
    ) {
      return line.slice(0, 120);
    }
  }
  return undefined;
}

export function splitPlainTextIntoPages(text: string): ParsedPage[] {
  const normalized = text.replace(/\r\n/g, '\n');
  const pageBreakParts = normalized.split(/\f|\n-{3,}\s*Page\s+\d+\s*-{3,}\n/i);
  if (pageBreakParts.length > 1) {
    return pageBreakParts
      .map((part, idx) => ({
        pageNumber: idx + 1,
        text: part.trim(),
        detectedSection: detectHeading(part),
      }))
      .filter((p) => p.text.length > 0);
  }
  return [
    {
      pageNumber: 1,
      text: normalized.trim(),
      detectedSection: detectHeading(normalized),
    },
  ].filter((p) => p.text.length > 0);
}

export function isReadableExtractedText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 12) return false;
  let alnumOrSpace = 0;
  let controlNoise = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      controlNoise++;
    } else if (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 32 ||
      code === 10 ||
      code >= 160
    ) {
      alnumOrSpace++;
    }
  }
  if (controlNoise / trimmed.length > 0.05) return false;
  return alnumOrSpace / trimmed.length >= 0.45;
}

export async function extractPdfPagesWithPdfJs(pdfBuffer: Buffer): Promise<ParsedPage[]> {
  if (/\/Encrypt\b/.test(pdfBuffer.toString('latin1'))) {
    throw new DocumentExtractionError(
      'Encrypted PDFs cannot be processed without decryption prior to ingestion.',
    );
  }
  let doc: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(pdfBuffer),
      verbosity: 0,
      useWorkerFetch: false,
    });
    doc = await loadingTask.promise;
  } catch (err) {
    const name = (err as { name?: string })?.name ?? '';
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (name === 'PasswordException' || /password|encrypt/i.test(msg)) {
      throw new DocumentExtractionError(
        'Encrypted PDFs cannot be processed without decryption prior to ingestion.',
      );
    }
    throw new DocumentExtractionError(`Corrupted or unreadable PDF document: ${msg.slice(0, 160)}`);
  }

  const pages: ParsedPage[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const lines: string[] = [];
    let currentLine = '';
    let prevY: number | null = null;
    let prevEndX: number | null = null;

    const flush = (addParagraphBreak = false) => {
      const clean = currentLine.replace(/[ \t]+/g, ' ').trim();
      if (clean) lines.push(clean);
      if (addParagraphBreak && lines.length > 0 && lines[lines.length - 1] !== '') {
        lines.push('');
      }
      currentLine = '';
    };

    for (const rawItem of content.items) {
      if (!('str' in rawItem)) continue;
      const text = rawItem.str;
      const transform = Array.isArray(rawItem.transform) ? rawItem.transform : [1, 0, 0, 1, 0, 0];
      const x = Number(transform[4] ?? 0);
      const y = Number(transform[5] ?? 0);
      const width = Number(rawItem.width ?? 0);

      if (prevY !== null && Math.abs(y - prevY) > 3.5) {
        flush(Math.abs(y - prevY) > 18);
        prevEndX = null;
      }

      if (text) {
        if (currentLine.trim() && prevEndX !== null && x - prevEndX > 22) {
          currentLine = `${currentLine.trimEnd()} | `;
        } else if (
          currentLine &&
          !currentLine.endsWith(' ') &&
          !text.startsWith(' ') &&
          prevEndX !== null &&
          x - prevEndX > 1.5
        ) {
          currentLine += ' ';
        }
        currentLine += text;
      }

      if (rawItem.hasEOL) {
        flush(false);
        prevEndX = null;
      } else if (text.length > 0) {
        prevEndX = x + Math.max(0, width);
      }
      prevY = y;
    }
    flush(false);

    const joined = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (joined) {
      pages.push({
        pageNumber: pageNum,
        text: joined,
        detectedSection: detectHeading(joined),
      });
    }
  }

  return pages;
}

export class DefaultDocumentParser implements DocumentParser {
  private readonly allowPythonFallback: boolean;

  constructor(options: { allowPythonFallback?: boolean } = {}) {
    this.allowPythonFallback = options.allowPythonFallback ?? true;
  }

  supports(mimeType: string, filename: string): boolean {
    const ext = getLowerExtension(filename);
    const mime = mimeType.split(';')[0].trim().toLowerCase();
    return SUPPORTED_MIME_TYPES.has(mime) || SUPPORTED_EXTENSIONS.has(ext);
  }

  async parse(input: DocumentSourceInput): Promise<ParsedDocument> {
    validateDocumentSource(input);

    const ext = getLowerExtension(input.sourceFilename);
    const mime = (input.mimeType || '').split(';')[0].trim().toLowerCase();

    if (mime === 'application/pdf' || ext === '.pdf') {
      const pdfBuf = input.buffer!;
      let pages: ParsedPage[] = [];
      let extractionMethod: ParsedDocument['extractionMethod'] = 'pdf-pdfjs';

      try {
        pages = await extractPdfPagesWithPdfJs(pdfBuf);
      } catch (pdfJsErr) {
        // Re-throw explicit corruption / encryption errors immediately without masking them
        if (pdfJsErr instanceof DocumentExtractionError && /encrypted|corrupted|unreadable/i.test(pdfJsErr.message)) {
          const nativeCheck = extractPdfPagesNative(pdfBuf);
          if (nativeCheck.length === 0) {
            throw pdfJsErr;
          }
          pages = nativeCheck;
          extractionMethod = 'pdf-native';
        } else {
          pages = extractPdfPagesNative(pdfBuf);
          extractionMethod = 'pdf-native';
        }
      }

      if (pages.length === 0) {
        const nativePages = extractPdfPagesNative(pdfBuf);
        if (nativePages.length > 0 && isReadableExtractedText(nativePages.map((p) => p.text).join('\n'))) {
          pages = nativePages;
          extractionMethod = 'pdf-native';
        }
      }

      if (pages.length === 0 && this.allowPythonFallback) {
        const pyPages = tryExtractPdfWithPyPdf2(pdfBuf);
        if (pyPages && pyPages.length > 0 && isReadableExtractedText(pyPages.map((p) => p.text).join('\n'))) {
          pages = pyPages;
          extractionMethod = 'pdf-pypdf2';
        }
      }

      const combinedText = pages.map((p) => p.text).join('\n\n');
      if (pages.length === 0) {
        const rawLatin1 = pdfBuf.toString('latin1');
        const hasImages = /\/Subtype\s*\/Image\b/.test(rawLatin1);
        throw new DocumentExtractionError(
          hasImages
            ? 'Scanned/image-only PDF detected (no selectable text layer). OCR required before indexing.'
            : 'Unable to extract readable text from PDF (empty, corrupted, or no text content).',
        );
      }
      if (!isReadableExtractedText(combinedText)) {
        throw new DocumentExtractionError(
          'Unable to extract readable text from PDF (corrupted, garbled font encoding, or scanned image-only PDF requiring OCR).',
        );
      }

      return {
        title: input.title.trim(),
        sourceFilename: input.sourceFilename.trim(),
        mimeType: 'application/pdf',
        pages,
        fullText: combinedText,
        pageCount: pages.length,
        extractionMethod,
      };
    }

    const rawText = input.buffer ? input.buffer.toString('utf8') : (input.textContent ?? '');
    const isHtml = mime === 'text/html' || ext === '.html' || ext === '.htm';
    const textBody = isHtml ? stripHtmlToText(rawText) : rawText;
    const pages = splitPlainTextIntoPages(textBody);

    if (pages.length === 0) {
      throw new DocumentExtractionError('Document contains no extractable text after cleanup.');
    }

    return {
      title: input.title.trim(),
      sourceFilename: input.sourceFilename.trim(),
      mimeType: isHtml ? 'text/html' : mime || 'text/plain',
      pages,
      fullText: pages.map((p) => p.text).join('\n\n'),
      pageCount: pages.length,
      extractionMethod: isHtml ? 'html-stripped' : 'text-plain',
    };
  }
}

export function cleanNormalizedText(raw: string): string {
  return raw
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01|\uF001/g, 'fi')
    .replace(/\uFB02|\uF002/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/(\w)-\r?\n(\w)/g, '$1$2')
    .replace(/(\w) \r?\n(\w)/g, '$1\n$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function inferSourceUrlType(
  sourceUrl?: string,
  explicitType?: DocumentSourceInput['sourceUrlType'],
): NonNullable<DocumentSourceInput['sourceUrlType']> {
  if (explicitType) return explicitType;
  const clean = (sourceUrl || '').trim();
  if (!clean) return 'internal-upload';
  try {
    const parsed = new URL(clean);
    const lowerPath = parsed.pathname.toLowerCase();
    const lowerHref = parsed.href.toLowerCase();
    if (lowerPath.endsWith('.pdf') || lowerHref.includes('getpdf.aspx')) {
      return 'direct-pdf';
    }
    return 'manufacturer-page';
  } catch {
    return 'manufacturer-page';
  }
}

export function computeContentHash(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export class DefaultDocumentNormalizer implements DocumentNormalizer {
  normalize(parsed: ParsedDocument, input: DocumentSourceInput): NormalizedDocument {
    const cleanedPages: ParsedPage[] = parsed.pages
      .map((p) => ({
        pageNumber: p.pageNumber,
        text: cleanNormalizedText(p.text),
        detectedSection: p.detectedSection ?? detectHeading(p.text),
      }))
      .filter((p) => p.text.length > 0);

    const normalizedText = cleanedPages.map((p) => p.text).join('\n\n');
    const id =
      (input.id || '').trim() ||
      `kb_${crypto.createHash('sha1').update(`${parsed.sourceFilename}:${parsed.title}`).digest('hex').slice(0, 12)}`;
    const cleanSourceUrl = input.sourceUrl?.trim() || undefined;
    const sourceUrlType = inferSourceUrlType(cleanSourceUrl, input.sourceUrlType);
    const sourceFileHash =
      input.buffer && Buffer.isBuffer(input.buffer)
        ? crypto.createHash('sha256').update(input.buffer).digest('hex')
        : undefined;

    return {
      id,
      title: parsed.title,
      category: input.category,
      sourceFilename: parsed.sourceFilename,
      sourceUrl: cleanSourceUrl,
      sourceUrlType,
      mimeType: parsed.mimeType,
      pages: cleanedPages,
      normalizedText,
      pageCount: cleanedPages.length,
      contentHash: computeContentHash(normalizedText),
      sourceFileHash,
      manufacturer: input.manufacturer?.trim() || undefined,
      productSku: input.productSku?.trim() || undefined,
      model: input.model?.trim() || undefined,
      modelNumbers: input.modelNumbers?.length
        ? Array.from(new Set(input.modelNumbers.map((v) => v.trim()).filter(Boolean)))
        : undefined,
      resourceGroup: input.resourceGroup,
      documentScope: input.documentScope,
      applicableCategories: input.applicableCategories?.length
        ? Array.from(new Set(input.applicableCategories.map((v) => v.trim()).filter(Boolean)))
        : undefined,
      applicabilityNotes: input.applicabilityNotes?.trim() || undefined,
      linkedProductIds: input.linkedProductIds?.length
        ? Array.from(new Set(input.linkedProductIds.map((v) => v.trim()).filter(Boolean)))
        : undefined,
      linkedSkus: input.linkedSkus?.length
        ? Array.from(new Set(input.linkedSkus.map((v) => v.trim()).filter(Boolean)))
        : undefined,
      productAssociations: input.productAssociations?.length ? [...input.productAssociations] : undefined,
      linkedCustomerId: input.linkedCustomerId?.trim() || undefined,
      linkedIntakeId: input.linkedIntakeId?.trim() || undefined,
      linkedOpportunityRef: input.linkedOpportunityRef?.trim() || undefined,
      version: input.version?.trim() || undefined,
      retrievedAt: input.retrievedAt?.trim() || undefined,
      provenance: input.provenance ?? 'amu-uploaded',
      uploadedByUid: input.uploadedByUid,
      allowedRoles: input.allowedRoles?.length ? [...input.allowedRoles] : undefined,
      allowedBranchIds: input.allowedBranchIds?.length ? [...input.allowedBranchIds] : undefined,
      isBuiltIn: input.isBuiltIn,
    };
  }
}

export class SemanticBoundaryChunker implements DocumentChunker {
  private readonly targetChars: number;
  private readonly overlapChars: number;

  constructor(options: { targetChars?: number; overlapChars?: number } = {}) {
    this.targetChars = Math.max(250, options.targetChars ?? 850);
    this.overlapChars = Math.max(0, Math.min(250, options.overlapChars ?? 120));
  }

  chunk(document: NormalizedDocument, ingestedAt: string): KnowledgeChunk[] {
    const chunks: KnowledgeChunk[] = [];
    let globalIndex = 0;

    for (const page of document.pages) {
      let currentSection = page.detectedSection;
      const paragraphs = page.text
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);

      let buffer = '';

      const flushChunk = (textToStore: string, sectionSnapshot?: string) => {
        const clean = textToStore.trim();
        if (!clean) return;
        const metadata: ChunkMetadata = {
          documentId: document.id,
          documentTitle: document.title,
          manufacturer: document.manufacturer,
          productSku: document.productSku,
          model: document.model,
          modelNumbers: document.modelNumbers,
          category: document.category,
          documentScope: document.documentScope,
          applicableCategories: document.applicableCategories,
          pageNumber: page.pageNumber,
          section: sectionSnapshot,
          sourceFilename: document.sourceFilename,
          sourceUrl: document.sourceUrl,
          sourceUrlType: document.sourceUrlType,
          provenance: document.provenance,
          version: document.version,
          retrievedAt: document.retrievedAt,
          ingestedAt,
          contentHash: document.contentHash,
          sourceFileHash: document.sourceFileHash,
          allowedRoles: document.allowedRoles,
          allowedBranchIds: document.allowedBranchIds,
        };
        chunks.push({
          id: `${document.id}_p${page.pageNumber}_c${globalIndex}`,
          documentId: document.id,
          chunkIndex: globalIndex,
          text: clean,
          metadata,
        });
        globalIndex++;
      };

      for (const para of paragraphs) {
        const heading = detectHeading(para);
        if (heading && para.length <= 120) {
          if (buffer.trim()) {
            flushChunk(buffer, currentSection);
            buffer = '';
          }
          currentSection = heading;
        }

        if (buffer.length + para.length + 2 <= this.targetChars) {
          buffer = buffer ? `${buffer}\n\n${para}` : para;
          continue;
        }

        if (buffer.trim()) {
          flushChunk(buffer, currentSection);
          const tail =
            this.overlapChars > 0
              ? buffer.slice(Math.max(0, buffer.length - this.overlapChars)).trim()
              : '';
          buffer = tail ? `${tail}\n\n${para}` : para;
        } else {
          buffer = para;
        }

        // Split oversized single paragraphs along sentence boundaries
        while (buffer.length > this.targetChars * 1.35) {
          const sliceLimit = this.targetChars;
          let splitAt = buffer.lastIndexOf('. ', sliceLimit);
          if (splitAt < sliceLimit * 0.45) {
            splitAt = buffer.lastIndexOf(' ', sliceLimit);
          }
          if (splitAt <= 0) splitAt = sliceLimit;
          const head = buffer.slice(0, splitAt + 1).trim();
          flushChunk(head, currentSection);
          const tail =
            this.overlapChars > 0
              ? head.slice(Math.max(0, head.length - this.overlapChars)).trim()
              : '';
          const remainder = buffer.slice(splitAt + 1).trim();
          buffer = tail && remainder ? `${tail} ${remainder}` : remainder;
        }
      }

      if (buffer.trim()) {
        flushChunk(buffer, currentSection);
      }
    }

    return chunks;
  }
}
