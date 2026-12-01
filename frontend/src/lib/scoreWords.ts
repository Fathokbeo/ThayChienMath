// Đọc điểm thành chữ tiếng Việt để ghi lên bài chấm, vd 12.25 → "Mười hai phẩy hai mươi lăm điểm".
const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

function readInt(n: number): string {
  if (n < 10) return DIGITS[n];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const u = n % 10;
    const tens = t === 1 ? 'mười' : `${DIGITS[t]} mươi`;
    if (u === 0) return tens;
    const unit = u === 1 ? (t > 1 ? 'mốt' : 'một') : u === 5 ? 'lăm' : u === 4 && t > 1 ? 'tư' : DIGITS[u];
    return `${tens} ${unit}`;
  }
  if (n < 1000) {
    const h = Math.floor(n / 100);
    const r = n % 100;
    const head = `${DIGITS[h]} trăm`;
    if (r === 0) return head;
    return r < 10 ? `${head} lẻ ${DIGITS[r]}` : `${head} ${readInt(r)}`;
  }
  return String(n);
}

// Điểm làm tròn 2 chữ số thập phân, dạng chuỗi "12.25" / "8.5" / "10"
const scoreStr = (score: number) => String(Math.round(score * 100) / 100);

// Điểm viết kiểu Việt Nam: dấu phẩy thập phân, vd 12,25
export function formatScore(score: number): string {
  return scoreStr(score).replace('.', ',');
}

export function scoreToWords(score: number): string {
  if (!Number.isFinite(score) || score < 0) return '';
  const [intPart, frac = ''] = scoreStr(score).split('.');
  let s = readInt(Number(intPart));
  if (frac) {
    // ,05 → "không năm"; ,5 → "năm"; ,25 → "hai mươi lăm"
    const fracWords = frac.length === 2 && frac[0] === '0' ? `không ${DIGITS[Number(frac[1])]}` : readInt(Number(frac));
    s += ` phẩy ${fracWords}`;
  }
  s += ' điểm';
  return s.charAt(0).toUpperCase() + s.slice(1);
}
