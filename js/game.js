/* قواعد اللعبة كآلة حالات خالصة: لا DOM ولا شبكة. المضيف وحده يغيّر الحالة،
   وبقية الأجهزة تستلم «منظوراً» منقّى منها (view). */
(function (root) {
    'use strict';

    var isNode = typeof module !== 'undefined' && module.exports;
    var U = isNode ? require('./util.js') : root.HG.util;
    var R = isNode ? require('./rules.js') : root.HG.rules;

    var STAGES = ['medium', 'hard', 'expert'];
    var TEAMS = ['green', 'orange'];
    var TEAM_NAME = { green: 'الأخضر', orange: 'البرتقالي' };
    var STAGE_NAME = { medium: 'المتوسطة', hard: 'الصعبة', expert: 'الخبراء' };
    var ANSWER_MS = 10000;
    var HINTS = 3;
    var MAX_PLAYERS = 8;
    var SOLO_TRIES = 2;

    function other(team) { return team === 'green' ? 'orange' : 'green'; }
    function isTeam(t) { return t === 'green' || t === 'orange'; }
    function ok(extra) { return { ok: true, events: (extra && extra.events) || [], player: extra && extra.player }; }
    function fail(error) { return { ok: false, error: error, events: [] }; }

    function sanitizeSettings(s) {
        s = s || {};
        function one(v, list, d) { return list.indexOf(v) !== -1 ? v : d; }
        return {
            level: one(s.level, STAGES, 'medium'),
            mode: one(s.mode, ['1v1', '2v2', 'solo'], '1v1'),
            timer: one(Number(s.timer), [0, 30, 60, 90], 60),
            answerLock: one(s.answerLock, ['strict', 'warn'], 'strict'),
            answerMode: one(s.answerMode, ['verbal', 'choices'], 'verbal'),
            progression: one(s.progression, ['stages', 'single'], 'stages'),
            hostPlay: !!s.hostPlay || s.mode === 'solo',
            hostTeam: one(s.hostTeam, TEAMS, 'green')
        };
    }

    /* deps: now() بالملّي ثانية، rnd()، pick(letter, stage) -> سؤال من البنك. */
    function Game(state, deps) {
        this.s = state;
        this.now = deps.now || Date.now;
        this.rnd = deps.rnd || Math.random;
        this.pickQuestion = deps.pick;
    }

    function create(deps, room, settings) {
        var cfg = sanitizeSettings(settings);
        var game = new Game({
            room: room, rev: 0, seq: 0, settings: cfg, phase: 'lobby', stage: cfg.level,
            grid: [], players: [], nextPlayer: 1, banned: {}, turn: 'green', q: null, reveal: null,
            last: 'بانتظار البدء', history: [], paused: null, timer: null, fx: { n: 0, name: '' },
            banked: { green: 0, orange: 0 }, manual: { green: 0, orange: 0 }, undo: [],
            path: [], stageWinner: null, winner: null, locked: false
        }, deps);
        game.regrid();
        return game;
    }

    var P = Game.prototype;

    /* ---------- مساعدات ---------- */

    P.player = function (id) {
        return this.s.players.filter(function (p) { return p.id === id; })[0] || null;
    };

    P.hostPlayer = function () {
        return this.s.players.filter(function (p) { return p.isHost; })[0] || null;
    };

    P.solo = function () { return this.s.settings.mode === 'solo'; };

    P.fx = function (name) { this.s.fx = { n: this.s.fx.n + 1, name: name }; };

    P.note = function (text, team) {
        this.s.last = text;
        this.s.history.unshift({ text: text, team: team || null });
        if (this.s.history.length > 20) this.s.history.pop();
    };

    P.owners = function () { return this.s.grid.map(function (c) { return c.owner; }); };

    P.score = function (team) {
        var owned = this.s.grid.filter(function (c) { return c.owner === team; }).length;
        return this.s.banked[team] + 10 * owned + this.s.manual[team];
    };

    P.timeLeft = function () {
        var t = this.s.timer;
        if (!t) return null;
        return t.endsAt === null ? t.left : Math.max(0, t.endsAt - this.now());
    };

    P.startTimer = function (kind, ms, total) {
        if (!(ms > 0)) { this.s.timer = null; return; }
        this.s.timer = {
            kind: kind, total: total || ms, left: ms,
            endsAt: this.s.paused ? null : this.now() + ms
        };
    };

    P.startTurnTimer = function (ms) {
        var full = this.s.settings.timer * 1000;
        if (!full) { this.s.timer = null; return; }
        this.startTimer('turn', ms || full, full);
    };

    P.updatePause = function () {
        var s = this.s;
        var names = s.phase === 'lobby' ? [] : s.players.filter(function (p) { return !p.connected && !p.ignored; })
            .map(function (p) { return p.name; });
        var was = !!s.paused;
        s.paused = names.length ? { names: names } : null;
        var t = s.timer;
        if (!t) return;
        if (s.paused && t.endsAt !== null) {
            t.left = Math.max(0, t.endsAt - this.now());
            t.endsAt = null;
        } else if (!s.paused && was && t.endsAt === null) {
            t.endsAt = this.now() + t.left;
        }
    };

    P.regrid = function () {
        var letters = U.shuffle(U.LETTERS, this.rnd).slice(0, R.SIZE * R.SIZE);
        var s = this.s;
        s.grid = letters.map(function (l) { return { letter: l, owner: null }; });
        s.undo = [];
        s.q = null;
        s.timer = null;
        s.reveal = null;
        s.path = [];
        s.stageWinner = null;
        s.winner = null;
    };

    P.bankScores = function () {
        var self = this;
        TEAMS.forEach(function (team) {
            var owned = self.s.grid.filter(function (c) { return c.owner === team; }).length;
            self.s.banked[team] += 10 * owned;
        });
    };

    P.resetMatch = function () {
        var s = this.s;
        s.stage = s.settings.level;
        s.turn = 'green';
        s.banked = { green: 0, orange: 0 };
        s.manual = { green: 0, orange: 0 };
        s.history = [];
        s.players.forEach(function (p) { p.hints = HINTS; });
        this.regrid();
    };

    P.begin = function () {
        this.resetMatch();
        this.s.phase = 'playing';
        this.s.locked = true;
        this.note('انطلقت المسابقة — الدور للفريق ' + TEAM_NAME[this.s.turn], this.s.turn);
        this.fx('open');
        this.updatePause();
    };

    /* ---------- السؤال ---------- */

    P.newQuestion = function (cell) {
        var s = this.s;
        var letter = s.grid[cell].letter;
        var item = this.pickQuestion(letter, s.stage);
        s.q = {
            seq: ++s.seq, cell: cell, letter: letter, type: item.type, text: item.text,
            answer: item.answer, options: item.options || null, hint: item.hint || '',
            generic: !!item.generic, optionsShown: this.solo() && !!item.options,
            buzzer: 'locked', holder: null, out: { green: false, orange: false },
            turnLeft: null, expired: false, wrong: [], tries: 0
        };
        s.timer = null;
        s.reveal = null;
        if (this.solo()) {
            var me = this.hostPlayer();
            s.q.holder = { pid: me.id, team: me.team, name: me.name };
            s.q.buzzer = 'claimed';
            this.startTurnTimer();
        } else if (s.settings.hostPlay) {
            this.openBuzzer();
        }
    };

    P.openBuzzer = function () {
        var q = this.s.q;
        q.buzzer = 'open';
        this.startTurnTimer();
        this.fx('open');
    };

    P.claim = function (team, pid, name) {
        var q = this.s.q;
        q.turnLeft = this.s.timer && this.s.timer.kind === 'turn' ? this.timeLeft() : null;
        q.holder = { pid: pid, team: team, name: name };
        q.buzzer = 'claimed';
        q.expired = false;
        this.startTimer('answer', ANSWER_MS);
        this.note('🔔 ' + name + ' ضغط الجرس (' + TEAM_NAME[team] + ')', team);
        this.fx('buzz');
    };

    P.closeQuestion = function (result) {
        var q = this.s.q;
        if (q) {
            this.s.reveal = {
                seq: q.seq, cell: q.cell, letter: q.letter, text: q.text,
                answer: q.answer, generic: q.generic, result: result || null
            };
        }
        this.s.q = null;
        this.s.timer = null;
    };

    P.passTurn = function (text) {
        this.closeQuestion(null);
        if (!this.solo()) this.s.turn = other(this.s.turn);
        this.note(text || ('⏭️ تم تمرير الدور إلى الفريق ' + TEAM_NAME[this.s.turn]), this.s.turn);
    };

    /* إجابة خاطئة أو انتهاء وقتها: يخرج الفريق من هذا السؤال وتنتقل الفرصة للآخر. */
    P.teamOut = function (team, why) {
        var q = this.s.q;
        var name = q.holder ? q.holder.name : TEAM_NAME[team];
        var used = this.s.timer && this.s.timer.kind === 'answer' ? ANSWER_MS - this.timeLeft() : ANSWER_MS;
        var text = why === 'timeup' ? '⏰ انتهى وقت إجابة ' + name : '❌ إجابة خاطئة من ' + name;
        q.out[team] = true;
        q.holder = null;
        q.expired = false;
        this.fx(why === 'timeup' ? 'timeup' : 'wrong');
        if (q.out[other(team)]) {
            this.passTurn(text + ' — انتهت المحاولات');
            return;
        }
        q.buzzer = 'open';
        this.note(text + ' — الفرصة للفريق ' + TEAM_NAME[other(team)], team);
        if (q.turnLeft === null) this.startTurnTimer();
        else this.startTurnTimer(Math.max(q.turnLeft - used, ANSWER_MS));
    };

    P.soloMiss = function () {
        var q = this.s.q;
        q.tries += 1;
        this.fx('wrong');
        if (q.tries >= SOLO_TRIES) this.passTurn('❌ انتهت المحاولات');
        else this.note('❌ إجابة خاطئة — بقيت محاولة', q.holder.team);
    };

    P.miss = function () {
        if (this.solo()) this.soloMiss();
        else this.teamOut(this.s.q.holder.team, 'wrong');
    };

    P.pushUndo = function () {
        this.s.undo.push({ owners: this.owners(), turn: this.s.turn });
        if (this.s.undo.length > 10) this.s.undo.shift();
    };

    P.award = function (team) {
        var q = this.s.q;
        this.pushUndo();
        this.s.grid[q.cell].owner = team;
        this.s.turn = team;
        this.closeQuestion(team);
        this.note('✅ إجابة صحيحة — حرف ' + this.s.grid[this.s.reveal.cell].letter + ' للفريق ' + TEAM_NAME[team], team);
        this.fx('correct');
        this.checkWin();
    };

    /* يعيد حساب حالة الفوز بعد أي تغيير في ملكية الخلايا. */
    P.checkWin = function () {
        var s = this.s, owners = this.owners(), winner = null, path = null;
        TEAMS.forEach(function (team) {
            if (winner) return;
            var p = R.findPath(owners, team);
            if (p) { winner = team; path = p; }
        });
        if (!winner) {
            s.path = [];
            s.stageWinner = null;
            s.winner = null;
            if (s.phase === 'stageEnd' || s.phase === 'gameOver') s.phase = 'playing';
            return;
        }
        var already = s.stageWinner === winner || s.winner === winner;
        s.path = path;
        s.q = null;
        s.timer = null;
        if (s.settings.progression === 'single' || s.stage === 'expert') {
            s.winner = winner;
            s.stageWinner = null;
            s.phase = 'gameOver';
            if (!already) { this.note('🏆 فاز الفريق ' + TEAM_NAME[winner] + ' بالمسابقة!', winner); this.fx('win'); }
        } else {
            s.stageWinner = winner;
            s.winner = null;
            s.phase = 'stageEnd';
            if (!already) {
                this.note('🎉 الفريق ' + TEAM_NAME[winner] + ' أكمل خطاً في المرحلة ' + STAGE_NAME[s.stage], winner);
                this.fx('win');
            }
        }
    };

    /* هل يرى صاحب هذا الجهاز الخيارات؟ */
    P.seesOptions = function (pid) {
        var q = this.s.q;
        if (!q || !q.options) return false;
        if (q.optionsShown) return true;
        return this.s.settings.answerMode === 'choices' && !!q.holder && !!pid && q.holder.pid === pid;
    };

    /* ---------- اللاعبون ---------- */

    P.uniqueName = function (name, team) {
        var base = U.cleanName(name) || ('لاعب ' + TEAM_NAME[team]);
        var taken = {};
        this.s.players.forEach(function (p) { taken[p.name] = true; });
        var out = base, n = 2;
        while (taken[out]) out = base.slice(0, 17) + ' ' + (n++);
        return out;
    };

    /* info: {key, name, team, isHost} — key بصمة سرية للجهاز تثبت هويته عند العودة. */
    P.join = function (info) {
        var s = this.s;
        if (!info || !info.key) return fail('bad');
        if (s.banned[info.key]) return fail('banned');
        var existing = s.players.filter(function (p) { return p.key === info.key; })[0];
        if (existing) {
            existing.connected = true;
            existing.ignored = false;
            this.updatePause();
            s.rev++;
            return ok({ player: existing });
        }
        if (s.locked && !info.isHost) return fail('locked');
        if (s.players.length >= MAX_PLAYERS) return fail('full');
        var team = info.team;
        if (!isTeam(team)) {
            var g = s.players.filter(function (p) { return p.team === 'green'; }).length;
            team = g <= s.players.length - g ? 'green' : 'orange';
        }
        var player = {
            id: 'p' + (s.nextPlayer++), key: info.key, name: this.uniqueName(info.name, team), team: team,
            connected: true, ignored: false, ready: !!info.isHost, isHost: !!info.isHost, hints: HINTS
        };
        s.players.push(player);
        this.note('👋 انضم ' + player.name + ' (' + TEAM_NAME[team] + ')', team);
        s.rev++;
        return ok({ player: player });
    };

    P.removePlayer = function (id) {
        var s = this.s, p = this.player(id);
        if (!p || p.isHost) return false;
        s.players = s.players.filter(function (x) { return x.id !== id; });
        this.dropClaim(id);
        this.note('🚪 غادر ' + p.name, p.team);
        this.updatePause();
        return true;
    };

    /* من يغادر أو ينقطع وهو يمسك الجرس يُفتح الجرس من جديد بلا عقوبة. */
    P.dropClaim = function (pid) {
        var q = this.s.q;
        if (!q || !q.holder || q.holder.pid !== pid) return;
        q.holder = null;
        q.buzzer = 'open';
        q.expired = false;
        this.startTurnTimer(q.turnLeft);
    };

    /* ---------- الأوامر ---------- */

    var HOST_ONLY = {
        start: 1, openBuzzer: 1, giveBuzz: 1, judge: 1, award: 1, setOwner: 1, adjustScore: 1, undo: 1,
        changeQuestion: 1, resetBuzzer: 1, revealOptions: 1, nextStage: 1, newRound: 1, rematch: 1,
        toLobby: 1, set: 1, kick: 1, resumeAnyway: 1, disconnect: 1
    };

    function needQ(game, a) {
        var q = game.s.q;
        if (!q || game.s.phase !== 'playing') return null;
        if (a.seq !== undefined && a.seq !== q.seq) return null;
        return q;
    }

    var ACTIONS = {
        start: function (a) {
            var s = this.s;
            if (s.phase !== 'lobby') return fail('phase');
            if (!this.solo() && !a.force) {
                var need = s.settings.mode === '2v2' ? 4 : 2;
                if (s.players.length < need) return fail('players');
                if (!TEAMS.every(function (t) { return s.players.some(function (p) { return p.team === t; }); })) return fail('teams');
                if (!s.players.every(function (p) { return p.ready; })) return fail('ready');
            }
            this.begin();
            return ok();
        },

        pick: function (a, actor) {
            var s = this.s, cell = a.cell;
            if (s.phase !== 'playing' || s.paused) return fail('phase');
            if (!(cell >= 0 && cell < s.grid.length) || s.grid[cell].owner) return fail('cell');
            if (actor.role === 'player') {
                var p = this.player(actor.id);
                if (!p || s.q || (!this.solo() && p.team !== s.turn)) return fail('turn');
            } else if (s.q && (s.q.buzzer !== 'locked' || s.q.cell === cell)) {
                return fail('busy');
            }
            this.note('اختير الحرف ' + s.grid[cell].letter, s.turn);
            this.newQuestion(cell);
            return ok();
        },

        openBuzzer: function (a) {
            var q = needQ(this, a);
            if (!q || q.buzzer !== 'locked' || this.s.paused) return fail('buzzer');
            this.openBuzzer();
            return ok();
        },

        buzz: function (a, actor) {
            var q = needQ(this, a), p = this.player(actor.id);
            if (!q || !p || this.s.paused) return fail('buzzer');
            if (q.buzzer !== 'open' || q.out[p.team]) return fail('buzzer');
            this.claim(p.team, p.id, p.name);
            return ok();
        },

        giveBuzz: function (a) {
            var q = needQ(this, a);
            if (!q || !isTeam(a.team) || q.buzzer === 'claimed' || q.out[a.team] || this.s.paused) return fail('buzzer');
            this.claim(a.team, null, 'الفريق ' + TEAM_NAME[a.team]);
            return ok();
        },

        answer: function (a, actor) {
            var q = needQ(this, a);
            if (!q || this.s.paused || !q.holder || q.holder.pid !== actor.id) return fail('notYours');
            if (!this.seesOptions(actor.id)) return fail('hidden');
            var i = a.choice;
            if (!(i >= 0 && i < q.options.length) || q.wrong.indexOf(i) !== -1) return fail('choice');
            if (q.options[i] === q.answer) {
                this.award(q.holder.team);
            } else {
                q.wrong.push(i);
                this.miss();
            }
            return ok();
        },

        judge: function (a) {
            var q = needQ(this, a);
            if (!q || !q.holder) return fail('noClaim');
            if (a.correct) this.award(q.holder.team);
            else this.miss();
            return ok();
        },

        award: function (a) {
            if (!needQ(this, a) || !isTeam(a.team)) return fail('noQuestion');
            this.award(a.team);
            return ok();
        },

        pass: function (a, actor) {
            var s = this.s;
            if (s.phase !== 'playing' || s.paused) return fail('phase');
            if (a.seq !== undefined && s.q && a.seq !== s.q.seq) return fail('stale');
            if (actor.role === 'player') {
                var p = this.player(actor.id);
                if (!p || p.team !== s.turn) return fail('turn');
                if (s.q && s.q.holder && s.q.holder.pid !== p.id && !this.solo()) return fail('busy');
            }
            this.passTurn();
            return ok();
        },

        changeQuestion: function (a) {
            var q = needQ(this, a);
            if (!q) return fail('noQuestion');
            this.newQuestion(q.cell);
            this.note('🔄 سؤال آخر للحرف ' + this.s.grid[q.cell].letter);
            return ok();
        },

        resetBuzzer: function (a) {
            var q = needQ(this, a);
            if (!q || this.solo()) return fail('noQuestion');
            q.holder = null;
            q.buzzer = 'locked';
            q.out = { green: false, orange: false };
            q.expired = false;
            q.wrong = [];
            this.s.timer = null;
            this.note('🔕 تم تصفير الجرس');
            return ok();
        },

        revealOptions: function (a) {
            var q = needQ(this, a);
            if (!q || !q.options || q.optionsShown) return fail('noOptions');
            q.optionsShown = true;
            q.holder = null;
            q.out = { green: false, orange: false };
            q.expired = false;
            q.wrong = [];
            this.openBuzzer();
            this.note('🆘 ظهرت الخيارات للفريقين');
            return ok();
        },

        hint: function (a, actor) {
            var q = needQ(this, a), p = this.player(actor.id);
            if (!q || !p) return fail('noQuestion');
            if (p.hints <= 0) return fail('noHints');
            p.hints--;
            this.note('💡 طلب ' + p.name + ' تلميحاً', p.team);
            return ok({ events: [{ type: 'hint', to: p.id, text: q.hint, seq: q.seq }] });
        },

        ready: function (a, actor) {
            var p = this.player(actor.id);
            if (!p || this.s.phase !== 'lobby') return fail('phase');
            p.ready = !!a.ready;
            return ok();
        },

        setTeam: function (a, actor) {
            var p = this.player(actor.role === 'player' ? actor.id : a.pid);
            if (!p || !isTeam(a.team)) return fail('bad');
            var q = this.s.q;
            if (q && q.holder && q.holder.pid === p.id) return fail('busy');
            p.team = a.team;
            return ok();
        },

        leave: function (a, actor) {
            return this.removePlayer(actor.id) ? ok() : fail('bad');
        },

        kick: function (a) {
            var p = this.player(a.pid);
            if (!p || p.isHost) return fail('bad');
            this.s.banned[p.key] = true;
            this.removePlayer(p.id);
            return ok();
        },

        disconnect: function (a) {
            var p = this.player(a.pid);
            if (!p || p.isHost) return fail('bad');
            p.connected = false;
            if (this.s.phase === 'lobby') p.ready = false;
            this.dropClaim(p.id);
            this.updatePause();
            return ok();
        },

        resumeAnyway: function () {
            this.s.players.forEach(function (p) { if (!p.connected) p.ignored = true; });
            this.updatePause();
            return ok();
        },

        setOwner: function (a) {
            var s = this.s, cell = s.grid[a.cell];
            if (s.phase === 'lobby' || !cell) return fail('cell');
            var owner = isTeam(a.owner) ? a.owner : null;
            if (cell.owner === owner) return fail('same');
            this.pushUndo();
            cell.owner = owner;
            if (s.q && s.q.cell === a.cell) this.closeQuestion(owner);
            this.note('✏️ تعديل يدوي للحرف ' + cell.letter, owner);
            this.checkWin();
            return ok();
        },

        adjustScore: function (a) {
            if (!isTeam(a.team) || !(Math.abs(a.delta) <= 100)) return fail('bad');
            var d = Math.max(Math.round(a.delta), -this.score(a.team));
            this.s.manual[a.team] += d;
            return ok();
        },

        undo: function () {
            var s = this.s;
            if (s.phase === 'lobby' || !s.undo.length) return fail('empty');
            var snap = s.undo.pop();
            s.grid.forEach(function (c, i) { c.owner = snap.owners[i]; });
            s.turn = snap.turn;
            s.q = null;
            s.timer = null;
            s.reveal = null;
            this.note('↩️ تم التراجع عن آخر حركة');
            this.checkWin();
            return ok();
        },

        nextStage: function () {
            var s = this.s, i = STAGES.indexOf(s.stage);
            if (s.phase !== 'stageEnd' || i >= STAGES.length - 1) return fail('phase');
            this.bankScores();
            s.stage = STAGES[i + 1];
            this.regrid();
            s.phase = 'playing';
            this.note('⏭️ بدأت المرحلة ' + STAGE_NAME[s.stage]);
            this.fx('open');
            return ok();
        },

        newRound: function () {
            if (this.s.phase === 'lobby') return fail('phase');
            this.bankScores();
            this.regrid();
            this.s.phase = 'playing';
            this.note('🔁 جولة جديدة');
            return ok();
        },

        rematch: function () {
            if (this.s.phase === 'lobby') return fail('phase');
            this.begin();
            return ok();
        },

        toLobby: function () {
            var s = this.s;
            this.resetMatch();
            s.phase = 'lobby';
            s.locked = false;
            s.paused = null;
            s.players.forEach(function (p) { p.ready = p.isHost; });
            s.players = s.players.filter(function (p) { return p.connected; });
            this.note('العودة إلى غرفة الانتظار');
            return ok();
        },

        set: function (a) {
            var s = this.s;
            if (a.key === 'locked') { s.locked = !!a.value; return ok(); }
            /* تغيير المستوى أثناء اللعب يبدّل المرحلة الحالية فقط، لا مستوى بداية المباراة القادمة. */
            if (a.key === 'level') {
                if (STAGES.indexOf(a.value) === -1) return fail('bad');
                if (s.phase !== 'playing') return fail('phase');
                s.stage = a.value;
                if (s.q && s.q.buzzer === 'locked') this.newQuestion(s.q.cell);
                this.note('تغيّر المستوى إلى ' + STAGE_NAME[s.stage]);
                return ok();
            }
            if (['timer', 'answerLock', 'answerMode'].indexOf(a.key) === -1) return fail('bad');
            var next = {};
            Object.keys(s.settings).forEach(function (k) { next[k] = s.settings[k]; });
            next[a.key] = a.value;
            s.settings = sanitizeSettings(next);
            return ok();
        }
    };

    P.dispatch = function (action, actor) {
        var type = action && action.type;
        if (!Object.prototype.hasOwnProperty.call(ACTIONS, type)) return fail('unknown');
        actor = actor || { role: 'host' };
        if (HOST_ONLY[type] && actor.role !== 'host') return fail('forbidden');
        var res = ACTIONS[type].call(this, action, actor);
        if (res.ok) this.s.rev++;
        return res;
    };

    /* تُستدعى دورياً؛ تعيد true إن تغيّرت الحالة. */
    P.tick = function () {
        var s = this.s, t = s.timer, q = s.q;
        if (!t || t.endsAt === null || s.paused || this.now() < t.endsAt) return false;
        if (!q) { s.timer = null; return true; }
        if (t.kind === 'turn') {
            this.fx('timeup');
            this.passTurn('⏰ انتهى وقت الدور');
        } else if (s.settings.answerLock === 'warn') {
            s.timer = null;
            q.expired = true;
            this.note('⏰ انتهى وقت الإجابة — القرار للمقدم', q.holder && q.holder.team);
            this.fx('timeup');
        } else {
            this.teamOut(q.holder.team, 'timeup');
        }
        s.rev++;
        return true;
    };

    /* ---------- المنظور المرسل للأجهزة ---------- */

    P.view = function (viewer) {
        var self = this, s = this.s;
        viewer = viewer || { role: 'tv' };
        var isHostView = viewer.role === 'host';
        var v = {
            v: 2, room: s.room, rev: s.rev, seq: s.seq, phase: s.phase, stage: s.stage, settings: s.settings,
            grid: s.grid.map(function (c) { return { letter: c.letter, owner: c.owner }; }),
            turn: s.turn, scores: { green: this.score('green'), orange: this.score('orange') },
            players: s.players.map(function (p) {
                return {
                    id: p.id, key: p.key, name: p.name, team: p.team, connected: p.connected,
                    ready: p.ready, isHost: p.isHost, hints: p.hints
                };
            }),
            q: null, reveal: s.reveal, last: s.last, history: s.history.slice(0, 8), paused: s.paused,
            timer: s.timer ? { kind: s.timer.kind, total: s.timer.total, left: this.timeLeft(), running: s.timer.endsAt !== null } : null,
            fx: s.fx, path: s.path, stageWinner: s.stageWinner, winner: s.winner, locked: s.locked,
            canUndo: s.undo.length > 0
        };
        var q = s.q;
        if (q) {
            v.q = {
                seq: q.seq, cell: q.cell, letter: q.letter, type: q.type, text: q.text, generic: q.generic,
                buzzer: q.buzzer, holder: q.holder, out: q.out, expired: q.expired, wrong: q.wrong,
                optionsShown: q.optionsShown, hasOptions: !!q.options,
                options: isHostView || self.seesOptions(viewer.id) ? q.options : null
            };
            if (isHostView) { v.q.answer = q.answer; v.q.hint = q.hint; }
        }
        return v;
    };

    /* مضيف جديد يبني الحالة من آخر منظور وصله (السؤال الجاري يُلغى). */
    function restore(deps, view, newHostId) {
        var game = create(deps, view.room, view.settings);
        var s = game.s;
        s.phase = view.phase;
        s.stage = view.stage;
        s.grid = view.grid.map(function (c) { return { letter: c.letter, owner: c.owner }; });
        s.turn = view.turn;
        s.seq = view.seq || 0;
        s.rev = view.rev || 0;
        s.locked = view.locked;
        s.players = view.players.map(function (p) {
            return {
                id: p.id, key: p.key, name: p.name, team: p.team, connected: p.id === newHostId,
                ignored: false, ready: p.ready, isHost: p.id === newHostId, hints: p.hints
            };
        }).filter(function (p) { var old = view.players.filter(function (x) { return x.id === p.id; })[0]; return !old.isHost; });
        var me = game.player(newHostId);
        if (me) {
            var cfg = {};
            Object.keys(s.settings).forEach(function (k) { cfg[k] = s.settings[k]; });
            cfg.hostPlay = true;
            cfg.hostTeam = me.team;
            s.settings = sanitizeSettings(cfg);
        }
        s.nextPlayer = 1 + view.players.reduce(function (m, p) { return Math.max(m, parseInt(p.id.slice(1), 10) || 0); }, 0);
        TEAMS.forEach(function (team) {
            var owned = s.grid.filter(function (c) { return c.owner === team; }).length;
            s.banked[team] = view.scores[team] - 10 * owned;
        });
        s.path = view.path || [];
        s.stageWinner = view.stageWinner;
        s.winner = view.winner;
        s.reveal = view.reveal;
        s.history = (view.history || []).slice();
        s.fx = view.fx || { n: 0, name: '' };
        game.note('🔁 انتقلت إدارة المسابقة إلى جهاز جديد');
        game.updatePause();
        return game;
    }

    var api = {
        create: create, restore: restore, Game: Game, sanitizeSettings: sanitizeSettings,
        STAGES: STAGES, TEAM_NAME: TEAM_NAME, STAGE_NAME: STAGE_NAME, ANSWER_MS: ANSWER_MS, MAX_PLAYERS: MAX_PLAYERS
    };

    if (isNode) module.exports = api;
    else root.HG.game = api;
})(typeof window !== 'undefined' ? window : globalThis);
