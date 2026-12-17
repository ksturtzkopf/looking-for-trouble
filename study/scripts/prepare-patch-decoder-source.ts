import { readFileSync, writeFileSync } from "node:fs";

import { preparePatchDecoderDocument } from "./patch-decoder-contract";

function fail(message: string): never {
  throw new Error(`prepare-patch-decoder-source: ${message}`);
}

const inputPath = process.argv[2];
const outputPath = process.argv[3];
if (!inputPath || !outputPath) {
  fail("usage: bun scripts/prepare-patch-decoder-source.ts <payloads.json> <output.json>");
}

const sourceBytes = readFileSync(inputPath);
const document = preparePatchDecoderDocument(sourceBytes);

writeFileSync(outputPath, `${JSON.stringify(document, null, 2)}\n`);
console.log(
  `prepared ${Object.keys(document.aois).length} ${document.source_key} clips (${document.provenance.dataset_version})`,
);
