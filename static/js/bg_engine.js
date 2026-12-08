(function () {
    'use strict';

    window.WaslBgEngine = {
        canvas: null,
        ctx: null,
        layer: null,
        style: 'constellation',
        animated: true,
        rafId: null,
        lastFrameTime: 0,
        particles: [],
        width: 0,
        height: 0,
        themeColorRGB: '249, 115, 22',
        secondaryColorRGB: '253, 186, 116',

        init() {
            this.canvas = document.getElementById('chatBgCanvas');
            this.layer = document.getElementById('chatBgLayer');
            if (!this.canvas || !this.layer) return;
            this.ctx = this.canvas.getContext('2d', { alpha: true });
            this.readThemeColors();
            this.resize();
            window.addEventListener('resize', () => this.resize(), { passive: true });
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) {
                    this.stopLoop();
                } else {
                    this.apply(this.style, this.animated);
                }
            });
        },

        readThemeColors() {
            const theme = document.documentElement.getAttribute('data-theme') || 'orange-dark';
            if (theme.startsWith('orange')) {
                this.themeColorRGB = theme.endsWith('light') ? '234, 88, 12' : '249, 115, 22';
                this.secondaryColorRGB = theme.endsWith('light') ? '251, 146, 60' : '253, 186, 116';
            } else {
                this.themeColorRGB = theme.endsWith('light') ? '37, 99, 235' : '59, 130, 246';
                this.secondaryColorRGB = theme.endsWith('light') ? '96, 165, 250' : '125, 211, 252';
            }
        },

        resize() {
            if (!this.canvas || !this.canvas.parentElement) return;
            const rect = this.canvas.parentElement.getBoundingClientRect();
            const w = Math.max(1, Math.floor(rect.width));
            const h = Math.max(1, Math.floor(rect.height));
            // Skip if dimensions didn't actually change (prevents lag on mobile keyboard/scroll)
            if (w === this.width && h === this.height && this.particles.length > 0) return;

            // Cap DPR to 1 on mobile to prevent GPU thermal throttling & animation lag
            const isMobile = window.innerWidth <= 768;
            const dpr = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
            this.width = w;
            this.height = h;
            this.canvas.width = Math.floor(w * dpr);
            this.canvas.height = Math.floor(h * dpr);
            this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            if (this.style === 'constellation' || this.style === 'bokeh') {
                this.seedParticles();
                this.drawFrame(performance.now());
            }
        },

        seedParticles() {
            const area = this.width * this.height;
            const isConst = this.style === 'constellation';
            const isMobile = window.innerWidth <= 768;
            const count = isConst
                ? Math.min(isMobile ? 24 : 38, Math.max(14, Math.floor(area / 22000)))
                : Math.min(isMobile ? 14 : 22, Math.max(8, Math.floor(area / 36000)));
            this.particles = [];
            for (let i = 0; i < count; i++) {
                this.particles.push({
                    x: Math.random() * this.width,
                    y: Math.random() * this.height,
                    vx: isConst ? (Math.random() - 0.5) * 0.42 : (Math.random() - 0.5) * 0.22,
                    vy: isConst ? (Math.random() - 0.5) * 0.42 : -(0.18 + Math.random() * 0.38),
                    r: isConst ? (1.4 + Math.random() * 1.9) : (10 + Math.random() * 24),
                    a: isConst ? (0.32 + Math.random() * 0.45) : (0.04 + Math.random() * 0.08),
                    phase: Math.random() * Math.PI * 2
                });
            }
        },

        stopLoop() {
            if (this.rafId) {
                cancelAnimationFrame(this.rafId);
                this.rafId = null;
            }
        },

        apply(style, animated) {
            if (!this.layer) this.init();
            if (!this.layer) return;

            if (style === 'glow') style = 'aurora';
            const valid = ['constellation', 'aurora', 'grid', 'bokeh', 'doodle', 'solid'];
            if (!valid.includes(style)) style = 'constellation';

            const styleChanged = (this.style !== style);
            this.style = style;
            this.animated = Boolean(animated);
            this.readThemeColors();
            this.stopLoop();

            this.layer.className = 'chat-bg-layer wp-' + style + (this.animated ? '' : ' bg-paused');

            const useCanvas = (style === 'constellation' || style === 'bokeh');
            this.canvas.classList.toggle('hidden', !useCanvas);

            if (useCanvas) {
                this.resize();
                if (styleChanged || this.particles.length === 0) {
                    this.seedParticles();
                }
                // Draw immediately so there is ZERO blank frame when opening a chat!
                this.drawFrame(performance.now());

                if (this.animated && !document.hidden) {
                    this.lastFrameTime = 0;
                    const loop = (ts) => {
                        // Throttle to ~30fps (33ms) for buttery smooth yet cool-running mobile performance
                        if (ts - this.lastFrameTime >= 33) {
                            this.lastFrameTime = ts;
                            this.drawFrame(ts);
                        }
                        this.rafId = requestAnimationFrame(loop);
                    };
                    this.rafId = requestAnimationFrame(loop);
                }
            }
        },

        drawFrame(ts) {
            if (!this.ctx || this.width <= 1 || this.height <= 1) return;
            const ctx = this.ctx;
            const w = this.width;
            const h = this.height;
            ctx.clearRect(0, 0, w, h);

            const isConst = this.style === 'constellation';
            const rgb = this.themeColorRGB;
            const rgb2 = this.secondaryColorRGB;

            for (let i = 0; i < this.particles.length; i++) {
                const p = this.particles[i];
                if (this.animated) {
                    p.x += p.vx;
                    p.y += p.vy;
                    if (isConst) {
                        if (p.x < 0 || p.x > w) p.vx *= -1;
                        if (p.y < 0 || p.y > h) p.vy *= -1;
                    } else {
                        if (p.y < -p.r * 2) { p.y = h + p.r * 2; p.x = Math.random() * w; }
                        if (p.x < -p.r * 2) p.x = w + p.r * 2;
                        if (p.x > w + p.r * 2) p.x = -p.r * 2;
                    }
                }

                if (isConst) {
                    const pulse = this.animated ? (0.75 + 0.25 * Math.sin(ts * 0.0018 + p.phase)) : 0.9;
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                    ctx.fillStyle = `rgba(${rgb2}, ${(p.a * pulse).toFixed(3)})`;
                    ctx.fill();
                } else {
                    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
                    grad.addColorStop(0, `rgba(${rgb}, ${p.a.toFixed(3)})`);
                    grad.addColorStop(1, `rgba(${rgb}, 0)`);
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                    ctx.fillStyle = grad;
                    ctx.fill();
                }
            }

            if (isConst) {
                const maxDistSq = 110 * 110;
                ctx.lineWidth = 0.8;
                for (let i = 0; i < this.particles.length; i++) {
                    const a = this.particles[i];
                    for (let j = i + 1; j < this.particles.length; j++) {
                        const b = this.particles[j];
                        const dx = a.x - b.x;
                        const dy = a.y - b.y;
                        const d2 = dx * dx + dy * dy;
                        if (d2 < maxDistSq) {
                            const alpha = (1 - Math.sqrt(d2) / 110) * 0.17;
                            ctx.strokeStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
                            ctx.beginPath();
                            ctx.moveTo(a.x, a.y);
                            ctx.lineTo(b.x, b.y);
                            ctx.stroke();
                        }
                    }
                }
            }
        }
    };
})();
