// =====================================================================
// وَصْل برو (Wasl Pro) — محرك الخادم الخلفي بلغة JavaScript خالصة (GitHub Pages)
// يدعم:
//   1. المزامنة السحابية الفورية عبر Firebase Realtime Database REST API (رابط واحد فقط!)
//   2. التخزين المحلي المتقدم IndexedDB + BroadcastChannel (تلقائياً عند عدم ضبط الرابط)
//   3. تشفير الرسائل بـ AES-GCM + تشفير كلمات المرور بـ PBKDF2-SHA256
//   4. إعدادات المجموعات الكاملة + الرد والإعجاب وإعادة المشاركة للحالات
// =====================================================================

window.Wasl = window.Wasl || {};

(function () {
    'use strict';

    const AVATAR_COLORS = [
        '#2563eb', '#ea580c', '#0284c7', '#7c3aed',
        '#0d9488', '#d97706', '#e11d48', '#4f46e5'
    ];
    const MAX_UPLOAD_BYTES = 18 * 1024 * 1024;
    const ONLINE_WINDOW_MS = 25000;

    // -----------------------------------------------------------------
    // Security, Password Hashing (PBKDF2-SHA256) & Message Encryption (AES-GCM)
    // -----------------------------------------------------------------
    function nowTs() {
        return Math.floor(Date.now() / 1000);
    }

    function cleanUsername(raw) {
        return String(raw || '').trim().replace(/^@+/, '').toLowerCase();
    }

    function validUsername(u) {
        return /^[a-z0-9_.]{3,24}$/.test(u);
    }

    function bytesToHex(bytes) {
        return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }

    function bytesToB64(bytes) {
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin);
    }

    function b64ToBytes(b64) {
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    function newToken(byteLen = 24) {
        const arr = new Uint8Array(byteLen);
        crypto.getRandomValues(arr);
        return bytesToHex(arr);
    }

    let _aesKeyPromise = null;
    function getAesKey() {
        if (_aesKeyPromise) return _aesKeyPromise;
        _aesKeyPromise = (async () => {
            if (!window.crypto || !window.crypto.subtle) return null;
            const enc = new TextEncoder();
            const seed = 'wasl-pro-e2e-v2:' + (getCloudDbUrl() || 'local-vault');
            const hash = await crypto.subtle.digest('SHA-256', enc.encode(seed));
            return await crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
        })();
        return _aesKeyPromise;
    }

    async function encryptText(plaintext) {
        if (!plaintext) return '';
        if (plaintext.startsWith('enc1:')) return plaintext;
        try {
            const key = await getAesKey();
            if (!key) return plaintext;
            const iv = new Uint8Array(12);
            crypto.getRandomValues(iv);
            const pt = new TextEncoder().encode(plaintext);
            const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt));
            const combined = new Uint8Array(iv.length + ct.length);
            combined.set(iv, 0);
            combined.set(ct, iv.length);
            return 'enc1:' + bytesToB64(combined);
        } catch (_) {
            return plaintext;
        }
    }

    async function decryptText(stored) {
        if (!stored || !stored.startsWith('enc1:')) return stored || '';
        try {
            const key = await getAesKey();
            if (!key) return stored;
            const raw = b64ToBytes(stored.slice(5));
            const iv = raw.slice(0, 12);
            const ct = raw.slice(12);
            const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
            return new TextDecoder().decode(pt);
        } catch (_) {
            return stored;
        }
    }

    async function pbkdf2Hex(password, salt) {
        if (window.crypto && window.crypto.subtle) {
            const enc = new TextEncoder();
            const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveBits']);
            const bits = await crypto.subtle.deriveBits(
                { name: 'PBKDF2', salt: enc.encode(salt), iterations: 120000, hash: 'SHA-256' },
                keyMaterial,
                256
            );
            return bytesToHex(new Uint8Array(bits));
        }
        let h = 2166136261;
        const s = salt + ':' + password;
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return ('00000000' + (h >>> 0).toString(16)).slice(-8).repeat(8);
    }

    async function hashPassword(password, salt = null) {
        const s = salt || newToken(16);
        const h = await pbkdf2Hex(password, s);
        return { hash: h, salt: s };
    }

    async function verifyPassword(password, expectedHash, salt) {
        const h = await pbkdf2Hex(password, salt);
        if (h.length !== expectedHash.length) return false;
        let diff = 0;
        for (let i = 0; i < h.length; i++) diff |= h.charCodeAt(i) ^ expectedHash.charCodeAt(i);
        return diff === 0;
    }

    function httpError(message, status = 400) {
        const err = new Error(message);
        err.status = status;
        return err;
    }

    // -----------------------------------------------------------------
    // Resolve Cloud Database URL (config file, URL ?db=, or localStorage)
    // -----------------------------------------------------------------
    function normalizeDbUrl(raw) {
        let u = String(raw || '').trim();
        if (!u) return '';
        u = u.replace(/\/+$/, '');
        if (!/^https:\/\/.+/.test(u)) return '';
        return u;
    }

    function getCloudDbUrl() {
        try {
            const params = new URLSearchParams(window.location.search || '');
            const qDb = normalizeDbUrl(params.get('db'));
            if (qDb) {
                localStorage.setItem('wasl_cloud_db_url', qDb);
                return qDb;
            }
        } catch (_) {}
        const fromConfig = normalizeDbUrl(window.WASL_CLOUD_DB_URL || (window.WASL_FIREBASE_CONFIG && window.WASL_FIREBASE_CONFIG.databaseURL));
        if (fromConfig) return fromConfig;
        try {
            return normalizeDbUrl(localStorage.getItem('wasl_cloud_db_url') || '');
        } catch (_) {
            return '';
        }
    }

    // -----------------------------------------------------------------
    // Driver 1: Firebase Realtime Database REST API (Works on GitHub Pages!)
    // -----------------------------------------------------------------
    function createCloudRestDriver(baseUrl) {
        const PREFIX = 'wasl_v2';
        const onlineCache = new Map();

        function endpoint(path) {
            const clean = String(path || '').replace(/^\/+|\/+$/g, '');
            return `${baseUrl}/${PREFIX}/${clean}.json`;
        }

        async function fbFetch(path, method = 'GET', data = undefined) {
            const opts = { method, cache: 'no-store' };
            if (data !== undefined) {
                opts.headers = { 'Content-Type': 'application/json' };
                opts.body = JSON.stringify(data);
            }
            const res = await fetch(endpoint(path), opts);
            if (!res.ok) {
                const txt = await res.text().catch(() => '');
                throw httpError(
                    res.status === 401 || res.status === 403
                        ? 'تعذّر الوصول لقاعدة البيانات السحابية — تأكد من تفعيل وضع الاختبار (Test mode) في قواعد Firebase.'
                        : `خطأ في الاتصال بالسيرفر السحابي (${res.status}) ${txt.slice(0, 60)}`,
                    res.status
                );
            }
            return await res.json();
        }

        return {
            mode: 'cloud',
            url: baseUrl,
            async init() {},
            async nextId(name) {
                // Generate unique monotonic integer ID safe across concurrent devices
                const cur = (await this.get(`counters/${name}`)) || 0;
                const next = Math.max(Number(cur) + 1, Math.floor(Date.now() % 100000000) * 10 + Math.floor(Math.random() * 9));
                await this.set(`counters/${name}`, next);
                return next;
            },
            async get(path) {
                return await fbFetch(path, 'GET');
            },
            async set(path, val) {
                if (val === null) {
                    await fbFetch(path, 'DELETE');
                } else {
                    await fbFetch(path, 'PUT', val);
                }
            },
            async update(path, patch) {
                await fbFetch(path, 'PATCH', patch);
                return await this.get(path);
            },
            isOnline(uid) {
                const ts = onlineCache.get(Number(uid)) || 0;
                return (Date.now() - ts) <= ONLINE_WINDOW_MS;
            },
            async touchOnline(uid) {
                const now = Date.now();
                onlineCache.set(Number(uid), now);
                fbFetch(`online/${uid}`, 'PUT', now).catch(() => {});
            },
            async refreshOnlineMap() {
                const all = (await fbFetch('online', 'GET').catch(() => null)) || {};
                onlineCache.clear();
                for (const [k, v] of Object.entries(all)) {
                    onlineCache.set(Number(k), Number(v) || 0);
                }
            },
            push(userIds, eventName, payload) {
                const targets = [...new Set((userIds || []).map(Number).filter(Boolean))];
                const ts = Date.now();
                for (const uid of targets) {
                    const evId = `${ts}_${Math.random().toString(36).slice(2, 8)}`;
                    fbFetch(`events/${uid}/${evId}`, 'PUT', {
                        id: evId,
                        type: eventName,
                        payload: payload || {},
                        ts
                    }).catch(() => {});
                }
            },
            subscribe(uid, fn) {
                uid = Number(uid);
                let stopped = false;
                let since = Date.now() - 1500;
                const seen = new Set();
                let timer = null;

                const poll = async () => {
                    if (stopped) return;
                    try {
                        this.touchOnline(uid);
                        await this.refreshOnlineMap();
                        const evObj = (await fbFetch(`events/${uid}`, 'GET')) || {};
                        const entries = Object.entries(evObj).sort((a, b) => (a[1]?.ts || 0) - (b[1]?.ts || 0));
                        const now = Date.now();
                        for (const [key, ev] of entries) {
                            if (!ev || !ev.type) continue;
                            if ((now - (ev.ts || 0)) > 90000) {
                                fbFetch(`events/${uid}/${key}`, 'DELETE').catch(() => {});
                                continue;
                            }
                            if ((ev.ts || 0) >= since && !seen.has(key)) {
                                seen.add(key);
                                if (ev.ts > since) since = ev.ts;
                                fn(ev.type, ev.payload || {});
                            }
                        }
                    } catch (_) {}
                    if (!stopped) {
                        timer = setTimeout(poll, document.hidden ? 4500 : 1800);
                    }
                };

                poll();
                return () => {
                    stopped = true;
                    if (timer) clearTimeout(timer);
                    fbFetch(`online/${uid}`, 'DELETE').catch(() => {});
                };
            }
        };
    }

    // -----------------------------------------------------------------
    // Driver 2: Local IndexedDB + BroadcastChannel Fallback
    // -----------------------------------------------------------------
    function createLocalDriver() {
        const DB_NAME = 'wasl_pro_gh_local_db';
        const STORE_NAME = 'wasl_store';
        const DATA_KEY = 'root_v2';
        let dbPromise = null;
        let cache = null;
        let writeChain = Promise.resolve();
        const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('wasl_pro_gh_events') : null;
        const localSubscribers = new Map();
        const onlineSet = new Set();

        function defaultData() {
            return {
                counters: { user: 0, chat: 0, msg: 0, status: 0 },
                users: {}, usernames: {}, sessions: {}, chats: {},
                chat_members: {}, user_chats: {}, messages: {}, msg_chat: {},
                reactions: {}, starred: {}, statuses: {}, status_likes: {}
            };
        }

        function openDB() {
            if (dbPromise) return dbPromise;
            dbPromise = new Promise((resolve) => {
                if (!window.indexedDB) return resolve(null);
                const req = indexedDB.open(DB_NAME, 1);
                req.onupgradeneeded = () => {
                    if (!req.result.objectStoreNames.contains(STORE_NAME)) {
                        req.result.createObjectStore(STORE_NAME);
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
            });
            return dbPromise;
        }

        async function loadRoot() {
            if (cache) return cache;
            const db = await openDB();
            if (db) {
                const loaded = await new Promise((resolve) => {
                    const tx = db.transaction(STORE_NAME, 'readonly');
                    const req = tx.objectStore(STORE_NAME).get(DATA_KEY);
                    req.onsuccess = () => resolve(req.result || null);
                    req.onerror = () => resolve(null);
                });
                if (loaded) { cache = loaded; return cache; }
            }
            cache = defaultData();
            return cache;
        }

        async function saveRoot(root) {
            cache = root;
            writeChain = writeChain.then(async () => {
                const db = await openDB();
                if (db) {
                    await new Promise((resolve) => {
                        const tx = db.transaction(STORE_NAME, 'readwrite');
                        tx.objectStore(STORE_NAME).put(root, DATA_KEY);
                        tx.oncomplete = () => resolve();
                        tx.onerror = () => resolve();
                    });
                }
            });
            await writeChain;
        }

        if (bc) {
            bc.onmessage = (e) => {
                const msg = e.data;
                if (!msg) return;
                if (msg.kind === 'sync_invalidate') { cache = null; return; }
                if (msg.kind === 'event' && Array.isArray(msg.targets)) {
                    for (const uid of msg.targets) {
                        const subs = localSubscribers.get(uid);
                        if (subs) subs.forEach(fn => fn(msg.event, msg.payload));
                    }
                }
            };
        }

        return {
            mode: 'local',
            url: '',
            async init() { await loadRoot(); },
            async nextId(name) {
                const root = await loadRoot();
                root.counters[name] = (root.counters[name] || 0) + 1;
                await saveRoot(root);
                return root.counters[name];
            },
            async get(path) {
                const root = await loadRoot();
                const parts = path.split('/').filter(Boolean);
                let cur = root;
                for (const p of parts) {
                    if (cur == null || typeof cur !== 'object') return null;
                    cur = cur[p];
                }
                return cur === undefined ? null : JSON.parse(JSON.stringify(cur));
            },
            async set(path, val) {
                const root = await loadRoot();
                const parts = path.split('/').filter(Boolean);
                let cur = root;
                for (let i = 0; i < parts.length - 1; i++) {
                    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
                    cur = cur[parts[i]];
                }
                const last = parts[parts.length - 1];
                if (val === null) delete cur[last];
                else cur[last] = JSON.parse(JSON.stringify(val));
                await saveRoot(root);
                if (bc) bc.postMessage({ kind: 'sync_invalidate' });
            },
            async update(path, patch) {
                const existing = (await this.get(path)) || {};
                const merged = Object.assign({}, existing, patch);
                await this.set(path, merged);
                return merged;
            },
            isOnline(uid) {
                return onlineSet.has(Number(uid)) || localSubscribers.has(Number(uid));
            },
            async touchOnline(uid) { onlineSet.add(Number(uid)); },
            async refreshOnlineMap() {},
            push(userIds, eventName, payload) {
                const targets = [...new Set((userIds || []).map(Number))];
                for (const uid of targets) {
                    const subs = localSubscribers.get(uid);
                    if (subs) subs.forEach(fn => fn(eventName, payload));
                }
                if (bc) bc.postMessage({ kind: 'event', targets, event: eventName, payload });
            },
            subscribe(uid, fn) {
                uid = Number(uid);
                if (!localSubscribers.has(uid)) localSubscribers.set(uid, new Set());
                localSubscribers.get(uid).add(fn);
                onlineSet.add(uid);
                return () => {
                    const s = localSubscribers.get(uid);
                    if (s) {
                        s.delete(fn);
                        if (s.size === 0) {
                            localSubscribers.delete(uid);
                            onlineSet.delete(uid);
                        }
                    }
                };
            }
        };
    }

    let cloudUrl = getCloudDbUrl();
    let store = cloudUrl ? createCloudRestDriver(cloudUrl) : createLocalDriver();

    function setCloudDbUrl(newUrl) {
        const clean = normalizeDbUrl(newUrl);
        try {
            if (clean) localStorage.setItem('wasl_cloud_db_url', clean);
            else localStorage.removeItem('wasl_cloud_db_url');
        } catch (_) {}
        cloudUrl = clean;
        _aesKeyPromise = null;
        store = cloudUrl ? createCloudRestDriver(cloudUrl) : createLocalDriver();
        Wasl.backend.mode = store.mode;
        Wasl.backend.cloudUrl = cloudUrl;
        return store.mode;
    }

    // -----------------------------------------------------------------
    // Domain Helpers
    // -----------------------------------------------------------------
    function userPublic(u) {
        if (!u) return null;
        return {
            id: Number(u.id),
            username: u.username,
            display_name: u.display_name,
            bio: u.bio || 'مرحباً، أنا أستخدم تطبيق وَصْل!',
            avatar_url: u.avatar_url || '',
            avatar_color: u.avatar_color || '#00a884',
            last_seen: u.last_seen || 0,
            online: store.isOnline(u.id)
        };
    }

    async function getAuthUser(token) {
        if (!token) return null;
        const sess = await store.get(`sessions/${token}`);
        if (!sess || !sess.user_id) return null;
        return await store.get(`users/${sess.user_id}`);
    }

    async function getChatMembersMap(chatId) {
        return (await store.get(`chat_members/${chatId}`)) || {};
    }

    async function getChatMemberIds(chatId) {
        return Object.keys(await getChatMembersMap(chatId)).map(Number);
    }

    async function getContactIds(uid) {
        const uChats = (await store.get(`user_chats/${uid}`)) || {};
        const ids = new Set([Number(uid)]);
        for (const cid of Object.keys(uChats)) {
            const mIds = await getChatMemberIds(cid);
            for (const m of mIds) ids.add(m);
        }
        return Array.from(ids);
    }

    async function formatMessage(msg, currentUserId, membersMap = null) {
        const mid = Number(msg.id);
        const sender = await store.get(`users/${msg.sender_id}`);
        const rxMap = (await store.get(`reactions/${mid}`)) || {};
        const reactions = {};
        let my_reaction = null;
        for (const [ruid, emoji] of Object.entries(rxMap)) {
            reactions[emoji] = (reactions[emoji] || 0) + 1;
            if (Number(ruid) === Number(currentUserId)) my_reaction = emoji;
        }

        const starredVal = await store.get(`starred/${currentUserId}/${mid}`);
        const starred = starredVal !== null;

        let reply_to = null;
        if (msg.reply_to_id) {
            const rMsg = await store.get(`messages/${msg.chat_id}/${msg.reply_to_id}`);
            if (rMsg) {
                const rSender = await store.get(`users/${rMsg.sender_id}`);
                reply_to = {
                    id: Number(rMsg.id),
                    sender_name: rSender ? rSender.display_name : 'مستخدم',
                    msg_type: rMsg.msg_type || 'text',
                    content: rMsg.deleted ? 'تم حذف هذه الرسالة' : await decryptText(rMsg.content || '')
                };
            }
        }

        const mMap = membersMap || (await getChatMembersMap(msg.chat_id));
        let is_read = false;
        for (const [muid, mData] of Object.entries(mMap)) {
            if (Number(muid) !== Number(msg.sender_id) && (mData.last_read_msg_id || 0) >= mid) {
                is_read = true;
                break;
            }
        }

        return {
            id: mid,
            chat_id: Number(msg.chat_id),
            sender_id: Number(msg.sender_id),
            sender_name: sender ? sender.display_name : 'مستخدم',
            sender_username: sender ? sender.username : '',
            sender_color: sender ? sender.avatar_color : '#2563eb',
            msg_type: msg.msg_type || 'text',
            content: msg.deleted ? '' : await decryptText(msg.content || ''),
            media_url: msg.deleted ? '' : (msg.media_url || ''),
            media_name: msg.deleted ? '' : (msg.media_name || ''),
            reply_to,
            deleted: !!msg.deleted,
            edited: !!msg.edited,
            forwarded: !!msg.forwarded,
            reactions,
            my_reaction,
            starred,
            is_read,
            created_at: msg.created_at
        };
    }

    async function findOrCreateDirectChat(uid, targetUsername) {
        const targetU = cleanUsername(targetUsername);
        if (!targetU) throw httpError('أدخل معرف المستخدم.', 400);
        const otherUid = await store.get(`usernames/${targetU}`);
        if (!otherUid) throw httpError(`لم يتم العثور على مستخدم بالمعرف @${targetU}`, 404);
        if (Number(otherUid) === uid) throw httpError('لا يمكنك إنشاء محادثة مع نفسك.', 400);

        const myChats = (await store.get(`user_chats/${uid}`)) || {};
        for (const cidStr of Object.keys(myChats)) {
            const c = await store.get(`chats/${cidStr}`);
            if (c && !c.is_group) {
                const mMap = await getChatMembersMap(cidStr);
                if (mMap[uid] && mMap[otherUid]) {
                    return Number(cidStr);
                }
            }
        }

        const cid = await store.nextId('chat');
        const t = nowTs();
        await store.set(`chats/${cid}`, {
            id: cid, is_group: false, name: '', description: '',
            avatar_url: '', avatar_color: '#00a884', created_by: uid, created_at: t
        });
        await store.set(`chat_members/${cid}`, {
            [uid]: { role: 'member', archived: 0, pinned: 0, muted: 0, last_read_msg_id: 0, joined_at: t },
            [otherUid]: { role: 'member', archived: 0, pinned: 0, muted: 0, last_read_msg_id: 0, joined_at: t }
        });
        await store.set(`user_chats/${uid}/${cid}`, true);
        await store.set(`user_chats/${otherUid}/${cid}`, true);
        store.push([Number(otherUid)], 'new_chat', { chat_id: cid });
        return cid;
    }

    async function insertMessage(uid, cid, { msg_type = 'text', content = '', media_url = '', media_name = '', reply_to_id = null, forwarded = 0 }) {
        const t = nowTs();
        const mid = await store.nextId('msg');
        const encContent = content ? await encryptText(content) : '';
        const mRow = {
            id: mid, chat_id: cid, sender_id: uid, msg_type, content: encContent,
            media_url, media_name, reply_to_id,
            deleted: 0, edited: 0, forwarded, created_at: t
        };
        await store.set(`messages/${cid}/${mid}`, mRow);
        await store.set(`msg_chat/${mid}`, cid);
        await store.update(`chat_members/${cid}/${uid}`, { last_read_msg_id: mid, archived: 0 });
        await store.update(`users/${uid}`, { last_seen: t });
        const formatted = await formatMessage(mRow, uid);
        store.push(await getChatMemberIds(cid), 'new_message', { message: formatted });
        return formatted;
    }

    // -----------------------------------------------------------------
    // Full REST Router
    // -----------------------------------------------------------------
    async function handleRequest(rawPath, method = 'GET', body = null, explicitToken = null) {
        await store.init();
        const url = new URL(rawPath, 'https://wasl.local');
        const path = url.pathname;
        const qs = url.searchParams;
        let fallbackTok = '';
        try { fallbackTok = localStorage.getItem('wasl_token') || ''; } catch (_) {}
        const token = explicitToken || (Wasl.state && Wasl.state.token) || fallbackTok;

        // Public Auth
        if (method === 'POST' && path === '/api/register') {
            const username = cleanUsername(body?.username);
            const password = String(body?.password || '').trim();
            const display_name = String(body?.display_name || '').trim() || username;

            if (!validUsername(username)) {
                throw httpError('المعرف يجب أن يكون من 3 إلى 24 حرفاً إنجليزياً أو أرقاماً بدون مسافات.', 400);
            }
            if (password.length < 4) {
                throw httpError('كلمة المرور يجب أن تكون 4 أحرف على الأقل.', 400);
            }
            const existingId = await store.get(`usernames/${username}`);
            if (existingId) {
                throw httpError('هذا المعرف مستخدم بالفعل، اختر معرفاً آخر.', 409);
            }

            const { hash, salt } = await hashPassword(password);
            const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
            const t = nowTs();
            const uid = await store.nextId('user');
            const newTok = newToken();

            const userRow = {
                id: uid, username, display_name,
                password_hash: hash, password_salt: salt,
                bio: 'مرحباً، أنا أستخدم تطبيق وَصْل!',
                avatar_url: '', avatar_color: color,
                last_seen: t, created_at: t
            };
            await store.set(`users/${uid}`, userRow);
            await store.set(`usernames/${username}`, uid);
            await store.set(`sessions/${newTok}`, { user_id: uid, created_at: t });
            await store.touchOnline(uid);

            return { token: newTok, user: userPublic(userRow) };
        }

        if (method === 'POST' && path === '/api/login') {
            const username = cleanUsername(body?.username);
            const password = String(body?.password || '').trim();
            const uid = await store.get(`usernames/${username}`);
            if (!uid) {
                throw httpError(`المعرّف @${username} غير مسجّل. تأكد من كتابته أو أنشئ حساباً جديداً.`, 401);
            }
            const uRow = await store.get(`users/${uid}`);
            if (!uRow || !(await verifyPassword(password, uRow.password_hash, uRow.password_salt))) {
                throw httpError('كلمة المرور غير صحيحة. تأكد من لغة لوحة المفاتيح وحالة الأحرف.', 401);
            }
            const newTok = newToken();
            const t = nowTs();
            await store.set(`sessions/${newTok}`, { user_id: uid, created_at: t });
            await store.update(`users/${uid}`, { last_seen: t });
            await store.touchOnline(uid);
            uRow.last_seen = t;
            return { token: newTok, user: userPublic(uRow) };
        }

        // Protected
        const user = await getAuthUser(token);
        if (!user) throw httpError(method === 'GET' ? 'غير مصرح' : 'يرجى تسجيل الدخول أولاً.', 401);
        const uid = Number(user.id);

        if (method === 'GET' && path === '/api/me') {
            await store.touchOnline(uid);
            return { user: userPublic(user) };
        }

        if (method === 'POST' && path === '/api/logout') {
            if (token) await store.set(`sessions/${token}`, null);
            return { ok: true };
        }

        if (method === 'POST' && path === '/api/profile') {
            const display_name = String(body?.display_name || user.display_name).trim().slice(0, 40) || user.username;
            const bio = (body?.bio !== undefined && body?.bio !== null ? String(body.bio) : (user.bio || '')).trim().slice(0, 140);
            const avatar_url = body?.avatar_url !== undefined && body?.avatar_url !== null ? body.avatar_url : (user.avatar_url || '');
            const updated = await store.update(`users/${uid}`, { display_name, bio, avatar_url });
            return { user: userPublic(updated) };
        }

        if (method === 'GET' && path === '/api/users/search') {
            const q = cleanUsername(qs.get('q'));
            if (!q || q.length < 3) return { users: [] };
            const targetUid = await store.get(`usernames/${q}`);
            if (!targetUid || Number(targetUid) === uid) return { users: [] };
            const target = await store.get(`users/${targetUid}`);
            return { users: target ? [userPublic(target)] : [] };
        }

        if (method === 'POST' && path === '/api/upload') {
            const filename = String(body?.filename || 'file.bin').split(/[\\/]/).pop();
            let dataUrl = String(body?.data_base64 || '');
            const rawB64 = dataUrl.includes(',') ? dataUrl.split(',', 2)[1] : dataUrl;
            if (Math.floor((rawB64.length * 3) / 4) > MAX_UPLOAD_BYTES) {
                throw httpError('حجم الملف يتجاوز الحد المسموح (18 ميجابايت).', 400);
            }
            if (!dataUrl.startsWith('data:')) {
                dataUrl = `data:application/octet-stream;base64,${rawB64}`;
            }
            return { url: dataUrl, name: filename };
        }

        if (method === 'GET' && path === '/api/chats') {
            await store.refreshOnlineMap();
            const uChats = (await store.get(`user_chats/${uid}`)) || {};
            const chats = [];
            for (const cidStr of Object.keys(uChats)) {
                const cid = Number(cidStr);
                const chat = await store.get(`chats/${cid}`);
                if (!chat) continue;
                const mMap = await getChatMembersMap(cid);
                const myMem = mMap[uid];
                if (!myMem) continue;

                const msgsObj = (await store.get(`messages/${cid}`)) || {};
                const msgList = Object.values(msgsObj).sort((a, b) => a.id - b.id);
                const lastM = msgList.length ? msgList[msgList.length - 1] : null;
                const lastReadId = myMem.last_read_msg_id || 0;
                const unread = msgList.filter(m => m.id > lastReadId && Number(m.sender_id) !== uid && !m.deleted).length;

                let title = chat.name || '';
                let avatar_url = chat.avatar_url || '';
                let avatar_color = chat.avatar_color || '#00a884';
                let peer = null;

                if (!chat.is_group) {
                    const otherUid = Object.keys(mMap).map(Number).find(id => id !== uid);
                    if (otherUid) {
                        const other = await store.get(`users/${otherUid}`);
                        if (other) {
                            peer = userPublic(other);
                            title = other.display_name;
                            avatar_url = other.avatar_url || '';
                            avatar_color = other.avatar_color || '#00a884';
                        }
                    }
                }

                let last_preview = '';
                let last_time = chat.created_at;
                let last_sender = '';
                if (lastM) {
                    last_time = lastM.created_at;
                    const sUser = await store.get(`users/${lastM.sender_id}`);
                    last_sender = sUser ? sUser.display_name : 'مستخدم';
                    const plain = lastM.deleted ? '' : await decryptText(lastM.content || '');
                    if (lastM.deleted) last_preview = '🚫 تم حذف هذه الرسالة';
                    else if (lastM.msg_type === 'image') last_preview = '📷 صورة' + (plain ? ` — ${plain}` : '');
                    else if (lastM.msg_type === 'video') last_preview = '🎥 فيديو';
                    else if (lastM.msg_type === 'audio') last_preview = '🎤 رسالة صوتية';
                    else if (lastM.msg_type === 'file') last_preview = `📎 ${lastM.media_name || 'ملف'}`;
                    else if (lastM.msg_type === 'call') last_preview = `📞 ${plain}`;
                    else last_preview = plain;
                }

                chats.push({
                    id: cid, is_group: !!chat.is_group, title: title || 'دردشة',
                    description: chat.description || '', avatar_url, avatar_color, peer,
                    archived: !!myMem.archived, pinned: !!myMem.pinned, muted: !!myMem.muted,
                    unread, last_preview, last_sender, last_time
                });
            }

            chats.sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : (b.last_time || 0) - (a.last_time || 0)));
            return { chats };
        }

        if (method === 'GET' && path === '/api/messages') {
            const cid = Number(qs.get('chat_id') || 0);
            const mMap = await getChatMembersMap(cid);
            if (!mMap[uid]) throw httpError('غير مسموح', 403);

            const msgsObj = (await store.get(`messages/${cid}`)) || {};
            const rows = Object.values(msgsObj).sort((a, b) => a.id - b.id).slice(-250);
            if (rows.length) {
                const maxId = Number(rows[rows.length - 1].id);
                const prevRead = mMap[uid].last_read_msg_id || 0;
                const newRead = Math.max(prevRead, maxId);
                if (newRead !== prevRead) {
                    await store.update(`chat_members/${cid}/${uid}`, { last_read_msg_id: newRead });
                    mMap[uid].last_read_msg_id = newRead;
                }
                const others = Object.keys(mMap).map(Number).filter(m => m !== uid);
                store.push(others, 'read_receipt', { chat_id: cid, reader_id: uid, last_read_msg_id: maxId });
            }
            return { messages: await Promise.all(rows.map(r => formatMessage(r, uid, mMap))) };
        }

        if (method === 'GET' && path.startsWith('/api/chats/') && path.endsWith('/info')) {
            const cid = Number(path.split('/')[3] || 0);
            const mMap = await getChatMembersMap(cid);
            if (!mMap[uid]) throw httpError('غير مسموح', 403);
            const chat = await store.get(`chats/${cid}`);
            const members = [];
            for (const [muid, mData] of Object.entries(mMap)) {
                const u = await store.get(`users/${muid}`);
                if (u) {
                    const pub = userPublic(u);
                    pub.role = mData.role || 'member';
                    pub.joined_at = mData.joined_at || 0;
                    members.push(pub);
                }
            }
            members.sort((a, b) => (a.role === 'admin' ? -1 : 1) - (b.role === 'admin' ? -1 : 1) || a.joined_at - b.joined_at);
            return {
                chat: {
                    id: Number(chat.id), is_group: !!chat.is_group,
                    name: chat.name || '', description: chat.description || '',
                    avatar_url: chat.avatar_url || '', avatar_color: chat.avatar_color || '#00a884',
                    created_by: chat.created_by, created_at: chat.created_at,
                    my_role: mMap[uid].role || 'member', members
                }
            };
        }

        if (method === 'POST' && path === '/api/chats/direct') {
            const cid = await findOrCreateDirectChat(uid, body?.username);
            return { chat_id: cid };
        }

        if (method === 'POST' && path === '/api/chats/group') {
            const name = String(body?.name || '').trim().slice(0, 50);
            const description = String(body?.description || '').trim().slice(0, 160);
            if (!name) throw httpError('أدخل اسم المجموعة.', 400);

            const memberIds = new Set([uid]);
            for (const rawU of (body?.members || [])) {
                const u = cleanUsername(rawU);
                if (!u) continue;
                const mUid = await store.get(`usernames/${u}`);
                if (mUid) memberIds.add(Number(mUid));
            }

            const cid = await store.nextId('chat');
            const t = nowTs();
            const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
            await store.set(`chats/${cid}`, {
                id: cid, is_group: true, name, description,
                avatar_url: '', avatar_color: color, created_by: uid, created_at: t
            });
            const membersObj = {};
            for (const mid of memberIds) {
                membersObj[mid] = {
                    role: mid === uid ? 'admin' : 'member',
                    archived: 0, pinned: 0, muted: 0, last_read_msg_id: 0, joined_at: t
                };
                await store.set(`user_chats/${mid}/${cid}`, true);
            }
            await store.set(`chat_members/${cid}`, membersObj);

            const sysMid = await store.nextId('msg');
            await store.set(`messages/${cid}/${sysMid}`, {
                id: sysMid, chat_id: cid, sender_id: uid, msg_type: 'system',
                content: await encryptText(`أنشأ ${user.display_name} المجموعة «${name}»`),
                media_url: '', media_name: '', reply_to_id: null,
                deleted: 0, edited: 0, forwarded: 0, created_at: t
            });
            await store.set(`msg_chat/${sysMid}`, cid);
            store.push(Array.from(memberIds), 'new_chat', { chat_id: cid });
            return { chat_id: cid };
        }

        if (method === 'POST' && path === '/api/chats/update_group') {
            const cid = Number(body?.chat_id || 0);
            const chat = await store.get(`chats/${cid}`);
            if (!chat || !chat.is_group) throw httpError('المجموعة غير موجودة.', 404);
            const myMem = await store.get(`chat_members/${cid}/${uid}`);
            if (!myMem || myMem.role !== 'admin') throw httpError('فقط مشرفو المجموعة يمكنهم تعديل إعداداتها.', 403);

            const name = (body?.name !== undefined ? String(body.name) : chat.name).trim().slice(0, 50);
            const description = (body?.description !== undefined ? String(body.description) : (chat.description || '')).trim().slice(0, 160);
            const avatar_url = body?.avatar_url !== undefined ? body.avatar_url : (chat.avatar_url || '');
            if (!name) throw httpError('اسم المجموعة لا يمكن أن يكون فارغاً.', 400);

            await store.update(`chats/${cid}`, { name, description, avatar_url });
            const sysMid = await store.nextId('msg');
            await store.set(`messages/${cid}/${sysMid}`, {
                id: sysMid, chat_id: cid, sender_id: uid, msg_type: 'system',
                content: await encryptText(`حدّث ${user.display_name} إعدادات المجموعة`),
                media_url: '', media_name: '', reply_to_id: null,
                deleted: 0, edited: 0, forwarded: 0, created_at: nowTs()
            });
            store.push(await getChatMemberIds(cid), 'new_chat', { chat_id: cid });
            return { ok: true };
        }

        if (method === 'POST' && path === '/api/chats/add_member') {
            const cid = Number(body?.chat_id || 0);
            const targetU = cleanUsername(body?.username);
            const chat = await store.get(`chats/${cid}`);
            if (!chat || !chat.is_group) throw httpError('المجموعة غير موجودة.', 404);
            const myMem = await store.get(`chat_members/${cid}/${uid}`);
            if (!myMem || myMem.role !== 'admin') throw httpError('فقط مشرفو المجموعة يمكنهم إضافة أعضاء جدد.', 403);
            const otherUid = await store.get(`usernames/${targetU}`);
            if (!otherUid) throw httpError(`المستخدم @${targetU} غير موجود.`, 404);
            if (await store.get(`chat_members/${cid}/${otherUid}`)) {
                throw httpError('هذا المستخدم عضو في المجموعة بالفعل.', 400);
            }
            const other = await store.get(`users/${otherUid}`);
            const t = nowTs();
            await store.set(`chat_members/${cid}/${otherUid}`, {
                role: 'member', archived: 0, pinned: 0, muted: 0, last_read_msg_id: 0, joined_at: t
            });
            await store.set(`user_chats/${otherUid}/${cid}`, true);
            const sysMid = await store.nextId('msg');
            await store.set(`messages/${cid}/${sysMid}`, {
                id: sysMid, chat_id: cid, sender_id: uid, msg_type: 'system',
                content: await encryptText(`أضاف ${user.display_name} العضو ${other ? other.display_name : targetU}`),
                media_url: '', media_name: '', reply_to_id: null,
                deleted: 0, edited: 0, forwarded: 0, created_at: t
            });
            store.push(await getChatMemberIds(cid), 'new_chat', { chat_id: cid });
            return { ok: true };
        }

        if (method === 'POST' && path === '/api/chats/member_role') {
            const cid = Number(body?.chat_id || 0);
            const targetUid = Number(body?.user_id || 0);
            const newRole = body?.role;
            if (!['admin', 'member'].includes(newRole)) throw httpError('دور غير صالح.', 400);
            const myMem = await store.get(`chat_members/${cid}/${uid}`);
            if (!myMem || myMem.role !== 'admin') throw httpError('فقط مشرفو المجموعة يمكنهم تعيين أو إزالة المشرفين.', 403);
            if (targetUid === uid) throw httpError('لا يمكنك تغيير صلاحيتك بنفسك.', 400);
            const targetMem = await store.get(`chat_members/${cid}/${targetUid}`);
            if (!targetMem) throw httpError('العضو غير موجود في المجموعة.', 404);
            const target = await store.get(`users/${targetUid}`);

            await store.update(`chat_members/${cid}/${targetUid}`, { role: newRole });
            const txt = newRole === 'admin'
                ? `عيّن ${user.display_name} العضو ${target?.display_name || ''} مشرفاً`
                : `أزال ${user.display_name} إشراف ${target?.display_name || ''}`;
            const sysMid = await store.nextId('msg');
            await store.set(`messages/${cid}/${sysMid}`, {
                id: sysMid, chat_id: cid, sender_id: uid, msg_type: 'system',
                content: await encryptText(txt),
                media_url: '', media_name: '', reply_to_id: null,
                deleted: 0, edited: 0, forwarded: 0, created_at: nowTs()
            });
            store.push(await getChatMemberIds(cid), 'new_chat', { chat_id: cid });
            return { ok: true };
        }

        if (method === 'POST' && path === '/api/chats/remove_member') {
            const cid = Number(body?.chat_id || 0);
            const targetUid = Number(body?.user_id || 0);
            const myMem = await store.get(`chat_members/${cid}/${uid}`);
            if (!myMem || myMem.role !== 'admin') throw httpError('فقط مشرفو المجموعة يمكنهم إزالة الأعضاء.', 403);
            if (targetUid === uid) throw httpError('استخدم خيار مغادرة المجموعة للخروج منها.', 400);
            const target = await store.get(`users/${targetUid}`);
            const beforeIds = await getChatMemberIds(cid);

            await store.set(`chat_members/${cid}/${targetUid}`, null);
            await store.set(`user_chats/${targetUid}/${cid}`, null);
            const sysMid = await store.nextId('msg');
            await store.set(`messages/${cid}/${sysMid}`, {
                id: sysMid, chat_id: cid, sender_id: uid, msg_type: 'system',
                content: await encryptText(`أزال ${user.display_name} العضو ${target?.display_name || ''} من المجموعة`),
                media_url: '', media_name: '', reply_to_id: null,
                deleted: 0, edited: 0, forwarded: 0, created_at: nowTs()
            });
            store.push(beforeIds, 'new_chat', { chat_id: cid });
            return { ok: true };
        }

        if (method === 'POST' && path === '/api/chats/leave') {
            const cid = Number(body?.chat_id || 0);
            const beforeIds = await getChatMemberIds(cid);
            await store.set(`chat_members/${cid}/${uid}`, null);
            await store.set(`user_chats/${uid}/${cid}`, null);
            const remMap = await getChatMembersMap(cid);
            const remEntries = Object.entries(remMap).sort((a, b) => (a[1].joined_at || 0) - (b[1].joined_at || 0));
            if (remEntries.length) {
                if (!remEntries.some(([, v]) => v.role === 'admin')) {
                    await store.update(`chat_members/${cid}/${remEntries[0][0]}`, { role: 'admin' });
                }
                const sysMid = await store.nextId('msg');
                await store.set(`messages/${cid}/${sysMid}`, {
                    id: sysMid, chat_id: cid, sender_id: uid, msg_type: 'system',
                    content: await encryptText(`غادر ${user.display_name} المجموعة`),
                    media_url: '', media_name: '', reply_to_id: null,
                    deleted: 0, edited: 0, forwarded: 0, created_at: nowTs()
                });
            }
            store.push(beforeIds, 'new_chat', { chat_id: cid });
            return { ok: true };
        }

        if (method === 'POST' && path === '/api/chats/action') {
            const cid = Number(body?.chat_id || 0);
            const map = {
                archive: ['archived', 1], unarchive: ['archived', 0],
                pin: ['pinned', 1], unpin: ['pinned', 0],
                mute: ['muted', 1], unmute: ['muted', 0]
            };
            const act = map[body?.action];
            if (!act) throw httpError('إجراء غير معروف.', 400);
            await store.update(`chat_members/${cid}/${uid}`, { [act[0]]: act[1] });
            return { ok: true };
        }

        if (method === 'POST' && path === '/api/messages') {
            const cid = Number(body?.chat_id || 0);
            const msg_type = body?.msg_type || 'text';
            const content = String(body?.content || '').trim();
            if (!(await store.get(`chat_members/${cid}/${uid}`))) throw httpError('غير مسموح.', 403);
            if (msg_type === 'text' && !content) throw httpError('الرسالة فارغة.', 400);
            const formatted = await insertMessage(uid, cid, {
                msg_type, content,
                media_url: body?.media_url || '',
                media_name: body?.media_name || '',
                reply_to_id: body?.reply_to_id ? Number(body.reply_to_id) : null
            });
            return { message: formatted };
        }

        if (method === 'POST' && path === '/api/messages/react') {
            const mid = Number(body?.message_id || 0);
            const emoji = String(body?.emoji || '').trim().slice(0, 8);
            const cid = await store.get(`msg_chat/${mid}`);
            if (!cid) throw httpError('الرسالة غير موجودة.', 404);
            const mRow = await store.get(`messages/${cid}/${mid}`);
            if (!mRow) throw httpError('الرسالة غير موجودة.', 404);
            const cur = await store.get(`reactions/${mid}/${uid}`);
            await store.set(`reactions/${mid}/${uid}`, cur === emoji ? null : emoji);
            const formatted = await formatMessage(mRow, uid);
            store.push(await getChatMemberIds(cid), 'reaction', { chat_id: Number(cid), message_id: mid, reactions: formatted.reactions });
            return { reactions: formatted.reactions };
        }

        if (method === 'POST' && path === '/api/messages/delete') {
            const mid = Number(body?.message_id || 0);
            const cid = await store.get(`msg_chat/${mid}`);
            const mRow = cid ? await store.get(`messages/${cid}/${mid}`) : null;
            if (!mRow || Number(mRow.sender_id) !== uid) throw httpError('لا يمكنك حذف هذه الرسالة.', 403);
            await store.update(`messages/${cid}/${mid}`, { deleted: 1, content: '', media_url: '' });
            store.push(await getChatMemberIds(cid), 'delete_message', { chat_id: Number(cid), message_id: mid });
            return { ok: true };
        }

        if (method === 'POST' && path === '/api/messages/edit') {
            const mid = Number(body?.message_id || 0);
            const newContent = String(body?.content || '').trim();
            if (!newContent) throw httpError('لا يمكن حفظ رسالة فارغة.', 400);
            const cid = await store.get(`msg_chat/${mid}`);
            const mRow = cid ? await store.get(`messages/${cid}/${mid}`) : null;
            if (!mRow || Number(mRow.sender_id) !== uid || mRow.deleted) throw httpError('لا يمكنك تعديل هذه الرسالة.', 403);
            if (mRow.msg_type !== 'text') throw httpError('يمكن تعديل الرسائل النصية فقط.', 400);
            await store.update(`messages/${cid}/${mid}`, { content: await encryptText(newContent), edited: 1 });
            store.push(await getChatMemberIds(cid), 'edit_message', { chat_id: Number(cid), message_id: mid, content: newContent });
            return { ok: true, content: newContent };
        }

        if (method === 'POST' && path === '/api/messages/forward') {
            const mid = Number(body?.message_id || 0);
            const targetCid = Number(body?.target_chat_id || 0);
            const srcCid = await store.get(`msg_chat/${mid}`);
            const mRow = srcCid ? await store.get(`messages/${srcCid}/${mid}`) : null;
            if (!mRow || mRow.deleted) throw httpError('الرسالة غير موجودة.', 404);
            if (!(await store.get(`chat_members/${srcCid}/${uid}`))) throw httpError('غير مسموح.', 403);
            if (!(await store.get(`chat_members/${targetCid}/${uid}`))) throw httpError('غير مسموح بالتحويل لهذه المحادثة.', 403);
            const plain = await decryptText(mRow.content || '');
            const formatted = await insertMessage(uid, targetCid, {
                msg_type: mRow.msg_type, content: plain,
                media_url: mRow.media_url || '', media_name: mRow.media_name || '', forwarded: 1
            });
            return { message: formatted };
        }

        if (method === 'POST' && path === '/api/messages/star') {
            const mid = Number(body?.message_id || 0);
            const ex = await store.get(`starred/${uid}/${mid}`);
            if (ex !== null) { await store.set(`starred/${uid}/${mid}`, null); return { starred: false }; }
            await store.set(`starred/${uid}/${mid}`, nowTs());
            return { starred: true };
        }

        if (method === 'GET' && path === '/api/starred') {
            const sMap = (await store.get(`starred/${uid}`)) || {};
            const entries = Object.entries(sMap).sort((a, b) => b[1] - a[1]).slice(0, 80);
            const messages = [];
            for (const [midStr] of entries) {
                const cid = await store.get(`msg_chat/${midStr}`);
                if (!cid) continue;
                const mRow = await store.get(`messages/${cid}/${midStr}`);
                if (mRow && !mRow.deleted) messages.push(await formatMessage(mRow, uid));
            }
            return { messages };
        }

        if (method === 'POST' && path === '/api/typing') {
            const cid = Number(body?.chat_id || 0);
            const others = (await getChatMemberIds(cid)).filter(m => m !== uid);
            store.push(others, 'typing', { chat_id: cid, user_id: uid, display_name: user.display_name, is_typing: !!body?.is_typing });
            return { ok: true };
        }

        if (method === 'POST' && path === '/api/call/signal') {
            const cid = Number(body?.chat_id || 0);
            if (!(await store.get(`chat_members/${cid}/${uid}`))) throw httpError('غير مسموح.', 403);
            const others = (await getChatMemberIds(cid)).filter(m => m !== uid);
            store.push(others, 'call_signal', {
                chat_id: cid, signal_type: body?.signal_type || '',
                is_video: !!body?.is_video, from_user: userPublic(user), data: body?.data || null
            });
            return { ok: true };
        }

        // Statuses + Likes + Reply + Reshare
        if (method === 'GET' && path === '/api/statuses') {
            const allowed = await getContactIds(uid);
            const t = nowTs();
            const result = [];
            for (const suid of allowed) {
                const sObj = (await store.get(`statuses/${suid}`)) || {};
                const active = Object.values(sObj)
                    .filter(s => s && s.expires_at > t)
                    .sort((a, b) => a.created_at - b.created_at);
                if (!active.length) continue;
                const items = [];
                for (const s of active) {
                    const likesMap = (await store.get(`status_likes/${s.id}`)) || {};
                    items.push({
                        id: s.id, status_type: s.status_type, content: s.content,
                        media_url: s.media_url, bg_color: s.bg_color, created_at: s.created_at,
                        likes_count: Object.keys(likesMap).length,
                        liked_by_me: !!likesMap[uid]
                    });
                }
                const su = await store.get(`users/${suid}`);
                if (su) {
                    result.push({
                        user_id: Number(suid), username: su.username, display_name: su.display_name,
                        avatar_url: su.avatar_url || '', avatar_color: su.avatar_color || '#00a884',
                        is_me: Number(suid) === uid, items
                    });
                }
            }
            result.sort((a, b) => (a.is_me !== b.is_me ? (a.is_me ? -1 : 1) : b.items[b.items.length - 1].created_at - a.items[a.items.length - 1].created_at));
            return { statuses: result };
        }

        if (method === 'POST' && path === '/api/statuses') {
            let sType = body?.status_type || 'text';
            if (!['text', 'image', 'video', 'audio'].includes(sType)) sType = 'text';
            const content = String(body?.content || '').trim().slice(0, 300);
            const media_url = String(body?.media_url || '').trim();
            const bg_color = body?.bg_color || '#c2410c';
            if (!content && !media_url) throw httpError('اكتب نصاً أو اختر صورة أو فيديو أو صوتاً للحالة.', 400);
            const t = nowTs();
            const sid = await store.nextId('status');
            await store.set(`statuses/${uid}/${sid}`, {
                id: sid, user_id: uid, status_type: sType, content, media_url, bg_color,
                created_at: t, expires_at: t + 86400
            });
            await store.set(`status_owner/${sid}`, uid);
            store.push(await getContactIds(uid), 'new_status', { user_id: uid });
            return { ok: true };
        }

        if (method === 'POST' && path === '/api/statuses/like') {
            const sid = Number(body?.status_id || 0);
            const ownerUid = await store.get(`status_owner/${sid}`);
            if (!ownerUid) throw httpError('الحالة غير موجودة.', 404);
            const cur = await store.get(`status_likes/${sid}/${uid}`);
            const liked = !cur;
            await store.set(`status_likes/${sid}/${uid}`, liked ? nowTs() : null);
            const likesMap = (await store.get(`status_likes/${sid}`)) || {};
            const likes_count = Object.keys(likesMap).length;
            store.push([Number(ownerUid), uid], 'new_status', { status_id: sid, likes_count });
            return { liked, likes_count };
        }

        if (method === 'POST' && path === '/api/statuses/reply') {
            const sid = Number(body?.status_id || 0);
            const replyText = String(body?.content || '').trim();
            if (!replyText) throw httpError('اكتب ردك على الحالة أولاً.', 400);
            const ownerUid = await store.get(`status_owner/${sid}`);
            if (!ownerUid) throw httpError('الحالة غير موجودة.', 404);
            if (Number(ownerUid) === uid) throw httpError('لا يمكنك الرد على حالتك الخاصة.', 400);
            const stRow = await store.get(`statuses/${ownerUid}/${sid}`);
            const owner = await store.get(`users/${ownerUid}`);
            if (!stRow || !owner) throw httpError('الحالة غير موجودة.', 404);

            const cid = await findOrCreateDirectChat(uid, owner.username);
            let snippet = stRow.content || (stRow.status_type === 'image' ? '📷 صورة حالة' : stRow.status_type === 'video' ? '🎥 فيديو حالة' : '🎤 صوت حالة');
            if (snippet.length > 60) snippet = snippet.slice(0, 57) + '...';
            const formatted = await insertMessage(uid, cid, {
                msg_type: 'text',
                content: `↩️ رد على حالتك «${snippet}»:\n${replyText}`
            });
            return { ok: true, chat_id: cid, message: formatted };
        }

        if (method === 'POST' && path === '/api/statuses/reshare') {
            const sid = Number(body?.status_id || 0);
            const targetCid = Number(body?.target_chat_id || 0);
            const ownerUid = await store.get(`status_owner/${sid}`);
            const stRow = ownerUid ? await store.get(`statuses/${ownerUid}/${sid}`) : null;
            const owner = ownerUid ? await store.get(`users/${ownerUid}`) : null;
            if (!stRow) throw httpError('الحالة غير موجودة.', 404);

            if (targetCid > 0) {
                const prefix = `🔁 حالة مشارَكة من ${owner ? owner.display_name : 'مستخدم'}`;
                const content = stRow.content ? `${prefix}\n${stRow.content}` : prefix;
                const msg_type = ['image', 'video', 'audio'].includes(stRow.status_type) && stRow.media_url ? stRow.status_type : 'text';
                const formatted = await insertMessage(uid, targetCid, { msg_type, content, media_url: stRow.media_url || '' });
                return { message: formatted };
            }

            const t = nowTs();
            const newSid = await store.nextId('status');
            await store.set(`statuses/${uid}/${newSid}`, {
                id: newSid, user_id: uid, status_type: stRow.status_type,
                content: stRow.content, media_url: stRow.media_url, bg_color: stRow.bg_color,
                created_at: t, expires_at: t + 86400
            });
            await store.set(`status_owner/${newSid}`, uid);
            store.push(await getContactIds(uid), 'new_status', { user_id: uid });
            return { ok: true, shared_to: 'status' };
        }

        throw httpError('Not found', 404);
    }

    async function subscribeEvents(token, handlers) {
        await store.init();
        const user = await getAuthUser(token);
        if (!user) return null;
        return store.subscribe(user.id, (eventName, payload) => {
            const fn = handlers[eventName];
            if (typeof fn === 'function') fn(payload);
        });
    }

    Wasl.backend = {
        mode: store.mode,
        cloudUrl,
        setCloudDbUrl,
        request: handleRequest,
        subscribe: subscribeEvents
    };
})();
