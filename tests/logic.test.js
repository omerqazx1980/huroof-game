'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const U = require('../js/util.js');
const R = require('../js/rules.js');
const B = require('../js/bank.js');
const G = require('../js/game.js');

const json = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'questions.json'), 'utf8'));
const bank = B.build(json);

/* ---------- أدوات ---------- */
function seeded(seed) {
    let x = seed;
    return () => ((x = (x * 48271) % 2147483647) / 2147483647);
}

function setup(settings, players = 2) {
    let now = 1000;
    const rnd = seeded(7);
    const used = [];
    const deps = { now: () => now, rnd, pick: (l, s) => B.pick(bank, l, s, used, rnd) };
    const game = G.create(deps, 'ABCD', settings);
    const ids = [];
    for (let i = 0; i < players; i++) {
        const r = game.join({ key: 'k' + i, name: 'ل' + i, team: i % 2 ? 'orange' : 'green' });
        ids.push(r.player.id);
        game.dispatch({ type: 'ready', ready: true }, { role: 'player', id: r.player.id });
    }
    const host = (a) => game.dispatch(a, { role: 'host' });
    const as = (id, a) => game.dispatch(a, { role: 'player', id });
    const wait = (ms) => { now += ms; return game.tick(); };
    return { game, s: game.s, ids, host, as, wait };
}

function playing(settings, players) {
    const t = setup(settings, players);
    assert.ok(t.host({ type: 'start' }).ok);
    return t;
}

/* ---------- أدوات ---------- */
test('letterOf يتجاهل التشكيل و«ال» ويوحّد الألف', () => {
    assert.strictEqual(U.letterOf('القمر'), 'ق');
    assert.strictEqual(U.letterOf('الأنبار'), 'أ');
    assert.strictEqual(U.letterOf('إبراهيم'), 'أ');
    assert.strictEqual(U.letterOf('ألمانيا'), 'أ');
    assert.strictEqual(U.letterOf('أَلْف'), 'أ');
    assert.strictEqual(U.letterOf('الله'), 'أ');
    assert.strictEqual(U.letterOf('هـ'), 'ه');
    assert.strictEqual(U.letterOf('«مُحمد»'), 'م');
});

test('sha256 يطابق تنفيذ Node', () => {
    for (const s of ['', 'abc', 'حروف'.repeat(40), 'x'.repeat(64)]) {
        assert.strictEqual(U.sha256(s), crypto.createHash('sha256').update(s).digest('hex'));
    }
});

test('cleanName يزيل محارف الاتجاه ويقص الطول', () => {
    assert.strictEqual(U.cleanName('  سا\u202Eرة \n  '), 'سارة');
    assert.strictEqual(U.cleanName('x'.repeat(50)).length, 20);
});

/* ---------- اللوحة ---------- */
test('الجوار متبادل', () => {
    for (let i = 0; i < 25; i++) {
        for (const n of R.neighbors(i)) assert.ok(R.neighbors(n).includes(i), `${i} <-> ${n}`);
    }
});

test('لا فوز مزدوج ولا تعادل في عينة من اللوحات الممتلئة', () => {
    const rnd = seeded(99);
    for (let k = 0; k < 20000; k++) {
        const owners = Array.from({ length: 25 }, () => (rnd() < 0.5 ? 'green' : 'orange'));
        const g = !!R.findPath(owners, 'green');
        const o = !!R.findPath(owners, 'orange');
        assert.ok(g !== o, owners.join());
    }
});

/* ---------- بنك الأسئلة ---------- */
test('كل سؤال مفهرس تحت حرف يطابق إجابته', () => {
    for (const stage of B.STAGES) {
        for (const [letter, byType] of Object.entries(bank.index[stage])) {
            for (const [type, items] of Object.entries(byType)) {
                for (const it of items) {
                    assert.strictEqual(U.letterOf(it.answer), letter, `${stage}/${type}: ${it.text} -> ${it.answer}`);
                }
            }
        }
    }
});

test('لكل حرف سؤال في كل مرحلة', () => {
    for (const stage of B.STAGES) {
        for (const letter of U.LETTERS) {
            const q = B.pick(bank, letter, stage, [], seeded(1));
            assert.strictEqual(U.letterOf(q.answer), U.letterOf(letter), `${stage} ${letter}`);
        }
    }
});

test('لا يتكرر سؤال حتى تنفد أسئلة الحرف، ولا يُمسح السجل', () => {
    const used = [];
    const rnd = seeded(5);
    const total = Object.values(bank.index.hard[U.letterOf('ط')]).reduce((n, l) => n + l.length, 0);
    const seen = new Set();
    for (let i = 0; i < total; i++) seen.add(B.pick(bank, 'ط', 'hard', used, rnd).id);
    assert.ok(seen.size >= total - 2, `${seen.size}/${total}`);
    const before = used.length;
    B.pick(bank, 'ط', 'hard', used, rnd);
    assert.strictEqual(used.length, before, 'إعادة التدوير لا تمسح ولا تضخم السجل');
});

test('التلميح لا يكشف الإجابة', () => {
    const rnd = seeded(11);
    for (let i = 0; i < 3000; i++) {
        const stage = B.STAGES[i % B.STAGES.length];
        const q = B.pick(bank, U.LETTERS[i % 28], stage, [], rnd);
        if (!q.generic) assert.ok(!U.stripMarks(q.hint).includes(U.stripMarks(q.answer)) || q.answer.length < 3, `${q.hint} / ${q.answer}`);
        if (q.options) assert.ok(q.options.includes(q.answer));
    }
});

test('البنك الاحتياطي يعمل', () => {
    const ctx = {};
    const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'fallback-bank.js'), 'utf8');
    new Function('window', code)(ctx);
    const fb = B.buildFallback(ctx.HG.FALLBACK);
    for (const letter of U.LETTERS) {
        const q = B.pick(fb, letter, 'medium', [], seeded(2));
        assert.strictEqual(U.letterOf(q.answer), U.letterOf(letter), letter);
    }
});

/* ---------- الانضمام ---------- */
test('الأسماء فريدة والغرفة تُقفل بعد البدء ويعود اللاعب ببصمته', () => {
    const t = setup({}, 2);
    const dup = t.game.join({ key: 'k9', name: 'ل0' });
    assert.strictEqual(dup.player.name, 'ل0 2');
    t.game.dispatch({ type: 'ready', ready: true }, { role: 'player', id: dup.player.id });
    t.host({ type: 'start' });
    assert.strictEqual(t.game.join({ key: 'new', name: 'غريب' }).error, 'locked');
    t.host({ type: 'disconnect', pid: t.ids[0] });
    assert.ok(t.s.paused);
    const back = t.game.join({ key: 'k0', name: 'اسم آخر' });
    assert.strictEqual(back.player.id, t.ids[0]);
    assert.strictEqual(t.s.paused, null);
});

test('المطرود لا يعود', () => {
    const t = playing({});
    t.host({ type: 'kick', pid: t.ids[1] });
    assert.strictEqual(t.game.join({ key: 'k1' }).error, 'banned');
});

test('البدء يشترط العدد والفريقين والجاهزية إلا بالإجبار', () => {
    const t = setup({ mode: '2v2' }, 2);
    assert.strictEqual(t.host({ type: 'start' }).error, 'players');
    assert.ok(t.host({ type: 'start', force: true }).ok);
});

/* ---------- سير السؤال ---------- */
test('الجرس مقفل حتى يفتحه المقدم، وأول ضاغط يأخذه', () => {
    const t = playing({});
    assert.ok(t.host({ type: 'pick', cell: 0 }).ok);
    const seq = t.s.q.seq;
    assert.strictEqual(t.as(t.ids[0], { type: 'buzz', seq }).ok, false);
    t.host({ type: 'openBuzzer' });
    assert.ok(t.as(t.ids[1], { type: 'buzz', seq }).ok);
    assert.strictEqual(t.as(t.ids[0], { type: 'buzz', seq }).ok, false);
    assert.strictEqual(t.s.q.holder.pid, t.ids[1]);
});

test('الإجابة الصحيحة تلوّن الخلية وتبقي الدور للمجيب', () => {
    const t = playing({});
    t.host({ type: 'pick', cell: 4 });
    t.host({ type: 'openBuzzer' });
    t.as(t.ids[1], { type: 'buzz', seq: t.s.q.seq });
    const answer = t.s.q.answer;
    t.host({ type: 'judge', correct: true });
    assert.strictEqual(t.s.grid[4].owner, 'orange');
    assert.strictEqual(t.s.turn, 'orange');
    assert.strictEqual(t.game.score('orange'), 10);
    assert.strictEqual(t.s.reveal.answer, answer);
    assert.strictEqual(t.s.q, null);
});

test('الخطأ يُخرج الفريق، وخطأ الفريقين يمرر الدور', () => {
    const t = playing({ timer: 60 });
    t.host({ type: 'pick', cell: 0 });
    t.host({ type: 'openBuzzer' });
    const seq = t.s.q.seq;
    t.wait(5000);
    t.as(t.ids[0], { type: 'buzz', seq });
    t.wait(3000);
    t.host({ type: 'judge', correct: false });
    assert.strictEqual(t.s.q.out.green, true);
    assert.strictEqual(t.as(t.ids[0], { type: 'buzz', seq }).ok, false, 'لا يعيد الفريق نفسه');
    assert.strictEqual(t.game.timeLeft(), 52000);
    t.as(t.ids[1], { type: 'buzz', seq });
    t.host({ type: 'judge', correct: false });
    assert.strictEqual(t.s.q, null);
    assert.strictEqual(t.s.turn, 'orange');
    assert.strictEqual(t.s.reveal.result, null);
});

test('انتهاء وقت الإجابة: صارم يخرج الفريق، و«تنبيه» ينتظر المقدم', () => {
    const strict = playing({ answerLock: 'strict' });
    strict.host({ type: 'pick', cell: 0 });
    strict.host({ type: 'openBuzzer' });
    strict.as(strict.ids[0], { type: 'buzz', seq: strict.s.q.seq });
    strict.wait(10001);
    assert.strictEqual(strict.s.q.out.green, true);
    assert.strictEqual(strict.s.q.buzzer, 'open');

    const warn = playing({ answerLock: 'warn' });
    warn.host({ type: 'pick', cell: 0 });
    warn.host({ type: 'openBuzzer' });
    warn.as(warn.ids[0], { type: 'buzz', seq: warn.s.q.seq });
    warn.wait(10001);
    assert.strictEqual(warn.s.q.expired, true);
    assert.ok(warn.host({ type: 'judge', correct: true }).ok);
    assert.strictEqual(warn.s.grid[0].owner, 'green');
});

test('انتهاء وقت الدور يمرر الدور', () => {
    const t = playing({ timer: 30 });
    t.host({ type: 'pick', cell: 0 });
    t.host({ type: 'openBuzzer' });
    t.wait(30001);
    assert.strictEqual(t.s.q, null);
    assert.strictEqual(t.s.turn, 'orange');
});

test('الانقطاع يجمد المؤقت والعودة تكمله', () => {
    const t = playing({ timer: 30 });
    t.host({ type: 'pick', cell: 0 });
    t.host({ type: 'openBuzzer' });
    t.wait(10000);
    t.host({ type: 'disconnect', pid: t.ids[1] });
    assert.strictEqual(t.wait(60000), false);
    assert.strictEqual(t.game.timeLeft(), 20000);
    t.game.join({ key: 'k1' });
    assert.strictEqual(t.game.timeLeft(), 20000);
    t.wait(20001);
    assert.strictEqual(t.s.q, null);
});

test('المنظور لا يسرّب الإجابة ولا الخيارات ولا التلميح', () => {
    const t = playing({ level: 'hard', answerMode: 'verbal' });
    let cell = 0;
    do { if (t.s.q) t.host({ type: 'pass' }); t.host({ type: 'pick', cell: cell++ }); } while (!t.s.q.options);
    for (const viewer of [{ role: 'player', id: t.ids[0] }, { role: 'tv' }]) {
        const v = t.game.view(viewer);
        assert.strictEqual(v.q.answer, undefined);
        assert.strictEqual(v.q.hint, undefined);
        assert.strictEqual(v.q.options, null);
    }
    assert.strictEqual(t.game.view({ role: 'host' }).q.answer, t.s.q.answer);
    t.host({ type: 'revealOptions' });
    assert.ok(t.game.view({ role: 'tv' }).q.options.length > 1);
});

test('وضع الاختيارات: يراها صاحب الجرس وحده ويُحكم آلياً', () => {
    const t = playing({ answerMode: 'choices' });
    let cell = 0;
    do { if (t.s.q) t.host({ type: 'pass' }); t.host({ type: 'pick', cell: cell++ }); } while (!t.s.q.options);
    t.host({ type: 'openBuzzer' });
    const seq = t.s.q.seq;
    t.as(t.ids[0], { type: 'buzz', seq });
    assert.ok(t.game.view({ role: 'player', id: t.ids[0] }).q.options);
    assert.strictEqual(t.game.view({ role: 'player', id: t.ids[1] }).q.options, null);
    assert.strictEqual(t.as(t.ids[1], { type: 'answer', seq, choice: 0 }).ok, false);
    const right = t.s.q.options.indexOf(t.s.q.answer);
    assert.ok(t.as(t.ids[0], { type: 'answer', seq, choice: right }).ok);
    assert.strictEqual(t.s.grid[cell - 1].owner, 'green');
});

test('اللاعب لا ينفذ أوامر المقدم ولا يختار خارج دوره', () => {
    const t = playing({});
    for (const type of ['judge', 'award', 'setOwner', 'adjustScore', 'undo', 'rematch', 'set', 'kick']) {
        assert.strictEqual(t.as(t.ids[0], { type }).error, 'forbidden', type);
    }
    assert.strictEqual(t.as(t.ids[1], { type: 'pick', cell: 0 }).error, 'turn');
    assert.ok(t.as(t.ids[0], { type: 'pick', cell: 0 }).ok);
    assert.strictEqual(t.host({ type: '__proto__' }).error, 'unknown');
});

/* ---------- المراحل والفوز ---------- */
test('خط كامل ينهي المرحلة ثم تنتهي المسابقة في مرحلة الخبراء', () => {
    const t = playing({ level: 'hard' });
    const path = [5, 11, 16, 22];
    assert.deepStrictEqual(R.findPath(Array.from({ length: 25 }, (_, i) => (path.includes(i) ? 'green' : null)), 'green'), path);
    for (const c of path) t.host({ type: 'setOwner', cell: c, owner: 'green' });
    assert.strictEqual(t.s.phase, 'stageEnd');
    const score = t.game.score('green');
    assert.ok(t.host({ type: 'nextStage' }).ok);
    assert.strictEqual(t.s.stage, 'expert');
    assert.strictEqual(t.game.score('green'), score, 'النقاط تنتقل بين المراحل');
    for (const c of path) t.host({ type: 'setOwner', cell: c, owner: 'green' });
    assert.strictEqual(t.s.phase, 'gameOver');
    assert.strictEqual(t.s.winner, 'green');
    assert.ok(t.host({ type: 'undo' }).ok);
    assert.strictEqual(t.s.phase, 'playing');
    assert.ok(t.host({ type: 'rematch' }).ok);
    assert.strictEqual(t.game.score('green'), 0);
    assert.strictEqual(t.s.stage, 'hard');
});

test('التراجع يبقي التعديل اليدوي للنقاط', () => {
    const t = playing({});
    t.host({ type: 'setOwner', cell: 0, owner: 'green' });
    t.host({ type: 'adjustScore', team: 'green', delta: 5 });
    t.host({ type: 'undo' });
    assert.strictEqual(t.game.score('green'), 5);
    t.host({ type: 'adjustScore', team: 'green', delta: -100 });
    assert.strictEqual(t.game.score('green'), 0);
});

test('تغيير المستوى أثناء اللعب لا يغيّر مستوى بداية المباراة القادمة', () => {
    const t = playing({ level: 'medium' });
    assert.ok(t.host({ type: 'set', key: 'level', value: 'expert' }).ok);
    assert.strictEqual(t.s.stage, 'expert');
    t.host({ type: 'rematch' });
    assert.strictEqual(t.s.stage, 'medium');
    for (const c of [5, 11, 16, 22]) t.host({ type: 'setOwner', cell: c, owner: 'green' });
    assert.strictEqual(t.host({ type: 'set', key: 'level', value: 'hard' }).error, 'phase');
});

/* ---------- فردي ---------- */
test('الوضع الفردي: محاولتان ثم تنكشف الإجابة', () => {
    const t = setup({ mode: 'solo', timer: 0 }, 0);
    const me = t.game.join({ key: 'host', name: 'أنا', team: 'green', isHost: true }).player;
    assert.ok(t.host({ type: 'start' }).ok);
    t.host({ type: 'pick', cell: 0 });
    assert.strictEqual(t.s.q.holder.pid, me.id);
    assert.strictEqual(t.s.timer, null);
    t.host({ type: 'judge', correct: false });
    assert.ok(t.s.q);
    t.host({ type: 'judge', correct: false });
    assert.strictEqual(t.s.q, null);
    assert.strictEqual(t.s.turn, 'green');
});

/* ---------- انتقال المضيف ---------- */
test('المضيف الجديد يستعيد اللوحة والنقاط ويتحقق من العائدين', () => {
    const t = playing({ level: 'medium' }, 3);
    t.host({ type: 'setOwner', cell: 3, owner: 'orange' });
    t.host({ type: 'adjustScore', team: 'green', delta: 5 });
    const view = t.game.view({ role: 'player', id: t.ids[1] });
    const used = [];
    const next = G.restore({ now: () => 0, rnd: seeded(3), pick: (l, s) => B.pick(bank, l, s, used, seeded(4)) }, view, t.ids[1]);
    assert.deepStrictEqual(next.s.grid, view.grid);
    assert.strictEqual(next.score('orange'), 10);
    assert.strictEqual(next.score('green'), 5);
    assert.strictEqual(next.hostPlayer().id, t.ids[1]);
    assert.ok(next.s.paused, 'ينتظر البقية');
    assert.strictEqual(next.join({ key: 'k0' }).player.id, t.ids[0]);
    assert.strictEqual(next.join({ key: 'k2' }).player.id, t.ids[2]);
    assert.strictEqual(next.s.paused, null);
    assert.ok(next.dispatch({ type: 'pick', cell: 0 }, { role: 'host' }).ok);
});
