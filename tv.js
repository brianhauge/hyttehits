// TV mode, used when the page is opened as /tv. Same game as the normal main
// screen, but laid out for a TV and fully playable with a remote control.
(() => {
    if (location.pathname !== '/tv') return;
    window.isTv = true;
    document.documentElement.classList.add('tv');
    document.write('<link rel="stylesheet" href="/tv.css?v=2">');

    const FOCUSABLE = 'button, input, .year-slider-handle';
    const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    // Where focus starts in each view, most important first
    const DEFAULT_FOCUS = ['#continue-game', '#start-game', '#play-again'];
    const $ = id => document.getElementById(id);
    let historyArmed = false;
    let leaveUntil = 0;

    // The remote only reaches the topmost view
    function activeScope() {
        return ['result-section', 'join-overlay'].map($).find(view => !view.classList.contains('hidden')) ||
            document.querySelector('.screen.active');
    }

    function candidates() {
        return [...activeScope().querySelectorAll(FOCUSABLE)]
            .filter(element => !element.disabled && element.getClientRects().length > 0);
    }

    function focusOn(element) {
        element.focus({ preventScroll: true });
        element.scrollIntoView({ block: 'nearest', inline: 'center' });
    }

    function ensureFocus() {
        const options = candidates();
        if (options.length === 0 || options.includes(document.activeElement)) return;
        const guesses = options.filter(element => element.classList.contains('guess-btn'));
        const preferred = guesses[Math.floor(guesses.length / 2)] ||
            options.find(element => element.matches(DEFAULT_FOCUS.join())) || options[0];
        focusOn(preferred);
    }

    // Closest element in the pressed direction, preferring those in line with the current one
    function neighbour(current, [dx, dy]) {
        const from = current.getBoundingClientRect();
        let best = null;
        let bestScore = Infinity;
        candidates().forEach(element => {
            if (element === current) return;
            // Going up or down, the whole slider counts, not just its small handles
            const to = (dy && element.closest('.year-slider-track') || element).getBoundingClientRect();
            const centreX = (to.left + to.right - from.left - from.right) / 2;
            const centreY = (to.top + to.bottom - from.top - from.bottom) / 2;
            const ahead = dx ? centreX * dx : centreY * dy;
            if (ahead <= 1) return;
            const overlap = dx
                ? Math.min(from.bottom, to.bottom) - Math.max(from.top, to.top)
                : Math.min(from.right, to.right) - Math.max(from.left, to.left);
            // Left and right stay on the same line
            if (dx && overlap <= 0) return;
            const aside = overlap > 0 ? 0 : Math.abs(centreX);
            const score = ahead + aside * 3;
            if (score < bestScore) {
                best = element;
                bestScore = score;
            }
        });
        return best;
    }

    // Text fields only open the on-screen keyboard after pressing OK
    const isEditing = element => element.matches('input[type="text"]') && !element.readOnly;

    function stopEditing(input) {
        input.readOnly = true;
        if (!input.value.trim()) input.value = input.placeholder;
    }

    function startEditing(input) {
        input.blur(); // Locks the field, so unlock it afterwards
        input.readOnly = false;
        // Deleting a default name with a remote control is slow, so start empty
        input.placeholder = input.value;
        if (/^Spiller \d+$/.test(input.value)) input.value = '';
        input.focus();
        input.select();
    }

    function onKeyDown(event) {
        armHistory();
        ensureFocus();
        const current = document.activeElement;
        const direction = ARROWS[event.key];

        if (event.key === 'Enter') {
            // Holding OK must not run through several screens
            if (event.repeat) {
                event.preventDefault();
            } else if (current.matches('input[type="text"]')) {
                event.preventDefault();
                if (isEditing(current)) {
                    stopEditing(current);
                } else {
                    startEditing(current);
                }
            } else if (current.id === 'year-handle-min') {
                focusOn($('year-handle-max'));
            }
            return;
        }
        if (event.key === 'Escape' || event.key === 'GoBack' || event.key === 'BrowserBack') {
            event.preventDefault();
            if (goBack()) history.back();
            return;
        }
        if (!direction) return;

        const sideways = direction[0] !== 0;
        if (sideways && (isEditing(current) || current.matches('.year-slider-handle'))) return;
        event.preventDefault();
        if (isEditing(current)) stopEditing(current);

        let target;
        if (current.id === 'year-handle-min' && event.key === 'ArrowDown') target = $('year-handle-max');
        else if (current.id === 'year-handle-max' && event.key === 'ArrowUp') target = $('year-handle-min');
        else target = neighbour(current, direction);
        // Enter the slider at the handle nearest to where we came from
        if (target && target.matches('.year-slider-handle') && !current.matches('.year-slider-handle')) {
            target = $(event.key === 'ArrowUp' ? 'year-handle-max' : 'year-handle-min');
        }
        if (target) focusOn(target);
    }

    // The Back button closes the QR code, and needs a second press to leave the game.
    // Returns whether to leave. The Android app calls this too.
    function goBack() {
        if (!$('join-overlay').classList.contains('hidden')) {
            $('join-overlay').classList.add('hidden');
            return false;
        }
        if (Date.now() < leaveUntil) {
            return true;
        }
        leaveUntil = Date.now() + 4000;
        showNotice('Tryk tilbage igen for at forlade spillet');
        return false;
    }

    window.tvBack = goBack;

    // An extra history entry is what lets the page catch the Back button
    function armHistory() {
        if (historyArmed) return;
        historyArmed = true;
        history.pushState({ tv: true }, '');
    }

    window.addEventListener('popstate', () => {
        historyArmed = false;
        if (goBack()) history.back();
        else armHistory();
    });

    document.addEventListener('keydown', onKeyDown, true);

    document.addEventListener('DOMContentLoaded', () => {
        const lockNewInputs = () => document.querySelectorAll('#player-list input:not([data-tv])').forEach(input => {
            input.dataset.tv = 'true';
            input.readOnly = true;
            input.addEventListener('blur', () => stopEditing(input));
        });
        // Views change by toggling classes and redrawing buttons, which can drop the focus
        new MutationObserver(() => {
            lockNewInputs();
            ensureFocus();
        }).observe(document.querySelector('.container'), {
            subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'disabled']
        });
        // The video must never keep the remote's key presses
        window.addEventListener('blur', () => setTimeout(() => {
            if (document.activeElement && document.activeElement.tagName === 'IFRAME') {
                document.activeElement.blur();
                window.focus();
                ensureFocus();
            }
        }, 0));
        lockNewInputs();
        ensureFocus();
    });
})();
