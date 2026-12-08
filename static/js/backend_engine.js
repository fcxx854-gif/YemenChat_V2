// =====================================================================
// وَصْل برو (Wasl Pro) — محرك الخادم الخلفي بلغة JavaScript خالصة (Pure Web)
// بديل متكامل لخادم Python + SQLite3 + SSE للعمل مباشرة على Netlify
// يدعم:
//   1. المزامنة السحابية الفورية عبر Firebase Realtime Database (متعدد الأجهزة)
//   2. التخزين المحلي المتقدم IndexedDB + BroadcastChannel (تلقائياً عند عدم ضبط Firebase)
// =====================================================================

window.Wasl = window.Wasl || {};

(function () {
    'use strict';

    const AVATAR_COLORS = [
        '#2563eb', '#1d4ed8', '#3b82f6', '#0284c7',
        '#0ea5e9', '#4f46e5', '#6366f1', '#0891b2'
    ];
    const MAX_UPLOAD_BYTES = 18 * 1024 * 1024;

    // -----------------------------------------------------------------
    // Security & Helpers (PBKDF2-SHA256 via Web Crypto API)
    // -----------------------------------------------------------------
    function nowTs() {
        return Math.floor(Date.now() / 1000);
    }

    function cleanUsername(raw) {
        return String(raw || '').trim().replace(/^@+/, '').toLowerCase();
    }

    function validUsername(u) {
        return /^[a-z0-9_]{3,24}$/.test(u);
    }

    function bytesToHex(bytes) {
        return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }

    function newToken(byteLen = 24) {
        const arr = new Uint8Array(byteLen);
        crypto.getRandomValues(arr);
        return bytesToHex(arr);
    }

    async function pbkdf2Hex(password, salt) {
        if (window.crypto && window.crypto.subtle) {
            const enc = new TextEncoder();
            const keyMaterial = await crypto.subtle.importKey(
                'raw',
                enc.encode(password),
                { name: 'PBKDF2' },
                false,
                ['deriveBits']
            );
            const bits = await crypto.subtle.deriveBits(
                {
                    name: 'PBKDF2',
                    salt: enc.encode(salt),
                    iterations: 120000,
                    hash: 'SHA-256'
                },
                keyMaterial,
                256
            );
            return bytesToHex(new Uint8Array(bits));
        }
        // Fallback for non-secure contexts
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
        for (let i = 0; i < h.length; i++) {
            diff |= h.charCodeAt(i) ^ expectedHash.charCodeAt(i);
        }
        return diff === 0;
    }

    function httpError(message, status = 400) {
        const err = new Error(message);
        err.status = status;
        return err;
    }

    // -----------------------------------------------------------------
    // Dual Storage Driver: Firebase RTDB OR IndexedDB + BroadcastChannel
    // -----------------------------------------------------------------
    function createLocalDriver() {
        const DB_NAME = 'wasl_pro_netlify_db';
        const STORE_NAME = 'wasl_store';
        const DATA_KEY = 'root_v1';
        let dbPromise = null;
        let cache = null;
        let writeChain = Promise.resolve();
        const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('wasl_pro_events') : null;
        const localSubscribers = new Map(); // uid -> Set<fn>
        const onlineSet = new Set();

        function defaultData() {
            return {
                counters: { user: 0, chat: 0, msg: 0, status: 0 },
                users: {},
                usernames: {},
                sessions: {},
                chats: {},
                chat_members: {},
                user_chats: {},
                messages: {},
                reactions: {},
                starred: {},
                statuses: {}
            };
        }

        function openDB() {
            if (dbPromise) return dbPromise;
            dbPromise = new Promise((resolve) => {
                if (!window.indexedDB) return resolve(null);
                const req = indexedDB.open(DB_NAME, 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains(STORE_NAME)) {
                        db.createObjectStore(STORE_NAME);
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
                if (loaded) {
                    cache = loaded;
                    return cache;
                }
            }
            try {
                const raw = localStorage.getItem('wasl_local_root_v1');
                if (raw) {
                    cache = JSON.parse(raw);
                    return cache;
                }
            } catch (_) {}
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
                } else {
                    try { localStorage.setItem('wasl_local_root_v1', JSON.stringify(root)); } catch (_) {}
                }
            });
            await writeChain;
        }

        // Sync across tabs in same browser
        if (bc) {
            bc.onmessage = (e) => {
                const msg = e.data;
                if (!msg) return;
                if (msg.kind === 'sync_invalidate') {
                    cache = null;
                    return;
                }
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
                if (val === null) {
                    delete cur[last];
                } else {
                    cur[last] = JSON.parse(JSON.stringify(val));
                }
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

    function createFirebaseDriver(config) {
        const PREFIX = 'wasl_v1';
        let db = null;
        const onlineMap = new Map();

        function ensureInit() {
            if (db) return db;
            if (!window.firebase) {
                throw new Error('مكتبة Firebase غير محملة. تأكد من الاتصال بالإنترنت.');
            }
            if (!firebase.apps.length) {
                firebase.initializeApp(config);
            }
            db = firebase.database();
            // Track online users live
            db.ref(`${PREFIX}/online`).on('value', (snap) => {
                onlineMap.clear();
                const val = snap.val() || {};
                for (const [k, v] of Object.entries(val)) {
                    if (v) onlineMap.set(Number(k), true);
                }
            });
            return db;
        }

        return {
            mode: 'firebase',
            async init() { ensureInit(); },
            async nextId(name) {
                const d = ensureInit();
                const res = await d.ref(`${PREFIX}/counters/${name}`).transaction(cur => (cur || 0) + 1);
                return res.snapshot.val();
            },
            async get(path) {
                const d = ensureInit();
                const snap = await d.ref(`${PREFIX}/${path}`).once('value');
                return snap.val();
            },
            async set(path, val) {
                const d = ensureInit();
                await d.ref(`${PREFIX}/${path}`).set(val);
            },
            async update(path, patch) {
                const d = ensureInit();
                await d.ref(`${PREFIX}/${path}`).update(patch);
                return await this.get(path);
            },
            isOnline(uid) {
                return onlineMap.has(Number(uid));
            },
            push(userIds, eventName, payload) {
                const d = ensureInit();
                const targets = [...new Set((userIds || []).map(Number))];
                const ts = Date.now();
                for (const uid of targets) {
                    d.ref(`${PREFIX}/events/${uid}`).push({
                        type: eventName,
                        payload: payload || {},
                        ts
                    }).catch(() => {});
                }
            },
            subscribe(uid, fn) {
                const d = ensureInit();
                uid = Number(uid);
                const startTs = Date.now() - 2000;

                // Presence
                const presRef = d.ref(`${PREFIX}/online/${uid}`);
                const connRef = d.ref('.info/connected');
                const onConn = (snap) => {
                    if (snap.val() === true) {
                        presRef.onDisconnect().remove();
                        presRef.set(true);
                    }
                };
                connRef.on('value', onConn);

                // Events stream
                const evRef = d.ref(`${PREFIX}/events/${uid}`).orderByChild('ts').startAt(startTs);
                const onEv = (snap) => {
                    const data = snap.val();
                    if (!data || !data.type) return;
                    fn(data.type, data.payload || {});
                    // Clean up consumed event after short delay
                    setTimeout(() => {
                        d.ref(`${PREFIX}/events/${uid}/${snap.key}`).remove().catch(() => {});
                    }, 5000);
                };
                evRef.on('child_added', onEv);

                return () => {
                    connRef.off('value', onConn);
                    evRef.off('child_added', onEv);
                    presRef.remove().catch(() => {});
                };
            }
        };
    }

    // -----------------------------------------------------------------
    // Select Active Driver
    // -----------------------------------------------------------------
    const hasFirebase = !!(
        window.WASL_FIREBASE_CONFIG &&
        window.WASL_FIREBASE_CONFIG.databaseURL &&
        window.firebase
    );
    const store = hasFirebase ? createFirebaseDriver(window.WASL_FIREBASE_CONFIG) : createLocalDriver();

    // -----------------------------------------------------------------
    // Domain Helpers (Matching Python Services 1-to-1)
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
        const m = await getChatMembersMap(chatId);
        return Object.keys(m).map(Number);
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
                    content: rMsg.deleted ? 'تم حذف هذه الرسالة' : (rMsg.content || '')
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
            content: msg.deleted ? '' : (msg.content || ''),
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

    async function getContactIds(uid) {
        const uChats = (await store.get(`user_chats/${uid}`)) || {};
        const ids = new Set([Number(uid)]);
        for (const cid of Object.keys(uChats)) {
            const mIds = await getChatMemberIds(cid);
            for (const m of mIds) ids.add(m);
        }
        return Array.from(ids);
    }

    // -----------------------------------------------------------------
    // Route Handlers
    // -----------------------------------------------------------------
    async function handleRequest(rawPath, method = 'GET', body = null, explicitToken = null) {
        await store.init();
        const url = new URL(rawPath, 'https://wasl.local');
        const path = url.pathname;
        const qs = url.searchParams;
        let fallbackTok = '';
        try { fallbackTok = localStorage.getItem('wasl_token') || ''; } catch (_) {}
        const token = explicitToken || (Wasl.state && Wasl.state.token) || fallbackTok;

        // Public Auth Routes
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
                id: uid,
                username,
                display_name,
                password_hash: hash,
                password_salt: salt,
                bio: 'مرحباً، أنا أستخدم تطبيق وَصْل!',
                avatar_url: '',
                avatar_color: color,
                last_seen: t,
                created_at: t
            };
            await store.set(`users/${uid}`, userRow);
            await store.set(`usernames/${username}`, uid);
            await store.set(`sessions/${newTok}`, { user_id: uid, created_at: t });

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
            if (!uRow) {
                throw httpError(`المعرّف @${username} غير مسجّل.`, 401);
            }
            const ok = await verifyPassword(password, uRow.password_hash, uRow.password_salt);
            if (!ok) {
                throw httpError('كلمة المرور غير صحيحة. تأكد من لغة لوحة المفاتيح وحالة الأحرف.', 401);
            }
            const newTok = newToken();
            const t = nowTs();
            await store.set(`sessions/${newTok}`, { user_id: uid, created_at: t });
            await store.update(`users/${uid}`, { last_seen: t });
            uRow.last_seen = t;
            return { token: newTok, user: userPublic(uRow) };
        }

        // Protected Routes
        const user = await getAuthUser(token);
        if (!user) {
            throw httpError(method === 'GET' ? 'غير مصرح' : 'يرجى تسجيل الدخول أولاً.', 401);
        }
        const uid = Number(user.id);

        if (method === 'GET' && path === '/api/me') {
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
            const approxBytes = Math.floor((rawB64.length * 3) / 4);
            if (approxBytes > MAX_UPLOAD_BYTES) {
                throw httpError('حجم الملف يتجاوز الحد المسموح (18 ميجابايت).', 400);
            }
            if (!dataUrl.startsWith('data:')) {
                dataUrl = `data:application/octet-stream;base64,${rawB64}`;
            }
            return { url: dataUrl, name: filename };
        }

        if (method === 'GET' && path === '/api/chats') {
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
                    if (lastM.deleted) last_preview = '🚫 تم حذف هذه الرسالة';
                    else if (lastM.msg_type === 'image') last_preview = '📷 صورة' + (lastM.content ? ` — ${lastM.content}` : '');
                    else if (lastM.msg_type === 'video') last_preview = '🎥 فيديو';
                    else if (lastM.msg_type === 'audio') last_preview = '🎤 رسالة صوتية';
                    else if (lastM.msg_type === 'file') last_preview = `📎 ${lastM.media_name || 'ملف'}`;
                    else if (lastM.msg_type === 'call') last_preview = `📞 ${lastM.content}`;
                    else last_preview = lastM.content || '';
                }

                chats.push({
                    id: cid,
                    is_group: !!chat.is_group,
                    title: title || 'دردشة',
                    description: chat.description || '',
                    avatar_url,
                    avatar_color,
                    peer,
                    archived: !!myMem.archived,
                    pinned: !!myMem.pinned,
                    muted: !!myMem.muted,
                    unread,
                    last_preview,
                    last_sender,
                    last_time
                });
            }

            chats.sort((a, b) => {
                if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
                return (b.last_time || 0) - (a.last_time || 0);
            });
            return { chats };
        }

        if (method === 'GET' && path === '/api/messages') {
            const cid = Number(qs.get('chat_id') || 0);
            const mMap = await getChatMembersMap(cid);
            if (!mMap[uid]) throw httpError('غير مسموح', 403);

            const msgsObj = (await store.get(`messages/${cid}`)) || {};
            const rows = Object.values(msgsObj).sort((a, b) => a.id - b.id).slice(-40);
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
            const formatted = await Promise.all(rows.map(r => formatMessage(r, uid, mMap)));
            return { messages: formatted };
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
                    members.push(pub);
                }
            }
            return {
                chat: {
                    id: Number(chat.id),
                    is_group: !!chat.is_group,
                    name: chat.name || '',
                    description: chat.description || '',
                    avatar_color: chat.avatar_color || '#00a884',
                    members
                }
            };
        }

        if (method === 'POST' && path === '/api/chats/direct') {
            const targetU = cleanUsername(body?.username);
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
                        return { chat_id: Number(cidStr) };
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
                content: `أنشأ ${user.display_name} المجموعة «${name}»`,
                media_url: '', media_name: '', reply_to_id: null,
                deleted: 0, edited: 0, forwarded: 0, created_at: t
            });
            store.push(Array.from(memberIds), 'new_chat', { chat_id: cid });
            return { chat_id: cid };
        }

        if (method === 'POST' && path === '/api/chats/add_member') {
            const cid = Number(body?.chat_id || 0);
            const targetU = cleanUsername(body?.username);
            const chat = await store.get(`chats/${cid}`);
            if (!chat || !chat.is_group) throw httpError('المجموعة غير موجودة.', 404);
            const otherUid = await store.get(`usernames/${targetU}`);
            if (!otherUid) throw httpError(`المستخدم @${targetU} غير موجود.`, 404);
            const other = await store.get(`users/${otherUid}`);
            const t = nowTs();
            const existing = await store.get(`chat_members/${cid}/${otherUid}`);
            if (!existing) {
                await store.set(`chat_members/${cid}/${otherUid}`, {
                    role: 'member', archived: 0, pinned: 0, muted: 0, last_read_msg_id: 0, joined_at: t
                });
                await store.set(`user_chats/${otherUid}/${cid}`, true);
            }
            const sysMid = await store.nextId('msg');
            await store.set(`messages/${cid}/${sysMid}`, {
                id: sysMid, chat_id: cid, sender_id: uid, msg_type: 'system',
                content: `أضاف ${user.display_name} العضو ${other ? other.display_name : targetU}`,
                media_url: '', media_name: '', reply_to_id: null,
                deleted: 0, edited: 0, forwarded: 0, created_at: t
            });
            store.push(await getChatMemberIds(cid), 'new_chat', { chat_id: cid });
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
            const media_url = body?.media_url || '';
            const media_name = body?.media_name || '';
            const reply_to_id = body?.reply_to_id ? Number(body.reply_to_id) : null;

            if (msg_type === 'text' && !content) throw httpError('الرسالة فارغة.', 400);

            const [mMap, mid] = await Promise.all([
                getChatMembersMap(cid),
                store.nextId('msg')
            ]);
            if (!mMap[uid]) throw httpError('غير مسموح.', 403);

            const t = nowTs();
            const mRow = {
                id: mid, chat_id: cid, sender_id: uid, msg_type, content,
                media_url, media_name, reply_to_id,
                deleted: 0, edited: 0, forwarded: 0, created_at: t
            };

            await Promise.all([
                store.set(`messages/${cid}/${mid}`, mRow),
                store.set(`msg_chat/${mid}`, cid),
                store.update(`chat_members/${cid}/${uid}`, { last_read_msg_id: mid, archived: 0 })
            ]);

            const formatted = {
                id: mid, chat_id: cid, sender_id: uid,
                sender_name: user.display_name, sender_username: user.username,
                sender_color: user.avatar_color || '#2563eb',
                msg_type, content, media_url, media_name,
                reply_to: null, deleted: false, edited: false, forwarded: false,
                reactions: {}, my_reaction: null, starred: false, is_read: false,
                created_at: t
            };

            const memberIds = Object.keys(mMap).map(Number);
            store.push(memberIds, 'new_message', { message: formatted });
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
            if (cur === emoji) {
                await store.set(`reactions/${mid}/${uid}`, null);
            } else {
                await store.set(`reactions/${mid}/${uid}`, emoji);
            }
            const formatted = await formatMessage(mRow, uid);
            store.push(await getChatMemberIds(cid), 'reaction', {
                chat_id: Number(cid), message_id: mid, reactions: formatted.reactions
            });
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

            await store.update(`messages/${cid}/${mid}`, { content: newContent, edited: 1 });
            store.push(await getChatMemberIds(cid), 'edit_message', {
                chat_id: Number(cid), message_id: mid, content: newContent
            });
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

            const t = nowTs();
            const newMid = await store.nextId('msg');
            const newRow = {
                id: newMid, chat_id: targetCid, sender_id: uid,
                msg_type: mRow.msg_type, content: mRow.content || '',
                media_url: mRow.media_url || '', media_name: mRow.media_name || '',
                reply_to_id: null, deleted: 0, edited: 0, forwarded: 1, created_at: t
            };
            await store.set(`messages/${targetCid}/${newMid}`, newRow);
            await store.set(`msg_chat/${newMid}`, targetCid);
            await store.update(`chat_members/${targetCid}/${uid}`, { last_read_msg_id: newMid, archived: 0 });

            const formatted = await formatMessage(newRow, uid);
            store.push(await getChatMemberIds(targetCid), 'new_message', { message: formatted });
            return { message: formatted };
        }

        if (method === 'POST' && path === '/api/messages/star') {
            const mid = Number(body?.message_id || 0);
            const ex = await store.get(`starred/${uid}/${mid}`);
            let starred = false;
            if (ex !== null) {
                await store.set(`starred/${uid}/${mid}`, null);
            } else {
                await store.set(`starred/${uid}/${mid}`, nowTs());
                starred = true;
            }
            return { starred };
        }

        if (method === 'GET' && path === '/api/starred') {
            const sMap = (await store.get(`starred/${uid}`)) || {};
            const entries = Object.entries(sMap).sort((a, b) => b[1] - a[1]).slice(0, 80);
            const messages = [];
            for (const [midStr] of entries) {
                const cid = await store.get(`msg_chat/${midStr}`);
                if (!cid) continue;
                const mRow = await store.get(`messages/${cid}/${midStr}`);
                if (mRow && !mRow.deleted) {
                    messages.push(await formatMessage(mRow, uid));
                }
            }
            return { messages };
        }

        if (method === 'POST' && path === '/api/typing') {
            const cid = Number(body?.chat_id || 0);
            const others = (await getChatMemberIds(cid)).filter(m => m !== uid);
            store.push(others, 'typing', {
                chat_id: cid, user_id: uid,
                display_name: user.display_name, is_typing: !!body?.is_typing
            });
            return { ok: true };
        }

        if (method === 'POST' && path === '/api/call/signal') {
            const cid = Number(body?.chat_id || 0);
            if (!(await store.get(`chat_members/${cid}/${uid}`))) throw httpError('غير مسموح.', 403);
            const others = (await getChatMemberIds(cid)).filter(m => m !== uid);
            store.push(others, 'call_signal', {
                chat_id: cid,
                signal_type: body?.signal_type || '',
                is_video: !!body?.is_video,
                from_user: userPublic(user),
                data: body?.data || null
            });
            return { ok: true };
        }

        if (method === 'GET' && path === '/api/statuses') {
            const allowed = await getContactIds(uid);
            const t = nowTs();
            const result = [];
            for (const suid of allowed) {
                const sObj = (await store.get(`statuses/${suid}`)) || {};
                const items = Object.values(sObj)
                    .filter(s => s && s.expires_at > t)
                    .sort((a, b) => a.created_at - b.created_at)
                    .map(s => ({
                        id: s.id, status_type: s.status_type, content: s.content,
                        media_url: s.media_url, bg_color: s.bg_color, created_at: s.created_at
                    }));
                if (items.length) {
                    const su = await store.get(`users/${suid}`);
                    if (su) {
                        result.push({
                            user_id: Number(suid),
                            username: su.username,
                            display_name: su.display_name,
                            avatar_url: su.avatar_url || '',
                            avatar_color: su.avatar_color || '#00a884',
                            is_me: Number(suid) === uid,
                            items
                        });
                    }
                }
            }
            result.sort((a, b) => {
                if (a.is_me !== b.is_me) return a.is_me ? -1 : 1;
                return b.items[b.items.length - 1].created_at - a.items[a.items.length - 1].created_at;
            });
            return { statuses: result };
        }

        if (method === 'POST' && path === '/api/statuses') {
            let sType = body?.status_type || 'text';
            if (!['text', 'image', 'video', 'audio'].includes(sType)) sType = 'text';
            const content = String(body?.content || '').trim().slice(0, 300);
            const media_url = String(body?.media_url || '').trim();
            const bg_color = body?.bg_color || '#c2410c';
            if (!content && !media_url) {
                throw httpError('اكتب نصاً أو اختر صورة أو فيديو أو صوتاً للحالة.', 400);
            }
            const t = nowTs();
            const sid = await store.nextId('status');
            await store.set(`statuses/${uid}/${sid}`, {
                id: sid, user_id: uid, status_type: sType,
                content, media_url, bg_color,
                created_at: t, expires_at: t + 86400
            });
            const contacts = await getContactIds(uid);
            store.push(contacts, 'new_status', { user_id: uid });
            return { ok: true };
        }

        throw httpError('Not found', 404);
    }

    // -----------------------------------------------------------------
    // Real-Time Subscription Bridge (Replaces SSE EventSource)
    // -----------------------------------------------------------------
    async function subscribeEvents(token, handlers) {
        await store.init();
        const user = await getAuthUser(token);
        if (!user) return null;
        return store.subscribe(user.id, (eventName, payload) => {
            const fn = handlers[eventName];
            if (typeof fn === 'function') fn(payload);
        });
    }

    // -----------------------------------------------------------------
    // Auto-Detect Shared Netlify Cloud Backend (Netlify Functions + Blobs)
    // -----------------------------------------------------------------
    let cloudCheckPromise = null;
    let useNetlifyCloud = false;

    async function detectCloudBackend() {
        if (cloudCheckPromise) return cloudCheckPromise;
        cloudCheckPromise = (async () => {
            try {
                const res = await fetch('/api/health', { cache: 'no-store' });
                if (res.ok) {
                    const data = await res.json().catch(() => null);
                    if (data && data.ok && data.mode === 'netlify-blobs') {
                        useNetlifyCloud = true;
                        Wasl.backend.mode = 'netlify-cloud';
                        return true;
                    }
                }
            } catch (_) {}
            return false;
        })();
        return cloudCheckPromise;
    }

    async function cloudRequest(rawPath, method = 'GET', body = null, explicitToken = null) {
        let fallbackTok = '';
        try { fallbackTok = localStorage.getItem('wasl_token') || ''; } catch (_) {}
        const token = explicitToken || (Wasl.state && Wasl.state.token) || fallbackTok;

        const opts = {
            method,
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store'
        };
        if (token) opts.headers['Authorization'] = `Bearer ${token}`;
        if (body !== null && method !== 'GET') opts.body = JSON.stringify(body);

        const res = await fetch(rawPath, opts);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw httpError(data.error || 'حدث خطأ في الاتصال بالخادم السحابي', res.status);
        return data;
    }

    function cloudSubscribe(token, handlers) {
        let stopped = false;
        let since = Date.now() - 1000;
        const seenIds = new Set();
        let timer = null;

        async function poll() {
            if (stopped) return;
            try {
                const res = await fetch(`/api/poll?since=${since}`, {
                    headers: { 'Authorization': `Bearer ${token}` },
                    cache: 'no-store'
                });
                if (res.ok) {
                    const data = await res.json().catch(() => null);
                    if (data && Array.isArray(data.events)) {
                        for (const ev of data.events) {
                            if (ev.id && seenIds.has(ev.id)) continue;
                            if (ev.id) {
                                seenIds.add(ev.id);
                                if (seenIds.size > 300) {
                                    const first = seenIds.values().next().value;
                                    seenIds.delete(first);
                                }
                            }
                            if (ev.ts && ev.ts > since) since = ev.ts;
                            const fn = handlers[ev.type];
                            if (typeof fn === 'function') fn(ev.payload || {});
                        }
                    }
                    if (data && data.server_ts && data.server_ts > since) {
                        since = data.server_ts;
                    }
                }
            } catch (_) {}
            if (!stopped) {
                timer = setTimeout(poll, document.hidden ? 4500 : 1800);
            }
        }

        poll();
        return () => {
            stopped = true;
            if (timer) clearTimeout(timer);
        };
    }

    async function unifiedRequest(rawPath, method = 'GET', body = null, explicitToken = null) {
        await detectCloudBackend();
        if (useNetlifyCloud) {
            return await cloudRequest(rawPath, method, body, explicitToken);
        }
        return await handleRequest(rawPath, method, body, explicitToken);
    }

    async function unifiedSubscribe(token, handlers) {
        await detectCloudBackend();
        if (useNetlifyCloud) {
            return cloudSubscribe(token, handlers);
        }
        return await subscribeEvents(token, handlers);
    }

    Wasl.backend = {
        mode: store.mode,
        request: unifiedRequest,
        subscribe: unifiedSubscribe
    };
})();
