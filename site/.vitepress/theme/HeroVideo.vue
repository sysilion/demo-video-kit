<script setup lang="ts">
import { computed } from 'vue';
import { useData, withBase } from 'vitepress';

const { lang } = useData();
const code = computed(() => (lang.value.startsWith('ko') ? 'ko' : 'en'));
const label = computed(() =>
  code.value === 'ko' ? 'demo-video-kit 소개 영상 (dvk로 만든 30초 영상)' : 'demo-video-kit intro (a 30-second video made with dvk)',
);
const caption = computed(() =>
  code.value === 'ko'
    ? '이 영상도 dvk로 만들었습니다. 원본 스토리보드는 site/media-src/intro.yaml에 있습니다.'
    : 'This video was made with dvk too. Its storyboard is site/media-src/intro.yaml.',
);
</script>

<template>
  <section class="dvk-hero-video">
    <video
      :key="code"
      controls
      playsinline
      preload="metadata"
      :poster="withBase(`/media/hero-${code}.jpg`)"
      :aria-label="label"
    >
      <source :src="withBase(`/media/hero-${code}.webm`)" type="video/webm" />
      <source :src="withBase(`/media/hero-${code}.mp4`)" type="video/mp4" />
    </video>
    <p>{{ caption }}</p>
  </section>
</template>
