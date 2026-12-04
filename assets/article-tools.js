(() => {
  function articleTextParts(article) {
    return [...article.querySelectorAll(
      '.article-header h1,.article-header .deck,.article-body h2,.article-body p'
    )].map(node => {
      const copy = node.cloneNode(true);
      copy.querySelectorAll('.citation').forEach(marker => marker.remove());
      return copy.textContent.trim();
    }).filter(Boolean);
  }

  const canClipboard = Boolean(
    navigator.clipboard
    && typeof navigator.clipboard.writeText === 'function'
  );
  const canLegacyCopy = typeof document.execCommand === 'function';

  async function copyToClipboard(text, button) {
    if (canClipboard) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (error) {
        if (!canLegacyCopy) throw error;
      }
    }
    if (!canLegacyCopy) throw new Error('copy unavailable');
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(field);
    let copied = false;
    try {
      field.focus();
      field.select();
      copied = document.execCommand('copy');
    } finally {
      field.remove();
      button.focus();
    }
    if (!copied) throw new Error('copy failed');
  }

  document.querySelectorAll('[data-writer-history]').forEach(root => {
    const label = root.querySelector('label[for="writer-history-select"]');
    const select = root.querySelector('[data-writer-history-select]');
    const fallback = root.querySelector('[data-writer-history-fallback]');
    if (!label || !select || select.options.length < 2) return;
    const navigate = () => {
      if (select.value) window.location.assign(select.value);
    };
    select.addEventListener('change', navigate);
    label.hidden = false;
    select.hidden = false;
    if (fallback) fallback.hidden = true;
  });

  document.querySelectorAll('[data-article-print]').forEach(button => {
    button.addEventListener('click', () => window.print());
    button.hidden = false;
  });

  document.querySelectorAll('[data-brief-listen]').forEach(root => {
    if (!('speechSynthesis' in window)
        || !('SpeechSynthesisUtterance' in window)) return;
    const article = root.closest('article');
    const button = root.querySelector('[data-brief-listen-button]');
    const icon = root.querySelector('[data-brief-listen-icon]');
    const label = root.querySelector('[data-brief-listen-label]');
    const rate = root.querySelector('[data-brief-listen-rate]');
    const output = root.querySelector('[data-brief-listen-rate-value]');
    if (!article || !button || !icon || !label || !rate || !output) return;

    const parts = articleTextParts(article);
    if (!parts.length) return;

    const synth = window.speechSynthesis;
    // Prime the voice list once per page: engines populate getVoices()
    // asynchronously, and without a primed, lang-matched voice the first
    // utterance can play in a mismatched default voice.
    let voices = synth.getVoices();
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', () => { voices = synth.getVoices(); });
    }
    const pickVoice = lang => {
      if (!voices.length || !lang) return null;
      const lower = String(lang).toLowerCase();
      return voices.find(v => v.lang && v.lang.toLowerCase() === lower)
        || voices.find(v => v.lang && v.lang.toLowerCase().slice(0, 2) === lower.slice(0, 2))
        || null;
    };
    const defaultRate = 1.2;
    const normalize = value => {
      const parsed = Number.parseFloat(value);
      return Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 2
        ? Math.round(parsed * 10) / 10
        : defaultRate;
    };
    try {
      rate.value = String(normalize(localStorage.getItem('ttsRate')));
    } catch {
      rate.value = String(defaultRate);
    }
    const showRate = () => {
      output.value = `${rate.value}×`;
      output.textContent = output.value;
    };
    let run = 0;
    let speaking = false;
    let activeIndex = 0;
    const setState = active => {
      speaking = active;
      const nextLabel = active ? root.dataset.stopLabel : root.dataset.listenLabel;
      icon.textContent = active ? '⏹' : '🔊';
      label.textContent = nextLabel;
      button.setAttribute('aria-label', nextLabel);
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('speaking', active);
    };
    const finish = token => {
      if (token !== run) return;
      setState(false);
      activeIndex = 0;
    };
    const stop = () => {
      run += 1;
      synth.cancel();
      setState(false);
      activeIndex = 0;
    };
    const speakFrom = start => {
      const token = ++run;
      synth.cancel();
      activeIndex = start;
      setState(true);
      const next = () => {
        if (token !== run) return;
        if (activeIndex >= parts.length) {
          finish(token);
          return;
        }
        const utterance = new SpeechSynthesisUtterance(parts[activeIndex++]);
        utterance.lang = root.dataset.lang;
        const voice = pickVoice(root.dataset.lang);
        if (voice) utterance.voice = voice;
        utterance.rate = normalize(rate.value);
        // Watchdog: engines can silently drop an utterance queued right after
        // cancel(); without onstart the button would stay latched as speaking.
        let watchdog = 0;
        utterance.onstart = () => clearTimeout(watchdog);
        utterance.onend = () => {
          clearTimeout(watchdog);
          next();
        };
        utterance.onerror = () => {
          clearTimeout(watchdog);
          finish(token);
        };
        const attempt = canRetry => {
          try {
            synth.speak(utterance);
          } catch {
            finish(token);
            return;
          }
          watchdog = setTimeout(() => {
            if (token !== run || synth.speaking || synth.pending) return;
            if (canRetry) attempt(false);
            else {
              synth.cancel();
              finish(token);
            }
          }, 1000);
        };
        attempt(true);
      };
      next();
    };
    button.addEventListener('click', () => {
      if (speaking) stop();
      else speakFrom(0);
    });
    rate.addEventListener('input', () => {
      rate.value = String(normalize(rate.value));
      showRate();
      try {
        localStorage.setItem('ttsRate', rate.value);
      } catch {}
    });
    rate.addEventListener('change', () => {
      if (speaking) speakFrom(Math.max(0, activeIndex - 1));
    });
    addEventListener('pagehide', stop);
    showRate();
    setState(false);
    root.hidden = false;
  });

  document.querySelectorAll('[data-article-copy]').forEach(button => {
    if (!canClipboard && !canLegacyCopy) return;
    const article = button.closest('article');
    const icon = button.querySelector('[aria-hidden]');
    const status = button.parentElement.querySelector('[data-article-copy-status]');
    if (!article || !icon || !status) return;
    const copyLabel = button.getAttribute('aria-label');
    let resetTimer = 0;
    button.addEventListener('click', async () => {
      const text = articleTextParts(article).join('\n\n');
      if (!text) return;
      let copied = false;
      try {
        await copyToClipboard(text, button);
        copied = true;
      } catch {}
      clearTimeout(resetTimer);
      const message = copied ? button.dataset.copiedLabel : button.dataset.failedLabel;
      icon.textContent = copied ? '✓' : message;
      button.setAttribute('aria-label', message);
      button.title = message;
      button.classList.toggle('is-confirmed', copied);
      button.classList.toggle('is-error', !copied);
      status.textContent = '';
      requestAnimationFrame(() => { status.textContent = message; });
      resetTimer = setTimeout(() => {
        icon.textContent = '📋';
        button.setAttribute('aria-label', copyLabel);
        button.title = copyLabel;
        button.classList.remove('is-confirmed', 'is-error');
        status.textContent = '';
      }, 2000);
    });
    button.hidden = false;
  });

  document.querySelectorAll('[data-brief-share]').forEach(button => {
    const label = button.querySelector('[data-brief-share-label]');
    const status = button.parentElement.querySelector('[data-brief-share-status]');
    if (!label || !status) return;
    const canNativeShare = typeof navigator.share === 'function';
    if (!canNativeShare && !canClipboard && !canLegacyCopy) return;

    let resetTimer = 0;
    const restore = () => {
      label.textContent = button.dataset.shareLabel;
      button.setAttribute('aria-label', button.dataset.shareLabel);
      button.classList.remove('is-confirmed', 'is-error');
      status.textContent = '';
    };
    const feedback = (message, state) => {
      clearTimeout(resetTimer);
      label.textContent = message;
      button.setAttribute('aria-label', message);
      button.classList.remove('is-confirmed', 'is-error');
      button.classList.add(state);
      status.textContent = '';
      requestAnimationFrame(() => {
        status.textContent = message;
      });
      resetTimer = setTimeout(restore, 2000);
    };
    button.addEventListener('click', async () => {
      // Scope the headline to the enclosing article, not to main: a page that ever
      // carries more than one article would otherwise share the first one's title.
      const article = button.closest('article');
      const heading = article && article.querySelector('.article-header h1');
      const canonical = document.querySelector('link[rel="canonical"]');
      const payload = {
        title: heading ? heading.textContent.trim() : document.title,
        url: canonical ? canonical.href : location.href,
      };
      try {
        if (canNativeShare) {
          await navigator.share(payload);
          return;
        }
        await copyToClipboard(payload.url, button);
        feedback(button.dataset.copiedLabel, 'is-confirmed');
      } catch (error) {
        if (error && error.name === 'AbortError') return;
        if (!canNativeShare) {
          feedback(button.dataset.failedLabel, 'is-error');
          return;
        }
        try {
          await copyToClipboard(payload.url, button);
          feedback(button.dataset.copiedLabel, 'is-confirmed');
        } catch {
          feedback(button.dataset.failedLabel, 'is-error');
        }
      }
    });
    button.hidden = false;
  });
})();
