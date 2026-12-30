// Game State
const POINTS_TO_WIN = 10;
const MAX_TEAMS = 12;
const TEAM_COLORS = ['#7209b7', '#c75f00', '#0077b6', '#b5179e', '#2b7a3d', '#c1121f',
    '#8a5a00', '#3a0ca3', '#00798c', '#9d0208', '#5a6b00', '#6d4c41'];

const gameState = {
    phase: 'lobby', // 'lobby', 'guess', 'locked', 'result' or 'winner'
    turn: 0, // Goes up with every song, so late guesses from phones can be ignored
    teams: [], // { id, name, color, score, timeline, untouched }
    currentTeamIndex: 0,
    players: [], // People on phones: { id, name, teamId }
    onlinePlayers: new Set(),
    selections: {}, // Player id -> position they are pointing at this turn
    guess: null, // { position, label, playerName }
    lastResult: null,
    currentSong: null,
    usedSongIds: new Set(),
    gameMode: 'year-range', // 'playlist' or 'year-range'
    selectedPlaylist: 'Modern', // Playlist name (Modern, Classic, etc.)
    yearStart: 1954,
    yearEnd: 2025,
    sessionId: null // Session ID for tracking game plays
};

// Generate or retrieve session ID
function getSessionId() {
    let sessionId = localStorage.getItem('hyttehits_session_id');
    if (!sessionId) {
        sessionId = 'session_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        localStorage.setItem('hyttehits_session_id', sessionId);
    }
    return sessionId;
}

// API Configuration
const API_URL = '/api';

// Song cache
let songCache = {
    playlists: {}, // Will store songs by playlist name
    yearRange: [] // Will store songs for year range mode
};

// Available playlists
let availablePlaylists = [];

// Year range info from database
let yearRangeInfo = {
    min_year: 1954,
    max_year: 2025,
    total_songs: 0
};

// Song counts by year (for performance)
let songCountsByYear = {};

// Initialize game
async function initGame() {
    console.log('Initializing game...');
    
    // Initialize session ID
    gameState.sessionId = getSessionId();
    console.log('Session ID:', gameState.sessionId);
    
    // Load playlists first
    try {
        console.log('Loading playlists from API...');
        await loadPlaylists();
        console.log(`Loaded ${availablePlaylists.length} playlists`);
    } catch (error) {
        console.error('Error loading playlists from API:', error);
        alert('Failed to load playlists. Please make sure the API server is running.');
        return;
    }
    
    // Load year range info
    try {
        console.log('Loading year range info from API...');
        await loadYearRangeInfo();
        console.log(`Year range: ${yearRangeInfo.min_year}-${yearRangeInfo.max_year} (${yearRangeInfo.total_songs} songs)`);
    } catch (error) {
        console.error('Error loading year range info from API:', error);
        // Continue with default values
    }
    
    // Load song counts by year
    try {
        console.log('Loading song counts by year from API...');
        await loadSongCountsByYear();
        console.log(`Loaded song counts for ${Object.keys(songCountsByYear).length} years`);
    } catch (error) {
        console.error('Error loading song counts by year from API:', error);
        // Continue without song counts
    }
    
    // Load songs from API
    try {
        console.log('Loading songs from API...');
        await loadSongs();
        const playlistCounts = Object.keys(songCache.playlists).map(cat => 
            `${cat}: ${songCache.playlists[cat].length}`
        ).join(', ');
        console.log(`Loaded songs from database - ${playlistCounts}`);
    } catch (error) {
        console.error('Error loading songs from API:', error);
        alert('Failed to load songs. Please make sure the API server is running.');
        return;
    }

    // Setup event listeners
    console.log('Setting up event listeners...');
    addTeam('', true);
    addTeam('', true);
    document.getElementById('add-team').addEventListener('click', () => {
        const team = addTeam('', true);
        if (team) document.querySelector(`#team-list [data-team-id="${team.id}"] input`).select();
    });
    document.getElementById('toggle-join').addEventListener('click', () => {
        document.getElementById('join-overlay').classList.toggle('hidden');
    });
    document.getElementById('join-overlay').addEventListener('click', event => event.currentTarget.classList.add('hidden'));
    setupWrongVideoButton(document.getElementById('wrong-video'));
    setupWrongVideoButton(document.getElementById('wrong-video-result'));
    startRoom();
    document.getElementById('start-game').addEventListener('click', startGame);
    document.getElementById('continue-game').addEventListener('click', continueGame);
    document.getElementById('play-again').addEventListener('click', resetGame);
    
    // Setup mode selector listeners
    const modeRadios = document.querySelectorAll('input[name="game-mode"]');
    modeRadios.forEach(radio => {
        radio.addEventListener('change', handleModeChange);
    });
    
    // Setup year slider
    initYearSlider();
    
    console.log('Game initialized successfully!');
}

// Handle mode change between playlist and year-range
function handleModeChange(event) {
    const mode = event.target.value;
    gameState.gameMode = mode;
    
    const playlistMode = document.getElementById('playlist-mode');
    const yearRangeMode = document.getElementById('year-range-mode');
    
    if (mode === 'playlist') {
        playlistMode.classList.remove('hidden');
        yearRangeMode.classList.add('hidden');
    } else {
        playlistMode.classList.add('hidden');
        yearRangeMode.classList.remove('hidden');
    }
}

// Initialize year range slider with drag functionality
function initYearSlider() {
    const MIN_YEAR = yearRangeInfo.min_year;
    const MAX_YEAR = yearRangeInfo.max_year;
    
    const track = document.getElementById('year-slider-track');
    const range = document.getElementById('year-slider-range');
    const handleMin = document.getElementById('year-handle-min');
    const handleMax = document.getElementById('year-handle-max');
    const labelMin = document.getElementById('year-start-label');
    const labelMax = document.getElementById('year-end-label');
    
    // Set initial values from game state
    handleMin.setAttribute('data-year', gameState.yearStart);
    handleMax.setAttribute('data-year', gameState.yearEnd);
    
    let activeHandle = null;
    let trackRect = null;
    
    // Update slider visual state
    function updateSlider() {
        const minYear = parseInt(handleMin.getAttribute('data-year'));
        const maxYear = parseInt(handleMax.getAttribute('data-year'));
        
        // Calculate positions
        const minPercent = ((minYear - MIN_YEAR) / (MAX_YEAR - MIN_YEAR)) * 100;
        const maxPercent = ((maxYear - MIN_YEAR) / (MAX_YEAR - MIN_YEAR)) * 100;
        
        // Update handle positions
        handleMin.style.left = minPercent + '%';
        handleMax.style.left = maxPercent + '%';
        
        // Update range bar
        range.style.left = minPercent + '%';
        range.style.width = (maxPercent - minPercent) + '%';
        
        // Calculate song count for the selected range
        let songCount = 0;
        for (let year = minYear; year <= maxYear; year++) {
            songCount += (songCountsByYear[year] || 0);
        }
        
        // Update labels
        labelMin.textContent = minYear;
        labelMax.textContent = maxYear;
        handleMin.setAttribute('aria-valuenow', minYear);
        handleMax.setAttribute('aria-valuenow', maxYear);
        handleMin.querySelector('.year-handle-tooltip').textContent = minYear;
        handleMax.querySelector('.year-handle-tooltip').textContent = maxYear;
        
        // Update song count label
        const songCountLabel = document.getElementById('year-song-count');
        songCountLabel.textContent = `${songCount} ${songCount === 1 ? 'sang' : 'sange'}`;
        
        // Update game state
        gameState.yearStart = minYear;
        gameState.yearEnd = maxYear;
    }
    
    // Convert mouse position to year
    function positionToYear(clientX) {
        if (!trackRect) trackRect = track.getBoundingClientRect();
        const position = (clientX - trackRect.left) / trackRect.width;
        const year = Math.round(MIN_YEAR + position * (MAX_YEAR - MIN_YEAR));
        return Math.max(MIN_YEAR, Math.min(MAX_YEAR, year));
    }
    
    // Handle mouse/touch move
    function handleMove(clientX) {
        if (!activeHandle) return;
        
        const year = positionToYear(clientX);
        const minYear = parseInt(handleMin.getAttribute('data-year'));
        const maxYear = parseInt(handleMax.getAttribute('data-year'));
        
        if (activeHandle === handleMin) {
            // Don't allow min to exceed max
            if (year <= maxYear) {
                handleMin.setAttribute('data-year', year);
            }
        } else {
            // Don't allow max to go below min
            if (year >= minYear) {
                handleMax.setAttribute('data-year', year);
            }
        }
        
        updateSlider();
    }
    
    // Mouse down on handles
    function handleMouseDown(e, handle) {
        e.preventDefault();
        activeHandle = handle;
        trackRect = track.getBoundingClientRect();
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    }
    
    function onMouseMove(e) {
        handleMove(e.clientX);
    }
    
    function onMouseUp() {
        activeHandle = null;
        trackRect = null;
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
    }
    
    // Touch events for mobile
    function handleTouchStart(e, handle) {
        e.preventDefault();
        activeHandle = handle;
        trackRect = track.getBoundingClientRect();
        document.addEventListener('touchmove', onTouchMove, { passive: false });
        document.addEventListener('touchend', onTouchEnd);
    }
    
    function onTouchMove(e) {
        e.preventDefault();
        if (e.touches.length > 0) {
            handleMove(e.touches[0].clientX);
        }
    }
    
    function onTouchEnd() {
        activeHandle = null;
        trackRect = null;
        document.removeEventListener('touchmove', onTouchMove);
        document.removeEventListener('touchend', onTouchEnd);
    }
    
    // Click on track to move nearest handle
    track.addEventListener('click', (e) => {
        if (e.target === handleMin || e.target === handleMax || 
            e.target.classList.contains('year-handle-tooltip')) {
            return;
        }
        
        const year = positionToYear(e.clientX);
        const minYear = parseInt(handleMin.getAttribute('data-year'));
        const maxYear = parseInt(handleMax.getAttribute('data-year'));
        
        // Move the nearest handle
        const distToMin = Math.abs(year - minYear);
        const distToMax = Math.abs(year - maxYear);
        
        if (distToMin < distToMax) {
            if (year <= maxYear) {
                handleMin.setAttribute('data-year', year);
            }
        } else {
            if (year >= minYear) {
                handleMax.setAttribute('data-year', year);
            }
        }
        
        updateSlider();
    });
    
    // Attach event listeners to handles
    handleMin.addEventListener('mousedown', (e) => handleMouseDown(e, handleMin));
    handleMax.addEventListener('mousedown', (e) => handleMouseDown(e, handleMax));
    handleMin.addEventListener('touchstart', (e) => handleTouchStart(e, handleMin));
    handleMax.addEventListener('touchstart', (e) => handleTouchStart(e, handleMax));
    
    // Arrow keys move the focused handle one year at a time
    [handleMin, handleMax].forEach(handle => {
        handle.tabIndex = 0;
        handle.setAttribute('role', 'slider');
        handle.setAttribute('aria-label', handle === handleMin ? 'Fra år' : 'Til år');
        handle.addEventListener('keydown', (e) => {
            const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (!step) return;
            e.preventDefault();
            const year = parseInt(handle.getAttribute('data-year')) + step;
            const lowest = handle === handleMin ? MIN_YEAR : parseInt(handleMin.getAttribute('data-year'));
            const highest = handle === handleMin ? parseInt(handleMax.getAttribute('data-year')) : MAX_YEAR;
            if (year < lowest || year > highest) return;
            handle.setAttribute('data-year', year);
            updateSlider();
        });
    });
    
    // Initial update
    updateSlider();
}

// Load playlists from API and populate selector
async function loadPlaylists() {
    try {
        const response = await fetch(`${API_URL}/playlists`);
        
        if (!response.ok) {
            throw new Error('Failed to fetch playlists from API');
        }
        
        availablePlaylists = await response.json();
        
        // Populate playlist selector
        const playlistSelect = document.getElementById('playlist-select');
        playlistSelect.innerHTML = '';
        
        availablePlaylists.forEach(playlist => {
            const option = document.createElement('option');
            option.value = playlist.name;
            option.textContent = `${playlist.name}${playlist.description ? ' - ' + playlist.description : ''} (${playlist.song_count} sange)`;
            playlistSelect.appendChild(option);
        });
        
        // Set first playlist as default
        if (availablePlaylists.length > 0) {
            gameState.selectedPlaylist = availablePlaylists[0].name;
        }
        
        console.log('Playlists loaded:', availablePlaylists.map(c => `${c.name} (${c.song_count} songs)`).join(', '));
        
    } catch (error) {
        console.error('Error loading playlists:', error);
        throw error;
    }
}

// Load year range info from API
async function loadYearRangeInfo() {
    try {
        const response = await fetch(`${API_URL}/songs/year-range-info`);
        
        if (!response.ok) {
            throw new Error('Failed to fetch year range info from API');
        }
        
        yearRangeInfo = await response.json();
        
        // Default year range covers every song period in the database
        gameState.yearStart = yearRangeInfo.min_year;
        gameState.yearEnd = yearRangeInfo.max_year;
        
        console.log('Year range info loaded:', yearRangeInfo);
        
    } catch (error) {
        console.error('Error loading year range info:', error);
        throw error;
    }
}

// Load song counts by year from API
async function loadSongCountsByYear() {
    try {
        const response = await fetch(`${API_URL}/songs/counts-by-year`);
        
        if (!response.ok) {
            throw new Error('Failed to fetch song counts by year from API');
        }
        
        songCountsByYear = await response.json();
        
        console.log('Song counts by year loaded:', Object.keys(songCountsByYear).length, 'years');
        
    } catch (error) {
        console.error('Error loading song counts by year:', error);
        throw error;
    }
}

// Load songs from API
async function loadSongs() {
    try {
        // Get all playlists first
        const playlistsResponse = await fetch(`${API_URL}/songs?status=working`);
        
        if (!playlistsResponse.ok) {
            throw new Error('Failed to fetch songs from API');
        }
        
        const allSongs = await playlistsResponse.json();
        
        // Organize songs by playlist
        songCache.playlists = {};
        
        allSongs.forEach(song => {
            if (song.playlists && Array.isArray(song.playlists)) {
                song.playlists.forEach(playlist => {
                    if (!songCache.playlists[playlist.name]) {
                        songCache.playlists[playlist.name] = [];
                    }
                    // Only add if not already in this playlist
                    if (!songCache.playlists[playlist.name].find(s => s.video_id === song.video_id)) {
                        songCache.playlists[playlist.name].push(song);
                    }
                });
            }
        });
        
        console.log('Loaded songs by playlist:', Object.keys(songCache.playlists).map(cat => 
            `${cat}: ${songCache.playlists[cat].length} songs`
        ).join(', '));
        
    } catch (error) {
        console.error('Error loading songs:', error);
        throw error;
    }
}

// Start the game
async function startGame() {
    try {
        const gameMode = gameState.gameMode;
        
        console.log('Starting game with mode:', gameMode);
        
        let selectedDatabase = [];
        
        if (gameMode === 'playlist') {
            const playlistSelect = document.getElementById('playlist-select').value;
            gameState.selectedPlaylist = playlistSelect;
            selectedDatabase = songCache.playlists[playlistSelect] || [];
            console.log(`Selected playlist: ${playlistSelect}, Available songs: ${selectedDatabase.length}`);
        } else {
            // Year range mode - fetch songs from API
            console.log(`Fetching songs for year range: ${gameState.yearStart}-${gameState.yearEnd}`);
            try {
                const response = await fetch(`${API_URL}/songs/year-range?start=${gameState.yearStart}&end=${gameState.yearEnd}&status=working`);
                if (!response.ok) {
                    throw new Error('Failed to fetch songs by year range');
                }
                selectedDatabase = await response.json();
                songCache.yearRange = selectedDatabase;
                console.log(`Loaded ${selectedDatabase.length} songs for year range ${gameState.yearStart}-${gameState.yearEnd}`);
            } catch (error) {
                console.error('Error fetching songs by year range:', error);
                alert('Kunne ikke hente sange for det valgte årsinterval. Prøv at genindlæse siden.');
                return;
            }
        }
        
        if (selectedDatabase.length === 0) {
            alert('Ingen sange tilgængelige for det valgte interval. Vælg venligst et andet interval.');
            return;
        }
        
        // Update UI
        updateScores();
        
        // Switch to game screen
        document.getElementById('setup-screen').classList.remove('active');
        document.getElementById('game-screen').classList.add('active');
        
        console.log('Switched to game screen, starting first song...');
        
        // Automatically start the first song
        playNextSong();
    } catch (error) {
        console.error('Error in startGame:', error);
        alert('Der opstod en fejl ved start af spillet: ' + error.message);
    }
}

// Get a random song that hasn't been used
function getRandomSong() {
    let database = [];
    
    // Select the appropriate database based on game mode
    if (gameState.gameMode === 'playlist') {
        database = songCache.playlists[gameState.selectedPlaylist] || [];
    } else {
        database = songCache.yearRange || [];
    }
    
    const availableSongs = database.filter(song => !gameState.usedSongIds.has(song.video_id));
    if (availableSongs.length === 0) {
        alert('Ingen flere sange tilgængelige! Spillet nulstiller sangpuljen.');
        gameState.usedSongIds.clear();
        return getRandomSong();
    }
    return availableSongs[Math.floor(Math.random() * availableSongs.length)];
}

// Play next song
async function playNextSong() {
    try {
        console.log('playNextSong called');
        const song = getRandomSong();
        console.log('Selected song:', song);
        
        gameState.currentSong = song;
        gameState.usedSongIds.add(song.video_id);
        gameState.phase = 'guess';
        gameState.selections = {};
        gameState.guess = null;
        gameState.lastResult = null;
        const turn = ++gameState.turn;
        
        // Update team indicator
        const team = currentTeam();
        document.getElementById('modal-team-name').textContent = team.name;
        document.getElementById('current-team-indicator').style.backgroundColor = team.color;
        updateScores();
        
        // Show guess options BEFORE loading video
        console.log('Showing guess options...');
        showGuessOptions();
        publishState();
        
        // Play on YouTube
        console.log('Attempting to play video:', song.video_id);
        try {
            await window.youtubeAPI.playVideo(song.video_id);
            console.log('Video playing successfully');
        } catch (error) {
            console.error('Error playing video:', error);
            // Mark song as broken in database
            await setSongStatus(song.video_id, 'broken');
            // The turn may be over already if someone guessed in the meantime
            if (turn !== gameState.turn || gameState.phase !== 'guess') return;
            // Try next song silently
            console.log('Video could not be played. Trying next song...');
            playNextSong();
            return;
        }
    } catch (error) {
        console.error('Error in playNextSong:', error);
        alert('Der opstod en fejl: ' + error.message);
    }
}

// Update a song's status in the database. Returns whether it was saved.
async function setSongStatus(videoId, status) {
    try {
        const response = await fetch(`${API_URL}/songs/${videoId}/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ status })
        });
        return response.ok;
    } catch (error) {
        console.error('Error updating song status:', error);
        return false;
    }
}

// Log game play to database
async function logGamePlay(videoId, teamName, playlist, guessedCorrectly) {
    try {
        await fetch(`${API_URL}/game-logs`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                video_id: videoId,
                team_name: teamName,
                playlist: playlist,
                guessed_correctly: guessedCorrectly,
                session_id: gameState.sessionId
            })
        });
    } catch (error) {
        console.error('Error logging game play:', error);
    }
}

// Positions where a new card can go. The gap between two equal years is left out.
function guessPositions(timeline) {
    const positions = [];
    for (let i = 0; i <= timeline.length; i++) {
        const sameYear = i > 0 && i < timeline.length && timeline[i - 1].year === timeline[i].year;
        if (!sameYear) positions.push(i);
    }
    return positions;
}

function positionLabel(timeline, position) {
    if (timeline.length === 0) return 'Placer Første Kort';
    if (position === 0) return `≤ ${timeline[0].year}`;
    if (position === timeline.length) return `≥ ${timeline[timeline.length - 1].year}`;
    return `${timeline[position - 1].year} - ${timeline[position].year}`;
}

function textElement(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
}

// Show guess options based on current timeline
function showGuessOptions() {
    const timeline = currentTeam().timeline;
    const positions = guessPositions(timeline);
    const guessOptions = document.getElementById('guess-options');
    
    guessOptions.innerHTML = '';
    
    for (let i = 0; i <= timeline.length; i++) {
        if (positions.includes(i)) {
            const btn = document.createElement('button');
            btn.className = 'guess-btn';
            btn.dataset.position = i;
            btn.append(textElement('span', 'guess-label', positionLabel(timeline, i)), textElement('span', 'guess-names', ''));
            btn.onclick = () => makeGuess(i);
            guessOptions.appendChild(btn);
        }
        
        if (i < timeline.length) {
            const yearCard = textElement('div', 'guess-year-card', '');
            yearCard.append(
                textElement('div', 'year', timeline[i].year),
                textElement('div', 'song-title', timeline[i].title),
                textElement('div', 'song-artist', timeline[i].artist)
            );
            guessOptions.appendChild(yearCard);
        }
    }
    
    showPhoneGuesses();
    
    // Scroll to center of the options after elements are added
    setTimeout(() => {
        const scrollWidth = guessOptions.scrollWidth;
        const clientWidth = guessOptions.clientWidth;
        guessOptions.scrollLeft = (scrollWidth - clientWidth) / 2;
    }, 0);
}

// Show on the main screen where the phones are pointing, and the locked guess
function showPhoneGuesses() {
    const timeline = currentTeam().timeline;
    const names = {};
    const pointing = [];
    Object.entries(gameState.selections).forEach(([playerId, position]) => {
        const player = gameState.players.find(p => p.id === playerId);
        if (!player) return;
        (names[position] = names[position] || []).push(player.name);
        pointing.push(`${player.name}: ${positionLabel(timeline, position)}`);
    });
    
    document.querySelectorAll('#guess-options .guess-btn').forEach(btn => {
        const position = Number(btn.dataset.position);
        btn.querySelector('.guess-names').textContent = (names[position] || []).join(', ');
        btn.classList.toggle('pointed', Boolean(names[position]));
        btn.classList.toggle('locked', Boolean(gameState.guess) && gameState.guess.position === position);
        btn.disabled = gameState.phase !== 'guess';
    });
    
    const { guess } = gameState;
    const status = document.getElementById('phone-guess');
    status.textContent = guess
        ? `${guess.playerName ? `${guess.playerName} gætter` : 'Gæt'}: ${guess.label}`
        : pointing.join('  ·  ');
    status.classList.toggle('hidden', !status.textContent);
    
    const lockedButton = document.querySelector('#guess-options .guess-btn.locked');
    if (lockedButton) lockedButton.scrollIntoView({ block: 'nearest', inline: 'center' });
}

// Make a guess, either on the main screen or from a player's phone
function makeGuess(position, player) {
    const team = currentTeam();
    const timeline = team.timeline;
    const song = gameState.currentSong;
    
    if (gameState.phase !== 'guess' || !guessPositions(timeline).includes(position)) return;
    gameState.phase = 'locked';
    
    // The song must not be older than the card before it or newer than the card after it
    const isCorrect = (position === 0 || song.year >= timeline[position - 1].year) &&
        (position === timeline.length || song.year <= timeline[position].year);
    
    gameState.guess = {
        position,
        label: positionLabel(timeline, position),
        playerName: player ? player.name : null
    };
    showPhoneGuesses();
    publishState();
    
    // Log the game play
    const playlistOrYearRange = gameState.gameMode === 'playlist' 
        ? gameState.selectedPlaylist 
        : `${gameState.yearStart}-${gameState.yearEnd}`;
    
    // Give everybody a moment to see a guess that came from a phone
    const turn = gameState.turn;
    setTimeout(() => {
        if (turn !== gameState.turn || gameState.phase !== 'locked') return;
        logGamePlay(song.video_id, team.name, playlistOrYearRange, isCorrect);
        window.youtubeAPI.stopVideo();
        showResult(isCorrect, position);
    }, player ? 1500 : 0);
}

// Show result of guess
function showResult(isCorrect, position) {
    const song = gameState.currentSong;
    const team = currentTeam();
    const resultTitle = document.getElementById('result-title');
    
    resultTitle.textContent = isCorrect ? 'Rigtigt!' : 'Forkert!';
    resultTitle.className = isCorrect ? 'correct' : 'incorrect';
    
    const { guess } = gameState;
    document.getElementById('result-guess').textContent =
        `${guess.playerName ? `${guess.playerName} (${team.name})` : team.name} gættede: ${guess.label}`;
    document.getElementById('reveal-song-title').textContent = song.title;
    document.getElementById('reveal-artist').textContent = song.artist;
    document.getElementById('reveal-year').textContent = song.year;
    
    document.getElementById('result-section').classList.remove('hidden');
    document.getElementById('join-overlay').classList.add('hidden');
    
    gameState.phase = 'result';
    gameState.lastResult = {
        correct: isCorrect,
        teamId: team.id,
        title: song.title,
        artist: song.artist,
        year: song.year
    };
    
    // Play success sound and confetti if correct
    if (isCorrect) {
        playSuccessSound();
        launchConfetti();
        
        team.timeline.splice(position, 0, song);
        team.score++;
    }
    
    const won = team.score >= POINTS_TO_WIN;
    document.getElementById('continue-game').textContent = won ? 'Se Vinderen' : 'Fortsæt';
    updateScores();
    publishState();
}

// Play success sound
function playSuccessSound() {
    const audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const now = audioContext.currentTime;
    
    // Create clapping sounds with noise bursts
    function createClap(startTime) {
        // Create white noise for clap sound
        const bufferSize = audioContext.sampleRate * 0.05; // 50ms of noise
        const buffer = audioContext.createBuffer(1, bufferSize, audioContext.sampleRate);
        const data = buffer.getChannelData(0);
        
        // Fill with white noise
        for (let i = 0; i < bufferSize; i++) {
            data[i] = Math.random() * 2 - 1;
        }
        
        const noise = audioContext.createBufferSource();
        noise.buffer = buffer;
        
        const noiseFilter = audioContext.createBiquadFilter();
        noiseFilter.type = 'bandpass';
        noiseFilter.frequency.value = 1000;
        
        const noiseGain = audioContext.createGain();
        noiseGain.gain.setValueAtTime(0.5, startTime);
        noiseGain.gain.exponentialRampToValueAtTime(0.01, startTime + 0.05);
        
        noise.connect(noiseFilter);
        noiseFilter.connect(noiseGain);
        noiseGain.connect(audioContext.destination);
        
        noise.start(startTime);
        noise.stop(startTime + 0.05);
    }
    
    // Create multiple claps for applause
    for (let i = 0; i < 8; i++) {
        createClap(now + i * 0.08);
    }
    
    // Add some celebratory tones
    function playTone(frequency, startTime, duration) {
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        
        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);
        
        oscillator.frequency.value = frequency;
        oscillator.type = 'triangle';
        
        gainNode.gain.setValueAtTime(0.15, startTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, startTime + duration);
        
        oscillator.start(startTime);
        oscillator.stop(startTime + duration);
    }
    
    // Add cheerful chime after claps
    playTone(880, now + 0.7, 0.3);   // A5
    playTone(1046.5, now + 0.9, 0.4); // C6
}

// Launch confetti animation
function launchConfetti() {
    // Set confetti canvas z-index to be above modals
    const confettiCanvas = document.querySelector('canvas');
    if (confettiCanvas) {
        confettiCanvas.style.position = 'fixed';
        confettiCanvas.style.top = '0';
        confettiCanvas.style.left = '0';
        confettiCanvas.style.width = '100%';
        confettiCanvas.style.height = '100%';
        confettiCanvas.style.pointerEvents = 'none';
        confettiCanvas.style.zIndex = '9999';
    }
    
    // Launch confetti from multiple angles
    const duration = 3000;
    const animationEnd = Date.now() + duration;
    const defaults = {
        startVelocity: 30,
        spread: 360,
        ticks: 60,
        zIndex: 9999,
        colors: ['#198754', '#7209b7', '#fb8500', '#FFD700', '#FF69B4', '#00FFFF']
    };
    
    function randomInRange(min, max) {
        return Math.random() * (max - min) + min;
    }
    
    const interval = setInterval(function() {
        const timeLeft = animationEnd - Date.now();
        
        if (timeLeft <= 0) {
            return clearInterval(interval);
        }
        
        const particleCount = 50 * (timeLeft / duration);
        
        // Launch from left
        confetti(Object.assign({}, defaults, {
            particleCount,
            origin: { x: randomInRange(0.1, 0.3), y: Math.random() - 0.2 }
        }));
        
        // Launch from right
        confetti(Object.assign({}, defaults, {
            particleCount,
            origin: { x: randomInRange(0.7, 0.9), y: Math.random() - 0.2 }
        }));
    }, 250);
}

// Continue to next turn
function continueGame() {
    if (gameState.phase !== 'result') return;
    document.getElementById('result-section').classList.add('hidden');
    
    if (currentTeam().score >= POINTS_TO_WIN) {
        showWinner(currentTeam());
        return;
    }
    
    // Switch teams
    gameState.currentTeamIndex = (gameState.currentTeamIndex + 1) % gameState.teams.length;
    
    // Automatically play next song for the next team
    playNextSong();
}

// Buttons for reporting a wrong video ask for a second press, to avoid accidents
function setupWrongVideoButton(button) {
    const label = button.textContent;
    let armedTurn = null;
    let timer = null;
    
    function disarm() {
        clearTimeout(timer);
        armedTurn = null;
        button.textContent = label;
        button.classList.remove('armed');
    }
    
    button.addEventListener('click', () => {
        const confirmed = armedTurn === gameState.turn;
        disarm();
        if (confirmed) {
            reportWrongVideo();
            return;
        }
        armedTurn = gameState.turn;
        button.textContent = 'Tryk igen for at bekræfte';
        button.classList.add('armed');
        timer = setTimeout(disarm, 4000);
    });
}

// The video does not match the song: take it out of the game, cancel this round
// and give the same team another song
async function reportWrongVideo() {
    if (gameState.phase !== 'guess' && gameState.phase !== 'result') return;
    const song = gameState.currentSong;
    const team = currentTeam();
    
    if (gameState.phase === 'result' && gameState.lastResult.correct) {
        team.timeline.splice(team.timeline.indexOf(song), 1);
        team.score--;
    }
    
    const isOther = other => other.video_id !== song.video_id;
    songCache.yearRange = songCache.yearRange.filter(isOther);
    Object.keys(songCache.playlists).forEach(name => {
        songCache.playlists[name] = songCache.playlists[name].filter(isOther);
    });
    
    document.getElementById('result-section').classList.add('hidden');
    playNextSong();
    
    const saved = await setSongStatus(song.video_id, 'wrong_video');
    showNotice(saved
        ? 'Videoen er markeret som forkert. Runden tæller ikke.'
        : 'Runden tæller ikke, men markeringen kunne ikke gemmes.');
}

function showNotice(text) {
    const notice = document.getElementById('notice');
    notice.textContent = text;
    notice.classList.remove('hidden');
    clearTimeout(showNotice.timer);
    showNotice.timer = setTimeout(() => notice.classList.add('hidden'), 4000);
}

// Update scores
function updateScores() {
    document.getElementById('scoreboard').replaceChildren(...gameState.teams.map(team => {
        const item = textElement('div', 'score-item', '');
        item.style.setProperty('--team-color', team.color);
        item.classList.toggle('active', team === currentTeam());
        item.append(
            textElement('span', 'score-name', team.name),
            textElement('span', 'score-points', `${team.score}/${POINTS_TO_WIN}`)
        );
        return item;
    }));
}

// Show winner screen
function showWinner(winner) {
    window.youtubeAPI.stopVideo();
    gameState.phase = 'winner';
    document.getElementById('game-screen').classList.remove('active');
    document.getElementById('winner-screen').classList.add('active');
    document.getElementById('winner-name').textContent = winner.name;
    
    const ranking = [...gameState.teams].sort((a, b) => b.score - a.score);
    document.getElementById('final-scores').replaceChildren(...ranking.map(team => {
        const item = textElement('div', 'final-score', '');
        item.append(textElement('h4', '', team.name), textElement('p', '', `Point: ${team.score}`));
        return item;
    }));
    publishState();
}

// Reset game. Teams and players stay, so the same people can play again.
function resetGame() {
    gameState.phase = 'lobby';
    gameState.currentTeamIndex = 0;
    gameState.teams.forEach(team => {
        team.score = 0;
        team.timeline = [];
    });
    gameState.currentSong = null;
    gameState.guess = null;
    gameState.lastResult = null;
    gameState.selections = {};
    gameState.usedSongIds.clear();
    
    window.youtubeAPI.stopVideo();
    
    document.getElementById('winner-screen').classList.remove('active');
    document.getElementById('setup-screen').classList.add('active');
    
    renderTeams();
    publishState();
}

// ============================================
// TEAMS AND PLAYERS
// ============================================

function currentTeam() {
    return gameState.teams[gameState.currentTeamIndex];
}

// Untouched teams have a default name and are taken over by the first phone
// that creates its own team
function addTeam(name, untouched = false) {
    const { teams } = gameState;
    if (teams.length >= MAX_TEAMS) return null;
    
    let number = 1;
    while (teams.some(team => team.name === `Hold ${number}`)) number++;
    const team = {
        id: Math.max(0, ...teams.map(t => t.id)) + 1,
        name: name || `Hold ${number}`,
        color: TEAM_COLORS.find(color => !teams.some(t => t.color === color)),
        score: 0,
        timeline: [],
        untouched
    };
    teams.push(team);
    renderTeams();
    publishState();
    return team;
}

function removeTeam(team) {
    gameState.teams = gameState.teams.filter(t => t !== team);
    gameState.players.forEach(player => {
        if (player.teamId === team.id) player.teamId = null;
    });
    renderTeams();
    publishState();
}

// Draw the team list on the setup screen and the player lists in the join panes
function renderTeams() {
    const { teams } = gameState;
    const list = document.getElementById('team-list');
    
    // Keep existing rows, so a name being typed is not lost when a phone joins
    const rows = new Map([...list.children].map(row => [Number(row.dataset.teamId), row]));
    teams.forEach(team => {
        let row = rows.get(team.id);
        rows.delete(team.id);
        if (!row) {
            row = textElement('div', 'team-row', '');
            row.dataset.teamId = team.id;
            const input = document.createElement('input');
            input.type = 'text';
            input.maxLength = 20;
            input.setAttribute('aria-label', 'Holdnavn');
            input.addEventListener('input', () => {
                team.name = input.value.trim() || `Hold ${team.id}`;
                team.untouched = false;
                renderPlayers();
                publishState();
            });
            const remove = textElement('button', 'team-remove', '×');
            remove.type = 'button';
            remove.setAttribute('aria-label', 'Fjern hold');
            remove.addEventListener('click', () => removeTeam(team));
            row.append(textElement('span', 'team-color', ''), input, remove);
            list.appendChild(row);
        }
        row.querySelector('.team-color').style.backgroundColor = team.color;
        const input = row.querySelector('input');
        if (document.activeElement !== input) input.value = team.name;
        row.querySelector('.team-remove').disabled = teams.length === 1;
    });
    rows.forEach(row => row.remove());
    document.getElementById('add-team').disabled = teams.length >= MAX_TEAMS;
    renderPlayers();
}

function renderPlayers() {
    const { teams, players, onlinePlayers } = gameState;
    document.querySelectorAll('.joined-players').forEach(list => {
        list.replaceChildren(...players.map(player => {
            const team = teams.find(t => t.id === player.teamId);
            const item = textElement('li', onlinePlayers.has(player.id) ? '' : 'offline',
                `${player.name} – ${team ? team.name : 'vælger hold'}`);
            item.style.setProperty('--team-color', team ? team.color : '#666666');
            return item;
        }));
    });
}

// A phone joins, rejoins or changes team
function joinPlayer(action) {
    const { teams, players } = gameState;
    const sameName = team => team.name.toLowerCase() === action.teamName.toLowerCase();
    
    let team = teams.find(t => t.id === action.teamId && (!action.teamName || sameName(t)));
    if (!team && action.teamName) {
        team = teams.find(sameName);
        if (!team && gameState.phase === 'lobby') {
            team = teams.find(t => t.untouched && !players.some(p => p.teamId === t.id));
            if (team) {
                team.name = action.teamName;
                team.untouched = false;
            } else {
                team = addTeam(action.teamName);
            }
        }
    }
    
    let player = players.find(p => p.id === action.playerId);
    if (!player) {
        // A phone that lost its connection for good comes back with a new id
        player = players.find(p => p.id === action.replaces && !gameState.onlinePlayers.has(p.id));
        if (player) {
            delete gameState.selections[player.id];
            player.id = action.playerId;
        } else {
            player = { id: action.playerId };
            players.push(player);
        }
    }
    player.name = action.name;
    player.teamId = team ? team.id : null;
    delete gameState.selections[player.id];
    
    renderTeams();
    if (gameState.phase !== 'lobby' && gameState.phase !== 'winner') showPhoneGuesses();
    publishState();
}

function handlePlayerAction(action) {
    if (action.type === 'join') {
        joinPlayer(action);
        return;
    }
    
    // Only the team whose turn it is can act, and only on the song playing now
    const player = gameState.players.find(p => p.id === action.playerId);
    if (!player || action.turn !== gameState.turn) return;
    if (gameState.phase === 'lobby' || player.teamId !== currentTeam().id) return;
    
    if (action.type === 'next') {
        continueGame();
    } else if (action.type === 'guess') {
        makeGuess(action.position, player);
    } else if (gameState.phase === 'guess' && guessPositions(currentTeam().timeline).includes(action.position)) {
        gameState.selections[player.id] = action.position;
        showPhoneGuesses();
        publishState();
    }
}

function startRoom() {
    window.roomHost.start({
        onOpen(code, url) {
            document.querySelectorAll('.join-qr').forEach(element => window.roomHost.drawQr(element, url));
            document.querySelectorAll('.join-code').forEach(element => { element.textContent = code; });
            document.querySelectorAll('.join-address').forEach(element => { element.textContent = `${location.host}/join`; });
            document.querySelectorAll('.join-pane').forEach(element => element.classList.remove('unavailable'));
        },
        onUnavailable() {
            document.querySelectorAll('.join-pane').forEach(element => element.classList.add('unavailable'));
        },
        onAction: handlePlayerAction,
        onPresence(ids) {
            gameState.onlinePlayers = new Set(ids);
            renderPlayers();
        }
    });
}

// What the phones may know. The current song is only included once it is revealed.
function publishState() {
    const inTurn = ['guess', 'locked', 'result'].includes(gameState.phase);
    window.roomHost.publish({
        phase: gameState.phase,
        turn: gameState.turn,
        pointsToWin: POINTS_TO_WIN,
        canCreateTeam: gameState.phase === 'lobby',
        currentTeamId: inTurn || gameState.phase === 'winner' ? currentTeam().id : null,
        teams: gameState.teams.map(({ id, name, color, score, timeline }) => ({
            id, name, color, score,
            timeline: timeline.map(({ year, title, artist }) => ({ year, title, artist }))
        })),
        players: gameState.players,
        selections: gameState.selections,
        guess: gameState.guess,
        result: gameState.lastResult
    });
}

// Initialize when page loads
window.addEventListener('DOMContentLoaded', initGame);
