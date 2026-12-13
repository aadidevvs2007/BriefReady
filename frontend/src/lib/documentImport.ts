import { unzipSync, strFromU8 } from "fflate";
import { extractText as extractPdfText, getDocumentProxy } from "unpdf";
import { MAX_REQUEST_CHARS } from "@/lib/utils";

export const MAX_DOCUMENT_IMPORT_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_DOCX_UNCOMPRESSED_BYTES = 10 * 1024 * 1024; // 10 MB zip-bomb defense
const MAX_DOCX_ENTRIES = 500;

export type SupportedImportExtension = "txt" | "md" | "docx" | "pdf";

export interface DocumentImportResult {
  ok: boolean;
  filename: string;
  extension: SupportedImportExtension | null;
  extractedText: string;
  truncated: boolean;
  warning: string | null;
  error: string | null;
}

function getFileExtension(filename: string): string {
  const parts = filename.toLowerCase().trim().split(".");
  return parts.length > 1 ? parts[parts.length - 1] : "";
}

function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractPlainTextFromWordXml(xmlString: string): string {
  if (typeof DOMParser === "undefined") {
    throw new Error("XML parser unavailable in this environment.");
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, "application/xml");
  const parserError = doc.getElementsByTagName("parsererror");
  if (parserError.length > 0) {
    throw new Error("The DOCX XML document structure could not be parsed safely.");
  }

  const lines: string[] = [];
  const paragraphs = Array.from(doc.getElementsByTagName("*")).filter(
    (el) => el.localName === "p"
  );

  for (const p of paragraphs) {
    let buffer = "";
    const descendants = Array.from(p.getElementsByTagName("*"));
    for (const node of descendants) {
      if (node.localName === "t") {
        buffer += node.textContent ?? "";
      } else if (node.localName === "tab") {
        buffer += " ";
      } else if (node.localName === "br" || node.localName === "cr") {
        buffer += "\n";
      }
    }
    const clean = buffer.trim();
    if (clean) {
      lines.push(clean);
    }
  }

  return normalizeExtractedText(lines.join("\n"));
}

export function extractTextFromDocxBytes(bytes: Uint8Array): string {
  let entryCount = 0;
  let declaredBytes = 0;
  const unzipped = unzipSync(bytes, {
    filter: (file) => {
      entryCount += 1;
      if (entryCount > MAX_DOCX_ENTRIES) {
        throw new Error(
          "DOCX archive contains too many entries and was rejected."
        );
      }
      declaredBytes += file.originalSize ?? 0;
      if (declaredBytes > MAX_DOCX_UNCOMPRESSED_BYTES) {
        throw new Error(
          "DOCX file exceeds safe decompressed size limit and was rejected."
        );
      }
      return file.name === "word/document.xml";
    },
  });
  let totalSize = 0;
  for (const entry of Object.values(unzipped)) {
    totalSize += entry.byteLength;
    if (totalSize > MAX_DOCX_UNCOMPRESSED_BYTES) {
      throw new Error(
        "DOCX file exceeds safe decompressed size limit and was rejected."
      );
    }
  }
  const documentXmlBytes = unzipped["word/document.xml"];
  if (!documentXmlBytes) {
    throw new Error(
      "Could not find word/document.xml inside this DOCX archive."
    );
  }
  const xmlText = strFromU8(documentXmlBytes);
  return extractPlainTextFromWordXml(xmlText);
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Failed to read text file."));
    reader.readAsText(file);
  });
}

async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error("Failed to read binary file."));
    reader.readAsArrayBuffer(file);
  });
}

export async function extractClientRequestFromFile(
  file: File
): Promise<DocumentImportResult> {
  const filename = file.name || "uploaded-file";
  const rawExt = getFileExtension(filename);
  const mappedExt: SupportedImportExtension | null =
    rawExt === "txt"
      ? "txt"
      : rawExt === "md" || rawExt === "markdown"
      ? "md"
      : rawExt === "docx"
      ? "docx"
      : rawExt === "pdf"
      ? "pdf"
      : null;

  if (!mappedExt) {
    return {
      ok: false,
      filename,
      extension: null,
      extractedText: "",
      truncated: false,
      warning: null,
      error: `Unsupported file type ".${rawExt || "unknown"}". Supported formats: .txt, .md, .docx, and text-based .pdf.`,
    };
  }

  if (file.size === 0) {
    return {
      ok: false,
      filename,
      extension: mappedExt,
      extractedText: "",
      truncated: false,
      warning: null,
      error: "The selected file is empty.",
    };
  }

  if (file.size > MAX_DOCUMENT_IMPORT_BYTES) {
    return {
      ok: false,
      filename,
      extension: mappedExt,
      extractedText: "",
      truncated: false,
      warning: null,
      error: `File size exceeds the ${Math.round(MAX_DOCUMENT_IMPORT_BYTES / (1024 * 1024))} MB upload limit.`,
    };
  }

  let extracted = "";
  try {
    if (mappedExt === "txt" || mappedExt === "md") {
      const text = await readFileAsText(file);
      extracted = normalizeExtractedText(text);
    } else if (mappedExt === "docx") {
      const buffer = await readFileAsArrayBuffer(file);
      extracted = extractTextFromDocxBytes(new Uint8Array(buffer));
    } else if (mappedExt === "pdf") {
      const buffer = await readFileAsArrayBuffer(file);
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { text } = await extractPdfText(pdf, { mergePages: true });
      extracted = normalizeExtractedText(
        Array.isArray(text) ? text.join("\n\n") : String(text || "")
      );
    }
  } catch {
    const pdfHint =
      mappedExt === "pdf"
        ? " This PDF may be scanned, image-only, encrypted, or corrupted (OCR is not used). Copy and paste the client text manually instead."
        : " Ensure the document is not corrupted or password-protected, or paste the text manually.";
    return {
      ok: false,
      filename,
      extension: mappedExt,
      extractedText: "",
      truncated: false,
      warning: null,
      error: `Unable to extract readable text from "${filename}".${pdfHint}`,
    };
  }

  if (!extracted) {
    const emptyHint =
      mappedExt === "pdf"
        ? "No embedded text could be extracted from this PDF. It may be a scanned/image-only document without OCR support—please paste the request text manually."
        : "No readable text content was found in this document.";
    return {
      ok: false,
      filename,
      extension: mappedExt,
      extractedText: "",
      truncated: false,
      warning: null,
      error: emptyHint,
    };
  }

  const truncated = extracted.length > MAX_REQUEST_CHARS;
  const finalText = truncated
    ? extracted.slice(0, MAX_REQUEST_CHARS)
    : extracted;

  return {
    ok: true,
    filename,
    extension: mappedExt,
    extractedText: finalText,
    truncated,
    warning: truncated
      ? `Extracted document text exceeded ${MAX_REQUEST_CHARS.toLocaleString()} characters and was trimmed to fit the analysis input limit.`
      : null,
    error: null,
  };
}
