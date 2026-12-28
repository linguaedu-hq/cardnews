// 카드뉴스 목록(manifest) 만들기 — 그룹웨어 「카드뉴스 모음」이 읽는 index.json + 작은 썸네일(webp).
// main 에 푸시될 때마다 .github/workflows/cardnews-index.yml 이 돌리고, 결과는 main 이 아닌 `manifest` 갈래에 올린다
// (main 에 커밋하지 않으므로 다른 PC 의 푸시와 부딪히지 않음). 카드뉴스 내용은 읽기만 한다.
//
//   node .github/cardnews-index/build.mjs <출력 폴더>
//   SHARP_DIR=<sharp 패키지 폴더> 가 있으면 썸네일을 만들고, 없으면 썸네일 없이 목록만 만든다.
//   출력 폴더에 이미 thumbs/ 가 있으면(지난 목록) 같은 그림은 다시 만들지 않는다.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { createRequire } from "node:module";

const OUT = process.argv[2];
if (!OUT) {
  console.error("출력 폴더를 주세요: node .github/cardnews-index/build.mjs <출력 폴더>");
  process.exit(2);
}
const PUBLIC = "https://www.linguaedu.co.kr/cardnews"; // 공개 주소(www 리라이트) — 깃허브 페이지 주소도 같은 파일
const OWN_HOSTS = /^https?:\/\/(?:linguaedu-hq\.github\.io|(?:www\.)?linguaedu\.co\.kr)\/cardnews\//i;
const THUMB_W = 480;

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

// ── 저장소 파일 · blob 지문 ──
const blobOf = new Map();
for (const line of git("ls-files", "-s", "-z").split("\0")) {
  const m = /^\d+ ([0-9a-f]{40}) \d+\t(.+)$/.exec(line);
  if (m) blobOf.set(m[2], m[1]);
}
const decks = [...blobOf.keys()]
  .filter((p) => (p === "index.html" || p.endsWith("/index.html")) && !p.startsWith(".github/"))
  .map((p) => p.slice(0, -"index.html".length).replace(/\/$/, ""))
  .sort();

// ── 처음 올라온 날 · 마지막으로 바뀐 날(index.html 기준 · git 기록 한 번에) ──
const added = new Map();
const updated = new Map();
{
  const log = git("log", "--format=%x01%cI", "--name-only", "--diff-filter=AM", "--", "*index.html", "index.html");
  let when = "";
  for (const line of log.split("\n")) {
    if (line.startsWith("\x01")) when = line.slice(1).trim();
    else if (line.endsWith("index.html")) {
      const d = line.slice(0, -"index.html".length).replace(/\/$/, "");
      if (!updated.has(d)) updated.set(d, when); // 새것부터 나오므로 처음 = 마지막으로 바뀐 날
      added.set(d, when); // 끝까지 덮으면 = 처음 올라온 날
    }
  }
}

// ── head 읽기 ──
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", middot: "·", hellip: "…", ndash: "–", mdash: "—" };
const unent = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
    }
    return ENT[e.toLowerCase()] ?? all;
  });
const clean = (s) => (s == null ? null : unent(s).replace(/\s+/g, " ").trim() || null);
const attr = (tag, name) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  return m ? (m[2] ?? m[3]) : null;
};
function readHead(html) {
  const head = html.slice(0, Math.max(html.search(/<\/head>/i), 0) || 200_000);
  const metas = head.match(/<meta\b[^>]*>/gi) ?? [];
  const meta = (key) => {
    for (const t of metas) {
      const k = (attr(t, "property") ?? attr(t, "name") ?? "").toLowerCase();
      if (k === key) return attr(t, "content");
    }
    return null;
  };
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? null;
  const image = meta("og:image") ?? meta("twitter:image"); // og 그림이 없는 덱은 그림 없음(그룹웨어가 제목 카드로 그림)
  return {
    title: clean(title),
    ogTitle: clean(meta("og:title")),
    description: clean(meta("og:description") ?? meta("description")),
    image: image ? image.trim() : null,
    noindex: /noindex/i.test(meta("robots") ?? ""),
  };
}

/** og 그림 주소 → 저장소 안 경로(우리 카드뉴스 주소 · 상대 경로일 때만) */
function repoPathOf(src, deck) {
  if (!src) return null;
  let rel;
  if (OWN_HOSTS.test(src)) rel = src.replace(OWN_HOSTS, "");
  else if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(src)) return null; // 다른 사이트 그림
  else if (src.startsWith("/cardnews/")) rel = src.slice("/cardnews/".length);
  else if (src.startsWith("/")) return null;
  else rel = posix.join(deck || ".", src);
  rel = posix.normalize(decodeURI(rel.split(/[?#]/)[0])).replace(/^\.\//, "");
  return rel.startsWith("..") ? null : rel;
}

// ── 썸네일 ──
const THUMBS = join(OUT, "thumbs");
mkdirSync(THUMBS, { recursive: true });
let sharp = null;
if (process.env.SHARP_DIR) {
  try {
    sharp = createRequire(join(process.env.SHARP_DIR, "package.json"))("./"); // 패키지 main 그대로
  } catch (e) {
    console.warn(`sharp 를 못 불러 썸네일 없이 만듭니다: ${e.message}`);
  }
}
const used = new Set();
let made = 0;
async function thumbOf(repoPath) {
  const blob = repoPath ? blobOf.get(repoPath) : null;
  if (!blob || !/\.(png|jpe?g|webp|gif)$/i.test(repoPath)) return null;
  const name = createHash("sha1").update(`${blob}:w${THUMB_W}:webp72`).digest("hex") + ".webp";
  const file = join(THUMBS, name);
  if (!existsSync(file)) {
    if (!sharp) return null;
    try {
      await sharp(readFileSync(repoPath)).resize({ width: THUMB_W, withoutEnlargement: true }).webp({ quality: 72 }).toFile(file);
      made += 1;
    } catch (e) {
      console.warn(`썸네일 실패 ${repoPath}: ${e.message}`);
      return null;
    }
  }
  used.add(name);
  return name;
}

const out = [];
for (const deck of decks) {
  const html = readFileSync(deck ? `${deck}/index.html` : "index.html", "utf8");
  const h = readHead(html);
  const imgPath = repoPathOf(h.image, deck);
  out.push({
    path: deck,
    url: deck ? `${PUBLIC}/${deck}/index.html` : `${PUBLIC}/index.html`,
    title: h.title ?? h.ogTitle ?? deck,
    ogTitle: h.ogTitle,
    description: h.description,
    image: imgPath && blobOf.has(imgPath) ? `${PUBLIC}/${imgPath}` : h.image && /^https:\/\//i.test(h.image) ? h.image : null,
    thumb: await thumbOf(imgPath),
    noindex: h.noindex,
    added: added.get(deck) ?? null,
    updated: updated.get(deck) ?? null,
  });
}
// 이제 안 쓰는 지난 썸네일은 지운다(갈래가 커지지 않게)
for (const f of readdirSync(THUMBS)) if (!used.has(f)) rmSync(join(THUMBS, f));

const commit = git("rev-parse", "HEAD").trim();
writeFileSync(
  join(OUT, "index.json"),
  JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), commit, count: out.length, decks: out }, null, 1) + "\n",
);
writeFileSync(
  join(OUT, "README.md"),
  "# 카드뉴스 목록(자동)\n\n이 갈래는 main 에 푸시될 때마다 `.github/workflows/cardnews-index.yml` 이 새로 만든다 — 손으로 고치지 않는다.\n" +
    "그룹웨어 「카드뉴스 모음」이 `index.json` 과 `thumbs/` 를 읽는다.\n",
);
console.log(`덱 ${out.length}개 · 썸네일 새로 ${made}개 · 모두 ${used.size}개 · ${commit.slice(0, 7)}`);
