import fs from "fs";
import path from "path";
import OpenAI from "openai";

const storageDir = path.join(process.cwd(), "storage");
const jsonlPath = path.join(storageDir, "finetune-data.jsonl");

function ensureStorage() {
  if (!fs.existsSync(storageDir)) fs.mkdirSync(storageDir, { recursive: true });
}

function defaultDataset() {
  return [
    { prompt: "Translate to French: Hello", completion: "Bonjour" },
    { prompt: "Translate to French: Good night", completion: "Bonne nuit" },
    { prompt: "Classify sentiment: I love this!", completion: "positive" },
    { prompt: "Classify sentiment: This is terrible", completion: "negative" },
  ];
}

function writeJsonl(arr) {
  const jsonl = arr
    .map((o) => JSON.stringify({ prompt: o.prompt, completion: o.completion }))
    .join("\n");
  fs.writeFileSync(jsonlPath, jsonl);
  console.log("Wrote training JSONL to", jsonlPath);
}

async function main() {
  ensureStorage();
  if (!fs.existsSync(jsonlPath)) {
    console.log("No finetune jsonl found — creating a small example dataset");
    writeJsonl(defaultDataset());
  } else {
    console.log("Using existing", jsonlPath);
  }

  if (process.env.RUN_FINETUNE !== "1") {
    console.log(
      "\nDry-run mode. To actually upload and start a fine-tune job, set RUN_FINETUNE=1 and ensure OPENAI_API_KEY is set in your environment."
    );
    console.log(
      'Example (PowerShell): $env:OPENAI_API_KEY="sk-..."; $env:RUN_FINETUNE=1; node scripts/run-finetune.js'
    );
    return;
  }

  if (!process.env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY is required to run the fine-tune upload");
  }

  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

  console.log("Uploading file to OpenAI...");
  const resp = await client.files.upload({
    file: fs.createReadStream(jsonlPath),
    purpose: "fine-tune",
  });
  console.log("Upload response:", resp);

  // Create fine-tune
  console.log("Creating fine-tune job...");
  const job = await client.fineTunes.create({ training_file: resp.id });
  console.log("Fine-tune job started:", job);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
