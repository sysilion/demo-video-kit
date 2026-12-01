import { defineConfig } from 'vitepress';

const repo = 'https://github.com/sysilion/demo-video-kit';

export default defineConfig({
  base: '/demo-video-kit/',
  title: 'demo-video-kit',
  description: 'YAML 스토리보드 하나로 만드는 제품 데모 영상',
  cleanUrls: true,
  lastUpdated: true,
  srcExclude: ['README.md', 'media-src/**', 'scripts/**', 'node_modules/**'],
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/demo-video-kit/favicon.svg' }],
    ['link', { rel: 'preconnect', href: 'https://cdn.jsdelivr.net', crossorigin: '' }],
    ['link', { rel: 'stylesheet', href: 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css' }],
    ['meta', { property: 'og:title', content: 'demo-video-kit' }],
    ['meta', { property: 'og:description', content: 'YAML 스토리보드 하나로 만드는 제품 데모 영상' }],
    ['meta', { property: 'og:image', content: 'https://sysilion.github.io/demo-video-kit/media/hero-ko.jpg' }],
  ],
  themeConfig: {
    search: {
      provider: 'local',
      options: {
        locales: {
          root: {
            translations: {
              button: { buttonText: '검색', buttonAriaLabel: '검색' },
              modal: {
                noResultsText: '결과가 없습니다',
                resetButtonTitle: '지우기',
                footer: { selectText: '선택', navigateText: '이동', closeText: '닫기' },
              },
            },
          },
        },
      },
    },
    socialLinks: [{ icon: 'github', link: repo }],
  },
  locales: {
    root: {
      label: '한국어',
      lang: 'ko-KR',
      themeConfig: {
        nav: [
          { text: '빠른 시작', link: '/guide/quickstart' },
          { text: '스토리보드', link: '/guide/storyboard' },
          { text: '스타일', link: '/guide/styles' },
          { text: 'CLI', link: '/reference/cli' },
        ],
        sidebar: [
          { text: '시작하기', items: [{ text: '빠른 시작', link: '/guide/quickstart' }] },
          {
            text: '가이드',
            items: [
              { text: '스토리보드 작성', link: '/guide/storyboard' },
              { text: '스타일과 길이', link: '/guide/styles' },
              { text: '고급 기능', link: '/guide/advanced' },
              { text: '에이전트 스킬로 쓰기', link: '/guide/agent-skill' },
              { text: '문제 해결과 FAQ', link: '/guide/troubleshooting' },
            ],
          },
          { text: '레퍼런스', items: [{ text: 'CLI 명령', link: '/reference/cli' }] },
        ],
        outline: { label: '이 페이지에서', level: [2, 3] },
        docFooter: { prev: '이전', next: '다음' },
        lastUpdated: { text: '마지막 수정' },
        darkModeSwitchLabel: '화면 모드',
        lightModeSwitchTitle: '밝은 화면으로',
        darkModeSwitchTitle: '어두운 화면으로',
        sidebarMenuLabel: '메뉴',
        returnToTopLabel: '맨 위로',
        langMenuLabel: '언어',
        editLink: { pattern: `${repo}/edit/main/site/:path`, text: '이 페이지 고치기' },
        footer: { message: 'MIT 라이선스', copyright: '이 사이트의 영상은 모두 dvk로 만들었습니다.' },
      },
    },
    en: {
      label: 'English',
      lang: 'en-US',
      description: 'Scripted product demo videos from a YAML storyboard',
      themeConfig: {
        nav: [
          { text: 'Quick start', link: '/en/guide/quickstart' },
          { text: 'Storyboard', link: '/en/guide/storyboard' },
          { text: 'Styles', link: '/en/guide/styles' },
          { text: 'CLI', link: '/en/reference/cli' },
        ],
        sidebar: [
          { text: 'Start', items: [{ text: 'Quick start', link: '/en/guide/quickstart' }] },
          {
            text: 'Guide',
            items: [
              { text: 'Writing a storyboard', link: '/en/guide/storyboard' },
              { text: 'Styles and length', link: '/en/guide/styles' },
              { text: 'Advanced features', link: '/en/guide/advanced' },
              { text: 'Using it as an agent skill', link: '/en/guide/agent-skill' },
              { text: 'Troubleshooting and FAQ', link: '/en/guide/troubleshooting' },
            ],
          },
          { text: 'Reference', items: [{ text: 'CLI commands', link: '/en/reference/cli' }] },
        ],
        editLink: { pattern: `${repo}/edit/main/site/:path` },
        footer: { message: 'MIT License', copyright: 'Every video on this site was made with dvk.' },
      },
    },
  },
});
