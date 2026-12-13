import { readFileSync as rd, writeFileSync as wr, mkdirSync, rmSync, existsSync, copyFileSync } from "node:fs";
const here = new URL(".", import.meta.url).pathname, src = f => rd(here + "src/" + f, "utf8");
const want = process.argv[2];
const head = src("head.html").trim(), css = src("styles.css"), markup = src("markup.html"), app = src("app.js");
const FB = "https://www.gstatic.com/firebasejs/10.14.1/";
const FIREBASE = ["firebase-app-compat.js", "firebase-auth-compat.js", "firebase-firestore-compat.js"].map(f => `<script src="${FB}${f}"></script>`).join("\n");
const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Black+Han+Sans&family=IBM+Plex+Sans+KR:wght@400;600&display=swap">`;

if (!want || want === "artifact") {
  mkdirSync(here + "dist/artifact", { recursive: true });
  wr(here + "dist/artifact/index.html",
    `${head}\n<style>\n${css}</style>\n\n${markup}\n<script>\n${src("platform/artifact.js")}\n${app}</script>\n`);
  console.log("dist/artifact/index.html");
}
if (!want || want === "web") {
  const out = here + "dist/web/";
  rmSync(out, { recursive: true, force: true }); mkdirSync(out + "platform", { recursive: true });
  const body = head.split("\n").filter(l => !/^<link|claude:/.test(l)).join("\n");
  wr(out + "index.html", `<!doctype html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n${body}\n${FONTS}\n` +
    `<link rel="stylesheet" href="styles.css">\n</head>\n<body>\n${markup}\n` +
    `${FIREBASE}\n<script src="config.js"></script>\n<script src="platform/web.js"></script>\n<script src="app.js"></script>\n</body>\n</html>\n`);
  wr(out + "styles.css", css); wr(out + "app.js", app);
  copyFileSync(here + "src/platform/web.js", out + "platform/web.js");
  const e = process.env, fb = e.FIREBASE_API_KEY ? { apiKey: e.FIREBASE_API_KEY, authDomain: e.FIREBASE_AUTH_DOMAIN || `${e.FIREBASE_PROJECT_ID}.firebaseapp.com`,
    projectId: e.FIREBASE_PROJECT_ID, appId: e.FIREBASE_APP_ID }
    : JSON.parse(rd(here + "firebase.config.json", "utf8"));
  wr(out + "config.js", existsSync(here + "src/config.js") ? src("config.js") : `window.KIRINUKI_CONFIG = ${JSON.stringify({ firebase: fb })};\n`);
  console.log("dist/web/");
}
