// Phone side of a room. Shows the player's own timeline and sends guesses to the
// main screen, which decides everything. This page only draws the state it is sent.
const $ = id => document.getElementById(id);
const REJOIN_MS = 4000;

let code = (new URLSearchParams(location.search).get('c') || '').toUpperCase();
let session = null; // { playerId, token, name, teamId, teamName }
let state = null;
let stream = null;
let selected = null; // { turn, position } picked on this phone
let sentTurn = null; // Turn for which this phone has locked a guess or pressed next
let choosing = false; // The join form is open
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
    return state && session && state.players.find(player => player.id === session.playerId);
}

function myTeam() {
    const player = me();
    return player && state.teams.find(team => team.id === player.teamId);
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
    show('join-view');
    $('name-input').value = session ? session.name : localStorage.getItem('hyttehits_player_name') || '';
    $('team-input').value = '';
    drawTeamOptions();
}

function teamOption(value, label, detail, color) {
    const option = element('label', 'team-option', '');
    option.style.setProperty('--team-color', color);
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'team';
    radio.value = value;
    radio.required = true;
    option.append(radio, element('span', '', label), element('small', '', detail));
    return option;
}

function drawTeamOptions() {
    const checked = document.querySelector('input[name="team"]:checked');
    const current = myTeam();
    const wanted = checked ? checked.value : current ? String(current.id) : null;
    const options = (state ? state.teams : []).map(team => teamOption(
        String(team.id),
        team.name,
        state.players.filter(player => player.teamId === team.id).map(player => player.name).join(', '),
        team.color
    ));
    if (!state || state.canCreateTeam) options.push(teamOption('new', 'Nyt hold', '', '#ffffff'));
    $('team-options').replaceChildren(...options);
    options.forEach(option => {
        const radio = option.querySelector('input');
        radio.checked = radio.value === wanted;
    });
    toggleNewTeamField();
}

function toggleNewTeamField() {
    const checked = document.querySelector('input[name="team"]:checked');
    $('new-team-field').hidden = !checked || checked.value !== 'new';
}

async function submitJoin(event) {
    event.preventDefault();
    const name = $('name-input').value.trim();
    const choice = document.querySelector('input[name="team"]:checked');
    if (!name || !choice) return;
    const team = state && state.teams.find(t => String(t.id) === choice.value);
    const button = event.target.querySelector('button');
    button.disabled = true;
    $('message').textContent = '';
    try {
        session = {
            ...(session || await api('/players', {})),
            name,
            teamId: team ? team.id : null,
            teamName: team ? team.name : $('team-input').value.trim() || name
        };
        saveSession();
        localStorage.setItem('hyttehits_player_name', name);
        await sendJoin();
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

function sendJoin() {
    lastJoin = Date.now();
    return sendAction({ type: 'join', name: session.name, teamId: session.teamId, teamName: session.teamName, replaces: session.replaces });
}

// ---------- Connection ----------

function connect() {
    if (stream && stream.readyState !== EventSource.CLOSED) return;
    const source = new EventSource(`/api/rooms/${code}/events?player=${session.playerId}&token=${session.token}`);
    stream = source;
    source.addEventListener('state', event => {
        state = JSON.parse(event.data);
        $('message').textContent = '';
        rememberTeam();
        rejoinIfForgotten();
        render();
    });
    source.onerror = () => {
        $('message').textContent = 'Forbindelsen blev afbrudt. Prøver igen...';
        if (source.readyState === EventSource.CLOSED) setTimeout(renewSession, 2000);
    };
}

// The server no longer knows us, e.g. after a restart. Get a new identity and
// join again with the same name and team.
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

function rememberTeam() {
    const team = myTeam();
    if (!team || (team.id === session.teamId && team.name === session.teamName)) return;
    session.teamId = team.id;
    session.teamName = team.name;
    saveSession();
}

// The main screen was reloaded and has forgotten its players
function rejoinIfForgotten() {
    if (me() || choosing || Date.now() - lastJoin < REJOIN_MS) return;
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
        drawTeamOptions();
        return;
    }
    const player = me();
    if (!player) {
        show('game-view');
        $('status').textContent = 'Venter på storskærmen...';
        return;
    }
    const team = myTeam();
    if (!team) {
        openJoinForm();
        $('message').textContent = 'Vælg et hold for at spille med.';
        return;
    }
    show('game-view');

    const myTurn = state.currentTeamId === team.id;
    const canGuess = myTurn && state.phase === 'guess';
    if (!selected || selected.turn !== state.turn) selected = null;

    $('team-header').style.setProperty('--team-color', team.color);
    $('my-team').textContent = team.name;
    $('my-name').textContent = player.name;
    $('my-score').textContent = `${team.score}/${state.pointsToWin}`;
    $('status').textContent = statusText(team, myTurn);
    drawResult();
    drawTimeline(team, canGuess);
    drawScores();
    drawActionBar(team, myTurn, canGuess);
}

function statusText(team, myTurn) {
    const current = state.teams.find(t => t.id === state.currentTeamId);
    const guesser = state.guess && (state.guess.playerName || (current && current.name));
    switch (state.phase) {
        case 'lobby': return 'Du er med! Venter på at spillet starter...';
        case 'guess': return myTurn ? 'Jeres tur! Hvor hører sangen til?' : `${current.name} gætter...`;
        case 'locked': return `${guesser} gættede: ${state.guess.label}`;
        case 'result': return `${guesser} gættede: ${state.guess.label}`;
        case 'winner': return myTurn ? 'I vandt! Tillykke!' : `${current.name} vandt!`;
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

function drawTimeline(team, canGuess) {
    const { timeline } = team;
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
    const teammates = state.players
        .filter(player => player.id !== session.playerId && state.selections[player.id] === position)
        .map(player => player.name);
    if (teammates.length) button.append(element('small', '', teammates.join(', ')));
    button.onclick = () => {
        selected = { turn: state.turn, position };
        render();
        sendAction({ type: 'select', turn: state.turn, position }).catch(showSendError);
    };
    return button;
}

function drawScores() {
    const ranking = [...state.teams].sort((a, b) => b.score - a.score);
    $('scores').replaceChildren(...ranking.map(team => {
        const item = element('li', team.id === state.currentTeamId ? 'active' : '', '');
        item.style.setProperty('--team-color', team.color);
        item.append(element('span', '', team.name), element('span', '', team.score));
        return item;
    }));
}

function drawActionBar(team, myTurn, canGuess) {
    const button = $('action-button');
    const canContinue = myTurn && state.phase === 'result';
    $('action-bar').hidden = !canGuess && !canContinue;
    if (canGuess) {
        button.textContent = selected ? `Lås svar: ${positionLabel(team.timeline, selected.position)}` : 'Vælg en plads på tidslinjen';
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
$('team-options').addEventListener('change', toggleNewTeamField);
$('change-team').addEventListener('click', openJoinForm);
openRoom();
