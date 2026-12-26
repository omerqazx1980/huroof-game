/* المتحكّم: يربط الحالة (game) بالشبكة (net) بالواجهة (ui). */
(function (root) {
    'use strict';

    var HG = root.HG;
    var U = HG.util, B = HG.bank, G = HG.game, N = HG.net, ui = HG.ui, audio = HG.audio;
    var doc = root.document;
    var $ = ui.$;

    var USED_KEY = 'huroof2-used';
    var HOST_KEY = 'huroof2-host';
    var LAST_KEY = 'huroof2-last';
    var SESSION_KEY = 'huroof2-session';
    var RESUME_MS = 3 * 60 * 60 * 1000;

    function load(store, key) {
        try { return JSON.parse(root[store].getItem(key)); } catch (e) { return null; }
    }
    function save(store, key, value) {
        try {
            if (value === null) root[store].removeItem(key);
            else root[store].setItem(key, JSON.stringify(value));
        } catch (e) { /* تخزين ممتلئ أو محجوب */ }
    }

    var app = {
        mode: 'home', game: null, host: null, client: null, view: null, receivedAt: 0, me: null,
        online: true, hint: null, peeked: null, editCells: false, finalClosed: false,
        bank: null, used: load('localStorage', USED_KEY) || [], fx: null, tick: null,
        claiming: false, nextClaim: 0, wake: null
    };
    if (!Array.isArray(app.used)) app.used = [];

    var deps = {
        now: function () { return Date.now(); },
        rnd: Math.random,
        pick: function (letter, stage) {
            var q = B.pick(app.bank, letter, stage, app.used, Math.random);
            save('localStorage', USED_KEY, app.used);
            return q;
        }
    };

    /* ---------- بنك الأسئلة ---------- */

    function fetchJson(url, ms) {
        return new Promise(function (resolve, reject) {
            var timer = setTimeout(function () { reject(new Error('timeout')); }, ms);
            root.fetch(url, { cache: 'no-cache' }).then(function (res) {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
            }).then(function (json) { clearTimeout(timer); resolve(json); }, function (e) { clearTimeout(timer); reject(e); });
        });
    }

    function bankStatus() {
        var ids = {};
        Object.keys(app.bank.index).forEach(function (stage) {
            Object.keys(app.bank.index[stage]).forEach(function (letter) {
                var byType = app.bank.index[stage][letter];
                Object.keys(byType).forEach(function (t) { byType[t].forEach(function (i) { ids[i.id] = 1; }); });
            });
        });
        var n = Object.keys(ids).length;
        ui.text($('bank-status'), app.bank.source === 'file'
            ? '📚 ' + n + ' سؤالاً وكلمة (الإصدار ' + app.bank.version + ')'
            : '⚠️ تعذّر تحميل ملف الأسئلة — يعمل البنك المضمّن المحدود (' + n + ')');
    }

    function loadBank() {
        ui.text($('bank-status'), 'جارٍ تحميل الأسئلة…');
        return fetchJson('questions.json', 10000)
            .then(function (json) { return B.build(json); })
            .catch(function () { return B.buildFallback(HG.FALLBACK); })
            .then(function (bank) { app.bank = bank; bankStatus(); });
    }

    /* ---------- العرض ---------- */

    function context() {
        return {
            role: app.mode, me: app.me, online: app.online, hint: app.hint, peeked: app.peeked,
            editCells: app.editCells, finalClosed: app.finalClosed,
            watchers: app.host ? app.host.watchers() : 0
        };
    }

    function effects(view) {
        if (app.fx !== null && view.fx.n !== app.fx) {
            /* المقدم والتلفاز يصدران كل الأصوات؛ هواتف اللاعبين فتح الجرس والفوز فقط. */
            if (app.mode !== 'player' || view.fx.name === 'open' || view.fx.name === 'win') audio.play(view.fx.name);
            if (view.fx.name === 'win' && root.confetti) {
                root.confetti({ particleCount: 160, spread: 85, origin: { y: 0.6 }, disableForReducedMotion: true });
            }
        }
        app.fx = view.fx.n;
    }

    function render() {
        var view = app.view;
        if (!view) return;
        if (view.phase !== 'gameOver') app.finalClosed = false;
        ui.render(view, context());
        ui.timer(view, app.receivedAt, !app.online);
        if (view.phase === 'lobby') drawLobbyQr(view.room);
    }

    function show(view) {
        app.view = view;
        app.receivedAt = Date.now();
        render();
        effects(view);
    }

    var qrDrawn = '';
    function drawLobbyQr(room) {
        if (qrDrawn === room) return;
        try {
            root.drawQR($('lobby-qr'), link(''));
            qrDrawn = room;
        } catch (e) { $('lobby-qr').hidden = true; }
    }

    function link(team) {
        var base = root.location.origin + root.location.pathname;
        var room = app.view ? app.view.room : '';
        if (team === 'tv') return base + '?view=tv&room=' + room;
        return base + '?room=' + room + (team ? '&team=' + team : '');
    }

    function banner(message) {
        ui.text($('conn-banner'), message || '');
        ui.show($('conn-banner'), !!message);
    }

    function keepAwake() {
        if (!root.navigator.wakeLock || app.mode === 'home') return;
        root.navigator.wakeLock.request('screen').then(function (lock) { app.wake = lock; }, function () { /* غير مسموح */ });
    }

    function goHome(message, status) {
        if (app.host) app.host.destroy(false);
        if (app.client) app.client.destroy();
        app.host = app.client = app.game = app.view = app.me = app.hint = app.wake = null;
        app.mode = 'home';
        app.online = true;
        app.fx = null;
        app.peeked = null;
        app.editCells = false;
        $('edit-cells').checked = false;
        qrDrawn = '';
        banner('');
        ui.home();
        doc.body.classList.remove('tv');
        ui.show($('tv-sound'), false);
        if (root.history.replaceState) root.history.replaceState(null, '', root.location.pathname);
        ui.text($('create-status'), '');
        ui.text($('join-status'), '');
        if (message) ui.text($(status || 'join-status'), message);
        offerResume();
    }

    /* ---------- المضيف ---------- */

    function persist() {
        if (app.mode !== 'host' || !app.host || !app.game) return;
        save('localStorage', HOST_KEY, { at: Date.now(), room: app.game.s.room, me: app.me, state: app.game.s });
    }

    function hostView() { return app.game.view({ role: 'host', id: app.me }); }

    function refreshHost() {
        if (!app.game) return;
        show(hostView());
        persist();
    }

    function onHostEvents(events) {
        events.forEach(function (ev) {
            if (ev.type === 'hint') app.hint = { seq: ev.seq, text: ev.text };
        });
        render();
    }

    function startHost(game, existingPeer) {
        app.mode = 'host';
        app.game = game;
        app.online = true;
        var host = app.host = new N.Host(game, {
            onStatus: function (s) {
                if (app.host !== host) return;
                if (s === 'online') { banner(''); refreshHost(); keepAwake(); }
                else if (s === 'connecting') {
                    ui.text($('create-status'), 'جارٍ إنشاء الغرفة…');
                    if (app.view) banner('جارٍ الاتصال…');
                } else if (s === 'reconnecting') banner('📡 انقطع الاتصال بالخادم — لا يمكن للاعبين جدد الانضمام الآن');
                else if (s === 'failed') goHome('تعذّر إنشاء الغرفة. تحقق من الإنترنت وحاول مجدداً.', 'create-status');
            },
            onChange: function () { if (app.host === host) refreshHost(); },
            onEvents: onHostEvents,
            onReaction: ui.floater,
            onLost: function () {
                if (app.host !== host) return;
                var room = game.s.room;
                save('localStorage', HOST_KEY, null);
                goHome('');
                $('join-code').value = room;
                ui.modal('انتقلت إدارة الغرفة', 'تولّى جهاز آخر إدارة المسابقة أثناء انقطاعك. يمكنك الانضمام إليها كلاعب.',
                    [{ label: 'حسناً', cls: 'btn-primary' }]);
            }
        });
        host.open(existingPeer);
    }

    /* أمر من جهاز المضيف نفسه. asPlayer: بصفته لاعباً لا مقدماً. */
    function hostDo(cmd, asPlayer) {
        var actor = asPlayer ? { role: 'player', id: app.me } : { role: 'host' };
        var res;
        if (app.host) res = app.host.apply(cmd, actor);
        else {
            res = app.game.dispatch(cmd, actor);
            if (res.ok) { onHostEvents(res.events); refreshHost(); }
        }
        return res;
    }

    function playerDo(cmd) {
        if (!app.client || !app.client.send({ t: 'cmd', cmd: cmd })) ui.toast('لا يوجد اتصال بالمقدم');
    }

    /* أمر يملكه اللاعب، سواء كان هذا الجهاز لاعباً أو مضيفاً يلعب. */
    function act(cmd) {
        if (app.mode === 'host') return hostDo(cmd, true);
        return playerDo(cmd);
    }

    function formSettings(solo) {
        return {
            level: $('set-level').value,
            mode: solo ? 'solo' : $('set-mode').value,
            progression: $('set-progression').value,
            timer: Number($('set-timer').value),
            answerMode: $('set-answer-mode').value,
            answerLock: $('set-answer-lock').value,
            hostPlay: solo || $('set-host-play').checked,
            hostTeam: solo ? 'green' : $('set-host-team').value
        };
    }

    function whenBank(fn) {
        if (app.bank) fn();
        else ui.toast('لحظة… الأسئلة قيد التحميل');
    }

    function newGame(solo) {
        whenBank(function () {
            if (app.client) { app.client.destroy(); app.client = null; endSession(); }
            var settings = formSettings(solo);
            var game = G.create(deps, U.roomCode(), settings);
            app.me = null;
            app.hint = null;
            app.fx = null;
            if (settings.hostPlay) {
                app.me = game.join({
                    key: U.sha256(U.randomId(16)), isHost: true, team: settings.hostTeam,
                    name: solo ? (U.cleanName($('set-host-name').value) || 'أنت') : (U.cleanName($('set-host-name').value) || 'المقدم')
                }).player.id;
            }
            if (solo) {
                app.mode = 'host';
                app.game = game;
                game.dispatch({ type: 'start' }, { role: 'host' });
                refreshHost();
                keepAwake();
            } else {
                startHost(game);
            }
        });
    }

    function savedHost() {
        var data = load('localStorage', HOST_KEY);
        if (!data || !data.state || Date.now() - data.at > RESUME_MS) return null;
        return data;
    }

    function offerResume() {
        var data = savedHost();
        ui.show($('resume-card'), !!data);
        if (data) ui.text($('resume-code'), data.room);
    }

    function resume() {
        whenBank(function () {
            var data = savedHost();
            if (!data) return offerResume();
            var state = data.state;
            state.players.forEach(function (p) { if (!p.isHost) { p.connected = false; p.ignored = false; } });
            var t = state.timer;
            if (t && t.endsAt !== null) {
                t.left = Math.max(1000, t.endsAt - data.at);
                t.endsAt = null;
            }
            state.paused = null;
            var game = new G.Game(state, deps);
            game.updatePause();
            if (!state.paused && state.timer) state.timer.endsAt = Date.now() + state.timer.left;
            app.me = data.me;
            app.fx = null;
            ui.show($('resume-card'), false);
            startHost(game);
        });
    }

    /* ---------- اللاعب والتلفاز ---------- */

    function startClient(session) {
        if (app.client) app.client.destroy();
        app.mode = session.tv ? 'tv' : 'player';
        app.online = false;
        app.view = null;
        app.me = null;
        app.fx = null;
        app.nextClaim = 0;
        var client = app.client = new N.Client({
            room: session.room,
            hello: function () {
                return session.tv ? { t: 'watch' } : { t: 'join', cid: session.cid, name: session.name, team: session.team };
            },
            cb: {
                onStatus: function (s) {
                    if (app.client !== client) return;
                    if (s === 'online') { app.online = true; banner(''); keepAwake(); return; }
                    app.online = false;
                    if (app.view) {
                        banner('📡 انقطع الاتصال بالمقدم — جارٍ إعادة المحاولة…');
                        render();
                    } else if (!session.tv && client.attempt >= 6) {
                        endSession();
                        goHome('لم أجد الغرفة ' + session.room + '. تأكد من الرمز ومن أن المقدم متصل.');
                    } else {
                        var msg = client.attempt > 1 ? 'لم أجد الغرفة ' + session.room + ' بعد. تأكد من الرمز، وما زلت أحاول…' : 'جارٍ الاتصال بالغرفة ' + session.room + '…';
                        if (session.tv) banner(msg);
                        else ui.text($('join-status'), msg);
                    }
                },
                onWelcome: function (pid) {
                    app.me = pid;
                    ui.text($('join-status'), '');
                },
                onState: function (view) {
                    if (app.client !== client) return;
                    app.online = true;
                    var mine = view.players.filter(function (p) { return p.id === app.me; })[0];
                    if (mine) {
                        session.name = mine.name;
                        session.team = mine.team;
                        save('sessionStorage', SESSION_KEY, session);
                        save('localStorage', LAST_KEY, session);
                    } else if (app.me) {
                        endSession();
                        goHome('أزالك المقدم من الغرفة');
                        return;
                    }
                    show(view);
                },
                onHint: function (textValue, seq) { app.hint = { seq: seq, text: textValue }; render(); },
                onReaction: ui.floater,
                onReject: function (reason) {
                    var messages = {
                        full: 'الغرفة ممتلئة',
                        locked: 'بدأت المسابقة والانضمام مغلق. اطلب من المقدم «السماح بانضمام لاعبين جدد».',
                        banned: 'أزالك المقدم من هذه الغرفة',
                        replaced: 'فُتحت اللعبة في نافذة أخرى بنفس اللاعب'
                    };
                    if (reason !== 'replaced') endSession();
                    goHome(messages[reason] || 'تعذّر الانضمام');
                },
                onClosed: function () {
                    endSession();
                    goHome('أنهى المقدم المسابقة');
                },
                onLongOffline: function (ms) { maybeTakeOver(client, ms); }
            }
        });
        client.start();
    }

    function endSession() { save('sessionStorage', SESSION_KEY, null); }

    /* إن غاب المضيف طويلاً أثناء اللعب يتولى أقدم لاعب متصل الإدارة. */
    function maybeTakeOver(client, ms) {
        var view = app.view;
        if (app.client !== client || app.mode !== 'player' || !view || view.phase === 'lobby') return;
        if (!app.bank || app.claiming || Date.now() < app.nextClaim || root.document.hidden) return;
        var queue = view.players.filter(function (p) { return !p.isHost && p.connected; }).map(function (p) { return p.id; });
        var rank = queue.indexOf(app.me);
        if (rank === -1 || ms < 20000 + rank * 10000) return;
        app.claiming = true;
        N.claimRoom(view.room, function (peer) {
            app.claiming = false;
            app.nextClaim = Date.now() + 10000;
            if (!peer) return;
            if (app.client !== client || client.online) { peer.destroy(); return; }
            client.destroy();
            app.client = null;
            endSession();
            var game = G.restore(deps, app.view, app.me);
            app.fx = null;
            startHost(game, peer);
            ui.toast('أصبحت أنت مقدم المسابقة');
        });
    }

    function join() {
        var room = U.cleanRoomCode($('join-code').value);
        if (room.length !== 4) { ui.text($('join-status'), 'اكتب رمز الغرفة: 4 أحرف'); $('join-code').focus(); return; }
        var name = U.cleanName($('join-name').value);
        var team = doc.querySelector('input[name="join-team"]:checked').value;
        var last = load('localStorage', LAST_KEY);
        var same = last && last.room === room && (!name || last.name === name);
        var session = { room: room, name: name, team: team || (same ? last.team : ''), cid: same ? last.cid : U.randomId(16) };
        save('sessionStorage', SESSION_KEY, session);
        save('localStorage', LAST_KEY, session);
        if (doc.activeElement) doc.activeElement.blur();
        startClient(session);
    }

    function startTv(room) {
        doc.body.classList.add('tv');
        ui.show($('screen-home'), false);
        ui.show($('tv-sound'), true);
        banner('جارٍ الاتصال بالغرفة ' + room + '…');
        startClient({ room: room, tv: true });
    }

    /* ---------- الأوامر ---------- */

    function confirmThen(title, body, label, run) {
        ui.modal(title, body, [{ label: 'إلغاء' }, { label: label, cls: 'btn-danger', run: run }]);
    }

    function copy(value) {
        var done = function () { ui.toast('✅ نُسخ الرابط'); };
        var manual = function () { ui.modal('انسخ الرابط', value, [{ label: 'تم', cls: 'btn-primary' }]); };
        if (root.navigator.clipboard) root.navigator.clipboard.writeText(value).then(done, manual);
        else manual();
    }

    function myPlayer() {
        return app.view ? app.view.players.filter(function (p) { return p.id === app.me; })[0] : null;
    }

    function exit() {
        if (app.mode === 'host') {
            var solo = app.view.settings.mode === 'solo';
            confirmThen('إنهاء المسابقة؟', solo ? 'ستعود إلى الشاشة الأولى.' : 'ستُغلق الغرفة لدى جميع اللاعبين.', 'إنهاء', function () {
                if (app.host) { app.host.destroy(true); app.host = null; save('localStorage', HOST_KEY, null); }
                goHome('');
            });
        } else {
            confirmThen('مغادرة المسابقة؟', 'يمكنك العودة لاحقاً بالرمز نفسه.', 'مغادرة', function () {
                if (app.client) { app.client.leave(); app.client = null; }
                endSession();
                goHome('');
            });
        }
    }

    function buzz() {
        var view = app.view;
        if (!view || !view.q) return;
        var cmd = { type: 'buzz', seq: view.q.seq };
        if (app.mode === 'host' && app.host) {
            /* مهلة قصيرة تعادل نصف زمن رحلة الشبكة حتى لا يسبق المضيفُ الجميع دائماً. */
            setTimeout(function () { if (app.game) hostDo(cmd, true); }, Math.min(250, app.host.maxRtt() / 2));
        } else act(cmd);
        if (root.navigator.vibrate) root.navigator.vibrate(60);
    }

    var ACTIONS = {
        solo: function () { newGame(true); },
        resume: resume,
        discardResume: function () { save('localStorage', HOST_KEY, null); offerResume(); },
        showCreate: function () { ui.show($('create-card'), true); ui.show($('show-create'), false); },
        refreshBank: function () { loadBank(); },
        resetUsed: function () {
            confirmThen('تصفير عدّاد الاستخدام؟', 'قد تتكرر أسئلة سبق طرحها.', 'تصفير', function () {
                app.used.length = 0;
                save('localStorage', USED_KEY, app.used);
                ui.toast('بدأت دورة أسئلة جديدة');
            });
        },
        mute: function () { audio.setMuted(!audio.isMuted()); muteButton(); },
        exit: exit,
        invite: function () {
            if (!app.view) return;
            var url = link('');
            ui.modal('الغرفة ' + app.view.room, 'امسح الرمز للانضمام', [
                { label: '🔗 نسخ الرابط', cls: 'btn-primary', run: function () { copy(url); } },
                { label: '📺 رابط التلفاز', run: function () { copy(link('tv')); } },
                { label: 'إغلاق' }
            ], url);
        },
        copyLink: function (node) { copy(link(node.getAttribute('data-team'))); },
        start: function () { if (!hostDo({ type: 'start' }).ok) ui.toast('لم تكتمل شروط البدء'); },
        forceStart: function () { hostDo({ type: 'start', force: true }); },
        ready: function () { var me = myPlayer(); if (me) act({ type: 'ready', ready: !me.ready }); },
        switchTeam: function () {
            var me = myPlayer();
            if (me) act({ type: 'setTeam', pid: me.id, team: me.team === 'green' ? 'orange' : 'green' });
        },
        cell: function (node) {
            var cell = Number(node.getAttribute('data-cell'));
            var view = app.view;
            if (!view || !app.online) return;
            if (app.mode === 'host') {
                if (app.editCells) {
                    var owner = view.grid[cell].owner;
                    hostDo({ type: 'setOwner', cell: cell, owner: owner === null ? 'green' : owner === 'green' ? 'orange' : null });
                } else if (!view.grid[cell].owner) hostDo({ type: 'pick', cell: cell });
            } else if (node.getAttribute('aria-disabled') === 'false') playerDo({ type: 'pick', cell: cell });
        },
        answer: function (node) {
            if (app.view && app.view.q) act({ type: 'answer', seq: app.view.q.seq, choice: Number(node.getAttribute('data-choice')) });
        },
        hint: function () { if (app.view && app.view.q) act({ type: 'hint', seq: app.view.q.seq }); },
        pass: function () {
            var q = app.view && app.view.q;
            var cmd = { type: 'pass', seq: q ? q.seq : undefined };
            if (app.mode === 'host') hostDo(cmd);
            else playerDo(cmd);
        },
        react: function (node) {
            var emoji = node.getAttribute('data-emoji');
            var me = myPlayer();
            if (app.mode === 'host' && app.host && me) app.host.react(emoji, me.name);
            else if (app.client) app.client.send({ t: 'react', emoji: emoji });
        },
        peek: function () { if (app.view && app.view.q) { app.peeked = app.view.q.seq; render(); } },
        judge: function (node) {
            if (app.view && app.view.q) hostDo({ type: 'judge', seq: app.view.q.seq, correct: node.getAttribute('data-correct') === '1' });
        },
        openBuzzer: function () { hostDo({ type: 'openBuzzer' }); },
        giveBuzz: function (node) { hostDo({ type: 'giveBuzz', team: node.getAttribute('data-team') }); },
        revealOptions: function () { hostDo({ type: 'revealOptions' }); },
        changeQuestion: function () { hostDo({ type: 'changeQuestion' }); },
        resetBuzzer: function () { hostDo({ type: 'resetBuzzer' }); },
        award: function (node) { hostDo({ type: 'award', team: node.getAttribute('data-team') }); },
        undo: function () { hostDo({ type: 'undo' }); },
        score: function (node) { hostDo({ type: 'adjustScore', team: node.getAttribute('data-team'), delta: Number(node.getAttribute('data-delta')) }); },
        nextStage: function () { hostDo({ type: 'nextStage' }); },
        newRound: function () {
            confirmThen('جولة جديدة؟', 'تُمسح اللوحة الحالية وتبقى النقاط.', 'جولة جديدة', function () { hostDo({ type: 'newRound' }); });
        },
        toLobby: function () {
            if (app.view.phase === 'gameOver') return hostDo({ type: 'toLobby' });
            confirmThen('العودة لغرفة الانتظار؟', 'تُلغى المباراة الحالية ونقاطها.', 'عودة', function () { hostDo({ type: 'toLobby' }); });
        },
        rematch: function () { hostDo({ type: 'rematch' }); },
        closeFinal: function () { app.finalClosed = true; render(); },
        resumeAnyway: function () { hostDo({ type: 'resumeAnyway' }); },
        kick: function (node) {
            var pid = node.getAttribute('data-pid');
            confirmThen('إزالة اللاعب؟', 'لن يستطيع العودة إلى هذه الغرفة.', 'إزالة', function () { hostDo({ type: 'kick', pid: pid }); });
        },
        speak: function () {
            var q = app.view && app.view.q;
            if (!q) return;
            var words = q.text + (q.optionsShown && q.options ? '. الخيارات: ' + q.options.join('، ') : '');
            if (!audio.speak(words)) ui.toast('لا يوجد صوت عربي للقراءة في هذا الجهاز');
        },
        tvSound: function () { audio.unlock(); audio.setMuted(false); muteButton(); audio.play('correct'); ui.show($('tv-sound'), false); }
    };

    function muteButton() {
        var muted = audio.isMuted();
        ui.text($('mute-btn'), muted ? '🔇' : '🔊');
        $('mute-btn').setAttribute('aria-pressed', muted ? 'true' : 'false');
    }

    function runAction(node, event) {
        var name = node.getAttribute('data-action');
        if (node.disabled || !Object.prototype.hasOwnProperty.call(ACTIONS, name)) return;
        ACTIONS[name](node, event);
    }

    /* ---------- الربط والإقلاع ---------- */

    function bind() {
        doc.addEventListener('pointerdown', audio.unlock, true);
        doc.addEventListener('keydown', audio.unlock, true);

        doc.addEventListener('click', function (e) {
            var node = e.target.closest ? e.target.closest('[data-action]') : null;
            if (node) runAction(node, e);
        });
        doc.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && !$('modal').hidden) { ui.closeModal(); return; }
            var node = e.target;
            if ((e.key === 'Enter' || e.key === ' ') && node.getAttribute && node.getAttribute('data-action') === 'cell') {
                e.preventDefault();
                runAction(node, e);
            }
        });
        /* الجرس يستجيب عند اللمس لا عند رفع الإصبع. */
        $('buzzer').addEventListener('pointerdown', function (e) {
            if (!e.button && !this.disabled) buzz();
        });
        $('buzzer').addEventListener('click', function (e) { if (e.detail === 0) buzz(); });

        doc.addEventListener('submit', function (e) {
            e.preventDefault();
            var kind = e.target.getAttribute('data-submit');
            if (kind === 'join') join();
            else if (kind === 'create') newGame(false);
        });
        doc.addEventListener('change', function (e) {
            var node = e.target;
            if (node.id === 'set-host-play') ui.show($('host-play-fields'), node.checked);
            else if (node.id === 'edit-cells') { app.editCells = node.checked; render(); }
            else if (node.id === 'allow-join') hostDo({ type: 'set', key: 'locked', value: !node.checked });
            else if (node.getAttribute('data-setting')) {
                var key = node.getAttribute('data-setting');
                node.blur();
                hostDo({ type: 'set', key: key, value: node.value });
            }
        });
        $('join-code').addEventListener('input', function () {
            var v = U.cleanRoomCode(this.value);
            if (v !== this.value) this.value = v;
        });

        doc.addEventListener('visibilitychange', function () {
            if (doc.hidden) return;
            keepAwake();
            if (app.client) app.client.poke();
            if (app.game) {
                app.game.tick();
                if (app.host) app.host.changed();
                else refreshHost();
            }
        });
        root.addEventListener('pagehide', persist);

        setInterval(function () {
            if (app.mode === 'host' && app.game && app.game.tick()) {
                if (app.host) app.host.changed();
                else refreshHost();
            }
            if (!app.view) return;
            var seconds = ui.timer(app.view, app.receivedAt, !app.online);
            if (seconds !== app.tick) {
                app.tick = seconds;
                if (seconds !== null && seconds > 0 && seconds <= 3 && app.view.timer.running && app.mode !== 'player') audio.play('tick');
            }
        }, 200);
    }

    function boot() {
        bind();
        muteButton();
        var params = new root.URLSearchParams(root.location.search);
        var room = U.cleanRoomCode(params.get('room'));
        var team = params.get('team');
        var session = load('sessionStorage', SESSION_KEY);

        if (params.get('view') === 'tv' && room) {
            startTv(room);
            return;
        }
        if (room) {
            $('join-code').value = room;
            ui.show($('create-card'), false);
            ui.show($('show-create'), true);
        }
        if (team === 'green' || team === 'orange') {
            var radio = doc.querySelector('input[name="join-team"][value="' + team + '"]');
            radio.checked = true;
        }
        var last = load('localStorage', LAST_KEY);
        if (last && last.name) $('join-name').value = last.name;

        offerResume();
        loadBank();

        if (session && session.cid && (!room || room === session.room)) {
            $('join-code').value = session.room;
            startClient(session);
        } else if (room) {
            $('join-name').focus();
        }
    }

    /* للاختبارات الآلية فقط: قراءة المنظور الحالي. */
    HG.app = { state: app };

    boot();
})(window);
