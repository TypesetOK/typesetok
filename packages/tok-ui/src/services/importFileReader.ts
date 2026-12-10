import { getHostBridge } from '../platform/hostBridge.js';
import { documentRootToImportResult, type DocumentRootJson } from '../engine/documentBridge.js';
import type { BatchFileInput } from '../engine/textImporter';
import type { BatchQueuedFile } from '../engine/batchFileOrder';

function base64ToBytes(data: string): Uint8Array {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Reads one queued import file (a host path or a dropped web File) into the input shape
 * that `importBatchDocumentsAsync` accepts. Shared by batch import and the New Book wizard.
 */
export async function readQueuedImportFile(item: BatchQueuedFile): Promise<BatchFileInput> {
  const host = getHostBridge();
  const isDocxPath = Boolean(item.filePath && /\.docx$/i.test(item.filePath));
  if (item.filePath && isDocxPath && host.has('importDocxFile')) {
    const imported = await host.importDocxFile!(item.filePath);
    const preimported = documentRootToImportResult(imported.document as DocumentRootJson, imported.report);
    return {
      fileName: item.fileName,
      relativePath: item.relativePath,
      content: '',
      options: {
        fileName: item.fileName,
        format: 'docx',
        preimportedResult: preimported,
      } as any,
    };
  }
  if (item.filePath && host.has('readImportFile')) {
    const fileInfo = await host.readImportFile(item.filePath);
    const fileName = fileInfo.fileName || item.fileName;
    if (fileInfo.docxXml) {
      return {
        fileName,
        relativePath: item.relativePath,
        content: fileInfo.docxXml,
        options: {
          fileName,
          format: 'docx',
          docxXml: fileInfo.docxXml,
          footnotesXml: fileInfo.footnotesXml,
          endnotesXml: fileInfo.endnotesXml,
          numberingXml: fileInfo.numberingXml,
          stylesXml: fileInfo.stylesXml
        }
      };
    }
    if (fileInfo.isBinary) {
      return { fileName, relativePath: item.relativePath, content: base64ToBytes(fileInfo.dataBase64) };
    }
    return { fileName, relativePath: item.relativePath, content: fileInfo.text || '' };
  }
  if (item.webFile) {
    const isDocx = item.ext === 'docx' || item.fileName.toLowerCase().endsWith('.docx');
    const content = isDocx ? new Uint8Array(await item.webFile.arrayBuffer()) : await item.webFile.text();
    return { fileName: item.fileName, relativePath: item.relativePath, content };
  }
  throw new Error(`Cannot read ${item.fileName}`);
}
