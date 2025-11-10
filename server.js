// server.js
import express from "express";
import dotenv from "dotenv";
import multer from "multer";
import cors from "cors";
import fs from "fs";
import path from "path";
import schedule from "node-schedule";
import nodemailer from "nodemailer";
import OpenAI from "openai";
import { fileURLToPath } from "url"; // ✅ for __dirname support in ES modules
import util from "util";

// ---------- Setup ----------
dotenv.config();
const app = express();

// ✅ Fix __dirname in ES module (Node 22+)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(express.json());
app.use(express.static("public"));
// Enable CORS for local development (allow Live Server at 5500 and localhost:5000)
app.use(
  cors({
    origin: function (origin, cb) {
      // allow if no origin (curl, same-origin) or localhost origins
      if (
        !origin ||
        origin.includes("localhost") ||
        origin.includes("127.0.0.1") ||
        origin.includes(":5500")
      )
        return cb(null, true);
      cb(null, false);
    },
  })
);

// ---------- OpenAI Client ----------
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// ---------- Multer (for file upload) ----------
const upload = multer({ dest: "uploads/" });

// ---------- In-memory storage ----------
let files = [];
let reminders = [];
let embeddings = []; // { id, fileIndex, vector, text }

// ---------- Email Transport ----------
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  secure: false, // ⚠️ Set true only if using port 465
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// ---------- ROUTES ----------

// 1️⃣ Chat endpoint
app.post("/api/chat", async (req, res) => {
  try {
    const { messages } = req.body;

    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages,
    });

    res.json({ reply: completion.choices[0].message });
  } catch (err) {
    console.error("Chat error:", err);
    res.status(500).json({ error: err.message });
  }
});

// 2️⃣ Vision endpoint (image + text prompt)
app.post("/api/vision", upload.single("image"), async (req, res) => {
  try {
    const { prompt } = req.body;
    const imgPath = path.join(__dirname, req.file.path);

    const base64Image = fs.readFileSync(imgPath).toString("base64");

    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt || "Describe this image" },
            {
              type: "image_url",
              image_url: `data:${req.file.mimetype};base64,${base64Image}`,
            },
          ],
        },
      ],
    });

    files.push({
      originalname: req.file.originalname,
      mimetype: req.file.mimetype,
      uploadedAt: new Date(),
    });

    res.json({ reply: completion.choices[0].message });
  } catch (err) {
    console.error("Vision error:", err);
    res.status(500).json({ error: err.message });
  }
});

// 3️⃣ File upload endpoint
app.post("/api/upload", upload.single("file"), async (req, res) => {
  try {
    const filePath = req.file.path;
    let textPreview = "";

    try {
      textPreview = fs.readFileSync(filePath, "utf8").slice(0, 500);
    } catch {
      textPreview = "Binary file (no text preview)";
    }

    const meta = {
      originalname: req.file.originalname,
      mimetype: req.file.mimetype,
      text: textPreview,
      uploadedAt: new Date(),
    };

    // persist in memory and to storage/files.json
    files.push(meta);
    try {
      const storagePath = path.join(__dirname, "storage", "files.json");
      fs.writeFileSync(storagePath, JSON.stringify(files, null, 2));
    } catch (e) {
      console.warn("Could not write storage/files.json", e.message);
    }

    // create an embedding for text preview (if text present)
    try {
      const textForEmbedding = textPreview || req.file.originalname;
      const embResp = await openai.embeddings.create({
        model: "text-embedding-3-small",
        input: textForEmbedding,
      });
      const vector = embResp.data[0].embedding;
      embeddings.push({
        id: Date.now(),
        fileIndex: files.length - 1,
        vector,
        text: textForEmbedding,
      });
    } catch (e) {
      console.warn("Embedding creation failed:", e.message);
    }

    res.json({ ok: true, meta });
  } catch (err) {
    console.error("Upload error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Simple RAG: ask a question across uploaded files
app.post("/api/ask", async (req, res) => {
  try {
    const { question, topK = 3 } = req.body;
    if (!question) return res.status(400).json({ error: "Missing question" });

    // 1) create embedding for question
    const qEmb = await openai.embeddings.create({
      model: "text-embedding-3-small",
      input: question,
    });
    const qVec = qEmb.data[0].embedding;

    // 2) cosine similarity
    function cosine(a, b) {
      let dot = 0,
        na = 0,
        nb = 0;
      for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
      }
      return dot / (Math.sqrt(na) * Math.sqrt(nb));
    }

    const scored = embeddings.map((e, i) => ({
      e,
      score: cosine(qVec, e.vector),
    }));
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, topK).map((s) => ({
      file: files[s.e.fileIndex],
      score: s.score,
      text: s.e.text,
    }));

    // 3) build context and call chat
    const contextText = top
      .map(
        (t, i) => `Source ${i + 1} (score ${t.score.toFixed(3)}):\n${t.text}`
      )
      .join("\n\n");

    const messages = [
      {
        role: "system",
        content:
          "You are an assistant that answers questions using provided document context. If answer is not present, say you don't know.",
      },
      {
        role: "user",
        content: `Context:\n${contextText}\n\nQuestion: ${question}`,
      },
    ];

    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages,
    });
    res.json({ answer: completion.choices[0].message, sources: top });
  } catch (err) {
    console.error("Ask error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Agent-like endpoint: accept a natural language remind instruction and schedule it
app.post("/api/agent/remind", async (req, res) => {
  try {
    const { instruction, email } = req.body;
    if (!instruction || !email)
      return res.status(400).json({ error: "Missing instruction or email" });

    // Ask the model to extract text, date/time (ISO) and optional title
    const parsePrompt = `Extract JSON with keys: text, runAt (ISO datetime or empty), title (optional).\nInstruction: ${instruction}\n\nRespond ONLY with valid JSON.`;

    const parsed = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: parsePrompt }],
    });
    let parsedObj = {};
    try {
      parsedObj = JSON.parse(parsed.choices[0].message.content);
    } catch (e) {
      return res.status(400).json({
        error: "Could not parse instruction into JSON. Model response:",
        modelText: parsed.choices[0].message.content,
      });
    }

    const { text, runAt, title } = parsedObj;
    if (!text || !runAt)
      return res
        .status(400)
        .json({ error: "Parsed object missing text or runAt" });

    const reminder = { id: Date.now(), email, text, title, runAt, sent: false };
    reminders.push(reminder);

    schedule.scheduleJob(new Date(runAt), async () => {
      try {
        await transporter.sendMail({
          from: process.env.FROM_EMAIL,
          to: email,
          subject: title || "Reminder",
          text,
        });
        reminder.sent = true;
        console.log("✅ Agent reminder sent:", reminder);
      } catch (err) {
        console.error("Agent email error:", err);
      }
    });

    // persist reminders
    try {
      const rPath = path.join(__dirname, "storage", "reminders.json");
      fs.writeFileSync(rPath, JSON.stringify(reminders, null, 2));
    } catch (e) {
      console.warn("Could not write reminders.json", e.message);
    }

    res.json({ ok: true, reminder });
  } catch (err) {
    console.error("Agent remind error:", err);
    res.status(500).json({ error: err.message });
  }
});

// 4️⃣ List uploaded files
app.get("/api/files", (req, res) => {
  res.json(files);
});

// 5️⃣ Create reminder
app.post("/api/reminders", async (req, res) => {
  const { email, text, runAt, title } = req.body;
  if (!email || !text || !runAt)
    return res.status(400).json({ error: "Missing fields" });

  const reminder = {
    id: Date.now(),
    email,
    text,
    title,
    runAt,
    sent: false,
  };
  reminders.push(reminder);

  schedule.scheduleJob(new Date(runAt), async () => {
    try {
      await transporter.sendMail({
        from: process.env.FROM_EMAIL,
        to: email,
        subject: title || "Reminder",
        text,
      });
      reminder.sent = true;
      console.log("✅ Reminder sent:", reminder);
    } catch (err) {
      console.error("Email error:", err);
    }
  });

  res.json({ ok: true });
});

// 6️⃣ List reminders
app.get("/api/reminders", (req, res) => {
  res.json(reminders);
});

// ---------- SERVER START (robust) ----------
const START_PORT = parseInt(process.env.PORT, 10) || 5000;
const MAX_PORT = START_PORT + 10;

function start(port) {
  const server = app.listen(port, () => {
    console.log(`🚀 Server running at http://localhost:${port}`);
  });

  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.warn(`Port ${port} in use, trying ${port + 1}...`);
      if (port + 1 <= MAX_PORT) start(port + 1);
      else {
        console.error(`No available ports in range ${START_PORT}-${MAX_PORT}`);
        process.exit(1);
      }
    } else {
      console.error("Server error:", err);
      process.exit(1);
    }
  });
}

start(START_PORT);
