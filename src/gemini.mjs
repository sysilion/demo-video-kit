// The Gemini API in one place: where the key comes from, the default model, the request and
// the answer. Retries, timeouts and what a failure means stay with each caller.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readJson } from "./util.mjs";

export const GEMINI_MODEL = "gemini-2.5-flash-lite";

/** Where the key file is looked for: DVK_AUTH_FILE, else auth.json next to the publish tokens. */
export const authFilePath = () => process.env.DVK_AUTH_FILE || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "dvk", "auth.json");

/** GEMINI_API_KEY, else google.key (or gemini.key) in the auth file; null when there is none. */
export function readGeminiKey(authFile) {
  const f = authFile || authFilePath();
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  if (!fs.existsSync(f)) return null;
  const j = readJson(f, {});
  return j?.google?.key || j?.gemini?.key || null;
}

/** Ask for a JSON answer to one prompt. Resolves to the fetch Response: the caller checks `ok`. */
export function geminiRequest(prompt, { key, model = GEMINI_MODEL, temperature = 0.2, timeout = 30000, fetchImpl = fetch }) {
  return fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature, responseMimeType: "application/json" } }),
    signal: AbortSignal.timeout(timeout),
  });
}

/** The JSON value the model answered with; null when the response has no candidate. */
export async function geminiAnswer(res) {
  const j = await res.json();
  return JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text ?? "null");
}
