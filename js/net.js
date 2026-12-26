/* الشبكة فوق PeerJS: المضيف مرجع الحالة، وكل جهاز آخر يرسل أوامر ويستلم منظوره.
   كل رسالة واردة إلى المضيف تُعامل على أنها غير موثوقة. */
(function (root) {
    'use strict';

    var U = root.HG.util;

    var PREFIX = 'huroof2-';
    var PING_MS = 5000;
    var DEAD_MS = 25000;
    var HELLO_MS = 10000;
    var MAX_CONNS = 30;
    var PLAYER_COMMANDS = { pick: 1, buzz: 1, answer: 1, pass: 1, hint: 1, ready: 1, setTeam: 1 };
    var REACTIONS = ['👏', '😄', '🎉'];

    function peerOptions() {
        var extra = root.HG_PEER_OPTIONS || {};
        var out = { debug: 0 };
        Object.keys(extra).forEach(function (k) { out[k] = extra[k]; });
        return out;
    }

    function safeSend(conn, msg) {
        if (conn && conn.open) {
            try { conn.send(msg); } catch (e) { /* القناة أُغلقت للتو */ }
        }
    }

    function str(v, max) { return typeof v === 'string' && v.length <= max ? v : ''; }

    /* ======================= المضيف ======================= */

    /* cb: onStatus(s), onChange(), onEvents(events), onReaction(emoji, name), onLost() */
    function Host(game, cb) {
        this.game = game;
        this.cb = cb;
        this.conns = [];
        this.peer = null;
        this.closed = false;
        this.sentRev = -1;
        this.lastReaction = {};
    }

    Host.prototype.open = function (existingPeer) {
        var self = this;
        this.cb.onStatus('connecting');
        if (existingPeer) {
            this.wirePeer(existingPeer);
            this.cb.onStatus('online');
        } else {
            this.claim(0);
        }
        this.sweeper = setInterval(function () { self.sweep(); }, 2000);
    };

    /* بعد تحديث الصفحة قد يبقى الرمز محجوزاً لدى الخادم لثوانٍ، لذا نعيد المحاولة. */
    Host.prototype.claim = function (attempt) {
        var self = this;
        if (this.closed) return;
        var peer = new root.Peer(PREFIX + this.game.s.room, peerOptions());
        var opened = false;
        peer.on('open', function () {
            if (opened) return;
            opened = true;
            self.wirePeer(peer);
            self.cb.onStatus('online');
        });
        peer.on('error', function (err) {
            if (opened) return;
            peer.destroy();
            if (self.closed) return;
            if (attempt >= 20) { self.cb.onStatus('failed', err && err.type); return; }
            /* غرفة جديدة صادف رمزها رمزاً محجوزاً: نختار رمزاً آخر. */
            var s = self.game.s;
            if (err && err.type === 'unavailable-id' && s.phase === 'lobby' && s.players.every(function (p) { return p.isHost; })) {
                s.room = U.roomCode();
            }
            self.retry = setTimeout(function () { self.claim(attempt + 1); }, Math.min(5000, 1000 + attempt * 500));
        });
    };

    Host.prototype.wirePeer = function (peer) {
        var self = this;
        this.peer = peer;
        peer.on('connection', function (conn) { self.accept(conn); });
        peer.on('open', function () { self.cb.onStatus('online'); });
        peer.on('disconnected', function () {
            if (self.closed) return;
            self.cb.onStatus('reconnecting');
            self.retry = setTimeout(function () {
                if (!self.closed && !peer.destroyed && peer.disconnected) peer.reconnect();
            }, 1500);
        });
        peer.on('error', function (err) {
            if (self.closed) return;
            if (err && err.type === 'unavailable-id') {
                self.cb.onLost();
            } else if (err && (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error')) {
                self.cb.onStatus('reconnecting');
                self.retry = setTimeout(function () {
                    if (!self.closed && !peer.destroyed && peer.disconnected) peer.reconnect();
                }, 4000);
            }
        });
    };

    Host.prototype.accept = function (conn) {
        var self = this;
        if (this.conns.length >= MAX_CONNS) { conn.on('open', function () { conn.close(); }); return; }
        var link = { conn: conn, pid: null, tv: false, seen: Date.now(), since: Date.now(), tokens: 30, filled: Date.now(), rtt: 0 };
        this.conns.push(link);
        conn.on('data', function (msg) { self.receive(link, msg); });
        conn.on('close', function () { self.drop(link); });
        conn.on('error', function () { self.drop(link); });
    };

    Host.prototype.drop = function (link) {
        var i = this.conns.indexOf(link);
        if (i === -1) return;
        this.conns.splice(i, 1);
        try { link.conn.close(); } catch (e) { /* مغلقة */ }
        if (link.pid && !this.conns.some(function (l) { return l.pid === link.pid; })) {
            this.apply({ type: 'disconnect', pid: link.pid }, { role: 'host' });
        }
    };

    Host.prototype.sweep = function () {
        var self = this, now = Date.now();
        /* إن كان جهاز المضيف نفسه نائماً فلا نطرد الجميع عند استيقاظه. */
        if (now - (this.swept || now) > 10000) this.conns.forEach(function (l) { l.seen = now; });
        this.swept = now;
        this.conns.slice().forEach(function (l) {
            if (now - l.seen > DEAD_MS || (!l.pid && !l.tv && now - l.since > HELLO_MS)) self.drop(l);
        });
    };

    Host.prototype.receive = function (link, msg) {
        var now = Date.now();
        link.tokens = Math.min(30, link.tokens + (now - link.filled) / 100);
        link.filled = now;
        if (link.tokens < 1 || !msg || typeof msg !== 'object') return;
        link.tokens -= 1;
        link.seen = now;

        if (msg.t === 'ping') {
            link.rtt = Math.max(0, Math.min(2000, Number(msg.rtt) || 0));
            safeSend(link.conn, { t: 'pong', n: Number(msg.n) || 0, rev: this.game.s.rev });
            return;
        }
        if (msg.t === 'watch' && !link.pid) {
            link.tv = true;
            safeSend(link.conn, { t: 'state', view: this.game.view({ role: 'tv' }) });
            this.cb.onChange();
            return;
        }
        if (msg.t === 'join' && !link.pid && !link.tv) {
            this.handleJoin(link, msg);
            return;
        }
        if (!link.pid) return;
        var actor = { role: 'player', id: link.pid };
        if (msg.t === 'cmd' && msg.cmd && PLAYER_COMMANDS.hasOwnProperty(msg.cmd.type)) {
            var c = msg.cmd;
            var clean = {
                type: c.type,
                seq: typeof c.seq === 'number' ? c.seq : undefined,
                cell: c.cell | 0,
                choice: c.choice | 0,
                team: str(c.team, 6),
                ready: !!c.ready
            };
            this.apply(clean, actor);
        } else if (msg.t === 'react' && REACTIONS.indexOf(msg.emoji) !== -1) {
            var p = this.game.player(link.pid);
            if (p && now - (this.lastReaction[link.pid] || 0) > 1500) {
                this.lastReaction[link.pid] = now;
                this.react(msg.emoji, p.name);
            }
        } else if (msg.t === 'bye') {
            var pid = link.pid;
            link.pid = null;
            this.apply({ type: 'leave' }, { role: 'player', id: pid });
            this.drop(link);
        }
    };

    Host.prototype.handleJoin = function (link, msg) {
        var cid = str(msg.cid, 64);
        if (cid.length < 16) return;
        var res = this.game.join({ key: U.sha256(cid), name: str(msg.name, 60), team: str(msg.team, 6) });
        if (!res.ok) {
            safeSend(link.conn, { t: 'reject', reason: res.error });
            var conn = link.conn;
            setTimeout(function () { try { conn.close(); } catch (e) { /* مغلقة */ } }, 500);
            return;
        }
        var pid = res.player.id;
        /* اتصال أقدم لنفس الجهاز يُستبدل بلا اعتباره انقطاعاً. */
        this.conns.slice().forEach(function (l) {
            if (l !== link && l.pid === pid) {
                l.pid = null;
                safeSend(l.conn, { t: 'reject', reason: 'replaced' });
                setTimeout(function () { try { l.conn.close(); } catch (e) { /* مغلقة */ } }, 500);
            }
        });
        link.pid = pid;
        safeSend(link.conn, { t: 'welcome', pid: pid });
        this.changed();
    };

    Host.prototype.apply = function (cmd, actor) {
        var res = this.game.dispatch(cmd, actor);
        if (res.ok) {
            this.deliver(res.events);
            this.changed();
        }
        return res;
    };

    Host.prototype.deliver = function (events) {
        var self = this;
        (events || []).forEach(function (ev) {
            if (ev.type !== 'hint') return;
            var p = self.game.player(ev.to);
            if (p && p.isHost) self.cb.onEvents([ev]);
            else self.conns.forEach(function (l) {
                if (l.pid === ev.to) safeSend(l.conn, { t: 'hint', text: ev.text, seq: ev.seq });
            });
        });
    };

    /* يرسل لكل جهاز منظوره، ثم يحدّث شاشة المضيف. */
    Host.prototype.changed = function (force) {
        var game = this.game;
        if (force || game.s.rev !== this.sentRev) {
            this.sentRev = game.s.rev;
            var tvView = null;
            this.conns.forEach(function (l) {
                if (l.tv) safeSend(l.conn, { t: 'state', view: tvView || (tvView = game.view({ role: 'tv' })) });
                else if (l.pid) safeSend(l.conn, { t: 'state', view: game.view({ role: 'player', id: l.pid }) });
            });
        }
        this.cb.onChange();
    };

    Host.prototype.react = function (emoji, name) {
        this.conns.forEach(function (l) { if (l.pid || l.tv) safeSend(l.conn, { t: 'react', emoji: emoji, name: name }); });
        this.cb.onReaction(emoji, name);
    };

    Host.prototype.maxRtt = function () {
        return this.conns.reduce(function (m, l) { return l.pid ? Math.max(m, l.rtt) : m; }, 0);
    };

    Host.prototype.watchers = function () {
        return this.conns.filter(function (l) { return l.tv; }).length;
    };

    Host.prototype.destroy = function (announce) {
        var self = this;
        this.closed = true;
        clearInterval(this.sweeper);
        clearTimeout(this.retry);
        if (announce) this.conns.forEach(function (l) { safeSend(l.conn, { t: 'closed' }); });
        setTimeout(function () { if (self.peer) self.peer.destroy(); }, announce ? 400 : 0);
    };

    /* ======================= اللاعب / التلفاز ======================= */

    /* opts: room, hello() , cb: onStatus, onState, onWelcome, onHint, onReaction, onReject, onClosed, onLongOffline */
    function Client(opts) {
        this.o = opts;
        this.peer = null;
        this.conn = null;
        this.dead = false;
        this.online = false;
        this.attempt = 0;
        this.offlineSince = Date.now();
        this.lastSeen = 0;
        this.rtt = 0;
        this.pingN = 0;
        this.pings = {};
    }

    Client.prototype.start = function () {
        var self = this;
        this.connect();
        this.beat = setInterval(function () { self.tick(); }, PING_MS);
        this.watch = setInterval(function () {
            if (!self.dead && !self.online) self.o.cb.onLongOffline(Date.now() - self.offlineSince);
        }, 1000);
    };

    Client.prototype.connect = function () {
        var self = this;
        if (this.dead) return;
        this.teardown();
        this.o.cb.onStatus(this.attempt ? 'reconnecting' : 'connecting');
        var peer = this.peer = new root.Peer(peerOptions());
        var done = false;
        function failed(type) {
            if (done || self.dead || self.peer !== peer) return;
            done = true;
            self.lost(type);
        }
        peer.on('open', function () {
            if (self.peer !== peer || self.dead) return;
            var conn = self.conn = peer.connect(PREFIX + self.o.room, { reliable: true });
            conn.on('open', function () {
                if (self.conn !== conn) return;
                safeSend(conn, self.o.hello());
            });
            conn.on('data', function (msg) { if (self.conn === conn) self.receive(msg); });
            conn.on('close', function () { if (self.conn === conn) failed('closed'); });
            conn.on('error', function () { if (self.conn === conn) failed('error'); });
        });
        peer.on('error', function (err) { if (!self.online) failed(err && err.type); });
        /* مهلة المحاولة الواحدة */
        this.guard = setTimeout(function () { if (!self.online) failed('timeout'); }, 9000);
    };

    Client.prototype.lost = function (type) {
        var self = this;
        if (this.online) this.offlineSince = Date.now();
        this.online = false;
        this.attempt++;
        this.o.cb.onStatus('reconnecting', type);
        clearTimeout(this.retry);
        this.retry = setTimeout(function () { self.connect(); }, Math.min(8000, 800 * Math.pow(2, Math.min(4, this.attempt - 1))));
    };

    Client.prototype.receive = function (msg) {
        if (!msg || typeof msg !== 'object') return;
        this.lastSeen = Date.now();
        var cb = this.o.cb;
        if (msg.t === 'state' && msg.view) {
            if (!this.online) {
                this.online = true;
                this.attempt = 0;
                clearTimeout(this.guard);
                cb.onStatus('online');
            }
            cb.onState(msg.view);
        } else if (msg.t === 'welcome') {
            cb.onWelcome(msg.pid);
        } else if (msg.t === 'pong') {
            if (this.pings[msg.n]) {
                this.rtt = Date.now() - this.pings[msg.n];
                delete this.pings[msg.n];
            }
        } else if (msg.t === 'hint') {
            cb.onHint(msg.text, msg.seq);
        } else if (msg.t === 'react') {
            cb.onReaction(msg.emoji, msg.name);
        } else if (msg.t === 'reject') {
            this.destroy();
            cb.onReject(msg.reason);
        } else if (msg.t === 'closed') {
            this.destroy();
            cb.onClosed();
        }
    };

    Client.prototype.tick = function () {
        if (this.dead || !this.online) return;
        if (Date.now() - this.lastSeen > DEAD_MS) { this.lost('silent'); return; }
        this.pings = {};
        this.pings[++this.pingN] = Date.now();
        safeSend(this.conn, { t: 'ping', n: this.pingN, rtt: this.rtt });
    };

    /* عند العودة إلى التطبيق: تحقق من الاتصال فوراً. */
    Client.prototype.poke = function () {
        if (this.dead) return;
        if (!this.online) { clearTimeout(this.retry); this.connect(); return; }
        if (!this.conn || !this.conn.open) this.lost('closed');
        else this.tick();
    };

    Client.prototype.send = function (msg) {
        if (!this.online) return false;
        safeSend(this.conn, msg);
        return true;
    };

    Client.prototype.teardown = function () {
        clearTimeout(this.guard);
        var peer = this.peer;
        this.peer = null;
        this.conn = null;
        if (peer && !peer.destroyed) peer.destroy();
    };

    Client.prototype.destroy = function () {
        this.dead = true;
        this.online = false;
        clearInterval(this.beat);
        clearInterval(this.watch);
        clearTimeout(this.retry);
        this.teardown();
    };

    Client.prototype.leave = function () {
        var self = this;
        safeSend(this.conn, { t: 'bye' });
        this.dead = true;
        setTimeout(function () { self.destroy(); }, 300);
    };

    /* يحاول حجز رمز الغرفة لتولي الإدارة. ينجح فقط إن لم يعد المضيف مسجلاً. */
    function claimRoom(room, done) {
        var peer = new root.Peer(PREFIX + room, peerOptions());
        var settled = false;
        function finish(ok) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (!ok) peer.destroy();
            done(ok ? peer : null);
        }
        var timer = setTimeout(function () { finish(false); }, 8000);
        peer.on('open', function () { finish(true); });
        peer.on('error', function () { finish(false); });
    }

    root.HG.net = { Host: Host, Client: Client, claimRoom: claimRoom, REACTIONS: REACTIONS };
})(window);
