// Publishes a model's suggested regions as a new study protocol. Participants
// allocated to it see the model's regions on aided clips and none on the
// rest. Run ingest-videos.ts first. See README.md.
//
//   bun scripts/add-model.ts <predictions.json>

import {
  buildProtocolBundle,
  publishProtocol,
  readSourceDocument,
  runCli,
  serviceClient,
} from "./study-content";

runCli("add-model", async () => {
  const [predictionsPath, ...extra] = process.argv.slice(2);
  if (!predictionsPath || predictionsPath.startsWith("--") || extra.length) {
    throw new Error("usage: bun scripts/add-model.ts <predictions.json>");
  }

  const source = readSourceDocument(predictionsPath);
  const bundle = buildProtocolBundle(source);
  const aided = bundle.schedules.filter((row) => row.presentation_mode !== "unaided");
  console.log(
    `${bundle.source.source_key} (${bundle.source.dataset_version}): ` +
      `${Object.keys(bundle.source.aois).length} clips with regions, ` +
      `${bundle.schedules.length} schedule rows (${aided.length} aided) ` +
      `-> protocol ${bundle.protocol_key}`,
  );

  const result = await publishProtocol(serviceClient(), bundle);
  console.log(JSON.stringify(result));
  console.log(`serve it by setting STUDY_PROTOCOL_KEY=${bundle.protocol_key} for the app`);
});
