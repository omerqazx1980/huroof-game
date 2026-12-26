/* أصوات مولّدة بـ WebAudio (بلا ملفات) بمستوى منخفض، وقراءة السؤال بصوت عربي. */
(function (root) {
    'use strict';

    var MUTE_KEY = 'huroof-sound';
    var ctx = null, master = null;
    var muted = false;
    try { muted = root.localStorage.getItem(MUTE_KEY) === 'off'; } catch (e) { /* تخزين محجوب */ }

    /* المتصفحات (وخصوصاً iOS) لا تشغّل الصوت إلا بعد لمسة من المستخدم. */
    function unlock() {
        var AC = root.AudioContext || root.webkitAudioContext;
        if (!AC) return;
        if (!ctx) {
            ctx = new AC();
            master = ctx.createGain();
            master.gain.value = 0.25;
            master.connect(ctx.destination);
        }
        if (ctx.state === 'suspended') ctx.resume();
    }

    function tone(freq, at, dur, type, level) {
        var o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
        o.type = type || 'sine';
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(level || 0.7, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g);
        g.connect(master);
        o.start(t);
        o.stop(t + dur + 0.02);
    }

    var SOUNDS = {
        buzz: [[660, 0, 0.12, 'square', 0.35], [880, 0.12, 0.18, 'square', 0.35]],
        open: [[520, 0, 0.14, 'triangle']],
        correct: [[523, 0, 0.18], [659, 0.12, 0.18], [784, 0.24, 0.3]],
        wrong: [[220, 0, 0.2, 'triangle'], [165, 0.18, 0.3, 'triangle']],
        timeup: [[440, 0, 0.18, 'triangle'], [330, 0.16, 0.18, 'triangle'], [220, 0.32, 0.3, 'triangle']],
        win: [[523, 0, 0.2], [659, 0.16, 0.2], [784, 0.32, 0.2], [1047, 0.48, 0.55]],
        tick: [[1000, 0, 0.06, 'sine', 0.4]]
    };

    function play(name) {
        if (muted || !ctx || !SOUNDS[name]) return;
        SOUNDS[name].forEach(function (s) { tone(s[0], s[1], s[2], s[3], s[4]); });
    }

    function setMuted(value) {
        muted = !!value;
        try { root.localStorage.setItem(MUTE_KEY, muted ? 'off' : 'on'); } catch (e) { /* تخزين محجوب */ }
        if (muted) stopSpeaking();
    }

    function canSpeak() { return !!(root.speechSynthesis && root.SpeechSynthesisUtterance); }

    function stopSpeaking() {
        if (canSpeak()) root.speechSynthesis.cancel();
    }

    /* تعيد false إن لم يتوفر في الجهاز صوت عربي. */
    function speak(text) {
        if (!canSpeak()) return false;
        var voices = root.speechSynthesis.getVoices();
        var arabic = voices.filter(function (v) { return /^ar\b|^ar[-_]/i.test(v.lang); })[0];
        if (voices.length && !arabic) return false;
        stopSpeaking();
        var u = new root.SpeechSynthesisUtterance(text);
        u.lang = arabic ? arabic.lang : 'ar-SA';
        if (arabic) u.voice = arabic;
        u.rate = 0.9;
        root.speechSynthesis.speak(u);
        return true;
    }

    root.HG.audio = {
        unlock: unlock, play: play, speak: speak, canSpeak: canSpeak, stopSpeaking: stopSpeaking,
        setMuted: setMuted, isMuted: function () { return muted; }
    };
})(window);
