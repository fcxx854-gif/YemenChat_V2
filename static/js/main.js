(function () {
    'use strict';

    const EMOJIS = [
        '😀','😂','🥹','😍','🥰','😎','🤔','😮','😢','😡',
        '👍','👎','👏','🙏','🤝','❤️','🔥','✨','🎉','💯',
        '🌹','🌙','⭐','☕','🎧','💻','📱','📷','🎤','📌',
        '✅','❌'
    ];
    const QUICK_REACTIONS = ['❤️','😂','😮','😢','🙏','👍'];
    const ICONS = {
        reply: '<svg class="svg-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>',
        forward: '<svg class="svg-ico tiny" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/></svg>',
        starOutline: '<svg class="svg-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
        starFilled: '<svg class="svg-ico sm" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
        starTiny: '<svg class="svg-ico tiny" viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
        trash: '<svg class="svg-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
        ban: '<svg class="svg-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>',
        file: '<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>'
    };

    const state = {
        token: localStorage.getItem('wasl_token') || '',
        me: null,
        authMode: 'login',
        lang: localStorage.getItem('wasl_lang') || 'ar',
        theme: localStorage.getItem('wasl_theme') || 'orange-dark',
        wallpaper: localStorage.getItem('wasl_wp') || 'constellation',
        bgAnimated: localStorage.getItem('wasl_bg_anim') !== '0',
        chats: [],
        activeChatId: null,
        messages: [],
        filter: 'all',
        searchQuery: '',
        inChatSearch: '',
        replyTo: null,
        editingMsg: null,
        ctxMsg: null,
        forwardMsg: null,
        eventSource: null,
        typingTimeout: null,
        peerTypingTimer: null,
        // Recording
        mediaRecorder: null,
        recChunks: [],
        recInterval: null,
        recSeconds: 0,
        recCancelled: false,
        // Status
        statuses: [],
        statusColor: '#1e3a8a',
        statusImageData: null,
        statusMediaData: null, // { type: 'image'|'video'|'audio', name, data }
        statusViewerTimer: null,
        statusViewerOpen: false,
        statusAdvanceFn: null,
        lastLaunchRect: null,
        lastAnimatedMsgId: null,
        // Real-Time Call State
        call: {
            active: false,
            chatId: null,
            isVideo: false,
            direction: null, // 'out' | 'in'
            peer: null,
            timerInt: null,
            seconds: 0,
            muted: false,
            camOn: false,
            pc: null,
            localStream: null
        }
    };

    const $ = id => document.getElementById(id);

    // ------------------------------------------------------------------
    // API & UI Helpers
    // ------------------------------------------------------------------
    async function api(path, method = 'GET', body = null) {
        if (!Wasl.backend) throw new Error('محرك البيانات غير جاهز بعد.');
        return await Wasl.backend.request(path, method, body, state.token);
    }

    function toast(msg) {
        const el = $('toast');
        el.textContent = msg;
        el.classList.remove('hidden');
        clearTimeout(el._t);
        el._t = setTimeout(() => el.classList.add('hidden'), 2600);
    }


    // ------------------------------------------------------------------
    // Local Storage Cache (Instant 0ms Load for Chats & Messages)
    // ------------------------------------------------------------------
    const WaslCache = {
        prefix() { return state.me ? `wasl_c_${state.me.id}_` : 'wasl_c_0_'; },
        saveChats(chats) {
            try { localStorage.setItem(this.prefix() + 'chats', JSON.stringify(chats)); } catch (_) {}
            updateStorageStats();
        },
        loadChats() {
            try {
                const raw = localStorage.getItem(this.prefix() + 'chats');
                return raw ? JSON.parse(raw) : null;
            } catch (_) { return null; }
        },
        saveMessages(chatId, msgs) {
            try {
                // Keep latest 120 messages per chat cached locally for instant open
                const trimmed = msgs.slice(-120);
                localStorage.setItem(this.prefix() + 'm_' + chatId, JSON.stringify(trimmed));
            } catch (_) {}
            updateStorageStats();
        },
        loadMessages(chatId) {
            try {
                const raw = localStorage.getItem(this.prefix() + 'm_' + chatId);
                return raw ? JSON.parse(raw) : null;
            } catch (_) { return null; }
        },
        clearAll() {
            const p = this.prefix();
            Object.keys(localStorage).forEach(k => {
                if (k.startsWith(p)) localStorage.removeItem(k);
            });
            updateStorageStats();
        },
        getSizeKB() {
            const p = this.prefix();
            let bytes = 0;
            Object.keys(localStorage).forEach(k => {
                if (k.startsWith(p)) bytes += (localStorage.getItem(k) || '').length * 2;
            });
            return (bytes / 1024).toFixed(1);
        }
    };

    function updateStorageStats() {
        const kb = WaslCache.getSizeKB();
        const el1 = $('storageUsedText');
        const el2 = $('cacheSizeLabel');
        if (el1) el1.textContent = `${kb} KB`;
        if (el2) el2.textContent = `محفوظ محلياً: ${kb} KB لفتح فوري`;
    }

    // Native Android Bridge + Browser Push Notification
    function triggerNotification(title, body) {
        if (window.AndroidBridge && typeof window.AndroidBridge.showNotification === 'function') {
            try { window.AndroidBridge.showNotification(title, body); return; } catch (_) {}
        }
        if ('Notification' in window && Notification.permission === 'granted') {
            try { new Notification(title, { body, dir: 'rtl' }); } catch (_) {}
        }
    }

    function escapeHtml(s) {
        return String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function formatClock(ts) {
        if (!ts) return '';
        const d = new Date(ts * 1000);
        return d.toLocaleTimeString(state.lang === 'ar' ? 'ar-YE' : 'en-US', {
            hour: '2-digit', minute: '2-digit'
        });
    }

    function formatDateHeader(ts) {
        const d = new Date(ts * 1000);
        const today = new Date();
        if (d.toDateString() === today.toDateString()) return state.lang === 'ar' ? 'اليوم' : 'Today';
        const yest = new Date(Date.now() - 86400000);
        if (d.toDateString() === yest.toDateString()) return state.lang === 'ar' ? 'أمس' : 'Yesterday';
        return d.toLocaleDateString(state.lang === 'ar' ? 'ar-YE' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    function renderAvatar(el, { name = '؟', avatar_url = '', avatar_color = '#00a884', online = false }) {
        if (!el) return;
        el.style.backgroundColor = avatar_color || '#00a884';
        if (avatar_url) {
            el.style.backgroundImage = `url('${avatar_url}')`;
            el.textContent = '';
        } else {
            el.style.backgroundImage = '';
            el.textContent = (name || '؟').trim().charAt(0).toUpperCase();
        }
        el.querySelectorAll('.online-dot').forEach(n => n.remove());
        if (online) {
            const dot = document.createElement('span');
            dot.className = 'online-dot';
            el.appendChild(dot);
        }
    }

    function applyTheme(theme) {
        if (theme === 'dark' || theme === 'midnight') theme = 'blue-dark';
        if (theme === 'light') theme = 'blue-light';
        state.theme = theme;
        document.documentElement.setAttribute('data-theme', theme);
        localStorage.setItem('wasl_theme', theme);
        document.querySelectorAll('#themeSelector .theme-opt').forEach(b => {
            b.classList.toggle('active', b.dataset.theme === theme);
        });
        if (window.WaslBgEngine) WaslBgEngine.apply(state.wallpaper, state.bgAnimated);
    }

    function applyWallpaper(wp, animated = state.bgAnimated) {
        if (wp === 'glow') wp = 'aurora';
        state.wallpaper = wp;
        state.bgAnimated = Boolean(animated);
        localStorage.setItem('wasl_wp', wp);
        localStorage.setItem('wasl_bg_anim', state.bgAnimated ? '1' : '0');
        document.querySelectorAll('#wallpaperSelector .theme-opt').forEach(b => {
            b.classList.toggle('active', b.dataset.wp === wp);
        });
        if ($('bgAnimToggle')) $('bgAnimToggle').checked = state.bgAnimated;
        if (window.WaslBgEngine) WaslBgEngine.apply(wp, state.bgAnimated);
    }

    function applyLang(lang) {
        state.lang = lang;
        localStorage.setItem('wasl_lang', lang);
        document.documentElement.lang = lang;
        document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
        const dict = WASL_I18N[lang] || WASL_I18N.ar;
        document.querySelectorAll('[data-i18n]').forEach(el => {
            const k = el.dataset.i18n;
            if (dict[k]) el.textContent = dict[k];
        });
        document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
            const k = el.dataset.i18nPlaceholder;
            if (dict[k]) el.placeholder = dict[k];
        });
        document.querySelectorAll('#langSelector .theme-opt').forEach(b => {
            b.classList.toggle('active', b.dataset.lang === lang);
        });
        updateAuthGlider();
    }

    // ------------------------------------------------------------------
    // Authentication (Username + Password ONLY)
    // ------------------------------------------------------------------
    function updateAuthGlider() {
        const tabs = $('authTabs');
        const glider = $('authGlider');
        const activeBtn = tabs ? tabs.querySelector('.auth-tab.active') : null;
        if (!tabs || !glider || !activeBtn) return;
        const tRect = tabs.getBoundingClientRect();
        const bRect = activeBtn.getBoundingClientRect();
        if (bRect.width === 0) return;
        glider.style.width = `${bRect.width}px`;
        glider.style.transform = `translate3d(${bRect.left - tRect.left}px, 0, 0)`;
    }
    window.addEventListener('resize', updateAuthGlider, { passive: true });

    // Show / Hide Password Toggle
    const togglePwBtn = $('togglePasswordBtn');
    if (togglePwBtn) {
        togglePwBtn.addEventListener('click', () => {
            const pw = $('authPassword');
            const isHidden = pw.type === 'password';
            pw.type = isHidden ? 'text' : 'password';
            togglePwBtn.innerHTML = isHidden
                ? '<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
                : '<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
        });
    }

    document.querySelectorAll('.auth-tab').forEach(btn => {
        btn.addEventListener('click', () => {
            state.authMode = btn.dataset.mode;
            document.querySelectorAll('.auth-tab').forEach(b => b.classList.toggle('active', b === btn));
            $('displayNameGroup').style.display = state.authMode === 'register' ? 'block' : 'none';
            const dict = WASL_I18N[state.lang];
            $('authSubmitBtn').textContent = state.authMode === 'register' ? dict.register_btn : dict.login_btn;
            $('authError').textContent = '';
            updateAuthGlider();
        });
    });

    $('authForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        $('authError').textContent = '';
        const username = $('authUsername').value.trim();
        const password = $('authPassword').value;
        const display_name = $('authDisplayName').value.trim();

        try {
            const endpoint = state.authMode === 'register' ? '/api/register' : '/api/login';
            const res = await api(endpoint, 'POST', { username, password, display_name });
            state.token = res.token;
            state.me = res.user;
            localStorage.setItem('wasl_token', state.token);
            enterApp();
        } catch (err) {
            $('authError').textContent = err.message;
        }
    });

    $('authLangToggle').addEventListener('click', () => applyLang(state.lang === 'ar' ? 'en' : 'ar'));
    $('authThemeToggle').addEventListener('click', () => {
        const order = ['blue-dark', 'orange-dark', 'blue-light', 'orange-light'];
        const next = order[(order.indexOf(state.theme) + 1) % order.length];
        applyTheme(next);
    });

    // ------------------------------------------------------------------
    // Enter App & Real-Time SSE Connection
    // ------------------------------------------------------------------
    function resetSessionUI() {
        state.chats = [];
        state.messages = [];
        state.activeChatId = null;
        state.replyTo = null;
        state.statuses = [];
        if ($('chatList')) $('chatList').innerHTML = '';
        if ($('messagesArea')) $('messagesArea').innerHTML = '';
        if ($('statusesList')) $('statusesList').innerHTML = '';
        if ($('starredList')) $('starredList').innerHTML = '';
        if ($('activeChatView')) $('activeChatView').classList.add('hidden');
        if ($('welcomeView')) $('welcomeView').classList.remove('hidden');
        if ($('appShell')) $('appShell').classList.remove('mobile-chat-open');
    }

    async function enterApp() {
        resetSessionUI();
        $('authScreen').classList.add('hidden');
        $('appShell').classList.remove('hidden');
        WaslSound.init();
        syncProfileUI();
        const cachedChats = WaslCache.loadChats();
        if (cachedChats && cachedChats.length) {
            state.chats = cachedChats;
            renderChatList();
        } else {
            renderChatList();
        }
        updateStorageStats();
        loadChats();
        loadStatuses();
        connectSSE();
    }

    function syncProfileUI() {
        if (!state.me) return;
        const u = state.me;
        renderAvatar($('settingsBannerAvatar'), { name: u.display_name, avatar_url: u.avatar_url, avatar_color: u.avatar_color });
        if ($('settingsBannerName')) $('settingsBannerName').textContent = u.display_name;
        if ($('settingsBannerBio')) $('settingsBannerBio').textContent = u.bio || 'مرحباً، أنا أستخدم تطبيق وَصْل!';
        if ($('settingsBannerUser')) $('settingsBannerUser').textContent = '@' + u.username;
        renderAvatar($('statusMyAvatar'), { name: u.display_name, avatar_url: u.avatar_url, avatar_color: u.avatar_color });
        renderAvatar($('profileBigAvatar'), { name: u.display_name, avatar_url: u.avatar_url, avatar_color: u.avatar_color });
        $('profileUsernameText').textContent = '@' + u.username;
        $('profileNameInput').value = u.display_name;
        $('profileBioInput').value = u.bio || '';
    }

    async function connectSSE() {
        if (state.eventSource) {
            if (typeof state.eventSource === 'function') state.eventSource();
            else if (state.eventSource.close) state.eventSource.close();
            state.eventSource = null;
        }
        if (!state.token || !Wasl.backend) return;

        const handlers = {
            new_message: async (payload) => {
                const { message } = payload;
            const isMine = message.sender_id === state.me.id;
            if (state.activeChatId === message.chat_id) {
                if (!state.messages.some(m => m.id === message.id)) {
                    state.messages.push(message);
                    WaslCache.saveMessages(message.chat_id, state.messages);
                    renderMessages();
                }
                if (!isMine) {
                    WaslSound.play('recv');
                    if (document.hidden) triggerNotification(message.sender_name, message.content || 'رسالة جديدة');
                    api(`/api/messages?chat_id=${message.chat_id}`).catch(() => {});
                }
            } else if (!isMine) {
                WaslSound.play('notify');
                const preview = message.content || 'مرفق جديد';
                toast(`💬 ${message.sender_name}: ${preview}`);
                triggerNotification(message.sender_name, preview);
            }
            loadChats();
            },
            reaction: (payload) => {
                const { chat_id, message_id, reactions } = payload;
            if (state.activeChatId === chat_id) {
                const m = state.messages.find(x => x.id === message_id);
                if (m) { m.reactions = reactions; renderMessages(); }
            }
            },
            edit_message: (payload) => {
                const { chat_id, message_id, content } = payload;
            if (state.activeChatId === chat_id) {
                const m = state.messages.find(x => x.id === message_id);
                if (m) {
                    m.content = content;
                    m.edited = true;
                    WaslCache.saveMessages(chat_id, state.messages);
                    renderMessages();
                }
            }
            loadChats();
            },
            delete_message: (payload) => {
                const { chat_id, message_id } = payload;
            if (state.activeChatId === chat_id) {
                const m = state.messages.find(x => x.id === message_id);
                if (m) { m.deleted = true; m.content = ''; m.media_url = ''; renderMessages(); }
            }
            loadChats();
            },
            read_receipt: (payload) => {
                const { chat_id, last_read_msg_id } = payload;
            if (state.activeChatId === chat_id) {
                state.messages.forEach(m => { if (m.id <= last_read_msg_id) m.is_read = true; });
                renderMessages();
            }
            },
            typing: (payload) => {
                const { chat_id, display_name, is_typing } = payload;
            if (state.activeChatId !== chat_id) return;
            const stEl = $('chatHeaderStatus');
            clearTimeout(state.peerTypingTimer);
            if (is_typing) {
                stEl.textContent = state.lang === 'ar' ? `${display_name} يكتب الآن...` : `${display_name} is typing...`;
                stEl.classList.add('typing');
                state.peerTypingTimer = setTimeout(() => updateChatHeaderStatus(), 3500);
            } else {
                updateChatHeaderStatus();
            }
            },
            new_chat: () => loadChats(),
            new_status: () => loadStatuses(),
            call_signal: (payload) => handleCallSignal(payload)
        };

        state.eventSource = await Wasl.backend.subscribe(state.token, handlers);
    }

    // ------------------------------------------------------------------
    // Chats List & Filtering
    // ------------------------------------------------------------------
    async function loadChats() {
        try {
            const data = await api('/api/chats');
            state.chats = data.chats || [];
            WaslCache.saveChats(state.chats);
            renderChatList();
            if (state.activeChatId) updateChatHeaderStatus();
        } catch (_) {}
    }

    function renderChatList() {
        const q = state.searchQuery.toLowerCase();
        let list = state.chats.filter(c => {
            if (state.filter === 'archived') return c.archived;
            if (c.archived) return false;
            if (state.filter === 'unread') return c.unread > 0;
            if (state.filter === 'groups') return c.is_group;
            return true;
        });

        if (q) {
            list = list.filter(c =>
                c.title.toLowerCase().includes(q) ||
                (c.peer && c.peer.username.toLowerCase().includes(q)) ||
                c.last_preview.toLowerCase().includes(q)
            );
        }

        // Update total unread badge on rail
        const totalUnread = state.chats.reduce((acc, c) => acc + (c.archived ? 0 : c.unread), 0);
        const badge = $('totalUnreadBadge');
        badge.textContent = totalUnread > 99 ? '99+' : totalUnread;
        badge.classList.toggle('hidden', totalUnread === 0);

        const container = $('chatList');
        if (!list.length) {
            container.innerHTML = `<div class="empty-list-box">${state.lang === 'ar' ? 'لا توجد محادثات هنا بعد.<br>اضغط على ✏️ بالأعلى لبدء محادثة بالمعرّف!' : 'No chats yet.<br>Tap ✏️ above to start chatting by username!'}</div>`;
            return;
        }

        container.innerHTML = '';
        list.forEach(c => {
            const item = document.createElement('div');
            item.className = `chat-item ${c.id === state.activeChatId ? 'active' : ''}`;
            item.innerHTML = `
                <div class="avatar md"></div>
                <div class="chat-item-body">
                    <div class="chat-item-top">
                        <span class="chat-item-name">${c.pinned ? '📌 ' : ''}${escapeHtml(c.title)}</span>
                        <span class="chat-item-time">${formatClock(c.last_time)}</span>
                    </div>
                    <div class="chat-item-bottom">
                        <span class="chat-item-preview">${escapeHtml(c.last_preview || (c.is_group ? 'مجموعة جديدة' : '@' + (c.peer?.username || '')))}</span>
                        ${c.unread > 0 ? `<span class="unread-badge">${c.unread}</span>` : (c.muted ? '<span style="font-size:12px;">🔕</span>' : '')}
                    </div>
                </div>
            `;
            renderAvatar(item.querySelector('.avatar'), {
                name: c.title,
                avatar_url: c.avatar_url,
                avatar_color: c.avatar_color,
                online: !c.is_group && c.peer?.online
            });
            item.addEventListener('click', () => openChat(c.id));
            container.appendChild(item);
        });
    }

    // ------------------------------------------------------------------
    // Open Chat & Render Messages
    // ------------------------------------------------------------------
    function updateChatHeaderStatus() {
        const chat = state.chats.find(c => c.id === state.activeChatId);
        if (!chat) return;
        const stEl = $('chatHeaderStatus');
        stEl.classList.remove('typing');
        if (chat.is_group) {
            stEl.textContent = chat.description || (state.lang === 'ar' ? 'انقر لعرض أعضاء المجموعة' : 'Tap for group info');
        } else if (chat.peer?.online) {
            stEl.textContent = state.lang === 'ar' ? 'متصل الآن' : 'Online';
        } else if (chat.peer?.last_seen) {
            stEl.textContent = (state.lang === 'ar' ? 'آخر ظهور ' : 'Last seen ') + formatClock(chat.peer.last_seen);
        } else {
            stEl.textContent = '@' + (chat.peer?.username || '');
        }
    }

    async function openChat(chatId) {
        state.activeChatId = chatId;
        state.replyTo = null;
        $('replyBar').classList.add('hidden');
        $('welcomeView').classList.add('hidden');
        $('activeChatView').classList.remove('hidden');
        $('appShell').classList.add('mobile-chat-open');
        if (window.WaslBgEngine) WaslBgEngine.apply(state.wallpaper, state.bgAnimated);
        if (!history.state || !history.state.waslChatOpen) {
            try { history.pushState({ waslChatOpen: true, chatId }, ''); } catch (_) {}
        }

        let chat = state.chats.find(c => c.id === chatId);
        if (!chat) {
            await loadChats();
            chat = state.chats.find(c => c.id === chatId);
        }
        if (chat) {
            $('chatHeaderTitle').textContent = chat.title;
            renderAvatar($('chatHeaderAvatar'), {
                name: chat.title,
                avatar_url: chat.avatar_url,
                avatar_color: chat.avatar_color,
                online: !chat.is_group && chat.peer?.online
            });
            updateChatHeaderStatus();
        }

        const cachedMsgs = WaslCache.loadMessages(chatId);
        if (cachedMsgs) {
            state.messages = cachedMsgs;
            renderMessages(true);
        } else {
            state.messages = [];
            renderMessages(true);
        }
        const data = await api(`/api/messages?chat_id=${chatId}`);
        state.messages = data.messages || [];
        WaslCache.saveMessages(chatId, state.messages);
        renderMessages(true);
        loadChats();
        if (window.WaslBgEngine) WaslBgEngine.apply(state.wallpaper, state.bgAnimated);
        $('messageInput').focus();
    }

    function renderMessages(scrollBottom = false) {
        const area = $('messagesArea');
        const q = state.inChatSearch.trim().toLowerCase();
        const chat = state.chats.find(c => c.id === state.activeChatId);
        const list = q ? state.messages.filter(m => (m.content || '').toLowerCase().includes(q)) : state.messages;

        area.innerHTML = '';
        let lastDate = '';

        list.forEach(m => {
            const dLabel = formatDateHeader(m.created_at);
            if (dLabel !== lastDate) {
                lastDate = dLabel;
                const dc = document.createElement('div');
                dc.className = 'date-chip';
                dc.textContent = dLabel;
                area.appendChild(dc);
            }

            if (m.msg_type === 'system') {
                const sm = document.createElement('div');
                sm.className = 'sys-msg';
                sm.textContent = m.content;
                area.appendChild(sm);
                return;
            }

            const isOut = m.sender_id === state.me.id;
            const row = document.createElement('div');
            row.className = `msg-row ${isOut ? 'out' : 'in'}`;

            let bodyHtml = '';
            if (m.deleted) {
                bodyHtml = `<div class="msg-deleted">${ICONS.ban}<span>${state.lang === 'ar' ? 'تم حذف هذه الرسالة' : 'This message was deleted'}</span></div>`;
            } else {
                if (m.forwarded) {
                    bodyHtml += `<div class="msg-forwarded-tag">${ICONS.forward}<span>رسالة محوّلة</span></div>`;
                }
                if (m.reply_to) {
                    bodyHtml += `<div class="msg-quote"><strong>${escapeHtml(m.reply_to.sender_name)}</strong><span>${escapeHtml(m.reply_to.content || 'مرفق')}</span></div>`;
                }
                if (m.msg_type === 'image' && m.media_url) {
                    bodyHtml += `<img class="msg-media-img" src="${m.media_url}" alt="image" data-lightbox="${m.media_url}">`;
                } else if (m.msg_type === 'video' && m.media_url) {
                    bodyHtml += `<video class="msg-media-vid" src="${m.media_url}" controls></video>`;
                } else if (m.msg_type === 'audio' && m.media_url) {
                    bodyHtml += `<audio class="msg-audio" src="${m.media_url}" controls></audio>`;
                } else if (m.msg_type === 'file' && m.media_url) {
                    bodyHtml += `<a class="msg-file-card" href="${m.media_url}" download="${escapeHtml(m.media_name)}"><span>${ICONS.file}</span><span>${escapeHtml(m.media_name || 'ملف')}</span></a>`;
                }
                if (m.content) {
                    bodyHtml += `<div class="msg-text">${escapeHtml(m.content)}</div>`;
                }
            }

            const ticks = isOut ? `<span class="ticks ${m.is_read ? 'read' : ''}">${m.is_read ? '✓✓' : '✓'}</span>` : '';
            const starIcon = m.starred ? ICONS.starTiny : '';

            // Reactions
            const reactEntries = Object.entries(m.reactions || {});
            const reactHtml = reactEntries.length
                ? `<div class="msg-reactions">${reactEntries.map(([em, cnt]) => `<span class="react-chip" data-react-msg="${m.id}" data-emoji="${em}">${em} ${cnt > 1 ? cnt : ''}</span>`).join('')}</div>`
                : '';

            // Quick Actions (Monochrome Theme-Adaptive SVGs)
            const actionsHtml = !m.deleted ? `
                <div class="msg-actions">
                    ${QUICK_REACTIONS.slice(0, 4).map(em => `<button class="msg-act-btn" data-react-msg="${m.id}" data-emoji="${em}">${em}</button>`).join('')}
                    <button class="msg-act-btn" data-reply-msg="${m.id}" title="رد">${ICONS.reply}</button>
                    <button class="msg-act-btn ${m.starred ? 'starred-act' : ''}" data-star-msg="${m.id}" title="نجمة">${m.starred ? ICONS.starFilled : ICONS.starOutline}</button>
                    ${isOut ? `<button class="msg-act-btn danger-act" data-del-msg="${m.id}" title="حذف">${ICONS.trash}</button>` : ''}
                </div>
            ` : '';

            row.innerHTML = `
                <div class="swipe-reply-hint">${ICONS.reply}</div>
                ${actionsHtml}
                <div class="msg-bubble">
                    ${chat?.is_group && !isOut ? `<span class="msg-sender-label" style="color:${m.sender_color}">${escapeHtml(m.sender_name)}</span>` : ''}
                    ${bodyHtml}
                    <div class="msg-meta">${m.edited ? '<span class="msg-edited-tag">تم التعديل</span>' : ''} ${starIcon} <span>${formatClock(m.created_at)}</span> ${ticks}</div>
                </div>
                ${reactHtml}
            `;
            row.dataset.msgId = m.id;
            if (m.id === state.lastAnimatedMsgId && !isOut) {
                row.classList.add('msg-new');
            }
            area.appendChild(row);
        });

        if (scrollBottom || area.scrollHeight - area.scrollTop - area.clientHeight < 180) {
            area.scrollTop = area.scrollHeight;
        }

        // Futuristic FLIP Launch Animation: glide newly sent bubble from composer box into chat!
        if (state.lastLaunchRect && state.lastAnimatedMsgId) {
            const targetRow = area.querySelector(`.msg-row[data-msg-id="${state.lastAnimatedMsgId}"]`);
            const fromRect = state.lastLaunchRect;
            state.lastLaunchRect = null;
            state.lastAnimatedMsgId = null;

            if (targetRow) {
                const toRect = targetRow.getBoundingClientRect();
                const dx = (fromRect.left + fromRect.width / 2) - (toRect.left + toRect.width / 2);
                const dy = fromRect.top - toRect.top;

                targetRow.classList.add('msg-launching');
                targetRow.style.transition = 'none';
                targetRow.style.opacity = '0.35';
                targetRow.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(0.84)`;
                void targetRow.offsetWidth;

                requestAnimationFrame(() => {
                    targetRow.style.transition = 'transform 0.44s cubic-bezier(0.22, 1.15, 0.36, 1), opacity 0.24s ease-out';
                    targetRow.style.opacity = '1';
                    targetRow.style.transform = 'translate3d(0, 0, 0) scale(1)';
                    setTimeout(() => {
                        targetRow.classList.remove('msg-launching');
                        targetRow.style.transition = '';
                        targetRow.style.transform = '';
                        targetRow.style.opacity = '';
                    }, 460);
                });
            }
        }
    }

    // Delegated clicks inside Messages Area (Reactions, Reply, Star, Delete, Lightbox)
    $('messagesArea').addEventListener('click', async (e) => {
        const lb = e.target.closest('[data-lightbox]');
        if (lb) {
            $('lightboxImg').src = lb.dataset.lightbox;
            $('imageLightbox').classList.remove('hidden');
            return;
        }
        const reactBtn = e.target.closest('[data-react-msg]');
        if (reactBtn) {
            await api('/api/messages/react', 'POST', {
                message_id: Number(reactBtn.dataset.reactMsg),
                emoji: reactBtn.dataset.emoji
            });
            return;
        }
        const repBtn = e.target.closest('[data-reply-msg]');
        if (repBtn) {
            const m = state.messages.find(x => x.id === Number(repBtn.dataset.replyMsg));
            if (m) {
                state.replyTo = m;
                $('replySenderName').textContent = m.sender_name;
                $('replyTextPreview').textContent = m.content || m.media_name || m.msg_type;
                $('replyBar').classList.remove('hidden');
                $('messageInput').focus();
            }
            return;
        }
        const starBtn = e.target.closest('[data-star-msg]');
        if (starBtn) {
            const mid = Number(starBtn.dataset.starMsg);
            const res = await api('/api/messages/star', 'POST', { message_id: mid });
            const m = state.messages.find(x => x.id === mid);
            if (m) { m.starred = res.starred; renderMessages(); }
            toast(res.starred ? '⭐ تم تمييز الرسالة بنجمة' : 'تمت إزالة النجمة');
            return;
        }
        const delBtn = e.target.closest('[data-del-msg]');
        if (delBtn) {
            await api('/api/messages/delete', 'POST', { message_id: Number(delBtn.dataset.delMsg) });
        }
    });

    // ------------------------------------------------------------------
    // Send Text, Files, Voice Notes & Typing Indicator
    // ------------------------------------------------------------------
    async function sendMessage(payload) {
        if (!state.activeChatId) return;
        // If editing an existing message, save edit instead of creating new message
        if (state.editingMsg && payload.msg_type === 'text') {
            const mid = state.editingMsg.id;
            const newTxt = payload.content;
            cancelEditMode();
            try {
                await api('/api/messages/edit', 'POST', { message_id: mid, content: newTxt });
                const localM = state.messages.find(x => x.id === mid);
                if (localM) {
                    localM.content = newTxt;
                    localM.edited = true;
                    WaslCache.saveMessages(state.activeChatId, state.messages);
                    renderMessages();
                }
                toast('✏️ تم تعديل الرسالة');
            } catch (err) { toast(err.message); }
            return;
        }
        const inputEl = $('messageInput');
        const launchRect = (payload.msg_type === 'text' && inputEl) ? inputEl.getBoundingClientRect() : null;
        if (inputEl) inputEl.style.height = 'auto';

        const body = {
            chat_id: state.activeChatId,
            reply_to_id: state.replyTo ? state.replyTo.id : null,
            ...payload
        };
        const res = await api('/api/messages', 'POST', body);
        WaslSound.play('sent');
        state.replyTo = null;
        $('replyBar').classList.add('hidden');
        if (!state.messages.some(m => m.id === res.message.id)) {
            state.messages.push(res.message);
            WaslCache.saveMessages(state.activeChatId, state.messages);
            if (launchRect) {
                state.lastLaunchRect = launchRect;
                state.lastAnimatedMsgId = res.message.id;
            }
            renderMessages(true);
        }
        loadChats();
    }

    function updateMicSendIcon() {
        const hasText = $('messageInput').value.trim().length > 0;
        $('micOrSendBtn').innerHTML = hasText
            ? '<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>'
            : (state.mediaRecorder
                ? '<svg class="svg-ico" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>'
                : '<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>');
    }

    $('messageInput').addEventListener('input', () => {
        updateMicSendIcon();
        if (!state.activeChatId) return;
        clearTimeout(state.typingTimeout);
        api('/api/typing', 'POST', { chat_id: state.activeChatId, is_typing: true }).catch(() => {});
        state.typingTimeout = setTimeout(() => {
            api('/api/typing', 'POST', { chat_id: state.activeChatId, is_typing: false }).catch(() => {});
        }, 2000);
    });

    $('messageInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            const txt = $('messageInput').value.trim();
            if (txt) {
                $('messageInput').value = '';
                updateMicSendIcon();
                sendMessage({ msg_type: 'text', content: txt });
            }
        }
    });

    $('micOrSendBtn').addEventListener('click', () => {
        const txt = $('messageInput').value.trim();
        if (txt) {
            $('messageInput').value = '';
            updateMicSendIcon();
            sendMessage({ msg_type: 'text', content: txt });
        } else if (state.mediaRecorder) {
            stopVoiceRecording(false);
        } else {
            startVoiceRecording();
        }
    });

    // Voice Note Recorder
    async function startVoiceRecording() {
        if (!navigator.mediaDevices || !window.MediaRecorder) {
            toast('التسجيل الصوتي غير مدعوم في هذا المتصفح.');
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            state.recChunks = [];
            state.recCancelled = false;
            state.recSeconds = 0;
            const mr = new MediaRecorder(stream);
            state.mediaRecorder = mr;

            mr.ondataavailable = e => { if (e.data.size > 0) state.recChunks.push(e.data); };
            mr.onstop = async () => {
                stream.getTracks().forEach(t => t.stop());
                clearInterval(state.recInterval);
                $('recordingBar').classList.add('hidden');
                $('composerInputWrap').classList.remove('hidden');
                state.mediaRecorder = null;
                updateMicSendIcon();
                if (state.recCancelled || !state.recChunks.length) return;

                const blob = new Blob(state.recChunks, { type: 'audio/webm' });
                const reader = new FileReader();
                reader.onload = async () => {
                    try {
                        const up = await api('/api/upload', 'POST', {
                            filename: `voice_${Date.now()}.webm`,
                            data_base64: reader.result
                        });
                        await sendMessage({ msg_type: 'audio', media_url: up.url, media_name: up.name });
                    } catch (err) { toast(err.message); }
                };
                reader.readAsDataURL(blob);
            };

            mr.start();
            $('composerInputWrap').classList.add('hidden');
            $('recordingBar').classList.remove('hidden');
            $('recTimer').textContent = '00:00';
            updateMicSendIcon();

            state.recInterval = setInterval(() => {
                state.recSeconds++;
                const m = String(Math.floor(state.recSeconds / 60)).padStart(2, '0');
                const s = String(state.recSeconds % 60).padStart(2, '0');
                $('recTimer').textContent = `${m}:${s}`;
            }, 1000);
        } catch (_) {
            toast('تعذر الوصول إلى الميكروفون.');
        }
    }

    function stopVoiceRecording(cancel = false) {
        state.recCancelled = cancel;
        if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
            state.mediaRecorder.stop();
        }
    }
    $('cancelRecBtn').addEventListener('click', () => stopVoiceRecording(true));

    // File / Image / Video Upload
    $('mediaFileInput').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        e.target.value = '';
        const reader = new FileReader();
        reader.onload = async () => {
            try {
                toast('⏳ جارٍ رفع الملف...');
                const up = await api('/api/upload', 'POST', { filename: file.name, data_base64: reader.result });
                let msgType = 'file';
                if (file.type.startsWith('image/')) msgType = 'image';
                else if (file.type.startsWith('video/')) msgType = 'video';
                else if (file.type.startsWith('audio/')) msgType = 'audio';
                await sendMessage({ msg_type: msgType, media_url: up.url, media_name: up.name });
            } catch (err) { toast(err.message); }
        };
        reader.readAsDataURL(file);
    });

    // Emoji Picker
    $('emojiPopover').innerHTML = EMOJIS.map(em => `<button class="emoji-btn" type="button">${em}</button>`).join('');
    $('emojiBtn').addEventListener('click', () => $('emojiPopover').classList.toggle('hidden'));
    $('emojiPopover').addEventListener('click', (e) => {
        const btn = e.target.closest('.emoji-btn');
        if (!btn) return;
        $('messageInput').value += btn.textContent;
        updateMicSendIcon();
        $('messageInput').focus();
    });

    $('cancelReplyBtn').addEventListener('click', () => {
        state.replyTo = null;
        $('replyBar').classList.add('hidden');
    });

    // ------------------------------------------------------------------
    // Sidebar Panels, New Chat, New Group, Chat Info, Actions
    // ------------------------------------------------------------------
    document.querySelectorAll('.rail-btn, .rail-avatar-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const target = btn.dataset.panel;
            document.querySelectorAll('.rail-btn').forEach(b => b.classList.toggle('active', b.dataset.panel === target));
            document.querySelectorAll('.side-panel').forEach(p => p.classList.toggle('active', p.id === `panel-${target}`));
            $('appShell').classList.remove('mobile-chat-open');
            if (target === 'status') loadStatuses();
            if (target === 'starred') loadStarred();
        });
    });

    function closeMobileChat(fromPopState = false) {
        $('appShell').classList.remove('mobile-chat-open');
        if (window.WaslBgEngine) WaslBgEngine.stopLoop();
        if (!fromPopState && history.state && history.state.waslChatOpen) {
            history.back();
        }
    }
    $('mobileBackBtn').addEventListener('click', () => closeMobileChat(false));

    $('chatSearchInput').addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        renderChatList();
    });

    document.querySelectorAll('#chatFilterPills .pill').forEach(p => {
        p.addEventListener('click', () => {
            state.filter = p.dataset.filter;
            document.querySelectorAll('#chatFilterPills .pill').forEach(x => x.classList.toggle('active', x === p));
            renderChatList();
        });
    });

    // Modals close
    document.querySelectorAll('.close-modal').forEach(btn => {
        btn.addEventListener('click', () => btn.closest('.modal-backdrop').classList.add('hidden'));
    });

    // New Direct Chat
    async function openNewChatModal() {
        $('newChatUsernameInput').value = '';
        $('newChatError').textContent = '';
        $('newChatModal').classList.remove('hidden');
        $('newChatUsernameInput').focus();
        searchUsersList('');
    }
    $('openNewChatBtn').addEventListener('click', openNewChatModal);
    $('welcomeStartChatBtn').addEventListener('click', openNewChatModal);

    async function searchUsersList(q) {
        try {
            const data = await api(`/api/users/search?q=${encodeURIComponent(q)}`);
            const box = $('userSearchResults');
            box.innerHTML = '';
            if (!data.users || !data.users.length) {
                box.innerHTML = '<div style="text-align:center;padding:18px;color:var(--text-sec);font-size:13.5px;">لحماية الخصوصية، لا تظهر قائمة المستخدمين.<br>اكتب معرّف صديقك بالضبط (مثل @ali) للعثور عليه وبدء المحادثة.</div>';
                return;
            }
            (data.users || []).forEach(u => {
                const row = document.createElement('div');
                row.className = 'user-result-row';
                row.innerHTML = `<div class="avatar sm"></div><div><strong>${escapeHtml(u.display_name)}</strong><div style="font-size:12px;color:var(--text-sec)" dir="ltr">@${u.username}</div></div>`;
                renderAvatar(row.querySelector('.avatar'), { name: u.display_name, avatar_url: u.avatar_url, avatar_color: u.avatar_color, online: u.online });
                row.addEventListener('click', () => startDirectChat(u.username));
                box.appendChild(row);
            });
        } catch (_) {}
    }

    $('newChatUsernameInput').addEventListener('input', (e) => searchUsersList(e.target.value));

    async function startDirectChat(username) {
        try {
            const res = await api('/api/chats/direct', 'POST', { username });
            $('newChatModal').classList.add('hidden');
            await loadChats();
            openChat(res.chat_id);
        } catch (err) {
            $('newChatError').textContent = err.message;
        }
    }
    $('confirmNewChatBtn').addEventListener('click', () => startDirectChat($('newChatUsernameInput').value));

    // New Group
    $('openNewGroupBtn').addEventListener('click', () => {
        $('groupNameInput').value = '';
        $('groupDescInput').value = '';
        $('groupMembersInput').value = '';
        $('newGroupError').textContent = '';
        $('newGroupModal').classList.remove('hidden');
    });

    $('confirmNewGroupBtn').addEventListener('click', async () => {
        const name = $('groupNameInput').value.trim();
        const description = $('groupDescInput').value.trim();
        const members = $('groupMembersInput').value.split(',').map(s => s.trim()).filter(Boolean);
        try {
            const res = await api('/api/chats/group', 'POST', { name, description, members });
            $('newGroupModal').classList.add('hidden');
            await loadChats();
            openChat(res.chat_id);
        } catch (err) {
            $('newGroupError').textContent = err.message;
        }
    });

    // Chat Menu & Info
    $('chatMenuBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        $('chatMenuDropdown').classList.toggle('hidden');
    });
    document.addEventListener('click', () => $('chatMenuDropdown').classList.add('hidden'));

    $('chatMenuDropdown').addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-chat-action]');
        if (!btn || !state.activeChatId) return;
        const act = btn.dataset.chatAction;
        const chat = state.chats.find(c => c.id === state.activeChatId);
        if (!chat) return;
        if (act === 'info') { openChatInfoModal(); return; }
        let apiAct = act;
        if (act === 'pin') apiAct = chat.pinned ? 'unpin' : 'pin';
        if (act === 'mute') apiAct = chat.muted ? 'unmute' : 'mute';
        if (act === 'archive') apiAct = chat.archived ? 'unarchive' : 'archive';
        await api('/api/chats/action', 'POST', { chat_id: chat.id, action: apiAct });
        await loadChats();
        toast('تم تحديث إعدادات المحادثة');
    });

    async function openChatInfoModal() {
        if (!state.activeChatId) return;
        let data;
        try {
            data = await api(`/api/chats/${state.activeChatId}/info`);
        } catch (err) {
            toast(err.message);
            return;
        }
        const c = data.chat;
        const isAdmin = c.is_group && c.my_role === 'admin';
        $('chatInfoHeading').textContent = c.is_group ? 'إعدادات المجموعة' : 'معلومات جهة الاتصال';
        const body = $('chatInfoBody');
        body.innerHTML = '';

        if (c.is_group) {
            const hero = document.createElement('div');
            hero.className = 'grp-settings-hero';
            hero.innerHTML = `
                <div class="grp-avatar-wrap" id="grpAvatarTrigger" title="${isAdmin ? 'تغيير صورة المجموعة' : ''}">
                    <div class="avatar xl" id="grpModalAvatar"></div>
                    ${isAdmin ? '<span class="grp-avatar-badge">📷</span>' : ''}
                    <input type="file" id="grpAvatarFileInput" accept="image/*" hidden>
                </div>
                ${isAdmin ? `
                    <div class="grp-edit-form">
                        <input type="text" id="grpEditName" class="wa-input" maxlength="50" value="${escapeHtml(c.name)}" placeholder="اسم المجموعة">
                        <input type="text" id="grpEditDesc" class="wa-input" maxlength="160" value="${escapeHtml(c.description || '')}" placeholder="وصف المجموعة...">
                        <button type="button" class="btn-primary-wa" id="saveGroupInfoBtn">حفظ إعدادات المجموعة</button>
                    </div>
                ` : `
                    <div style="text-align:center;">
                        <h3 style="margin:0 0 4px;">${escapeHtml(c.name)}</h3>
                        <p style="margin:0;font-size:13px;color:var(--text-sec);">${escapeHtml(c.description || 'لا يوجد وصف للمجموعة')}</p>
                    </div>
                `}
            `;
            body.appendChild(hero);
            renderAvatar(hero.querySelector('#grpModalAvatar'), {
                name: c.name, avatar_url: c.avatar_url || '', avatar_color: c.avatar_color
            });

            if (isAdmin) {
                const fileIn = hero.querySelector('#grpAvatarFileInput');
                hero.querySelector('#grpAvatarTrigger').addEventListener('click', () => fileIn.click());
                fileIn.addEventListener('change', (e) => {
                    const file = e.target.files[0];
                    e.target.value = '';
                    if (!file) return;
                    const r = new FileReader();
                    r.onload = async () => {
                        try {
                            toast('⏳ جارٍ رفع صورة المجموعة...');
                            const up = await api('/api/upload', 'POST', { filename: file.name, data_base64: r.result });
                            await api('/api/chats/update_group', 'POST', { chat_id: c.id, avatar_url: up.url });
                            toast('✅ تم تحديث صورة المجموعة');
                            await loadChats();
                            openChatInfoModal();
                        } catch (err) { toast(err.message); }
                    };
                    r.readAsDataURL(file);
                });

                hero.querySelector('#saveGroupInfoBtn').addEventListener('click', async () => {
                    const name = hero.querySelector('#grpEditName').value.trim();
                    const description = hero.querySelector('#grpEditDesc').value.trim();
                    if (!name) return toast('أدخل اسم المجموعة');
                    try {
                        await api('/api/chats/update_group', 'POST', { chat_id: c.id, name, description });
                        toast('✅ تم حفظ إعدادات المجموعة');
                        await loadChats();
                        openChatInfoModal();
                    } catch (err) { toast(err.message); }
                });

                const addTitle = document.createElement('div');
                addTitle.className = 'grp-section-title';
                addTitle.textContent = 'إضافة عضو جديد';
                body.appendChild(addTitle);

                const addBox = document.createElement('div');
                addBox.style.cssText = 'display:flex;gap:8px;margin-bottom:10px;';
                addBox.innerHTML = `<input type="text" id="addMemberInput" class="wa-input" dir="ltr" placeholder="@username"><button type="button" class="mini-btn" id="addMemberBtn">إضافة</button>`;
                body.appendChild(addBox);
                addBox.querySelector('#addMemberBtn').addEventListener('click', async () => {
                    const u = addBox.querySelector('#addMemberInput').value.trim();
                    if (!u) return;
                    try {
                        await api('/api/chats/add_member', 'POST', { chat_id: c.id, username: u });
                        toast('✅ تمت إضافة العضو بنجاح');
                        await loadChats();
                        openChatInfoModal();
                    } catch (err) { toast(err.message); }
                });
            }

            const memTitle = document.createElement('div');
            memTitle.className = 'grp-section-title';
            memTitle.innerHTML = `<span>الأعضاء (${c.members.length})</span><span>${isAdmin ? 'أنت مشرف 👑' : 'عضو'}</span>`;
            body.appendChild(memTitle);
        }

        c.members.forEach(m => {
            const isMe = state.me && m.id === state.me.id;
            const row = document.createElement('div');
            row.className = 'grp-member-row';
            row.innerHTML = `
                <div class="grp-member-main">
                    <div class="avatar sm"></div>
                    <div>
                        <div style="font-weight:700;font-size:14px;">
                            ${escapeHtml(m.display_name)}${isMe ? ' (أنت)' : ''}
                            ${c.is_group && m.role === 'admin' ? '<span class="grp-role-badge">مشرف 👑</span>' : ''}
                        </div>
                        <div style="font-size:12px;color:var(--text-sec)" dir="ltr">@${escapeHtml(m.username)}</div>
                        ${!c.is_group && m.bio ? `<div style="font-size:12px;color:var(--text-sec)">${escapeHtml(m.bio)}</div>` : ''}
                    </div>
                </div>
                ${isAdmin && !isMe ? `
                    <div class="grp-action-btns">
                        <button type="button" class="grp-mini-act" data-role-toggle="${m.id}" data-next-role="${m.role === 'admin' ? 'member' : 'admin'}">
                            ${m.role === 'admin' ? 'إزالة الإشراف' : 'تعيين مشرف'}
                        </button>
                        <button type="button" class="grp-mini-act danger" data-remove-member="${m.id}">إزالة</button>
                    </div>
                ` : ''}
            `;
            renderAvatar(row.querySelector('.avatar'), { name: m.display_name, avatar_url: m.avatar_url, avatar_color: m.avatar_color, online: m.online });

            const roleBtn = row.querySelector('[data-role-toggle]');
            if (roleBtn) {
                roleBtn.addEventListener('click', async () => {
                    try {
                        await api('/api/chats/member_role', 'POST', {
                            chat_id: c.id,
                            user_id: Number(roleBtn.dataset.roleToggle),
                            role: roleBtn.dataset.nextRole
                        });
                        toast(roleBtn.dataset.nextRole === 'admin' ? '👑 تم تعيين العضو مشرفاً' : 'تمت إزالة صلاحية الإشراف');
                        openChatInfoModal();
                    } catch (err) { toast(err.message); }
                });
            }

            const remBtn = row.querySelector('[data-remove-member]');
            if (remBtn) {
                remBtn.addEventListener('click', async () => {
                    try {
                        await api('/api/chats/remove_member', 'POST', {
                            chat_id: c.id,
                            user_id: Number(remBtn.dataset.removeMember)
                        });
                        toast('تمت إزالة العضو من المجموعة');
                        await loadChats();
                        openChatInfoModal();
                    } catch (err) { toast(err.message); }
                });
            }

            body.appendChild(row);
        });

        if (c.is_group) {
            const leaveBtn = document.createElement('button');
            leaveBtn.type = 'button';
            leaveBtn.className = 'btn-danger-soft';
            leaveBtn.textContent = '🚪 مغادرة المجموعة';
            let armed = false;
            leaveBtn.addEventListener('click', async () => {
                if (!armed) {
                    armed = true;
                    leaveBtn.textContent = 'اضغط مرة أخرى لتأكيد مغادرة المجموعة';
                    setTimeout(() => { armed = false; leaveBtn.textContent = '🚪 مغادرة المجموعة'; }, 4000);
                    return;
                }
                try {
                    await api('/api/chats/leave', 'POST', { chat_id: c.id });
                    $('chatInfoModal').classList.add('hidden');
                    state.activeChatId = null;
                    $('activeChat').classList.add('hidden');
                    $('emptyState').classList.remove('hidden');
                    await loadChats();
                    toast('تمت مغادرة المجموعة');
                } catch (err) { toast(err.message); }
            });
            body.appendChild(leaveBtn);
        }

        $('chatInfoModal').classList.remove('hidden');
    }
    $('openChatInfoBtn').addEventListener('click', openChatInfoModal);

    // In-chat Search
    $('toggleInChatSearchBtn').addEventListener('click', () => {
        $('inChatSearchBar').classList.toggle('hidden');
        $('inChatSearchInput').focus();
    });
    $('closeInChatSearchBtn').addEventListener('click', () => {
        state.inChatSearch = '';
        $('inChatSearchInput').value = '';
        $('inChatSearchBar').classList.add('hidden');
        renderMessages();
    });
    $('inChatSearchInput').addEventListener('input', (e) => {
        state.inChatSearch = e.target.value;
        renderMessages();
    });

    // ------------------------------------------------------------------
    // Statuses / Stories (24h)
    // ------------------------------------------------------------------
    function syncMyStatusRing() {
        const myGroup = (state.statuses || []).find(s => s.is_me && s.items && s.items.length > 0);
        const hasMyStatus = !!myGroup;
        ['statusMyAvatar', 'settingsBannerAvatar', 'profileBigAvatar'].forEach(id => {
            const el = $(id);
            if (!el) return;
            el.classList.toggle('has-status-ring', hasMyStatus);
            el.title = hasMyStatus ? 'لديك حالة نشطة — اضغط لعرضها' : '';
        });
    }

    ['statusMyAvatar', 'settingsBannerAvatar'].forEach(id => {
        const el = $(id);
        if (!el) return;
        el.addEventListener('click', (e) => {
            const myGroup = (state.statuses || []).find(s => s.is_me && s.items && s.items.length > 0);
            if (myGroup) {
                e.stopPropagation();
                openStatusViewer(myGroup);
            }
        });
    });

    async function loadStatuses() {
        try {
            const data = await api('/api/statuses');
            state.statuses = data.statuses || [];
            syncMyStatusRing();
            const list = $('statusesList');
            list.innerHTML = '';
            if (!state.statuses.length) {
                list.innerHTML = `<div class="empty-list-box">لا توجد حالات منشورة حالياً.</div>`;
                return;
            }
            state.statuses.forEach(group => {
                const row = document.createElement('div');
                row.className = 'chat-item';
                row.innerHTML = `
                    <div class="status-ring"><div class="avatar md"></div></div>
                    <div class="chat-item-body">
                        <div class="chat-item-name">${escapeHtml(group.is_me ? 'حالتي' : group.display_name)}</div>
                        <div class="chat-item-preview">${group.items.length} حالة • ${formatClock(group.items[group.items.length - 1].created_at)}</div>
                    </div>
                `;
                renderAvatar(row.querySelector('.avatar'), { name: group.display_name, avatar_url: group.avatar_url, avatar_color: group.avatar_color });
                row.addEventListener('click', () => openStatusViewer(group));
                list.appendChild(row);
            });
        } catch (_) {}
    }

    function clearStatusMediaSelection() {
        state.statusMediaData = null;
        state.statusImageData = null;
        if ($('statusImgName')) $('statusImgName').textContent = '';
        if ($('statusMediaPreview')) {
            $('statusMediaPreview').innerHTML = '';
            $('statusMediaPreview').classList.add('hidden');
        }
        if ($('clearStatusMediaBtn')) $('clearStatusMediaBtn').classList.add('hidden');
        document.querySelectorAll('.status-media-chip').forEach(c => c.classList.remove('selected'));
    }

    function openNewStatusModal() {
        $('statusTextInput').value = '';
        clearStatusMediaSelection();
        $('newStatusModal').classList.remove('hidden');
        try { history.pushState({ waslStatusModal: true }, ''); } catch (_) {}
    }
    $('openNewStatusBtn').addEventListener('click', openNewStatusModal);
    $('addStatusQuickCard').addEventListener('click', openNewStatusModal);

    document.querySelectorAll('#statusColorDots .c-dot').forEach(dot => {
        dot.addEventListener('click', () => {
            state.statusColor = dot.dataset.color;
            $('statusPreviewBox').style.background = state.statusColor;
            document.querySelectorAll('#statusColorDots .c-dot').forEach(d => d.classList.toggle('active', d === dot));
        });
    });

    function handleStatusMediaPick(inputEl, kind) {
        if (!inputEl) return;
        inputEl.addEventListener('change', (e) => {
            const file = e.target.files[0];
            e.target.value = '';
            if (!file) return;
            const r = new FileReader();
            r.onload = () => {
                state.statusMediaData = { type: kind, name: file.name, data: r.result };
                state.statusImageData = kind === 'image' ? state.statusMediaData : null;
                $('statusImgName').textContent = file.name;
                $('clearStatusMediaBtn').classList.remove('hidden');
                document.querySelectorAll('.status-media-chip').forEach(c => c.classList.toggle('selected', c.dataset.kind === kind));
                const prev = $('statusMediaPreview');
                prev.classList.remove('hidden');
                if (kind === 'image') {
                    prev.innerHTML = `<img src="${r.result}" alt="preview">`;
                } else if (kind === 'video') {
                    prev.innerHTML = `<video src="${r.result}" controls></video>`;
                } else {
                    prev.innerHTML = `<audio src="${r.result}" controls></audio>`;
                }
            };
            r.readAsDataURL(file);
        });
    }
    handleStatusMediaPick($('statusImageInput'), 'image');
    handleStatusMediaPick($('statusVideoInput'), 'video');
    handleStatusMediaPick($('statusAudioInput'), 'audio');
    if ($('clearStatusMediaBtn')) {
        $('clearStatusMediaBtn').addEventListener('click', clearStatusMediaSelection);
    }

    $('publishStatusBtn').addEventListener('click', async () => {
        try {
            let media_url = '';
            let status_type = 'text';
            const picked = state.statusMediaData || state.statusImageData;
            if (picked) {
                toast('⏳ جارٍ رفع المرفق...');
                const up = await api('/api/upload', 'POST', { filename: picked.name, data_base64: picked.data });
                media_url = up.url;
                status_type = picked.type;
            }
            await api('/api/statuses', 'POST', {
                status_type,
                content: $('statusTextInput').value.trim(),
                media_url,
                bg_color: state.statusColor
            });
            $('newStatusModal').classList.add('hidden');
            clearStatusMediaSelection();
            toast('✨ تم نشر حالتك لمدة 24 ساعة');
            loadStatuses();
        } catch (err) { toast(err.message); }
    });

    let activeStatusItem = null;
    let activeStatusGroup = null;
    let statusPaused = false;

    function pauseStatusTimer() {
        statusPaused = true;
        clearTimeout(state.statusViewerTimer);
    }

    function resumeStatusTimer() {
        if (!state.statusViewerOpen || !statusPaused) return;
        statusPaused = false;
        state.statusViewerTimer = setTimeout(() => {
            if (typeof state.statusAdvanceFn === 'function') state.statusAdvanceFn();
        }, 4200);
    }

    function closeStatusViewer(fromPopState = false) {
        if (!state.statusViewerOpen) return;
        clearTimeout(state.statusViewerTimer);
        state.statusViewerOpen = false;
        state.statusAdvanceFn = null;
        activeStatusItem = null;
        activeStatusGroup = null;
        statusPaused = false;
        if ($('svReshareSheet')) $('svReshareSheet').classList.add('hidden');
        if ($('svReplyInput')) $('svReplyInput').value = '';
        $('statusViewer').classList.add('hidden');
        if (!fromPopState && history.state && history.state.waslStatusOpen) {
            history.back();
        }
    }

    function syncStatusLikeUI(item) {
        const btn = $('svLikeBtn');
        const cnt = $('svLikeCount');
        if (!btn || !cnt || !item) return;
        btn.classList.toggle('liked', !!item.liked_by_me);
        cnt.textContent = String(item.likes_count || 0);
    }

    function openStatusViewer(group) {
        let currentIdx = 0;
        activeStatusGroup = group;
        state.statusViewerOpen = true;
        statusPaused = false;
        $('statusViewer').classList.remove('hidden');
        if ($('svReshareSheet')) $('svReshareSheet').classList.add('hidden');
        if ($('svReplyWrap')) $('svReplyWrap').classList.toggle('hidden', !!group.is_me);
        try { history.pushState({ waslStatusOpen: true }, ''); } catch (_) {}

        renderAvatar($('svAvatar'), { name: group.display_name, avatar_url: group.avatar_url, avatar_color: group.avatar_color });
        $('svName').textContent = group.is_me ? 'حالتي' : group.display_name;

        const bars = $('svProgressBars');
        bars.innerHTML = group.items.map(() => `<div class="sv-bar"><div class="sv-bar-fill"></div></div>`).join('');

        function showSlide(i) {
            clearTimeout(state.statusViewerTimer);
            if (i >= group.items.length) {
                closeStatusViewer(false);
                return;
            }
            currentIdx = i;
            const item = group.items[i];
            activeStatusItem = item;
            syncStatusLikeUI(item);
            $('svTime').textContent = formatClock(item.created_at);
            const body = $('svBody');
            if (item.status_type === 'image' && item.media_url) {
                body.style.background = '#000';
                body.innerHTML = `<img src="${item.media_url}" alt="status">${item.content ? `<p style="margin-top:12px;font-size:18px;">${escapeHtml(item.content)}</p>` : ''}`;
            } else if (item.status_type === 'video' && item.media_url) {
                body.style.background = '#000';
                body.innerHTML = `<video src="${item.media_url}" controls autoplay playsinline style="max-width:92vw;max-height:70vh;border-radius:14px;"></video>${item.content ? `<p style="margin-top:12px;font-size:18px;">${escapeHtml(item.content)}</p>` : ''}`;
            } else if (item.status_type === 'audio' && item.media_url) {
                body.style.background = item.bg_color || '#c2410c';
                body.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:16px;"><audio src="${item.media_url}" controls autoplay></audio>${item.content ? `<p style="font-size:20px;">${escapeHtml(item.content)}</p>` : ''}</div>`;
            } else {
                body.style.background = item.bg_color || '#c2410c';
                body.innerHTML = `<div>${escapeHtml(item.content)}</div>`;
            }
            const fills = bars.querySelectorAll('.sv-bar-fill');
            fills.forEach((f, k) => {
                f.style.transition = 'none';
                f.style.width = k < i ? '100%' : '0%';
            });
            requestAnimationFrame(() => {
                if (fills[i]) {
                    fills[i].style.transition = 'width 4.8s linear';
                    fills[i].style.width = '100%';
                }
            });
            if (!statusPaused) {
                state.statusViewerTimer = setTimeout(() => showSlide(i + 1), 4900);
            }
        }

        state.statusAdvanceFn = () => showSlide(currentIdx + 1);
        showSlide(0);
    }

    // Status Viewer Bottom Bar Events (Reply, Like, Reshare)
    if ($('svReplyInput')) {
        $('svReplyInput').addEventListener('focus', pauseStatusTimer);
        $('svReplyInput').addEventListener('blur', () => {
            if ($('svReshareSheet') && $('svReshareSheet').classList.contains('hidden')) {
                resumeStatusTimer();
            }
        });
        $('svReplyInput').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                $('svReplySendBtn').click();
            }
        });
    }

    if ($('svReplySendBtn')) {
        $('svReplySendBtn').addEventListener('click', async () => {
            if (!activeStatusItem) return;
            const txt = $('svReplyInput').value.trim();
            if (!txt) return;
            try {
                await api('/api/statuses/reply', 'POST', {
                    status_id: activeStatusItem.id,
                    content: txt
                });
                $('svReplyInput').value = '';
                $('svReplyInput').blur();
                toast('💬 تم إرسال ردك على الحالة');
                loadChats();
            } catch (err) { toast(err.message); }
        });
    }

    if ($('svLikeBtn')) {
        $('svLikeBtn').addEventListener('click', async () => {
            if (!activeStatusItem) return;
            try {
                const res = await api('/api/statuses/like', 'POST', { status_id: activeStatusItem.id });
                activeStatusItem.liked_by_me = res.liked;
                activeStatusItem.likes_count = res.likes_count;
                syncStatusLikeUI(activeStatusItem);
                if (res.liked) toast('❤️ أعجبتك الحالة');
            } catch (err) { toast(err.message); }
        });
    }

    if ($('svReshareBtn')) {
        $('svReshareBtn').addEventListener('click', () => {
            if (!activeStatusItem) return;
            const sheet = $('svReshareSheet');
            const isHidden = sheet.classList.contains('hidden');
            if (!isHidden) {
                sheet.classList.add('hidden');
                resumeStatusTimer();
                return;
            }
            pauseStatusTimer();
            const list = $('svReshareChats');
            list.innerHTML = '';
            (state.chats || []).forEach(c => {
                const row = document.createElement('div');
                row.className = 'user-result-row';
                row.style.cursor = 'pointer';
                row.innerHTML = `<div class="avatar sm"></div><div style="font-weight:600;font-size:13.5px;">${escapeHtml(c.title)}</div>`;
                renderAvatar(row.querySelector('.avatar'), { name: c.title, avatar_url: c.avatar_url, avatar_color: c.avatar_color });
                row.addEventListener('click', async () => {
                    try {
                        await api('/api/statuses/reshare', 'POST', {
                            status_id: activeStatusItem.id,
                            target_chat_id: c.id
                        });
                        sheet.classList.add('hidden');
                        resumeStatusTimer();
                        toast(`🔁 تمت مشاركة الحالة في ${c.title}`);
                        loadChats();
                    } catch (err) { toast(err.message); }
                });
                list.appendChild(row);
            });
            if (!state.chats || !state.chats.length) {
                list.innerHTML = '<div style="font-size:12px;color:var(--text-sec);text-align:center;padding:8px;">لا توجد محادثات بعد.</div>';
            }
            sheet.classList.remove('hidden');
        });
    }

    if ($('closeSvReshareBtn')) {
        $('closeSvReshareBtn').addEventListener('click', () => {
            $('svReshareSheet').classList.add('hidden');
            resumeStatusTimer();
        });
    }

    if ($('svReshareToStatusBtn')) {
        $('svReshareToStatusBtn').addEventListener('click', async () => {
            if (!activeStatusItem) return;
            try {
                await api('/api/statuses/reshare', 'POST', { status_id: activeStatusItem.id });
                $('svReshareSheet').classList.add('hidden');
                resumeStatusTimer();
                toast('✨ تمت إعادة مشاركة الحالة في حالتك');
                loadStatuses();
            } catch (err) { toast(err.message); }
        });
    }

    // Tap on status image/body -> skip to next slide (or exit if last slide!)
    $('svBody').addEventListener('click', () => {
        if (state.statusViewerOpen && typeof state.statusAdvanceFn === 'function') {
            state.statusAdvanceFn();
        }
    });
    $('closeStatusViewerBtn').addEventListener('click', () => closeStatusViewer(false));

    // Phone / Browser Back button closes Status Viewer cleanly
    window.addEventListener('popstate', () => {
        if (state.statusViewerOpen) {
            closeStatusViewer(true);
            return;
        }
        if ($('appShell') && $('appShell').classList.contains('mobile-chat-open')) {
            closeMobileChat(true);
            return;
        }
        if (activeSettingsSub !== 'settingsMain') {
            activeSettingsSub = 'settingsMain';
            document.querySelectorAll('.settings-screen').forEach(s => s.classList.toggle('active', s.id === 'settingsMain'));
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && state.statusViewerOpen) {
            closeStatusViewer(false);
        }
    });

    // ------------------------------------------------------------------
    // Starred Messages, Profile, Settings, Calls & Lightbox
    // ------------------------------------------------------------------
    async function loadStarred() {
        const data = await api('/api/starred');
        const list = $('starredList');
        list.innerHTML = '';
        if (!data.messages.length) {
            list.innerHTML = `<div class="empty-list-box">لا توجد رسائل مميزة بنجمة بعد.</div>`;
            return;
        }
        data.messages.forEach(m => {
            const card = document.createElement('div');
            card.className = 'chat-item';
            card.innerHTML = `<div class="chat-item-body"><div class="chat-item-top"><strong>${escapeHtml(m.sender_name)}</strong><span class="chat-item-time">${formatClock(m.created_at)}</span></div><div class="chat-item-preview">⭐ ${escapeHtml(m.content || m.media_name || m.msg_type)}</div></div>`;
            card.addEventListener('click', () => openChat(m.chat_id));
            list.appendChild(card);
        });
    }

    $('copyUsernameBtn').addEventListener('click', () => {
        if (!state.me) return;
        navigator.clipboard?.writeText('@' + state.me.username).catch(() => {});
        toast('تم نسخ المعرّف @' + state.me.username);
    });

    $('avatarFileInput').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const r = new FileReader();
        r.onload = async () => {
            try {
                const up = await api('/api/upload', 'POST', { filename: file.name, data_base64: r.result });
                const res = await api('/api/profile', 'POST', { avatar_url: up.url });
                state.me = res.user;
                syncProfileUI();
                toast('تم تحديث صورة البروفايل');
            } catch (err) { toast(err.message); }
        };
        r.readAsDataURL(file);
    });

    $('saveProfileBtn').addEventListener('click', async () => {
        try {
            const res = await api('/api/profile', 'POST', {
                display_name: $('profileNameInput').value.trim(),
                bio: $('profileBioInput').value.trim()
            });
            state.me = res.user;
            syncProfileUI();
            toast('✅ تم حفظ تعديلات البروفايل');
        } catch (err) { toast(err.message); }
    });

    $('logoutBtn').addEventListener('click', async () => {
        await api('/api/logout', 'POST').catch(() => {});
        if (state.eventSource) state.eventSource.close();
        localStorage.removeItem('wasl_token');
        state.token = '';
        state.me = null;
        resetSessionUI();
        $('appShell').classList.add('hidden');
        $('authScreen').classList.remove('hidden');
    });

    // Settings
    document.querySelectorAll('#themeSelector .theme-opt').forEach(b => {
        b.addEventListener('click', () => applyTheme(b.dataset.theme));
    });
    document.querySelectorAll('#wallpaperSelector .theme-opt').forEach(b => {
        b.addEventListener('click', () => applyWallpaper(b.dataset.wp));
    });
    document.querySelectorAll('#langSelector .theme-opt').forEach(b => {
        b.addEventListener('click', () => applyLang(b.dataset.lang));
    });
    $('soundSettingToggle').checked = WaslSound.enabled;
    $('soundSettingToggle').addEventListener('change', (e) => {
        WaslSound.enabled = e.target.checked;
        localStorage.setItem('wasl_sound', e.target.checked ? '1' : '0');
    });

    // ------------------------------------------------------------------
    // Real-Time Voice & Video Call Engine (Signaling + Accept/Reject + WebRTC)
    // ------------------------------------------------------------------
    function sendCallSignal(chatId, signal_type, is_video = false, data = null) {
        return api('/api/call/signal', 'POST', { chat_id: chatId, signal_type, is_video, data }).catch(() => {});
    }

    let pendingIceQueue = [];

    function resetCallUI() {
        WaslSound.stopRing();
        clearInterval(state.call.timerInt);
        pendingIceQueue = [];
        if (state.call.pc) {
            try { state.call.pc.ontrack = null; state.call.pc.onicecandidate = null; state.call.pc.close(); } catch (_) {}
        }
        if (state.call.localStream) {
            state.call.localStream.getTracks().forEach(t => t.stop());
        }
        state.call = {
            active: false, chatId: null, isVideo: false, direction: null,
            peer: null, timerInt: null, seconds: 0, muted: false, camOn: false,
            pc: null, localStream: null
        };
        $('callOverlay').classList.add('hidden');
        $('callTimer').classList.add('hidden');
        $('callTimer').textContent = '00:00';
        $('localVideo').classList.add('hidden');
        $('remoteVideo').classList.add('hidden');
        $('localVideo').srcObject = null;
        $('remoteVideo').srcObject = null;
        if ($('remoteAudio')) {
            $('remoteAudio').srcObject = null;
            $('remoteAudio').pause();
        }
        $('callMuteBtn').classList.remove('toggled');
        $('callCamBtn').classList.remove('toggled');
    }

    function startCallDurationTimer() {
        if (state.call.timerInt) return;
        state.call.seconds = 0;
        $('callTimer').classList.remove('hidden');
        $('callTimer').textContent = '00:00';
        state.call.timerInt = setInterval(() => {
            state.call.seconds++;
            const m = String(Math.floor(state.call.seconds / 60)).padStart(2, '0');
            const s = String(state.call.seconds % 60).padStart(2, '0');
            $('callTimer').textContent = `${m}:${s}`;
        }, 1000);
    }

    async function setupLocalMedia(isVideo) {
        if (!window.isSecureContext) {
            toast('⚠️ لنقل الصوت والصورة فعلياً على المتصفح/الجوال، يُفضّل فتح الموقع عبر HTTPS أو 127.0.0.1');
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            toast('⚠️ الجهاز لا يدعم الوصول للميكروفون/الكاميرا في هذا السياق');
            return null;
        }
        try {
            const constraints = {
                audio: { echoCancellation: true, noiseSuppression: true },
                video: isVideo ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } : false
            };
            const stream = await navigator.mediaDevices.getUserMedia(constraints);
            state.call.localStream = stream;
            if (isVideo) {
                $('localVideo').srcObject = stream;
                $('localVideo').classList.remove('hidden');
                $('localVideo').play().catch(() => {});
                state.call.camOn = true;
                $('callCamBtn').classList.add('toggled');
            }
            return stream;
        } catch (err) {
            toast('⚠️ تعذر فتح الميكروفون أو الكاميرا: ' + (err.message || 'تأكد من الصلاحيات و HTTPS'));
            return null;
        }
    }

    async function flushPendingIce(pc) {
        if (!pc || !pc.remoteDescription) return;
        while (pendingIceQueue.length) {
            const cand = pendingIceQueue.shift();
            try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch (_) {}
        }
    }

    function createPeerConnection(chatId, isVideo) {
        if (typeof RTCPeerConnection === 'undefined') {
            toast('⚠️ المتصفح لا يدعم WebRTC');
            return null;
        }
        if (state.call.pc) return state.call.pc;
        const pc = new RTCPeerConnection({
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' }
            ]
        });
        state.call.pc = pc;

        if (state.call.localStream) {
            state.call.localStream.getTracks().forEach(track => {
                pc.addTrack(track, state.call.localStream);
            });
        }

        pc.onicecandidate = (e) => {
            if (e.candidate) {
                sendCallSignal(chatId, 'webrtc_ice', isVideo, e.candidate);
            }
        };

        pc.ontrack = (e) => {
            const remoteStream = (e.streams && e.streams[0]) ? e.streams[0] : null;
            if (remoteStream) {
                if ($('remoteAudio')) {
                    $('remoteAudio').srcObject = remoteStream;
                    $('remoteAudio').play().catch(() => {});
                }
                if (isVideo || remoteStream.getVideoTracks().length > 0) {
                    $('remoteVideo').srcObject = remoteStream;
                    $('remoteVideo').classList.remove('hidden');
                    $('remoteVideo').play().catch(() => {});
                }
            }
        };

        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') {
                $('callStatusText').textContent = 'متصل • صوت وصورة مباشر';
                startCallDurationTimer();
            } else if (pc.connectionState === 'failed') {
                $('callStatusText').textContent = 'تعذر ربط الاتصال المباشر (تحقق من الشبكة)';
            }
        };

        return pc;
    }

    function openCallScreen({ chatId, title, avatar_url, avatar_color, isVideo, mode }) {
        renderAvatar($('callAvatar'), { name: title, avatar_url, avatar_color });
        $('callPeerName').textContent = title;
        $('callTypeLabel').textContent = isVideo ? 'مكالمة فيديو مشفّرة' : 'مكالمة صوتية مشفّرة';
        $('callOverlay').classList.remove('hidden');

        if (mode === 'incoming') {
            $('callStatusText').textContent = isVideo ? 'مكالمة فيديو واردة...' : 'مكالمة صوتية واردة...';
            $('callIncomingControls').classList.remove('hidden');
            $('callActiveControls').classList.add('hidden');
        } else {
            $('callStatusText').textContent = 'جارٍ الرنين...';
            $('callIncomingControls').classList.add('hidden');
            $('callActiveControls').classList.remove('hidden');
        }
    }

    async function startCall(isVideo) {
        const chat = state.chats.find(c => c.id === state.activeChatId);
        if (!chat) return;
        pendingIceQueue = [];
        state.call.active = true;
        state.call.chatId = chat.id;
        state.call.isVideo = isVideo;
        state.call.direction = 'out';

        openCallScreen({
            chatId: chat.id, title: chat.title,
            avatar_url: chat.avatar_url, avatar_color: chat.avatar_color,
            isVideo, mode: 'outgoing'
        });
        WaslSound.startRing();
        await setupLocalMedia(isVideo);
        createPeerConnection(chat.id, isVideo);
        sendCallSignal(chat.id, 'offer', isVideo);
        sendMessage({ msg_type: 'call', content: isVideo ? 'مكالمة فيديو' : 'مكالمة صوتية' }).catch(() => {});
    }

    async function handleCallSignal(payload) {
        const { chat_id, signal_type, is_video, from_user, data } = payload;

        if (signal_type === 'offer') {
            if (state.call.active) {
                sendCallSignal(chat_id, 'reject', is_video);
                return;
            }
            pendingIceQueue = [];
            state.call.active = true;
            state.call.chatId = chat_id;
            state.call.isVideo = is_video;
            state.call.direction = 'in';
            state.call.peer = from_user;

            openCallScreen({
                chatId: chat_id,
                title: from_user.display_name,
                avatar_url: from_user.avatar_url,
                avatar_color: from_user.avatar_color,
                isVideo: is_video,
                mode: 'incoming'
            });
            WaslSound.startRing();
            triggerNotification(from_user.display_name, is_video ? '📹 مكالمة فيديو واردة' : '📞 مكالمة صوتية واردة');
            return;
        }

        if (!state.call.active || state.call.chatId !== chat_id) return;

        if (signal_type === 'accept') {
            WaslSound.stopRing();
            $('callStatusText').textContent = 'جارٍ فتح قناة الصوت/الفيديو...';
            startCallDurationTimer();
            const pc = state.call.pc || createPeerConnection(chat_id, state.call.isVideo);
            if (pc) {
                try {
                    const offer = await pc.createOffer();
                    await pc.setLocalDescription(offer);
                    sendCallSignal(chat_id, 'webrtc_offer', state.call.isVideo, offer);
                } catch (_) {}
            }
            return;
        }

        if (signal_type === 'reject') {
            toast('تم رفض المكالمة');
            resetCallUI();
            return;
        }

        if (signal_type === 'end') {
            toast('انتهت المكالمة');
            resetCallUI();
            return;
        }

        if (signal_type === 'webrtc_offer' && data) {
            const pc = state.call.pc || createPeerConnection(chat_id, state.call.isVideo);
            if (pc) {
                try {
                    await pc.setRemoteDescription(new RTCSessionDescription(data));
                    await flushPendingIce(pc);
                    const ans = await pc.createAnswer();
                    await pc.setLocalDescription(ans);
                    sendCallSignal(chat_id, 'webrtc_answer', state.call.isVideo, ans);
                } catch (_) {}
            }
            return;
        }

        if (signal_type === 'webrtc_answer' && data && state.call.pc) {
            try {
                await state.call.pc.setRemoteDescription(new RTCSessionDescription(data));
                await flushPendingIce(state.call.pc);
            } catch (_) {}
            return;
        }

        if (signal_type === 'webrtc_ice' && data) {
            if (state.call.pc && state.call.pc.remoteDescription) {
                try { await state.call.pc.addIceCandidate(new RTCIceCandidate(data)); } catch (_) {}
            } else {
                pendingIceQueue.push(data);
            }
        }
    }

    $('voiceCallBtn').addEventListener('click', () => startCall(false));
    $('videoCallBtn').addEventListener('click', () => startCall(true));

    $('callAcceptBtn').addEventListener('click', async () => {
        if (!state.call.active) return;
        WaslSound.stopRing();
        $('callIncomingControls').classList.add('hidden');
        $('callActiveControls').classList.remove('hidden');
        $('callStatusText').textContent = 'جارٍ فتح قناة الصوت/الفيديو...';
        startCallDurationTimer();
        await setupLocalMedia(state.call.isVideo);
        createPeerConnection(state.call.chatId, state.call.isVideo);
        sendCallSignal(state.call.chatId, 'accept', state.call.isVideo);
    });

    $('callRejectBtn').addEventListener('click', () => {
        if (state.call.chatId) sendCallSignal(state.call.chatId, 'reject', state.call.isVideo);
        resetCallUI();
    });

    $('callEndBtn').addEventListener('click', () => {
        if (state.call.chatId) sendCallSignal(state.call.chatId, 'end', state.call.isVideo);
        resetCallUI();
    });

    $('callMuteBtn').addEventListener('click', () => {
        state.call.muted = !state.call.muted;
        $('callMuteBtn').classList.toggle('toggled', state.call.muted);
        if (state.call.localStream) {
            state.call.localStream.getAudioTracks().forEach(t => { t.enabled = !state.call.muted; });
        }
        toast(state.call.muted ? '🔇 تم كتم الميكروفون' : '🎙️ تم تشغيل الميكروفون');
    });

    $('callCamBtn').addEventListener('click', async () => {
        if (!state.call.localStream) {
            await setupLocalMedia(true);
            return;
        }
        const vidTracks = state.call.localStream.getVideoTracks();
        if (vidTracks.length) {
            state.call.camOn = !state.call.camOn;
            vidTracks.forEach(t => { t.enabled = state.call.camOn; });
            $('callCamBtn').classList.toggle('toggled', state.call.camOn);
            $('localVideo').classList.toggle('hidden', !state.call.camOn);
        } else {
            toast('هذه مكالمة صوتية فقط');
        }
    });

    $('closeLightboxBtn').addEventListener('click', () => $('imageLightbox').classList.add('hidden'));
    $('imageLightbox').addEventListener('click', (e) => {
        if (e.target === $('imageLightbox')) $('imageLightbox').classList.add('hidden');
    });


    // Auto-resize composer textarea
    $('messageInput').addEventListener('input', () => {
        const el = $('messageInput');
        el.style.height = 'auto';
        el.style.height = Math.min(el.scrollHeight, 110) + 'px';
    });

    // Unified Settings Sub-Views Navigation
    let activeSettingsSub = 'settingsMain';
    function openSettingsSub(subId) {
        activeSettingsSub = subId;
        document.querySelectorAll('.settings-screen').forEach(s => s.classList.toggle('active', s.id === subId));
        if (subId === 'sub-storage') updateStorageStats();
        if (subId !== 'settingsMain') {
            try { history.pushState({ waslSettingsSub: subId }, ''); } catch (_) {}
        }
    }
    document.querySelectorAll('[data-open-sub]').forEach(btn => {
        btn.addEventListener('click', () => openSettingsSub(btn.dataset.openSub));
    });
    document.querySelectorAll('.settings-back-btn').forEach(btn => {
        btn.addEventListener('click', () => openSettingsSub('settingsMain'));
    });

    if ($('clearCacheBtn')) {
        $('clearCacheBtn').addEventListener('click', () => {
            WaslCache.clearAll();
            toast('🗑️ تم مسح الذاكرة المؤقتة المحلية');
        });
    }
    if ($('enableNotifBtn')) {
        $('enableNotifBtn').addEventListener('click', async () => {
            if (window.AndroidBridge) {
                triggerNotification('وَصْل', 'الإشعارات الفورية مفعّلة بنجاح!');
                toast('✅ إشعارات الأندرويد مفعّلة');
                return;
            }
            if ('Notification' in window) {
                const perm = await Notification.requestPermission();
                toast(perm === 'granted' ? '✅ تم تفعيل الإشعارات' : 'تم رفض إذن الإشعارات');
            } else {
                toast('المتصفح لا يدعم إشعارات الويب');
            }
        });
    }


    // ------------------------------------------------------------------
    // Message Context Menu (Right-Click + Mobile Long-Press) & Swipe-to-Reply
    // ------------------------------------------------------------------
    function startReplyTo(m) {
        cancelEditMode();
        state.replyTo = m;
        $('replySenderName').textContent = m.sender_name;
        $('replyTextPreview').textContent = m.content || m.media_name || m.msg_type;
        $('replyBar').classList.remove('hidden');
        $('messageInput').focus();
    }

    function startEditMessage(m) {
        state.replyTo = null;
        $('replyBar').classList.add('hidden');
        state.editingMsg = m;
        $('editTextPreview').textContent = m.content;
        $('editBar').classList.remove('hidden');
        $('messageInput').value = m.content;
        updateMicSendIcon();
        $('messageInput').focus();
    }

    function cancelEditMode() {
        state.editingMsg = null;
        if ($('editBar')) $('editBar').classList.add('hidden');
    }
    if ($('cancelEditBtn')) {
        $('cancelEditBtn').addEventListener('click', () => {
            cancelEditMode();
            $('messageInput').value = '';
            updateMicSendIcon();
        });
    }

    function openForwardModal(m) {
        state.forwardMsg = m;
        const box = $('forwardChatsList');
        box.innerHTML = '';
        if (!state.chats.length) {
            box.innerHTML = '<div style="text-align:center;padding:18px;color:var(--text-sec);">لا توجد محادثات أخرى للتحويل إليها.</div>';
        } else {
            state.chats.forEach(c => {
                const row = document.createElement('div');
                row.className = 'user-result-row';
                row.innerHTML = `<div class="avatar sm"></div><div><strong>${escapeHtml(c.title)}</strong><div style="font-size:12px;color:var(--text-sec)">${c.is_group ? 'مجموعة' : '@' + (c.peer?.username || '')}</div></div>`;
                renderAvatar(row.querySelector('.avatar'), { name: c.title, avatar_url: c.avatar_url, avatar_color: c.avatar_color, online: !c.is_group && c.peer?.online });
                row.addEventListener('click', async () => {
                    try {
                        await api('/api/messages/forward', 'POST', {
                            message_id: state.forwardMsg.id,
                            target_chat_id: c.id
                        });
                        $('forwardModal').classList.add('hidden');
                        toast(`↪️ تم تحويل الرسالة إلى ${c.title}`);
                        loadChats();
                    } catch (err) { toast(err.message); }
                });
                box.appendChild(row);
            });
        }
        $('forwardModal').classList.remove('hidden');
    }

    function closeMsgContextMenu() {
        state.ctxMsg = null;
        $('msgContextMenu').classList.add('hidden');
        $('msgContextBackdrop').classList.add('hidden');
    }

    function openMsgContextMenu(m, clientX, clientY) {
        if (!m || m.deleted || m.msg_type === 'system') return;
        state.ctxMsg = m;
        const isOut = m.sender_id === state.me.id;

        // Populate quick reactions
        $('ctxReactRow').innerHTML = QUICK_REACTIONS.map(em =>
            `<button class="ctx-react-btn" data-ctx-react="${em}">${em}</button>`
        ).join('');

        $('ctxCopyBtn').classList.toggle('hidden', !m.content);
        $('ctxEditBtn').classList.toggle('hidden', !(isOut && m.msg_type === 'text'));
        $('ctxDeleteBtn').classList.toggle('hidden', !isOut);
        $('ctxStarLabel').textContent = m.starred ? 'إزالة النجمة' : 'تمييز بنجمة';

        const menu = $('msgContextMenu');
        $('msgContextBackdrop').classList.remove('hidden');
        menu.classList.remove('hidden');

        // Keep menu fully inside viewport
        const mw = menu.offsetWidth || 224;
        const mh = menu.offsetHeight || 290;
        let x = Math.min(Math.max(12, clientX - mw / 2), window.innerWidth - mw - 12);
        let y = Math.min(Math.max(12, clientY - 20), window.innerHeight - mh - 12);
        menu.style.left = `${x}px`;
        menu.style.top = `${y}px`;
    }

    $('msgContextBackdrop').addEventListener('click', closeMsgContextMenu);

    $('msgContextMenu').addEventListener('click', async (e) => {
        const reactBtn = e.target.closest('[data-ctx-react]');
        if (reactBtn && state.ctxMsg) {
            const mid = state.ctxMsg.id;
            const em = reactBtn.dataset.ctxReact;
            closeMsgContextMenu();
            await api('/api/messages/react', 'POST', { message_id: mid, emoji: em }).catch(() => {});
            return;
        }
        const actBtn = e.target.closest('[data-ctx]');
        if (!actBtn || !state.ctxMsg) return;
        const m = state.ctxMsg;
        const act = actBtn.dataset.ctx;
        closeMsgContextMenu();

        if (act === 'reply') {
            startReplyTo(m);
        } else if (act === 'copy') {
            navigator.clipboard?.writeText(m.content || '').catch(() => {});
            toast('📋 تم نسخ النص');
        } else if (act === 'forward') {
            openForwardModal(m);
        } else if (act === 'edit') {
            startEditMessage(m);
        } else if (act === 'star') {
            const res = await api('/api/messages/star', 'POST', { message_id: m.id });
            m.starred = res.starred;
            renderMessages();
            toast(res.starred ? '⭐ تم تمييز الرسالة بنجمة' : 'تمت إزالة النجمة');
        } else if (act === 'delete') {
            await api('/api/messages/delete', 'POST', { message_id: m.id });
        }
    });

    // Desktop Right-Click on any message bubble
    $('messagesArea').addEventListener('contextmenu', (e) => {
        const row = e.target.closest('.msg-row');
        if (!row || !row.dataset.msgId) return;
        const m = state.messages.find(x => x.id === Number(row.dataset.msgId));
        if (!m || m.deleted) return;
        e.preventDefault();
        openMsgContextMenu(m, e.clientX, e.clientY);
    });

    // Mobile Long-Press (Context Menu) + Swipe Right/Left to Reply
    let touchState = { row: null, msg: null, startX: 0, startY: 0, dx: 0, swiping: false, longTimer: null };

    $('messagesArea').addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        const row = e.target.closest('.msg-row');
        if (!row || !row.dataset.msgId) return;
        const m = state.messages.find(x => x.id === Number(row.dataset.msgId));
        if (!m || m.deleted) return;

        const t = e.touches[0];
        touchState = { row, msg: m, startX: t.clientX, startY: t.clientY, dx: 0, swiping: false, longTimer: null };
        touchState.longTimer = setTimeout(() => {
            if (!touchState.swiping && touchState.msg) {
                if (navigator.vibrate) navigator.vibrate(25);
                openMsgContextMenu(touchState.msg, t.clientX, t.clientY);
                touchState.msg = null;
            }
        }, 450);
    }, { passive: true });

    $('messagesArea').addEventListener('touchmove', (e) => {
        if (!touchState.row || !touchState.msg) return;
        const t = e.touches[0];
        const dx = t.clientX - touchState.startX;
        const dy = t.clientY - touchState.startY;

        if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
            clearTimeout(touchState.longTimer);
        }
        // Horizontal swipe ONLY from Left to Right (dx > 12)
        if (dx > 12 && dx > Math.abs(dy)) {
            touchState.swiping = true;
            const clamped = Math.min(78, dx);
            touchState.dx = clamped;
            touchState.row.classList.add('swiping');
            touchState.row.style.transform = `translate3d(${clamped}px, 0, 0)`;
            touchState.row.classList.toggle('swipe-ready', clamped >= 48);
        }
    }, { passive: true });

    $('messagesArea').addEventListener('touchend', () => {
        clearTimeout(touchState.longTimer);
        if (touchState.row) {
            touchState.row.classList.remove('swiping', 'swipe-ready');
            touchState.row.style.transform = '';
            if (touchState.swiping && Math.abs(touchState.dx) >= 48 && touchState.msg) {
                if (navigator.vibrate) navigator.vibrate(18);
                startReplyTo(touchState.msg);
            }
        }
        touchState = { row: null, msg: null, startX: 0, startY: 0, dx: 0, swiping: false, longTimer: null };
    }, { passive: true });

    // ------------------------------------------------------------------
    // Cloud Server Config UI (Firebase Realtime Database URL)
    // ------------------------------------------------------------------
    function updateCloudBadge() {
        const lbl = $('cloudStatusLabel');
        if (!lbl || !Wasl.backend) return;
        lbl.textContent = Wasl.backend.mode === 'cloud'
            ? '☁️ متصل بالسيرفر السحابي المشترك'
            : '📱 وضع محلي (جهاز واحد) — اضغط لربط السيرفر السحابي';
    }
    updateCloudBadge();

    if ($('openCloudModalBtn')) {
        $('openCloudModalBtn').addEventListener('click', () => {
            if ($('cloudDbUrlInput')) $('cloudDbUrlInput').value = (Wasl.backend && Wasl.backend.cloudUrl) || '';
            $('cloudConfigModal').classList.remove('hidden');
        });
    }
    if ($('saveCloudDbBtn')) {
        $('saveCloudDbBtn').addEventListener('click', () => {
            const val = $('cloudDbUrlInput').value.trim();
            if (!/^https:\/\/.+/.test(val)) {
                return toast('أدخل رابطاً صحيحاً يبدأ بـ https://');
            }
            Wasl.backend.setCloudDbUrl(val);
            updateCloudBadge();
            $('cloudConfigModal').classList.add('hidden');
            toast('☁️ تم ربط السيرفر السحابي بنجاح!');
        });
    }
    if ($('clearCloudDbBtn')) {
        $('clearCloudDbBtn').addEventListener('click', () => {
            Wasl.backend.setCloudDbUrl('');
            updateCloudBadge();
            $('cloudConfigModal').classList.add('hidden');
            toast('تم التبديل للوضع المحلي');
        });
    }

    // ------------------------------------------------------------------
    // Boot
    // ------------------------------------------------------------------
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('./sw.js').catch(() => {});
        });
    }

    applyTheme(state.theme);
    applyWallpaper(state.wallpaper);
    applyLang(state.lang);

    (async function boot() {
        if (state.token) {
            try {
                const res = await api('/api/me');
                state.me = res.user;
                enterApp();
                return;
            } catch (_) {
                localStorage.removeItem('wasl_token');
                state.token = '';
            }
        }
        $('authScreen').classList.remove('hidden');
        updateAuthGlider();
    })();
})();
