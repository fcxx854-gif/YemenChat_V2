window.Wasl = window.Wasl || {};

Wasl.cache = {
    prefix() { return Wasl.state.me ? `wasl_c_${Wasl.state.me.id}_` : 'wasl_c_0_'; },
    saveChats(chats) {
        try { localStorage.setItem(this.prefix() + 'chats', JSON.stringify(chats)); } catch (_) {}
        this.updateStats();
    },
    loadChats() {
        try {
            const raw = localStorage.getItem(this.prefix() + 'chats');
            return raw ? JSON.parse(raw) : null;
        } catch (_) { return null; }
    },
    saveMessages(chatId, msgs) {
        try {
            localStorage.setItem(this.prefix() + 'm_' + chatId, JSON.stringify(msgs.slice(-120)));
        } catch (_) {}
        this.updateStats();
    },
    loadMessages(chatId) {
        try {
            const raw = localStorage.getItem(this.prefix() + 'm_' + chatId);
            return raw ? JSON.parse(raw) : null;
        } catch (_) { return null; }
    },
    clearAll() {
        const p = this.prefix();
        Object.keys(localStorage).forEach(k => { if (k.startsWith(p)) localStorage.removeItem(k); });
        this.updateStats();
    },
    getSizeKB() {
        const p = this.prefix();
        let bytes = 0;
        Object.keys(localStorage).forEach(k => {
            if (k.startsWith(p)) bytes += (localStorage.getItem(k) || '').length * 2;
        });
        return (bytes / 1024).toFixed(1);
    },
    updateStats() {
        const kb = this.getSizeKB();
        const el1 = Wasl.$('storageUsedText');
        const el2 = Wasl.$('cacheSizeLabel');
        if (el1) el1.textContent = `${kb} KB`;
        if (el2) el2.textContent = `محفوظ محلياً: ${kb} KB لفتح فوري`;
    }
};
