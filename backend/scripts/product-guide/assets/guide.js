(() => {
    document.documentElement.classList.add('js');
    const chapters = Array.from(document.querySelectorAll('.chapter'));
    const navLinks = Array.from(document.querySelectorAll('[data-nav]'));
    const results = document.getElementById('search-results');
    const input = document.getElementById('guide-search');
    const main = document.getElementById('main');
    const chapterList = document.querySelector('.sidebar details');
    if (window.matchMedia('(max-width: 760px)').matches)
        chapterList.open = false;

    const sections = [];
    for (const chapter of chapters) {
        let current = {
            chapter,
            id: chapter.id,
            title: chapter.dataset.title,
            text: ''
        };
        sections.push(current);
        for (const node of chapter.querySelector('.prose').children) {
            if (node.tagName === 'H2') {
                current = {
                    chapter,
                    id: node.id,
                    title: `${chapter.dataset.title}: ${node.textContent}`,
                    text: ''
                };
                sections.push(current);
            }
            current.text += ` ${node.textContent}`;
        }
    }

    function chapterFor(hash) {
        const target = hash ? document.getElementById(hash.slice(1)) : null;
        return target ? target.closest('.chapter') : chapters[0];
    }

    function show(hash, focus) {
        const chapter = chapterFor(hash) || chapters[0];
        for (const c of chapters) c.hidden = c !== chapter;
        for (const link of navLinks) {
            link.setAttribute(
                'aria-current',
                String(link.dataset.nav === chapter.id)
            );
        }
        const target = hash ? document.getElementById(hash.slice(1)) : null;
        if (target && target !== chapter) target.scrollIntoView();
        else window.scrollTo(0, 0);
        if (focus) main.focus({preventScroll: true});
        if (window.matchMedia('(max-width: 760px)').matches)
            chapterList.open = false;
    }

    function search(query) {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        results.replaceChildren();
        if (!words.length) {
            results.hidden = true;
            return;
        }
        const hits = sections.filter((s) => {
            const haystack = `${s.title} ${s.text}`.toLowerCase();
            return words.every((w) => haystack.includes(w));
        });
        const heading = document.createElement('h2');
        heading.textContent = hits.length
            ? `${hits.length} result${hits.length === 1 ? '' : 's'} for "${query}"`
            : `No results for "${query}"`;
        results.append(heading);
        const list = document.createElement('ol');
        for (const hit of hits.slice(0, 50)) {
            const item = document.createElement('li');
            const link = document.createElement('a');
            link.href = `#${hit.id}`;
            link.textContent = hit.title;
            const where = document.createElement('span');
            where.className = 'where';
            const text = hit.text.trim();
            const at = Math.max(0, text.toLowerCase().indexOf(words[0]) - 60);
            where.textContent = `${at > 0 ? '...' : ''}${text.slice(at, at + 160)}...`;
            item.append(link, where);
            list.append(item);
        }
        results.append(list);
        results.hidden = false;
    }

    input.addEventListener('input', () => search(input.value));
    results.addEventListener('click', (event) => {
        if (event.target.closest('a')) {
            input.value = '';
            search('');
        }
    });
    window.addEventListener('hashchange', () => show(location.hash, true));
    window.addEventListener('beforeprint', () => {
        for (const c of chapters) c.hidden = false;
    });
    window.addEventListener('afterprint', () => show(location.hash, false));
    show(location.hash, false);
})();
