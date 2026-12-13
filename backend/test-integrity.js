// Test: nhận diện bài nộp nghi gian lận (dấu hiệu rẻ, AI tắt) — chạy khi server thử đang chạy:
//   API_BASE=http://localhost:5151/api node test-integrity.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

const BASE = process.env.API_BASE || 'http://localhost:5151/api';
let pass = 0, fail = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log(`  ✅ ${n}`); }
  else { fail++; console.log(`  ❌ ${n} → ${d}`); }
};

async function req(method, url, { token, json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  const r = await fetch(BASE + url, { method, headers, body });
  const t = await r.text();
  let data;
  try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}

const login = async (u, p, portal) => (await req('POST', '/auth/login', { json: { username: u, password: p, portal } })).data.token;

function fileForm(filePath, uploadName, mime) {
  const f = new FormData();
  f.append('files', new File([fs.readFileSync(filePath)], uploadName, { type: mime }));
  return f;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Chờ tới khi bài của studentId thoát trạng thái 'checking' (tối đa 20 giây)
async function waitChecked(hwId, studentId, teacherToken, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hw = (await req('GET', `/homework/${hwId}`, { token: teacherToken })).data;
    const row = hw.roster?.find((s) => s.student_id === studentId);
    if (row && row.integrity_status !== 'checking') return row;
    await sleep(400);
  }
  const hw = (await req('GET', `/homework/${hwId}`, { token: teacherToken })).data;
  return hw.roster?.find((s) => s.student_id === studentId) || null;
}

function hasIntegrityKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) return obj.some(hasIntegrityKey);
  return Object.entries(obj).some(([k, v]) => k.startsWith('integrity_') || hasIntegrityKey(v));
}

async function createFixtures(dir) {
  // 1. PNG 1170x2532 nền trắng, dải trên 100px có vài ô đen nhỏ (biểu tượng), giữa có vài khối chữ
  const W1 = 1170, H1 = 2532;
  const raw1 = Buffer.alloc(W1 * H1 * 3, 255);
  const fillRect = (buf, W, x0, y0, w, h, r, g, b) => {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const p = (y * W + x) * 3;
        buf[p] = r; buf[p + 1] = g; buf[p + 2] = b;
      }
    }
  };
  // Vài ô đen nhỏ trong dải thanh trạng thái (y = 20..80)
  fillRect(raw1, W1, 60, 30, 80, 28, 20, 20, 20);
  fillRect(raw1, W1, 980, 30, 45, 28, 20, 20, 20);
  fillRect(raw1, W1, 1050, 30, 60, 28, 20, 20, 20);
  // Vài khối chữ giữa trang
  for (let i = 0; i < 6; i++) fillRect(raw1, W1, 120, 450 + i * 180, 900, 45, 40, 40, 40);
  const img1 = path.join(dir, 'case1-phone-screen.png');
  await sharp(raw1, { raw: { width: W1, height: H1, channels: 3 } }).png().toFile(img1);

  // 2. PNG 1024x1024 có XMP chứa trainedAlgorithmicMedia
  const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description xmlns:iptcExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"
      iptcExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  const img2 = path.join(dir, 'case2-ai-xmp.png');
  await sharp({ create: { width: 1024, height: 1024, channels: 3, background: { r: 245, g: 245, b: 240 } } })
    .withXmp(xmp)
    .png()
    .toFile(img2);

  // 3. JPEG 3000x4000 nhiễu ngẫu nhiên kèm EXIF Make/Model (ảnh chụp giấy giả)
  const raw3 = crypto.randomBytes(3000 * 4000 * 3);
  const img3 = path.join(dir, 'case3-camera-clean.jpg');
  await sharp(raw3, { raw: { width: 3000, height: 4000, channels: 3 } })
    .withExif({ IFD0: { Make: 'Apple', Model: 'iPhone 13' } })
    .jpeg({ quality: 75 })
    .toFile(img3);

  // 4. JPEG nhiễu không EXIF (kích thước không trùng màn hình điện thoại) — gửi với tên gốc Screenshot_20261213.jpg
  const raw4 = crypto.randomBytes(800 * 600 * 3);
  const img4 = path.join(dir, 'case4-name-screenshot.jpg');
  await sharp(raw4, { raw: { width: 800, height: 600, channels: 3 } })
    .jpeg({ quality: 80 })
    .toFile(img4);

  return { img1, img2, img3, img4 };
}

(async () => {
  console.log('\n═══ TEST NHẬN DIỆN BÀI NỘP NGHI GIAN LẬN ═══\n');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'integ-test-'));
  try {
    const fx = await createFixtures(tmpDir);
    const pdfPath = path.join(__dirname, 'demo/files/bai-lop6-c.pdf');

    const tt = await login('thaychien', '123456', 'teacher');
    const admin = await login('admin', 'admin123', 'teacher');
    const classes = (await req('GET', '/teacher/classes', { token: tt })).data;
    const c6 = classes.find((c) => c.title === 'Lớp 6A');
    const cls6 = (await req('GET', `/teacher/classes/${c6.id}`, { token: tt })).data;
    const open = cls6.homework.find((h) => h.title.startsWith('Nộp thử'));
    const hw0 = (await req('GET', `/homework/${open.id}`, { token: tt })).data;
    const students = hw0.roster.filter((s) => !s.submission_id);
    ok('Có đủ học sinh chưa nộp trong Lớp 6A (≥ 6)', students.length >= 6, `chỉ có ${students.length}`);

    const [s1, s2, s3, s4, s5, s7] = students;

    // 1. Ảnh độ phân giải iPhone + thanh trạng thái → flagged screenshot
    const tok1 = await login(s1.username, '123456', 'student');
    const sub1Res = await req('POST', `/homework/${open.id}/submit`, {
      token: tok1, form: fileForm(fx.img1, 'bai-lam-1.png', 'image/png'),
    });
    ok('Ca 1: học sinh tự nộp ảnh màn hình điện thoại → 200', sub1Res.status === 200, JSON.stringify(sub1Res.data).slice(0, 120));
    const r1 = await waitChecked(open.id, s1.student_id, tt);
    ok('Ca 1: phát hiện flagged + kind=screenshot', r1?.integrity_status === 'flagged' && r1?.integrity_kind === 'screenshot',
      JSON.stringify({ st: r1?.integrity_status, kind: r1?.integrity_kind, conf: r1?.integrity_confidence, reason: r1?.integrity_reason }));

    // 2. Ảnh PNG có XMP trainedAlgorithmicMedia → flagged ai_generated, conf ≥ 0.9
    const tok2 = await login(s2.username, '123456', 'student');
    const sub2Res = await req('POST', `/homework/${open.id}/submit`, {
      token: tok2, form: fileForm(fx.img2, 'bai-lam-2.png', 'image/png'),
    });
    ok('Ca 2: nộp ảnh PNG có XMP AI → 200', sub2Res.status === 200, sub2Res.status);
    const r2 = await waitChecked(open.id, s2.student_id, tt);
    ok('Ca 2: phát hiện flagged + ai_generated + conf ≥ 0.9',
      r2?.integrity_status === 'flagged' && r2?.integrity_kind === 'ai_generated' && r2?.integrity_confidence >= 0.9,
      JSON.stringify({ st: r2?.integrity_status, kind: r2?.integrity_kind, conf: r2?.integrity_confidence }));

    // 3. Ảnh JPEG 3000x4000 nhiễu kèm EXIF Apple iPhone 13 → clean
    const tok3 = await login(s3.username, '123456', 'student');
    const sub3Res = await req('POST', `/homework/${open.id}/submit`, {
      token: tok3, form: fileForm(fx.img3, 'IMG_0001.jpg', 'image/jpeg'),
    });
    ok('Ca 3: nộp ảnh chụp máy ảnh giả (EXIF) → 200', sub3Res.status === 200, sub3Res.status);
    const r3 = await waitChecked(open.id, s3.student_id, tt);
    ok('Ca 3: ảnh có EXIF máy ảnh → clean', r3?.integrity_status === 'clean',
      JSON.stringify({ st: r3?.integrity_status, kind: r3?.integrity_kind, conf: r3?.integrity_confidence }));

    // 4. Ảnh JPEG nhiễu không EXIF, tên gốc Screenshot_20261213.jpg → flagged screenshot
    const tok4 = await login(s4.username, '123456', 'student');
    const sub4Res = await req('POST', `/homework/${open.id}/submit`, {
      token: tok4, form: fileForm(fx.img4, 'Screenshot_20261213.jpg', 'image/jpeg'),
    });
    ok('Ca 4: nộp ảnh tên gốc Screenshot_20261213.jpg → 200', sub4Res.status === 200, sub4Res.status);
    const r4 = await waitChecked(open.id, s4.student_id, tt);
    ok('Ca 4: phát hiện flagged + screenshot từ tên file gốc',
      r4?.integrity_status === 'flagged' && r4?.integrity_kind === 'screenshot',
      JSON.stringify({ st: r4?.integrity_status, kind: r4?.integrity_kind, conf: r4?.integrity_confidence }));

    // 5. Nộp chỉ PDF → integrity_status null
    const tok5 = await login(s5.username, '123456', 'student');
    const sub5Res = await req('POST', `/homework/${open.id}/submit`, {
      token: tok5, form: fileForm(pdfPath, 'bai-lam.pdf', 'application/pdf'),
    });
    ok('Ca 5: nộp chỉ PDF → 200', sub5Res.status === 200, sub5Res.status);
    const r5 = await waitChecked(open.id, s5.student_id, tt);
    ok('Ca 5: nộp chỉ PDF → integrity_status null', r5?.integrity_status === null, r5?.integrity_status);

    // 6. Học sinh không thấy bất kỳ key nào bắt đầu bằng integrity_
    const stHw1 = await req('GET', `/homework/${open.id}`, { token: tok1 });
    ok('Ca 6: response nộp bài của học sinh không lộ integrity_*', !hasIntegrityKey(sub1Res.data), JSON.stringify(sub1Res.data).slice(0, 150));
    ok('Ca 6: GET /homework/:id của học sinh không lộ integrity_*', !hasIntegrityKey(stHw1.data), JSON.stringify(stHw1.data.submission).slice(0, 150));

    // 7. Giáo viên nộp hộ ảnh nghi (ảnh #1) → integrity_status null
    const proxyRes = await req('POST', `/homework/${open.id}/students/${s7.student_id}/submit`, {
      token: tt, form: fileForm(fx.img1, 'Screenshot_proxy.png', 'image/png'),
    });
    ok('Ca 7: GV nộp hộ ảnh nghi → 200', proxyRes.status === 200, proxyRes.status);
    await sleep(2000);
    const r7 = await waitChecked(open.id, s7.student_id, tt);
    ok('Ca 7: GV nộp hộ không kiểm tra (integrity_status null)', r7?.integrity_status === null, r7?.integrity_status);

    // 8. PUT /submissions/:id/integrity: GV đánh dấu / bỏ đánh dấu + chặn sai quyền / 404
    const sub1Id = r1.submission_id;
    let rev = await req('PUT', `/submissions/${sub1Id}/integrity`, { token: tt, json: { reviewed: true } });
    let rosterNow = (await req('GET', `/homework/${open.id}`, { token: tt })).data.roster;
    let row1 = rosterNow.find((s) => s.student_id === s1.student_id);
    ok('Ca 8: GV đánh dấu reviewed=true → 200 + roster có integrity_reviewed_at',
      rev.status === 200 && !!rev.data.integrity_reviewed_at && !!row1?.integrity_reviewed_at,
      `${rev.status} ${JSON.stringify(rev.data)}`);

    rev = await req('PUT', `/submissions/${sub1Id}/integrity`, { token: tt, json: { reviewed: false } });
    rosterNow = (await req('GET', `/homework/${open.id}`, { token: tt })).data.roster;
    row1 = rosterNow.find((s) => s.student_id === s1.student_id);
    ok('Ca 8: GV bỏ đánh dấu reviewed=false → integrity_reviewed_at null',
      rev.status === 200 && rev.data.integrity_reviewed_at === null && row1?.integrity_reviewed_at === null,
      `${rev.status} ${JSON.stringify(rev.data)}`);

    const stRev = await req('PUT', `/submissions/${sub1Id}/integrity`, { token: tok1, json: { reviewed: true } });
    ok('Ca 8: học sinh gọi PUT integrity → 403', stRev.status === 403, stRev.status);

    const otherUname = `gvinteg${Date.now() % 100000}`;
    await req('POST', '/admin/users', { token: admin, json: { username: otherUname, password: '123456', full_name: 'GV khác', role: 'teacher' } });
    const otherTok = await login(otherUname, '123456', 'teacher');
    const otherRev = await req('PUT', `/submissions/${sub1Id}/integrity`, { token: otherTok, json: { reviewed: true } });
    ok('Ca 8: GV khác lớp gọi PUT integrity → 403', otherRev.status === 403, otherRev.status);

    const notFoundRev = await req('PUT', '/submissions/999999/integrity', { token: tt, json: { reviewed: true } });
    ok('Ca 8: id không tồn tại → 404', notFoundRev.status === 404, notFoundRev.status);

    // 9. Nộp lại bài đã flagged (và đã đánh dấu reviewed) bằng ảnh sạch → clean, integrity_reviewed_at null
    await req('PUT', `/submissions/${sub1Id}/integrity`, { token: tt, json: { reviewed: true } });
    const resub = await req('POST', `/homework/${open.id}/submit`, {
      token: tok1, form: fileForm(fx.img3, 'IMG_clean_resub.jpg', 'image/jpeg'),
    });
    ok('Ca 9: học sinh nộp lại bài đã flagged bằng ảnh sạch → 200', resub.status === 200, resub.status);
    const r9 = await waitChecked(open.id, s1.student_id, tt);
    ok('Ca 9: sau nộp lại → clean và integrity_reviewed_at null',
      r9?.integrity_status === 'clean' && r9?.integrity_reviewed_at === null && r9?.integrity_kind === null,
      JSON.stringify({ st: r9?.integrity_status, rev: r9?.integrity_reviewed_at, kind: r9?.integrity_kind }));

    console.log(`\n═══ ${pass + fail} test | ✅ ${pass} PASS | ❌ ${fail} FAIL ═══\n`);
    process.exit(fail ? 1 : 0);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
})().catch((e) => { console.error(e); process.exit(1); });
