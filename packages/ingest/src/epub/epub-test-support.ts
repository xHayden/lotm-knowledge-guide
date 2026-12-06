import { writeFile } from "node:fs/promises";
import { crc32 } from "node:zlib";

/**
 * Builds a minimal uncompressed EPUB from synthetic XHTML bodies so parser
 * tests exercise the real `parseEpub` entry point. Test-only; the fixtures
 * that use it contain no book text.
 */
export interface SyntheticEpubDocument {
  id: string;
  /** Inner XHTML of <body>. */
  body: string;
  bodyType?: "frontmatter" | "bodymatter" | "backmatter";
}

function storedZip(entries: readonly { name: string; data: Buffer }[]) {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const checksum = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, entry.data);
    centrals.push(central, name);
    offset += local.length + name.length + entry.data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

export async function writeSyntheticEpub(
  path: string,
  documents: readonly SyntheticEpubDocument[],
) {
  const xhtml = (document: SyntheticEpubDocument) =>
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>${document.id}</title></head>
<body epub:type="${document.bodyType ?? "bodymatter"}">${document.body}</body>
</html>`;
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Synthetic</dc:title><dc:creator>Test</dc:creator><dc:language>en</dc:language></metadata>
<manifest>${documents.map((document) => `<item id="${document.id}" href="text/${document.id}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest>
<spine>${documents.map((document) => `<itemref idref="${document.id}"/>`).join("")}</spine>
</package>`;
  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
  await writeFile(
    path,
    storedZip([
      { name: "mimetype", data: Buffer.from("application/epub+zip") },
      { name: "META-INF/container.xml", data: Buffer.from(container) },
      { name: "EPUB/content.opf", data: Buffer.from(opf) },
      ...documents.map((document) => ({
        name: `EPUB/text/${document.id}.xhtml`,
        data: Buffer.from(xhtml(document)),
      })),
    ]),
  );
}
