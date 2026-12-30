// Main-screen side of a room: creates it, shows the QR code, publishes game
// state to the phones and receives their actions.
window.roomHost = (() => {
    const STORAGE_KEY = 'hyttehits_room';
    const RETRY_MS = 5000;
    let room = null;
    let stream = null;
    let handlers = {};
    let lastSeq = 0;
    let latestState = null;
    let dirty = false;
    let publishing = false;
    let opening = null;

    function savedRoom() {
        try {
            return JSON.parse(sessionStorage.getItem(STORAGE_KEY)) || {};
        } catch (error) {
            return {};
        }
    }

    // Creates the room, or resumes it after a reload or an API restart
    async function open() {
        const response = await fetch('/api/rooms', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(room || savedRoom())
        });
        if (!response.ok) throw new Error('Could not open room');
        const { code, hostToken, seq } = await response.json();
        // Only skip old actions when this page has not seen the room before
        if (!room || room.code !== code) lastSeq = seq;
        room = { code, hostToken };
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(room));
        listen();
        handlers.onOpen(code, joinUrl());
        dirty = true;
        flush();
    }

    function reopen() {
        if (opening) return;
        opening = open()
            .then(() => { opening = null; })
            .catch(error => {
                console.error('Room unavailable, retrying:', error);
                handlers.onUnavailable();
                setTimeout(() => { opening = null; reopen(); }, RETRY_MS);
            });
    }

    function listen() {
        if (stream) stream.close();
        const source = new EventSource(`/api/rooms/${room.code}/host?token=${room.hostToken}&after=${lastSeq}`);
        stream = source;
        source.addEventListener('action', event => {
            const action = JSON.parse(event.data);
            if (action.seq <= lastSeq) return;
            lastSeq = action.seq;
            handlers.onAction(action);
        });
        source.addEventListener('presence', event => handlers.onPresence(JSON.parse(event.data)));
        source.onerror = () => {
            // CLOSED means the server refused us, e.g. because the room is gone
            if (source.readyState === EventSource.CLOSED && source === stream) setTimeout(reopen, 1000);
        };
    }

    // Sends the newest state, one request at a time so states cannot arrive out of order
    async function flush() {
        if (publishing || !room || !latestState) return;
        publishing = true;
        while (dirty) {
            dirty = false;
            try {
                const response = await fetch(`/api/rooms/${room.code}/state`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json', 'X-Host-Token': room.hostToken },
                    body: JSON.stringify(latestState)
                });
                if (response.status === 404 || response.status === 403) {
                    reopen();
                    break;
                }
            } catch (error) {
                dirty = true;
                setTimeout(flush, 2000);
                break;
            }
        }
        publishing = false;
    }

    function joinUrl() {
        return `${location.origin}/join?c=${room.code}`;
    }

    return {
        start(callbacks) {
            handlers = callbacks;
            reopen();
        },
        publish(state) {
            latestState = state;
            dirty = true;
            flush();
        },
        drawQr(element, url) {
            const qr = qrcode(0, 'M');
            qr.addData(url);
            qr.make();
            element.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
        }
    };
})();
