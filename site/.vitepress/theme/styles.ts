export interface StyleInfo {
  id: string;
  vertical?: boolean;
  ko: string;
  en: string;
}

// Order and wording follow `dvk styles` and skill/references/voices-styles-length.md.
export const styles: StyleInfo[] = [
  { id: 'clean', ko: 'SaaS·랜딩 페이지 소개, 사내 데모', en: 'SaaS walkthroughs, internal demos' },
  { id: 'dev', ko: 'CLI·API·개발 도구 데모', en: 'CLI, API and devtool demos' },
  { id: 'promo', ko: '출시 티저, 광고', en: 'Launch teasers and ads' },
  { id: 'tutorial', ko: '사용법, 온보딩', en: 'How-tos and onboarding' },
  { id: 'shorts', vertical: true, ko: '제품 화면 그대로의 세로 숏폼', en: 'Plain vertical short-form' },
  { id: 'dev-explainer-kr', ko: '빠르고 웃긴 한국어 개발 설명 영상', en: 'Fast, funny Korean dev explainers' },
  { id: 'whiteboard', ko: '개념·아키텍처 설명', en: 'Concept and architecture explainers' },
  { id: 'keynote', ko: '제품 공개, 발표', en: 'Product reveals and announcements' },
  { id: 'news-brief', ko: '변경 내역, 릴리스 노트', en: 'Changelogs and release notes' },
  { id: 'retro-terminal', ko: '재미있는 CLI 도구, 레트로 분위기', en: 'Fun CLI tools, a retro brand' },
  { id: 'meme-shorts', vertical: true, ko: '밈 느낌의 쇼츠·릴스·틱톡', en: 'Meme-style Shorts, Reels, TikTok' },
];
