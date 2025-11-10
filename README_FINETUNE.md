Fine-tune helper

This project includes a safe helper for preparing and optionally uploading a fine-tune dataset.

Files:

- scripts/run-finetune.js — prepares `storage/finetune-data.jsonl` (if missing) and will upload and start a fine-tune job only when `RUN_FINETUNE=1` is set.

Usage (dry run – safe):

PowerShell:

$env:RUN_FINETUNE=0; node scripts/run-finetune.js

To actually upload and start the fine-tune job (you must set a valid OpenAI key):

$env:OPENAI_API_KEY="sk-..."; $env:RUN_FINETUNE=1; node scripts/run-finetune.js

Notes:

- The script uses the OpenAI SDK file upload and fine-tune endpoints. Running for real will consume API credits and require a valid API key.
- The example dataset is intentionally tiny; replace `storage/finetune-data.jsonl` with your own JSONL (prompt/completion pairs) formatted for the fine-tune endpoint.
