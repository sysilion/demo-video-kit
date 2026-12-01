<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useData, withBase } from 'vitepress';
import { styles } from './styles';

const { lang } = useData();
const ko = computed(() => lang.value.startsWith('ko'));
const root = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | undefined;

onMounted(() => {
  if (!root.value) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const video = entry.target as HTMLVideoElement;
        if (entry.isIntersecting && !reduce) video.play().catch(() => {});
        else video.pause();
      }
    },
    { threshold: 0.25 },
  );
  root.value.querySelectorAll('video').forEach((v) => observer!.observe(v));
});
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div ref="root" class="dvk-gallery">
    <figure v-for="s in styles" :key="s.id" class="dvk-card" :class="{ vertical: s.vertical }">
      <div class="dvk-clip">
        <video
          muted
          loop
          playsinline
          preload="none"
          :poster="withBase(`/media/styles/${s.id}.jpg`)"
          :aria-label="`${s.id} ${ko ? '스타일 예시' : 'style sample'}`"
        >
          <source :src="withBase(`/media/styles/${s.id}.webm`)" type="video/webm" />
          <source :src="withBase(`/media/styles/${s.id}.mp4`)" type="video/mp4" />
        </video>
      </div>
      <figcaption>
        <code>{{ s.id }}</code>
        <span>{{ ko ? s.ko : s.en }}</span>
      </figcaption>
    </figure>
  </div>
</template>
