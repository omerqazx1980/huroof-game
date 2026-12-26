/* رسم الواجهة: تحديثات موضعية فقط (لا إعادة بناء كل ثانية) حتى لا تضيع اللمسات. */
(function (root) {
    'use strict';

    var HG = root.HG;
    var R = HG.rules;
    var doc = root.document;

    var TEAM = { green: { name: 'الأخضر', mark: '●' }, orange: { name: 'البرتقالي', mark: '▲' } };
    var STAGE = { medium: 'متوسط', hard: 'صعب', expert: 'خبراء' };
    var TYPE = {
        quiz: 'سؤال معرفة', synonyms: 'مرادف وضد', proverb: 'أمثال', whoami: 'من أنا؟', riddle: 'لغز',
        letter_quiz: 'ثقافة عامة', word: 'تحدّي كلمة', open: 'سؤال شفهي'
    };

    function $(id) { return doc.getElementById(id); }
    function team(t) { return TEAM[t].mark + ' ' + TEAM[t].name; }

    function text(el, value) {
        if (el.textContent !== value) el.textContent = value;
    }
    function show(el, visible) {
        if (el.hidden === !!visible) el.hidden = !visible;
    }
    function enable(el, enabled) {
        if (el.disabled === !!enabled) el.disabled = !enabled;
    }
    function el(tag, cls, content) {
        var node = doc.createElement(tag);
        if (cls) node.className = cls;
        if (content !== undefined) node.textContent = content;
        return node;
    }
    /* يعيد بناء قائمة فقط حين تتغير بياناتها. */
    function rebuild(container, key, build) {
        if (container.getAttribute('data-key') === key) return;
        container.setAttribute('data-key', key);
        container.textContent = '';
        build(container);
    }

    function playerById(view, id) {
        return view.players.filter(function (p) { return p.id === id; })[0] || null;
    }

    var current = 'home';
    var lastQuestion = 0;
    function screen(name) {
        ['home', 'lobby', 'game'].forEach(function (s) { show($('screen-' + s), s === name); });
        doc.body.classList.toggle('in-game', name === 'game');
        if (current !== name) {
            current = name;
            root.scrollTo(0, 0);
        }
    }

    /* ---------- اللوحة ---------- */

    var SVG = 'http://www.w3.org/2000/svg';
    var W = 100, H = 115.47, ROW = 86.6;
    var cells = [];

    function svg(tag, attrs) {
        var node = doc.createElementNS(SVG, tag);
        Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
        return node;
    }

    function corners(cx, cy) {
        var h = H / 2, w = W / 2;
        return [[cx, cy - h], [cx + w, cy - h / 2], [cx + w, cy + h / 2], [cx, cy + h], [cx - w, cy + h / 2], [cx - w, cy - h / 2]];
    }

    function line(a, b) { return 'M' + a[0].toFixed(1) + ' ' + a[1].toFixed(1) + 'L' + b[0].toFixed(1) + ' ' + b[1].toFixed(1); }
    function mid(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }

    /* شواطئ الفريقين: حواف الخلايا الخارجية، ملوّنة حسب ربعها. */
    function shores(r, c, p) {
        var out = { green: '', orange: '' };
        var odd = r % 2 === 1;
        /* [رقم الحافة، الجار (صف، عمود)] بترتيب: NE, E, SE, SW, W, NW */
        var dirs = [[-1, odd ? 1 : 0], [0, 1], [1, odd ? 1 : 0], [1, odd ? 0 : -1], [0, -1], [-1, odd ? 0 : -1]];
        var names = ['NE', 'E', 'SE', 'SW', 'W', 'NW'];
        dirs.forEach(function (d, i) {
            var nr = r + d[0], nc = c + d[1];
            if (nr >= 0 && nr < R.SIZE && nc >= 0 && nc < R.SIZE) return;
            var a = p[i], b = p[(i + 1) % 6], n = names[i];
            var color;
            if (r === 0 && (n === 'NE' || n === 'NW')) color = c < 2 || (c === 2 && n === 'NW') ? 'green' : 'orange';
            else if (r === 4 && (n === 'SE' || n === 'SW')) color = c > 2 || (c === 2 && n === 'SE') ? 'green' : 'orange';
            else {
                var left = n === 'W' || n === 'NW' || n === 'SW';
                var upper = r < 2 || (r === 2 && (n === 'NW' || n === 'NE'));
                var lower = r > 2 || (r === 2 && (n === 'SW' || n === 'SE'));
                if (!upper && !lower) {
                    var m = mid(a, b);
                    var top = left ? b : a, bottom = left ? a : b;
                    out[left ? 'green' : 'orange'] += line(top, m);
                    out[left ? 'orange' : 'green'] += line(m, bottom);
                    return;
                }
                color = (left === upper) ? 'green' : 'orange';
            }
            out[color] += line(a, b);
        });
        return out;
    }

    function buildBoard() {
        var box = $('board');
        var root_ = svg('svg', { viewBox: '-14 -14 578 490', role: 'group', 'aria-label': 'لوحة الحروف' });
        var paths = { green: '', orange: '' };
        var group = svg('g');
        cells = [];
        for (var i = 0; i < R.SIZE * R.SIZE; i++) {
            var r = Math.floor(i / R.SIZE), c = i % R.SIZE;
            var cx = c * W + W / 2 + (r % 2 ? W / 2 : 0);
            var cy = r * ROW + H / 2;
            var p = corners(cx, cy);
            var g = svg('g', { 'class': 'cell', 'data-action': 'cell', 'data-cell': i, role: 'button' });
            g.appendChild(svg('polygon', { points: p.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' ') }));
            var letter = svg('text', { x: cx, y: cy + 14 });
            var mark = svg('text', { x: cx, y: cy + 42, 'class': 'mark' });
            g.appendChild(letter);
            g.appendChild(mark);
            group.appendChild(g);
            cells.push({ g: g, letter: letter, mark: mark });
            var s = shores(r, c, p);
            paths.green += s.green;
            paths.orange += s.orange;
        }
        root_.appendChild(group);
        root_.appendChild(svg('path', { 'class': 'shore green', d: paths.green }));
        root_.appendChild(svg('path', { 'class': 'shore orange', d: paths.orange }));
        box.textContent = '';
        box.appendChild(root_);
    }

    function canPick(view, ctx, i) {
        if (ctx.role === 'tv' || !ctx.online) return false;
        if (ctx.role === 'host' && ctx.editCells) return true;
        if (view.phase !== 'playing' || view.paused || view.grid[i].owner) return false;
        var q = view.q;
        if (ctx.role === 'host') return !q || (q.buzzer === 'locked' && q.cell !== i);
        var me = playerById(view, ctx.me);
        return !!me && !q && me.team === view.turn;
    }

    function renderBoard(view, ctx) {
        if (!cells.length) buildBoard();
        view.grid.forEach(function (cell, i) {
            var node = cells[i];
            var cls = 'cell';
            if (cell.owner) cls += ' ' + cell.owner;
            if (view.q && view.q.cell === i) cls += ' active';
            if (view.path.indexOf(i) !== -1) cls += ' path';
            var pickable = canPick(view, ctx, i);
            if (pickable) cls += ' pickable';
            if (node.g.getAttribute('class') !== cls) node.g.setAttribute('class', cls);
            text(node.letter, cell.letter);
            text(node.mark, cell.owner ? TEAM[cell.owner].mark : '');
            node.g.setAttribute('tabindex', pickable ? '0' : '-1');
            node.g.setAttribute('aria-disabled', pickable ? 'false' : 'true');
            node.g.setAttribute('aria-label', 'حرف ' + cell.letter + (cell.owner ? '، للفريق ' + TEAM[cell.owner].name : ''));
        });
    }

    /* ---------- غرفة الانتظار ---------- */

    function playerItem(p, ctx, withState) {
        var li = el('li');
        li.appendChild(el('span', 'dot ' + p.team, TEAM[p.team].mark));
        li.appendChild(el('span', 'name', p.name + (p.isHost ? ' (المقدم)' : '') + (p.id === ctx.me ? ' — أنت' : '')));
        var state = !p.connected ? '⚠️ انقطع' : withState ? (p.ready ? '✅ جاهز' : '⏳ ينتظر') : TEAM[p.team].name;
        li.appendChild(el('span', 'state', state));
        if (ctx.role === 'host' && !p.isHost) {
            var b = el('button', 'btn btn-gray', 'إزالة');
            b.type = 'button';
            b.setAttribute('data-action', 'kick');
            b.setAttribute('data-pid', p.id);
            b.setAttribute('aria-label', 'إزالة ' + p.name);
            li.appendChild(b);
        }
        return li;
    }

    function playersKey(view, ctx) {
        return ctx.role + ctx.me + JSON.stringify(view.players.map(function (p) {
            return [p.id, p.name, p.team, p.ready, p.connected];
        }));
    }

    function summary(s) {
        return [
            'المستوى: ' + STAGE[s.level],
            s.mode === '2v2' ? '2 ضد 2' : '1 ضد 1',
            s.progression === 'single' ? 'جولة واحدة' : 'مراحل متدرجة',
            s.timer ? 'الدور ' + s.timer + ' ثانية' : 'بلا مؤقّت',
            s.answerMode === 'choices' ? 'إجابة بالاختيارات' : 'إجابة شفهية'
        ].join(' • ');
    }

    function renderLobby(view, ctx) {
        screen('lobby');
        text($('lobby-code'), view.room);
        text($('lobby-summary'), summary(view.settings));
        rebuild($('lobby-players'), playersKey(view, ctx), function (box) {
            view.players.forEach(function (p) { box.appendChild(playerItem(p, ctx, true)); });
            if (!view.players.length) box.appendChild(el('li', '', 'لم ينضم أحد بعد…'));
        });
        var me = playerById(view, ctx.me);
        var need = view.settings.mode === '2v2' ? 4 : 2;
        var hint;
        if (ctx.role !== 'host') hint = 'بانتظار المقدم لبدء المسابقة…';
        else if (view.players.length < need) hint = 'يلزم ' + need + ' لاعبين على الأقل (الحالي: ' + view.players.length + ')';
        else if (!['green', 'orange'].every(function (t) { return view.players.some(function (p) { return p.team === t; }); })) hint = 'يلزم لاعب في كل فريق';
        else if (!view.players.every(function (p) { return p.ready; })) hint = 'بانتظار جاهزية الجميع…';
        else hint = 'الجميع جاهز!';
        text($('lobby-hint'), hint);
        show($('ready-btn'), !!me && !me.isHost);
        if (me) text($('ready-btn'), me.ready ? 'إلغاء الجاهزية' : '✅ أنا جاهز');
        show($('switch-btn'), !!me);
        show($('start-btn'), ctx.role === 'host');
        show($('force-btn'), ctx.role === 'host');
        enable($('start-btn'), hint === 'الجميع جاهز!');
    }

    /* ---------- السؤال ---------- */

    function questionStatus(view, ctx) {
        var q = view.q;
        if (view.settings.mode === 'solo') return q.tries ? 'بقيت محاولة واحدة' : '';
        if (q.buzzer === 'locked') return '🔒 الجرس مقفل — استمعوا للسؤال';
        if (q.buzzer === 'claimed') return '🔔 ' + q.holder.name + (q.expired ? ' — انتهى الوقت!' : ' يجيب…');
        var only = q.out.green ? 'orange' : q.out.orange ? 'green' : '';
        return only ? '🔔 الفرصة الآن للفريق ' + TEAM[only].name : '🔔 الجرس مفتوح!';
    }

    function renderOptions(view, ctx) {
        var q = view.q;
        var options = q && q.options && (ctx.role !== 'host' || q.optionsShown || (q.holder && q.holder.pid === ctx.me)) ? q.options : null;
        var mine = !!(q && q.holder && ctx.me && q.holder.pid === ctx.me && ctx.online && !view.paused);
        var key = options ? q.seq + '|' + mine + '|' + q.wrong.join(',') : '';
        rebuild($('q-options'), key, function (box) {
            (options || []).forEach(function (opt, i) {
                var b = el('button', 'option' + (mine ? ' tap' : '') + (q.wrong.indexOf(i) !== -1 ? ' wrong' : ''), opt);
                b.type = 'button';
                b.setAttribute('data-action', 'answer');
                b.setAttribute('data-choice', i);
                b.disabled = !mine || q.wrong.indexOf(i) !== -1;
                box.appendChild(b);
            });
        });
    }

    function renderQuestion(view, ctx) {
        var q = view.q, rv = view.reveal;
        var me = playerById(view, ctx.me);
        if (q) {
            text($('q-letter'), q.letter);
            text($('q-meta'), TYPE[q.type] + ' · ' + STAGE[view.stage]);
            text($('q-text'), q.text);
            text($('q-status'), questionStatus(view, ctx));
        } else if (rv && view.phase !== 'lobby') {
            text($('q-letter'), rv.letter);
            text($('q-meta'), rv.result ? 'أجاب الفريق ' + TEAM[rv.result].name : 'انتهى السؤال');
            text($('q-text'), rv.text);
            text($('q-status'), (rv.generic ? 'مثال للإجابة: ' : 'الإجابة: ') + rv.answer);
        } else {
            text($('q-letter'), '');
            text($('q-meta'), STAGE[view.stage]);
            var prompt;
            if (ctx.role === 'host') prompt = 'اختر حرفاً من اللوحة لطرح السؤال';
            else if (me && me.team === view.turn) prompt = 'دور فريقك: اختر حرفاً من اللوحة';
            else prompt = 'بانتظار اختيار الحرف…';
            text($('q-text'), prompt);
            text($('q-status'), '');
        }
        renderOptions(view, ctx);
        show($('speak-btn'), !!q && ctx.role !== 'tv' && HG.audio.canSpeak());
    }

    function renderBuzzer(view, ctx) {
        var q = view.q, me = playerById(view, ctx.me), b = $('buzzer');
        var visible = !!me && ctx.role !== 'tv' && view.settings.mode !== 'solo' && view.phase === 'playing';
        show($('buzz-dock'), visible);
        if (!visible) return;
        var label, can = false, mine = false;
        if (!ctx.online) label = '📡 لا يوجد اتصال';
        else if (view.paused) label = '⏸️ اللعبة متوقفة';
        else if (!q) label = '🔔 الجرس';
        else if (q.holder && q.holder.pid === me.id) { mine = true; label = q.options && (q.optionsShown || view.settings.answerMode === 'choices') ? '👆 اختر الإجابة' : '🎤 دورك — أجب!'; }
        else if (q.holder) label = 'سبقكم: ' + q.holder.name;
        else if (q.out[me.team]) label = 'انتهت محاولة فريقك';
        else if (q.buzzer === 'locked') label = '🔒 انتظر فتح الجرس';
        else { label = '🔔 اضغط الآن!'; can = true; }
        text(b, label);
        enable(b, can);
        b.classList.toggle('mine', mine);
    }

    function renderPlayerTools(view, ctx) {
        var me = playerById(view, ctx.me);
        show($('player-tools'), !!me && ctx.role !== 'tv');
        if (!me) return;
        var solo = view.settings.mode === 'solo';
        text($('me-label'), me.name + ' · ' + team(me.team));
        var hint = ctx.hint && view.q && ctx.hint.seq === view.q.seq ? '💡 ' + ctx.hint.text : '';
        text($('hint-text'), hint);
        show($('hint-text'), !!hint);
        text($('hint-btn'), '💡 تلميح (' + me.hints + ')');
        enable($('hint-btn'), ctx.online && !!view.q && me.hints > 0 && !hint);
        var q = view.q;
        show($('pass-btn'), ctx.role === 'player');
        enable($('pass-btn'), ctx.online && !view.paused && view.phase === 'playing' && me.team === view.turn && !(q && q.holder && q.holder.pid !== me.id));
        show($('team-btn'), !solo);
        show($('reactions'), !solo);
    }

    /* هل تظهر الإجابة للمقدم الآن؟ المقدم اللاعب لا يراها إلا حين يحكم على غيره أو يطلبها. */
    function answerVisible(view, ctx) {
        var q = view.q;
        if (!view.settings.hostPlay || ctx.peeked === q.seq) return true;
        var me = playerById(view, ctx.me);
        if (!q.holder || !me || q.holder.pid === me.id) return false;
        return q.holder.pid !== null || q.holder.team !== me.team;
    }

    function renderHostTools(view, ctx) {
        var isHost = ctx.role === 'host';
        show($('host-tools'), isHost);
        if (!isHost) return;
        var q = view.q, solo = view.settings.mode === 'solo';
        var playing = view.phase === 'playing' && !view.paused;
        text($('host-title'), solo ? 'التحكم' : 'لوحة المقدم');

        var visible = !!q && answerVisible(view, ctx);
        show($('answer-box'), !!q);
        if (q) {
            var answer = visible ? (q.generic ? 'مثال للإجابة: ' + q.answer + ' (أي كلمة صحيحة مقبولة)' : 'الإجابة: ' + q.answer) : 'الإجابة مخفية';
            text($('answer-text'), answer);
            show($('peek-btn'), !visible);
        }
        show($('judge-row'), !!q && !!q.holder && visible);
        show($('open-btn'), !!q && !solo && q.buzzer === 'locked');
        enable($('open-btn'), playing);
        show($('give-row'), !!q && !solo && q.buzzer !== 'claimed');
        if (q) {
            enable($('give-green'), playing && !q.out.green);
            enable($('give-orange'), playing && !q.out.orange);
        }
        show($('q-tools'), !!q);
        show($('reveal-btn'), !!q && !solo && q.hasOptions && !q.optionsShown);
        show($('reset-buzz-btn'), !solo);
        enable($('host-pass'), playing);
        enable($('undo-btn'), view.canUndo);
        show($('award-row'), !!q);
        show($('multi-settings'), !solo);
        show($('to-lobby-btn'), !solo);
        ['level', 'answerMode', 'answerLock'].forEach(function (key) {
            var node = doc.querySelector('[data-setting="' + key + '"]');
            var value = key === 'level' ? view.stage : view.settings[key];
            if (node.value !== value && doc.activeElement !== node) node.value = value;
        });
        enable(doc.querySelector('[data-setting="level"]'), view.phase === 'playing');
        $('allow-join').checked = !view.locked;
        rebuild($('host-players'), playersKey(view, ctx), function (box) {
            view.players.forEach(function (p) { if (!p.isHost) box.appendChild(playerItem(p, ctx, false)); });
        });
        text($('watchers'), ctx.watchers ? '📺 شاشات متصلة: ' + ctx.watchers : '');
    }

    /* ---------- شاشة اللعب ---------- */

    function renderGame(view, ctx) {
        screen('game');
        var solo = view.settings.mode === 'solo';

        show($('pause-banner'), !!view.paused);
        if (view.paused) text($('pause-text'), '⏸️ توقفت اللعبة — ننتظر: ' + view.paused.names.join('، '));
        show($('resume-anyway'), ctx.role === 'host');

        show($('stage-banner'), view.phase === 'stageEnd');
        if (view.phase === 'stageEnd') {
            text($('stage-text'), '🎉 الفريق ' + TEAM[view.stageWinner].name + ' أكمل خطاً في مرحلة ' + STAGE[view.stage] + '!');
        }
        show($('next-stage'), ctx.role === 'host');

        ['green', 'orange'].forEach(function (t) {
            var node = $('score-' + t);
            text(node.querySelector('b'), String(view.scores[t]));
            node.classList.toggle('active', !solo && view.turn === t);
        });
        text($('turn-label'), solo ? STAGE[view.stage] : 'الدور: ' + TEAM[view.turn].name);

        doc.querySelector('.game-grid').classList.toggle('has-q', !!view.q);
        /* سؤال جديد: يعود اللاعب إلى أعلى الصفحة حيث السؤال والجرس. */
        if (view.q && view.q.seq !== lastQuestion) {
            lastQuestion = view.q.seq;
            if (ctx.role === 'player') root.scrollTo(0, 0);
        }

        renderBoard(view, ctx);
        renderQuestion(view, ctx);
        renderBuzzer(view, ctx);
        renderPlayerTools(view, ctx);
        renderHostTools(view, ctx);

        text($('last-move'), view.last || '');
        rebuild($('history'), view.history.map(function (h) { return h.text; }).join('|'), function (box) {
            view.history.forEach(function (h) { box.appendChild(el('li', '', h.text)); });
        });
    }

    function renderFinal(view, ctx) {
        var visible = view.phase === 'gameOver' && !ctx.finalClosed;
        show($('final'), visible);
        if (!visible) return;
        var host = ctx.role === 'host';
        text($('final-title'), '🏆 فاز الفريق ' + TEAM[view.winner].name + '!');
        text($('final-score'), '● ' + view.scores.green + '  —  ▲ ' + view.scores.orange);
        show($('final-wait'), ctx.role === 'player');
        show($('rematch-btn'), host);
        show($('final-lobby'), host && view.settings.mode !== 'solo');
        show($('final-exit'), ctx.role !== 'tv');
        show($('final-board'), ctx.role !== 'tv');
    }

    function render(view, ctx) {
        if (view.phase === 'lobby') renderLobby(view, ctx);
        else renderGame(view, ctx);
        renderFinal(view, ctx);
        var solo = view.settings.mode === 'solo';
        show($('room-chip'), !solo);
        text($('room-chip-code'), view.room);
        show($('exit-btn'), ctx.role !== 'tv');
    }

    function home() {
        screen('home');
        lastQuestion = 0;
        show($('final'), false);
        show($('room-chip'), false);
        show($('exit-btn'), false);
        show($('conn-banner'), false);
        cells = [];
        $('board').textContent = '';
    }

    /* يحدّث المؤقّت وحده؛ left محسوب لدى كل جهاز من لحظة استلام المنظور. */
    function timer(view, receivedAt, frozen) {
        var t = view && view.q ? view.timer : null;
        show($('timer'), !!t);
        if (!t) return null;
        var left = t.running && !frozen ? Math.max(0, t.left - (Date.now() - receivedAt)) : t.left;
        var seconds = Math.ceil(left / 1000);
        text($('timer-digits'), seconds + ' ث');
        $('timer-bar').value = Math.round(1000 * left / t.total);
        $('timer').classList.toggle('urgent', seconds <= 3);
        return seconds;
    }

    /* ---------- نوافذ ورسائل ---------- */

    var lastFocus = null;

    function closeModal() {
        show($('modal'), false);
        if (lastFocus && lastFocus.focus) lastFocus.focus();
    }

    /* actions: [{label, cls, run}] — تُغلق النافذة قبل تنفيذ run. */
    function modal(title, body, actions, qrText) {
        lastFocus = doc.activeElement;
        text($('modal-title'), title);
        text($('modal-text'), body);
        show($('modal-qr'), !!qrText);
        if (qrText) root.drawQR($('modal-qr'), qrText);
        var box = $('modal-actions');
        box.textContent = '';
        actions.forEach(function (a) {
            var b = el('button', 'btn ' + (a.cls || 'btn-gray'), a.label);
            b.type = 'button';
            b.onclick = function () {
                closeModal();
                if (a.run) a.run();
            };
            box.appendChild(b);
        });
        show($('modal'), true);
        box.lastChild.focus();
    }

    var toastTimer = null;
    function toast(message) {
        var node = $('toast');
        text(node, message);
        show(node, true);
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { show(node, false); }, 3200);
    }

    function floater(emoji, name) {
        var box = $('floaters');
        if (box.children.length > 8) return;
        var node = el('div', 'floater', emoji);
        node.appendChild(el('small', '', name));
        node.style.left = (8 + Math.random() * 70) + '%';
        box.appendChild(node);
        setTimeout(function () { box.removeChild(node); }, 2500);
    }

    HG.ui = {
        $: $, render: render, home: home, timer: timer, modal: modal, closeModal: closeModal,
        toast: toast, floater: floater, show: show, text: text, TEAM: TEAM, STAGE: STAGE
    };
})(window);
