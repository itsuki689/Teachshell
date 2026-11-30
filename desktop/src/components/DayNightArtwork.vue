<script setup lang="ts">
/** Layer geometry and ambient motion from DayNightArtwork.swift, with no renderer timer. */
import { onMounted, onUnmounted, ref, useId } from 'vue';
defineProps<{ dark: boolean }>();
const artworkID = useId();
const paintID = (name: string) => `${artworkID}-${name}`;
const paint = (name: string) => `url(#${paintID(name)})`;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const motion = ref(!reduced.matches && !document.hidden && document.hasFocus());
let focused = document.hasFocus();
function activity(event?: Event) {
  if (event?.type === 'focus') focused = true;
  else if (event?.type === 'blur') focused = false;
  motion.value = !reduced.matches && !document.hidden && focused;
}
onMounted(() => {
  reduced.addEventListener('change', activity);
  document.addEventListener('visibilitychange', activity);
  window.addEventListener('focus', activity);
  window.addEventListener('blur', activity);
  activity();
});
onUnmounted(() => {
  reduced.removeEventListener('change', activity);
  document.removeEventListener('visibilitychange', activity);
  window.removeEventListener('focus', activity);
  window.removeEventListener('blur', activity);
});
const back = [
  [247, 37, 90],
  [202, 59, 50],
  [177, 77, 70],
  [147, 105, 90],
  [107, 101, 90],
  [67, 117, 90],
  [37, 124, 90],
];
const front = [
  [252, 59, 90],
  [225, 84, 70],
  [187, 117, 90],
  [152, 116, 70],
  [117, 109, 66],
  [72, 114, 70],
  [42, 134, 90],
];
const stars = [
  [45, 15, 13.5],
  [127, 30, 13.5],
  [115, 73, 10],
  [32, 34, 6],
  [59, 46, 6],
  [111, 29, 6],
  [133, 61, 6],
  [59, 86, 6],
  [34, 80, 4],
  [40, 72, 4],
  [101, 52, 4],
];
</script>
<template>
  <svg
    class="day-night-art"
    :class="{ night: dark, 'motion-off': !motion }"
    viewBox="0 0 250 100"
    aria-hidden="true"
  >
    <defs>
      <clipPath :id="paintID('orb-clip')"><circle cx="50" cy="50" r="40" /></clipPath>
      <clipPath :id="paintID('capsule')"><rect width="250" height="100" rx="50" /></clipPath>
      <filter
        :id="paintID('orb-shadow')"
        x="-30%"
        y="-30%"
        width="170%"
        height="170%"
        color-interpolation-filters="sRGB"
      >
        <feDropShadow dx="4" dy="4" stdDeviation="2.5" flood-color="black" flood-opacity="0.3" />
      </filter>
      <filter :id="paintID('surface')" color-interpolation-filters="sRGB">
        <feOffset in="SourceAlpha" dx="-2" dy="-2" result="dark-offset" />
        <feGaussianBlur in="dark-offset" stdDeviation="2.5" result="dark-blur" />
        <feComposite in="SourceAlpha" in2="dark-blur" operator="out" result="dark-edge" />
        <feFlood flood-color="black" flood-opacity="0.4" />
        <feComposite in2="dark-edge" operator="in" result="inner-dark" />
        <feOffset in="SourceAlpha" dx="2" dy="2" result="light-offset" />
        <feGaussianBlur in="light-offset" stdDeviation="2.5" result="light-blur" />
        <feComposite in="SourceAlpha" in2="light-blur" operator="out" result="light-edge" />
        <feFlood flood-color="white" flood-opacity="0.9" />
        <feComposite in2="light-edge" operator="in" result="inner-light" />
        <feMerge>
          <feMergeNode in="SourceGraphic" />
          <feMergeNode in="inner-dark" />
          <feMergeNode in="inner-light" />
        </feMerge>
      </filter>
      <filter :id="paintID('rim-top')"><feGaussianBlur stdDeviation="2.5" /></filter>
      <filter :id="paintID('rim-bottom')"><feGaussianBlur stdDeviation="4.5" /></filter>
      <radialGradient :id="paintID('crater')">
        <stop stop-color="#969DB0" />
        <stop offset="0.72" stop-color="#969DB0" />
        <stop offset="0.9" stop-color="#798090" />
        <stop offset="1" stop-color="#818899" stop-opacity="0" />
      </radialGradient>
    </defs>
    <rect width="250" height="100" rx="50" class="sky" />
    <g class="clouds cloud-back">
      <g class="cloud-breath">
        <circle
          v-for="([x, y, size], i) in back"
          :key="i"
          :cx="x"
          :cy="y"
          :r="size / 2"
          fill="#A5C5DC"
        />
      </g>
    </g>
    <g class="stars">
      <path
        v-for="([x, y, size], i) in stars"
        :key="i"
        :style="{
          animationDuration: [7, 7, 9.1, 5.6, 5.6, 5.6, 5.6, 5.6, 11.2, 11.2, 11.2][i] + 's',
          animationDelay: -(i < 2 ? 0 : i === 2 ? 2.8 : i < 8 ? 7 : 1.4) + 's',
        }"
        :transform="`translate(${x - size / 2} ${y - size / 2}) scale(${size / 10})`"
        d="M5 0 Q5 5 10 5 Q5 5 5 10 Q5 5 0 5 Q5 5 5 0Z"
        fill="white"
      />
    </g>
    <g class="orb">
      <circle
        v-for="diameter in [280, 210, 140]"
        :key="diameter"
        cx="50"
        cy="50"
        :r="diameter / 2"
        fill="white"
        opacity="0.07"
      />
      <g :filter="paint('orb-shadow')">
        <circle cx="50" cy="50" r="40" fill="#F2C426" :filter="paint('surface')" />
        <g :clip-path="paint('orb-clip')">
          <g class="moon">
            <circle cx="50" cy="50" r="40" fill="#C5C8CF" :filter="paint('surface')" />
            <g :clip-path="paint('orb-clip')">
              <g class="craters">
                <g v-for="tile in [-1, 0, 1]" :key="tile" :transform="`translate(${tile * 80} 0)`">
                  <circle cx="38" cy="57" r="14" :fill="paint('crater')" />
                  <circle cx="50" cy="30" r="8" :fill="paint('crater')" />
                  <circle cx="70" cy="64" r="8" :fill="paint('crater')" />
                </g>
              </g>
            </g>
          </g>
        </g>
      </g>
    </g>
    <g class="clouds cloud-front">
      <g class="cloud-breath">
        <circle
          v-for="([x, y, size], i) in front"
          :key="i"
          :cx="x"
          :cy="y"
          :r="size / 2"
          fill="white"
        />
      </g>
    </g>
    <g :clip-path="paint('capsule')" class="capsule-rim">
      <rect
        x="0"
        y="5"
        width="250"
        height="100"
        rx="50"
        fill="none"
        stroke="black"
        stroke-opacity="0.5"
        stroke-width="8"
        :filter="paint('rim-top')"
      />
      <rect
        x="0"
        y="-5"
        width="250"
        height="100"
        rx="50"
        fill="none"
        stroke="black"
        stroke-opacity="0.3"
        stroke-width="8"
        :filter="paint('rim-bottom')"
      />
    </g>
  </svg>
</template>
<style scoped>
.day-night-art {
  width: 72px;
  height: 28.8px;
  display: block;
  border-radius: 30px;
  overflow: hidden;
  box-shadow:
    0 -1px 1px #0003,
    0 1px 1px #fffffff2;
  transition: box-shadow 0.65s;
}
.day-night-art.night {
  box-shadow:
    0 -1px 1px #0003,
    0 1px 1px #ffffff2e;
}
.sky {
  fill: #397ab0;
  transition: fill 0.65s;
}
.night .sky {
  fill: #1c202c;
}
.orb,
.clouds,
.stars,
.moon {
  transition:
    transform 0.65s cubic-bezier(0.25, 0.8, 0.35, 1.08),
    opacity 0.65s;
}
.night .orb {
  transform: translateX(150px);
}
.moon {
  transform-origin: 50px 50px;
  transform: translateX(84px) rotate(50deg);
}
.night .moon {
  transform: translateX(0) rotate(0);
}
.stars {
  transform: translateY(-150px);
  opacity: 0;
}
.night .stars {
  transform: translateY(0);
  opacity: 1;
}
.night .cloud-back {
  transform: translateY(130px);
  opacity: 0;
}
.night .cloud-front {
  transform: translateY(100px);
  opacity: 0;
}
.cloud-breath {
  transform-origin: 125px 50px;
  animation: cloud-breathe 10s ease-in-out infinite;
}
.cloud-back .cloud-breath {
  animation-duration: 8s;
  animation-delay: -5s;
}
.stars path {
  animation: star-shimmer 7s ease-in-out infinite;
}
.craters {
  animation: crater-drift 25s linear infinite;
}
.motion-off :is(.cloud-breath, .stars path, .craters) {
  animation-play-state: paused;
}
.motion-off :is(.sky, .orb, .clouds, .stars, .moon) {
  transition: none;
}
.day-night-art.motion-off {
  transition: none;
}
@keyframes cloud-breathe {
  0%,
  100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.05);
  }
}
@keyframes star-shimmer {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.3;
  }
}
@keyframes crater-drift {
  from {
    transform: translateX(0);
  }
  to {
    transform: translateX(80px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .sky,
  .orb,
  .clouds,
  .stars,
  .moon {
    transition: none;
  }
}
</style>
