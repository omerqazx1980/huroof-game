/* هندسة اللوحة: شبكة سداسية 5×5 (الصفوف الفردية مزاحة يميناً).
   الأخضر يصل الزاوية العليا اليسرى بالسفلى اليمنى، والبرتقالي يصل العليا اليمنى بالسفلى اليسرى. */
(function (root) {
    'use strict';

    var SIZE = 5;

    function neighbors(i) {
        var r = Math.floor(i / SIZE), c = i % SIZE;
        var deltas = r % 2
            ? [[-1, 0], [-1, 1], [0, -1], [0, 1], [1, 0], [1, 1]]
            : [[-1, -1], [-1, 0], [0, -1], [0, 1], [1, -1], [1, 0]];
        var out = [];
        deltas.forEach(function (d) {
            var nr = r + d[0], nc = c + d[1];
            if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE) out.push(nr * SIZE + nc);
        });
        return out;
    }

    var SHORES = {
        green: {
            start: function (r, c) { return (r === 0 && c <= 2) || (c === 0 && r <= 2); },
            end: function (r, c) { return (r === 4 && c >= 2) || (c === 4 && r >= 2); }
        },
        orange: {
            start: function (r, c) { return (r === 0 && c >= 2) || (c === 4 && r <= 2); },
            end: function (r, c) { return (r === 4 && c <= 2) || (c === 0 && r >= 2); }
        }
    };

    function onShore(team, side, i) {
        return SHORES[team][side](Math.floor(i / SIZE), i % SIZE);
    }

    /* أقصر خط فائز للفريق (بحث عرضي)، أو null. */
    function findPath(owners, team) {
        var prev = {}, queue = [], i;
        for (i = 0; i < SIZE * SIZE; i++) {
            if (owners[i] === team && onShore(team, 'start', i)) { prev[i] = -1; queue.push(i); }
        }
        for (var head = 0; head < queue.length; head++) {
            var cur = queue[head];
            if (onShore(team, 'end', cur)) {
                var path = [];
                for (var k = cur; k !== -1; k = prev[k]) path.push(k);
                return path.reverse();
            }
            neighbors(cur).forEach(function (n) {
                if (owners[n] === team && prev[n] === undefined) { prev[n] = cur; queue.push(n); }
            });
        }
        return null;
    }

    var api = { SIZE: SIZE, neighbors: neighbors, onShore: onShore, findPath: findPath };

    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else (root.HG = root.HG || {}).rules = api;
})(typeof window !== 'undefined' ? window : globalThis);
