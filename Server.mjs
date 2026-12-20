// Blanket Run local server. Serves the page and runs the SAME API code (index.mjs) on your laptop,
// reading and writing real Amazon S3 with your AWS credentials. Run: node server.mjs
import http from "node:http";
import { readFile } from "node:fs/promises";
import { handler } from "./index.mjs";
if (!process.env.BUCKET) { console.error("BUCKET is not set. Type: $env:BUCKET=\"your-bucket-name\" and run again."); process.exit(1); }

const page = async () =>
  (await readFile(new URL("./index.html", import.meta.url), "utf8")).replace("PASTE_YOUR_FUNCTION_URL_HERE", "/api");

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === "/api" && req.method === "POST") {
      let body = ""; for await (const chunk of req) body += chunk;
      const r = await handler({ body });
      res.writeHead(r.statusCode, r.headers); return res.end(r.body);
    }
    if (req.url === "/" || req.url.startsWith("/?")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(await page());
    }
    res.writeHead(404); res.end("Not found");
  } catch (e) { console.error(e); res.writeHead(500); res.end("Server error"); }
}).on("error", (e) => { console.error(e.code === "EADDRINUSE" ? "Port 3000 is busy. Close the other window running Blanket Run (Ctrl+C) and try again." : e.message); process.exit(1); });

// Start with: node server.mjs --fresh   (resets the data to the six starting bundles every time)
if (process.argv.includes("--fresh") || process.env.FRESH === "1") {
  const r = await handler({ body: JSON.stringify({ action: "reset", pin: process.env.ADMIN_PIN || "winter" }) });
  if (r.statusCode !== 200) { console.error("Could not reset the data in S3. Your AWS credentials may be missing or expired. Paste them again and retry.\n" + r.body); process.exit(1); }
  console.log("Data reset: fresh start with the six starting bundles.");
}
server.listen(3000, "127.0.0.1", () => console.log("Blanket Run is running at http://localhost:3000"));
