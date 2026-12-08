const WaslSound = {
    enabled: localStorage.getItem('wasl_sound') !== '0',
    ctx: null,
    buffers: {},
    ringNode: null,

    ensureCtx() {
        if (!this.ctx) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (Ctx) this.ctx = new Ctx();
        }
        if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }
        return this.ctx;
    },

    async init() {
        const files = {
            sent: './static/sounds/msg_sent.wav',
            recv: './static/sounds/msg_recv.wav',
            notify: './static/sounds/notify.wav',
            ring: './static/sounds/call_ring.wav'
        };
        const ctx = this.ensureCtx();
        if (!ctx) return;
        await Promise.all(Object.entries(files).map(async ([k, url]) => {
            try {
                const r = await fetch(url);
                const ab = await r.arrayBuffer();
                this.buffers[k] = await ctx.decodeAudioData(ab);
            } catch (_) {}
        }));
    },

    play(name) {
        if (!this.enabled) return;
        const ctx = this.ensureCtx();
        if (!ctx || !this.buffers[name]) return;
        const src = ctx.createBufferSource();
        src.buffer = this.buffers[name];
        src.connect(ctx.destination);
        src.start(0);
    },

    startRing() {
        this.stopRing();
        if (!this.enabled) return;
        const ctx = this.ensureCtx();
        if (!ctx || !this.buffers.ring) return;
        const src = ctx.createBufferSource();
        src.buffer = this.buffers.ring;
        src.loop = true;
        src.connect(ctx.destination);
        src.start(0);
        this.ringNode = src;
    },

    stopRing() {
        if (this.ringNode) {
            try { this.ringNode.stop(); } catch (_) {}
            this.ringNode = null;
        }
    }
};
