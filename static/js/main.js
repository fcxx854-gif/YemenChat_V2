async function sendMessage(payload) {
        if (!state.activeChatId) return;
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

        const chatId = state.activeChatId;
        const replyObj = state.replyTo;
        const body = {
            chat_id: chatId,
            reply_to_id: replyObj ? replyObj.id : null,
            ...payload
        };

        // 1. عرض الرسالة فوراً على الشاشة (Optimistic UI)
        const tempId = -Date.now();
        const tempMsg = {
            id: tempId,
            chat_id: chatId,
            sender_id: state.me.id,
            sender_name: state.me.display_name,
            sender_username: state.me.username,
            sender_color: state.me.avatar_color,
            msg_type: payload.msg_type || 'text',
            content: payload.content || '',
            media_url: payload.media_url || '',
            media_name: payload.media_name || '',
            reply_to: replyObj ? {
                id: replyObj.id,
                sender_name: replyObj.sender_name,
                msg_type: replyObj.msg_type,
                content: replyObj.content || ''
            } : null,
            deleted: false, edited: false, forwarded: false,
            reactions: {}, my_reaction: null, starred: false, is_read: false,
            created_at: Math.floor(Date.now() / 1000)
        };

        state.replyTo = null;
        $('replyBar').classList.add('hidden');
        WaslSound.play('sent');
        state.messages.push(tempMsg);
        if (launchRect) {
            state.lastLaunchRect = launchRect;
            state.lastAnimatedMsgId = tempId;
        }
        renderMessages(true);

        // 2. الإرسال الفعلي للسيرفر في الخلفية
        try {
            const res = await api('/api/messages', 'POST', body);
            const idx = state.messages.findIndex(m => m.id === tempId);
            if (idx !== -1) {
                state.messages[idx] = res.message;
            } else if (!state.messages.some(m => m.id === res.message.id)) {
                state.messages.push(res.message);
            }
            WaslCache.saveMessages(chatId, state.messages);
            renderMessages();
            loadChats();
        } catch (err) {
            state.messages = state.messages.filter(m => m.id !== tempId);
            renderMessages();
            toast('فشل إرسال الرسالة: ' + err.message);
        }
    }
