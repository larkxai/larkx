export interface PdfText {
  readonly text: string;
  readonly error?: string;
}

/**
 * Reads literal PDF text operators. Compressed streams are reported and are not sent anywhere.
 */
export function extractPdfText(bytes: Uint8Array): PdfText {
  const source = latin1(bytes);
  if (!source.includes("%PDF")) {
    return { text: "", error: "This file is not a PDF." };
  }
  const pieces: string[] = [];
  const streams = source.split(/stream\r?\n/);
  for (const part of streams.slice(1)) {
    const body = part.split(/endstream/)[0] ?? "";
    pieces.push(...textOperators(body));
  }
  pieces.push(...textOperators(source));
  const text = [...new Set(pieces)].join("\n").trim();
  if (text.length > 0) {
    return { text };
  }
  if (/\/FlateDecode\b/.test(source)) {
    return {
      text: "",
      error: "This PDF is compressed. Attach the text or Markdown version. Nothing was uploaded.",
    };
  }
  return { text: "", error: "This PDF has no extractable text." };
}

function textOperators(source: string): string[] {
  const found: string[] = [];
  const pattern = /\(((?:\\[()\\]|[^\\)])*)\)\s*Tj/g;
  for (const match of source.matchAll(pattern)) {
    const value = decodePdfText((match[1] ?? "").replace(/\\([()\\])/g, "$1")).trim();
    if (value.length > 0) {
      found.push(value);
    }
  }
  return found;
}

function decodePdfText(value: string): string {
  const bytes = Uint8Array.from(value, (character) => character.charCodeAt(0) & 0xff);
  const decoded = decodeUtf8(bytes);
  return decoded === null ? value : decoded;
}

export function decodeUtf8(bytes: Uint8Array): string | null {
  let text = "";
  for (let index = 0; index < bytes.length;) {
    const byte = bytes[index] ?? 0;
    if (byte < 0x80) {
      text += String.fromCharCode(byte);
      index += 1;
      continue;
    }
    const width = byte < 0xe0 ? 2 : byte < 0xf0 ? 3 : 4;
    if (index + width > bytes.length || byte < 0xc0) {
      return null;
    }
    let code = byte & (width === 2 ? 0x1f : width === 3 ? 0x0f : 0x07);
    for (let offset = 1; offset < width; offset += 1) {
      const next = bytes[index + offset] ?? 0;
      if ((next & 0xc0) !== 0x80) {
        return null;
      }
      code = (code << 6) | (next & 0x3f);
    }
    text += String.fromCodePoint(code);
    index += width;
  }
  return text;
}

function latin1(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) {
    text += String.fromCharCode(byte);
  }
  return text;
}
