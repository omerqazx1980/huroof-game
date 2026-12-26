/* بنك الأسئلة: فهرسة حسب (المرحلة، الحرف، النوع) واختيار بلا تكرار. */
(function (root) {
    'use strict';

    var isNode = typeof module !== 'undefined' && module.exports;
    var U = isNode ? require('./util.js') : root.HG.util;

    var STAGES = ['medium', 'hard', 'expert'];

    /* أوزان الأنواع في كل مرحلة، ثم سلسلة البدائل عند نفاد الحرف. */
    var MIX = {
        medium: [['quiz', 55], ['synonyms', 15], ['riddle', 10], ['whoami', 10], ['proverb', 10]],
        hard: [['letter_quiz', 30], ['riddle', 20], ['whoami', 20], ['proverb', 20], ['quiz', 10]],
        expert: [['letter_quiz', 48], ['riddle', 14], ['whoami', 14], ['proverb', 14], ['quiz', 10]]
    };
    var BACKUP = {
        medium: ['letter_quiz', 'word'],
        hard: ['word'],
        expert: ['word']
    };
    var SECTIONS = { quiz: 'quiz', synonyms: 'synonyms', proverb: 'proverbs', whoami: 'whoami', riddle: 'riddles' };
    var MIN_WORD_LEN = { medium: 5, hard: 5, expert: 5 };

    function emptyBank(source, version) {
        var index = {};
        STAGES.forEach(function (s) { index[s] = {}; });
        return { source: source, version: version, index: index, count: 0 };
    }

    function add(bank, stage, type, letter, item) {
        if (!letter) return;
        var byLetter = bank.index[stage][letter] || (bank.index[stage][letter] = {});
        (byLetter[type] || (byLetter[type] = [])).push(item);
        bank.count++;
    }

    function makeItem(type, text, answer, options, hint, generic) {
        return {
            id: U.hash32(type + '|' + text + '|' + answer),
            type: type, text: text, answer: answer,
            options: options || null, hint: hint || '', generic: !!generic
        };
    }

    function isText(x) { return typeof x === 'string' && x.trim() !== ''; }

    function choiceItem(type, raw) {
        if (!raw || !isText(raw.q) || !Array.isArray(raw.options)) return null;
        var answer = raw.options[raw.answer];
        if (!isText(answer) || raw.options.length < 2) return null;
        return makeItem(type, raw.q, answer, raw.options.slice(), raw.hint);
    }

    function wordPrompt(letter, minLen) {
        return 'اذكر كلمة تبدأ بحرف ' + letter + (minLen ? ' من ' + minLen + ' أحرف على الأقل' : '');
    }

    function addWords(bank, words) {
        STAGES.forEach(function (stage) {
            var byLetter = (words && words[stage]) || {};
            Object.keys(byLetter).forEach(function (letter) {
                var list = (byLetter[letter] || []).filter(isText);
                var min = MIN_WORD_LEN[stage];
                var long = list.filter(function (w) { return U.stripMarks(w).length >= min; });
                var use = long.length ? long : list;
                use.forEach(function (w) {
                    add(bank, stage, 'word', U.letterOf(letter),
                        makeItem('word', wordPrompt(letter, long.length ? min : 0), w, null, '', true));
                });
            });
        });
    }

    /* يبني البنك من questions.json. يرمي خطأً إن لم يصلح الملف. */
    function build(json) {
        var sections = json && (json.sections || json);
        if (!sections || typeof sections !== 'object' || !sections.quiz) throw new Error('bank: unexpected format');
        var bank = emptyBank('file', String((json.meta && json.meta.version) || ''));

        Object.keys(SECTIONS).forEach(function (type) {
            var sec = sections[SECTIONS[type]] || {};
            STAGES.forEach(function (stage) {
                (sec[stage] || []).forEach(function (raw) {
                    var item = null;
                    if (type === 'riddle') {
                        if (raw && isText(raw.q) && isText(raw.answer)) item = makeItem(type, raw.q, raw.answer, null, raw.hint);
                    } else {
                        item = choiceItem(type, raw);
                    }
                    if (item) add(bank, stage, type, U.letterOf(item.answer), item);
                });
            });
        });

        var lq = sections.letter_quiz || {};
        Object.keys(lq).forEach(function (letter) {
            (lq[letter] || []).forEach(function (raw) {
                var item = choiceItem('letter_quiz', raw);
                if (!item) return;
                var real = U.letterOf(item.answer);
                STAGES.forEach(function (stage) { add(bank, stage, 'letter_quiz', real, item); });
            });
        });

        addWords(bank, sections.words);
        if (!bank.count) throw new Error('bank: empty');
        return bank;
    }

    /* البنك الاحتياطي المضمّن: {حرف: {'15-20': [{q,a}], ...}} */
    function buildFallback(data) {
        var bank = emptyBank('fallback', 'مضمّن');
        var ages = { medium: '15-20', hard: '20-25', expert: '25-50' };
        Object.keys(data || {}).forEach(function (letter) {
            var key = U.letterOf(letter);
            STAGES.forEach(function (stage) {
                (data[letter][ages[stage]] || []).forEach(function (raw) {
                    if (U.letterOf(raw.a) !== key) return;
                    add(bank, stage, 'open', key, makeItem('open', raw.q, raw.a, null, ''));
                });
            });
        });
        return bank;
    }

    function makeHint(item, rnd) {
        if (item.generic) return 'أي كلمة صحيحة تبدأ بالحرف مقبولة';
        var plain = U.stripMarks(item.answer);
        if (item.hint && U.stripMarks(item.hint).indexOf(plain) === -1) return item.hint;
        if (item.options) {
            var wrong = item.options.filter(function (o) { return o !== item.answer; });
            return '«' + wrong[Math.floor(rnd() * wrong.length)] + '» ليست الإجابة';
        }
        return 'آخر حرف في الإجابة: ' + plain.charAt(plain.length - 1);
    }

    function prepare(item, rnd) {
        return {
            id: item.id, type: item.type, text: item.text, answer: item.answer,
            options: item.options ? U.shuffle(item.options, rnd) : null,
            hint: makeHint(item, rnd), generic: item.generic
        };
    }

    function weighted(mix, rnd) {
        var total = mix.reduce(function (s, m) { return s + m[1]; }, 0);
        var roll = rnd() * total;
        for (var i = 0; i < mix.length; i++) {
            roll -= mix[i][1];
            if (roll < 0) return mix[i][0];
        }
        return mix[0][0];
    }

    /* used: مصفوفة معرّفات الأسئلة المستعملة (الأقدم أولاً)، وتُحدَّث في مكانها.
       عند نفاد كل أسئلة الحرف يُعاد أقدمها استعمالاً فقط، دون مسح السجل. */
    function pick(bank, letter, stage, used, rnd) {
        rnd = rnd || Math.random;
        var key = U.letterOf(letter);
        var byType = (bank.index[stage] || {})[key] || {};
        var mix = MIX[stage] || MIX.medium;
        var first = weighted(mix, rnd);
        var order = [first];
        U.shuffle(mix.map(function (m) { return m[0]; }), rnd).forEach(function (t) {
            if (t !== first) order.push(t);
        });
        order = order.concat(BACKUP[stage] || ['word'], ['open']);

        var seen = {};
        used.forEach(function (id, i) { seen[id] = i + 1; });

        var chosen = null;
        for (var i = 0; i < order.length && !chosen; i++) {
            var fresh = (byType[order[i]] || []).filter(function (it) { return !seen[it.id]; });
            if (fresh.length) chosen = fresh[Math.floor(rnd() * fresh.length)];
        }
        if (!chosen) {
            Object.keys(byType).forEach(function (t) {
                byType[t].forEach(function (it) {
                    if (!chosen || seen[it.id] < seen[chosen.id]) chosen = it;
                });
            });
        }
        if (!chosen) {
            chosen = makeItem('word', wordPrompt(letter, 0), 'أي كلمة تبدأ بحرف ' + letter, null, '', true);
        }

        var at = used.indexOf(chosen.id);
        if (at !== -1) used.splice(at, 1);
        used.push(chosen.id);
        if (used.length > 6000) used.splice(0, used.length - 6000);
        return prepare(chosen, rnd);
    }

    var api = { STAGES: STAGES, MIX: MIX, build: build, buildFallback: buildFallback, pick: pick };

    if (isNode) module.exports = api;
    else root.HG.bank = api;
})(typeof window !== 'undefined' ? window : globalThis);
