/** Reveal from the trigger edge without scaling text or moving click targets. */
export function revealPopup(
  element: HTMLElement,
  openingBelow: boolean,
  motion: Pick<MediaQueryList, 'matches' | 'addEventListener' | 'removeEventListener'> = matchMedia(
    '(prefers-reduced-motion: reduce)',
  ),
): () => void {
  if (motion.matches || !element.isConnected) return () => {};
  const hiddenHeight = Math.max(0, element.getBoundingClientRect().height - 10);
  const animations = [
    element.animate(
      [
        {
          clipPath: `inset(${openingBelow ? '0 0 ' + hiddenHeight + 'px' : hiddenHeight + 'px 0 0'} 0 round 8px)`,
        },
        { clipPath: 'inset(0 0 0 0 round 8px)' },
      ],
      { duration: 240, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
    ),
    element.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 100, easing: 'linear' }),
  ];
  animations[0].id = 'choiceMenuReveal';
  animations[1].id = 'choiceMenuFade';
  let stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    motion.removeEventListener('change', motionChanged);
    for (const animation of animations) animation.cancel();
  }
  function motionChanged() {
    if (motion.matches) stop();
  }
  motion.addEventListener('change', motionChanged);
  void Promise.allSettled(animations.map((animation) => animation.finished)).then(stop);
  return stop;
}
