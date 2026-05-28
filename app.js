(() => {
  'use strict';

  const STORAGE_KEY = 'client-side-stories:v1';
  const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;
  const STORY_DURATION_MS = 3000;
  const MAX_WIDTH = 1080;
  const MAX_HEIGHT = 1920;
  const IMAGE_QUALITY = 0.86;
  const SWIPE_THRESHOLD_PX = 42;

  const elements = {
    rail: document.querySelector('#story-rail'),
    createButton: document.querySelector('#create-story-button'),
    fileInput: document.querySelector('#story-file-input'),
    emptyState: document.querySelector('#empty-state'),
    storyCount: document.querySelector('#story-count'),
    clearExpiredButton: document.querySelector('#clear-expired-button'),
    viewer: document.querySelector('#story-viewer'),
    viewerPanel: document.querySelector('#viewer-panel'),
    viewerImage: document.querySelector('#viewer-image'),
    progressRow: document.querySelector('#progress-row'),
    closeViewerButton: document.querySelector('#close-viewer-button'),
    deleteStoryButton: document.querySelector('#delete-story-button'),
    previousStoryButton: document.querySelector('#previous-story-button'),
    nextStoryButton: document.querySelector('#next-story-button'),
    viewerTimeLeft: document.querySelector('#viewer-time-left'),
    toastRegion: document.querySelector('#toast-region'),
  };

  let stories = [];
  let activeIndex = 0;
  let viewerOpen = false;
  let timerId = null;
  let storyStartedAt = 0;
  let elapsedBeforePause = 0;
  let isPaused = false;
  let pointerStartX = 0;
  let pointerStartY = 0;
  let lastFocusedElement = null;

  function init() {
    stories = getActiveStories();
    saveStories(stories);
    renderStories();
    bindEvents();
    window.setInterval(cleanExpiredStories, 60 * 1000);
  }

  function bindEvents() {
    elements.createButton.addEventListener('click', () => elements.fileInput.click());
    elements.fileInput.addEventListener('change', handleFileSelection);
    elements.clearExpiredButton.addEventListener('click', () => {
      const removedCount = cleanExpiredStories();
      showToast(removedCount ? `Removed ${removedCount} expired story${removedCount === 1 ? '' : 'ies'}.` : 'No expired stories found.');
    });

    elements.closeViewerButton.addEventListener('click', closeViewer);
    elements.viewer.addEventListener('click', (event) => {
      if (event.target.matches('[data-close-viewer]')) closeViewer();
    });

    elements.previousStoryButton.addEventListener('click', previousStory);
    elements.nextStoryButton.addEventListener('click', nextStory);
    elements.deleteStoryButton.addEventListener('click', deleteActiveStory);

    elements.viewerPanel.addEventListener('pointerdown', handlePointerDown);
    elements.viewerPanel.addEventListener('pointerup', handlePointerUp);
    elements.viewerPanel.addEventListener('pointercancel', handlePointerCancel);
    elements.viewerPanel.addEventListener('pointerleave', handlePointerCancel);

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('visibilitychange', () => {
      if (!viewerOpen) return;
      if (document.hidden) pauseStory();
      else resumeStory();
    });
  }

  async function handleFileSelection(event) {
    const files = Array.from(event.target.files || []);
    elements.fileInput.value = '';

    if (!files.length) return;

    const imageFiles = files.filter((file) => file.type.startsWith('image/'));
    if (imageFiles.length !== files.length) {
      showToast('Only image files can be uploaded.', 'error');
    }

    if (!imageFiles.length) return;

    setCreateButtonBusy(true);

    try {
      const convertedStories = [];
      for (const file of imageFiles) {
        const source = await resizeImageToBase64(file);
        convertedStories.push(createStoryRecord(source, file.name));
      }

      stories = [...getActiveStories(), ...convertedStories];
      saveStories(stories);
      renderStories();
      showToast(`${convertedStories.length} story${convertedStories.length === 1 ? '' : 'ies'} added. They will expire in 24 hours.`);
    } catch (error) {
      console.error(error);
      showToast(error.message || 'Something went wrong while processing the image.', 'error');
    } finally {
      setCreateButtonBusy(false);
    }
  }

  function createStoryRecord(source, fileName) {
    const now = Date.now();
    return {
      id: crypto.randomUUID ? crypto.randomUUID() : `${now}-${Math.random().toString(36).slice(2)}`,
      source,
      fileName: fileName || 'Uploaded image',
      createdAt: now,
      expiresAt: now + STORY_LIFETIME_MS,
      viewed: false,
    };
  }

  async function resizeImageToBase64(file) {
    const bitmap = await loadImage(file);
    const ratio = Math.min(MAX_WIDTH / bitmap.width, MAX_HEIGHT / bitmap.height, 1);
    const width = Math.max(1, Math.round(bitmap.width * ratio));
    const height = Math.max(1, Math.round(bitmap.height * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Your browser does not support canvas image resizing.');

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.fillStyle = '#05070c';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);

    if ('close' in bitmap && typeof bitmap.close === 'function') bitmap.close();

    return canvas.toDataURL('image/jpeg', IMAGE_QUALITY);
  }

  function loadImage(file) {
    if ('createImageBitmap' in window) {
      return createImageBitmap(file, { imageOrientation: 'from-image' });
    }

    return new Promise((resolve, reject) => {
      const image = new Image();
      const objectUrl = URL.createObjectURL(file);

      image.onload = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Unable to load that image.'));
      };
      image.src = objectUrl;
    });
  }

  function readStories() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isValidStory) : [];
    } catch (error) {
      console.warn('Unable to parse stories from localStorage.', error);
      return [];
    }
  }

  function saveStories(nextStories) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextStories));
    } catch (error) {
      console.error(error);
      if (error instanceof DOMException) {
        throw new Error('Storage is full. Try deleting older stories or uploading a smaller image.');
      }
      throw error;
    }
  }

  function isValidStory(story) {
    return Boolean(
      story &&
        typeof story.id === 'string' &&
        typeof story.source === 'string' &&
        typeof story.createdAt === 'number' &&
        typeof story.expiresAt === 'number'
    );
  }

  function getActiveStories() {
    const now = Date.now();
    return readStories()
      .filter((story) => story.expiresAt > now)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  function cleanExpiredStories() {
    const beforeCount = stories.length;
    stories = getActiveStories();
    const removedCount = Math.max(0, beforeCount - stories.length);
    saveStories(stories);
    renderStories();

    if (viewerOpen && !stories.length) closeViewer();
    if (viewerOpen && activeIndex >= stories.length) showStory(stories.length - 1);

    return removedCount;
  }

  function renderStories() {
    const fragment = document.createDocumentFragment();
    stories.forEach((story, index) => fragment.appendChild(createStoryButton(story, index)));

    elements.rail.querySelectorAll('[data-story-id]').forEach((node) => node.remove());
    elements.rail.appendChild(fragment);

    const count = stories.length;
    elements.emptyState.hidden = count > 0;
    elements.storyCount.textContent = count
      ? `${count} active story${count === 1 ? '' : 'ies'} • auto-delete after 24 hours`
      : 'No active stories yet';
  }

  function createStoryButton(story, index) {
    const button = document.createElement('button');
    button.className = 'story-button';
    if (story.viewed) button.classList.add('is-viewed');
    button.type = 'button';
    button.dataset.storyId = story.id;
    button.setAttribute('aria-label', `Open story ${index + 1}. ${formatTimeLeft(story.expiresAt)} left.`);

    const thumb = document.createElement('span');
    thumb.className = 'story-thumb';

    const image = document.createElement('img');
    image.src = story.source;
    image.alt = '';
    image.loading = 'lazy';
    thumb.appendChild(image);

    const badge = document.createElement('span');
    badge.className = 'expiry-badge';
    badge.textContent = compactTimeLeft(story.expiresAt);

    const label = document.createElement('span');
    label.className = 'story-label';
    label.textContent = `Story ${index + 1}`;

    button.append(thumb, badge, label);
    button.addEventListener('click', () => openViewer(index));

    return button;
  }

  function openViewer(index) {
    if (!stories.length) return;

    lastFocusedElement = document.activeElement;
    viewerOpen = true;
    elements.viewer.hidden = false;
    document.body.style.overflow = 'hidden';
    elements.closeViewerButton.focus({ preventScroll: true });
    showStory(index);
  }

  function closeViewer() {
    viewerOpen = false;
    clearStoryTimer();
    elements.viewer.hidden = true;
    elements.viewerImage.removeAttribute('src');
    document.body.style.overflow = '';
    if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
      lastFocusedElement.focus({ preventScroll: true });
    }
  }

  function showStory(index) {
    if (!stories.length) return closeViewer();

    activeIndex = clamp(index, 0, stories.length - 1);
    const story = stories[activeIndex];

    if (!story.viewed) {
      story.viewed = true;
      saveStories(stories);
      const btn = elements.rail.querySelector(`[data-story-id="${story.id}"]`);
      if (btn) btn.classList.add('is-viewed');
    }

    elements.viewerImage.src = story.source;
    elements.viewerImage.alt = story.fileName ? `Story image uploaded from ${story.fileName}` : 'Uploaded story image';
    elements.viewerTimeLeft.textContent = `${formatTimeLeft(story.expiresAt)} left`;

    renderProgressBars();
    startStoryTimer();
  }

  function renderProgressBars() {
    elements.progressRow.replaceChildren();

    stories.forEach((_, index) => {
      const track = document.createElement('span');
      track.className = 'progress-track';

      const fill = document.createElement('span');
      fill.className = 'progress-fill';
      fill.style.width = index < activeIndex ? '100%' : '0%';

      track.appendChild(fill);
      elements.progressRow.appendChild(track);
    });
  }

  function startStoryTimer() {
    clearStoryTimer();
    isPaused = false;
    elapsedBeforePause = 0;
    storyStartedAt = performance.now();
    animateCurrentProgress(0);
    timerId = window.setTimeout(nextStory, STORY_DURATION_MS);
  }

  function pauseStory() {
    if (!viewerOpen || isPaused || timerId === null) return;

    isPaused = true;
    window.clearTimeout(timerId);
    timerId = null;
    elapsedBeforePause += performance.now() - storyStartedAt;
  }

  function resumeStory() {
    if (!viewerOpen || !isPaused) return;

    isPaused = false;
    const remaining = Math.max(0, STORY_DURATION_MS - elapsedBeforePause);
    storyStartedAt = performance.now();
    timerId = window.setTimeout(nextStory, remaining);
    requestAnimationFrame(updateProgressFrame);
  }

  function clearStoryTimer() {
    if (timerId !== null) window.clearTimeout(timerId);
    timerId = null;
  }

  function animateCurrentProgress(progress) {
    const fill = getActiveFill();
    if (fill) fill.style.width = `${clamp(progress, 0, 1) * 100}%`;
    requestAnimationFrame(updateProgressFrame);
  }

  function updateProgressFrame() {
    if (!viewerOpen || isPaused) return;

    const activeFill = getActiveFill();
    if (!activeFill) return;

    const elapsed = elapsedBeforePause + (performance.now() - storyStartedAt);
    const progress = clamp(elapsed / STORY_DURATION_MS, 0, 1);
    activeFill.style.width = `${progress * 100}%`;

    if (progress < 1) requestAnimationFrame(updateProgressFrame);
  }

  function getActiveFill() {
    return elements.progressRow.children[activeIndex]?.querySelector('.progress-fill') || null;
  }

  function nextStory() {
    if (!viewerOpen) return;
    if (activeIndex < stories.length - 1) showStory(activeIndex + 1);
    else closeViewer();
  }

  function previousStory() {
    if (!viewerOpen) return;
    if (activeIndex > 0) showStory(activeIndex - 1);
    else startStoryTimer();
  }

  function deleteActiveStory() {
    if (!viewerOpen || !stories[activeIndex]) return;

    const deletedIndex = activeIndex;
    stories = stories.filter((_, index) => index !== deletedIndex);
    saveStories(stories);
    renderStories();
    showToast('Story deleted.');

    if (!stories.length) return closeViewer();
    showStory(Math.min(deletedIndex, stories.length - 1));
  }

  function handlePointerDown(event) {
    if (!viewerOpen || event.pointerType === 'mouse') return;
    pointerStartX = event.clientX;
    pointerStartY = event.clientY;
    pauseStory();
  }

  function handlePointerUp(event) {
    if (!viewerOpen || event.pointerType === 'mouse') return;

    const deltaX = event.clientX - pointerStartX;
    const deltaY = event.clientY - pointerStartY;
    const isHorizontalSwipe = Math.abs(deltaX) > SWIPE_THRESHOLD_PX && Math.abs(deltaX) > Math.abs(deltaY);

    if (isHorizontalSwipe) {
      if (deltaX < 0) nextStory();
      else previousStory();
      return;
    }

    resumeStory();
  }

  function handlePointerCancel(event) {
    if (event.pointerType !== 'mouse') resumeStory();
  }

  function handleKeyDown(event) {
    if (!viewerOpen) return;

    switch (event.key) {
      case 'Escape':
        closeViewer();
        break;
      case 'ArrowRight':
      case ' ':
        event.preventDefault();
        nextStory();
        break;
      case 'ArrowLeft':
        previousStory();
        break;
      default:
        break;
    }
  }

  function setCreateButtonBusy(isBusy) {
    elements.createButton.disabled = isBusy;
    elements.createButton.setAttribute('aria-busy', String(isBusy));
    elements.createButton.querySelector('.story-label').textContent = isBusy ? 'Saving…' : 'Add';
  }

  function showToast(message, kind = 'status') {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.dataset.kind = kind;
    toast.textContent = message;

    elements.toastRegion.appendChild(toast);
    window.setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.addEventListener('transitionend', () => toast.remove(), { once: true });
    }, 3200);
  }

  function formatTimeLeft(expiresAt) {
    const remaining = Math.max(0, expiresAt - Date.now());
    const hours = Math.floor(remaining / (60 * 60 * 1000));
    const minutes = Math.floor((remaining % (60 * 60 * 1000)) / (60 * 1000));

    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) return `${minutes}m`;
    return 'less than 1m';
  }

  function compactTimeLeft(expiresAt) {
    const remaining = Math.max(0, expiresAt - Date.now());
    const hours = Math.ceil(remaining / (60 * 60 * 1000));
    if (hours > 1) return `${hours}h`;
    const minutes = Math.max(1, Math.ceil(remaining / (60 * 1000)));
    return `${minutes}m`;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  init();
})();
