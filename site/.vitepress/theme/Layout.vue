<script setup lang="ts">
import DefaultTheme from 'vitepress/theme';
import HeroVideo from './HeroVideo.vue';
</script>

<template>
  <DefaultTheme.Layout>
    <template #home-hero-after>
      <HeroVideo />
    </template>
  </DefaultTheme.Layout>
</template>
