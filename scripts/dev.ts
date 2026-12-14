import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { GET as getContributions } from "../api/contributions.ts";
import { GET as getGithub } from "../api/github.ts";
import { GET as getMusic } from "../api/music.ts";

const ROOT = resolve(import.meta.dirname, "..");
const SITE_DIR = join(ROOT, "site");
const PORT = Number(process.env.PORT ?? "4175");
const HOST = "127.0.0.1";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".otf": "font/otf",
  ".ttf": "font/ttf",
};

function resolveStaticPath(pathname: string): string | null {
  const decoded = decodeURIComponent(pathname);
  const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const parts = rel.split("/");
  if (parts[0] === "api" || parts.some((part) => part.startsWith(".") || part === "..")) {
    return null;
  }
  const full = resolve(SITE_DIR, rel);
  if (!full.startsWith(`${SITE_DIR}/`) && full !== SITE_DIR) {
    return null;
  }
  return full;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`);
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end();
    return;
  }

  if (url.pathname === "/api/music" || url.pathname === "/api/github" || url.pathname === "/api/contributions") {
    const response =
      url.pathname === "/api/music"
        ? await getMusic()
        : url.pathname === "/api/github"
          ? await getGithub()
          : await getContributions();
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    res.writeHead(response.status, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }

  const filePath = resolveStaticPath(url.pathname);
  if (!filePath) {
    res.writeHead(404).end();
    return;
  }

  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) {
      res.writeHead(404).end();
      return;
    }
    const contentType = MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, { "Content-Type": contentType });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(filePath).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Listening on http://${HOST}:${PORT}/`);
});
