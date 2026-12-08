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

            // حفظ الرسالة وتحديث القراءة بالتوازي دفعة واحدة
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
