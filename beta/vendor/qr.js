/* QR encoder carried over unchanged from the original index.html. */
/* Compact QR encoder (byte mode, EC level L, versions 1-6, mask auto-pick).
   No dependencies. Returns { version, size, modules } where modules[y][x] is 0/1.
   Written for the huroof-game; verified against segno matrices. */
function makeQRMatrix(text) {
    const bytes = [];
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c < 128) bytes.push(c);
        else if (c < 2048) { bytes.push(0xC0 | (c >> 6), 0x80 | (c & 63)); }
        else if (c < 65536) { bytes.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
        else { bytes.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
    }
    // version tables (EC level L)
    const DATA_CW = [19, 34, 55, 80, 108, 136];
    const EC_CW = [7, 10, 15, 20, 26, 18];
    const BLOCKS = [1, 1, 1, 1, 1, 2];
    const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]];
    let version = -1;
    for (let v = 0; v < 6; v++) {
        const bits = 4 + 8 + bytes.length * 8;
        if (Math.ceil(bits / 8) <= DATA_CW[v]) { version = v + 1; break; }
    }
    if (version < 0) throw new Error('النص طويل جداً لرمز QR');
    const vi = version - 1;
    const dataCw = DATA_CW[vi], ecCw = EC_CW[vi], nBlocks = BLOCKS[vi];

    // --- Galois field GF(256) ---
    const EXP = new Array(512), LOG = new Array(256);
    let x = 1;
    for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
    function gfMul(a, b) { return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]]; }
    function rsDivisor(degree) {
        let poly = [1];
        for (let i = 0; i < degree; i++) {
            const next = new Array(poly.length + 1).fill(0);
            for (let j = 0; j < poly.length; j++) {
                next[j] ^= gfMul(poly[j], EXP[i]);
                next[j + 1] ^= poly[j];
            }
            poly = next;
        }
        return poly;
    }
    function rsRemainder(data, divisor) {
        // divisor is low->high (divisor[i] = coeff of x^i), length degree+1,
        // leading 1 last. Register method: factor from the top coefficient,
        // shift up one degree, XOR factor * (divisor without its leading term).
        // Returns EC codewords in transmission order (highest degree first).
        const deg = divisor.length - 1;
        const res = new Array(deg).fill(0); // low->high
        for (const b of data) {
            const factor = b ^ res[deg - 1];
            for (let i = deg - 1; i > 0; i--) res[i] = res[i - 1];
            res[0] = 0;
            for (let i = 0; i < deg; i++) res[i] ^= gfMul(divisor[i], factor);
        }
        return res.slice().reverse();
    }

    // --- data codewords ---
    const bits = [];
    function putBits(val, len) { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); }
    putBits(0x4, 4); // byte mode
    putBits(bytes.length, 8);
    for (const b of bytes) putBits(b, 8);
    const cap = dataCw * 8;
    putBits(0, Math.min(4, cap - bits.length)); // terminator
    while (bits.length % 8 !== 0) bits.push(0);
    const dataBytes = [];
    for (let i = 0; i < bits.length; i += 8) {
        let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
        dataBytes.push(v);
    }
    const pads = [0xEC, 0x11];
    const startLen = dataBytes.length;
    for (let i = startLen; i < dataCw; i++) dataBytes.push(pads[(i - startLen) % 2]);

    // --- split into blocks, EC, interleave ---
    const perBlock = Math.floor(dataCw / nBlocks);
    const extra = dataCw % nBlocks; // first `extra` blocks get +1 (only v6: 68/68, extra 0)
    const blocks = [];
    let off = 0;
    for (let b = 0; b < nBlocks; b++) {
        const len = perBlock + (b < extra ? 1 : 0);
        const d = dataBytes.slice(off, off + len); off += len;
        const div = rsDivisor(ecCw);
        const ec = rsRemainder(d, div).slice(-ecCw);
        blocks.push({ data: d, ec });
    }
    const allCw = [];
    const maxDataLen = Math.max(...blocks.map(b => b.data.length));
    for (let i = 0; i < maxDataLen; i++) for (const bl of blocks) if (i < bl.data.length) allCw.push(bl.data[i]);
    for (let i = 0; i < ecCw; i++) for (const bl of blocks) allCw.push(bl.ec[i]);
    const allBits = [];
    for (const cw of allCw) for (let i = 7; i >= 0; i--) allBits.push((cw >> i) & 1);

    // --- matrix ---
    const size = 21 + (version - 1) * 4;
    const mod = [], fn = [];
    for (let y = 0; y < size; y++) { mod.push(new Array(size).fill(0)); fn.push(new Array(size).fill(false)); }
    function setFn(y, x, v) { mod[y][x] = v; fn[y][x] = true; }
    function finder(cy, cx) {
        for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) {
            const y = cy + dy, x = cx + dx;
            if (y < 0 || y >= size || x < 0 || x >= size) continue;
            const inPat = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
            const dark = inPat && (dy === 0 || dy === 6 || dx === 0 || dx === 6 || (dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4));
            setFn(y, x, dark ? 1 : 0);
        }
    }
    finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
    for (let i = 8; i < size - 8; i++) { setFn(6, i, i % 2 === 0 ? 1 : 0); setFn(i, 6, i % 2 === 0 ? 1 : 0); }
    for (const cy of ALIGN[vi]) for (const cx of ALIGN[vi]) {
        const nearFinder = (cy <= 8 && cx <= 8) || (cy <= 8 && cx >= size - 9) || (cy >= size - 9 && cx <= 8);
        if (nearFinder) continue;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
            setFn(cy + dy, cx + dx, (Math.abs(dy) === 2 || Math.abs(dx) === 2 || (dy === 0 && dx === 0)) ? 1 : 0);
    }
    setFn(4 * version + 9, 8, 1); // dark module
    // reserve format info areas
    for (let i = 0; i < 9; i++) { if (i !== 6) { fn[8][i] = true; fn[i][8] = true; } }
    for (let i = 0; i < 8; i++) { fn[8][size - 1 - i] = true; fn[size - 1 - i][8] = true; }
    fn[8][size - 8] = true;

    // --- data placement (zigzag) ---
    let bitIdx = 0, upward = true;
    for (let col = size - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        for (let r = 0; r < size; r++) {
            const y = upward ? size - 1 - r : r;
            for (let c = 0; c < 2; c++) {
                const x = col - c;
                if (fn[y][x]) continue;
                mod[y][x] = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
            }
        }
        upward = !upward;
    }

    // --- format info ---
    function formatBits(mask) {
        const ecBits = 0x01; // L
        let data = (ecBits << 3) | mask;
        let rem = data;
        for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9 & 1) ? 0x537 : 0);
        return ((data << 10) | rem) ^ 0x5412;
    }
    function applyFormat(mask) {
        const f = formatBits(mask);
        const bit = i => (f >> i) & 1;
        for (let i = 0; i <= 5; i++) setFn(8, i, bit(14 - i));
        setFn(8, 7, bit(8)); setFn(8, 8, bit(7)); setFn(7, 8, bit(6));
        for (let i = 0; i <= 5; i++) setFn(i, 8, bit(i));
        for (let i = 0; i < 8; i++) setFn(8, size - 1 - i, bit(i));
        for (let i = 8; i < 15; i++) setFn(size - 15 + i, 8, bit(i));
    }

    // --- masks ---
    function maskBit(mask, y, x) {
        switch (mask) {
            case 0: return (y + x) % 2 === 0;
            case 1: return y % 2 === 0;
            case 2: return x % 3 === 0;
            case 3: return (y + x) % 3 === 0;
            case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
            case 5: return (y * x) % 2 + (y * x) % 3 === 0;
            case 6: return ((y * x) % 2 + (y * x) % 3) % 2 === 0;
            default: return ((y + x) % 2 + (y * x) % 3) % 2 === 0;
        }
    }
    function penalty(m) {
        let score = 0;
        for (let y = 0; y < size; y++) {
            let run = 1, prev = m[y][0];
            for (let x = 1; x < size; x++) {
                if (m[y][x] === prev) run++;
                else { if (run >= 5) score += 3 + (run - 5); run = 1; prev = m[y][x]; }
            }
            if (run >= 5) score += 3 + (run - 5);
        }
        for (let x = 0; x < size; x++) {
            let run = 1, prev = m[0][x];
            for (let y = 1; y < size; y++) {
                if (m[y][x] === prev) run++;
                else { if (run >= 5) score += 3 + (run - 5); run = 1; prev = m[y][x]; }
            }
            if (run >= 5) score += 3 + (run - 5);
        }
        for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++)
            if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3;
        const pat = [1, 0, 1, 1, 1, 0, 1];
        function hasPat(arr, i) {
            for (let k = 0; k < 7; k++) if (arr[i + k] !== pat[k]) return false;
            const before = i >= 4 && arr.slice(i - 4, i).every(v => v === 0);
            const after = i + 11 <= arr.length && arr.slice(i + 7, i + 11).every(v => v === 0);
            return before || after;
        }
        for (let y = 0; y < size; y++) for (let x = 0; x <= size - 7; x++) if (hasPat(m[y], x)) score += 40;
        for (let x = 0; x < size; x++) { const col = []; for (let y = 0; y < size; y++) col.push(m[y][x]); for (let y = 0; y <= size - 7; y++) if (hasPat(col, y)) score += 40; }
        let dark = 0;
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) dark += m[y][x];
        const percent = dark * 100 / (size * size);
        score += Math.floor(Math.abs(percent - 50) / 5) * 10;
        return score;
    }
    let bestMask = 0, bestScore = Infinity, bestMod = null;
    for (let mask = 0; mask < 8; mask++) {
        const trial = mod.map(row => row.slice());
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
            if (!fn[y][x] && maskBit(mask, y, x)) trial[y][x] ^= 1;
        const s = penalty(trial);
        if (s < bestScore) { bestScore = s; bestMask = mask; bestMod = trial; }
    }
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) mod[y][x] = bestMod[y][x];
    applyFormat(bestMask);
    return { version, size, mask: bestMask, modules: mod };
}

function drawQR(canvas, text) {
    const qr = makeQRMatrix(text);
    const quiet = 4, n = qr.size + quiet * 2;
    const scale = Math.max(2, Math.floor(canvas.width / n));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    const off = Math.max(0, Math.floor((canvas.width - n * scale) / 2));
    for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++)
        if (qr.modules[y][x]) ctx.fillRect(off + (x + quiet) * scale, off + (y + quiet) * scale, scale, scale);
    return qr;
}
if (typeof module !== 'undefined' && module.exports) module.exports = { makeQRMatrix: makeQRMatrix, drawQR: drawQR };
