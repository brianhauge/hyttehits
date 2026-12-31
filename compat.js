// Support for the older browsers built into TVs (from about Chrome 77).
(() => {
    if (!Element.prototype.replaceChildren) {
        Element.prototype.replaceChildren = function (...nodes) {
            this.textContent = '';
            this.append(...nodes);
        };
    }

    // Older browsers ignore "gap" in flex layouts, and CSS cannot detect that.
    // The stylesheets use margins instead when this class is set.
    const root = document.documentElement;
    const test = document.createElement('div');
    test.style.cssText = 'display:flex;flex-direction:column;row-gap:1px;position:absolute;visibility:hidden';
    test.append(document.createElement('div'), document.createElement('div'));
    root.append(test);
    if (test.scrollHeight !== 1) root.classList.add('no-flex-gap');
    test.remove();
})();
