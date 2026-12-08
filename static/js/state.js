window.Wasl = window.Wasl || {};

Wasl.EMOJIS = [
    '😀','😂','🥹','😍','🥰','😎','🤔','😮','😢','😡',
    '👍','👎','👏','🙏','🤝','❤️','🔥','✨','🎉','💯',
    '🌹','🌙','⭐','☕','🎧','💻','📱','📷','🎤','📌',
    '✅','❌'
];
Wasl.QUICK_REACTIONS = ['❤️','😂','😮','😢','🙏','👍'];

Wasl.state = {
    token: localStorage.getItem('wasl_token') || '',
    me: null,
    authMode: 'login',
    lang: localStorage.getItem('wasl_lang') || 'ar',
    theme: localStorage.getItem('wasl_theme') || 'blue-dark',
    wallpaper: localStorage.getItem('wasl_wp') || 'doodle',
    chats: [],
    activeChatId: null,
    messages: [],
    filter: 'all',
    searchQuery: '',
    inChatSearch: '',
    replyTo: null,
    eventSource: null,
    typingTimeout: null,
    peerTypingTimer: null,
    mediaRecorder: null,
    recChunks: [],
    recInterval: null,
    recSeconds: 0,
    recCancelled: false,
    statuses: [],
    statusColor: '#1e3a8a',
    statusImageData: null,
    statusViewerTimer: null,
    statusViewerOpen: false,
    statusAdvanceFn: null,
    lastLaunchRect: null,
    lastAnimatedMsgId: null,
    call: {
        active: false, chatId: null, isVideo: false, direction: null,
        peer: null, timerInt: null, seconds: 0, muted: false, camOn: false,
        pc: null, localStream: null
    }
};

Wasl.$ = id => document.getElementById(id);

Wasl.toast = function (msg) {
    const el = Wasl.$('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 2600);
};

Wasl.escapeHtml = function (s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
};

Wasl.formatClock = function (ts) {
    if (!ts) return '';
    return new Date(ts * 1000).toLocaleTimeString(
        Wasl.state.lang === 'ar' ? 'ar-YE' : 'en-US',
        { hour: '2-digit', minute: '2-digit' }
    );
};

Wasl.formatDateHeader = function (ts) {
    const d = new Date(ts * 1000);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return Wasl.state.lang === 'ar' ? 'اليوم' : 'Today';
    const yest = new Date(Date.now() - 86400000);
    if (d.toDateString() === yest.toDateString()) return Wasl.state.lang === 'ar' ? 'أمس' : 'Yesterday';
    return d.toLocaleDateString(Wasl.state.lang === 'ar' ? 'ar-YE' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' });
};

Wasl.renderAvatar = function (el, { name = '؟', avatar_url = '', avatar_color = '#2563eb', online = false }) {
    if (!el) return;
    el.style.backgroundColor = avatar_color || '#2563eb';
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
};

Wasl.triggerNotification = function (title, body) {
    if (window.AndroidBridge && typeof window.AndroidBridge.showNotification === 'function') {
        try { window.AndroidBridge.showNotification(title, body); return; } catch (_) {}
    }
    if ('Notification' in window && Notification.permission === 'granted') {
        try { new Notification(title, { body, dir: 'rtl' }); } catch (_) {}
    }
};
