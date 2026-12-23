// Cài thư viện backend mà KHÔNG đụng vào node_modules web đang chạy (`npm run build` gọi file này).
// Trước đây mỗi lần deploy đều `npm rebuild better-sqlite3` tại chỗ: file .node đang nạp bị ghi đè → web sập (SIGBUS / SIGSEGV).
//  - package.json, package-lock.json và bản Node không đổi → giữ nguyên, không làm gì.
//  - Có đổi → cài vào backend/.deps-new, thử nạp được rồi mới đổi tên thay vào. Lỗi giữa chừng thì bản cũ còn nguyên.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync, spawnSync } = require('child_process');

const dir = path.resolve(process.argv[2] || path.join(__dirname, '../backend'));
const live = path.join(dir, 'node_modules');
const tmp = path.join(dir, '.deps-new');
const old = path.join(dir, '.deps-old');
const STAMP = '.deps-stamp';
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });

const hash = crypto.createHash('sha256').update(`${process.version} ${process.platform} ${process.arch}`);
for (const f of ['package.json', 'package-lock.json']) hash.update(fs.readFileSync(path.join(dir, f)));
const stamp = hash.digest('hex');

// Mở thử 1 database trong bộ nhớ, ở tiến trình riêng
const loads = (cwd) => spawnSync(process.execPath, ['-e', "new (require('better-sqlite3'))(':memory:').prepare('SELECT 1').get()"], { cwd, stdio: 'inherit' }).status === 0;

// Lần trước bị ngắt đúng lúc đang đổi chỗ → trả bản cũ về
if (!fs.existsSync(live) && fs.existsSync(old)) fs.renameSync(old, live);

let current = '';
try { current = fs.readFileSync(path.join(live, STAMP), 'utf8'); } catch { /* chưa có */ }
if (current === stamp && loads(dir)) {
  console.log('Thư viện backend không đổi — giữ nguyên');
  process.exit(0);
}

rm(tmp); rm(old);
fs.mkdirSync(tmp);
for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(dir, f), path.join(tmp, f));
execSync('npm install --omit=dev --no-audit --no-fund', { cwd: tmp, stdio: 'inherit' });
if (!loads(tmp)) {
  execSync('npm rebuild better-sqlite3', { cwd: tmp, stdio: 'inherit' });
  if (!loads(tmp)) { console.error('❌ better-sqlite3 không chạy được — giữ bản thư viện cũ'); process.exit(1); }
}
fs.writeFileSync(path.join(tmp, 'node_modules', STAMP), stamp);

if (fs.existsSync(live)) fs.renameSync(live, old);
try {
  fs.renameSync(path.join(tmp, 'node_modules'), live);
} catch (e) {
  if (fs.existsSync(old)) fs.renameSync(old, live);
  throw e;
}
rm(tmp); rm(old);
console.log('Đã thay thư viện backend bản mới');
