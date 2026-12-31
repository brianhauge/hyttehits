// Phone side of a room. Shows the player's own timeline and sends guesses to the
// main screen, which decides everything. This page only draws the state it is sent.
const $ = id => document.getElementById(id);
const REJOIN_MS = 4000;

let code = (new URLSearchParams(location.search).get('c') || '').toUpperCase();
let session = null; // { playerId, token, name, replaces }. playerId is the server's id for this phone.
let state = null;
let stream = null;
let selected = null; // { turn, position } picked on this phone
let sentTurn = null; // Turn for which this phone has locked a guess or pressed next
let choosing = false; // The join form is open
let joinedWhenOpened = false; // It was opened to change name, not to join
let lastJoin = 0;

const storageKey = () => `hyttehits_player_${code}`;

function show(viewId) {
    document.querySelectorAll('.view').forEach(view => { view.hidden = view.id !== viewId; });
    if (viewId !== 'game-view') $('action-bar').hidden = true;
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
}

async function api(path, body) {
    const response = await fetch(`/api/rooms/${code}${path}`, body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
    if (!response.ok) throw Object.assign(new Error('Request failed'), { status: response.status });
    return response.json();
}

function sendAction(action) {
    return api('/actions', { playerId: session.playerId, token: session.token, action });
}

function saveSession() {
    localStorage.setItem(storageKey(), JSON.stringify(session));
}

function me() {
    return state && session && state.players.find(player => player.phoneId === session.playerId);
}

// ---------- Joining ----------

async function openRoom() {
    $('message').textContent = '';
    if (!code) {
        show('code-view');
        return;
    }
    try {
        state = (await api('')).state;
    } catch (error) {
        if (error.status === 404) {
            $('message').textContent = 'Spillet blev ikke fundet. Tjek koden på storskærmen.';
            show('code-view');
        } else {
            $('message').textContent = 'Ingen forbindelse. Prøver igen...';
            setTimeout(openRoom, 3000);
        }
        return;
    }
    history.replaceState(null, '', `/join?c=${code}`);
    try {
        session = JSON.parse(localStorage.getItem(storageKey()));
    } catch (error) {
        session = null;
    }
    if (session) {
        connect();
    } else {
        openJoinForm();
    }
}

function openJoinForm() {
    choosing = true;
    joinedWhenOpened = Boolean(me());
    show('join-view');
    $('name-input').value = session ? session.name : localStorage.getItem('hyttehits_player_name') || '';
    drawPlayerOptions();
}

function playerOption(value, label, color) {
    const option = element('label', 'player-option', '');
    option.style.setProperty('--player-color', color);
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'player';
    radio.value = value;
    option.append(radio, element('span', '', label));
    return option;
}

const chosenOption = () => document.querySelector('input[name="player"]:checked');

// Players without a phone can be taken over, e.g. if they were added on the main screen
function drawPlayerOptions() {
    const free = state && !me() ? state.players.filter(player => player.free) : [];
    const wanted = chosenOption() ? chosenOption().value : 'new';
    const options = free.map(player => playerOption(String(player.id), player.name, player.color));
    if (!state || state.canAddPlayer) options.unshift(playerOption('new', 'Ny spiller', '#ffffff'));
    $('player-options').replaceChildren(...options);
    $('player-choice').hidden = free.length === 0;
    const radios = options.map(option => option.querySelector('input'));
    const selectedRadio = radios.find(radio => radio.value === wanted) || radios[0];
    if (selectedRadio) selectedRadio.checked = true;
    toggleNameField();
}

function toggleNameField() {
    const isNew = !chosenOption() || chosenOption().value === 'new';
    $('name-field').hidden = !isNew;
    $('name-input').required = isNew;
}

async function submitJoin(event) {
    event.preventDefault();
    const choice = chosenOption();
    const taken = state && choice && state.players.find(player => String(player.id) === choice.value);
    const name = taken ? taken.name : $('name-input').value.trim();
    if (!name) return;
    const button = event.target.querySelector('button');
    button.disabled = true;
    $('message').textContent = '';
    try {
        session = {
            ...(session || await api('/players', {})),
            name
        };
        saveSession();
        if (!taken) localStorage.setItem('hyttehits_player_name', name);
        if (state) delete state.turnedAway[session.playerId];
        await sendJoin(taken ? taken.id : null);
        choosing = false;
        connect();
        render();
    } catch (error) {
        if (error.status === 403) session = null;
        $('message').textContent = error.status === 409
            ? 'Der er ikke plads til flere spillere.'
            : 'Det lykkedes ikke at deltage. Prøv igen.';
    } finally {
        button.disabled = false;
    }
}

function sendJoin(takeOver = null) {
    lastJoin = Date.now();
    return sendAction({ type: 'join', name: session.name, takeOver, replaces: session.replaces });
}

// ---------- Connection ----------

function connect() {
    if (stream && stream.readyState !== EventSource.CLOSED) return;
    const source = new EventSource(`/api/rooms/${code}/events?player=${session.playerId}&token=${session.token}`);
    stream = source;
    source.addEventListener('state', event => {
        state = JSON.parse(event.data);
        $('message').textContent = '';
        if (choosing && !joinedWhenOpened && me()) choosing = false;
        rememberName();
        rejoinIfForgotten();
        render();
    });
    source.onerror = () => {
        $('message').textContent = 'Forbindelsen blev afbrudt. Prøver igen...';
        if (source.readyState === EventSource.CLOSED) setTimeout(renewSession, 2000);
    };
}

// The server no longer knows us, e.g. after a restart. Get a new identity and
// join again with the same name.
async function renewSession() {
    try {
        const identity = await api('/players', {});
        session = { ...session, ...identity, replaces: session.playerId };
        saveSession();
        await sendJoin();
        connect();
    } catch (error) {
        $('message').textContent = error.status === 404
            ? 'Spillet er ikke åbent på storskærmen. Prøver igen...'
            : 'Ingen forbindelse. Prøver igen...';
        setTimeout(renewSession, 3000);
    }
}

// The name can be changed on the main screen
function rememberName() {
    if (!me() || me().name === session.name) return;
    session.name = me().name;
    saveSession();
}

// The main screen was reloaded and has forgotten its players
function rejoinIfForgotten() {
    if (me() || choosing || state.turnedAway[session.playerId] || Date.now() - lastJoin < REJOIN_MS) return;
    sendJoin().catch(() => {});
}

// ---------- Drawing ----------

function positionLabel(timeline, position) {
    if (timeline.length === 0) return 'Placer første kort';
    if (position === 0) return `${timeline[0].year} eller før`;
    if (position === timeline.length) return `${timeline[timeline.length - 1].year} eller efter`;
    return `${timeline[position - 1].year} – ${timeline[position].year}`;
}

function render() {
    if (!state || !session) return;
    if (choosing) {
        drawPlayerOptions();
        return;
    }
    const player = me();
    const reason = state.turnedAway[session.playerId];
    if (!player && reason) {
        openJoinForm();
        $('message').textContent = reason === 'full'
            ? 'Der er ikke plads til flere spillere.'
            : 'Du er ikke længere med i spillet. Du kan deltage igen her.';
        return;
    }
    if (!player) {
        show('game-view');
        $('status').textContent = 'Venter på storskærmen...';
        return;
    }
    show('game-view');

    const myTurn = state.currentPlayerId === player.id;
    const canGuess = myTurn && state.phase === 'guess';
    if (!selected || selected.turn !== state.turn) selected = null;

    $('player-header').style.setProperty('--player-color', player.color);
    $('my-name').textContent = player.name;
    $('my-score').textContent = `${player.score}/${state.pointsToWin}`;
    $('status').textContent = statusText(myTurn);
    drawResult();
    drawTimeline(player.timeline, canGuess);
    drawScores();
    drawActionBar(player.timeline, myTurn, canGuess);
}

function statusText(myTurn) {
    const current = state.players.find(player => player.id === state.currentPlayerId);
    switch (state.phase) {
        case 'lobby': return 'Du er med! Venter på at spillet starter...';
        case 'guess': return myTurn ? 'Din tur! Hvor hører sangen til?' : `${current.name} gætter...`;
        case 'locked':
        case 'result': return `${myTurn ? 'Du' : current.name} gættede: ${state.guess.label}`;
        case 'winner': return myTurn ? 'Du vandt! Tillykke!' : `${current.name} vandt!`;
        default: return '';
    }
}

function drawResult() {
    const result = state.phase === 'result' && state.result;
    $('result').hidden = !result;
    if (!result) return;
    $('result').className = result.correct ? 'correct' : '';
    $('result-title').textContent = result.correct ? 'Rigtigt!' : 'Forkert!';
    $('result-song').textContent = `${result.title} – ${result.artist} (${result.year})`;
}

function drawTimeline(timeline, canGuess) {
    const nodes = [];
    for (let i = 0; i <= timeline.length; i++) {
        const sameYear = i > 0 && i < timeline.length && timeline[i - 1].year === timeline[i].year;
        if (canGuess && !sameYear) nodes.push(gapButton(timeline, i));
        if (i < timeline.length) {
            const card = element('div', 'card', '');
            const text = element('div', '', timeline[i].title);
            text.append(element('small', '', timeline[i].artist));
            card.append(element('strong', '', timeline[i].year), text);
            nodes.push(card);
        }
    }
    if (nodes.length === 0) nodes.push(element('p', 'empty', 'Ingen kort endnu.'));
    $('timeline').replaceChildren(...nodes);
}

function gapButton(timeline, position) {
    const isSelected = selected && selected.position === position;
    const button = element('button', isSelected ? 'gap selected' : 'gap', positionLabel(timeline, position));
    button.type = 'button';
    button.setAttribute('aria-pressed', String(Boolean(isSelected)));
    button.onclick = () => {
        selected = { turn: state.turn, position };
        render();
        sendAction({ type: 'select', turn: state.turn, position }).catch(showSendError);
    };
    return button;
}

function drawScores() {
    const ranking = [...state.players].sort((a, b) => b.score - a.score);
    $('scores').replaceChildren(...ranking.map(player => {
        const item = element('li', player.id === state.currentPlayerId ? 'active' : '', '');
        item.style.setProperty('--player-color', player.color);
        item.append(element('span', '', player.name), element('span', '', player.score));
        return item;
    }));
}

function drawActionBar(timeline, myTurn, canGuess) {
    const button = $('action-button');
    const canContinue = myTurn && state.phase === 'result';
    $('action-bar').hidden = !canGuess && !canContinue;
    if (canGuess) {
        button.textContent = selected ? `Lås svar: ${positionLabel(timeline, selected.position)}` : 'Vælg en plads på tidslinjen';
        button.disabled = !selected || sentTurn === `guess-${state.turn}`;
        button.onclick = () => submit('guess', { position: selected.position });
    } else if (canContinue) {
        button.textContent = 'Fortsæt';
        button.disabled = sentTurn === `next-${state.turn}`;
        button.onclick = () => submit('next', {});
    }
}

function submit(type, details) {
    sentTurn = `${type}-${state.turn}`;
    render();
    sendAction({ type, turn: state.turn, ...details }).catch(error => {
        sentTurn = null;
        render();
        showSendError(error);
    });
}

function showSendError() {
    $('message').textContent = 'Det blev ikke sendt. Prøv igen.';
}

$('code-form').addEventListener('submit', event => {
    event.preventDefault();
    code = $('code-input').value.trim().toUpperCase();
    openRoom();
});
$('join-form').addEventListener('submit', submitJoin);
$('player-options').addEventListener('change', toggleNameField);
$('change-name').addEventListener('click', openJoinForm);
openRoom();
