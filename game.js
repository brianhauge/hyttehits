// Game State
const POINTS_TO_WIN = 10;
const MAX_PLAYERS = 12;
const MAX_FAILED_VIDEOS = 4;
const PLAYER_COLORS = ['#7209b7', '#c75f00', '#0077b6', '#b5179e', '#2b7a3d', '#c1121f',
    '#8a5a00', '#3a0ca3', '#00798c', '#9d0208', '#5a6b00', '#6d4c41'];

const gameState = {
    phase: 'lobby', // 'lobby', 'guess', 'locked', 'result' or 'winner'
    turn: 0, // Goes up with every song, so late guesses from phones can be ignored
    players: [], // { id, name, color, score, timeline, untouched, phoneId }
    currentPlayerIndex: 0,
    onlinePhones: new Set(),
    turnedAway: {}, // Phone id -> 'removed' or 'full', for phones without a player
    selection: null, // Position the current player is pointing at on their phone
    guess: null, // { position, label }
    lastResult: null,
    currentSong: null,
    usedSongIds: new Set(),
    usedPeriods: new Set(), // Periods that have had a song in this round, see getRandomSong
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

// Songs in the chosen year range
let songs = [];

// Videos that failed since the last one that played. They are only marked as
// broken once another video plays. If none do, the connection is the problem.
let failedVideoIds = [];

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
    
    // Setup event listeners
    console.log('Setting up event listeners...');
    addPlayer('', true);
    addPlayer('', true);
    document.getElementById('add-player').addEventListener('click', () => {
        const player = addPlayer('', true);
        if (player) document.querySelector(`#player-list [data-player-id="${player.id}"] input`).select();
    });
    document.getElementById('toggle-join').addEventListener('click', () => {
        document.getElementById('join-overlay').classList.toggle('hidden');
    });
    document.getElementById('join-overlay').addEventListener('click', event => event.currentTarget.classList.add('hidden'));
    setupWrongVideoButton(document.getElementById('wrong-video'));
    startRoom();
    document.getElementById('start-game').addEventListener('click', startGame);
    document.getElementById('continue-game').addEventListener('click', continueGame);
    document.getElementById('play-again').addEventListener('click', resetGame);
    
    // Setup year slider
    initYearSlider();
    
    console.log('Game initialized successfully!');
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

// Start the game
async function startGame() {
    try {
        try {
            const response = await fetch(`${API_URL}/songs/year-range?start=${gameState.yearStart}&end=${gameState.yearEnd}&status=working`);
            if (!response.ok) {
                throw new Error('Failed to fetch songs by year range');
            }
            songs = await response.json();
            console.log(`Loaded ${songs.length} songs for year range ${gameState.yearStart}-${gameState.yearEnd}`);
        } catch (error) {
            console.error('Error fetching songs by year range:', error);
            alert('Kunne ikke hente sange for det valgte årsinterval. Prøv at genindlæse siden.');
            return;
        }
        
        if (songs.length === 0) {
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

// There are far more songs from around 2000 than from other years. To use the
// whole range, it is split into periods of equal length (about 10 years, shorter
// for a narrow range). Every period gets a song before any period gets another.
function periodOf(song) {
    const years = gameState.yearEnd - gameState.yearStart + 1;
    const periods = Math.max(Math.round(years / 10), Math.min(5, years));
    return Math.floor((song.year - gameState.yearStart) * periods / years);
}

function randomItem(items) {
    return items[Math.floor(Math.random() * items.length)];
}

// Get a random song that hasn't been used
function getRandomSong() {
    const availableSongs = songs.filter(song => !gameState.usedSongIds.has(song.video_id));
    if (availableSongs.length === 0) {
        alert('Ingen flere sange tilgængelige! Spillet nulstiller sangpuljen.');
        gameState.usedSongIds.clear();
        return getRandomSong();
    }
    let candidates = availableSongs.filter(song => !gameState.usedPeriods.has(periodOf(song)));
    if (candidates.length === 0) {
        gameState.usedPeriods.clear();
        candidates = availableSongs;
    }
    const period = randomItem([...new Set(candidates.map(periodOf))]);
    gameState.usedPeriods.add(period);
    return randomItem(candidates.filter(song => periodOf(song) === period));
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
        gameState.selection = null;
        gameState.guess = null;
        gameState.lastResult = null;
        const turn = ++gameState.turn;
        
        showTurn();
        
        // Show guess options BEFORE loading video
        console.log('Showing guess options...');
        showGuessOptions();
        publishState();
        
        // Play on YouTube
        console.log('Attempting to play video:', song.video_id);
        try {
            await window.youtubeAPI.playVideo(song.video_id);
            console.log('Video playing successfully');
            failedVideoIds.forEach(videoId => setSongStatus(videoId, 'broken'));
            failedVideoIds = [];
        } catch (error) {
            console.error('Error playing video:', error);
            failedVideoIds.push(song.video_id);
            // The turn may be over already if someone guessed in the meantime
            if (turn !== gameState.turn || gameState.phase !== 'guess') return;
            if (failedVideoIds.length >= MAX_FAILED_VIDEOS) {
                failedVideoIds.forEach(videoId => gameState.usedSongIds.delete(videoId));
                failedVideoIds = [];
                alert('YouTube kan ikke afspille videoer lige nu. Tjek internetforbindelsen, og tryk OK for at prøve igen.');
            }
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
async function logGamePlay(videoId, playerName, guessedCorrectly) {
    try {
        await fetch(`${API_URL}/game-logs`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                video_id: videoId,
                player_name: playerName,
                year_range: `${gameState.yearStart}-${gameState.yearEnd}`,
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
    const timeline = currentPlayer().timeline;
    const positions = guessPositions(timeline);
    const guessOptions = document.getElementById('guess-options');
    
    guessOptions.innerHTML = '';
    
    for (let i = 0; i <= timeline.length; i++) {
        if (positions.includes(i)) {
            const btn = document.createElement('button');
            btn.className = 'guess-btn';
            btn.dataset.position = i;
            btn.textContent = positionLabel(timeline, i);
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
    
    showPhoneGuess();
    
    // Scroll to center of the options after elements are added
    setTimeout(() => {
        const scrollWidth = guessOptions.scrollWidth;
        const clientWidth = guessOptions.clientWidth;
        guessOptions.scrollLeft = (scrollWidth - clientWidth) / 2;
    }, 0);
}

// Show on the main screen where the current player's phone is pointing, and the locked guess
function showPhoneGuess() {
    const { guess, selection } = gameState;
    const player = currentPlayer();
    
    document.querySelectorAll('#guess-options .guess-btn').forEach(btn => {
        const position = Number(btn.dataset.position);
        btn.classList.toggle('pointed', selection === position);
        btn.classList.toggle('locked', Boolean(guess) && guess.position === position);
        btn.disabled = gameState.phase !== 'guess';
    });
    
    const status = document.getElementById('phone-guess');
    if (guess) status.textContent = `${player.name} gætter: ${guess.label}`;
    else if (selection !== null) status.textContent = `${player.name} peger på: ${positionLabel(player.timeline, selection)}`;
    else status.textContent = '';
    status.classList.toggle('hidden', !status.textContent);
    
    const lockedButton = document.querySelector('#guess-options .guess-btn.locked');
    if (lockedButton) lockedButton.scrollIntoView({ block: 'nearest', inline: 'center' });
}

// Make a guess, either on the main screen or from the player's phone
function makeGuess(position, fromPhone = false) {
    const player = currentPlayer();
    const timeline = player.timeline;
    const song = gameState.currentSong;
    
    if (gameState.phase !== 'guess' || !guessPositions(timeline).includes(position)) return;
    gameState.phase = 'locked';
    
    // The song must not be older than the card before it or newer than the card after it
    const isCorrect = (position === 0 || song.year >= timeline[position - 1].year) &&
        (position === timeline.length || song.year <= timeline[position].year);
    
    gameState.guess = {
        position,
        label: positionLabel(timeline, position)
    };
    showPhoneGuess();
    publishState();
    
    // Give everybody a moment to see a guess that came from a phone
    const turn = gameState.turn;
    setTimeout(() => {
        if (turn !== gameState.turn || gameState.phase !== 'locked') return;
        logGamePlay(song.video_id, player.name, isCorrect);
        window.youtubeAPI.stopVideo();
        showResult(isCorrect, position);
    }, fromPhone ? 1500 : 0);
}

// Show result of guess
function showResult(isCorrect, position) {
    const song = gameState.currentSong;
    const player = currentPlayer();
    const resultTitle = document.getElementById('result-title');
    
    resultTitle.textContent = isCorrect ? 'Rigtigt!' : 'Forkert!';
    resultTitle.className = isCorrect ? 'correct' : 'incorrect';
    
    document.getElementById('result-guess').textContent = `${player.name} gættede: ${gameState.guess.label}`;
    document.getElementById('reveal-song-title').textContent = song.title;
    document.getElementById('reveal-artist').textContent = song.artist;
    document.getElementById('reveal-year').textContent = song.year;
    
    document.getElementById('result-section').classList.remove('hidden');
    document.getElementById('join-overlay').classList.add('hidden');
    
    gameState.phase = 'result';
    gameState.lastResult = {
        correct: isCorrect,
        title: song.title,
        artist: song.artist,
        year: song.year
    };
    
    // Play success sound and confetti if correct
    if (isCorrect) {
        playSuccessSound();
        launchConfetti();
        
        player.timeline.splice(position, 0, song);
        player.score++;
    }
    
    const won = player.score >= POINTS_TO_WIN;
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
    
    if (currentPlayer().score >= POINTS_TO_WIN) {
        showWinner(currentPlayer());
        return;
    }
    
    gameState.currentPlayerIndex = (gameState.currentPlayerIndex + 1) % gameState.players.length;
    
    // Automatically play next song for the next player
    playNextSong();
}

// The button for reporting a wrong video asks for a second press, to avoid accidents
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
// and give the same player another song
async function reportWrongVideo() {
    if (gameState.phase !== 'result') return;
    const song = gameState.currentSong;
    const player = currentPlayer();
    
    if (gameState.lastResult.correct) {
        player.timeline.splice(player.timeline.indexOf(song), 1);
        player.score--;
    }
    
    songs = songs.filter(other => other.video_id !== song.video_id);
    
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

// Show in the header whose turn it is, and the scores
function showTurn() {
    const player = currentPlayer();
    document.getElementById('turn-player-name').textContent = player.name;
    document.getElementById('turn-header').style.backgroundColor = player.color;
    updateScores();
}

// Update scores
function updateScores() {
    document.getElementById('scoreboard').replaceChildren(...gameState.players.map(player => {
        const item = textElement('div', 'score-item', '');
        item.style.setProperty('--player-color', player.color);
        item.classList.toggle('active', player === currentPlayer());
        const points = textElement('span', 'score-points', player.score);
        points.append(textElement('span', 'score-goal', `/${POINTS_TO_WIN}`));
        item.append(textElement('span', 'score-name', player.name), points);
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
    
    const ranking = [...gameState.players].sort((a, b) => b.score - a.score);
    document.getElementById('final-scores').replaceChildren(...ranking.map(player => {
        const item = textElement('div', 'final-score', '');
        item.append(textElement('h4', '', player.name), textElement('p', '', `Point: ${player.score}`));
        return item;
    }));
    publishState();
}

// Reset game. The players stay, so the same people can play again.
function resetGame() {
    gameState.phase = 'lobby';
    gameState.currentPlayerIndex = 0;
    gameState.players.forEach(player => {
        player.score = 0;
        player.timeline = [];
    });
    gameState.currentSong = null;
    gameState.guess = null;
    gameState.lastResult = null;
    gameState.selection = null;
    gameState.usedSongIds.clear();
    gameState.usedPeriods.clear();
    
    window.youtubeAPI.stopVideo();
    
    document.getElementById('winner-screen').classList.remove('active');
    document.getElementById('setup-screen').classList.add('active');
    
    renderPlayers();
    publishState();
}

// ============================================
// PLAYERS
// ============================================

function currentPlayer() {
    return gameState.players[gameState.currentPlayerIndex];
}

// Whether a phone may take over this player
function isFree(player) {
    return !player.phoneId || !gameState.onlinePhones.has(player.phoneId);
}

// Untouched players still have their default name. Before the game starts, a new
// phone takes one of them over instead of adding yet another player.
function untouchedPlayer() {
    if (gameState.phase !== 'lobby') return undefined;
    return gameState.players.find(player => player.untouched && !player.phoneId);
}

function uniqueName(name, self) {
    const taken = wanted => gameState.players.some(player =>
        player !== self && player.name.toLowerCase() === wanted.toLowerCase());
    let unique = name;
    for (let n = 2; taken(unique); n++) unique = `${name.slice(0, 17)} ${n}`;
    return unique;
}

function addPlayer(name, untouched = false) {
    const { players } = gameState;
    if (players.length >= MAX_PLAYERS) return null;
    
    let number = 1;
    while (players.some(player => player.name === `Spiller ${number}`)) number++;
    const player = {
        id: Math.max(0, ...players.map(p => p.id)) + 1,
        name: name || `Spiller ${number}`,
        color: PLAYER_COLORS.find(color => !players.some(p => p.color === color)),
        score: 0,
        timeline: [],
        untouched,
        phoneId: null
    };
    players.push(player);
    renderPlayers();
    publishState();
    return player;
}

function removePlayer(player) {
    gameState.players = gameState.players.filter(p => p !== player);
    if (player.phoneId) gameState.turnedAway[player.phoneId] = 'removed';
    renderPlayers();
    publishState();
}

// Draw the players on the setup screen, and those with a phone in the join panes
function renderPlayers() {
    const { players, onlinePhones } = gameState;
    const list = document.getElementById('player-list');
    
    // Keep existing rows, so a name being typed is not lost when a phone joins
    const rows = new Map([...list.children].map(row => [Number(row.dataset.playerId), row]));
    players.forEach(player => {
        let row = rows.get(player.id);
        rows.delete(player.id);
        if (!row) {
            row = textElement('div', 'player-row', '');
            row.dataset.playerId = player.id;
            const input = document.createElement('input');
            input.type = 'text';
            input.maxLength = 20;
            input.setAttribute('aria-label', 'Spillerens navn');
            input.addEventListener('input', () => {
                player.name = input.value.trim() || `Spiller ${player.id}`;
                player.untouched = false;
                renderPlayers();
                publishState();
            });
            const remove = textElement('button', 'player-remove', '×');
            remove.type = 'button';
            remove.setAttribute('aria-label', 'Fjern spiller');
            remove.addEventListener('click', () => removePlayer(player));
            row.append(textElement('span', 'player-color', ''), input, remove);
            list.appendChild(row);
        }
        row.querySelector('.player-color').style.backgroundColor = player.color;
        const input = row.querySelector('input');
        const typed = input.value.trim();
        const isCleared = !typed && document.activeElement === input;
        if (typed !== player.name && !isCleared) input.value = player.name;
        row.querySelector('.player-remove').disabled = players.length === 1;
    });
    rows.forEach(row => row.remove());
    document.getElementById('add-player').disabled = players.length >= MAX_PLAYERS;
    
    document.querySelectorAll('.joined-players').forEach(joined => {
        joined.replaceChildren(...players.filter(player => player.phoneId).map(player => {
            const item = textElement('li', onlinePhones.has(player.phoneId) ? '' : 'offline', player.name);
            item.style.setProperty('--player-color', player.color);
            return item;
        }));
    });
}

// A phone joins, reconnects or changes name
function joinPlayer({ playerId: phoneId, name, takeOver, replaces }) {
    const { players, turnedAway } = gameState;
    
    const own = players.find(p => p.phoneId === phoneId) ||
        // A phone that lost its connection for good comes back with a new id
        players.find(p => p.phoneId && p.phoneId === replaces && isFree(p));
    const chosen = own ? null : players.find(p => p.id === takeOver && isFree(p));
    const player = own || chosen ||
        players.find(p => !p.phoneId && p.name.toLowerCase() === name.toLowerCase()) ||
        untouchedPlayer() ||
        addPlayer(name);
    
    if (player) {
        if (chosen && chosen.phoneId) turnedAway[chosen.phoneId] = 'removed';
        delete turnedAway[phoneId];
        player.phoneId = phoneId;
        player.untouched = false;
        if (!chosen) player.name = uniqueName(name, player);
    } else {
        turnedAway[phoneId] = 'full';
    }
    
    renderPlayers();
    if (gameState.phase !== 'lobby' && gameState.phase !== 'winner') {
        showTurn();
        showPhoneGuess();
    }
    publishState();
}

function handlePlayerAction(action) {
    if (action.type === 'join') {
        joinPlayer(action);
        return;
    }
    
    // Only the player whose turn it is can act, and only on the song playing now
    if (gameState.phase === 'lobby' || action.turn !== gameState.turn) return;
    if (action.playerId !== currentPlayer().phoneId) return;
    
    if (action.type === 'next') {
        continueGame();
    } else if (action.type === 'guess') {
        makeGuess(action.position, true);
    } else if (gameState.phase === 'guess' && guessPositions(currentPlayer().timeline).includes(action.position)) {
        gameState.selection = action.position;
        showPhoneGuess();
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
            gameState.onlinePhones = new Set(ids);
            renderPlayers();
            publishState();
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
        canAddPlayer: Boolean(untouchedPlayer()) || gameState.players.length < MAX_PLAYERS,
        currentPlayerId: inTurn || gameState.phase === 'winner' ? currentPlayer().id : null,
        players: gameState.players.map(player => ({
            id: player.id,
            name: player.name,
            color: player.color,
            score: player.score,
            timeline: player.timeline.map(({ year, title, artist }) => ({ year, title, artist })),
            phoneId: player.phoneId,
            free: isFree(player) && !(gameState.phase === 'lobby' && player.untouched)
        })),
        turnedAway: gameState.turnedAway,
        guess: gameState.guess,
        result: gameState.lastResult
    });
}

// Initialize when page loads
window.addEventListener('DOMContentLoaded', initGame);
