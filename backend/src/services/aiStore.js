// Kho nhỏ lưu kết quả AI ĐỌC 1 LẦN DÙNG MÃI (barem có cấu trúc, đáp án trích từ file, trang đáp án cần chấm) vào DB,
// để mỗi lần server khởi động lại / cập nhật code không phải trả tiền cho AI đọc lại. Khóa phải chứa mọi thứ ảnh hưởng tới
// kết quả (file + kích thước + ngày sửa, cấu hình…) và số phiên bản (vd "rubric:v1:"): sửa câu lệnh cho AI thì tăng số này.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KEEP_DAYS = 60;
let ready = false;

function table() {
  const db = require('../db/database').getDb();
  if (!ready) {
    db.exec('CREATE TABLE IF NOT EXISTS ai_store (key TEXT PRIMARY KEY, value TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)');
    db.prepare(`DELETE FROM ai_store WHERE created_at < datetime('now','-${KEEP_DAYS} days')`).run();
    ready = true;
  }
  return db;
}

// Lỗi DB không bao giờ được làm hỏng việc chấm: đọc lỗi = chưa có, ghi lỗi = bỏ qua
function get(key) {
  try { return table().prepare('SELECT value FROM ai_store WHERE key=?').get(key)?.value; } catch { return undefined; }
}
function set(key, value) {
  try {
    table().prepare('INSERT INTO ai_store (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, created_at=CURRENT_TIMESTAMP')
      .run(key, value);
  } catch (err) { console.warn(`[ai-store] không lưu được ${key.slice(0, 20)}: ${err.message}`); }
}
function getJson(key) {
  try { return JSON.parse(get(key) ?? 'null'); } catch { return null; }
}
const setJson = (key, value) => set(key, JSON.stringify(value));

// "Vân tay" file: tên + kích thước + ngày sửa (null nếu không có file)
function fileStamp(file) {
  if (!file) return null;
  try {
    const st = fs.statSync(file);
    return `${path.basename(file)}:${st.size}:${st.mtimeMs}`;
  } catch { return `${path.basename(file)}:khong-co`; }
}
const keyOf = (prefix, ...parts) => `${prefix}:${crypto.createHash('sha1').update(JSON.stringify(parts)).digest('hex')}`;

module.exports = { get, set, getJson, setJson, fileStamp, keyOf };
