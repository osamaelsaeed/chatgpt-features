import fs from "fs";
import path from "path";
import OpenAI from "openai";

async function main() {
  const out = [];
  out.push({ prompt: "Translate to French: Hello", completion: "Bonjour" });
  out.push({
    prompt: "Translate to French: Good night",
    completion: "Bonne nuit",
  });

  const jsonl = out
    .map((o) => JSON.stringify({ prompt: o.prompt, completion: o.completion }))
    .join("\n");
  const filePath = path.join(process.cwd(), "storage", "finetune-data.jsonl");
  fs.writeFileSync(filePath, jsonl);
  console.log("Wrote", filePath);

  console.log(
    "\nDry-run: to actually create a fine-tune job, upload the file and call the API."
  );
  console.log("See OpenAI docs for fine-tuning usage.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
