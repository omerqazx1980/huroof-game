/* أدوات مشتركة — تعمل في المتصفح (window.HG.util) وفي Node (require). */
(function (root) {
    'use strict';

    var LETTERS = ['أ', 'ب', 'ت', 'ث', 'ج', 'ح', 'خ', 'د', 'ذ', 'ر', 'ز', 'س', 'ش', 'ص', 'ض',
        'ط', 'ظ', 'ع', 'غ', 'ف', 'ق', 'ك', 'ل', 'م', 'ن', 'هـ', 'و', 'ي'];

    var MARKS = /[\u064B-\u065F\u0670\u0640\u06D6-\u06ED]/g;

    function stripMarks(s) {
        return String(s == null ? '' : s).replace(MARKS, '');
    }

    /* الحرف الذي «تبدأ به» الإجابة: بلا تشكيل وبلا «ال» التعريف، مع توحيد صور الألف.
       «ال» تُحذف فقط إن كانت بألف مجردة، فتبقى «ألف» و«ألمانيا» تحت حرف الألف. */
    function letterOf(text) {
        var s = stripMarks(text).replace(/^[^\u0621-\u064A0-9A-Za-z]+/, '');
        if (s.length > 3 && s.indexOf('ال') === 0 && !/^الله(?![\u0621-\u064A])/.test(s)) s = s.slice(2);
        var c = s.charAt(0);
        if (c && 'ءأإآٱا'.indexOf(c) >= 0) return 'أ';
        if (c === 'ى') return 'ي';
        return c;
    }

    function shuffle(list, rnd) {
        var a = list.slice();
        var random = rnd || Math.random;
        for (var i = a.length - 1; i > 0; i--) {
            var j = Math.floor(random() * (i + 1));
            var t = a[i]; a[i] = a[j]; a[j] = t;
        }
        return a;
    }

    function randomInts(n) {
        var out = new Array(n);
        var c = root.crypto || (typeof require === 'function' ? require('crypto').webcrypto : null);
        var buf = new Uint32Array(n);
        c.getRandomValues(buf);
        for (var i = 0; i < n; i++) out[i] = buf[i];
        return out;
    }

    function randomId(bytes) {
        return randomInts(bytes || 16).map(function (x) {
            return ('0' + (x & 255).toString(16)).slice(-2);
        }).join('');
    }

    var ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

    function roomCode() {
        return randomInts(4).map(function (x) { return ROOM_ALPHABET.charAt(x % ROOM_ALPHABET.length); }).join('');
    }

    function cleanRoomCode(s) {
        return String(s || '').toUpperCase().replace(/^HUROOF2?-/, '').replace(/[^A-Z]/g, '').slice(0, 4);
    }

    /* اسم اللاعب: بلا محارف تحكم أو تجاوزات اتجاه، وبحد 20 محرفاً. */
    function cleanName(s) {
        return String(s == null ? '' : s)
            .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 20);
    }

    /* FNV-1a — معرّف ثابت قصير للأسئلة (ليس للأمان). */
    function hash32(str) {
        var h = 0x811c9dc5;
        for (var i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 0x01000193);
        }
        return (h >>> 0).toString(36);
    }

    /* SHA-256 متزامنة (crypto.subtle غير متاحة على http). */
    var K = [];
    (function () {
        var n = 2;
        while (K.length < 64) {
            var prime = true;
            for (var d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
            if (prime) K.push((Math.pow(n, 1 / 3) * 4294967296) | 0);
            n++;
        }
    })();

    function sha256(str) {
        var bytes = unescape(encodeURIComponent(String(str)));
        var len = bytes.length;
        var blocks = ((len + 8) >> 6) + 1;
        var words = new Array(blocks * 16);
        var i, j;
        for (i = 0; i < words.length; i++) words[i] = 0;
        for (i = 0; i < len; i++) words[i >> 2] |= bytes.charCodeAt(i) << (24 - (i % 4) * 8);
        words[len >> 2] |= 0x80 << (24 - (len % 4) * 8);
        words[words.length - 1] = len * 8;
        var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
        var W = new Array(64);
        function rot(x, n) { return (x >>> n) | (x << (32 - n)); }
        for (var b = 0; b < words.length; b += 16) {
            var a = H[0], bb = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
            for (j = 0; j < 64; j++) {
                if (j < 16) W[j] = words[b + j] | 0;
                else {
                    var x = W[j - 15], y = W[j - 2];
                    W[j] = (W[j - 16] + (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) + W[j - 7] + (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10))) | 0;
                }
                var t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[j] + W[j]) | 0;
                var t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
                h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
            }
            H = [(H[0] + a) | 0, (H[1] + bb) | 0, (H[2] + c) | 0, (H[3] + d) | 0,
                (H[4] + e) | 0, (H[5] + f) | 0, (H[6] + g) | 0, (H[7] + h) | 0];
        }
        return H.map(function (v) { return ('00000000' + (v >>> 0).toString(16)).slice(-8); }).join('');
    }

    var api = {
        LETTERS: LETTERS,
        stripMarks: stripMarks,
        letterOf: letterOf,
        shuffle: shuffle,
        randomId: randomId,
        roomCode: roomCode,
        cleanRoomCode: cleanRoomCode,
        cleanName: cleanName,
        hash32: hash32,
        sha256: sha256
    };

    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else (root.HG = root.HG || {}).util = api;
})(typeof window !== 'undefined' ? window : globalThis);
